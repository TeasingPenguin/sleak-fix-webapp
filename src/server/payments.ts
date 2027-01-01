import { ukMoment } from "@/lib/visit";
import { BRAND } from "@/lib/brand";
import { categoryOf } from "@/lib/categories";
import { formatPence } from "@/lib/format";
import { addDays, daysBetween, lateCharge, ukDay, type LateCharge } from "@/lib/late";
import { LIMITS } from "@/lib/schemas";
import { isPayingAs } from "@/lib/terms";
import type { AdminBill, CustomerBill, CustomerPaymentDTO, TransferDetails } from "@/lib/types";
import type { CustomerPaymentRow, Db, JobRow } from "./db";
import { badRequest, conflict, notFound } from "./errors";
import { logEvent, type Actor } from "./events";
import { newPaymentId } from "./ids";
import { customerAgreement, noWorkBefore } from "./agreements";
import { getJob, requireJob } from "./jobs";
import { baseRates, payTerms } from "./settings";
import { CARD_MAX_PENCE, CARD_MIN_PENCE, cardsConnected, createCheckout, expireCheckout, readCheckout, StripeFailed, KLARNA_MAX_PENCE, KLARNA_MIN_PENCE, type Checkout, type Fetcher } from "./stripe";

/**
 * What a customer owes the business for a job, and what they have paid.
 *
 * The customer pays the business and the business pays the tradesman: the two
 * are separate records, and a tradesman is never sent anything from this
 * file. What is owed is what the admin is charging (`jobs.customer_price_pence`,
 * which starts as the price the customer agreed to) plus any charge for paying
 * late the admin has added, less whatever has come in.
 *
 * Nothing is asked for until the work is finished and the customer has been
 * asked (`payment_asked_at`). That happens by itself when a job is completed,
 * for jobs whose price the customer was shown and agreed to here; for any
 * other the admin asks, or doesn't. So turning this on asked nobody for money
 * for a job that was already being settled some other way.
 *
 * A payment comes in one of two ways. By card: the customer is sent to
 * Stripe's own page (`stripe.ts`), and whether they paid is always read back
 * from Stripe, never taken from the address they return to. Or the admin
 * writes down a transfer or cash they have received. Nothing here refunds
 * anybody, and nothing adds a late charge without the admin choosing to.
 */

type Env = Record<string, string | undefined>;
type Outside = { now: number; env?: Env; fetcher?: Fetcher };

/** How long a card payment that never reached Stripe is left before it is written off, so a crash can't block the next try. */
const UNSTARTED_MS = 2 * 60_000;
/**
 * The least time between two questions to Stripe about the same payment, unless one is forced. It
 * widens as the payment ages: somebody who has just paid is looking at a page that asks every couple
 * of seconds, and one that was started an hour ago and never finished is nobody's emergency. Without
 * this, a page left open on an unpaid checkout would ask all day, and the day's allowance of
 * questions (`STRIPE_REQUESTS_A_DAY`) is shared by every customer.
 */
export function askGapMs(ageMs: number): number {
  if (ageMs < 2 * 60_000) return 3_000;
  if (ageMs < 30 * 60_000) return 30_000;
  return 10 * 60_000;
}
/** A checkout with less than this left to run isn't handed out again: it could run out while they are typing. */
const NEARLY_OUT_MS = 20 * 60_000;

export function getPayment(db: Db, id: string): CustomerPaymentRow | undefined {
  if (!/^[A-Za-z0-9]{24,64}$/.test(id)) return undefined;
  return db.prepare("SELECT * FROM customer_payments WHERE id = ?").get(id) as CustomerPaymentRow | undefined;
}

export function paymentsForJob(db: Db, jobId: string): CustomerPaymentRow[] {
  return db.prepare("SELECT * FROM customer_payments WHERE job_id = ? ORDER BY created_at, id").all(jobId) as CustomerPaymentRow[];
}

export function paymentsByJob(db: Db, jobIds: string[]): Map<string, CustomerPaymentRow[]> {
  const out = new Map<string, CustomerPaymentRow[]>();
  if (jobIds.length === 0) return out;
  const marks = jobIds.map(() => "?").join(",");
  const rows = db.prepare(`SELECT * FROM customer_payments WHERE job_id IN (${marks}) ORDER BY created_at, id`).all(...jobIds) as CustomerPaymentRow[];
  for (const row of rows) out.set(row.job_id as string, [...(out.get(row.job_id as string) ?? []), row]);
  return out;
}

