import {submitWork} from "@/server/workphotos";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db, JobRow, TradesmanRow } from "@/server/db";
import { invoiceForJob, payInvoice, unpayInvoice, updateInvoice } from "@/server/invoices";
import { requireJob } from "@/server/jobs";
import { recordPayment, undoPayment } from "@/server/payments";
import {
  checkStripeLink,
  invoiceTotal,
  learnClearance,
  markReversed,
  payNowByStripe,
  payoutForJob,
  planPayouts,
  resumePayout,
  runPayouts,
  sendDuePayouts,
  startStripeLink,
  stopPayout,
  stripeLinkView,
} from "@/server/payouts";
import { confirmJob, moveJob } from "@/server/pipeline";
import { addWorkPhotos, awardedJob, BOOKED, DAY, HOUR, makeDb, NOW } from "./helpers";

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
      const made = { id: `tr_unit${String(transfers.length + 1).padStart(6, "0")}`, amount: Number(form.amount), destination: form.destination, reversed: false, metadata: { payout: form["metadata[payout]"] } };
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
  if (options.photos !== false) {addWorkPhotos(db, job, tradesman);submitWork(db,requireJob(db,job.id),tradesman,"tradesman",NOW);}
  moveJob(db, job.id, "completed", { now: NOW + HOUR });
  db.prepare("UPDATE jobs SET customer_price_pence = 30000, late_fee_pence = 0 WHERE id = ?").run(job.id);
  if (options.linked !== false) db.prepare("UPDATE tradesmen SET stripe_account_id = ?, stripe_ready_at = ? WHERE id = ?").run(ACCOUNT, NOW, tradesman.id);
  return { job: requireJob(db, job.id), tradesman };
}

const paidByTransfer = (db: Db, job: JobRow, at: number) => recordPayment(db, job.id, { amountPence: 30000, paidAt: at, ref: "BACS from customer" }, at);

function paidByCard(db: Db, job: JobRow, at: number) {
  db.prepare(
    `INSERT INTO customer_payments (id, job_id, job_ref, method, status, amount_pence, payment_ref, paid_at, checked_at, is_demo, created_at, updated_at)
     VALUES ('cardpaymentunit000000000001', ?, ?, 'card', 'paid', 30000, 'pi_unit0000001', ?, ?, 0, ?, ?)`,
  ).run(job.id, job.ref, at, at, at, at);
}

