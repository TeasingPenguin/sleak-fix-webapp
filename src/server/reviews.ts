import { phoneDigits } from "@/lib/format";
import { attributesFrom, commentProblem, type ReviewBy } from "@/lib/reviews";
import type { AdminReview, ReviewDTO, ReviewSlot, ReviewSummary } from "@/lib/types";
import type { Db, JobRow, ReviewRow, TradesmanRow } from "./db";
import { badRequest, conflict, notFound } from "./errors";
import { logEvent } from "./events";
import { newId } from "./ids";

/**
 * Reviews both ways on a finished job (`lib/reviews.ts` says what each side
 * rates). One each, once the job is completed and the tradesman has signed off
 * their work, and only by the two people on it. Stars are shown at once;
 * written words only once the admin has passed them. Nobody is named: a
 * reader learns how somebody was rated, never by whom, or who they are.
 */

/** Who the customer is across jobs: their account when they have one, otherwise their mobile. */
export function customerKey(job: Pick<JobRow, "customer_account_id" | "customer_phone">): string {
  if (job.customer_account_id) return `a:${job.customer_account_id}`;
  const phone = phoneDigits(job.customer_phone ?? "");
  return phone ? `p:${phone}` : "";
}

/** The tradesman whose accepted price this finished, signed-off job is, or null when it can't be reviewed yet. */
function reviewable(db: Db, job: JobRow): string | null {
  if (job.status !== "completed" || job.work_submitted_at === null || !job.awarded_quote_id) return null;
  const row = db.prepare("SELECT tradesman_id FROM quotes WHERE id = ? AND job_id = ? AND status = 'accepted'").get(job.awarded_quote_id, job.id) as { tradesman_id: string } | undefined;
  return row?.tradesman_id ?? null;
}

const commentState = (row: ReviewRow): "none" | "waiting" | "shown" | "hidden" => (!row.comment ? "none" : row.comment_hidden ? "hidden" : row.comment_checked_at !== null ? "shown" : "waiting");

function dto(row: ReviewRow): ReviewDTO {
  return { id: row.id, rating: row.rating, scores: JSON.parse(row.scores) as Record<string, number>, comment: commentState(row) === "shown" ? row.comment : null, at: row.created_at };
}

const mineOn = (db: Db, jobId: string, by: ReviewBy) => db.prepare("SELECT * FROM reviews WHERE job_id = ? AND by_role = ?").get(jobId, by) as ReviewRow | undefined;

/** What one side can do about reviewing this job. `tradesmanId` is the viewer, for a tradesman. */
export function reviewSlot(db: Db, job: JobRow, by: ReviewBy, tradesmanId?: string): ReviewSlot | null {
  const winner = reviewable(db, job);
  if (by === "tradesman" && winner !== tradesmanId) return null;
  const mine = mineOn(db, job.id, by);
  if (!winner && !mine) return null;
  return { can: Boolean(winner) && !mine && (by === "tradesman" || customerKey(job) !== ""), mine: mine ? { ...dto(mine), comment: mine.comment || null, commentState: commentState(mine) } : null };
}