const openCard = (db: Db, jobId: string) => db.prepare("SELECT * FROM customer_payments WHERE job_id = ? AND status = 'open'").get(jobId) as CustomerPaymentRow | undefined;

/* --------------------------------- the sums --------------------------------- */

export type Sums = {
  /** What the job comes to before anything for paying late. Null when the admin hasn't a figure for it. */
  pricePence: number | null;
  lateFeePence: number;
  paidPence: number;
  duePence: number;
};

export function sumsOf(job: Pick<JobRow, "customer_price_pence" | "late_fee_pence">, payments: CustomerPaymentRow[]): Sums {
  const paidPence = payments.filter((p) => p.status === "paid").reduce((sum, p) => sum + p.amount_pence, 0);
  const total = (job.customer_price_pence ?? 0) + job.late_fee_pence;
  return { pricePence: job.customer_price_pence, lateFeePence: job.late_fee_pence, paidPence, duePence: Math.max(0, total - paidPence) };
}

/** Whether a customer is being asked to pay for a job: it is finished, they have been asked, and there is a figure to ask for. */
export function billed(job: Pick<JobRow, "status" | "payment_asked_at" | "payment_due_on" | "customer_price_pence">): boolean {
  return job.status === "completed" && job.payment_asked_at != null && job.payment_due_on != null && job.customer_price_pence != null;
}

/**
 * Whether a customer can pay before being asked (Jordan, 10 December 2026): from the moment they
 * have accepted the price and agreed the terms themselves, until the work is finished. Nothing is
 * due yet, so there's no due date and nothing is late; the figure is the one they agreed. A paid
 * job that is then cancelled is refunded by the admin, in Stripe: nothing here refunds.
 */
export function canPayEarly(db: Db, job: JobRow): boolean {
  // Once it's finished, the admin's ask (or stop) decides, as before.
  if (job.status !== "awarded" && job.status !== "in_progress") return false;
  if (job.customer_price_pence == null || job.accepted_at == null || job.legacy_terms === 1 || job.is_demo === 1) return false;
  const agreed = customerAgreement(db, job);
  return !!agreed && authorised(db, job) && !caseOpen(db, job.id);
}

/** A private change to the charge cannot silently extend an agreement. */
export function authorised(db:Db,job:JobRow){
 const agreement=customerAgreement(db,job);
 if(!agreement||job.customer_price_pence==null)return true;
 const approved=db.prepare("SELECT COALESCE(sum(amount),0) n FROM extras WHERE job_id=? AND quote_id=? AND decision='accept' AND created>=?").get(job.id,job.awarded_quote_id,job.accepted_at) as {n:number};
 return job.customer_price_pence<=(agreement.amount_pence??0)+approved.n;
}
export const caseOpen=(db:Db,id:string)=>!!db.prepare("SELECT 1 FROM cancel_requests WHERE job_id=? AND outcome IS NULL UNION ALL SELECT 1 FROM job_issues WHERE job_id=? AND resolved IS NULL").get(id,id);
export const payable = (db: Db, job: JobRow): boolean => !caseOpen(db,job.id) && authorised(db,job) && (billed(job) || canPayEarly(db, job));

/** Whether a card payment can be started for a job at all. Demo jobs can't: the site they sit on takes real money. */
function cardFor(job: Pick<JobRow, "is_demo">, env: Env): boolean {
  return cardsConnected(env) && job.is_demo !== 1;
}

/**
 * The business's bank account, for a customer paying by transfer. All or
 * nothing: part of a set of bank details is worse than none.
 */
export function transferDetails(env: Env): TransferDetails | null {
  const set = (value: string | undefined) => value?.trim() ?? "";
  const details = { name: set(env.PAY_BANK_NAME), accountNumber: set(env.PAY_BANK_ACCOUNT), sortCode: set(env.PAY_BANK_SORT_CODE), reference: set(env.PAY_BANK_REFERENCE) };
  return details.name && /^\d{8}$/.test(details.accountNumber) && /^\d{2}-\d{2}-\d{2}$/.test(details.sortCode) && details.reference ? details : null;
}

/** Whether Klarna is offered: only to a private customer, because Klarna doesn't allow business customers, and only for amounts it takes. */
function klarnaFor(job: Pick<JobRow, "paying_as">, duePence: number): boolean {
  return job.paying_as === "household" && duePence >= KLARNA_MIN_PENCE && duePence <= KLARNA_MAX_PENCE;
}

