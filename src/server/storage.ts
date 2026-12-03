import { createWriteStream } from "node:fs";
import { mkdir, open, rename, rm, stat, type FileHandle } from "node:fs/promises";
import path from "node:path";
import { once } from "node:events";
import { sniff, type Sniffed } from "@/lib/filetype";
import { AppError, badRequest, tooLarge } from "./errors";

export { sniff, type Sniffed };

/**
 * Photos and videos on disk.
 *
 * Files are named by the server and their type is decided by looking at the
 * first bytes, never by the name or content type the browser claims. Nothing
 * a user sends ends up in a file path.
 */

export type StoredFile = { fileKey: string; bytes: number; sniffed: Sniffed };

/**
 * Streams an upload to disk without holding it in memory, stopping as soon as
 * it goes over `maxBytes` or turns out not to be an allowed kind of file.
 *
 * @param folder  sub-folder under the uploads root, e.g. the year and month
 * @param name    server-chosen file name, without extension
 */
export async function storeUpload(options: {
  root: string;
  folder: string;
  name: string;
  body: ReadableStream<Uint8Array> | null;
  maxBytes: number;
  allow: ("image" | "video")[];
}): Promise<StoredFile> {
  const { root, folder, name, body, maxBytes, allow } = options;
  if (!body) throw badRequest("No file was sent.");

  const dir = path.join(root, folder);
  await mkdir(dir, { recursive: true });
  const tempPath = path.join(dir, `${name}.part`);

  const file = createWriteStream(tempPath);
  let writeError: Error | null = null;
  file.on("error", (error) => {
    writeError = error;
  });

  let bytes = 0;
  let head = Buffer.alloc(0);
  let sniffed: Sniffed | null = null;
  let failure: AppError | null = null;

  // Read the body by hand rather than through `pipeline()`. When an upload is refused part-way,
  // a pipeline would cancel the request stream, and Next.js then throws "ReadableStream is
  // already closed" from inside its own plumbing. Here we just stop reading and let the server
  // discard whatever is left once the refusal has been sent.
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > maxBytes) {
        failure = tooLarge(`That file is too big. The limit is ${Math.round(maxBytes / 1024 / 1024)} MB.`);
        break;
      }
      if (!sniffed) {
        head = Buffer.concat([head, value]);
        if (head.length >= 12) {
          sniffed = sniff(head);
          if (!sniffed || !allow.includes(sniffed.kind)) {
            failure = unsupported(allow);
            break;
          }
        }
      }
      if (writeError) break;
      // Wait for the disk when it falls behind, so a fast upload can't pile up in memory.
      if (!file.write(value)) await once(file, "drain");
    }
  } catch {
    // The connection dropped mid-upload.
    failure = badRequest("The upload didn't finish. Please try again.");
  } finally {
    reader.releaseLock();
  }

  await new Promise<void>((resolve) => file.end(() => resolve()));

  if (!failure && writeError) failure = new AppError(500, "storage_failed", "We couldn't save that file. Please try again.");
  if (!failure && bytes === 0) failure = badRequest("That file is empty.");
  if (!failure) {
    // A file shorter than 12 bytes never reached the check above.
    sniffed ??= sniff(head);
    if (!sniffed || !allow.includes(sniffed.kind)) failure = unsupported(allow);
  }
  if (failure || !sniffed) {
    await rm(tempPath, { force: true });
    throw failure ?? unsupported(allow);
  }

  const fileKey = path.posix.join(folder, `${name}.${sniffed.ext}`);
  await rename(tempPath, path.join(root, fileKey));
  return { fileKey, bytes, sniffed };
}

export function unsupported(allow: ("image" | "video")[]): AppError {
  const wants = allow.includes("video") && allow.includes("image") ? "a JPG, PNG or WebP photo, or an MP4, MOV or WebM video" : allow.includes("video") ? "an MP4, MOV or WebM video" : "a JPG, PNG or WebP photo";
  return new AppError(415, "unsupported_type", `That file type isn't supported. Upload ${wants}.`);
}

/** Resolves a stored key to an absolute path, refusing anything that escapes the uploads folder. */
export function resolveKey(root: string, fileKey: string): string | null {
  const full = path.resolve(root, fileKey);
  const base = path.resolve(root) + path.sep;
  return full.startsWith(base) ? full : null;
}

export async function deleteKeys(root: string, keys: (string | null | undefined)[]): Promise<void> {
  await Promise.all(
    keys.map(async (key) => {
      if (!key) return;
      const full = resolveKey(root, key);
      if (full) await rm(full, { force: true });
    }),
  );
}

export async function fileSize(root: string, fileKey: string): Promise<number | null> {
  const full = resolveKey(root, fileKey);
  if (!full) return null;
  try {
    return (await stat(full)).size;
  } catch {
    return null;
  }
}

/** Where the blurred copy of a tradesman's photo is kept (see `soft.ts`): beside the photo, under the same name. */
export const softKeyOf = (photoKey: string): string => `${photoKey.replace(/\.(jpg|jpeg|png|webp)$/i, "")}.soft.jpg`;

/** A photo and its blurred copy, for deleting the two together. */
export const withSoft = (photoKey: string | null | undefined): string[] => (photoKey ? [photoKey, softKeyOf(photoKey)] : []);

/** `2026/11`: keeps any one folder from growing without bound. */
export function monthFolder(now: number): string {
  const d = new Date(now);
  return `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Parses a `Range` header for a file of `size` bytes. Only single ranges are
 * supported, which is all browsers ask for when seeking through a video.
 * Returns `null` for "no usable range" and `"invalid"` when it can't be met.
 */
export function parseRange(header: string | null, size: number): { start: number; end: number } | null | "invalid" {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const [, a, b] = match;
  if (a === "" && b === "") return null;
  let start: number;
  let end: number;
  if (a === "") {
    const suffix = Number(b);
    if (suffix === 0) return "invalid";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(a);
    end = b === "" ? size - 1 : Math.min(Number(b), size - 1);
  }
  if (start >= size || start > end) return "invalid";
  return { start, end };
}

const READ_CHUNK = 256 * 1024;

/**
 * A slice of a file as a web stream, read only as fast as the browser takes it.
 *
 * Written by hand rather than with `Readable.toWeb`, which throws
 * "ReadableStream is already closed" as an uncaught exception when a browser
 * drops the connection part-way (which is exactly what a video player does
 * every time it seeks). Here a cancelled read just closes the file.
 */
export function fileSlice(fullPath: string, start: number, end: number): ReadableStream<Uint8Array> {
  let handle: FileHandle | null = null;
  let position = start;
  const finish = async () => {
    const open = handle;
    handle = null;
    await open?.close().catch(() => undefined);
  };
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        handle ??= await open(fullPath, "r");
        const wanted = Math.min(READ_CHUNK, end - position + 1);
        if (wanted <= 0) {
          await finish();
          controller.close();
          return;
        }
        // A fresh buffer each time: the previous one now belongs to whoever is reading the stream.
        const buffer = new Uint8Array(wanted);
        const { bytesRead } = await handle.read(buffer, 0, wanted, position);
        if (bytesRead === 0) {
          await finish();
          controller.close();
          return;
        }
        position += bytesRead;
        controller.enqueue(bytesRead < wanted ? buffer.subarray(0, bytesRead) : buffer);
        if (position > end) {
          await finish();
          controller.close();
        }
      } catch (error) {
        await finish();
        controller.error(error);
      }
    },
    async cancel() {
      await finish();
    },
  });
}
