import { createHash } from "node:crypto";
import { mkdir, open, readdir, rename, rm, stat, statfs } from "node:fs/promises";
import path from "node:path";
import { sniff } from "@/lib/filetype";
import { LIMITS } from "@/lib/schemas";
import { AppError, badRequest, conflict, tooLarge } from "./errors";
import { newId } from "./ids";
import { monthFolder, unsupported, type StoredFile } from "./storage";

/**
 * Big videos, sent in parts.
 *
 * Cloudflare turns away any request over 100 MB, so a bigger video is sent as
 * several requests to the address it would have gone to whole, and through
 * the same checks. Each says which upload it is part of, where it starts and
 * how long the whole file is (`upload`, `offset`, `total`). A part that fails
 * leaves no trace, so the sender only has to send that part again.
 *
 * What has arrived is one file per upload. Its name says whose it is, which
 * upload, and how long it will be, so nothing needs remembering over a restart.
 */

/** Space uploads never use. The database is on the same disk, and can't save anything once it is full. */
export const KEEP_FREE_BYTES = 5 * 1024 ** 3;
/** How many unfinished videos one person can have. Fewer than a job can hold: the browser sends two at a time, and each holds space for its whole size. */
const UNFINISHED_EACH = 3;
/**
 * Past that, their oldest one untouched for this long makes way for a new one. A cancelled upload
 * stays here until then, so the browser waits and tries again (`uploads_full`): keep this well
 * under how long it goes on trying (`WAITS` in `lib/client/upload.ts`).
 */
const IDLE_MS = 60_000;
/** An unfinished upload nobody has added to for this long is deleted. */
const ABANDONED_MS = 6 * 60 * 60_000;

type State = { busy: Set<string>; queue: Promise<unknown> };
const state: State = ((globalThis as { __sleakfixParts?: State }).__sleakfixParts ??= { busy: new Set(), queue: Promise.resolve() });

/** A fixed-length name made from anything, so nothing anybody sends ends up in a path. */
export const short = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 24);
const noSpace = () => new AppError(507, "no_space", "We can't take that file right now because our storage is nearly full. Please let us know.");
const startAt = (at: number) => new AppError(409, "part_offset", "Carry on from where the upload had got to.", { extra: { at } });

async function diskFree(root: string): Promise<number> {
  const disk = await statfs(root);
  return disk.bavail * disk.bsize;
}

type Unfinished = { name: string; size: number; total: number; touched: number };

export async function unfinished(dir: string): Promise<Unfinished[]> {
  const found: Unfinished[] = [];
  for (const name of await readdir(dir)) {
    const total = /^[0-9a-f]{24}-[0-9a-f]{24}-(\d+)\.mp4$/.exec(name)?.[1];
    const info = total ? await stat(path.join(dir, name)).catch(() => null) : null;
    if (info) found.push({ name, size: info.size, total: Number(total), touched: info.mtimeMs });
  }
  return found;
}

/** Runs one at a time: uploads starting together must each count the others. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const turn = state.queue.then(work);
  state.queue = turn.catch(() => undefined);
  return turn;
}

/** Refuses a file there isn't the space for, counting what unfinished uploads still have to send. */
export async function assertSpace(root: string, bytes: number, others: Unfinished[], free = diskFree): Promise<void> {
  const promised = others.reduce((sum, u) => sum + Math.max(0, u.total - u.size), 0);
  if ((await free(root)) - promised - bytes < KEEP_FREE_BYTES) throw noSpace();
}

export type Part = { upload: string; offset: number; total: number };

/**
 * Adds one part to an upload. Answers with how much has arrived, and the
 * stored file once that is all of it.
 */
