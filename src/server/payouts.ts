import { outstandingRefund } from "./refunds";
import {ukMoment} from "@/lib/visit";
import {authorised,caseOpen} from "./payments";
import { formatDay, formatPence } from "@/lib/format";
import { invoiceTotals } from "@/lib/money";
import type { PayoutDTO, StripeLinkView } from "@/lib/types";
import type { CustomerPaymentRow, Db, InvoiceRow, JobRow, TradePayoutRow, TradesmanRow } from "./db";
import { AppError, badRequest, conflict, notFound } from "./errors";
import { logEvent } from "./events";
import { rateTake } from "./guard";
import { newId } from "./ids";
import { payInvoice, unpayInvoice } from "./invoices";
import { photosIn, workPhotoCount, type PhotoCount } from "./workphotos";
import { call, cardsConnected, StripeFailed, type Fetcher } from "./stripe";

/**
 * Paying tradesmen through Stripe Connect (Jordan, 11 December 2026).
 *
 * A tradesman links a Stripe account of their own once, on Stripe's page (an
 * Express account: Stripe asks for their bank details and checks who they are,
 * so none of that reaches this app). After that, each finished job's invoice
 * can be paid by a Stripe transfer from the business's balance to theirs.
 *
 * WHEN A PAYOUT IS SCHEDULED BY ITSELF. All of these, and only then:
 *  - the job is completed, real (not a demo) and not internal (internal jobs pay nobody);
 *  - its invoice is due (not paid), and was raised once this feature was live (`payouts_from`);
 *  - the tradesman has linked Stripe and Stripe says their account can take transfers;
 *  - their before and after photos are in (the rule they agreed to; the admin can waive it by paying by hand);
 *  - the customer has paid the whole charge, and every payment has CLEARED: a card payment once Stripe
 *    says its money is available (`available_on`), a transfer once the admin has recorded it (they only
 *    record what is in their bank). Paid is not enough: it has to have cleared. Jordan's words.
 * The payout is then due two days later (`PAYOUT_DELAY_DAYS`), and never less than two days after it was
 * scheduled, so the admin always has two days to look and press Stop.
 *
 * WHAT THE ADMIN CAN DO. Stop a scheduled payout (and resume it), pay by Stripe now whatever the customer
 * has done, or pay by bank transfer and mark the invoice paid with a note, as before. Paying by hand calls
 * off any payout still waiting, so nobody is paid twice.
 *
 * NEVER TWICE. A payout is claimed (`scheduled` → `sending`) in one statement before Stripe is asked, the
 * request carries an idempotency key, and a try that Stripe didn't clearly answer is looked for in Stripe
 * before it is tried again. A failure is shown to the admin and never retried by itself. While a payout is
 * going through, the invoice can't be paid by hand, changed or dropped.
 *
 * WHAT A TRADESMAN IS TOLD. Nothing new about the customer: they are still told they are paid within 14
 * days whether or not the customer has paid (AGENTS.md). The customer's payment decides only when the
 * automatic payout goes; the admin pays by hand whenever the 14 days need it.
 */

type Env = Record<string, string | undefined>;
type Outside = { now: number; env?: Env; fetcher?: Fetcher };

const DAY = 24 * 60 * 60_000;
/** How long after the customer's money has cleared a payout goes (Jordan, 11 December 2026). */
export const PAYOUT_DELAY_DAYS = 2;
const DELAY_MS = PAYOUT_DELAY_DAYS * DAY;
/** Links one tradesman can start in a day, and everybody together: each start asks Stripe twice. */
export const LINK_STARTS_EACH = 10;
export const LINK_STARTS_A_DAY = 100;
/** The least time between two questions to Stripe about one tradesman's account when they ask. */
const LINK_CHECK_GAP_MS = 15_000;
/** How often the background asks about an account that isn't ready yet, or a card payment that hasn't cleared. */
const BACKGROUND_GAP_MS = 60 * 60_000;
/** A payout still `sending` after this was cut off part-way (the server stopped): it is marked unclear for the admin. */
const STUCK_MS = 10 * 60_000;

const ACCOUNT_ID = /^acct_[A-Za-z0-9]{6,64}$/;
const TRANSFER_ID = /^tr_[A-Za-z0-9]{6,120}$/;
const CHARGE_ID = /^(ch|py)_[A-Za-z0-9]{6,120}$/;
const INTENT_ID = /^pi_[A-Za-z0-9]{6,120}$/;

/** Where Stripe's own Connect pages live. Anything else handed back is refused: it is where a tradesman is about to type their bank details. */
export const connectOrigin = (env: Env): string => (env.STRIPE_CONNECT_ORIGIN?.trim() || "https://connect.stripe.com").replace(/\/+$/, "");

const tradeName = (t: Pick<TradesmanRow, "name" | "business_name">) => t.business_name || t.name;
const vatOf = (value: string) => (value === "plus" || value === "inc" ? value : "none");
/** What an invoice comes to, VAT and all: what the tradesman is sent. */
export const invoiceTotal = (invoice: Pick<InvoiceRow, "amount_pence" | "vat_mode">): number => invoiceTotals(invoice.amount_pence, vatOf(invoice.vat_mode)).totalPence;

/** When automatic payouts began: invoices raised before it are only ever paid by hand. */
function payoutsFrom(db: Db): number {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'payouts_from'").get() as { value: string } | undefined;
  return row ? Number(row.value) : 0;
}

export function getPayout(db: Db, id: string): TradePayoutRow | undefined {
  return db.prepare("SELECT * FROM trade_payouts WHERE id = ?").get(id) as TradePayoutRow | undefined;
}