/**
 * What could be added to an overdue job for paying late, as of today, or null
 * when it isn't overdue. Worked out on what is still owed of the price itself,
 * never on a late charge already added. A customer who hasn't said how they
 * are paying is treated as a private one, which is the smaller of the two.
 */
export function suggestedLateFee(db: Db, job: JobRow, sums: Sums, now: number): LateCharge | null {
  if (!billed(job) || !job.payment_due_on || sums.pricePence == null) return null;
  const owed = Math.max(0, sums.pricePence - sums.paidPence);
  if (owed === 0) return null;
  const charge = lateCharge({
    amountPence: owed,
    dueDay: job.payment_due_on,
    today: ukDay(now),
    payingAs: isPayingAs(job.paying_as) ? job.paying_as : "household",
    history: baseRates(db),
    householdPercent: payTerms(db, now).householdPercent,
  });
  return charge.daysLate > 0 ? charge : null;
}

function paymentDTO(row: CustomerPaymentRow): CustomerPaymentDTO {
  return { id: row.id, method: row.method === "card" ? "card" : "manual", status: row.status, amountPence: row.amount_pence, paidAt: row.paid_at, ref: row.payment_ref, createdAt: row.created_at };
}

/** The bill as its customer sees it, or null when they aren't being asked for anything and have paid nothing. */
export function customerBill(job: JobRow, payments: CustomerPaymentRow[], now: number, env: Env = process.env, early = false): CustomerBill | null {
  const sums = sumsOf(job, payments);
  const asked = billed(job);
  // Paying early: what's left of the agreed price can be paid, with no date and nothing late.
  const open = asked || early;
  if (!open && sums.paidPence === 0) return null;
  const dueOn = asked ? job.payment_due_on : null;
  const card = open && sums.duePence >= CARD_MIN_PENCE && sums.duePence <= CARD_MAX_PENCE && cardFor(job, env);
  return {
    early: !asked && early,
    pricePence: sums.pricePence ?? 0,
    lateFeePence: asked ? sums.lateFeePence : 0,
    paidPence: sums.paidPence,
    duePence: open ? sums.duePence : 0,
    dueOn,
    overdue: asked && sums.duePence > 0 && dueOn !== null && daysBetween(dueOn, ukDay(now)) > 0,
    dueToday: dueOn === ukDay(now),
    card,
    klarna: card && klarnaFor(job, sums.duePence),
    // Where to send a transfer: only while something is owed, and never on a demo job.
    transfer: open && sums.duePence > 0 && job.is_demo !== 1 ? transferDetails(env) : null,
    payments: payments.filter((p) => p.status === "paid").map((p) => ({ amountPence: p.amount_pence, paidAt: p.paid_at ?? p.created_at, method: p.method === "card" ? ("card" as const) : ("manual" as const) })),
  };
}

/** The same job's money as the admin sees it: with what could be asked for, what has been tried, and what paying late could cost. */
export function adminBill(db: Db, job: JobRow, payments: CustomerPaymentRow[], now: number, env: Env = process.env): AdminBill {
  const sums = sumsOf(job, payments);
  const asked = billed(job);
  const dueOn = job.payment_asked_at != null ? job.payment_due_on : null;
  return {
    asked,
    askedAt: job.payment_asked_at,
    dueOn,
    pricePence: sums.pricePence,
    lateFeePence: sums.lateFeePence,
    lateFeeNote: job.late_fee_note,
    paidPence: sums.paidPence,
    duePence: sums.duePence,
    daysLate: asked && sums.duePence > 0 && dueOn ? Math.max(0, daysBetween(dueOn, ukDay(now))) : 0,
    suggested: suggestedLateFee(db, job, sums, now),
    card: cardFor(job, env),
    // What came to nothing is left out, bar a card payment that is still in flight.
    payments: payments.filter((p) => p.status === "paid" || p.status === "open").map(paymentDTO),
  };
}

/* ------------------------------ asking, and not asking ------------------------------ */

const who = (job: JobRow) => `${job.ref} ${job.title}`;

/**
 * Asks the customer to pay for a finished job, giving them the usual number
 * of days. Their page shows what is owed from then on. Asking again when they
 * have already been asked changes nothing: the date they were given stands.
 */
