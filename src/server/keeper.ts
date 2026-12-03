import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { rm, stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import type { StorageDTO } from "@/lib/types";
import type { Db, KeptFileRow } from "./db";
import { conflict } from "./errors";
import { put, remove, signedUrl, type R2 } from "./r2";
import { resolveKey } from "./storage";

/**
 * Keeps videos in R2 instead of on this server, and backs up every video and
 * every before and after photo.
 *
 * - A job's video: one copy to play and one backup. Once both have been
 *   checked, the one here is deleted. The backup outlives the video by 30 days.
 * - A before or after file: the same for a video, while a photo stays here and
 *   is backed up. They are kept for six months after the job is finished,
 *   whether or not the job is deleted (Jordan, 1 December 2026).
 *
 * `kept_files` has a row for each, with no link to the job: it has to outlive it.
 */

const DAY = 86_400_000;
export const JOB_BACKUP_DAYS = 30;
export const WORK_MONTHS = 6;
/** How long a link to a video works: long enough to watch it, pause, and come back. */
const LINK_SECONDS = 2 * 60 * 60;
/** How long before trying again with a file that couldn't be dealt with. */
const RETRY_MS = 5 * 60_000;
/** A file not backed up after this long is something the admin is told about. */
const STUCK_MS = 60 * 60_000;

/** Every real file that should be kept, as it stands now. Uploads not on a job yet are left alone, as are examples. */
const WANTED = `
  SELECT m.file_key, 0 AS work, m.mime, j.id AS job_id, j.ref AS job_ref, j.title AS job_title, '' AS phase, m.created_at
    FROM media m JOIN jobs j ON j.id = m.job_id
   WHERE m.kind = 'video' AND m.scrubbed_at IS NOT NULL AND j.is_demo = 0
  UNION ALL
  SELECT w.file_key, 1, w.mime, j.id, j.ref, j.title, w.phase, w.created_at
    FROM work_photos w JOIN jobs j ON j.id = w.job_id
   WHERE j.is_demo = 0`;

export function sixMonthsAfter(at: number): number {
  const d = new Date(at);
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + WORK_MONTHS);
  // 31 August and six months is the end of February, not the start of March.
  if (d.getUTCDate() !== day) d.setUTCDate(0);
  return d.getTime();
}

/** When a deleted file's backup can go. */
export function backupUntil(row: Pick<KeptFileRow, "work" | "finished_at" | "gone_at">): number | null {
  if (row.gone_at === null) return null;
  return row.work ? sixMonthsAfter(row.finished_at ?? row.gone_at) : row.gone_at + JOB_BACKUP_DAYS * DAY;
}

export const backupKey = (row: Pick<KeptFileRow, "work" | "file_key">) => `${row.work ? "work" : "job"}/${row.file_key}`;

/** Brings `kept_files` up to date with the jobs. Returns the files of before and afters whose time is up. */
export function takeStock(db: Db, now: number): string[] {
  return db.transaction(() => {
    db.prepare(`INSERT OR IGNORE INTO kept_files (file_key, work, mime, job_id, job_ref, job_title, phase, created_at) ${WANTED}`).run();
    // Back on a job after being off one (it was restored): treated as new, so it is copied again.
    db.prepare(`UPDATE kept_files SET gone_at = NULL, main_gone_at = NULL, main_at = NULL, backup_at = NULL, local_gone_at = NULL WHERE gone_at IS NOT NULL AND file_key IN (SELECT file_key FROM (${WANTED}))`).run();
    // The six months start when the job is finished, and start again if it's reopened. Archiving a finished job changes nothing.
    db.prepare("UPDATE kept_files SET finished_at = ? WHERE work = 1 AND finished_at IS NULL AND gone_at IS NULL AND job_id IN (SELECT id FROM jobs WHERE status = 'completed')").run(now);
    db.prepare("UPDATE kept_files SET finished_at = NULL WHERE work = 1 AND gone_at IS NULL AND job_id IN (SELECT id FROM jobs WHERE status NOT IN ('completed', 'archived'))").run();
    // Not while the tradesman is still to be paid: the photos are what that payment is made on.
    const done = (
      db.prepare("SELECT * FROM kept_files k WHERE work = 1 AND gone_at IS NULL AND finished_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.job_id = k.job_id AND i.status = 'due')").all() as KeptFileRow[]
    ).filter((k) => sixMonthsAfter(k.finished_at as number) <= now);
    for (const k of done) db.prepare("DELETE FROM work_photos WHERE file_key = ?").run(k.file_key);
    db.prepare("UPDATE kept_files SET gone_at = ? WHERE gone_at IS NULL AND file_key NOT IN (SELECT file_key FROM media) AND file_key NOT IN (SELECT file_key FROM work_photos)").run(now);
    return done.map((k) => k.file_key);
  })();
}

async function md5Of(path: string): Promise<string> {
  const hash = createHash("md5");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}

