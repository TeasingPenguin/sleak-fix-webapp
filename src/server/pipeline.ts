import { JOB_STATUS_IDS, isWonStatus, type JobStatus } from "@/lib/categories";
import type { PaymentInput, QuoteInput } from "@/lib/schemas";
import { checkMove, stageOf, type Movable, type StageId } from "@/lib/stages";
import { ukDay } from "@/lib/late";
import { noWorkBefore, recordBooked, tradesmanAgreement, type Signer } from "./agreements";
import type { Db, InvoiceRow, JobRow, QuoteRow, TradesmanRow } from "./db";
import { AppError, badRequest, conflict } from "./errors";
import { logEvent } from "./events";
import { dropUnpaidInvoice, ensureInvoice, invoiceForJob, payInvoice, unpayInvoice } from "./invoices";
import { FORGET_WINNER, requireJob, restoreTarget, setJobStatus } from "./jobs";
import { askWhenFinished } from "./payments";
import { assertNotSending } from "./payouts";
import { awardQuote, quoteFor, submitQuote } from "./quotes";

/**
 * Moving a job along: the one place where a job's status, its prices and its
 * invoice are changed together, so they can't fall out of step.
 *
 * The admin moves jobs between stages (the board, the sheet and the buttons in
 * the job window all end up in `moveJob`). The tradesman who has a job can
 * confirm it, hand it back, or say it is finished.
 */

const statusOf = (job: JobRow): JobStatus => ((JOB_STATUS_IDS as readonly string[]).includes(job.status) ? (job.status as JobStatus) : "open");

function movable(db: Db, job: JobRow, invoice: InvoiceRow | undefined): Movable {
  const live = db.prepare("SELECT COUNT(*) AS n FROM quotes WHERE job_id = ? AND status = 'submitted'").get(job.id) as { n: number };
  return { status: statusOf(job), invoice: invoice ?? null, internal: job.internal_at != null, teamJob: Boolean(job.team_job), hasWinner: Boolean(job.awarded_quote_id), livePrices: live.n, archivedFrom: job.archived_from };
}

/** The stage a job is in right now. */
export function stageOfJob(db: Db, job: JobRow): StageId {
  return stageOf({ status: statusOf(job), invoice: invoiceForJob(db, job.id) ?? null, internal: job.internal_at != null });
}

export type Payment = {
  /** When the money was sent. */
  paidAt: number;
  /** The reference on the bank transfer, or a note such as "cash". */
  ref: string;
  /** Set when the admin is paying a tradesman whose before and after photos aren't in, knowing they aren't. */
  withoutPhotos?: boolean;
};

/** Turns what the payment form sends into a payment. A date with no time is taken as midday, so it reads as that day anywhere in the UK. */
export function toPayment(input: PaymentInput, now: number): Payment {
  const paidAt = input.paidOn ? Date.parse(`${input.paidOn}T12:00:00Z`) : now;
  if (paidAt > now + 36 * 3_600_000) throw badRequest("That date is in the future.", { paidOn: "That date is in the future" });
  return { paidAt, ref: input.ref, withoutPhotos: input.withoutPhotos };
}

/**
 * Moves a job to a stage and does whatever that stage implies.
 *
 * - Into Awarded or In progress with nobody chosen yet: `quoteId` says whose
 *   price to accept, as if agreed with the customer over the phone, and
 *   `customerPricePence` what they agreed to pay (left out, it is that price's
 *   own figure). Without `quoteId` the move is refused with `needs_winner`.
 * - Into Completed: the tradesman's invoice is raised, and the customer is asked to pay where that is the app's to do.
 * - Into Paid: the invoice is marked paid, which needs `payment`.
 * - Back out of Completed: the unpaid invoice is taken away again.
 * - Back to Open or Paused: every price is live again and the agreement is forgotten.
 * - Into Internal: finished, done by the business itself, so its unpaid invoice goes and no other is
 *   raised (`ensureInvoice`, `payInvoice`). The customer is still asked to pay as for any finished job.
 *   Moving it anywhere else takes the mark off again (Jordan, 11 December 2026).
 */