/** The payout that counts for an invoice: the one that hasn't been called off or reversed. */
export function livePayout(db: Db, invoiceId: string): TradePayoutRow | undefined {
  return db.prepare("SELECT * FROM trade_payouts WHERE invoice_id = ? AND status NOT IN ('cancelled', 'reversed')").get(invoiceId) as TradePayoutRow | undefined;
}

/** Each invoice's live payout, or failing that its latest, for the admin's list. */
export function payoutsByInvoice(db: Db): Map<string, TradePayoutRow> {
  const out = new Map<string, TradePayoutRow>();
  const rows = db.prepare("SELECT * FROM trade_payouts WHERE invoice_id IS NOT NULL ORDER BY created_at, rowid").all() as TradePayoutRow[];
  for (const row of rows) {
    const held = out.get(row.invoice_id as string);
    const live = (r: TradePayoutRow) => r.status !== "cancelled" && r.status !== "reversed";
    if (!held || live(row) || !live(held)) out.set(row.invoice_id as string, row);
  }
  return out;
}

/** Refuses anything that would change a job's invoice while a payout of it is going through. Called by `moveJob`. */
export function assertNotSending(db: Db, jobId: string): void {
  const sending = db.prepare("SELECT 1 FROM trade_payouts WHERE job_id = ? AND (status = 'sending' OR (status='failed' AND unclear=1))").get(jobId);
  if (sending) throw conflict("A Stripe payout for this job is going through right now. Try again in a minute.", "payout_sending");
}

/* ------------------------------ linking Stripe ------------------------------ */

/** Where a tradesman's Stripe link has got to, as they and the admin see it. No account id: it is nobody's business but Stripe's. */
export function stripeLinkView(tradesman: Pick<TradesmanRow, "stripe_account_id" | "stripe_ready_at">, env: Env = process.env): StripeLinkView {
  const available = cardsConnected(env);
  if (tradesman.stripe_ready_at != null) return { available, state: "ready" };
  return { available, state: tradesman.stripe_account_id ? "started" : "none" };
}

/**
 * Starts (or carries on) linking a tradesman's own Stripe account and hands
 * back the address of Stripe's page to send them to. Stripe is told our id for
 * them and nothing else: their name, bank and the rest they give Stripe there.
 */
export async function startStripeLink(db: Db, tradesman: TradesmanRow, returnUrl: string, now: number, env: Env = process.env, fetcher: Fetcher = fetch): Promise<string> {
  if (!cardsConnected(env)) throw new AppError(503, "not_connected", "Getting paid by Stripe isn't switched on yet.");
  if (!/^https?:\/\//.test(returnUrl)) throw badRequest("That request couldn't be read.");
  // Counted before Stripe is asked, like every limit here.
  if (!rateTake("connect-start", tradesman.id, LINK_STARTS_EACH, DAY)) throw new AppError(429, "rate_limited", "You've tried this a lot today. Try again tomorrow.");
  if (!rateTake("connect-start", "all", LINK_STARTS_A_DAY, DAY)) throw new AppError(429, "rate_limited", "Too many people are linking Stripe today. Try again tomorrow.");

  let account = tradesman.stripe_account_id;
  try {
    if (!account) {
      const made = (await call(
        env,
        fetcher,
        "POST",
        "/v1/accounts",
        { type: "express", country: "GB", "capabilities[transfers][requested]": "true", "metadata[tradesman]": tradesman.id },
        // The same tradesman pressing twice at once gets one account, not two.
        `sleakfix-acct-${tradesman.id}`,
      )) as { id?: unknown } | null;
      const id = typeof made?.id === "string" && ACCOUNT_ID.test(made.id) ? made.id : null;
      if (!id) throw new StripeFailed("Stripe sent back something that isn't an account.");
      // Only the first one is kept, should two presses race each other here. Not marked as asked about: the first check
      // when they come back from Stripe's page, however soon, must ask.
      db.prepare("UPDATE tradesmen SET stripe_account_id = ?, updated_at = ? WHERE id = ? AND stripe_account_id IS NULL").run(id, now, tradesman.id);
      account = (db.prepare("SELECT stripe_account_id FROM tradesmen WHERE id = ?").get(tradesman.id) as { stripe_account_id: string }).stripe_account_id;
      logEvent(db, { type: "tradesman.stripe_started", actor: "tradesman", tradesmanId: tradesman.id, summary: `${tradeName(tradesman)} started linking Stripe to get paid` }, now);
    }
    // Whatever they do on Stripe's page next, the check when they come back asks afresh.
    db.prepare("UPDATE tradesmen SET stripe_checked_at = NULL WHERE id = ?").run(tradesman.id);
    const link = (await call(env, fetcher, "POST", "/v1/account_links", { account, type: "account_onboarding", refresh_url: returnUrl, return_url: returnUrl })) as { url?: unknown } | null;
    const url = typeof link?.url === "string" && link.url.startsWith(`${connectOrigin(env)}/`) ? link.url : null;
    if (!url) throw new StripeFailed("Stripe didn't hand back a page to link the account on.");
    return url;
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error instanceof StripeFailed && (error.status === 401 || error.status === 403)) throw new AppError(503, "not_connected", "Getting paid by Stripe isn't switched on yet. Sleak has been told.");
    throw new AppError(502, "stripe_failed", "Stripe couldn't start that just now. Try again in a minute.");
  }
}

/**
 * Asks Stripe whether a tradesman's account can take transfers yet, and
 * writes the answer down. The only thing that makes them payable by Stripe.
 */
