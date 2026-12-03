import { describe, expect, it } from "vitest";
import type { Db, JobRow } from "@/server/db";
import { requireJob } from "@/server/jobs";
import { addQuote, addTradesman, awardedJob, makeDb, NOW } from "./helpers";
import { customerReviews, customerSummary, decideReviewWords, leaveReview, reviewSlot, tradesmanForPrice, tradesmanReviews, tradesmanSummary } from "@/server/reviews";
import { commentProblem } from "@/lib/reviews";
import { addJob } from "./helpers";

const FIVE = { quality: 5, punctuality: 4, communication: 5, friendliness: 5, tidiness: 4 };
const OF_CUSTOMER = { communication: 5, friendliness: 5, ready: 4, described: 4 };

function finished(db: Db): { job: JobRow; tradesmanId: string } {
  const { job, tradesman } = awardedJob(db);
  db.prepare("UPDATE jobs SET status = 'completed', work_submitted_at = ? WHERE id = ?").run(NOW, job.id);
  return { job: requireJob(db, job.id), tradesmanId: tradesman.id };
}

describe("reviews", () => {
  it("can only be left once a job is finished and signed off, once each, by the two people on it", () => {
    const db = makeDb();
    const { job, tradesman } = awardedJob(db);
    expect(reviewSlot(db, job, "customer")).toBeNull();
    expect(() => leaveReview(db, job, "customer", { scores: FIVE }, NOW)).toThrow(/finished and signed off/);
    db.prepare("UPDATE jobs SET status = 'completed' WHERE id = ?").run(job.id);
    // Finished, but the tradesman hasn't signed off their work.
    expect(() => leaveReview(db, requireJob(db, job.id), "customer", { scores: FIVE }, NOW)).toThrow(/signed off/);
    db.prepare("UPDATE jobs SET work_submitted_at = ? WHERE id = ?").run(NOW, job.id);
    const done = requireJob(db, job.id);
    expect(reviewSlot(db, done, "customer")).toMatchObject({ can: true, mine: null });
    const other = addTradesman(db, "Other Person", "Other Plastering").row;
    expect(reviewSlot(db, done, "tradesman", other.id)).toBeNull();
    expect(() => leaveReview(db, done, "tradesman", { scores: OF_CUSTOMER }, NOW, other.id)).toThrow(/isn't available/);
    leaveReview(db, done, "customer", { scores: FIVE }, NOW);
    expect(() => leaveReview(db, done, "customer", { scores: FIVE }, NOW)).toThrow(/already/);
    leaveReview(db, done, "tradesman", { scores: OF_CUSTOMER }, NOW, tradesman.id);
    expect(reviewSlot(db, done, "customer")).toMatchObject({ can: false, mine: { rating: 4.6 } });
  });

  it("needs every attribute rated one to five, and refuses words with contact details or names", () => {
    const db = makeDb();
    const { job } = finished(db);
    expect(() => leaveReview(db, job, "customer", { scores: { quality: 5 } }, NOW)).toThrow(/every one/);
    expect(() => leaveReview(db, job, "customer", { scores: { ...FIVE, quality: 6 } }, NOW)).toThrow(/every one/);
    expect(() => leaveReview(db, job, "customer", { scores: FIVE, comment: "Call him on 07700 900123" }, NOW)).toThrow(/phone numbers/);
    expect(commentProblem("Dan was brilliant", ["Dan Hartley", "Dan", "Hartley"])).toMatch(/names/);
    expect(commentProblem("Great work, very tidy", ["Dan"])).toBeNull();
  });

  it("show stars at once and words only once the admin passes them, and never who wrote them", () => {
    const db = makeDb();
    const { job, tradesmanId } = finished(db);
    const review = leaveReview(db, job, "customer", { scores: FIVE, comment: "Lovely tidy job" }, NOW);
    expect(tradesmanSummary(db, tradesmanId)).toEqual({ rating: 4.6, reviews: 1 });
    expect(tradesmanReviews(db, tradesmanId)[0].comment).toBeNull();
    decideReviewWords(db, review.id, true, NOW);
    expect(tradesmanReviews(db, tradesmanId)[0].comment).toBe("Lovely tidy job");
    const text = JSON.stringify(tradesmanReviews(db, tradesmanId));
    for (const secret of [job.customer_name, job.customer_phone, job.ref, job.id]) expect(text).not.toContain(secret);
    decideReviewWords(db, review.id, false, NOW);
    expect(tradesmanReviews(db, tradesmanId)[0].comment).toBeNull();
  });

  it("follows the customer from job to job by their mobile, for tradesmen to read", () => {
    const db = makeDb();
    const { job, tradesmanId } = finished(db);
    leaveReview(db, job, "tradesman", { scores: OF_CUSTOMER }, NOW, tradesmanId);
    // The same customer's next job, seen by a tradesman pricing it.
    const next = addJob(db, { customerPhone: job.customer_phone } as never);
    expect(customerSummary(db, next)).toEqual({ rating: 4.5, reviews: 1 });
    expect(JSON.stringify(customerReviews(db, next))).not.toContain(tradesmanId);
    // Somebody else's job doesn't carry them.
    expect(customerSummary(db, addJob(db, { customerPhone: "07700 900777" } as never))).toBeNull();
  });

  it("are read by a customer only through a price on offer to them, or the one they accepted", () => {
    const db = makeDb();
    const open = addJob(db);
    const tradesman = addTradesman(db).row;
    const quote = addQuote(db, open, tradesman);
    db.prepare("UPDATE jobs SET show_prices = 0 WHERE id = ?").run(open.id);
    expect(tradesmanForPrice(db, open.id, quote.id)).toBeNull();
    db.prepare("UPDATE jobs SET show_prices = 1 WHERE id = ?").run(open.id);
    expect(tradesmanForPrice(db, open.id, quote.id)).toBe(tradesman.id);
    expect(tradesmanForPrice(db, addJob(db).id, quote.id)).toBeNull();
  });
});
