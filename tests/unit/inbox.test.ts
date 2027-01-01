import { vi } from "vitest";
vi.mock("server-only", () => ({}));
import { operate } from "@/server/operations";
import { owner } from "@/lib/operations";
import { operationsView, caseView, conductView } from "@/server/views";
import { resolveAction } from "@/server/resolution";
import { proposeRefund, reviewRefund, outstandingRefund, reconcileRefunds } from "@/server/refunds";
import { checkNewWork } from "@/server/conduct";
import { sendPush, pushAddress, deviceId } from "@/server/push";
import { encryptText } from "@/server/crypto";
import { checkSlot } from "@/server/schedule";
import { SECRET } from "./helpers";
import { it, expect } from "vitest";
import { createCustomerAccount } from "@/server/accounts";
import { acceptWithTerms } from "@/server/agreements";
import { chatAction, type Action } from "@/server/inbox";
import { adminHistory, inboxView, type ChatActor } from "@/server/views";
import { requireJob } from "@/server/jobs";
import { awardQuote } from "@/server/quotes";
import { undoPayment, recordPayment, canPayEarly } from "@/server/payments";
import { confirmJob } from "@/server/pipeline";
import { suggestStart, agreeStart } from "@/server/startdate";
import { addWorkPhoto } from "@/server/workphotos";
import { makeDb, usedLink, NOW, PASSWORD, addTradesman, addQuote, ACCEPTED, SIGNER, BOOKED } from "./helpers";