export async function checkStripeLink(db: Db, tradesmanId: string, options: Outside & { gapMs?: number }): Promise<void> {
  const { now, env = process.env, fetcher = fetch, gapMs = LINK_CHECK_GAP_MS } = options;
  const row = db.prepare("SELECT * FROM tradesmen WHERE id = ?").get(tradesmanId) as TradesmanRow | undefined;
  if (!row?.stripe_account_id || !cardsConnected(env)) return;
  if (row.stripe_checked_at != null && now - row.stripe_checked_at < gapMs) return;
  db.prepare("UPDATE tradesmen SET stripe_checked_at = ? WHERE id = ?").run(now, tradesmanId);
  let body: { id?: unknown; capabilities?: { transfers?: unknown } } | null;
  try {
    body = (await call(env, fetcher, "GET", `/v1/accounts/${row.stripe_account_id}`)) as typeof body;
  } catch {
    return; // Asked again next time.
  }
  if (body?.id !== row.stripe_account_id) return;
  const ready = body.capabilities?.transfers === "active";
  if (ready && row.stripe_ready_at == null) {
    db.prepare("UPDATE tradesmen SET stripe_ready_at = ?, updated_at = ? WHERE id = ?").run(now, now, tradesmanId);
    logEvent(db, { type: "tradesman.stripe_ready", actor: "system", tradesmanId, summary: `${tradeName(row)} can now be paid by Stripe` }, now);
  } else if (!ready && row.stripe_ready_at != null) {
    db.prepare("UPDATE tradesmen SET stripe_ready_at = NULL, updated_at = ? WHERE id = ?").run(now, tradesmanId);
    logEvent(db, { type: "tradesman.stripe_paused", actor: "system", tradesmanId, summary: `Stripe can't pay ${tradeName(row)} for now: their account needs something from them` }, now);
  }
}

/* -------------------------------- the plan -------------------------------- */

export type PlanInput = {
  review?: string;
  job: Pick<JobRow, "status" | "internal_at" | "is_demo" | "customer_price_pence" | "late_fee_pence"> & { team_job?: number };
  invoice: Pick<InvoiceRow, "status" | "created_at"> | undefined;
  tradesman: Pick<TradesmanRow, "name" | "business_name" | "stripe_account_id" | "stripe_ready_at"> | undefined;
  payments: CustomerPaymentRow[];
  photos: PhotoCount;
  payoutsFrom: number;
  now: number;
};

/** Whether a job's invoice would be paid by itself now, and if not, why not, in the admin's words. */
export function planOf(input: PlanInput): { ready: true; clearedAt: number } | { ready: false; reason: string } {
  const { job, invoice, tradesman, payments, photos, now } = input;
  if (input.review) return { ready: false, reason: input.review };
  if (job.team_job || job.internal_at != null) return { ready: false, reason: "Internal job: there's nobody to pay." };
  if (job.status !== "completed") return { ready: false, reason: "Not finished yet." };
  if (job.is_demo === 1) return { ready: false, reason: "A demo job is never paid out." };
  if (!invoice) return { ready: false, reason: "There's no invoice for this job." };
  if (invoice.status === "paid") return { ready: false, reason: "Already paid." };
  if (invoice.created_at < input.payoutsFrom) return { ready: false, reason: "Raised before automatic payouts began, so it's only paid by hand." };
  if (!tradesman?.stripe_account_id) return { ready: false, reason: `${tradesman ? tradeName(tradesman) : "The tradesman"} hasn't linked Stripe yet, so they're paid by hand.` };
  if (tradesman.stripe_ready_at == null) return { ready: false, reason: `${tradeName(tradesman)} hasn't finished linking Stripe yet.` };
  if (!photosIn(photos)) return { ready: false, reason: "Waiting for their before and after photos." };
  if (job.customer_price_pence == null) return { ready: false, reason: "Nothing is being charged, so there's no payment to wait for. Pay by hand." };
  const paid = payments.filter((p) => p.status === "paid");
  const paidPence = paid.reduce((sum, p) => sum + p.amount_pence, 0);
  const owed = job.customer_price_pence + job.late_fee_pence - paidPence;
  if (owed < 0) return { ready: false, reason: "Review the customer overpayment first." };
  if (paid.length === 0 || owed > 0) return { ready: false, reason: paidPence === 0 ? "Waiting for the customer to pay." : `Waiting for the customer to pay the rest (${formatPence(owed)}).` };
  const latest = Math.max(...paid.map((p) => p.cleared_at ?? Number.POSITIVE_INFINITY));
  if (!Number.isFinite(latest)) return { ready: false, reason: "The customer has paid. Waiting for Stripe to say when the money clears." };
  if (latest > now) return { ready: false, reason: `The customer has paid. Waiting for the money to clear (${formatDay(latest)}).` };
  if ("work_submitted_at" in job && !job.work_submitted_at) return { ready: false, reason: "Waiting for the tradesperson to submit the evidence." };
  return { ready: true, clearedAt: latest };
}

/** Use the same reason in the board and at the point of transfer. */
export function payoutReview(db:Db,job:JobRow,now:number){
 if(caseOpen(db,job.id))return "Review the open case first.";
 if(!authorised(db,job))return "The charge is higher than the approved price.";
 if(job.start_on&&job.start_time&&job.start_agreed_at&&ukMoment(job.start_on,job.start_time)>now)return "The agreed visit is still in the future.";
 if (outstandingRefund(db, job.id)) return "A refund is awaiting review or confirmation.";
 if(db.prepare("SELECT 1 FROM refunds WHERE job_id=?").get(job.id))return "A refund was recorded. Review the invoice and settle it manually.";
 if(db.prepare("SELECT 1 FROM trade_payouts WHERE job_id=? AND (status='sent' OR (unclear=1 AND status='failed'))").get(job.id))return "Reconcile the previous transfer first.";
}

