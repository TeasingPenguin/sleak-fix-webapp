import { beforeEach, describe, expect, it } from "vitest";
import { acceptWithTerms } from "@/server/agreements";
import type { CustomerPaymentRow, Db, JobRow, TradesmanRow } from "@/server/db";
import { listEvents } from "@/server/events";
import { resetLimits } from "@/server/guard";
import { requireJob, setJobStatus, updateJob } from "@/server/jobs";
import { getLink } from "@/server/links";
import { adminBill, askForPayment, askGapMs, billed, canPayEarly, closeOpenCard, customerBill, getPayment, paymentsForJob, recordPayment, setLateFee, startCardPayment, stopAsking, sumsOf, suggestedLateFee, syncPayment, syncPaymentsNowAndThen, undoPayment } from "@/server/payments";
import { confirmJob, finishJob, handBackJob, moveJob } from "@/server/pipeline";
import { awardQuote } from "@/server/quotes";
import { payTerms, setPayTerms } from "@/server/settings";
import { cardsConnected, type Fetcher } from "@/server/stripe";
import { adminFeed, customerLinkState, tradeFeed } from "@/server/views";
import { ACCEPTED, addJob, addQuote, addTradesman, BOOKED, DAY, makeDb as freshDb, NOW, SECRET, SIGNER, usedLink } from "./helpers";

// What a customer owes the business and what has come in. The customer pays the business; the business
// pays the tradesman. Nothing is asked for until the work is finished, and a card payment only ever
// counts when the payment service itself says it went through.

beforeEach(() => resetLimits());

/** These tests are about dates and what follows from them, so they give a week to pay. (The usual is the day the work is finished.) */
function makeDb(): Db {
  const db = freshDb();
  setPayTerms(db, { paymentDays: 7 }, NOW);
  return db;
}

const ENV = { STRIPE_SECRET_KEY: "rk_test_unit" };
const ORIGIN = "https://sleakfix.example";

/** A finished job the customer accepted themselves at £133, with the tradesman on £95. */
function finished(db: Db, accept: typeof ACCEPTED | { payingAs: "business"; ticked: string[] } = {...ACCEPTED,ticked:ACCEPTED.ticked.map(t=>t==="wait"?"early":t)}) {
  const { link, job } = usedLink(db);
  const dan = addTradesman(db).row;
  const quote = addQuote(db, job, dan);
  acceptWithTerms(db, job.id, quote.id, 13_300, accept, SIGNER, NOW);
  confirmJob(db, requireJob(db, job.id), dan, "tradesman", NOW, BOOKED);
  finishJob(db, requireJob(db, job.id), dan, "tradesman", NOW);
  return { link, dan, quote, job: requireJob(db, job.id) };
}

