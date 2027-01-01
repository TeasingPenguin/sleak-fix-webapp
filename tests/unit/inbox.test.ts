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