function planFor(db: Db, job: JobRow, invoice: InvoiceRow | undefined, now: number) {
  const reason = payoutReview(db, job, now);
  if (reason) return { ready: false as const, reason };
  const tradesman = invoice ? (db.prepare("SELECT * FROM tradesmen WHERE id = ?").get(invoice.tradesman_id) as TradesmanRow | undefined) : undefined;
  const payments = db.prepare("SELECT * FROM customer_payments WHERE job_id = ?").all(job.id) as CustomerPaymentRow[];
  const photos = invoice ? workPhotoCount(db, job.id, invoice.tradesman_id) : { before: 0, after: 0 };
  return planOf({ job, invoice, tradesman, payments, photos, payoutsFrom: payoutsFrom(db), now });
}

const latestInvoice = (db: Db, jobId: string) => db.prepare("SELECT * FROM invoices WHERE job_id = ? ORDER BY created_at DESC, number DESC LIMIT 1").get(jobId) as InvoiceRow | undefined;

const setStatus = (db: Db, id: string, status: TradePayoutRow["status"], error: string | null, now: number) =>
  db.prepare("UPDATE trade_payouts SET status = ?, error = ?, updated_at = ? WHERE id = ?").run(status, error, now, id);

/**
 * Schedules the payouts that should now be scheduled, and calls off any that
 * no longer should (a recorded payment taken back, say). Doesn't ask Stripe
 * anything. Stopped and failed payouts are the admin's and are left alone.
 */
export function planPayouts(db: Db, now: number): void {
  // Anything cut off part-way is shown to the admin as unclear, never sent again by itself.
  const stuck = db.prepare("SELECT * FROM trade_payouts WHERE status = 'sending' AND updated_at < ?").all(now - STUCK_MS) as TradePayoutRow[];
  for (const row of stuck) {
    db.prepare("UPDATE trade_payouts SET status = 'failed', unclear = 1, error = ?, updated_at = ? WHERE id = ? AND status = 'sending'").run(
      "The server stopped while this was being sent. Stripe will be checked for it before it's tried again.",
      now,
      row.id,
    );
  }
  // Invoices that went away (job reopened, tradesman deleted) take a waiting payout with them.
  db.prepare("UPDATE trade_payouts SET status = 'cancelled', error = 'The invoice is no longer there.', updated_at = ? WHERE invoice_id IS NULL AND status IN ('scheduled', 'stopped', 'failed')").run(now);

  const scheduled = db.prepare("SELECT * FROM trade_payouts WHERE status = 'scheduled' AND by_admin = 0").all() as TradePayoutRow[];
  for (const row of scheduled) {
    const job = row.job_id ? (db.prepare("SELECT * FROM jobs WHERE id = ?").get(row.job_id) as JobRow | undefined) : undefined;
    const invoice = row.invoice_id ? (db.prepare("SELECT * FROM invoices WHERE id = ?").get(row.invoice_id) as InvoiceRow | undefined) : undefined;
    const plan = job ? planFor(db, job, invoice, now) : { ready: false as const, reason: "The job is no longer there." };
    if (!plan.ready) setStatus(db, row.id, "cancelled", plan.reason, now);
  }

  const candidates = db
    .prepare(
      `SELECT j.*, i.id AS invoice_ref FROM jobs j JOIN invoices i ON i.job_id = j.id
       WHERE j.status = 'completed' AND j.internal_at IS NULL AND j.team_job = 0 AND j.is_demo = 0 AND i.status = 'due'
         AND NOT EXISTS (SELECT 1 FROM trade_payouts p WHERE p.invoice_id = i.id AND p.status NOT IN ('cancelled', 'reversed'))`,
    )
    .all() as (JobRow & { invoice_ref: string })[];
  for (const job of candidates) {
    const invoice = latestInvoice(db, job.id);
    if (!invoice || invoice.id !== job.invoice_ref) continue; // An older invoice of the job's: only the newest counts.
    if (db.prepare("SELECT 1 FROM payout_holds WHERE job_id=?").get(job.id)) {
      stopPayout(db, job.id, now);
      continue;
    }
    const plan = planFor(db, job, invoice, now);
    if (!plan.ready) continue;
    // Two days after the money cleared, and never less than two days from now: time for the admin to look.
    const dueAt = Math.max(plan.clearedAt, now) + DELAY_MS;
    try {
      db.prepare(
        `INSERT INTO trade_payouts (id, invoice_id, invoice_number, job_id, job_ref, tradesman_id, amount_pence, due_at, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, ?)`,
      ).run(newId(), invoice.id, invoice.number, job.id, job.ref, invoice.tradesman_id, invoiceTotal(invoice), dueAt, now, now);
    } catch {
      continue; // Somebody else scheduled it a moment ago: the unique index keeps it to one.
    }
    logEvent(db, { type: "payout.scheduled", actor: "system", jobId: job.id, tradesmanId: invoice.tradesman_id, summary: `${formatPence(invoiceTotal(invoice))} to be paid by Stripe for ${job.ref} on ${formatDay(dueAt)}` }, now);
  }
}

/**
 * Learns when card payments' money clears, for the jobs a payout is waiting
 * on and nothing else, at most once an hour each. Stripe's balance
 * transaction says when the money is available (`available_on`).
 */