/** A stand-in for Stripe: keeps what it was asked, and plays back checkouts that can be paid, run out or refuse. */
function stripe(options: { noKlarna?: boolean; down?: boolean; wrongUrl?: boolean } = {}) {
  const sessions = new Map<string, { id: string; status: string; payment_status: string; amount_total: number; url: string | null; payment_intent: string | null; expires_at: number }>();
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
      const session = { id, status: "open", payment_status: "unpaid", amount_total: Number(form.get("line_items[0][price_data][unit_amount]")), url: options.wrongUrl ? `https://checkout.example.net/${id}` : `https://checkout.stripe.com/c/pay/${id}`, payment_intent: null, expires_at: Number(form.get("expires_at")) };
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

const start = (db: Db, job: JobRow, wire: ReturnType<typeof stripe>, now = NOW) => startCardPayment(db, job.id, { now, origin: ORIGIN, env: ENV, fetcher: wire.fetcher });
const bill = (db: Db, job: JobRow, now = NOW) => customerBill(requireJob(db, job.id), paymentsForJob(db, job.id), now, ENV);

describe("asking a customer to pay", () => {
  it("happens by itself when a job they accepted here is finished, with the usual days to pay", () => {
    const db = makeDb();
    const { job } = finished(db);
    expect(job).toMatchObject({ status: "completed", payment_asked_at: NOW, payment_due_on: "2026-12-04" });
    expect(billed(job)).toBe(true);
    expect(bill(db, job)).toEqual({ early: false, pricePence: 13_300, lateFeePence: 0, paidPence: 0, duePence: 13_300, dueOn: "2026-12-04", overdue: false, dueToday: false, card: true, klarna: true, transfer: null, payments: [] });
  });

  it("isn't asked for before the work is finished, though they can pay early if they like", () => {
    const db = makeDb();
    const { link, job } = usedLink(db);
    const dan = addTradesman(db).row;
    const quote = addQuote(db, job, dan);
    acceptWithTerms(db, job.id, quote.id, 13_300, ACCEPTED, SIGNER, NOW);
    expect(bill(db, job)).toBeNull();
    const state = customerLinkState(db, getLink(db, link.id)!, NOW);
    expect(state.status === "used" && state.job.bill).toMatchObject({ early: true, duePence: 13_300, dueOn: null, overdue: false });
    expect(() => askForPayment(db, job.id, NOW)).toThrowError(expect.objectContaining({ code: "not_finished" }));
  });

  it("follows the days-to-pay setting as it stands on the day", () => {
    const db = makeDb();
    setPayTerms(db, { paymentDays: 14 }, NOW);
    expect(finished(db).job.payment_due_on).toBe("2026-12-11");
    expect(payTerms(db, NOW)).toMatchObject({ paymentDays: 14, householdPercent: 4 });
  });

  it("is left to the admin for a job the customer never saw the price of, one agreed before there were terms, and a demo job", () => {
    for (const change of ["UPDATE jobs SET show_prices = 0", "UPDATE jobs SET legacy_terms = 1", "UPDATE jobs SET is_demo = 1"]) {
      const db = makeDb();
      const { job } = usedLink(db);
      const dan = addTradesman(db).row;
      const quote = addQuote(db, job, dan);
      awardQuote(db, job.id, quote.id, NOW);
      db.prepare(change).run();
      confirmJob(db, requireJob(db, job.id), dan, "admin", NOW);
      const done = finishJob(db, requireJob(db, job.id), dan, "admin", NOW);
      expect(done.payment_asked_at, change).toBeNull();
      expect(bill(db, done), change).toBeNull();
      // The admin can still ask.
      expect(askForPayment(db, job.id, NOW + 1000)).toMatchObject({ payment_asked_at: NOW + 1000, payment_due_on: "2026-12-04" });
    }
  });

  it("needs a figure to ask for", () => {
    const db = makeDb();
    const { job } = finished(db);
    stopAsking(db, job.id, NOW);
    updateJob(db, job.id, { customerPricePence: null }, NOW, SECRET);
    expect(() => askForPayment(db, job.id, NOW)).toThrowError(expect.objectContaining({ code: "no_price" }));
  });

  it("asks for what the admin is charging, which they can change after the price was agreed", () => {
    const db = makeDb();
    const { job } = finished(db);
    updateJob(db, job.id, { customerPricePence: 15_000 }, NOW, SECRET);
    expect(bill(db, job)).toMatchObject({ pricePence: 15_000, duePence: 15_000 });
  });

  it("stops when the admin says so, and when the job turns out not to be finished after all", () => {
    const db = makeDb();
    const { job } = finished(db);
    expect(stopAsking(db, job.id, NOW)).toMatchObject({ payment_asked_at: null, payment_due_on: null });
    expect(bill(db, job)).toBeNull();

    const other = makeDb();
    const second = finished(other);
    setLateFee(other, second.job.id, 500, "late", NOW + 30 * DAY);
    moveJob(other, second.job.id, "in_progress", { now: NOW + 31 * DAY });
    expect(requireJob(other, second.job.id)).toMatchObject({ status: "in_progress", payment_asked_at: null, payment_due_on: null, late_fee_pence: 0 });
    // Finished again, they are asked afresh, with a new date.
    moveJob(other, second.job.id, "completed", { now: NOW + 40 * DAY });
    expect(requireJob(other, second.job.id).payment_due_on).toBe("2027-01-13");
  });

  it("is forgotten with the agreement when the job is handed back", () => {
    const db = makeDb();
    const { link, job } = usedLink(db);
    const dan = addTradesman(db).row;
    const quote = addQuote(db, job, dan);
    acceptWithTerms(db, job.id, quote.id, 13_300, ACCEPTED, SIGNER, NOW);
    confirmJob(db, requireJob(db, job.id), dan, "tradesman", NOW, BOOKED);
    handBackJob(db, requireJob(db, job.id), dan, "tradesman", NOW);
    expect(requireJob(db, job.id)).toMatchObject({ status: "open", payment_asked_at: null, early_start: null });
    expect(getLink(db, link.id)).toBeDefined();
  });
});

describe("payments the admin writes down", () => {
  it("come off what is owed, in part or in full, and can be taken back", () => {
    const db = makeDb();
    const { job } = finished(db);
    const part = recordPayment(db, job.id, { amountPence: 5_000, paidAt: NOW, ref: "BACS PRIYA" }, NOW);
    expect(bill(db, job)).toMatchObject({ paidPence: 5_000, duePence: 8_300, payments: [{ amountPence: 5_000, paidAt: NOW, method: "manual" }] });
    recordPayment(db, job.id, { amountPence: 8_300, paidAt: NOW + DAY, ref: "cash" }, NOW + DAY);
    expect(bill(db, job, NOW + DAY)).toMatchObject({ paidPence: 13_300, duePence: 0, overdue: false, card: false });
    expect(listEvents(db)[0].summary).toBe("You recorded £83 from the customer for SF-1001 Leak under the kitchen sink");

    undoPayment(db, part.id, NOW + 2 * DAY);
    expect(bill(db, job, NOW + 2 * DAY)).toMatchObject({ paidPence: 8_300, duePence: 5_000 });
    expect(getPayment(db, part.id)?.status).toBe("cancelled");
  });

  it("have to be a real amount, on a real day", () => {
    const db = makeDb();
    const { job } = finished(db);
    for (const amountPence of [0, -1, 1.5, 100_000_001]) expect(() => recordPayment(db, job.id, { amountPence, paidAt: NOW, ref: "" }, NOW)).toThrowError(expect.objectContaining({ status: 400 }));
    expect(() => recordPayment(db, job.id, { amountPence: 100, paidAt: NOW + 3 * DAY, ref: "" }, NOW)).toThrowError(/future/);
  });

  it("an overpayment never shows as a debt the other way", () => {
    const db = makeDb();
    const { job } = finished(db);
    recordPayment(db, job.id, { amountPence: 20_000, paidAt: NOW, ref: "" }, NOW);
    expect(sumsOf(requireJob(db, job.id), paymentsForJob(db, job.id))).toMatchObject({ paidPence: 20_000, duePence: 0 });
  });
});

describe("paying late", () => {
  it("shows as overdue from the day after it was due, to the customer and the admin", () => {
    const db = makeDb();
    const { job } = finished(db);
    // Due on 4 December.
    expect(bill(db, job, Date.UTC(2026, 11, 4, 22))?.overdue).toBe(false);
    expect(bill(db, job, Date.UTC(2026, 11, 5, 9))?.overdue).toBe(true);
    const admin = adminBill(db, requireJob(db, job.id), paymentsForJob(db, job.id), Date.UTC(2026, 11, 14, 9), ENV);
    expect(admin).toMatchObject({ asked: true, dueOn: "2026-12-04", daysLate: 10, duePence: 13_300, lateFeePence: 0, card: true });
  });

  it("offers a private customer's interest at the rate above base, and nothing fixed", () => {
    const db = makeDb();
    const { job } = finished(db);
    const now = Date.UTC(2027, 0, 3, 9); // 30 days after 4 December
    const offered = suggestedLateFee(db, requireJob(db, job.id), sumsOf(requireJob(db, job.id), []), now);
    // £133 for 30 days at 8% a year: 87p.
    expect(offered).toEqual({ daysLate: 30, ratePercent: 8, interestPence: 87, fixedPence: 0, totalPence: 87 });
  });

  it("offers a business statutory interest and the fixed sum", () => {
    const db = makeDb();
    const { job } = finished(db, { payingAs: "business", ticked: ["options", "terms", "scope", "contract", "pay", "direct"] });
    const now = Date.UTC(2027, 0, 3, 9);
    const offered = suggestedLateFee(db, requireJob(db, job.id), sumsOf(requireJob(db, job.id), []), now);
    // Reference rate 3.75% until the year turns, then 4%: 27 days at 11.75%, 3 at 12%. Plus £40 on a debt under £1,000.
    expect(offered).toMatchObject({ daysLate: 30, ratePercent: 12, fixedPence: 4_000 });
    expect(offered?.interestPence).toBe(Math.round((13_300 * (0.1175 * 27 + 0.12 * 3)) / 365));
  });

  it("is worked out on what is still owed of the price, never on a late charge already added", () => {
    const db = makeDb();
    const { job } = finished(db);
    const now = Date.UTC(2027, 0, 3, 9);
    recordPayment(db, job.id, { amountPence: 10_000, paidAt: NOW, ref: "" }, NOW);
    setLateFee(db, job.id, 5_000, "30 days late", now);
    const fresh = requireJob(db, job.id);
    const offered = suggestedLateFee(db, fresh, sumsOf(fresh, paymentsForJob(db, job.id)), now);
    // £33 still owed of the price: 30 days at 8% is 22p, whatever has been added since.
    expect(offered?.interestPence).toBe(22);
  });

  it("is never added by itself: the admin adds it, the customer's bill shows it, and it comes off again", () => {
    const db = makeDb();
    const { job } = finished(db);
    const now = Date.UTC(2027, 0, 3, 9);
    expect(bill(db, job, now)).toMatchObject({ lateFeePence: 0, duePence: 13_300, overdue: true });
    setLateFee(db, job.id, 87, "30 days late at 8%", now);
    expect(bill(db, job, now)).toMatchObject({ pricePence: 13_300, lateFeePence: 87, duePence: 13_387 });
    expect(adminBill(db, requireJob(db, job.id), [], now, ENV)).toMatchObject({ lateFeePence: 87, lateFeeNote: "30 days late at 8%", duePence: 13_387 });
    setLateFee(db, job.id, 0, "", now);
    expect(bill(db, job, now)).toMatchObject({ lateFeePence: 0, duePence: 13_300 });
  });

  it("can't go on a job nobody has been asked to pay for", () => {
    const db = makeDb();
    const { job } = finished(db);
    stopAsking(db, job.id, NOW);
    expect(() => setLateFee(db, job.id, 500, "", NOW)).toThrowError(expect.objectContaining({ code: "not_billed" }));
    expect(() => setLateFee(db, job.id, -1, "", NOW)).toThrowError(expect.objectContaining({ status: 400 }));
  });

  it("the base rate is kept as a history, so a change today doesn't rewrite what yesterday cost", () => {
    const db = makeDb();
    expect(payTerms(db, NOW).basePercent).toBe(4);
    setPayTerms(db, { basePercent: 4.5 }, NOW + 10 * DAY);
    expect(payTerms(db, NOW + 9 * DAY).basePercent).toBe(4);
    expect(payTerms(db, NOW + 10 * DAY).basePercent).toBe(4.5);
    for (const bad of [{ paymentDays: -1 }, { paymentDays: 400 }, { householdPercent: 20 }, { basePercent: -1 }]) expect(() => setPayTerms(db, bad, NOW)).toThrowError(expect.objectContaining({ status: 400 }));
  });
});

describe("paying by card", () => {
  it("is off without a key, and the customer is told to get in touch instead", () => {
    const db = makeDb();
    const { job } = finished(db);
    expect(cardsConnected({})).toBe(false);
    expect(customerBill(job, [], NOW, {})?.card).toBe(false);
    return expect(startCardPayment(db, job.id, { now: NOW, origin: ORIGIN, env: {}, fetcher: stripe().fetcher })).rejects.toMatchObject({ code: "cards_off" });
  });

  it("sets up a checkout for exactly what is owed, saying nothing about who or where the customer is", async () => {
    const db = makeDb();
    const { job, link } = finished(db);
    const wire = stripe();
    const { url, paymentId } = await start(db, job, wire);
    expect(url).toMatch(/^https:\/\/checkout\.stripe\.com\/c\/pay\/cs_test_/);
    const [made] = wire.made();
    expect(made.headers.authorization).toBe("Bearer rk_test_unit");
    expect(made.headers["idempotency-key"]).toBe(`sleakfix-${paymentId}-k`);
    const sent = Object.fromEntries(made.form);
    expect(sent).toMatchObject({
      mode: "payment",
      "payment_method_types[0]": "card",
      "line_items[0][price_data][currency]": "gbp",
      "line_items[0][price_data][unit_amount]": "13300",
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][product_data][name]": "Sleak Fix job SF-1001",
      "line_items[0][price_data][product_data][description]": "Plumbing, Manchester",
      success_url: `${ORIGIN}/paid/${paymentId}`,
      cancel_url: `${ORIGIN}/paid/${paymentId}?back=1`,
      client_reference_id: paymentId,
    });
    // Nothing that says who they are or where they live, and never the link that opens their job.
    const everything = made.form.toString();
    for (const never of ["Priya", "Shah", "07700", "Demo+Street", "M21", link.token, "Leak"]) expect(everything, never).not.toContain(never);
    expect(getPayment(db, paymentId)).toMatchObject({ method: "card", status: "open", amount_pence: 13_300, job_id: job.id, session_id: "cs_test_00000001" });
    // Still owed until Stripe says otherwise.
    expect(bill(db, job)).toMatchObject({ duePence: 13_300, paidPence: 0 });
  });

  it("offers Klarna to a private customer and never to a business, and falls back to card alone if Stripe refuses it", async () => {
    const db = makeDb();
    const { job } = finished(db);
    const refuses = stripe({ noKlarna: true });
    expect((await start(db, job, refuses)).url).toContain("checkout.stripe.com");
    expect(refuses.made().map((c) => [c.form.get("payment_method_types[0]"), c.form.get("payment_method_types[1]")])).toEqual([["card", "klarna"], ["card", null]]);
    // The two requests aren't the same one tried twice, so they don't share a key.
    expect(new Set(refuses.made().map((c) => c.headers["idempotency-key"])).size).toBe(2);

    const other = makeDb();
    const business = finished(other, { payingAs: "business", ticked: ["options", "terms", "scope", "contract", "pay", "direct"] });
    const wire = stripe();
    await start(other, business.job, wire);
    expect(wire.made()[0].form.get("payment_method_types[1]")).toBeNull();
    expect(bill(other, business.job)).toMatchObject({ card: true, klarna: false });
  });

  it("a checkout finished but not confirmed stays open, so it can't be paid twice and is still noticed", async () => {
    const db = makeDb();
    const { job } = finished(db);
    const wire = stripe();
    const { paymentId } = await start(db, job, wire);
    Object.assign(wire.sessions.get("cs_test_00000001")!, { status: "complete", url: null });
    expect((await syncPayment(db, paymentId, { now: NOW + 60_000, env: ENV, fetcher: wire.fetcher, force: true }))?.status).toBe("open");
    await expect(start(db, job, wire, NOW + 4 * 60 * 60_000)).rejects.toMatchObject({ status: 409 });
    expect(wire.made()).toHaveLength(1);
    wire.pay("cs_test_00000001");
    expect((await syncPayment(db, paymentId, { now: NOW + DAY, env: ENV, fetcher: wire.fetcher, force: true }))?.status).toBe("paid");
  });

  it("shows where to send a transfer only with all four details set, something owed, and a real job", () => {
    const db = makeDb();
    const { job } = finished(db);
    const bank = { PAY_BANK_NAME: "Test LTD", PAY_BANK_ACCOUNT: "12345678", PAY_BANK_SORT_CODE: "00-11-22", PAY_BANK_REFERENCE: "Your Name or Address" };
    const shown = (row: JobRow, env: Record<string, string>) => customerBill(row, paymentsForJob(db, job.id), NOW, env)?.transfer;
    expect(shown(job, bank)).toEqual({ name: "Test LTD", accountNumber: "12345678", sortCode: "00-11-22", reference: "Your Name or Address" });
    expect(shown(job, { ...bank, PAY_BANK_ACCOUNT: "1234" })).toBeNull();
    expect(shown(job, { ...bank, PAY_BANK_NAME: "" })).toBeNull();
    expect(shown({ ...job, is_demo: 1 }, bank)).toBeNull();
    recordPayment(db, job.id, { amountPence: 13_300, paidAt: NOW, ref: "" }, NOW);
    expect(shown(job, bank)).toBeNull();
  });

  it("takes no figure from anybody: it is always what the job owes", async () => {
    const db = makeDb();
    const { job } = finished(db);
    recordPayment(db, job.id, { amountPence: 3_300, paidAt: NOW, ref: "" }, NOW);
    const wire = stripe();
    await start(db, job, wire);
    expect(wire.made()[0].form.get("line_items[0][price_data][unit_amount]")).toBe("10000");
  });

  it("sends somebody who presses twice back to the same checkout, not a second one", async () => {
    const db = makeDb();
    const { job } = finished(db);
    const wire = stripe();
    const first = await start(db, job, wire);
    const second = await start(db, job, wire, NOW + 60_000);
    expect(second).toEqual(first);
    expect(wire.made()).toHaveLength(1);
    expect(paymentsForJob(db, job.id)).toHaveLength(1);
  });

  it("only counts as paid when Stripe says so, and is written down once however many things notice", async () => {
    const db = makeDb();
    const { job } = finished(db);
    const wire = stripe();
    const { paymentId } = await start(db, job, wire);
    const options = { now: NOW + 60_000, env: ENV, fetcher: wire.fetcher, force: true };
    // Asked before they have paid: still open.
    expect((await syncPayment(db, paymentId, options))?.status).toBe("open");
    wire.pay("cs_test_00000001");
    await Promise.all([syncPayment(db, paymentId, options), syncPayment(db, paymentId, options), syncPayment(db, paymentId, options)]);
    expect(getPayment(db, paymentId)).toMatchObject({ status: "paid", amount_pence: 13_300, paid_at: NOW + 60_000, payment_ref: "pi_00000001", session_url: null });
    expect(listEvents(db).filter((e) => e.type === "payment.card").map((e) => e.summary)).toEqual(["The customer paid £133 online for SF-1001"]);
    expect(bill(db, job, NOW + 60_000)).toMatchObject({ duePence: 0, paidPence: 13_300, payments: [{ amountPence: 13_300, method: "card", paidAt: NOW + 60_000 }] });
    // Nothing left to pay, so no second checkout.
    await expect(start(db, job, wire, NOW + 120_000)).rejects.toMatchObject({ code: "nothing_due" });
    // And a card payment can't be undone from here.
    expect(() => undoPayment(db, paymentId, NOW)).toThrowError(expect.objectContaining({ code: "card_payment" }));
  });

  it("notices a payment made a moment ago in another tab before starting another", async () => {
    const db = makeDb();
    const { job } = finished(db);
    const wire = stripe();
    await start(db, job, wire);
    wire.pay("cs_test_00000001");
    await expect(start(db, job, wire, NOW + 5_000)).rejects.toMatchObject({ code: "nothing_due" });
    expect(wire.made()).toHaveLength(1);
    expect(bill(db, job)?.duePence).toBe(0);
  });

  it("closes the old checkout and starts a new one when the amount has changed", async () => {
    const db = makeDb();
    const { job } = finished(db);
    const wire = stripe();
    const first = await start(db, job, wire);
    setLateFee(db, job.id, 87, "late", NOW + 40 * DAY);
    const second = await start(db, job, wire, NOW + 1000);
    expect(second.paymentId).not.toBe(first.paymentId);
    expect(wire.sessions.get("cs_test_00000001")?.status).toBe("expired");
    expect(wire.made()[1].form.get("line_items[0][price_data][unit_amount]")).toBe("13387");
    expect(paymentsForJob(db, job.id).map((p) => p.status)).toEqual(["cancelled", "open"]);
  });

  it("if the old checkout had been paid by then, that is what is recorded, and the rest is asked for", async () => {
    const db = makeDb();
    const { job } = finished(db);
    const wire = stripe();
    await start(db, job, wire);
    setLateFee(db, job.id, 87, "late", NOW + 40 * DAY);
    wire.pay("cs_test_00000001");
    const { url } = await start(db, job, wire, NOW + 1000);
    expect(url).toContain("cs_test_00000002");
    expect(wire.made()[1].form.get("line_items[0][price_data][unit_amount]")).toBe("87");
    expect(paymentsForJob(db, job.id).map((p) => [p.status, p.amount_pence])).toEqual([["paid", 13_300], ["open", 87]]);
  });

  it("a checkout that ran out is marked as run out, and another can be started", async () => {
    const db = makeDb();
    const { job } = finished(db);
    const wire = stripe();
    const { paymentId } = await start(db, job, wire);
    wire.runOut("cs_test_00000001");
    expect((await syncPayment(db, paymentId, { now: NOW + DAY, env: ENV, fetcher: wire.fetcher, force: true }))?.status).toBe("expired");
    expect(bill(db, job, NOW + DAY)).toMatchObject({ duePence: 13_300, paidPence: 0 });
    expect((await start(db, job, wire, NOW + DAY)).url).toContain("cs_test_00000002");
  });

  it("when Stripe is down or refuses, nothing is left hanging and the customer is told plainly", async () => {
    const db = makeDb();
    const { job } = finished(db);
    await expect(start(db, job, stripe({ down: true }))).rejects.toMatchObject({ code: "card_failed", message: expect.not.stringContaining("API Key") });
    expect(paymentsForJob(db, job.id).map((p) => p.status)).toEqual(["cancelled"]);
    // It works the next time.
    expect((await start(db, job, stripe(), NOW + 1000)).url).toContain("checkout.stripe.com");
  });

  it("never sends anybody to a payment page that isn't Stripe's own", async () => {
    const db = makeDb();
    const { job } = finished(db);
    await expect(start(db, job, stripe({ wrongUrl: true }))).rejects.toMatchObject({ code: "card_failed" });
    expect(paymentsForJob(db, job.id).every((p) => p.session_url === null)).toBe(true);
  });

  it("can't be started for a demo job, a job nobody is asked to pay for, or an amount a card can't take", async () => {
    const db = makeDb();
    const { job } = finished(db);
    const wire = stripe();
    db.prepare("UPDATE jobs SET is_demo = 1 WHERE id = ?").run(job.id);
    await expect(start(db, job, wire)).rejects.toMatchObject({ code: "demo_job" });
    expect(bill(db, job)?.card).toBe(false);
    db.prepare("UPDATE jobs SET is_demo = 0 WHERE id = ?").run(job.id);

    stopAsking(db, job.id, NOW);
    await expect(start(db, job, wire)).rejects.toMatchObject({ code: "nothing_due" });
    askForPayment(db, job.id, NOW);
    updateJob(db, job.id, { customerPricePence: 20 }, NOW, SECRET);
    await expect(start(db, job, wire)).rejects.toMatchObject({ code: "card_amount" });
    expect(wire.made()).toHaveLength(0);
  });

  it("two presses at the same instant can't set up two checkouts", async () => {
    const db = makeDb();
    const { job } = finished(db);
    const wire = stripe();
    const settled = await Promise.allSettled([start(db, job, wire), start(db, job, wire)]);
    expect(settled.filter((s) => s.status === "fulfilled")).toHaveLength(1);
    expect(settled.find((s) => s.status === "rejected")).toMatchObject({ reason: { code: "busy" } });
    expect(wire.made()).toHaveLength(1);
    expect(paymentsForJob(db, job.id).filter((p) => p.status === "open")).toHaveLength(1);
  });

  it("one that never reached Stripe is written off after a couple of minutes, so it can't block the next try", async () => {
    const db = makeDb();
    const { job } = finished(db);
    db.prepare("INSERT INTO customer_payments (id, job_id, job_ref, method, status, amount_pence, created_at, updated_at) VALUES ('stuckstuckstuckstuckstuck1234', ?, ?, 'card', 'open', 13300, ?, ?)").run(job.id, job.ref, NOW, NOW);
    const wire = stripe();
    await expect(start(db, job, wire, NOW + 30_000)).rejects.toMatchObject({ code: "busy" });
    expect((await start(db, job, wire, NOW + 3 * 60_000)).url).toContain("checkout.stripe.com");
  });

  it("is closed at Stripe when the admin stops asking, so nobody can finish paying for it", async () => {
    const db = makeDb();
    const { job } = finished(db);
    const wire = stripe();
    await start(db, job, wire);
    stopAsking(db, job.id, NOW);
    await closeOpenCard(db, job.id, { now: NOW, env: ENV, fetcher: wire.fetcher });
    expect(wire.sessions.get("cs_test_00000001")?.status).toBe("expired");
    expect(paymentsForJob(db, job.id).map((p) => p.status)).toEqual(["cancelled"]);
  });

  it("open payments are looked at again in the background, at most once a minute", async () => {
    const db = makeDb();
    const { job } = finished(db);
    const wire = stripe();
    const { paymentId } = await start(db, job, wire);
    wire.pay("cs_test_00000001");
    expect(syncPaymentsNowAndThen(db, NOW + 60_000, ENV, wire.fetcher)).toBe(true);
    expect(syncPaymentsNowAndThen(db, NOW + 70_000, ENV, wire.fetcher)).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(getPayment(db, paymentId)?.status).toBe("paid");
    // With no key there is nothing to ask.
    expect(syncPaymentsNowAndThen(makeDb(), NOW, {}, wire.fetcher)).toBe(false);
  });
});

