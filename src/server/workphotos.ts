import { isWonStatus } from "@/lib/categories";
import { LIMITS } from "@/lib/schemas";
import type { WorkPhase, WorkPhotoDTO } from "@/lib/types";
import type { Db, JobRow, TradesmanRow, WorkPhotoRow } from "./db";
import { conflict, notFound } from "./errors";
import { logEvent } from "./events";
import { newId } from "./ids";

/**
 * Photos of the work, taken by whoever did it: how things were before they
 * started, and how they left them.
 *
 * A tradesman is told when they book a job in that they aren't paid for it
 * until both are here, and the admin is reminded of that at the moment they
 * record the payment (`payInvoice`). They are the business's record if a
 * customer later says the work wasn't done, or that something was damaged.
 *
 * They are kept in a table of their own, away from the job's photos. Those go
 * to every tradesman who can see the job; these go to the tradesman who took
 * them and to the admin, and to nobody else.
 */

/** The most photos one tradesman can add to each half of one job. */
export const WORK_PHOTOS_EACH = 12;

/** How many of those can be videos. */
export const WORK_VIDEOS_EACH = LIMITS.workVideosEach;

export function isWorkPhase(value: unknown): value is WorkPhase {
  return value === "before" || value === "after";
}

export function getWorkPhoto(db: Db, id: string): WorkPhotoRow | undefined {
  return db.prepare("SELECT * FROM work_photos WHERE id = ?").get(id) as WorkPhotoRow | undefined;
}

export function workPhotosByJob(db: Db, jobIds: string[]): Map<string, WorkPhotoRow[]> {
  const out = new Map<string, WorkPhotoRow[]>();
  if (jobIds.length === 0) return out;
  const marks = jobIds.map(() => "?").join(",");
  const rows = db.prepare(`SELECT * FROM work_photos WHERE job_id IN (${marks}) ORDER BY phase DESC, created_at, id`).all(...jobIds) as WorkPhotoRow[];
  for (const row of rows) out.set(row.job_id, [...(out.get(row.job_id) ?? []), row]);
  return out;
}

/** `base` is the address this viewer loads them from: the tradesman's own, or the admin's. */
export function workPhotoDTO(row: WorkPhotoRow, base: string): WorkPhotoDTO {
  return { id: row.id, kind: row.mime.startsWith("video/") ? "video" : "image", phase: row.phase === "after" ? "after" : "before", url: `${base}/${row.id}`, addedAt: row.created_at, addedBy: row.added_by === "admin" ? "admin" : "tradesman" };
}

export type PhotoCount = { before: number; after: number };

/** How many of each one tradesman has sent for each of some jobs, keyed `jobId:tradesmanId`. */
export function workPhotoCounts(db: Db): Map<string, PhotoCount> {
  const out = new Map<string, PhotoCount>();
  const rows = db.prepare("SELECT job_id, tradesman_id, phase, COUNT(*) AS n FROM work_photos WHERE tradesman_id IS NOT NULL GROUP BY job_id, tradesman_id, phase").all() as { job_id: string; tradesman_id: string; phase: string; n: number }[];
  for (const row of rows) {
    const key = `${row.job_id}:${row.tradesman_id}`;
    const count = out.get(key) ?? { before: 0, after: 0 };
    if (row.phase === "after") count.after = row.n;
    else count.before = row.n;
    out.set(key, count);
  }
  return out;
}

export function workPhotoCount(db: Db, jobId: string | null, tradesmanId: string): PhotoCount {
  if (!jobId) return { before: 0, after: 0 };
  const rows = db.prepare("SELECT phase, COUNT(*) AS n FROM work_photos WHERE job_id = ? AND tradesman_id = ? GROUP BY phase").all(jobId, tradesmanId) as { phase: string; n: number }[];
  return { before: rows.find((r) => r.phase === "before")?.n ?? 0, after: rows.find((r) => r.phase === "after")?.n ?? 0 };
}

/** Whether there is at least one of each: what "the photos are in" means. */
export const photosIn = (count: PhotoCount): boolean => count.before > 0 && count.after > 0;

/** Refuses unless this job is this tradesman's: awarded to them, under way, or finished by them. */
function requireTheirs(db: Db, job: JobRow, tradesman: TradesmanRow): void {
  const quote = db.prepare("SELECT id, status FROM quotes WHERE job_id = ? AND tradesman_id = ?").get(job.id, tradesman.id) as { id: string; status: string } | undefined;
  if (!quote || quote.status !== "accepted" || job.awarded_quote_id !== quote.id || !isWonStatus(job.status)) throw conflict("This job isn't yours.", "not_yours");
}