export function askForPayment(db: Db, jobId: string, now: number, actor: Actor = "admin"): JobRow {
  const job = requireJob(db, jobId);
  if (job.status !== "completed") throw conflict("Payment is asked for once the work is finished. Mark the job as completed first.", "not_finished");
  if (!authorised(db, job) || caseOpen(db, jobId) || noWorkBefore(job, ukDay(now))) throw conflict("Check the customer agreement, start date and open cases before billing.");
  if (job.customer_price_pence == null) throw conflict("Say what you're charging for this job first.", "no_price");
  if (job.payment_asked_at != null) return job;
  const dueOn = addDays(ukDay(now), payTerms(db, now).paymentDays);
  db.transaction(() => {
    db.prepare("UPDATE jobs SET payment_asked_at = ?, payment_due_on = ?, updated_at = ? WHERE id = ?").run(now, dueOn, now, jobId);
    logEvent(db, { type: "payment.asked", actor, jobId, summary: `The customer was asked for ${formatPence(job.customer_price_pence ?? 0)} for ${who(job)}, due ${dueOn}` }, now);
  })();
  return requireJob(db, jobId);
}

/**
 * Asks by itself when a job is finished, where that is safe to do: the
 * customer was shown the price here and it wasn't agreed before there were
 * terms. Anything else is the admin's to ask for.
 */
export function askWhenFinished(db: Db, job: JobRow, now: number): void {
  if (job.start_on && job.start_time && job.start_agreed_at && ukMoment(job.start_on, job.start_time) > now) return;
  if (!authorised(db, job) || caseOpen(db, job.id) || noWorkBefore(job, ukDay(now))) return;
  if (job.status !== "completed" || job.payment_asked_at != null || job.customer_price_pence == null) return;
  if (!job.awarded_quote_id || job.show_prices !== 1 || job.legacy_terms === 1 || job.is_demo === 1) return;
  if (sumsOf(job, paymentsForJob(db, job.id)).duePence === 0) return;
  askForPayment(db, job.id, now, "system");
}

/** Stops asking: the bill comes off the customer's page. What has been paid stays on record. Any card payment in flight should be closed by the caller. */
export function stopAsking(db: Db, jobId: string, now: number): JobRow {
  const job = requireJob(db, jobId);
  if (job.payment_asked_at == null) return job;
  db.transaction(() => {
    db.prepare("UPDATE jobs SET payment_asked_at = NULL, payment_due_on = NULL, updated_at = ? WHERE id = ?").run(now, jobId);
    logEvent(db, { type: "payment.stopped", actor: "admin", jobId, summary: `The customer is no longer being asked to pay for ${who(job)} here` }, now);
  })();
  return requireJob(db, jobId);
}

/** A charge for paying late, added by the admin or taken off again (`0`). Never added by the app on its own. */
export function setLateFee(db: Db, jobId: string, pence: number, note: string, now: number): JobRow {
  const job = requireJob(db, jobId);
  if (!Number.isInteger(pence) || pence < 0 || pence > LIMITS.chargeMaxPence) throw badRequest("Enter the late charge, like 12 or 12.50.", { lateFeePence: "Enter the late charge" });
  if (pence > 0 && !billed(job)) throw conflict("A late charge can only go on a job the customer has been asked to pay for.", "not_billed");
  if (pence === job.late_fee_pence && note === job.late_fee_note) return job;
  db.transaction(() => {
    db.prepare("UPDATE jobs SET late_fee_pence = ?, late_fee_note = ?, updated_at = ? WHERE id = ?").run(pence, pence === 0 ? "" : note.slice(0, 200), now, jobId);
    logEvent(db, { type: "payment.late_fee", actor: "admin", jobId, summary: pence === 0 ? `The late charge on ${who(job)} was taken off` : `A late charge of ${formatPence(pence)} was added to ${who(job)}` }, now);
  })();
  return requireJob(db, jobId);
}

/* ------------------------- payments the admin writes down ------------------------- */