async function setup() {
  const db = makeDb(),
    { link, job } = usedLink(db);
  const account = await createCustomerAccount(
    db,
    { linkId: link.id, jobId: job.id, isDemo: false, email: "test@example.com", password: PASSWORD, name: "Priya Shah", phone: "07700 900163" },
    NOW,
  );
  const t = addTradesman(db).row,
    q = addQuote(db, job, t);
  const customer: ChatActor = { role: "customer", id: account.id },
    trade: ChatActor = { role: "trade", id: t.id },
    admin: ChatActor = { role: "admin", id: "desk" };
  const send = (who: ChatActor, action: Action["action"], params: Partial<Action> = {}) =>
    chatAction(db, who, { job: job.id, channel: q.id, body: "", action, ...params }, Date.now());
  const accept = () => acceptWithTerms(db, job.id, q.id, 13300, { ...ACCEPTED, ticked: ACCEPTED.ticked.map((t) => (t === "wait" ? "early" : t)) }, SIGNER, NOW);
  return { db, job, t, q, customer, trade, admin, send, accept };
}
it("keeps bidders and other customers out of each other's threads, including direct posts", async () => {
  const { db, job, customer, trade, admin, send, q } = await setup();
  const other = addTradesman(db, "Tim Other", "Tim's Building").row;
  addQuote(db, job, other);
  send(trade, "send", { body: "Access under the sink?" });
  expect(JSON.stringify(inboxView(db, customer))).toContain("Access under");
  for (const viewer of [
    { role: "customer", id: "another" },
    { role: "trade", id: other.id },
    { role: "staff", id: "support" },
  ] as ChatActor[]) {
    expect(JSON.stringify(inboxView(db, viewer))).not.toContain("Access under");
    expect(() => send(viewer, "send", { body: "hello" })).toThrow();
  }
  const room = inboxView(db, customer).find((r) => r.channel === q.id)!;
  expect(room.unread).toBeGreaterThan(0);
  send(customer, "read", { id: room.lines.at(-1)!.id });
  expect(inboxView(db, customer).find((r) => r.channel === q.id)?.unread).toBe(0);
  expect(inboxView(db, admin).find((r) => r.channel === q.id)?.unread).toBeGreaterThan(0);
  expect(JSON.stringify(room)).not.toMatch(/Hartley|@example|Priya|07700|9500/);
});
it("blocks contact, shows only staff with moderation rights, keeps support accessible and restores chat", async () => {
  const { db, send, admin, customer, trade, q } = await setup();
  for (const body of ["Pay me directly", "£300 cash", "07700 900123", "a@b.co.uk", "WhatsApp me"]) expect(send(trade, "send", { body })).toHaveProperty("warning");
  const m = inboxView(db, admin)
    .find((r) => r.channel === q.id)!
    .lines.at(-1)!;
  expect(m.blocked).toBe(true);
  expect(JSON.stringify(inboxView(db, customer))).not.toContain("WhatsApp");
  expect(() => send(customer, "restrict", { id: m.id, body: "decision" })).toThrow();
  send(admin, "restrict", { id: m.id, body: "Reviewed both accounts" });
  expect(() => send(trade, "send", { body: "Hello" })).toThrow();
  send(trade, "send", { channel: "help-" + q.id, body: "Please review" });
  expect(JSON.stringify(inboxView(db, customer))).not.toContain("Please review");
  send(admin, "restore", { id: m.id, body: "Appeal accepted" });
  send(trade, "send", { body: "Hello" });
});
it("keeps extra work optional and private, binds acceptance to a single offer and suspends bills during a case", async () => {
  const { db, job, admin, customer, trade, send, accept } = await setup();
  accept();
  const channel = "desk";
  send(admin, "offer", { channel, amount: 5000, body: "Add isolator" });
  expect(requireJob(db, job.id).customer_price_pence).toBe(13300);
  const id = inboxView(db, customer).find((r) => r.channel === channel)!.extra!.id;
  expect(JSON.stringify(inboxView(db, trade))).not.toContain("isolator");
  expect(() => send(admin, "accept", { channel, id })).toThrow();
  send(customer, "accept", { channel, id });
  expect(() => send(customer, "accept", { channel, id })).toThrow();
  expect(requireJob(db, job.id).customer_price_pence).toBe(18300);
  expect(canPayEarly(db, requireJob(db, job.id))).toBe(true);
  send(customer, "report", { channel, body: "Leak persists" });
  expect(canPayEarly(db, requireJob(db, job.id))).toBe(false);
  send(admin, "resolve", { channel, body: "Repaired" });
  expect(canPayEarly(db, requireJob(db, job.id))).toBe(true);
});
it("puts safe milestones in chat, prevents simultaneous appointments and rejects identical evidence", async () => {
  const { db, job, t, trade, send, accept } = await setup();
  accept();
  const when = { day: "2026-12-03", time: "11:00" };
  for (const j of [job, usedLink(db, "Other customer").job]) {
    if (j !== job) {
      const q = addQuote(db, j, t);
      acceptWithTerms(db, j.id, q.id, 13300, { ...ACCEPTED, ticked: ACCEPTED.ticked.map((s) => (s === "wait" ? "early" : s)) }, SIGNER, NOW);
    }
    confirmJob(db, requireJob(db, j.id), t, "tradesman", NOW, BOOKED);
    suggestStart(db, j.id, "customer", when, NOW);
    if (j === job) agreeStart(db, j.id, "tradesman", when, NOW);
    else expect(() => agreeStart(db, j.id, "tradesman", when, NOW)).toThrow(/already has a visit/);
  }
  send(trade, "travel", { body: "On my way" });
  const text = JSON.stringify(inboxView(db, trade));
  expect(text).toContain("Visit agreed");
  expect(text).toContain("Customer agreed");
  expect(text).toContain("On my way");
  expect(text).not.toContain("£133");
  const photo = { mime: "image/jpeg", fileKey: "test.jpg", bytes: 40, digest: "equal" };
  addWorkPhoto(db, requireJob(db, job.id), t, { ...photo, phase: "before" }, "tradesman", NOW);
  expect(() => addWorkPhoto(db, requireJob(db, job.id), t, { ...photo, phase: "after" }, "tradesman", NOW)).toThrow(/different file/);
});
it("reserves survey discussions for their participants and lets each reach support privately", async () => {
  const { db, trade, customer, admin, send } = await setup();
  const other = addTradesman(db, "Survey Trade", "Survey Limited").row;
  const bidder: ChatActor = { role: "trade", id: other.id };
  send(bidder, "survey");
  const survey = inboxView(db, bidder).find((r) => r.label.startsWith("Survey"))!;
  expect(survey).toBeDefined();
  expect(inboxView(db, customer).some((r) => r.channel === survey.channel)).toBe(true);
  expect(inboxView(db, trade).some((r) => r.channel === survey.channel)).toBe(false);
  expect(send(bidder, "send", { channel: survey.channel, body: "I'm Survey Trade" })).toHaveProperty("warning");
  send(bidder, "send", { channel: "help-" + survey.channel, body: "Please schedule privately" });
  expect(JSON.stringify(inboxView(db, admin))).toContain("schedule privately");
  expect(JSON.stringify(inboxView(db, customer))).not.toContain("schedule privately");
});
it("records a refund once and keeps costs, references and follow-up notes private", async () => {
  const { db, job, admin, customer, trade, send, accept } = await setup();
  accept();
  const channel = "desk";
  send(admin, "followup", { channel, followup: { source: "SEO", owner: "Sam", due: "2027-01-04", lost: "", action: "Private desk task" } });
  send(admin, "costs", { channel, costs: [800, 900, 125] });
  const receipt = recordPayment(db, job.id, { amountPence: 13300, ref: "receipt", paidAt: NOW }, NOW);
  const refund = { channel, amount: 2400, body: "ref-private" };
  send(admin, "refund", refund);
  expect(() => undoPayment(db, receipt.id, NOW)).toThrow(/refund/);
  expect(() => send(admin, "refund", refund)).toThrow();
  expect(() => send(admin, "refund", { ...refund, amount: 12000, body: "another" })).toThrow();
  expect(inboxView(db, admin).find((r) => r.channel === channel)?.costs).toEqual([800, 900, 125]);
  for (const a of [customer, trade, { role: "staff" as const, id: "assistant" }]) expect(JSON.stringify(inboxView(db, a))).not.toMatch(/Private desk task|ref-private|800,900/);
  expect(JSON.stringify(inboxView(db, customer))).toContain("£24.00");
  expect(JSON.stringify(inboxView(db, trade))).not.toContain("£24.00");
});
it("requires a fresh offer after expiry, and handover never creates a payment", async () => {
  const { db, job, t, customer, admin, send } = await setup();
  const q = addQuote(db, job, t, { validUntil: "2026-11-28" });
  expect(() => awardQuote(db, job.id, q.id, NOW + 3 * 86400000)).toThrow(/expired/);
  const channel = "desk";
  expect(() => send(customer, "handover", { channel })).toThrow();
  db.prepare("UPDATE jobs SET status='completed' WHERE id=?").run(job.id);
  expect(() => send(admin, "handover", { channel })).toThrow();
  send(customer, "handover", { channel });
  expect(() => send(customer, "handover", { channel })).toThrow();
  expect(db.prepare("SELECT * FROM customer_payments WHERE job_id=?").all(job.id)).toHaveLength(0);
});

