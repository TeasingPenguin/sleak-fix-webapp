import type { ActivityDTO } from "@/lib/types";
import type { Db, EventRow } from "./db";

/** Who did something: the admin, a tradesman, a customer using their link, or the app itself. */
export type Actor = "admin" | "tradesman" | "customer" | "system";

/**
 * Appends to the activity log. The admin sees this as the feed of what has
 * happened: jobs arriving, prices coming in, links being opened.
 */
export function logEvent(
  db: Db,
  event: { type: string; actor: Actor; summary: string; jobId?: string | null; tradesmanId?: string | null; linkId?: string | null },
  now: number,
): void {
  db.prepare(
    "INSERT INTO events (type, actor, job_id, tradesman_id, link_id, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run(event.type, event.actor, event.jobId ?? null, event.tradesmanId ?? null, event.linkId ?? null, event.summary, now);
}

export function listEvents(db: Db, limit = 40): ActivityDTO[] {
  const rows = db.prepare("SELECT * FROM events ORDER BY created_at DESC, id DESC LIMIT ?").all(limit) as EventRow[];
  return rows.map((r) => ({ id: r.id, type: r.type, summary: r.summary, jobId: r.job_id, createdAt: r.created_at }));
}