describe("who is sent the money side", () => {
  async function paidJob(db: Db): Promise<{ job: JobRow; dan: TradesmanRow; payment: CustomerPaymentRow; token: string }> {
    const { job, dan, link } = finished(db);
    const wire = stripe();
    const { paymentId } = await start(db, job, wire);
    wire.pay("cs_test_00000001");
    await syncPayment(db, paymentId, { now: NOW + 1000, env: ENV, fetcher: wire.fetcher, force: true });
    return { job, dan, payment: getPayment(db, paymentId)!, token: link.token };
  }

  it("the tradesman who did the job is sent nothing of it: not the bill, not that it was paid, not a payment's id", async () => {
    const db = makeDb();
    const { dan, payment } = await paidJob(db);
    const sent = JSON.stringify(tradeFeed(db, dan, NOW + 2000));
    for (const never of ["bill", "13300", "duePence", "paidPence", payment.id, "pi_00000001", "cs_test", "lateFee"]) expect(sent, never).not.toContain(never);
  });

  it("the customer is sent what they owe and paid, and never the payment service's ids or the admin's side", async () => {
    const db = makeDb();
    const { payment, token } = await paidJob(db);
    const link = db.prepare("SELECT * FROM customer_links WHERE token = ?").get(token) as Parameters<typeof customerLinkState>[1];
    const sent = JSON.stringify(customerLinkState(db, link, NOW + 2000));
    expect(sent).toContain('"paidPence":13300');
    for (const never of [payment.id, "pi_00000001", "cs_test", "9500", "lateFeeNote", "suggested", "agreements"]) expect(sent, never).not.toContain(never);
  });

  it("the admin gets all of it", async () => {
    const db = makeDb();
    const { job, payment } = await paidJob(db);
    const seen = adminFeed(db, NOW + 2000).jobs.find((j) => j.id === job.id);
    expect(seen?.bill).toMatchObject({ asked: true, pricePence: 13_300, paidPence: 13_300, duePence: 0, payments: [{ id: payment.id, method: "card", status: "paid", amountPence: 13_300, ref: "pi_00000001" }] });
    expect(seen?.payingAs).toBe("household");
  });

  it("a payment outlives its job: deleting the job keeps the record of money received", async () => {
    const db = makeDb();
    const { job, payment } = await paidJob(db);
    setJobStatus(db, job.id, "archived", NOW);
    db.prepare("DELETE FROM jobs WHERE id = ?").run(job.id);
    expect(getPayment(db, payment.id)).toMatchObject({ job_id: null, job_ref: "SF-1001", status: "paid", amount_pence: 13_300 });
  });
});