it("lets a recipient report missed conduct in private for review without an automatic penalty", async () => {
  const { db, customer, trade, admin, q, send } = await setup();
  send(trade, "send", { body: "Could you meet us at the gate?" });
  const id = inboxView(db, customer)
    .find((r) => r.channel === q.id)!
    .lines.at(-1)!.id;
  const claim = { id, body: "They asked for direct payment at the gate" };
  expect(() => send(trade, "flag", claim)).toThrow();
  send(customer, "flag", claim);
  expect(JSON.stringify(inboxView(db, trade))).not.toContain(claim.body);
  expect(
    inboxView(db, admin)
      .find((r) => r.channel === q.id)
      ?.lines.at(-1)?.report,
  ).toBe(claim.body);
  send(trade, "send", { body: "Can we come tomorrow?" });
  send(admin, "restrict", { id, body: "Both parties contacted" });
  expect(() => send(trade, "send", { body: "More" })).toThrow();
  expect(JSON.stringify(inboxView(db, trade))).toContain("appeal");
  send(admin, "restore", { id, body: "After review" });
  expect(JSON.stringify(inboxView(db, trade))).toContain("restored");
});

it("retains direct history for the admin across withdrawn bids, account changes and archiving", async () => {
  const { job, db, send, trade, customer, q } = await setup();
  send(customer, "send", { body: "Original conversation" });
  send(trade, "send", { channel: "help-" + q.id, body: "Support only" });
  send(customer, "send", { channel: "desk", body: "Private case" });
  for (let i = 0; i < 51; i++) send(trade, "send", { body: "Work update " + i });
  db.prepare("UPDATE jobs SET customer_account_id=NULL WHERE id=?").run(job.id);
  expect(JSON.stringify(inboxView(db, trade))).not.toContain("Original conversation");
  db.prepare("UPDATE quotes SET status='withdrawn' WHERE id=?").run(q.id);
  db.prepare("UPDATE jobs SET status='archived' WHERE id=?").run(job.id);
  const page = adminHistory(db, job.id);
  expect(page.entries).toHaveLength(50);
  const older = adminHistory(db, job.id, page.before!);
  expect(older.entries.some((m) => m.previousCustomer && m.body === "Original conversation")).toBe(true);
  expect(JSON.stringify([page, older])).not.toMatch(/Support only|Private case/);
  expect(older.before).toBeNull();
});
const finance = { ...owner, id: "f", role: "finance" as const },
  dispatch = { ...owner, id: "d", role: "dispatch" as const };