export async function learnClearance(db: Db, options: Outside): Promise<void> {
  const { now, env = process.env, fetcher = fetch } = options;
  const waiting = db
    .prepare(
      `SELECT p.* FROM customer_payments p JOIN jobs j ON j.id = p.job_id
       WHERE p.method = 'card' AND p.status = 'paid' AND p.cleared_at IS NULL AND p.is_demo = 0 AND p.payment_ref LIKE 'pi\\_%' ESCAPE '\\'
         AND j.status = 'completed' AND j.internal_at IS NULL AND j.team_job = 0
         AND EXISTS (SELECT 1 FROM invoices i WHERE i.job_id = j.id AND i.status = 'due')
         AND (p.checked_at IS NULL OR p.checked_at < ?)
       ORDER BY p.paid_at LIMIT 10`,
    )
    .all(now - BACKGROUND_GAP_MS) as CustomerPaymentRow[];
  for (const payment of waiting) {
    if (!INTENT_ID.test(payment.payment_ref)) continue;
    db.prepare("UPDATE customer_payments SET checked_at = ? WHERE id = ?").run(now, payment.id);
    let body: { id?: unknown; latest_charge?: { id?: unknown; balance_transaction?: { available_on?: unknown } | null } | null } | null;
    try {
      body = (await call(env, fetcher, "GET", `/v1/payment_intents/${payment.payment_ref}?expand[]=latest_charge.balance_transaction`)) as typeof body;
    } catch {
      continue;
    }
    if (body?.id !== payment.payment_ref) continue;
    const charge = typeof body.latest_charge?.id === "string" && CHARGE_ID.test(body.latest_charge.id) ? body.latest_charge.id : "";
    const on = body.latest_charge?.balance_transaction?.available_on;
    if (typeof on !== "number" || !Number.isFinite(on)) continue;
    db.prepare("UPDATE customer_payments SET cleared_at = ?, charge_ref = ?, updated_at = ? WHERE id = ?").run(on * 1000, charge, now, payment.id);
  }
}

/* ------------------------------- sending one ------------------------------- */

/** Why a payout can't go now, checked afresh just before it is sent. Null when it can. */
function sendProblem(db: Db, row: TradePayoutRow, now: number): string | null {
  const invoice = row.invoice_id ? (db.prepare("SELECT * FROM invoices WHERE id = ?").get(row.invoice_id) as InvoiceRow | undefined) : undefined;
  if (!invoice) return "The invoice is no longer there.";
  if (invoice.status === "paid") return "The invoice has already been paid.";
  const job = invoice.job_id ? (db.prepare("SELECT * FROM jobs WHERE id = ?").get(invoice.job_id) as JobRow | undefined) : undefined;
  if (!job) return "The job is no longer there.";
  if (job.team_job || job.internal_at != null) return "Internal job: there's nobody to pay.";
  if (job.is_demo === 1) return "A demo job is never paid out.";
  const tradesman = db.prepare("SELECT * FROM tradesmen WHERE id = ?").get(invoice.tradesman_id) as TradesmanRow | undefined;
  if (!tradesman?.stripe_account_id || tradesman.stripe_ready_at == null) return "They can't be paid by Stripe until they've finished linking it.";
  if (row.without_photos !== 1 && !photosIn(workPhotoCount(db, job.id, invoice.tradesman_id))) return "Their before and after photos aren't in.";
  // One the admin pressed for goes whatever the customer has done; one that scheduled itself checks the customer's money again.
  if (row.by_admin !== 1) {
    if (row.amount_pence !== invoiceTotal(invoice) || db.prepare("SELECT 1 FROM payout_holds WHERE job_id=?").get(job.id)) return "Review the revised payment.";
    const plan = planFor(db, job, invoice, now);
    if (!plan.ready) return plan.reason;
  }
  return null;
}

/** What Stripe's refusal means, for the admin. Its own words stay in the server's log. */
function refusalWords(error: StripeFailed): string {
  if (error.code === "balance_insufficient") return "There isn't enough in your Stripe balance to send this. Wait for it to fill, or pay them by bank transfer and mark it paid.";
  if (error.code && /account|capabilit|transfers_not_allowed/.test(error.code)) return "Stripe won't send to their account just now: they may need to finish setting it up.";
  if (error.status === 401 || error.status === 403) return "Your Stripe key isn't allowed to send transfers. Give it Connect write access in Stripe, then try again.";
  return `Stripe refused the transfer${error.code ? ` (${error.code})` : ""}. Nothing was sent.`;
}

type Transfer = { id: string; amount: number; destination: string; reversed: boolean; payout: string };

function transferOf(raw: unknown): Transfer | null {
  const body = (raw ?? {}) as Record<string, unknown>;
  if (typeof body.id !== "string" || !TRANSFER_ID.test(body.id)) return null;
  const meta = (body.metadata ?? {}) as Record<string, unknown>;
  return {
    id: body.id,
    amount: typeof body.amount === "number" ? body.amount : -1,
    destination: typeof body.destination === "string" ? body.destination : "",
    reversed: body.reversed === true,
    payout: typeof meta.payout === "string" ? meta.payout : "",
  };
}

/** Looks in Stripe for a transfer this payout already made, for a try that wasn't clearly answered. */
async function findTransfer(row: TradePayoutRow, env: Env, fetcher: Fetcher): Promise<Transfer | null> {
  const listed = (await call(env, fetcher, "GET", `/v1/transfers?limit=100&transfer_group=${encodeURIComponent(row.job_ref || row.id)}`)) as { data?: unknown[] } | null;
  for (const item of listed?.data ?? []) {
    const transfer = transferOf(item);
    if (transfer && transfer.payout === row.id) return transfer;
  }
  return null;
}