export function moveJob(db: Db, jobId: string, to: StageId, options: { now: number; quoteId?: string; customerPricePence?: number; payment?: Payment }): JobRow {
  const { now } = options;
  return db.transaction((): JobRow => {
    let job = requireJob(db, jobId);
    // Nothing moves while its tradesman is being paid through Stripe this moment (payouts.ts): the invoice is about to be paid.
    assertNotSending(db, job.id);

    // Out of the archive: back to where it was first, then on from there.
    if (job.status === "archived" && to !== "archived") {
      job = setJobStatus(db, job.id, restoreTarget(job), now, { summary: `${job.ref} ${job.title} was restored` });
      if (job.status === "completed") ensureInvoice(db, job, now);
    }

    const invoice = invoiceForJob(db, job.id);
    const state = movable(db, job, invoice);
    const check = checkMove(state, to);
    if (check.kind === "same") return job;
    if (check.kind === "blocked") throw conflict(check.reason, "move_blocked");

    if (check.kind === "needs_winner") {
      if (!options.quoteId) throw new AppError(409, "needs_winner", "Choose which price to accept.");
      // A price can only be accepted on an open or paused job.
      if (job.status !== "open" && job.status !== "paused") job = setJobStatus(db, job.id, "open", now);
      job = awardQuote(db, job.id, options.quoteId, now, { by: "admin", pricePence: options.customerPricePence });
    }

    if (job.team_job && to === "paid") throw conflict("Internal team jobs have no subcontractor to pay.", "internal_job");
    if (job.team_job && job.internal_at != null && to === "completed") return job;
    // Leaving Internal for another stage takes the mark off first, so a finished job gets its invoice again.
    if (to !== "internal" && to !== "archived" && job.internal_at != null) {
      db.prepare("UPDATE jobs SET internal_at = NULL, updated_at = ? WHERE id = ?").run(now, job.id);
      job = requireJob(db, job.id);
    }

    switch (to) {
      case "archived":
        return setJobStatus(db, job.id, "archived", now);

      case "internal": {
        job = setJobStatus(db, job.id, "completed", now);
        db.prepare("UPDATE jobs SET internal_at = ?, updated_at = ? WHERE id = ?").run(now, now, job.id);
        // Nobody to pay: an invoice raised before it was marked goes (a paid one was turned away by checkMove).
        dropUnpaidInvoice(db, job.id);
        logEvent(db, { type: "job.internal", actor: "admin", jobId: job.id, summary: `${job.ref} ${job.title} marked as an internal job: done by you, with no tradesman to pay` }, now);
        job = requireJob(db, job.id);
        askWhenFinished(db, job, now);
        return requireJob(db, job.id);
      }

      case "paused":
      case "open":
      case "awarded":
      case "in_progress":
        job = setJobStatus(db, job.id, to, now);
        dropUnpaidInvoice(db, job.id);
        return requireJob(db, job.id);

      case "completed":
        // Dragged back from Paid: the job stays finished, the payment is undone.
        if (invoice?.status === "paid" && job.status === "completed") {
          unpayInvoice(db, invoice.id, now);
          return requireJob(db, job.id);
        }
        job = setJobStatus(db, job.id, "completed", now);
        ensureInvoice(db, job, now, "admin");
        askWhenFinished(db, job, now);
        return requireJob(db, job.id);

      case "paid": {
        if (!options.payment) throw new AppError(409, "needs_payment", "Say when it was paid and with what reference.");
        job = setJobStatus(db, job.id, "completed", now);
        askWhenFinished(db, job, now);
        const due = ensureInvoice(db, job, now, "admin");
        if (!due) throw conflict("Nobody has been awarded this job, so there's nobody to pay.", "move_blocked");
        if (due.status !== "paid") payInvoice(db, due.id, options.payment, now);
        return requireJob(db, job.id);
      }
    }
  })();
}

const tradeName = (t: TradesmanRow) => t.business_name || t.name;

/**
 * Says who is doing, or did, a job that is under way or done, with their price, whether nobody
 * is on it yet (the business did it itself, or it was agreed off the app) or somebody else is
 * (Jordan, 11 December 2026: the admin can put anybody on a job at any point). The price goes
 * through `submitQuote` and is accepted by the admin through `awardQuote` like any other; both
 * only work on an open job, so it is open for the length of this transaction and nobody can see
 * it in between. The job stays in its stage.
 *
 * Changing who is on it forgets what hung on the last one's acceptance (`FORGET_WINNER`): their
 * booking, the day agreed, their unpaid invoice, and the customer's ticked boxes, which were for
 * that price, so a customer shown prices is asked to tick them again. What the customer was
 * charged stays the same, and so does anything they were asked to pay, or have paid. A tradesman
 * already paid for the job can't be swapped out: undo that payment first.
 */
