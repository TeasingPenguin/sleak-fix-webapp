import { normalisePostcode } from "@/lib/format";
import type { ApiJobInput } from "@/lib/schemas";
import { scopeProblem } from "@/lib/scope";
import type { ApiKeyDTO, PostcodeResult } from "@/lib/types";
import { hashToken } from "./crypto";
import type { ApiKeyRow, ApiPostRow, Db, JobRow } from "./db";
import { badRequest, conflict, notFound, tooMany, unauthorized } from "./errors";
import { logEvent } from "./events";
import { newApiKey, newId } from "./ids";
import { attachMedia, createJob, getJob, pendingMedia, type MediaOwner } from "./jobs";

/**
 * Keys for the team's own tools, and adding jobs with one. A key adds jobs
 * and follows the ones it added. It can't see anybody else's, or change or
 * delete anything.
 */

const DAY = 86_400_000;
/** The most one key can do, so a tool stuck in a loop (or a key that got out) can't fill the map or the disk. */
export const API_LIMITS = { jobsADay: 50, filesADay: 300, filesWaiting: 60, bytesWaiting: 5 * 1024 ** 3 } as const;

/** Makes a key. This is the only time it can be read: just its hash is kept. */
export function createApiKey(db: Db, name: string, now: number): { id: string; key: string } {
  const id = newId();
  const key = newApiKey();
  db.transaction(() => {
    db.prepare("INSERT INTO api_keys (id, name, key_hash, hint, created_at) VALUES (?, ?, ?, ?, ?)").run(id, name, hashToken(key), key.slice(-4), now);
    logEvent(db, { type: "api.key_created", actor: "admin", summary: `An API key was made for ${name}` }, now);
  })();
  return { id, key };
}

/** The keys that work. */
export function listApiKeys(db: Db): ApiKeyDTO[] {
  const rows = db
    .prepare("SELECT k.*, (SELECT COUNT(*) FROM api_posts p WHERE p.key_id = k.id) AS jobs FROM api_keys k WHERE revoked_at IS NULL ORDER BY created_at DESC, id")
    .all() as (ApiKeyRow & { jobs: number })[];
  return rows.map((k) => ({ id: k.id, name: k.name, hint: k.hint, createdAt: k.created_at, lastUsedAt: k.last_used_at, jobs: k.jobs }));
}

/** Stops a key working, for good. The jobs it added stay. */
export function revokeApiKey(db: Db, id: string, now: number): void {
  db.transaction(() => {
    const key = db.prepare("SELECT * FROM api_keys WHERE id = ? AND revoked_at IS NULL").get(id) as ApiKeyRow | undefined;
    if (!key) throw notFound("That key has already been turned off.");
    db.prepare("UPDATE api_keys SET revoked_at = ? WHERE id = ?").run(now, id);
    logEvent(db, { type: "api.key_revoked", actor: "admin", summary: `The API key for ${key.name} was turned off` }, now);
  })();
}

/** The working key this is, if it is one, marked as used. Looked up by hash, so nothing about a near miss can be timed. */
export function findApiKey(db: Db, key: string, now: number): ApiKeyRow | undefined {
  return db.prepare("UPDATE api_keys SET last_used_at = ? WHERE key_hash = ? AND revoked_at IS NULL RETURNING *").get(now, hashToken(key)) as ApiKeyRow | undefined;
}

/** Whose an upload is until its job is added. The colon keeps it apart from the admin's own drafts, which can't have one. */
export function apiDraft(key: Pick<ApiKeyRow, "id">, draft: string): MediaOwner {
  return { draftKey: `api:${key.id}:${draft}` };
}

/** Refuses another upload when too many files are waiting for a job that never came. */
export function assertFewWaiting(db: Db, key: Pick<ApiKeyRow, "id">): void {
  const prefix = `api:${key.id}:`;
  const { n, bytes } = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(bytes), 0) AS bytes FROM media WHERE job_id IS NULL AND substr(draft_key, 1, ?) = ?").get(prefix.length, prefix) as { n: number; bytes: number };
  if (n >= API_LIMITS.filesWaiting || bytes >= API_LIMITS.bytesWaiting) throw conflict("Too many files are waiting for a job. Add their jobs first. Files nobody uses are cleared out after about a week.", "media_limit");
}

/**
 * The job already made from this, if there is one. Refused when another key
 * made it, or when it has since been deleted, so trying again can never make
 * a second one or bring one back.
 */
