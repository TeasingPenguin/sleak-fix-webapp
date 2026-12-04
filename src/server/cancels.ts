import type { AdminCancel, CustomerCancel, TradeCancel } from "@/lib/types";
import { ukMoment } from "@/lib/visit";
import type { CancelRequestRow, Db, JobRow } from "./db";
import { badRequest, conflict, notFound } from "./errors";
import { logEvent } from "./events";
import { newId } from "./ids";
import { requireJob } from "./jobs";
import { moveJob } from "./pipeline";

/**
 * A customer asking to cancel a job whose price they accepted (Jordan, 3
 * December 2026). Asking doesn't cancel anything: the request waits until the
 * tradesman agrees, or the admin has checked what has been done and decides.
 * Either cancels the job (it is archived, with its agreement kept as the
 * record). The admin can also refuse, with a note the customer is shown, and
 * the customer can take the request back while it waits.
 */

const DAY = 86_400_000;
export const CANCEL_DAYS = 14;
export const REASON_MAX = 500;

/** The stages in which there is an agreed price to cancel. */
const CANCELLABLE = ["awarded", "in_progress"];

export const openCancel = (db: Db, jobId: string) => db.prepare("SELECT * FROM cancel_requests WHERE job_id = ? AND outcome IS NULL").get(jobId) as CancelRequestRow | undefined;
/** The latest request on a job, open or decided. */
const latest = (db: Db, jobId: string) => db.prepare("SELECT * FROM cancel_requests WHERE job_id = ? ORDER BY asked_at DESC, rowid DESC LIMIT 1").get(jobId) as CancelRequestRow | undefined;

/** What the admin needs to decide, worked out from the job: how long since the price was accepted, and whether anything has started. */
export function cancelFacts(db: Db, job: JobRow, now: number): AdminCancel["facts"] {
  const days = job.accepted_at === null ? null : Math.floor((now - job.accepted_at) / DAY);
  const visitAt = job.start_on && job.start_agreed_at !== null ? ukMoment(job.start_on, job.start_time ?? "00:00") : null;
  const photos = (db.prepare("SELECT count(*) AS n FROM work_photos WHERE job_id = ?").get(job.id) as { n: number }).n;
  const household = job.paying_as !== "business";
  const visitPassed = visitAt !== null && visitAt <= now;
  const started = job.status !== "awarded" && (visitPassed || photos > 0 || job.work_submitted_at !== null);
  return {
    daysSinceAccepted: days,
    within14: household && days !== null && days < CANCEL_DAYS,
    household,
    earlyStart: job.early_start === null ? null : job.early_start === 1,
    stage: job.status,
    visit: job.start_on && job.start_agreed_at !== null ? { day: job.start_on, time: job.start_time, passed: visitPassed } : null,
    workPhotos: photos,
    workSubmitted: job.work_submitted_at !== null,
    nothingStarted: !started,
  };
}