export async function takePart(options: {
  root: string;
  owner: string;
  part: Part;
  body: ReadableStream<Uint8Array> | null;
  now: number;
  free?: (root: string) => Promise<number>;
}): Promise<{ received: number; file?: StoredFile }> {
  const { root, owner, part, body, now, free = diskFree } = options;
  if (!body) throw badRequest("No file was sent.");
  // Named as a video whatever it turns out to be: a backup that leaves videos out then skips it too, and this changes all the time.
  const name = `${short(owner)}-${short(part.upload)}-${part.total}.mp4`;
  const dir = path.join(root, "parts");
  const full = path.join(dir, name);
  if (state.busy.has(name)) throw conflict("The last part is still arriving. Try again in a moment.", "part_busy");
  state.busy.add(name);
  try {
    await mkdir(dir, { recursive: true });
    const have = (await stat(full).catch(() => null))?.size ?? 0;
    if (have !== part.offset) throw startAt(have);

    if (part.offset === 0) {
      await inTurn(async () => {
        let others = (await unfinished(dir)).filter((u) => u.name !== name);
        const drop = async (gone: Unfinished[]) => {
          await Promise.all(gone.map((u) => rm(path.join(dir, u.name), { force: true })));
          others = others.filter((u) => !gone.includes(u));
        };
        await drop(others.filter((u) => !state.busy.has(u.name) && now - u.touched > ABANDONED_MS));
        const theirs = others.filter((u) => u.name.startsWith(`${short(owner)}-`));
        if (theirs.length >= UNFINISHED_EACH) {
          const idle = theirs.filter((u) => !state.busy.has(u.name) && now - u.touched > IDLE_MS).sort((a, b) => a.touched - b.touched);
          if (idle.length === 0) throw conflict("Too many videos are uploading at once. Let one finish first.", "uploads_full");
          await drop(idle.slice(0, 1));
        }
        await assertSpace(root, part.total, others, free);
        // Made now, empty, so the next upload to start counts this one.
        await (await open(full, "w")).close();
      });
    } else if ((await free(root)) < KEEP_FREE_BYTES) {
      throw noSpace();
    }

    let at = part.offset;
    let head = Buffer.alloc(0);
    const file = await open(full, "r+");
    const reader = body.getReader();
    let failure: unknown = null;
    try {
      for (;;) {
        // Stopped by hand rather than cancelled, for the reason given in `storeUpload`.
        const { done, value } = await reader.read().catch(() => {
          throw badRequest("The upload didn't finish. Please try again.");
        });
        if (done) break;
        if (at + value.length > part.total) throw badRequest("That's more than the file was said to be.");
        if (at + value.length - part.offset > LIMITS.partMaxBytes) throw tooLarge(`Each part can be up to ${LIMITS.partMaxBytes / 1024 / 1024} MB.`);
        for (let sent = 0; sent < value.length; ) {
          const { bytesWritten } = await file.write(value, sent, value.length - sent, at);
          sent += bytesWritten;
          at += bytesWritten;
        }
      }
      if (at === part.offset) throw badRequest("That part is empty.");
      if (part.offset === 0 || at === part.total) {
        head = Buffer.alloc(64);
        const { bytesRead } = await file.read(head, 0, head.length, 0);
        head = head.subarray(0, bytesRead);
        if (sniff(head)?.kind !== "video") throw unsupported(["video"]);
      }
    } catch (error) {
      failure = error;
      // Back to how it was before this part.
      await file.truncate(part.offset).catch(() => undefined);
    } finally {
      reader.releaseLock();
      await file.close();
    }
    if (failure) {
      if (part.offset === 0) await rm(full, { force: true });
      throw failure;
    }
    if (at < part.total) return { received: at };

    const sniffed = sniff(head);
    if (!sniffed) throw unsupported(["video"]);
    const folder = monthFolder(now);
    await mkdir(path.join(root, folder), { recursive: true });
    const fileKey = path.posix.join(folder, `${newId()}${newId()}.${sniffed.ext}`);
    await rename(full, path.join(root, fileKey));
    return { received: at, file: { fileKey, bytes: at, sniffed } };
  } finally {
    state.busy.delete(name);
  }
}
