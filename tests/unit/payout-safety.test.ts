/**
 * Sleak Fix • proposed payout and customer safeguards • 1 January 2027 • e4c1889
 *
 * Run as tests/unit/payout-safety.test.ts with npm test -- tests/unit/payout-safety.test.ts.
 * Standalone audit attachment. The two controls should pass. The remaining tests are
 * proposed product rules, deliberately red on the audited revision. All money is in pence.
 * Database and payment provider are in memory. No secrets or network access required.
 */
import { beforeEach, expect, it } from "vitest";
import type { Db, JobRow, TradesmanRow } from "@/server/db";
import { deleteInvoice, ensureInvoice, invoiceForJob, payInvoice, updateInvoice } from "@/server/invoices";
import { requireJob, updateJob } from "@/server/jobs";
import { recordPayment, undoPayment, startCardPayment, syncPaymentsNowAndThen, sumsOf, paymentsForJob } from "@/server/payments";
import { markReversed, payoutForJob, runPayouts, stopPayout } from "@/server/payouts";
import { requestCancel } from "@/server/cancels";
import { AppError } from "@/server/errors";
import { acceptWithTerms } from "@/server/agreements";
import type { Fetcher } from "@/server/stripe";
import { submitWork } from "@/server/workphotos";
import { confirmJob, finishJob, moveJob } from "@/server/pipeline";
import { addWorkPhotos, awardedJob, BOOKED, DAY, HOUR, makeDb, NOW, ACCEPTED, SIGNER, SECRET, usedLink, addTradesman, addQuote } from "./helpers";

/**
 * Paying tradesmen through Stripe Connect (payouts.ts; Jordan, 11 December 2026).
 * A stand-in for Stripe answers each request and writes down what it was asked;
 * no test here reaches the real Stripe.
 */

const ENV = { STRIPE_SECRET_KEY: "rk_test_unit" };
const ACCOUNT = "acct_unit000001";

type Asked = { method: string; path: string; form: Record<string, string>; key: string | null };

function fakeStripe() {
  const asked: Asked[] = [];
  const transfers: Record<string, unknown>[] = [];
  const state = {
    transfers: "active" as string,
    availableOn: Math.floor((NOW + HOUR) / 1000),
    /** What the next transfer request does: go through, be refused for want of balance, or never be answered. */
    next: "ok" as "ok" | "broke" | "silent" | "silent-but-sent",
    linkUrl: "https://connect.stripe.com/setup/e/acct_unit000001/abcdef",
  };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetcher = async (url: string, init?: RequestInit) => {
    const { pathname, search } = new URL(url);
    const form = Object.fromEntries(new URLSearchParams(typeof init?.body === "string" ? init.body : ""));
    const headers = (init?.headers ?? {}) as Record<string, string>;
    asked.push({ method: init?.method ?? "GET", path: pathname + search, form, key: headers["idempotency-key"] ?? null });
    if (pathname === "/v1/accounts" && init?.method === "POST") return reply(200, { id: ACCOUNT, object: "account" });
    if (pathname === "/v1/account_links") return reply(200, { object: "account_link", url: state.linkUrl });
    if (pathname === `/v1/accounts/${ACCOUNT}`) return reply(200, { id: ACCOUNT, capabilities: { transfers: state.transfers } });
    if (pathname.startsWith("/v1/payment_intents/")) {
      const id = pathname.split("/")[3];
      return reply(200, { id, latest_charge: { id: "ch_unit0000001", balance_transaction: { available_on: state.availableOn } } });
    }
    if (pathname === "/v1/transfers" && init?.method === "POST") {
      const made = {
        id: `tr_unit${String(transfers.length + 1).padStart(6, "0")}`,
        amount: Number(form.amount),
        destination: form.destination,
        reversed: false,
        metadata: { payout: form["metadata[payout]"] },
      };
      if (state.next === "broke") return reply(400, { error: { code: "balance_insufficient", message: "You have insufficient funds in your Stripe account." } });
      if (state.next === "silent") throw new Error("connection reset");
      transfers.push(made);
      if (state.next === "silent-but-sent") throw new Error("connection reset after sending");
      return reply(200, made);
    }
    if (pathname === "/v1/transfers") return reply(200, { data: transfers });
    if (pathname.startsWith("/v1/transfers/")) return reply(200, transfers.find((t) => t.id === pathname.split("/")[3]) ?? {});
    return reply(404, { error: { message: "no such thing" } });
  };
  return { asked, transfers, state, fetcher, sent: () => asked.filter((a) => a.method === "POST" && a.path === "/v1/transfers") };
}

