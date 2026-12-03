import "server-only";
import type { NextRequest } from "next/server";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { LIMITS } from "@/lib/schemas";
import { uploadsRoot } from "./app";
import { badRequest, tooLarge } from "./errors";
import { json, rateLimit } from "./http";
import { assertSpace, short, takePart, unfinished, type Part } from "./parts";
import { deleteKeys, type StoredFile } from "./storage";

/** How long a finished upload's answer is kept, for a sender who never got it. */
const ANSWER_MS = 10 * 60_000;

type Answers = Map<string, { at: number; answer: Promise<{ status: number; body: unknown }> }>;
const answers: Answers = ((globalThis as { __sleakfixAnswers?: Answers }).__sleakfixAnswers ??= new Map());

/** Which part of a video a request is, or null when it carries a whole file. */
function partOf(request: NextRequest): Part | null {
  const query = request.nextUrl.searchParams;
  const upload = query.get("upload");
  if (upload === null) return null;
  const whole = (name: string) => (/^(0|[1-9]\d{0,11})$/.test(query.get(name) ?? "") ? Number(query.get(name)) : -1);
  const part = { upload, offset: whole("offset"), total: whole("total") };
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(upload) || part.offset < 0 || part.total < 1 || part.offset >= part.total) throw badRequest("That part of the upload doesn't add up.");
  if (query.get("kind") !== "video") throw badRequest("Only videos can be sent in parts.");
  if (part.total > LIMITS.videoBytes) throw tooLarge(`That file is too big. The limit is ${LIMITS.videoBytes / 1024 / 1024} MB.`);
  return part;
}

/** Counts uploads, not parts: starting one uses a slot, and the parts after it have a much higher limit of their own. */
export function limitUploads(request: NextRequest, name: string, key: string, limit: number, windowMs: number): void {
  const part = partOf(request);
  if (part && part.offset > 0) rateLimit(`${name}-parts`, key, 1500, 10 * 60_000);
  else rateLimit(name, key, limit, windowMs);
}

/**
 * Takes a whole file or one part of a video. `before` refuses what shouldn't
 * be taken at all, and runs for every part. `finish` runs once, when there is
 * a file to keep: it is given the stored file if it came in parts, and
 * otherwise reads the request itself.
 */
export async function takeUpload(request: NextRequest, options: { owner: string; before: () => void; finish: (file?: StoredFile) => Promise<unknown> }): Promise<Response> {
  const { owner, before, finish } = options;
  const root = uploadsRoot();
  const part = partOf(request);
  if (!part) {
    before();
    await mkdir(path.join(root, "parts"), { recursive: true });
    const declared = Number(request.headers.get("content-length"));
    await assertSpace(root, declared > 0 ? Math.min(declared, LIMITS.wholeBytes) : LIMITS.wholeBytes, await unfinished(path.join(root, "parts")));
    return json(await finish(), { status: 201 });
  }

  const now = Date.now();
  for (const [k, v] of answers) if (now - v.at > ANSWER_MS) answers.delete(k);
  // If the answer to the last part was lost on its way back, sending it again gets the same answer, not a second copy.
  const id = `${short(owner)}-${short(part.upload)}-${part.total}`;
  const known = answers.get(id);
  if (known) {
    const { status, body } = await known.answer;
    return json(body, { status });
  }
  before();
  const { received, file } = await takePart({ root, owner, part, body: request.body, now });
  if (!file) return json({ received }, { status: 202 });

  const answer = finish(file).then(
    (body) => ({ status: 201, body }),
    async (error: unknown) => {
      answers.delete(id);
      await deleteKeys(root, [file.fileKey]);
      throw error;
    },
  );
  answers.set(id, { at: now, answer });
  const { status, body } = await answer;
  return json(body, { status });
}