export function assignWinner(db: Db, jobId: string, tradesman: TradesmanRow, input: QuoteInput, now: number, confirmSubcontract = false): JobRow {
  return db.transaction((): JobRow => {
    const job = requireJob(db, jobId);
    assertNotSending(db, jobId);
    if (!isWonStatus(job.status)) throw conflict("This is for a job that's under way or done. Add a price in the usual way.", "job_closed");
    const invoice = invoiceForJob(db, jobId);
    if (job.awarded_quote_id && invoice?.status === "paid") {
      throw conflict("You've already paid the tradesman for this job. Drag it back to Completed to undo that payment first.", "move_blocked");
    }
    // A manual Internal override must not silently swallow an outside invoice.
    if ((job.internal_at != null || job.team_job) && !tradesman.team_member && !confirmSubcontract)
      throw conflict("Confirm the switch from internal work to a subcontractor before assigning this job.", "confirm_subcontract");
    const stage = job.status;
    const charge = job.customer_price_pence;
    const was = job.awarded_quote_id
      ? (db.prepare("SELECT t.* FROM quotes q JOIN tradesmen t ON t.id = q.tradesman_id WHERE q.id = ?").get(job.awarded_quote_id) as TradesmanRow | undefined)
      : undefined;
    if (job.awarded_quote_id) {
      db.prepare("UPDATE quotes SET status = 'declined', updated_at = ? WHERE id = ?").run(now, job.awarded_quote_id);
      db.prepare(`UPDATE jobs SET ${FORGET_WINNER} WHERE id = ?`).run(jobId);
      dropUnpaidInvoice(db, jobId);
    }
    db.prepare("UPDATE jobs SET status = 'open' WHERE id = ?").run(jobId);
    const quote = submitQuote(db, { job: requireJob(db, jobId), tradesman, input, by: "admin" }, now);
    // A charge the customer already had stands; otherwise it is this price's own figure.
    awardQuote(db, jobId, quote.id, now, { by: "admin", pricePence: charge ?? undefined });
    // Back where it was, with when it got there unchanged, and still asking for what it was asking for.
    db.prepare(
      "UPDATE jobs SET internal_at = CASE WHEN team_job = 1 AND ? = 'completed' THEN ? ELSE NULL END, status = ?, status_changed_at = ?, payment_asked_at = ?, payment_due_on = ?, late_fee_pence = ?, late_fee_note = ?, updated_at = ? WHERE id = ?",
    ).run(stage, now, stage, job.status_changed_at, job.payment_asked_at, job.payment_due_on, job.late_fee_pence, job.late_fee_note, now, jobId);
    if (stage === "completed") ensureInvoice(db, requireJob(db, jobId), now, "admin");
    if (was && was.id !== tradesman.id) {
      logEvent(
        db,
        { type: "job.reassigned", actor: "admin", jobId, tradesmanId: tradesman.id, summary: `${job.ref} ${job.title} moved from ${tradeName(was)} to ${tradeName(tradesman)}` },
        now,
      );
    }
    return requireJob(db, jobId);
  })();
}

/* ------------------------------ the tradesman's side ------------------------------ */

/** This tradesman's accepted price on a job that is theirs, or an error saying it isn't. */
function requireWon(db: Db, job: JobRow, tradesman: TradesmanRow): QuoteRow {
  const quote = quoteFor(db, job.id, tradesman.id);
  if (!quote || quote.status !== "accepted" || job.awarded_quote_id !== quote.id || !isWonStatus(job.status)) {
    throw conflict("This job isn't yours.", "not_yours");
  }
  return quote;
}

/** The boxes a tradesman ticked, and how they were let in. */
export type Signed = { ticked: readonly string[]; signer: Signer };

/**
 * The tradesman saying yes to a job they have been awarded. It moves to In
 * progress. When it is the tradesman themselves, it only moves once they have
 * ticked every box (`signed`), and the two are written down together. The
 * admin can still book a job in for somebody; that tradesman is then asked to
 * tick the boxes the next time they open it (`agreeToJob`).
 */