/** Writes down a payout that went, and marks its invoice paid with the transfer as the reference. */
function finish(db: Db, row: TradePayoutRow, transfer: Transfer, now: number): void {
  db.transaction(() => {
    db.prepare("UPDATE trade_payouts SET status = 'sent', transfer_id = ?, amount_pence = ?, unclear = 0, error = NULL, updated_at = ? WHERE id = ?").run(transfer.id, transfer.amount, now, row.id);
    logEvent(db, { type: "payout.sent", actor: row.by_admin === 1 ? "admin" : "system", jobId: row.job_id, tradesmanId: row.tradesman_id, summary: `${formatPence(transfer.amount)} sent by Stripe for ${row.job_ref} (${row.invoice_number})` }, now);
  })();
  try {
    if (row.invoice_id) payInvoice(db, row.invoice_id, { paidAt: now, ref: `Stripe payout ${transfer.id}`, withoutPhotos: true, payout: row.id }, now);
  } catch (error) {
    // The money has gone, so the payout stays sent whatever happened to the invoice; the admin is told.
    const said = error instanceof Error ? error.message : "it couldn't be marked paid";
    db.prepare("UPDATE trade_payouts SET error = ?, updated_at = ? WHERE id = ?").run(`Sent, but the invoice wasn't marked paid: ${said}`, now, row.id);
  }
}

/**
 * Sends one scheduled payout. Claims it first, so however many things try at
 * once it goes once; checks everything again; then asks Stripe for the
 * transfer with an idempotency key. Returns the row as it ends up.
 */
export async function sendPayout(db: Db, id: string, options: Outside): Promise<TradePayoutRow | undefined> {
  const { now, env = process.env, fetcher = fetch } = options;
  const claimed = db.transaction(() => {
    const row = getPayout(db, id);
    if (!row || row.status !== "scheduled" || row.due_at > now) return null;
    const problem = sendProblem(db, row, now);
    if (problem) {
      setStatus(db, row.id, "cancelled", problem, now);
      return null;
    }
    const invoice = db.prepare("SELECT * FROM invoices WHERE id = ?").get(row.invoice_id) as InvoiceRow;
    // A try Stripe didn't clearly answer keeps its key, so Stripe can recognise it; anything else gets a fresh one.
    const attempts = row.unclear === 1 ? Math.max(1, row.attempts) : row.attempts + 1;
    const done = db
      .prepare("UPDATE trade_payouts SET status = 'sending', amount_pence = ?, attempts = ?, updated_at = ? WHERE id = ? AND status = 'scheduled'")
      .run(invoiceTotal(invoice), attempts, now, row.id);
    return done.changes === 1 ? (getPayout(db, row.id) as TradePayoutRow) : null;
  })();
  if (!claimed) return getPayout(db, id);

  const tradesman = db.prepare("SELECT * FROM tradesmen WHERE id = ?").get(claimed.tradesman_id) as TradesmanRow;
  try {
    // Before trying again after an unclear answer, look for the transfer that try may have made.
    if (claimed.unclear === 1) {
      const made = await findTransfer(claimed, env, fetcher);
      if (made) {
        finish(db, claimed, made, now);
        return getPayout(db, id);
      }
    }
    // The money is taken from the customer's own card charge when one covers it, so it can go before the balance has filled.
    const charge = db
      .prepare("SELECT charge_ref FROM customer_payments WHERE job_id = ? AND method = 'card' AND status = 'paid' AND charge_ref != '' AND amount_pence >= ? ORDER BY paid_at DESC LIMIT 1")
      .get(claimed.job_id, claimed.amount_pence) as { charge_ref: string } | undefined;
    const form: Record<string, string> = {
      amount: String(claimed.amount_pence),
      currency: "gbp",
      destination: tradesman.stripe_account_id as string,
      transfer_group: claimed.job_ref || claimed.id,
      description: `${claimed.job_ref} ${claimed.invoice_number}`.trim().slice(0, 120),
      "metadata[payout]": claimed.id,
      "metadata[invoice]": claimed.invoice_number,
      "metadata[job]": claimed.job_ref,
    };
    if (charge && CHARGE_ID.test(charge.charge_ref)) form.source_transaction = charge.charge_ref;
    const made = transferOf(await call(env, fetcher, "POST", "/v1/transfers", form, `sleakfix-payout-${claimed.id}-${claimed.attempts}`));
    if (!made || made.destination !== form.destination || made.amount !== claimed.amount_pence) {
      // Something came back that isn't what was asked for. Treated as unclear: looked for before any second try.
      db.prepare("UPDATE trade_payouts SET status = 'failed', unclear = 1, error = ?, updated_at = ? WHERE id = ?").run("Stripe's answer didn't match what was asked for. Check Stripe before trying again.", now, claimed.id);
      return getPayout(db, id);
    }
    finish(db, claimed, made, now);
  } catch (error) {
    const clear = error instanceof StripeFailed && error.status !== null && error.status >= 400 && error.status < 500;
    const words = error instanceof StripeFailed && clear ? refusalWords(error) : "Stripe didn't answer clearly, so it isn't known whether this went. Stripe is checked for it before it's tried again.";
    db.prepare("UPDATE trade_payouts SET status = 'failed', unclear = ?, error = ?, updated_at = ? WHERE id = ?").run(clear ? 0 : 1, words, now, claimed.id);
    logEvent(db, { type: "payout.failed", actor: "system", jobId: claimed.job_id, tradesmanId: claimed.tradesman_id, summary: `The Stripe payout for ${claimed.job_ref} didn't go: ${words}` }, now);
  }
  return getPayout(db, id);
}

/** Sends every payout that has come due, a few at a time. */
export async function sendDuePayouts(db: Db, options: Outside): Promise<void> {
  const due = db.prepare("SELECT id FROM trade_payouts WHERE status = 'scheduled' AND due_at <= ? ORDER BY due_at LIMIT 5").all(options.now) as { id: string }[];
  for (const { id } of due) await sendPayout(db, id, options);
}