export function postedJob(db: Db, key: Pick<ApiKeyRow, "id">, externalId: string): JobRow | null {
  const post = db.prepare("SELECT * FROM api_posts WHERE external_id = ?").get(externalId) as ApiPostRow | undefined;
  if (!post) return null;
  if (post.key_id !== key.id) throw conflict("A job has already been added from this externalId with another key.", "already_posted");
  const job = post.job_id ? getJob(db, post.job_id) : undefined;
  if (!job) throw conflict("A job was added from this externalId and has since been deleted.", "job_deleted");
  return job;
}

/** The last 50 jobs this key added that are still there, newest first, or the one made from `externalId`. */
export function jobsPostedBy(db: Db, key: Pick<ApiKeyRow, "id">, externalId: string | null): { job: JobRow; externalId: string }[] {
  const posts = db
    .prepare("SELECT * FROM api_posts WHERE key_id = @key AND job_id IS NOT NULL AND (@external IS NULL OR external_id = @external) ORDER BY created_at DESC, rowid DESC LIMIT 50")
    .all({ key: key.id, external: externalId }) as ApiPostRow[];
  return posts.flatMap((post) => {
    const job = getJob(db, post.job_id as string);
    return job ? [{ job, externalId: post.external_id }] : [];
  });
}

const plain = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

/**
 * Refuses a job whose words would tell tradesmen who the customer is. A
 * message pasted from WhatsApp often ends with a name, a number and an
 * address, and these boxes are shown to every tradesman (the access notes to
 * whoever wins it). It can't spot everything, which is why a job waits for
 * the admin unless told otherwise.
 */
function assertPrivate(input: ApiJobInput): void {
  // A first name alone can be an ordinary word ("will", "mark"), so only a full name is looked for.
  const name = plain(input.customerName);
  const address = plain(input.addressLine);
  const postcode = (normalisePostcode(input.postcode) ?? input.postcode).replace(/\s/g, "").toLowerCase();
  for (const field of ["title", "description", "accessNotes", "scopeIn", "scopeOut"] as const) {
    const words = plain(input[field]);
    let problem = scopeProblem(input[field], "customer");
    if (!problem && field !== "accessNotes") {
      if (name.trim().includes(" ") && words.includes(name)) problem = "Take out the customer's name";
      else if (address.trim().length >= 4 && words.includes(address)) problem = "Take out the address";
      else if (words.replace(/ /g, "").includes(postcode)) problem = "Take out the full postcode";
    }
    if (problem) throw badRequest(`${problem} from ${field}. Tradesmen can read it. Customer details have fields of their own.`, { [field]: problem });
  }
}

/** Adds a job, or hands back the one already made from the same thing. */
export function postJob(db: Db, key: Pick<ApiKeyRow, "id">, input: ApiJobInput, place: PostcodeResult, now: number, secret: string): { job: JobRow; created: boolean } {
  return db.transaction(() => {
    // The postcode was looked up since the key was checked, so it is checked again.
    const live = db.prepare("SELECT * FROM api_keys WHERE id = ? AND revoked_at IS NULL").get(key.id) as ApiKeyRow | undefined;
    if (!live) throw unauthorized("That API key isn't valid.");
    const before = postedJob(db, key, input.externalId);
    if (before) return { job: before, created: false };
    assertPrivate(input);

    const recent = db.prepare("SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM api_posts WHERE key_id = ? AND created_at > ?").get(key.id, now - DAY) as { n: number; oldest: number };
    if (recent.n >= API_LIMITS.jobsADay) throw tooMany(`This key can add ${API_LIMITS.jobsADay} jobs a day. Try again later.`, recent.oldest + DAY - now);

    const job = createJob(
      db,
      { ...input, postcode: place.postcode, town: place.town, areaLabel: place.areaLabel, lat: place.lat, lng: place.lng },
      { now, secret, source: "admin" },
    );
    const mediaIds = [...new Set(input.mediaIds)];
    if (mediaIds.length > 0) {
      const owner = apiDraft(key, input.draft ?? "");
      const waiting = new Set(pendingMedia(db, owner).map((m) => m.id));
      // A job without the photos it was meant to have is worse than one that has to be sent again.
      if (mediaIds.some((id) => !waiting.has(id))) throw badRequest("Some of those files weren't found for this draft. Upload them again.", { mediaIds: "Some of these weren't found for this draft" });
      attachMedia(db, job.id, mediaIds, owner);
    }
    db.prepare("INSERT INTO api_posts (external_id, key_id, job_id, created_at) VALUES (?, ?, ?, ?)").run(input.externalId, key.id, job.id, now);
    logEvent(db, { type: "job.created", actor: "system", jobId: job.id, summary: `${live.name} added ${job.ref} ${job.title} through the API${job.status === "paused" ? ". It's paused until you put it live" : ""}` }, now);
    return { job, created: true };
  })();
}