/** The customer asks. Only on a job with an agreed price, one request at a time. */
export function requestCancel(db: Db, jobId: string, reason: string, now: number): CancelRequestRow {
  return db.transaction(() => {
    const job = requireJob(db, jobId);
    if (!CANCELLABLE.includes(job.status) || !job.awarded_quote_id) throw conflict("This job can't be cancelled from here. Get in touch with us instead.", "not_cancellable");
    if (openCancel(db, job.id)) throw conflict("You've already asked to cancel this job. We're checking it.", "already_asked");
    const words = reason.replace(/\s+/g, " ").trim();
    if (words.length > REASON_MAX) throw badRequest(`Keep it under ${REASON_MAX} characters.`);
    const winner = db.prepare("SELECT tradesman_id FROM quotes WHERE id = ?").get(job.awarded_quote_id) as { tradesman_id: string } | undefined;
    const id = newId();
    db.prepare("INSERT INTO cancel_requests (id, job_id, quote_id, tradesman_id, reason, asked_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, job.id, job.awarded_quote_id, winner?.tradesman_id ?? null, words, now);
    logEvent(db, { type: "job.cancel_asked", actor: "customer", jobId: job.id, summary: `The customer asked to cancel ${job.ref} ${job.title}. Check what's been done, then decide` }, now);
    return db.prepare("SELECT * FROM cancel_requests WHERE id = ?").get(id) as CancelRequestRow;
  })();
}

/** The customer takes their request back while it waits. */
export function withdrawCancel(db: Db, jobId: string, now: number): void {
  const open = openCancel(db, jobId);
  if (!open) throw notFound("There's no request to cancel this job.");
  db.prepare("UPDATE cancel_requests SET outcome = 'withdrawn', decided_by = 'customer', decided_at = ? WHERE id = ?").run(now, open.id);
  logEvent(db, { type: "job.cancel_withdrawn", actor: "customer", jobId, summary: `The customer no longer wants to cancel ${requireJob(db, jobId).ref}` }, now);
}

function cancelJob(db: Db, open: CancelRequestRow, by: "tradesman" | "admin", note: string, now: number): void {
  db.prepare("UPDATE cancel_requests SET outcome = 'cancelled', decided_by = ?, note = ?, decided_at = ?, trade_agreed_at = COALESCE(trade_agreed_at, CASE WHEN ? = 'tradesman' THEN ? END) WHERE id = ?").run(by, note, now, by, now, open.id);
  const job = moveJob(db, open.job_id, "archived", { now });
  logEvent(db, { type: "job.cancelled", actor: by, jobId: job.id, summary: by === "tradesman" ? `The tradesman agreed, so ${job.ref} ${job.title} is cancelled. Sort out anything the customer paid` : `${job.ref} ${job.title} was cancelled at the customer's request` }, now);
}

/** The tradesman whose price it is agrees, which cancels the job. */
export function tradeAgreesToCancel(db: Db, jobId: string, tradesmanId: string, now: number): void {
  db.transaction(() => {
    const open = openCancel(db, jobId);
    if (!open || open.tradesman_id !== tradesmanId) throw notFound("There's no request to cancel this job.");
    cancelJob(db, open, "tradesman", "", now);
  })();
}

/** The admin's decision, once they've checked. A refusal needs a note, which the customer is shown. */
export function decideCancel(db: Db, jobId: string, cancel: boolean, note: string, now: number): void {
  db.transaction(() => {
    const open = openCancel(db, jobId);
    if (!open) throw notFound("There's no request to cancel this job.");
    const words = note.replace(/\s+/g, " ").trim().slice(0, REASON_MAX);
    if (cancel) return cancelJob(db, open, "admin", words, now);
    if (words.length < 3) throw badRequest("Say why, so the customer knows.");
    db.prepare("UPDATE cancel_requests SET outcome = 'refused', decided_by = 'admin', note = ?, decided_at = ? WHERE id = ?").run(words, now, open.id);
    logEvent(db, { type: "job.cancel_refused", actor: "admin", jobId, summary: `The request to cancel ${requireJob(db, jobId).ref} was turned down` }, now);
  })();
}

/** What the customer is shown about cancelling: whether they can ask, and what became of the last time they did. */
export function customerCancel(db: Db, job: JobRow, now: number): CustomerCancel | null {
  const last = latest(db, job.id);
  const canAsk = CANCELLABLE.includes(job.status) && Boolean(job.awarded_quote_id) && !openCancel(db, job.id);
  if (!last || last.outcome === "withdrawn") return canAsk ? { state: "none", canAsk, askedAt: null, likelyFine: false, note: null } : null;
  if (last.outcome === null) {
    const facts = cancelFacts(db, job, now);
    return { state: "pending", canAsk: false, askedAt: last.asked_at, likelyFine: facts.within14 && facts.nothingStarted, note: null };
  }
  return { state: last.outcome, canAsk, askedAt: last.asked_at, likelyFine: false, note: last.note || null };
}

/** What the tradesman whose price it is is shown: that the customer has asked, never why. */
export function tradeCancel(db: Db, job: JobRow, tradesmanId: string): TradeCancel | null {
  const open = openCancel(db, job.id);
  return open && open.tradesman_id === tradesmanId ? { askedAt: open.asked_at } : null;
}

/** Everything about the open request, for the admin. */
export function adminCancel(db: Db, job: JobRow, now: number): AdminCancel | null {
  const open = openCancel(db, job.id);
  if (!open) return null;
  return { askedAt: open.asked_at, reason: open.reason, facts: cancelFacts(db, job, now) };
}
