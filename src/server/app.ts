import "server-only";
import { databasePath, idChecksDir, seedDemoData, sessionSecret, uploadsDir } from "./config";
import { openDatabase, type Db } from "./db";
import { sweepOrphanMedia } from "./jobs";
import { takeStaleFiles } from "./invoices";
import { scrubBacklog } from "./scrub";
import { seedDemo } from "./seed";
import { deleteKeys } from "./storage";

/**
 * The running app's database handle. Opened on first use rather than at import,
 * so `next build` can load every route without creating a database, and kept on
 * `globalThis` so development hot-reloads don't open a second connection.
 */
type Holder = { db?: Db };
const holder: Holder = ((globalThis as { __sleakfixApp?: Holder }).__sleakfixApp ??= {});

export function db(): Db {
  if (holder.db) return holder.db;
  const database = openDatabase(databasePath());
  holder.db = database;

  const now = Date.now();
  if (seedDemoData()) seedDemo(database, { now, secret: sessionSecret(), uploadsRoot: uploadsDir() });

  // Clear out photos from forms that were started and abandoned.
  const stale = sweepOrphanMedia(database, now);
  if (stale.length > 0) void deleteKeys(uploadsDir(), stale);
  // And invoice files whose invoice has since gone. (The admin's invoice list does this as it goes, too.)
  void deleteKeys(uploadsDir(), takeStaleFiles(database));

  // Blank the location notes in any file stored before that was done on the way in.
  void scrubBacklog(database, uploadsDir(), now).catch((error) => console.error("[scrub] backlog failed", error));

  return database;
}

export const secret = sessionSecret;
export const uploadsRoot = uploadsDir;
export const idChecksRoot = idChecksDir;

/**
 * The current time, for server components. They render once per request, after
 * `connection()`, so reading the clock is correct there; going through this
 * function keeps that decision in one place.
 */
export function clock(): number {
  return Date.now();
}