/** Room for one more of a phase, checked before a file is taken and again after it has arrived. */
export function assertRoomForWorkPhoto(db: Db, job: JobRow, tradesman: TradesmanRow, phase: WorkPhase, kind: "image" | "video" = "image"): void {
  requireTheirs(db, job, tradesman);
  const count = workPhotoCount(db, job.id, tradesman.id)[phase];
  if (count >= WORK_PHOTOS_EACH) throw conflict(`You can add up to ${WORK_PHOTOS_EACH} ${phase} photos and videos.`, "media_limit");
  if (kind === "video") {
    const { n } = db.prepare("SELECT COUNT(*) AS n FROM work_photos WHERE job_id = ? AND tradesman_id = ? AND phase = ? AND mime LIKE 'video/%'").get(job.id, tradesman.id, phase) as { n: number };
    if (n >= WORK_VIDEOS_EACH) throw conflict(`You can add up to ${WORK_VIDEOS_EACH} ${phase} videos. Photos are fine.`, "media_limit");
  }
}

export function addWorkPhoto(
  db: Db,
  job: JobRow,
  tradesman: TradesmanRow,
  photo: { phase: WorkPhase; mime: string; fileKey: string; bytes: number; digest?: string; attempt?: string | null },
  by: "tradesman" | "admin",
  now: number,
): WorkPhotoRow {
  assertRoomForWorkPhoto(db, job, tradesman, photo.phase, photo.mime.startsWith("video/") ? "video" : "image");
  const id = newId();
  db.transaction(() => {
    if (photo.digest && db.prepare("SELECT 1 FROM work_photos WHERE job_id=? AND tradesman_id=? AND phase!=? AND digest=?").get(job.id, tradesman.id, photo.phase, photo.digest))
      throw conflict("Choose a different file for before and after.", "duplicate_evidence");
    const first = workPhotoCount(db, job.id, tradesman.id)[photo.phase] === 0;
    db.prepare("INSERT INTO work_photos (id, job_id, tradesman_id, phase, mime, file_key, bytes, added_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      id,
      job.id,
      tradesman.id,
      photo.phase,
      photo.mime,
      photo.fileKey,
      photo.bytes,
      by,
      now,
    );
    if (photo.attempt) db.prepare("UPDATE work_photos SET upload_id=? WHERE id=?").run(photo.attempt, id);
    if (photo.digest) db.prepare("UPDATE work_photos SET digest=? WHERE id=?").run(photo.digest, id);
    // One line in the activity list for the first of each, not one a photo.
    if (first) {
      const name = tradesman.business_name || tradesman.name;
      logEvent(
        db,
        {
          type: "job.work_photos",
          actor: by,
          jobId: job.id,
          tradesmanId: tradesman.id,
          summary: by === "admin" ? `You added ${photo.phase} photos to ${job.ref} for ${name}` : `${name} added ${photo.phase} photos to ${job.ref} ${job.title}`,
        },
        now,
      );
    }
  })();
  return getWorkPhoto(db, id) as WorkPhotoRow;
}

/**
 * Removes one of a tradesman's own photos, and returns its file for deleting.
 * Not once they have been paid for the job: by then the photos are the record
 * the payment was made on.
 */
export function removeWorkPhoto(db: Db, job: JobRow, tradesman: TradesmanRow, photoId: string): string {
  requireTheirs(db, job, tradesman);
  const row = getWorkPhoto(db, photoId);
  if (!row || row.job_id !== job.id || row.tradesman_id !== tradesman.id) throw notFound("That photo isn't there any more.");
  const paid = db.prepare("SELECT 1 FROM invoices WHERE job_id = ? AND tradesman_id = ? AND status = 'paid'").get(job.id, tradesman.id);
  if (paid) throw conflict("This job has been paid, so its photos are kept as they are.", "job_closed");
  const { at } = db.prepare("SELECT work_submitted_at AS at FROM jobs WHERE id = ?").get(job.id) as { at: number | null };
  if (at !== null) throw conflict("You've sent these in, so they're kept as they are. You can still add more.", "submitted");
  db.prepare("DELETE FROM work_photos WHERE id = ?").run(photoId);
  return row.file_key;
}

/**
 * The tradesman saying their photos and videos are all in. From then on none
 * can be taken off, though more can be added: they are the record the invoice
 * and the payment go on.
 */
export function submitWork(db: Db, job: JobRow, tradesman: TradesmanRow, by: "tradesman" | "admin", now: number): void {
  requireTheirs(db, job, tradesman);
  if (!photosIn(workPhotoCount(db, job.id, tradesman.id))) throw conflict("Add at least one before and one after photo or video first.", "needs_photos");
  db.transaction(() => {
    const done = db.prepare("UPDATE jobs SET work_submitted_at = ?, updated_at = ? WHERE id = ? AND work_submitted_at IS NULL").run(now, now, job.id);
    if (done.changes === 1) logEvent(db, { type: "job.work_submitted", actor: by, jobId: job.id, tradesmanId: tradesman.id, summary: `${tradesman.business_name || tradesman.name} sent in their before and after photos for ${job.ref}` }, now);
  })();
}

/** The files behind every work photo on a job, for deleting along with the job. */
export function workPhotoFiles(db: Db, jobId: string): string[] {
  return (db.prepare("SELECT file_key FROM work_photos WHERE job_id = ?").all(jobId) as { file_key: string }[]).map((r) => r.file_key);
}