describe("a payment page left open for something no longer owed", () => {
  it("is closed the next time payments are looked at: the job was cancelled, or deleted", async () => {
    for (const undo of ["cancelled", "deleted"] as const) {
      const db = makeDb();
      const { job } = finished(db);
      const wire = stripe();
      const { paymentId } = await start(db, job, wire);
      if (undo === "cancelled") moveJob(db, job.id, "archived", { now: NOW + 1000 });
      else db.prepare("DELETE FROM jobs WHERE id = ?").run(job.id);
      expect(getPayment(db, paymentId)?.status, undo).toBe("open");
      syncPaymentsNowAndThen(db, NOW + 60_000, ENV, wire.fetcher);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(wire.sessions.get("cs_test_00000001")?.status, undo).toBe("expired");
      expect(getPayment(db, paymentId)?.status, undo).toBe("cancelled");
    }
  });

  it("if it was paid before it could be closed, the money is written down, not lost", async () => {
    const db = makeDb();
    const { job } = finished(db);
    const wire = stripe();
    const { paymentId } = await start(db, job, wire);
    moveJob(db, job.id, "in_progress", { now: NOW + 1000 });
    wire.pay("cs_test_00000001");
    syncPaymentsNowAndThen(db, NOW + 60_000, ENV, wire.fetcher);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(getPayment(db, paymentId)).toMatchObject({ status: "paid", amount_pence: 13_300 });
    // Not being asked for any more, but what came in shows on the job.
    expect(adminFeed(db, NOW + 61_000).jobs[0].bill).toMatchObject({ asked: false, paidPence: 13_300 });
  });
});