/** A transfer or cash the admin has received, written down so the job shows as paid. */
export function recordPayment(db: Db, jobId: string, input: { amountPence: number; paidAt: number; ref: string }, now: number): CustomerPaymentRow {
  const job = requireJob(db, jobId);
  if (!Number.isInteger(input.amountPence) || input.amountPence < 1 || input.amountPence > LIMITS.chargeMaxPence) throw badRequest("Enter how much they paid.", { amountPence: "Enter how much they paid" });
  if (input.paidAt > now + 36 * 3_600_000) throw badRequest("That date is in the future.", { paidOn: "That date is in the future" });
  if (
    input.ref.trim() &&
    db
      .prepare("SELECT 1 FROM customer_payments WHERE job_id=? AND status='paid' AND method='manual' AND amount_pence=? AND paid_at=? AND payment_ref=?")
      .get(jobId, input.amountPence, input.paidAt, input.ref.slice(0, 80))
  )
    throw conflict("This receipt is already recorded. Use a distinct bank reference for a separate payment.", "duplicate_receipt");
  const id = newPaymentId();
  db.transaction(() => {
    db.prepare(
      `INSERT INTO customer_payments (id, job_id, job_ref, method, status, amount_pence, payment_ref, paid_at, cleared_at, is_demo, created_at, updated_at)
       VALUES (?, ?, ?, 'manual', 'paid', ?, ?, ?, ?, ?, ?, ?)`,
      // Written down by the admin once it is in their bank, so it cleared the day they say it was paid (a payout to the tradesman can be planned from it).
    ).run(id, job.id, job.ref, input.amountPence, input.ref.slice(0, 80), input.paidAt, input.paidAt, job.is_demo, now, now);
    // Nothing was being charged (a job put in for the customer and settled off the app): what they paid is the charge.
    // Never over one a customer agreed to.
    const setsCharge = job.customer_price_pence == null && job.accepted_at == null;
    if (setsCharge) db.prepare("UPDATE jobs SET customer_price_pence = ?, updated_at = ? WHERE id = ?").run(input.amountPence, now, jobId);
    logEvent(db, { type: "payment.recorded", actor: "admin", jobId, summary: `You recorded ${formatPence(input.amountPence)} from the customer for ${who(job)}${setsCharge ? ", which is now what you charge" : ""}` }, now);
  })();
  return getPayment(db, id) as CustomerPaymentRow;
}

/** Takes back a payment the admin wrote down by mistake. A card payment is a fact, and can't be taken back from here. */
export function undoPayment(db: Db, paymentId: string, now: number): void {
  const payment = getPayment(db, paymentId);
  if (!payment) throw notFound("That payment no longer exists.");
  if (payment.method !== "manual") throw conflict("A card payment can't be undone here. Refund it in Stripe, then change what you're charging.", "card_payment");
  if (payment.status !== "paid") return;
  const balance = db.prepare(`SELECT coalesce(sum(amount_pence),0) AS remaining,
    (SELECT coalesce(sum(amount),0) FROM refunds WHERE job_id=?) AS refunded
    FROM customer_payments WHERE job_id=? AND status='paid' AND id!=?`).get(payment.job_id,payment.job_id,paymentId) as {remaining:number;refunded:number};
  if (balance.remaining < balance.refunded) throw conflict("This receipt covers a recorded refund. Reconcile the refund first.");
  db.transaction(() => {
    db.prepare("UPDATE customer_payments SET status = 'cancelled', updated_at = ? WHERE id = ?").run(now, paymentId);
    logEvent(db, { type: "payment.undone", actor: "admin", jobId: payment.job_id, summary: `A recorded payment of ${formatPence(payment.amount_pence)} on ${payment.job_ref} was taken off` }, now);
  })();
}

/* --------------------------------- paying by card --------------------------------- */

/** Writes down that a card payment went through. Guarded by its status, so however many things notice at once it is recorded once. */
function markPaid(db: Db, payment: CustomerPaymentRow, checkout: Checkout, now: number): void {
  db.transaction(() => {
    // What Stripe says it took is what is recorded, in the unlikely case the two ever differ.
    const amount = checkout.amountPence ?? payment.amount_pence;
    const done = db
      .prepare("UPDATE customer_payments SET status = 'paid', amount_pence = ?, paid_at = ?, payment_ref = ?, session_url = NULL, checked_at = ?, updated_at = ? WHERE id = ? AND status = 'open'")
      .run(amount, now, checkout.paymentRef, now, now, payment.id);
    if (done.changes === 1) logEvent(db, { type: "payment.card", actor: "customer", jobId: payment.job_id, summary: `The customer paid ${formatPence(amount)} online for ${payment.job_ref}` }, now);
  })();
}

const close = (db: Db, id: string, status: "expired" | "cancelled", now: number) =>
  db.prepare("UPDATE customer_payments SET status = ?, session_url = NULL, checked_at = ?, updated_at = ? WHERE id = ? AND status = 'open'").run(status, now, now, id);