/** One pass of the background: learn what's changed in Stripe, plan, and send what's due. Started by `payouts-timer.ts`. */
export async function runPayouts(db: Db, options: Outside): Promise<void> {
  const { now, env = process.env } = options;
  if (!cardsConnected(env)) return;
  // Accounts that were started but aren't ready yet, for tradesmen who have something waiting to be paid.
  const linking = db
    .prepare(
      `SELECT DISTINCT t.id FROM tradesmen t JOIN invoices i ON i.tradesman_id = t.id
       WHERE t.stripe_account_id IS NOT NULL AND t.stripe_ready_at IS NULL AND i.status = 'due' LIMIT 5`,
    )
    .all() as { id: string }[];
  for (const { id } of linking) await checkStripeLink(db, id, { ...options, gapMs: BACKGROUND_GAP_MS });
  await learnClearance(db, options);
  planPayouts(db, now);
  await sendDuePayouts(db, options);
}

/* ---------------------------- the admin's buttons ---------------------------- */

function jobInvoice(db: Db, jobId: string): InvoiceRow {
  const invoice = latestInvoice(db, jobId);
  if (!invoice) throw notFound("This job has no invoice to pay.");
  return invoice;
}

/**
 * Stops a job's automatic payout: a scheduled one is held, and one not yet
 * scheduled won't be until the admin resumes it. Nothing is sent while stopped.
 */
export function stopPayout(db: Db, jobId: string, now: number): void {
  const invoice = jobInvoice(db, jobId);
  if (invoice.status === "paid") throw conflict("That invoice has already been paid.", "already_paid");
  const live = livePayout(db, invoice.id);
  if (live?.status === "sending") throw conflict("It's going through right now, so it can't be stopped.", "payout_sending");
  if (live?.status === "sent") throw conflict("It has already been sent.", "already_paid");
  db.transaction(() => {
    if (live?.unclear) throw conflict("Reconcile the transfer first.", "unclear");
    db.prepare("INSERT OR IGNORE INTO payout_holds VALUES (?)").run(jobId);
    if (live) setStatus(db, live.id, "stopped", null, now);
    else
      db.prepare(
        `INSERT INTO trade_payouts (id, invoice_id, invoice_number, job_id, job_ref, tradesman_id, amount_pence, due_at, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'stopped', ?, ?)`,
      ).run(newId(), invoice.id, invoice.number, jobId, invoice.job_ref, invoice.tradesman_id, invoiceTotal(invoice), now, now);
    logEvent(db, { type: "payout.stopped", actor: "admin", jobId, tradesmanId: invoice.tradesman_id, summary: `You stopped the automatic Stripe payout for ${invoice.job_ref}` }, now);
  })();
}

/**
 * Lets a stopped payout go again. If everything is still in place it goes at
 * its time (straight away if that has passed); otherwise it is planned afresh,
 * with two clear days, once it is.
 */
export function resumePayout(db: Db, jobId: string, now: number): void {
  const invoice = jobInvoice(db, jobId);
  const live = livePayout(db, invoice.id);
  if (!live || live.status !== "stopped") return;
  const job = db.prepare("SELECT * FROM jobs WHERE id = ?").get(jobId) as JobRow;
  const plan = planFor(db, job, invoice, now);
  db.transaction(() => {
    db.prepare("DELETE FROM payout_holds WHERE job_id=?").run(jobId);
    if (plan.ready && live.due_at > 0) db.prepare("UPDATE trade_payouts SET status = 'scheduled', error = NULL, updated_at = ? WHERE id = ?").run(now, live.id);
    else setStatus(db, live.id, "cancelled", "Resumed: planned again once everything is in.", now);
    logEvent(db, { type: "payout.resumed", actor: "admin", jobId, tradesmanId: invoice.tradesman_id, summary: `You let the automatic Stripe payout for ${invoice.job_ref} go ahead` }, now);
  })();
  if (!plan.ready || live.due_at === 0) planPayouts(db, now);
}

/**
 * Pays a job's invoice by Stripe now, whatever the customer has done: the
 * admin's decision. Their photos are still needed unless the admin says to pay
 * without them, as when paying by hand. Also how a failed payout is tried again.
 */