describe("asking the payment service", () => {
  it("is quick for a payment just started and slow for one nobody came back to", () => {
    expect(askGapMs(0)).toBe(3_000);
    expect(askGapMs(119_000)).toBe(3_000);
    expect(askGapMs(5 * 60_000)).toBe(30_000);
    expect(askGapMs(60 * 60_000)).toBe(600_000);
  });

  it("a page that keeps asking doesn't keep Stripe being asked: once per gap, however often it refreshes", async () => {
    const db = makeDb();
    const { job } = finished(db);
    const wire = stripe();
    const { paymentId } = await start(db, job, wire);
    const reads = () => wire.calls.filter((c) => c.method === "GET").length;
    const ask = (now: number) => syncPayment(db, paymentId, { now, env: ENV, fetcher: wire.fetcher });
    // Twenty refreshes in the first two seconds: one question.
    for (let i = 0; i < 20; i++) await ask(NOW + i * 100);
    expect(reads()).toBe(1);
    // An hour of refreshing every second on an unpaid checkout: one every ten minutes, not one a second.
    const before = reads();
    for (let second = 31 * 60; second < 91 * 60; second++) await ask(NOW + second * 1000);
    expect(reads() - before).toBeLessThanOrEqual(7);
    // And when it has been paid, the next question that is allowed finds out.
    wire.pay("cs_test_00000001");
    await ask(NOW + 102 * 60_000);
    expect(getPayment(db, paymentId)?.status).toBe("paid");
  });
});