let stripe: ReturnType<typeof fakeStripe>;
beforeEach(() => {
  stripe = fakeStripe();
});
const out = (now: number) => ({ now, env: ENV, fetcher: stripe.fetcher });

/** A finished job, its tradesman linked to Stripe with photos in, the customer charged £300 and not yet paid. */
function finished(db: Db, options: { linked?: boolean; photos?: boolean } = {}): { job: JobRow; tradesman: TradesmanRow } {
  // Every test invoice is raised "today" in the past (NOW), so automatic payouts are counted from the start of time here.
  db.prepare("UPDATE meta SET value = '0' WHERE key = 'payouts_from'").run();
  const { job, tradesman } = awardedJob(db);
  confirmJob(db, job, tradesman, "tradesman", NOW, BOOKED);
  if (options.photos !== false) addWorkPhotos(db, job, tradesman);
  if (options.photos !== false) submitWork(db, requireJob(db, job.id), tradesman, "tradesman", NOW + 1000);
  moveJob(db, job.id, "completed", { now: NOW + HOUR });
  db.prepare("UPDATE jobs SET customer_price_pence = 30000, late_fee_pence = 0 WHERE id = ?").run(job.id);
  if (options.linked !== false) db.prepare("UPDATE tradesmen SET stripe_account_id = ?, stripe_ready_at = ? WHERE id = ?").run(ACCOUNT, NOW, tradesman.id);
  return { job: requireJob(db, job.id), tradesman };
}

const paidByTransfer = (db: Db, job: JobRow, at: number) => recordPayment(db, job.id, { amountPence: 30000, paidAt: at, ref: "BACS from customer" }, at);

// The £95 supplier invoice and £300 customer charge are intentionally different.
const start = NOW + 3 * HOUR;
const due = start + 2 * DAY;
const amounts = () => stripe.transfers.map((t) => t.amount);
async function schedule() {
  const db = makeDb();
  const { job } = finished(db);
  const invoice = invoiceForJob(db, job.id)!;
  const payment = paidByTransfer(db, job, start - 10);
  await runPayouts(db, out(start));
  expect(payoutForJob(db, job, start, ENV)?.state).toBe("scheduled");
  return { db, job, invoice, payment };
}

// Controls catch a broken fixture or a blanket switch-off of transfers.
it("Control A • unpaid job stays unpaid", async () => {
  const db = makeDb();
  finished(db);
  await runPayouts(db, out(start));
  await runPayouts(db, out(due + DAY));
  expect(amounts()).toEqual([]);
});
it("Control B • pays once when eligible even across repeated runs", async () => {
  const { db } = await schedule();
  await runPayouts(db, out(due - 1));
  expect(amounts()).toEqual([]);
  await runPayouts(db, out(due));
  await runPayouts(db, out(due + 3 * DAY));
  expect(amounts()).toEqual([9500]);
});