describe("what a payout waits for", () => {
  it("says why nothing is scheduled, one thing at a time, and schedules nothing", () => {
    const db = makeDb();
    const { job, tradesman } = finished(db, { linked: false, photos: false });
    const reason = () => payoutForJob(db, requireJob(db, job.id), NOW + 2 * HOUR, ENV)?.reason;
    expect(reason()).toMatch(/hasn't linked Stripe/);
    db.prepare("UPDATE tradesmen SET stripe_account_id = ? WHERE id = ?").run(ACCOUNT, tradesman.id);
    expect(reason()).toMatch(/hasn't finished linking/);
    db.prepare("UPDATE tradesmen SET stripe_ready_at = ? WHERE id = ?").run(NOW, tradesman.id);
    expect(reason()).toMatch(/before and after photos/);
    addWorkPhotos(db, job, tradesman);
    expect(reason()).toMatch(/Waiting for the customer to pay/);
    recordPayment(db, job.id, { amountPence: 10000, paidAt: NOW + HOUR, ref: "part" }, NOW + HOUR);
    expect(reason()).toMatch(/pay the rest \(£200\)/);
    planPayouts(db, NOW + 2 * HOUR);
    expect(db.prepare("SELECT COUNT(*) AS n FROM trade_payouts").get()).toEqual({ n: 0 });
  });

  it("never pays an invoice raised before automatic payouts began, an internal job or a demo one", () => {
    const db = makeDb();
    const { job } = finished(db);
    paidByTransfer(db, job, NOW + 2 * HOUR);
    db.prepare("UPDATE meta SET value = ? WHERE key = 'payouts_from'").run(String(NOW + 90 * DAY));
    planPayouts(db, NOW + 3 * HOUR);
    expect(payoutForJob(db, requireJob(db, job.id), NOW + 3 * HOUR, ENV)?.reason).toMatch(/before automatic payouts began/);
    db.prepare("UPDATE meta SET value = '0' WHERE key = 'payouts_from'").run();
    db.prepare("UPDATE jobs SET is_demo = 1 WHERE id = ?").run(job.id);
    planPayouts(db, NOW + 3 * HOUR);
    db.prepare("UPDATE jobs SET is_demo = 0 WHERE id = ?").run(job.id);
    moveJob(db, job.id, "internal", { now: NOW + 3 * HOUR });
    planPayouts(db, NOW + 3 * HOUR);
    expect(db.prepare("SELECT COUNT(*) AS n FROM trade_payouts").get()).toEqual({ n: 0 });
    expect(payoutForJob(db, requireJob(db, job.id), NOW + 3 * HOUR, ENV)).toBeNull(); // Internal: the invoice went.
  });
});

describe("an automatic payout", () => {
  it("goes two days after a recorded transfer, once, for the invoice's total, and marks the invoice paid", async () => {
    const db = makeDb();
    const { job } = finished(db);
    paidByTransfer(db, job, NOW + 2 * HOUR);
    const invoice = invoiceForJob(db, job.id)!;

    await runPayouts(db, out(NOW + 3 * HOUR));
    const scheduled = payoutForJob(db, requireJob(db, job.id), NOW + 3 * HOUR, ENV)!;
    // Never less than two days from when it was scheduled, so there is always time to stop it.
    expect(scheduled).toMatchObject({ state: "scheduled", dueAt: NOW + 3 * HOUR + 2 * DAY, amountPence: invoiceTotal(invoice) });

    await runPayouts(db, out(NOW + DAY));
    expect(stripe.sent()).toHaveLength(0);

    await runPayouts(db, out(NOW + 3 * HOUR + 2 * DAY));
    await runPayouts(db, out(NOW + 3 * HOUR + 2 * DAY + 60_000));
    expect(stripe.sent()).toHaveLength(1);
    const [sent] = stripe.sent();
    expect(sent.form).toMatchObject({ amount: String(invoiceTotal(invoice)), currency: "gbp", destination: ACCOUNT, transfer_group: job.ref, "metadata[invoice]": invoice.number });
    expect(sent.form.source_transaction).toBeUndefined(); // The money came by bank, not a card charge.
    expect(sent.key).toMatch(/^sleakfix-payout-[A-Za-z0-9]+-1$/);
    expect(invoiceForJob(db, job.id)).toMatchObject({ status: "paid", paid_ref: "Stripe payout tr_unit000001" });
    expect(payoutForJob(db, requireJob(db, job.id), NOW + 3 * DAY, ENV)).toMatchObject({ state: "sent", transferId: "tr_unit000001" });
    expect(requireJob(db, job.id).status).toBe("completed"); // Its stage is now Paid, worked out from the invoice.
  });

  it("waits for a card payment to clear, and takes the money from that charge", async () => {
    const db = makeDb();
    const { job } = finished(db);
    paidByCard(db, job, NOW + 2 * HOUR);
    stripe.state.availableOn = Math.floor((NOW + 5 * DAY) / 1000);

    // Asked an hour after it was paid at the soonest, then not again for an hour.
    await runPayouts(db, out(NOW + 2 * HOUR + 30 * 60_000));
    expect(stripe.asked.filter((a) => a.path.startsWith("/v1/payment_intents"))).toHaveLength(0);
    await runPayouts(db, out(NOW + 4 * HOUR));
    await runPayouts(db, out(NOW + 4 * HOUR + 60_000));
    expect(stripe.asked.filter((a) => a.path.startsWith("/v1/payment_intents"))).toHaveLength(1);
    expect(payoutForJob(db, requireJob(db, job.id), NOW + 4 * HOUR, ENV)?.reason).toMatch(/Waiting for the money to clear/);

    // Cleared on day 5: due two days after that.
    await runPayouts(db, out(NOW + 5 * DAY));
    expect(payoutForJob(db, requireJob(db, job.id), NOW + 5 * DAY, ENV)).toMatchObject({ state: "scheduled", dueAt: NOW + 7 * DAY });
    await runPayouts(db, out(NOW + 7 * DAY));
    expect(stripe.sent()[0].form.source_transaction).toBe("ch_unit0000001");
  });

  it("is called off if the customer's payment is taken back before it goes", async () => {
    const db = makeDb();
    const { job } = finished(db);
    const payment = paidByTransfer(db, job, NOW + 2 * HOUR);
    planPayouts(db, NOW + 3 * HOUR);
    undoPayment(db, payment.id, NOW + 4 * HOUR);
    await runPayouts(db, out(NOW + 3 * DAY));
    expect(stripe.sent()).toHaveLength(0);
    expect(payoutForJob(db, requireJob(db, job.id), NOW + 3 * DAY, ENV)).toMatchObject({ state: "waiting", reason: expect.stringMatching(/customer to pay/) });
  });
});

describe("the admin's say", () => {
  it("stops a payout, before or after it is scheduled, and resumes it", async () => {
    const db = makeDb();
    const { job } = finished(db);
    stopPayout(db, job.id, NOW + 2 * HOUR); // Before anything was scheduled.
    paidByTransfer(db, job, NOW + 2 * HOUR);
    await runPayouts(db, out(NOW + 5 * DAY));
    expect(stripe.sent()).toHaveLength(0);
    expect(payoutForJob(db, requireJob(db, job.id), NOW + 5 * DAY, ENV)?.state).toBe("stopped");

    // Resumed: planned afresh, with two clear days.
    resumePayout(db, job.id, NOW + 5 * DAY);
    expect(payoutForJob(db, requireJob(db, job.id), NOW + 5 * DAY, ENV)).toMatchObject({ state: "scheduled", dueAt: NOW + 7 * DAY });
    stopPayout(db, job.id, NOW + 6 * DAY);
    await runPayouts(db, out(NOW + 8 * DAY));
    expect(stripe.sent()).toHaveLength(0);
    // Resumed after its time: it goes at the next look.
    resumePayout(db, job.id, NOW + 8 * DAY);
    await runPayouts(db, out(NOW + 8 * DAY + 60_000));
    expect(stripe.sent()).toHaveLength(1);
  });

  it("paying by hand calls a waiting payout off, so nobody is paid twice", async () => {
    const db = makeDb();
    const { job } = finished(db);
    paidByTransfer(db, job, NOW + 2 * HOUR);
    planPayouts(db, NOW + 3 * HOUR);
    moveJob(db, job.id, "paid", { now: NOW + 4 * HOUR, payment: { paidAt: NOW + 4 * HOUR, ref: "Bank transfer, see note" } });
    await runPayouts(db, out(NOW + 5 * DAY));
    expect(stripe.sent()).toHaveLength(0);
    expect(payoutForJob(db, requireJob(db, job.id), NOW + 5 * DAY, ENV)?.state).toBe("paid");
  });

  it("pays by Stripe now, whatever the customer has done, but still wants the photos unless told", async () => {
    const db = makeDb();
    const { job } = finished(db, { photos: false });
    await expect(payNowByStripe(db, job.id, {}, out(NOW + 2 * HOUR))).rejects.toMatchObject({ code: "needs_photos" });
    const row = await payNowByStripe(db, job.id, { withoutPhotos: true }, out(NOW + 2 * HOUR));
    expect(row).toMatchObject({ status: "sent", by_admin: 1 });
    expect(invoiceForJob(db, job.id)?.status).toBe("paid");
    await expect(payNowByStripe(db, job.id, {}, out(NOW + 3 * HOUR))).rejects.toMatchObject({ code: "already_paid" });
    expect(stripe.sent()).toHaveLength(1);
  });

  it("can't pay somebody by Stripe who hasn't linked it, or an internal job", async () => {
    const db = makeDb();
    const { job } = finished(db, { linked: false });
    await expect(payNowByStripe(db, job.id, {}, out(NOW + 2 * HOUR))).rejects.toMatchObject({ code: "not_linked" });
    moveJob(db, job.id, "internal", { now: NOW + 2 * HOUR });
    await expect(payNowByStripe(db, job.id, {}, out(NOW + 2 * HOUR))).rejects.toMatchObject({ status: 404 });
    expect(stripe.sent()).toHaveLength(0);
  });

  it("can only put a Stripe payment back to unpaid once Stripe says it was reversed", async () => {
    const db = makeDb();
    const { job } = finished(db);
    await payNowByStripe(db, job.id, {}, out(NOW + 2 * HOUR));
    const invoice = invoiceForJob(db, job.id)!;
    expect(() => unpayInvoice(db, invoice.id, NOW + 3 * HOUR)).toThrow(/Stripe transfer/);
    expect(() => moveJob(db, job.id, "completed", { now: NOW + 3 * HOUR })).toThrow(/Stripe transfer/);
    await expect(markReversed(db, job.id, out(NOW + 3 * HOUR))).rejects.toMatchObject({ code: "not_reversed" });
    stripe.transfers[0].reversed = true;
    await markReversed(db, job.id, out(NOW + 3 * HOUR));
    expect(invoiceForJob(db, job.id)?.status).toBe("due");
    expect(payoutForJob(db, requireJob(db, job.id), NOW + 3 * HOUR, ENV)?.state).toBe("waiting");
  });
});

describe("never twice", () => {
  it("a refusal is shown and never tried again by itself; trying again uses a fresh key", async () => {
    const db = makeDb();
    const { job } = finished(db);
    paidByTransfer(db, job, NOW + 2 * HOUR);
    planPayouts(db, NOW + 3 * HOUR);
    stripe.state.next = "broke";
    await runPayouts(db, out(NOW + 3 * DAY));
    expect(payoutForJob(db, requireJob(db, job.id), NOW + 3 * DAY, ENV)).toMatchObject({ state: "failed", unclear: false, error: expect.stringMatching(/isn't enough in your Stripe balance/) });
    await runPayouts(db, out(NOW + 4 * DAY));
    expect(stripe.sent()).toHaveLength(1);
    stripe.state.next = "ok";
    await payNowByStripe(db, job.id, {}, out(NOW + 4 * DAY));
    expect(stripe.sent().map((a) => a.key?.slice(-2))).toEqual(["-1", "-2"]);
    expect(invoiceForJob(db, job.id)?.status).toBe("paid");
  });

  it("an unanswered try is looked for in Stripe before another, and found, isn't sent again", async () => {
    const db = makeDb();
    const { job } = finished(db);
    stripe.state.next = "silent-but-sent";
    await expect(payNowByStripe(db, job.id, {}, out(NOW + 2 * HOUR))).rejects.toMatchObject({ code: "payout_failed" });
    expect(payoutForJob(db, requireJob(db, job.id), NOW + 2 * HOUR, ENV)).toMatchObject({ state: "failed", unclear: true });
    expect(invoiceForJob(db, job.id)?.status).toBe("due");
    stripe.state.next = "ok";
    await payNowByStripe(db, job.id, {}, out(NOW + 3 * HOUR));
    expect(stripe.sent()).toHaveLength(1);
    expect(stripe.transfers).toHaveLength(1);
    expect(invoiceForJob(db, job.id)).toMatchObject({ status: "paid", paid_ref: "Stripe payout tr_unit000001" });
  });

  it("an unanswered try that didn't go is sent again with the same key", async () => {
    const db = makeDb();
    const { job } = finished(db);
    stripe.state.next = "silent";
    await expect(payNowByStripe(db, job.id, {}, out(NOW + 2 * HOUR))).rejects.toMatchObject({ code: "payout_failed" });
    stripe.state.next = "ok";
    await payNowByStripe(db, job.id, {}, out(NOW + 3 * HOUR));
    const keys = stripe.sent().map((a) => a.key);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it("nothing can pay, change or move the invoice while a payout is going through, and one cut off is shown as unclear", async () => {
    const db = makeDb();
    const { job } = finished(db);
    paidByTransfer(db, job, NOW + 2 * HOUR);
    planPayouts(db, NOW + 3 * HOUR);
    const invoice = invoiceForJob(db, job.id)!;
    db.prepare("UPDATE trade_payouts SET status = 'sending', updated_at = ? WHERE invoice_id = ?").run(NOW + 3 * DAY, invoice.id);
    expect(() => payInvoice(db, invoice.id, { paidAt: NOW, ref: "by hand", withoutPhotos: true }, NOW + 3 * DAY)).toThrow(/going through/);
    expect(() => updateInvoice(db, invoice.id, { amountPence: 1 }, NOW + 3 * DAY)).toThrow(/going through/);
    expect(() => moveJob(db, job.id, "open", { now: NOW + 3 * DAY })).toThrow(/going through/);
    expect(() => stopPayout(db, job.id, NOW + 3 * DAY)).toThrow(/going through/);
    await sendDuePayouts(db, out(NOW + 3 * DAY));
    expect(stripe.sent()).toHaveLength(0);
    planPayouts(db, NOW + 3 * DAY + 11 * 60_000);
    expect(payoutForJob(db, requireJob(db, job.id), NOW + 3 * DAY, ENV)).toMatchObject({ state: "failed", unclear: true });
  });
});

describe("linking Stripe", () => {
  it("makes one account, sends them only to Stripe's own pages, and is ready only when Stripe says so", async () => {
    const db = makeDb();
    const { tradesman } = awardedJob(db);
    expect(stripeLinkView(tradesman, ENV)).toEqual({ available: true, state: "none" });
    expect(stripeLinkView(tradesman, {})).toEqual({ available: false, state: "none" });
    const url = await startStripeLink(db, tradesman, "https://example.test/t/key?stripe=1", NOW, ENV, stripe.fetcher);
    expect(url).toBe(stripe.state.linkUrl);
    const made = stripe.asked.find((a) => a.path === "/v1/accounts")!;
    // Stripe is told our id for them, and nothing about who they are.
    expect(made.form).toEqual({ type: "express", country: "GB", "capabilities[transfers][requested]": "true", "metadata[tradesman]": tradesman.id });
    const again = db.prepare("SELECT * FROM tradesmen WHERE id = ?").get(tradesman.id) as TradesmanRow;
    expect(stripeLinkView(again, ENV).state).toBe("started");
    await startStripeLink(db, again, "https://example.test/t/key?stripe=1", NOW, ENV, stripe.fetcher);
    expect(stripe.asked.filter((a) => a.path === "/v1/accounts")).toHaveLength(1);

    stripe.state.linkUrl = "https://evil.example/onboard";
    await expect(startStripeLink(db, again, "https://example.test/t/key?stripe=1", NOW, ENV, stripe.fetcher)).rejects.toMatchObject({ status: 502 });

    stripe.state.transfers = "inactive";
    await checkStripeLink(db, tradesman.id, out(NOW + HOUR));
    expect((db.prepare("SELECT stripe_ready_at FROM tradesmen WHERE id = ?").get(tradesman.id) as TradesmanRow).stripe_ready_at).toBeNull();
    stripe.state.transfers = "active";
    await checkStripeLink(db, tradesman.id, out(NOW + HOUR + 5_000)); // Too soon to ask again.
    expect((db.prepare("SELECT stripe_ready_at FROM tradesmen WHERE id = ?").get(tradesman.id) as TradesmanRow).stripe_ready_at).toBeNull();
    await checkStripeLink(db, tradesman.id, out(NOW + 2 * HOUR));
    expect((db.prepare("SELECT stripe_ready_at FROM tradesmen WHERE id = ?").get(tradesman.id) as TradesmanRow).stripe_ready_at).toBe(NOW + 2 * HOUR);
  });

  it("isn't offered without Stripe connected, and nothing runs", async () => {
    const db = makeDb();
    const { tradesman, job } = finished(db);
    paidByTransfer(db, job, NOW + 2 * HOUR);
    await expect(startStripeLink(db, tradesman, "https://example.test/t/key", NOW, {}, stripe.fetcher)).rejects.toMatchObject({ status: 503 });
    await runPayouts(db, { now: NOW + 5 * DAY, env: {}, fetcher: stripe.fetcher });
    expect(stripe.asked).toHaveLength(0);
  });
});

describe("learnClearance", () => {
  it("only asks about card payments a payout is waiting on", async () => {
    const db = makeDb();
    const { job } = finished(db, { linked: false });
    paidByCard(db, job, NOW);
    await learnClearance(db, out(NOW + 2 * HOUR));
    expect(stripe.asked.map((a) => a.path)).toEqual(["/v1/payment_intents/pi_unit0000001?expand[]=latest_charge.balance_transaction"]);
    const row = db.prepare("SELECT cleared_at, charge_ref FROM customer_payments WHERE job_id = ?").get(job.id);
    expect(row).toEqual({ cleared_at: stripe.state.availableOn * 1000, charge_ref: "ch_unit0000001" });
    await learnClearance(db, out(NOW + 9 * HOUR));
    expect(stripe.asked).toHaveLength(1); // Cleared: never asked again.
  });
});