describe("paying early, from acceptance", () => {
  /** A job the customer has accepted themselves, not yet started or finished. */
  function accepted(db: Db) {
    const { link, job } = usedLink(db);
    const dan = addTradesman(db).row;
    const quote = addQuote(db, job, dan);
    acceptWithTerms(db, job.id, quote.id, 13_300, ACCEPTED, SIGNER, NOW);
    return { link, dan, job: requireJob(db, job.id) };
  }

  it("offers the agreed figure with no date and nothing late, and takes a card payment for it", async () => {
    const db = makeDb();
    const { job } = accepted(db);
    expect(canPayEarly(db, job)).toBe(true);
    const early = customerBill(requireJob(db, job.id), paymentsForJob(db, job.id), NOW, ENV, true);
    expect(early).toMatchObject({ early: true, duePence: 13_300, dueOn: null, overdue: false, card: true });
    const wire = stripe();
    const { paymentId } = await start(db, job, wire);
    wire.pay("cs_test_00000001");
    await syncPayment(db, paymentId, { now: NOW + 1000, env: ENV, fetcher: wire.fetcher, force: true });
    expect(getPayment(db, paymentId)?.status).toBe("paid");
    // The admin sees it, and finishing the job later asks for nothing more.
    expect(adminFeed(db, NOW).jobs[0].bill).toMatchObject({ paidPence: 13_300, duePence: 0 });
    moveJob(db, job.id, "completed", { now: NOW + 2000 });
    expect(requireJob(db, job.id).payment_asked_at).toBeNull();
  });

  it("isn't offered on a job the admin accepted for them until they've agreed the terms themselves", () => {
    const db = makeDb();
    const { job } = usedLink(db);
    const dan = addTradesman(db).row;
    const quote = addQuote(db, job, dan);
    awardQuote(db, job.id, quote.id, NOW);
    expect(canPayEarly(db, requireJob(db, job.id))).toBe(false);
  });

  it("gives way to the admin once the job is finished: stopping asking takes the button away", async () => {
    const db = makeDb();
    const { job } = finished(db);
    stopAsking(db, job.id, NOW);
    expect(canPayEarly(db, requireJob(db, job.id))).toBe(false);
    await expect(start(db, job, stripe())).rejects.toMatchObject({ code: "nothing_due" });
  });
});

describe("marking a job paid by hand", () => {
  it("makes what was paid the charge when nothing was being charged, and never changes an agreed one", () => {
    const db = freshDb();
    const job = addJob(db);
    setJobStatus(db, job.id, "completed", NOW);
    recordPayment(db, job.id, { amountPence: 12_000, paidAt: NOW, ref: "Marked as paid" }, NOW);
    expect(requireJob(db, job.id).customer_price_pence).toBe(12_000);
    expect(adminBill(db, requireJob(db, job.id), paymentsForJob(db, job.id), NOW)).toMatchObject({ pricePence: 12_000, paidPence: 12_000, duePence: 0 });
    // A second payment adds to what was paid; the charge stays.
    recordPayment(db, job.id, { amountPence: 500, paidAt: NOW, ref: "" }, NOW);
    expect(requireJob(db, job.id).customer_price_pence).toBe(12_000);
  });
});
