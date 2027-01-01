import type { Db } from "./db";
import { forbidden } from "./errors";
export function checkNewWork(db: Db, viewer: string, now: number) {
  if (db.prepare("SELECT 1 FROM sanctions WHERE viewer=? AND kind IN ('week','investigate','remove') AND (until_at IS NULL OR until_at>?) AND reviewed IS NULL").get(viewer, now))
    throw forbidden("New work is suspended. Open Inbox → Reviews to appeal. Existing commitments and payments remain accessible.");
}