/**
 * Asks Stripe what became of a card payment that is still open here, and
 * writes down the answer: paid, run out, or still open. This is the only way
 * a card payment is ever marked as paid. Unless `force`d it asks no more often
 * than `askGapMs` allows for a payment of its age (seconds at first, minutes
 * later), however often the pages that call it refresh.
 */
export async function syncPayment(db: Db, paymentId: string, options: Outside & { force?: boolean }): Promise<CustomerPaymentRow | undefined> {
  const { now, env = process.env, fetcher = fetch } = options;
  const payment = getPayment(db, paymentId);
  if (!payment || payment.method !== "card" || payment.status !== "open") return payment;
  if (!payment.session_id) {
    // It never got as far as Stripe (the server stopped part-way, say). Left long enough, it is written off.
    if (now - payment.created_at > UNSTARTED_MS) close(db, payment.id, "cancelled", now);
    return getPayment(db, paymentId);
  }
  if (!options.force && payment.checked_at != null && now - payment.checked_at < askGapMs(now - payment.created_at)) return payment;
  // Claimed before asking, so a burst of refreshes sends one question, not one each.
  db.prepare("UPDATE customer_payments SET checked_at = ? WHERE id = ? AND status = 'open'").run(now, payment.id);
  let checkout: Checkout;
  try {
    checkout = await readCheckout(payment.session_id, env, fetcher);
  } catch {
    return getPayment(db, paymentId);
  }
  if (checkout.paid) markPaid(db, payment, checkout, now);
  // Finished on Stripe's page but not confirmed: left open, so it is asked about again and can't be paid twice.
  else if (checkout.pending) return getPayment(db, paymentId);
  else if (checkout.status !== "open") close(db, payment.id, "expired", now);
  return getPayment(db, paymentId);
}

/** Closes one open card payment, at Stripe and here. If it turns out to have been paid in the meantime, that is what is written down. */
async function closePayment(db: Db, payment: CustomerPaymentRow, options: Outside): Promise<void> {
  const { now, env = process.env, fetcher = fetch } = options;
  if (!payment.session_id) {
    close(db, payment.id, "cancelled", now);
    return;
  }
  try {
    await expireCheckout(payment.session_id, env, fetcher);
    close(db, payment.id, "cancelled", now);
  } catch {
    // Stripe won't close one that has been paid, or that has already run out. Find out which.
    await syncPayment(db, payment.id, { now, env, fetcher, force: true });
  }
}

/** Closes a job's open card payment, if it has one. */
export async function closeOpenCard(db: Db, jobId: string, options: Outside): Promise<void> {
  const payment = openCard(db, jobId);
  if (payment) await closePayment(db, payment, options);
}

/**
 * Starts a card payment for whatever is owed on a job right now, and returns
 * the address of Stripe's page for it. The amount is always worked out here:
 * nothing a browser sends has any say in it. If one is already in flight for
 * the same amount, they are sent back to that one rather than given a second.
 *
 * `origin` is this site's own address, for Stripe to send them back to. The
 * address it is given names the payment and nothing else: not the customer's
 * link, which is the key to their job.
 */