/** Copies a file that is still wanted, then deletes this server's copy of a video. */
async function save(db: Db, r2: R2, root: string, row: KeptFileRow): Promise<void> {
  const path = resolveKey(root, row.file_key);
  if (!path) throw new Error("that file's name isn't one of ours");
  const video = row.mime.startsWith("video/");
  const set = (column: "main_at" | "backup_at" | "local_gone_at") => db.prepare(`UPDATE kept_files SET ${column} = ? WHERE file_key = ?`).run(Date.now(), row.file_key);
  if (row.backup_at === null || (video && row.main_at === null)) {
    const file = { path, bytes: (await stat(path)).size, md5: await md5Of(path), mime: row.mime };
    db.prepare("UPDATE kept_files SET bytes = ?, md5 = ? WHERE file_key = ?").run(file.bytes, file.md5, row.file_key);
    if (row.backup_at === null) {
      await put(r2, r2.backup, backupKey(row), file);
      set("backup_at");
    }
    if (video && row.main_at === null) {
      await put(r2, r2.main, row.file_key, file);
      set("main_at");
    }
  }
  if (video) {
    // Both copies have been checked by now. The row says so first, so there's never a moment it can't be played.
    await rm(path, { force: true });
    set("local_gone_at");
  }
}

/** Clears up after a file that is no longer on a job. */
async function clear(db: Db, r2: R2, row: KeptFileRow, now: number): Promise<void> {
  if (row.main_gone_at === null && (await remove(r2, r2.main, row.file_key))) db.prepare("UPDATE kept_files SET main_gone_at = ? WHERE file_key = ?").run(now, row.file_key);
  const until = backupUntil(row);
  // Still locked is fine: it is asked again later.
  if (until !== null && until <= now && (await remove(r2, r2.backup, backupKey(row)))) db.prepare("DELETE FROM kept_files WHERE file_key = ?").run(row.file_key);
}

const holder = globalThis as { __sleakfixKeeperWaits?: Map<string, number> };

/** One look at everything. One file's trouble never stops the rest. */
export async function keepFiles(db: Db, r2: R2, root: string, now: number): Promise<void> {
  const waits = (holder.__sleakfixKeeperWaits ??= new Map());
  const over = takeStock(db, now);
  for (const key of over) {
    const path = resolveKey(root, key);
    if (path) await rm(path, { force: true });
  }
  const rows = db
    .prepare(
      `SELECT * FROM kept_files
        WHERE (gone_at IS NULL AND (backup_at IS NULL OR (mime LIKE 'video/%' AND local_gone_at IS NULL)))
           OR gone_at IS NOT NULL
        ORDER BY created_at, file_key`,
    )
    .all() as KeptFileRow[];
  for (const row of rows) {
    if ((waits.get(row.file_key) ?? 0) > now) continue;
    if (row.gone_at !== null && row.main_gone_at !== null && (backupUntil(row) as number) > now) continue;
    try {
      if (row.gone_at === null) await save(db, r2, root, row);
      else {
        await clear(db, r2, row, now);
        // A backup that is due but still locked is looked at again later, not on every pass.
        waits.set(row.file_key, now + RETRY_MS);
        continue;
      }
      waits.delete(row.file_key);
    } catch (error) {
      waits.set(row.file_key, now + RETRY_MS);
      console.error("[keeper] couldn't deal with a file", row.file_key, error instanceof Error ? error.message : error);
    }
  }
}

/** Where to play a video that isn't on this server any more. The caller has already checked that this viewer may see it. */
export function keptUrl(db: Db, r2: R2 | null, fileKey: string, mime: string, method: "GET" | "HEAD", now: number): string | null {
  if (!r2) return null;
  const row = db.prepare("SELECT 1 FROM kept_files WHERE file_key = ? AND main_at IS NOT NULL AND main_gone_at IS NULL").get(fileKey);
  return row ? signedUrl(r2, fileKey, { mime, seconds: LINK_SECONDS, method, now }) : null;
}

const UNSAVED = `SELECT COUNT(*) AS n FROM (${WANTED}) w LEFT JOIN kept_files k ON k.file_key = w.file_key WHERE k.backup_at IS NULL`;

/** Refuses to delete a job while anything on it has no backup yet: those files would be gone for good. */
export function assertBackedUp(db: Db, jobId: string): void {
  const { n } = db.prepare(`${UNSAVED} AND w.job_id = ?`).get(jobId) as { n: number };
  if (n > 0) throw conflict("This job's files are still being backed up. Try again in a few minutes, or archive the job instead.", "backing_up");
}

/** How it's going, for the admin. */
export function storageState(db: Db, r2: R2 | null, now: number): StorageDTO {
  if (!r2) return { on: false, waiting: 0, stuck: 0 };
  const { n: waiting } = db.prepare(UNSAVED).get() as { n: number };
  const { n: stuck } = db.prepare(`${UNSAVED} AND w.created_at < ?`).get(now - STUCK_MS) as { n: number };
  return { on: true, waiting, stuck };
}