it("restricts the planner, audit, profit and award to their allowed roles and district", async () => {
  const { db, job, t, q } = await setup();
  const region = { ...dispatch, role: "regional" as const, region: "ZZ1" };
  expect(operationsView(db, region, NOW).calendar?.slots).toEqual([]);
  expect(operationsView(db, dispatch, NOW).money).toBeUndefined();
  expect(operationsView(db, finance, NOW).calendar).toBeUndefined();
  expect(operationsView(db, finance, NOW).audit).toBeUndefined();
  const assign = { action: "assign", job: job.id, quote: q.id };
  for (const op of [region, finance, { ...dispatch, role: "verification" as const }]) await expect(operate(db, op, assign, NOW)).rejects.toThrow();
  await operate(db, dispatch, assign, NOW);
  expect(operationsView(db, owner, NOW).audit?.length).toBeGreaterThan(0);
  expect(operationsView(db, dispatch, NOW).calendar?.slots[0].trade).toBe(t.id);
});
it("reserves travel before a visit, lets separate crews work and blocks holidays", async () => {
  const { db, job, t, accept } = await setup();
  accept();
  const other = usedLink(db, "Other customer").job;
  awardQuote(db, other.id, addQuote(db, other, t).id, NOW);
  const day = "2026-12-03";
  confirmJob(db, requireJob(db, job.id), t, "tradesman", NOW, BOOKED);
  suggestStart(db, job.id, "customer", { day, time: "11:00" }, NOW);
  agreeStart(db, job.id, "tradesman", { day, time: "11:00" }, NOW);
  for (const name of ["Alex", "James"]) await operate(db, dispatch, { action: "crew", trade: t.id, name, van: name }, NOW);
  const crews = operationsView(db, dispatch, NOW).calendar!.crews;
  for (const [i, j] of [job, other].entries()) db.prepare("INSERT INTO slots VALUES(?,?,?,?,?)").run(j.id, requireJob(db, j.id).awarded_quote_id, crews[0].id, 60, i * 30);
  expect(() => checkSlot(db, other.id, day, "12:20")).toThrow(/travel/);
  checkSlot(db, other.id, day, "12:30");
  db.prepare("UPDATE slots SET crew=? WHERE job=?").run(crews[1].id, other.id);
  checkSlot(db, other.id, day, "11:00");
  await operate(db, dispatch, { action: "holiday", trade: t.id, crew: crews[1].id, first: day, last: day }, NOW);
  expect(() => checkSlot(db, other.id, day, "11:00")).toThrow(/unavailable/);
});
it("keeps each side's evidence private, with financial outcomes hidden from trades", async () => {
  const { db, admin, trade, customer, accept, send } = await setup();
  accept();
  send(customer, "report", { channel: "desk", body: "Leaking" });
  const id = caseView(db, admin)[0].id;
  for (const a of [trade, customer]) resolveAction(db, a, { id, action: "note", body: a.role + " evidence" }, NOW);
  expect(caseView(db, admin)[0].notes.map((n) => n.body)).toEqual(expect.arrayContaining(["Leaking", "customer evidence", "trade evidence"]));
  expect(JSON.stringify(caseView(db, trade))).not.toContain("customer evidence");
  expect(caseView(db, { ...trade, id: "other" })).toEqual([]);
  const support = { role: "staff" as const, id: "worker" };
  expect(caseView(db, admin)[0].agreements?.length).toBeGreaterThan(0);
  expect(caseView(db, customer)[0].agreements).toBeUndefined();
  expect(caseView(db, support)[0].notes).toEqual([]);
  resolveAction(db, support, { id, action: "assign", due: "2027-02-03", body: "Manager" }, NOW);
  expect(caseView(db, admin)[0].owner).toBe("Manager");
  expect(() => resolveAction(db, support, { id, action: "resolve", body: "Closed", outcome: "Dismissed" }, NOW)).toThrow();
  resolveAction(db, admin, { id, action: "resolve", body: "Credit £20", outcome: "Partial refund" }, NOW);
  expect(JSON.stringify(caseView(db, trade))).not.toMatch(/refund|Credit/);
  expect(caseView(db, customer)[0].decision).toBe("Credit £20");
  expect(() => resolveAction(db, admin, { id, action: "note", body: "late" }, NOW)).toThrow();
});
it("keeps a suspension private, permits an appeal and restores access", async () => {
  const { db, trade, admin, customer, send, q } = await setup();
  send(trade, "send", { body: "WhatsApp me" });
  const message = inboxView(db, admin)
    .find((r) => r.channel === q.id)!
    .lines.at(-1)!;
  send(admin, "week", { id: message.id, body: "Reviewed reports" });
  const id = String(conductView(db, trade)[0].id);
  expect(conductView(db, customer)).toEqual([]);
  expect(() => checkNewWork(db, "trade:" + trade.id, Date.now())).toThrow();
  resolveAction(db, trade, { id, action: "appeal", body: "Please check" }, NOW);
  expect(() => resolveAction(db, customer, { id, action: "lift", body: "No" }, NOW)).toThrow();
  resolveAction(db, admin, { id, action: "lift", body: "Corrected" }, NOW);
  checkNewWork(db, "trade:" + trade.id, Date.now());
});
it("reconciles a lost Stripe reply by lookup only and limits the next refund to the balance", async () => {
  const { db, job, accept } = await setup();
  accept();
  const p = recordPayment(db, job.id, { amountPence: 13300, ref: "receipt", paidAt: NOW }, NOW);
  db.prepare("UPDATE customer_payments SET method='card',payment_ref='pi_test' WHERE id=?").run(p.id);
  const request = (amount: number) => proposeRefund(db, finance, job.id, p.id, amount, "Adjustment", NOW);
  const id = request(3000),
    env = { STRIPE_SECRET_KEY: "test" };
  expect(() => request(100)).toThrow();
  const lost = vi.fn(async () => {
    throw Error("lost");
  });
  await expect(reviewRefund(db, finance, id, "approve", NOW, env, lost)).rejects.toThrow();
  expect(lost).not.toHaveBeenCalled();
  await expect(reviewRefund(db, owner, id, "approve", NOW, env, lost)).rejects.toThrow();
  await expect(reviewRefund(db, owner, id, "approve", NOW, env, lost)).rejects.toThrow();
  expect(lost).toHaveBeenCalledTimes(1);
  expect(outstandingRefund(db, job.id)).toBe(true);
  const result = { amount: 3000, id: "re_test", payment_intent: "pi_test", currency: "gbp", metadata: { request: id }, status: "succeeded" };
  await reviewRefund(db, finance, id, "sync", NOW, env, async (_, init) => {
    expect(init?.method).toBe("GET");
    return Response.json({ data: [result] });
  });
  expect(outstandingRefund(db, job.id)).toBe(false);
  expect(operationsView(db, finance, NOW).money?.[0].refunded).toBe(3000);
  expect(() => request(10301)).toThrow();
  const rest = request(10300);
  await reviewRefund(db, owner, rest, "approve", NOW, env, async () => Response.json({ ...result, id: "re_rest", amount: 10300, metadata: { request: rest } }));
  expect(() => request(1)).toThrow();
  expect(operationsView(db, finance, NOW).money?.[0].refunded).toBe(13300);
});
it("sends one generic device alert for an unread message and respects preferences", async () => {
  const { db, trade, customer, send } = await setup();
  const endpoint = "https://fcm.googleapis.com/fcm/send/example";
  expect(pushAddress(endpoint)).toBe(true);
  expect(pushAddress("https://unrelated.invalid/")).toBe(false);
  db.prepare("INSERT INTO push_clients VALUES(?,?,?,?,?,?)").run(
    deviceId(endpoint),
    "customer:" + customer.id,
    encryptText(JSON.stringify({ endpoint }), SECRET, "subscription"),
    '{"messages":true}',
    0,
    NOW,
  );
  const deliver = vi.fn(async () => ({ statusCode: 201, body: "", headers: {} }));
  send(trade, "send", { body: "Does Monday work?" });
  const flush = () => sendPush(db, SECRET, "https://app.test", deliver);
  await flush();
  await flush();
  expect(deliver).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(deliver.mock.calls[0].slice(0, 2))).not.toContain("Monday");
  db.prepare("UPDATE push_clients SET prefs='{}'").run();
  send(trade, "send", { body: "How about Tuesday?" });
  await flush();
  expect(deliver).toHaveBeenCalledTimes(1);
});
it("records qualification decisions privately and recognises expiry", async () => {
  const { db, t, customer } = await setup();
  const op = { ...dispatch, role: "verification" as const };
  const action = { action: "qualification", trade: t.id, name: "Example certificate", reference: "Check-123", expiry: "2025-01-01", passed: true };
  await expect(operate(db, finance, action, NOW)).rejects.toThrow();
  await operate(db, op, action, NOW);
  expect(operationsView(db, op, NOW).qualifications?.[0].expired).toBe(true);
  expect(operationsView(db, dispatch, NOW).qualifications).toBeUndefined();
  expect(JSON.stringify(inboxView(db, customer))).not.toContain(action.reference);
});
it("automatically checks pending refunds without issuing another payment", async () => {
  const { db, job, accept } = await setup();
  accept();
  const p = recordPayment(db, job.id, { amountPence: 13300, ref: "example", paidAt: NOW }, NOW);
  db.prepare("UPDATE customer_payments SET method='card',payment_ref='pi_pending' WHERE id=?").run(p.id);
  const id = proposeRefund(db, finance, job.id, p.id, 4500, "Example", NOW);
  const result = { id: "re_pending", amount: 4500, payment_intent: "pi_pending", metadata: { request: id }, currency: "gbp" };
  const env = { STRIPE_SECRET_KEY: "test" };
  const methods: string[] = [];
  const provider = async (_url: string, init?: RequestInit) => {
    methods.push(init?.method ?? "");
    return Response.json({ ...result, status: init?.method === "POST" ? "pending" : "succeeded" });
  };
  await reviewRefund(db, owner, id, "approve", NOW, env, provider);
  expect(operationsView(db, finance, NOW).money?.[0].refunded).toBe(0);
  for (const delay of [100, 300001, 700000]) await reconcileRefunds(db, NOW + delay, env, provider);
  expect(methods).toEqual(["POST", "GET"]);
  expect(operationsView(db, finance, NOW).money?.[0].refunded).toBe(4500);
});
it("reports conversion, spend and cash in the correct period, without counting the demo jobs", async () => {
  const { db, job, accept, admin, send } = await setup();
  accept();
  send(admin, "followup", { channel: "desk", followup: { source: "SEO", owner: "Sam", due: "2027-01-04", lost: "", action: "Call" } });
  recordPayment(db, job.id, { amountPence: 13300, ref: "example", paidAt: NOW }, NOW);
  for (const cost of [200, 900]) await operate(db, finance, { action: "spend", source: "SEO", day: "2026-12-01", cost }, NOW);
  const stats = operationsView(db, finance, NOW).stats!;
  expect(stats.groups.Source.SEO).toMatchObject({ converted: 1, acquired: 1, spend: 900, quoted: 1 });
  expect(stats.today).toBe(13300);
  expect(operationsView(db, finance, NOW + 86400000).stats!.today).toBe(0);
});