export async function startCardPayment(db: Db, jobId: string, options: Outside & { origin: string }): Promise<{ url: string; paymentId: string }> {
  const { now, env = process.env, fetcher = fetch } = options;
  if (!cardsConnected(env)) throw conflict("Card payments aren't switched on. Get in touch and we'll sort out another way to pay.", "cards_off");
  if (requireJob(db, jobId).is_demo === 1) throw conflict("This is a demo job, so there is nothing to pay.", "demo_job");

  // Anything in flight is settled first: it may have been paid a moment ago, in another tab.
  const before = openCard(db, jobId);
  if (before) await syncPayment(db, before.id, { now, env, fetcher, force: true });

  const owed = (): number => {
    const job = requireJob(db, jobId);
    if (!payable(db, job)) throw conflict("There's nothing to pay on this job at the moment.", "nothing_due");
    const due = sumsOf(job, paymentsForJob(db, jobId)).duePence;
    if (due <= 0) throw conflict("This job is paid. Thank you.", "nothing_due");
    if (due < CARD_MIN_PENCE || due > CARD_MAX_PENCE) throw conflict("That amount can't be paid by card. Get in touch and we'll sort out another way.", "card_amount");
    return due;
  };
  let due = owed();

  const waiting = openCard(db, jobId);
  if (waiting) {
    if (!waiting.session_id) throw conflict("A payment is already being set up. Give it a moment, then try again.", "busy");
    if (waiting.amount_pence === due && waiting.session_url && (waiting.session_expires_at ?? 0) > now + NEARLY_OUT_MS) return { url: waiting.session_url, paymentId: waiting.id };
    // The amount has changed, or it is about to run out: close it and start afresh.
    await closeOpenCard(db, jobId, { now, env, fetcher });
    if (openCard(db, jobId)) throw conflict("Card payments aren't available just now. Try again in a minute.", "card_failed");
    due = owed();
  }

  const job = requireJob(db, jobId);
  const id = newPaymentId();
  try {
    db.prepare(
      `INSERT INTO customer_payments (id, job_id, job_ref, method, status, amount_pence, is_demo, created_at, updated_at)
       VALUES (?, ?, ?, 'card', 'open', ?, ?, ?, ?)`,
    ).run(id, job.id, job.ref, due, job.is_demo, now, now);
  } catch (error) {
    // Two taps at once: the database lets one of them through.
    if (error instanceof Error && /UNIQUE/i.test(error.message)) throw conflict("A payment is already being set up. Give it a moment, then try again.", "busy");
    throw error;
  }

  try {
    const base = options.origin.replace(/\/+$/, "");
    const checkout = await createCheckout(
      {
        paymentId: id,
        amountPence: due,
        name: `${BRAND.name} job ${job.ref}`,
        // What kind of work and which town. Not the customer's own words, and nothing that says who or where they are.
        description: [categoryOf(job.category).label, job.town].filter(Boolean).join(", "),
        successUrl: `${base}/paid/${id}`,
        cancelUrl: `${base}/paid/${id}?back=1`,
        now,
        klarna: klarnaFor(job, due),
      },
      env,
      fetcher,
    );
    // A bank receipt may have landed while the external checkout was being created.
    const linked = db
      .prepare("UPDATE customer_payments SET session_id = ?, session_url = ?, session_expires_at = ?, updated_at = ? WHERE id = ? AND status = 'open'")
      .run(checkout.id, checkout.url, checkout.expiresAt, now, id);
    const current = requireJob(db, jobId);
    if (!linked.changes || !payable(db, current) || sumsOf(current, paymentsForJob(db, jobId)).duePence !== due) {
      await expireCheckout(checkout.id, env, fetcher);
      throw conflict("The balance changed. Refresh your job before paying.", "changed");
    }
    return { url: checkout.url as string, paymentId: id };
  } catch (error) {
    close(db, id, "cancelled", now);
    if (error instanceof StripeFailed) throw conflict("Card payments aren't available just now. Try again in a minute, or get in touch to pay another way.", "card_failed");
    throw error;
  }
}

/** How often every open card payment is looked at, whoever is or isn't watching. */
const SWEEP_EVERY_MS = 60_000;
const lastSweep = new WeakMap<Db, number>();

/**
 * `syncPayment` for every card payment still open, at most once a minute
 * however often it is asked for. The admin's screen and the customer's own
 * both ask every few seconds, which is what keeps this going without a timer.
 * So a customer who pays and closes the tab without coming back is still
 * marked as paid the next time anybody looks. Nothing waits for it.
 */
export function syncPaymentsNowAndThen(db: Db, now: number, env: Env = process.env, fetcher: Fetcher = fetch): boolean {
  if (!cardsConnected(env) || now - (lastSweep.get(db) ?? 0) < SWEEP_EVERY_MS) return false;
  lastSweep.set(db, now);
  const open = db.prepare("SELECT * FROM customer_payments WHERE status = 'open' ORDER BY COALESCE(checked_at, 0) LIMIT 10").all() as CustomerPaymentRow[];
  void (async () => {
    for (const payment of open) {
      const job = payment.job_id ? getJob(db, payment.job_id) : undefined;
      // A payment page for something nobody is being asked to pay any more (the job was reopened, moved back or
      // deleted) is closed, however it came to be left open. If it was paid first, that is written down instead.
      if (!job || !payable(db, job) || sumsOf(job, paymentsForJob(db, job.id)).duePence !== payment.amount_pence) await closePayment(db, payment, { now, env, fetcher });
      else await syncPayment(db, payment.id, { now, env, fetcher });
    }
  })().catch((error) => console.error("[payments] sync failed", error));
  return open.length > 0;
}