it("P1 • a paid invoice cannot be deleted and replaced to pay the job twice", async () => {
  const { db, job, invoice } = await schedule();
  await runPayouts(db, out(due));
  expect(amounts()).toEqual([9500]);
  try {
    deleteInvoice(db, invoice.id, due + 1);
    ensureInvoice(db, job, due + 2);
  } catch (e) {
    if (!(e instanceof AppError && e.status === 409)) throw e;
  }
  await runPayouts(db, out(due + 5000));
  await runPayouts(db, out(due + 3 * DAY));
  expect(new Set(stripe.sent().map((s) => s.key)).size).toBe(1);
  expect(amounts()).toEqual([9500]);
});
it("P2 • a changed amount cannot use the old approval window", async () => {
  const { db, invoice } = await schedule();
  updateInvoice(db, invoice.id, { amountPence: 27500 }, due - 1000);
  await runPayouts(db, out(due));
  expect(amounts()).toEqual([]);
});
it("P3 • Stop lasts until Resume even after work reopens", async () => {
  const { db, job } = await schedule();
  stopPayout(db, job.id, start + 1);
  moveJob(db, job.id, "in_progress", { now: start + 2 });
  moveJob(db, job.id, "completed", { now: start + 3 });
  await runPayouts(db, out(start + 4));
  await runPayouts(db, out(due + DAY));
  expect(amounts()).toEqual([]);
});
it("P4 • reversal requires a decision before paying again", async () => {
  const { db, job } = await schedule();
  await runPayouts(db, out(due));
  stripe.transfers[0].reversed = true;
  await markReversed(db, job.id, out(due + 1));
  await runPayouts(db, out(due + 5000));
  await runPayouts(db, out(due + 3 * DAY));
  expect(amounts()).toEqual([9500]);
});
it("P5 • an identical receipt requires review before it can count twice", async () => {
  const db = makeDb();
  const { job } = finished(db);
  const details = { amountPence: 15000, paidAt: start - 10, ref: "bank entry 123" };
  recordPayment(db, job.id, details, start - 10);
  try {
    recordPayment(db, job.id, details, start - 10);
  } catch (e) {
    if (!(e instanceof AppError && e.status === 409)) throw e;
  }
  await runPayouts(db, out(start));
  await runPayouts(db, out(due));
  expect(amounts()).toEqual([]);
});
it("P6 • a replacement receipt starts a fresh review period", async () => {
  const { db, job, payment } = await schedule();
  undoPayment(db, payment.id, due - 2000);
  paidByTransfer(db, job, due - 1000);
  await runPayouts(db, out(due));
  expect(amounts()).toEqual([]);
});
it("P7 • a pending cancellation requires review before automation runs", async () => {
  const db = makeDb();
  const { job } = finished(db);
  moveJob(db, job.id, "in_progress", { now: start - 5 });
  requestCancel(db, job.id, "not needed", start - 4);
  moveJob(db, job.id, "completed", { now: start - 3 });
  paidByTransfer(db, job, start - 2);
  await runPayouts(db, out(start));
  await runPayouts(db, out(due + DAY));
  expect(amounts()).toEqual([]);
});
it("P8 • reconcile an ambiguous Stripe result before recording manual payment", async () => {
  const { db, invoice } = await schedule();
  stripe.state.next = "silent-but-sent";
  await runPayouts(db, out(due));
  expect(amounts()).toEqual([9500]);
  expect(() => payInvoice(db, invoice.id, { ref: "manual", paidAt: due + 1 }, due + 1)).toThrow(AppError);
});
/** A stand-in for Stripe: keeps what it was asked, and plays back checkouts that can be paid, run out or refuse. */
function fakeCheckout(options: { noKlarna?: boolean; down?: boolean; wrongUrl?: boolean } = {}) {
  const sessions = new Map<
    string,
    { id: string; status: string; payment_status: string; amount_total: number; url: string | null; payment_intent: string | null; expires_at: number }
  >();
  const calls: { method: string; path: string; form: URLSearchParams; headers: Record<string, string> }[] = [];
  let n = 0;
  const fetcher: Fetcher = async (url, init = {}) => {
    const path = new URL(url).pathname;
    const form = new URLSearchParams(typeof init.body === "string" ? init.body : "");
    calls.push({ method: init.method ?? "GET", path, form, headers: init.headers as Record<string, string> });
    if (options.down) return new Response('{"error":{"message":"Invalid API Key provided: rk_test_******unit"}}', { status: 401 });
    const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (options.noKlarna && form.get("payment_method_types[1]")) return answer({ error: { message: "klarna is not activated" } }, 400);
    if (init.method === "POST" && path === "/v1/checkout/sessions") {
      const id = `cs_test_${String(++n).padStart(8, "0")}`;
      const session = {
        id,
        status: "open",
        payment_status: "unpaid",
        amount_total: Number(form.get("line_items[0][price_data][unit_amount]")),
        url: options.wrongUrl ? `https://checkout.example.net/${id}` : `https://checkout.stripe.com/c/pay/${id}`,
        payment_intent: null,
        expires_at: Number(form.get("expires_at")),
      };
      sessions.set(id, session);
      return answer(session);
    }
    const id = path.split("/")[4];
    const session = sessions.get(id);
    if (!session) return answer({ error: { message: "No such checkout.session" } }, 404);
    if (init.method === "POST" && path.endsWith("/expire")) {
      if (session.status !== "open") return answer({ error: { message: "Only Checkout Sessions with a status in [open] can be expired." } }, 400);
      session.status = "expired";
      session.url = null;
    }
    return answer(session);
  };
  /** The customer pays the checkout that is open. */
  const pay = (id: string) => Object.assign(sessions.get(id)!, { status: "complete", payment_status: "paid", url: null, payment_intent: `pi_${id.slice(8)}` });
  const runOut = (id: string) => Object.assign(sessions.get(id)!, { status: "expired", url: null });
  const made = () => calls.filter((c) => c.method === "POST" && c.path === "/v1/checkout/sessions");
  return { fetcher, calls, sessions, pay, runOut, made };
}