export function confirmJob(db: Db, job: JobRow, tradesman: TradesmanRow, by: "tradesman" | "admin", now: number, signed?: Signed): JobRow {
  const quote = requireWon(db, job, tradesman);
  if (job.status !== "awarded") return job;
  return db.transaction((): JobRow => {
    if (by === "tradesman") recordBooked(db, job, tradesman, quote, signed?.ticked ?? [], signed?.signer ?? { via: "pin", address: "", agent: "" }, now);
    return setJobStatus(db, job.id, "in_progress", now, {
      actor: by,
      summary: by === "admin" ? `You confirmed ${job.ref} ${job.title} for ${tradeName(tradesman)}` : `${tradeName(tradesman)} confirmed ${job.ref} ${job.title} and agreed to the terms`,
    });
  })();
}

/** A tradesman ticking the boxes for a job that was booked in for them. Only ever the tradesman: nobody can agree on their behalf. */
export function agreeToJob(db: Db, job: JobRow, tradesman: TradesmanRow, signed: Signed, now: number): JobRow {
  const quote = requireWon(db, job, tradesman);
  if (job.status === "awarded") throw conflict("Book the job in first.", "not_booked");
  if (tradesmanAgreement(db, job)) return job;
  db.transaction(() => {
    recordBooked(db, job, tradesman, quote, signed.ticked, signed.signer, now);
    logEvent(db, { type: "job.terms", actor: "tradesman", jobId: job.id, tradesmanId: tradesman.id, summary: `${tradeName(tradesman)} agreed to the terms for ${job.ref} ${job.title}` }, now);
  })();
  return requireJob(db, job.id);
}

/**
 * The tradesman giving a job back before the work is done. Their price is
 * withdrawn, everyone else's is live again, and the job is back on the map for
 * the admin to choose somebody else.
 */
export function handBackJob(db: Db, job: JobRow, tradesman: TradesmanRow, by: "tradesman" | "admin", now: number): JobRow {
  const quote = requireWon(db, job, tradesman);
  if (db.prepare("SELECT 1 FROM cancel_requests WHERE job_id=? AND outcome IS NULL").get(job.id)) throw conflict("Resolve the cancellation before handing this job back.");
  if (job.status === "completed") throw conflict("This job is finished, so it can't be handed back.", "job_closed");
  db.transaction(() => {
    db.prepare("UPDATE quotes SET status = 'submitted', updated_at = ? WHERE job_id = ? AND status = 'declined'").run(now, job.id);
    db.prepare("UPDATE quotes SET status = 'withdrawn', updated_at = ? WHERE id = ?").run(now, quote.id);
    db.prepare(`UPDATE jobs SET status = 'open', ${FORGET_WINNER}, status_changed_at = ?, updated_at = ? WHERE id = ?`).run(now, now, job.id);
    dropUnpaidInvoice(db, job.id);
    logEvent(
      db,
      {
        type: "job.handed_back",
        actor: by,
        jobId: job.id,
        tradesmanId: tradesman.id,
        summary: `${tradeName(tradesman)} can't do ${job.ref} ${job.title}. It's open for prices again`,
      },
      now,
    );
  })();
  return requireJob(db, job.id);
}

/** The tradesman saying the work is done. The job is completed and their invoice is raised. */
export function finishJob(db: Db, job: JobRow, tradesman: TradesmanRow, by: "tradesman" | "admin", now: number): JobRow {
  requireWon(db, job, tradesman);
  if (job.status === "completed") return job;
  if (noWorkBefore(job, ukDay(now))) throw conflict("Wait for the customer’s chosen start date.", "wait");
  if (db.prepare("SELECT 1 FROM cancel_requests WHERE job_id=? AND outcome IS NULL").get(job.id)) throw conflict("Resolve the cancellation first.");
  return db.transaction((): JobRow => {
    const done = setJobStatus(db, job.id, "completed", now, {
      actor: by,
      summary: by === "admin" ? `You marked ${job.ref} ${job.title} as finished for ${tradeName(tradesman)}` : `${tradeName(tradesman)} finished ${job.ref} ${job.title}`,
    });
    ensureInvoice(db, done, now, by);
    askWhenFinished(db, done, now);
    return requireJob(db, done.id);
  })();
}