export async function payNowByStripe(db: Db, jobId: string, input: { withoutPhotos?: boolean }, options: Outside): Promise<TradePayoutRow> {
  const { now, env = process.env } = options;
  if (!cardsConnected(env)) throw new AppError(503, "not_connected", "Stripe isn't connected.");
  const invoice = jobInvoice(db, jobId);
  if (invoice.status === "paid") throw conflict("That invoice has already been paid.", "already_paid");
  const job = db.prepare("SELECT * FROM jobs WHERE id = ?").get(jobId) as JobRow;
  if (job.team_job || job.internal_at != null) throw conflict("This is an internal job, done by you, so there's nobody to pay.", "internal_job");
  if (job.is_demo === 1) throw conflict("A demo job can't be paid by Stripe: the site takes real money.", "demo_job");
  // Ask Stripe afresh if they had started linking but weren't ready the last time anybody looked.
  await checkStripeLink(db, invoice.tradesman_id, options);
  const tradesman = db.prepare("SELECT * FROM tradesmen WHERE id = ?").get(invoice.tradesman_id) as TradesmanRow;
  if (!tradesman.stripe_account_id) throw conflict(`${tradeName(tradesman)} hasn't linked Stripe, so pay them by bank transfer and mark it paid.`, "not_linked");
  if (tradesman.stripe_ready_at == null) throw conflict(`${tradeName(tradesman)} hasn't finished linking Stripe yet, so pay them by bank transfer and mark it paid.`, "not_ready");
  const photos = workPhotoCount(db, jobId, invoice.tradesman_id);
  if (!photosIn(photos) && !input.withoutPhotos) throw new AppError(409, "needs_photos", `There are no before and after photos for this job yet. Tick "Pay anyway" if you're happy to pay without them.`, { extra: { photos } });

  const id = db.transaction(() => {
    const live = livePayout(db, invoice.id);
    if (live?.status === "sending") throw conflict("It's going through right now.", "payout_sending");
    if (live?.status === "sent") throw conflict("It has already been sent.", "already_paid");
    if (live) {
      db.prepare("UPDATE trade_payouts SET status = 'scheduled', due_at = ?, by_admin = 1, without_photos = ?, error = NULL, updated_at = ? WHERE id = ?").run(now, input.withoutPhotos ? 1 : 0, now, live.id);
      return live.id;
    }
    const made = newId();
    db.prepare(
      `INSERT INTO trade_payouts (id, invoice_id, invoice_number, job_id, job_ref, tradesman_id, amount_pence, due_at, status, by_admin, without_photos, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', 1, ?, ?, ?)`,
    ).run(made, invoice.id, invoice.number, jobId, invoice.job_ref, invoice.tradesman_id, invoiceTotal(invoice), now, input.withoutPhotos ? 1 : 0, now, now);
    return made;
  })();
  const row = (await sendPayout(db, id, options)) as TradePayoutRow;
  if (row.status === "failed" || row.status === "cancelled") throw new AppError(row.unclear === 1 ? 502 : 409, "payout_failed", row.error ?? "The payout didn't go.");
  return row;
}

/**
 * For a transfer the admin has reversed in Stripe's dashboard: asks Stripe,
 * and only if it says so, marks the payout reversed and the invoice unpaid
 * again. Nothing here reverses money.
 */
export async function markReversed(db: Db, jobId: string, options: Outside): Promise<void> {
  const { now, env = process.env, fetcher = fetch } = options;
  const invoice = jobInvoice(db, jobId);
  const live = livePayout(db, invoice.id);
  if (!live || live.status !== "sent" || !live.transfer_id) throw conflict("There's no Stripe payout on this job to undo.", "no_payout");
  let transfer: Transfer | null;
  try {
    transfer = transferOf(await call(env, fetcher, "GET", `/v1/transfers/${live.transfer_id}`));
  } catch {
    throw new AppError(502, "stripe_failed", "Stripe couldn't be asked just now. Try again in a minute.");
  }
  if (!transfer || transfer.id !== live.transfer_id || !transfer.reversed) throw conflict("Stripe says that transfer hasn't been reversed. Reverse it in your Stripe dashboard first.", "not_reversed");
  db.transaction(() => {
    db.prepare("INSERT OR IGNORE INTO payout_holds VALUES (?)").run(jobId);
    setStatus(db, live.id, "reversed", null, now);
    unpayInvoice(db, invoice.id, now);
    logEvent(db, { type: "payout.reversed", actor: "admin", jobId, tradesmanId: live.tradesman_id, summary: `The Stripe payout for ${live.job_ref} was reversed, and ${live.invoice_number} is unpaid again` }, now);
  })();
}

/* ------------------------------- what's shown ------------------------------- */

/** A job's payout as the admin's job window and board card show it. Null when the job has no invoice. */
export function payoutView(input: PlanInput & { payout: TradePayoutRow | undefined; env?: Env }): PayoutDTO | null {
  const { invoice, tradesman, payout } = input;
  if (!invoice) return null;
  const linked = stripeLinkView(tradesman ?? { stripe_account_id: null, stripe_ready_at: null }, input.env);
  const base = { linked: linked.state, available: linked.available, dueAt: null, amountPence: null, transferId: null, error: null, unclear: false };
  const live = payout && payout.status !== "cancelled" && payout.status !== "reversed" ? payout : undefined;
  if (live) {
    return {
      ...base,
      state: live.status as PayoutDTO["state"],
      reason: live.status === "stopped" ? "Stopped by you. Nothing will be sent until you resume it." : null,
      dueAt: live.status === "scheduled" ? live.due_at : null,
      amountPence: live.amount_pence,
      transferId: live.transfer_id,
      error: live.error,
      unclear: live.unclear === 1,
    };
  }
  if (invoice.status === "paid") return { ...base, state: payout?.status === "reversed" ? "reversed" : "paid", reason: null };
  const plan = planOf(input);
  // Ready but not yet scheduled: the background will pick it up within a minute.
  return { ...base, state: "waiting", reason: plan.ready ? "Everything's in. It will be scheduled within a minute." : plan.reason };
}

/** The same, for one job, worked out from the database. */
export function payoutForJob(db: Db, job: JobRow, now: number, env: Env = process.env): PayoutDTO | null {
  const invoice = latestInvoice(db, job.id);
  if (!invoice) return null;
  const tradesman = db.prepare("SELECT * FROM tradesmen WHERE id = ?").get(invoice.tradesman_id) as TradesmanRow | undefined;
  const payments = db.prepare("SELECT * FROM customer_payments WHERE job_id = ?").all(job.id) as CustomerPaymentRow[];
  const payout = payoutsByInvoice(db).get(invoice.id);
  return payoutView({
    review: payoutReview(db, job, now),
    job,
    invoice,
    tradesman,
    payments,
    photos: workPhotoCount(db, job.id, invoice.tradesman_id),
    payoutsFrom: payoutsFrom(db),
    now,
    payout,
    env,
  });
}

export { payoutsFrom };