// Existing customer fixture. £133 accepted, £95 to the worker.
// Explicitly choose an early start except when testing the waiting period.
function booked(wait = false) {
  const db = makeDb();
  const { job } = usedLink(db);
  const worker = addTradesman(db).row;
  const quote = addQuote(db, job, worker);
  const ticked = ACCEPTED.ticked.map((t) => (!wait && t === "wait" ? "early" : t));
  acceptWithTerms(db, job.id, quote.id, 13300, { ...ACCEPTED, ticked }, SIGNER, NOW);
  confirmJob(db, requireJob(db, job.id), worker, "tradesman", NOW, BOOKED);
  return { db, worker, job: requireJob(db, job.id) };
}
const card = (db: Db, job: JobRow, fetcher: Fetcher) => startCardPayment(db, job.id, { now: NOW + 200, origin: "https://sleakfix.example", env: ENV, fetcher });

it("C1 • close a stale checkout when a transfer settles the balance", async () => {
  const { db, job, worker } = booked();
  addWorkPhotos(db, job, worker);
  submitWork(db, job, worker, "tradesman", NOW + 1);
  finishJob(db, requireJob(db, job.id), worker, "tradesman", NOW + 2);
  const wire = fakeCheckout();
  recordPayment(db, job.id, { amountPence: 4300, ref: "deposit", paidAt: NOW + 100 }, NOW + 100);
  await card(db, job, wire.fetcher);
  const session = Array.from(wire.sessions.values())[0];
  expect(session.amount_total).toBe(9000);
  recordPayment(db, job.id, { amountPence: 9000, ref: "balance", paidAt: NOW + 300 }, NOW + 300);
  expect(sumsOf(requireJob(db, job.id), paymentsForJob(db, job.id)).duePence).toBe(0);
  syncPaymentsNowAndThen(db, NOW + 120000, ENV, wire.fetcher);
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(session.status).toBe("expired");
});
it("C2 • never offer an unapproved increase for early checkout", async () => {
  const { db, job } = booked();
  const wire = fakeCheckout();
  updateJob(db, job.id, { customerPricePence: 18000 }, NOW + 1, SECRET);
  try {
    await card(db, job, wire.fetcher);
  } catch (e) {
    if (!(e instanceof AppError && e.status === 409)) throw e;
  }
  for (const session of wire.sessions.values()) expect(session.amount_total).toBeLessThanOrEqual(13300);
});
it("C3 • no automatic bill before the requested start date", () => {
  const { db, job, worker } = booked(true);
  try {
    finishJob(db, job, worker, "tradesman", NOW + 1);
  } catch (e) {
    if (!(e instanceof AppError && e.status === 409)) throw e;
  }
  expect(requireJob(db, job.id).payment_asked_at).toBeNull();
});
it("C4 • no automatic bill while a cancellation request needs review", () => {
  const { db, job } = booked();
  requestCancel(db, job.id, "Please cancel", NOW + 1);
  try {
    moveJob(db, job.id, "completed", { now: NOW + 2 });
  } catch (e) {
    if (!(e instanceof AppError && e.status === 409)) throw e;
  }
  expect(requireJob(db, job.id).payment_asked_at).toBeNull();
});