/** Leaves a review. Every attribute needs one to five stars; words are optional and checked. */
export function leaveReview(db: Db, job: JobRow, by: ReviewBy, input: { scores: Record<string, number>; comment?: string }, now: number, viewerTradesmanId?: string): ReviewRow {
  const winner = reviewable(db, job);
  if (!winner) throw conflict("A review can be left once the job is finished and signed off.", "not_yet");
  if (by === "tradesman" && winner !== viewerTradesmanId) throw notFound("That job isn't available.");
  const key = customerKey(job);
  if (!key) throw badRequest("This job has no customer to review.");
  const wanted = attributesFrom(by);
  const scores: Record<string, number> = {};
  for (const { id } of wanted) {
    const value = input.scores[id];
    if (!Number.isInteger(value) || value < 1 || value > 5) throw badRequest("Give every one between one and five stars.");
    scores[id] = value;
  }
  const comment = (input.comment ?? "").replace(/\s+/g, " ").trim();
  const tradesman = db.prepare("SELECT name, business_name FROM tradesmen WHERE id = ?").get(winner) as Pick<TradesmanRow, "name" | "business_name">;
  const names = [...tradesman.name.split(" "), tradesman.business_name, ...job.customer_name.split(" ")].filter(Boolean);
  const problem = comment ? commentProblem(comment, names) : null;
  if (problem) throw badRequest(`${problem}.`);
  const rating = Math.round((Object.values(scores).reduce((a, b) => a + b, 0) / wanted.length) * 10) / 10;
  const id = newId();
  try {
    db.prepare("INSERT INTO reviews (id, job_id, by_role, tradesman_id, customer_key, scores, rating, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, job.id, by, winner, key, JSON.stringify(scores), rating, comment, now);
  } catch {
    throw conflict("A review has already been left for this job.", "done");
  }
  if (comment) logEvent(db, { type: "job.review", actor: by, jobId: job.id, summary: `A review of ${job.ref} has words to check before anybody sees them` }, now);
  return db.prepare("SELECT * FROM reviews WHERE id = ?").get(id) as ReviewRow;
}

function summary(rows: { rating: number }[]): ReviewSummary | null {
  if (rows.length === 0) return null;
  return { rating: Math.round((rows.reduce((a, r) => a + r.rating, 0) / rows.length) * 10) / 10, reviews: rows.length };
}

/** A tradesman's reviews from customers. */
const ofTradesman = (db: Db, tradesmanId: string) => db.prepare("SELECT * FROM reviews WHERE tradesman_id = ? AND by_role = 'customer' ORDER BY created_at DESC").all(tradesmanId) as ReviewRow[];
/** A customer's reviews from tradesmen. */
const ofCustomer = (db: Db, key: string) => (key ? (db.prepare("SELECT * FROM reviews WHERE customer_key = ? AND by_role = 'tradesman' ORDER BY created_at DESC").all(key) as ReviewRow[]) : []);

export const tradesmanSummary = (db: Db, tradesmanId: string) => summary(ofTradesman(db, tradesmanId));
export const tradesmanReviews = (db: Db, tradesmanId: string): ReviewDTO[] => ofTradesman(db, tradesmanId).map(dto);
export const customerSummary = (db: Db, job: JobRow) => summary(ofCustomer(db, customerKey(job)));
export const customerReviews = (db: Db, job: JobRow): ReviewDTO[] => ofCustomer(db, customerKey(job)).map(dto);

/** The tradesman behind a price a customer may look at: one on offer to them, or the one they accepted. */
export function tradesmanForPrice(db: Db, jobId: string, quoteId: string): string | null {
  const row = db
    .prepare("SELECT q.tradesman_id AS who, q.status AS quote_status, j.status AS job_status, j.show_prices AS shown, j.awarded_quote_id AS winner FROM quotes q JOIN jobs j ON j.id = q.job_id WHERE q.id = ? AND q.job_id = ?")
    .get(quoteId, jobId) as { who: string; quote_status: string; job_status: string; shown: number; winner: string | null } | undefined;
  if (!row) return null;
  const onOffer = row.shown === 1 && row.job_status === "open" && row.quote_status === "submitted";
  const theirs = row.winner === quoteId && row.quote_status === "accepted" && ["awarded", "in_progress", "completed"].includes(row.job_status);
  return onOffer || theirs ? row.who : null;
}

/** Both reviews on a job, words and all, for the admin. */
export function adminReviews(db: Db, jobId: string): AdminReview[] {
  return (db.prepare("SELECT * FROM reviews WHERE job_id = ? ORDER BY created_at").all(jobId) as ReviewRow[]).map((row) => ({ id: row.id, by: row.by_role, rating: row.rating, scores: JSON.parse(row.scores) as Record<string, number>, comment: row.comment, commentState: commentState(row), at: row.created_at }));
}

/** The admin showing a review's words, or hiding them. The stars stay either way. */
export function decideReviewWords(db: Db, reviewId: string, show: boolean, now: number): string {
  const row = db.prepare("SELECT * FROM reviews WHERE id = ?").get(reviewId) as ReviewRow | undefined;
  if (!row) throw notFound("That review isn't there.");
  db.prepare("UPDATE reviews SET comment_checked_at = ?, comment_hidden = ? WHERE id = ?").run(show ? now : null, show ? 0 : 1, reviewId);
  return row.job_id;
}
