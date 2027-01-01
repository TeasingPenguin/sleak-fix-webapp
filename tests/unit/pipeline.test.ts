import { describe, expect, it } from "vitest";
import { invoiceTotals, marginPence } from "@/lib/money";
import { BOARD_STAGE_IDS, checkMove, restoredStatus, stageOf, STAGE_IDS, STAGES, type Movable } from "@/lib/stages";
import type { Db, JobRow } from "@/server/db";
import { listEvents } from "@/server/events";
import { deleteInvoice, ensureInvoice, invoiceDTO, invoiceForJob, invoicesForTradesman, invoiceSums, listInvoices, payInvoice, unpayInvoice, updateInvoice } from "@/server/invoices";
import { requireJob, setJobStatus } from "@/server/jobs";
import { assignWinner, confirmJob, finishJob, handBackJob, moveJob, stageOfJob, toPayment } from "@/server/pipeline";
import { awardQuote, deleteQuote, getQuote } from "@/server/quotes";
import { addJob, addQuote, addTradesman, awardedJob, BOOKED, DAY, HOUR, makeDb, NOW, QUOTE } from "./helpers";

// These are about how a payment is recorded, so each says "pay anyway". Whether one is allowed without photos is tested on its own.
const PAYMENT = { paidAt: NOW + 2 * DAY, ref: "SLEAK SF-1001", withoutPhotos: true };
const stage = (db: Db, job: JobRow) => stageOfJob(db, requireJob(db, job.id));

describe("stages", () => {
  it("are a job's status, plus Paid for a finished job whose tradesman has been paid", () => {
    expect(stageOf({ status: "open" })).toBe("open");
    expect(stageOf({ status: "completed", invoice: null })).toBe("completed");
    expect(stageOf({ status: "completed", invoice: { status: "due" } })).toBe("completed");
    expect(stageOf({ status: "completed", invoice: { status: "paid" } })).toBe("paid");
    // A paid invoice left on a job that has since been reopened doesn't make the job paid.
    expect(stageOf({ status: "open", invoice: { status: "paid" } })).toBe("open");
    expect(stageOf({ status: "archived", invoice: { status: "paid" } })).toBe("archived");
  });

  it("every stage has a label, and the board shows all but the archive, in order", () => {
    for (const id of STAGE_IDS) expect(STAGES[id].label.length).toBeGreaterThan(0);
    expect([...BOARD_STAGE_IDS]).toEqual(["paused", "open", "awarded", "in_progress", "completed", "paid", "internal"]);
  });
});

describe("where a job may be dropped", () => {
  const base: Movable = { status: "open", invoice: null, hasWinner: false, livePrices: 0 };

  it("nothing happens when it's dropped where it already is", () => {
    expect(checkMove(base, "open")).toEqual({ kind: "same" });
    expect(checkMove({ ...base, status: "completed", invoice: { status: "paid" } }, "paid")).toEqual({ kind: "same" });
  });

  it("pausing, reopening, completing and archiving need nothing", () => {
    expect(checkMove(base, "paused")).toEqual({ kind: "ok" });
    expect(checkMove(base, "completed")).toEqual({ kind: "ok" });
    expect(checkMove(base, "archived")).toEqual({ kind: "ok" });
    expect(checkMove({ ...base, status: "awarded", hasWinner: true }, "open")).toEqual({ kind: "ok" });
  });

  it("Awarded and In progress need somebody to have been chosen", () => {
    expect(checkMove({ ...base, livePrices: 2 }, "awarded")).toEqual({ kind: "needs_winner" });
    expect(checkMove({ ...base, livePrices: 1 }, "in_progress")).toEqual({ kind: "needs_winner" });
    expect(checkMove(base, "awarded").kind).toBe("blocked");
    expect(checkMove({ ...base, status: "awarded", hasWinner: true }, "in_progress")).toEqual({ kind: "ok" });
    expect(checkMove({ ...base, status: "completed", hasWinner: true, invoice: { status: "due" } }, "awarded")).toEqual({ kind: "ok" });
  });

  it("Paid needs somebody to pay, and asks for the payment details", () => {
    expect(checkMove(base, "paid").kind).toBe("blocked");
    expect(checkMove({ ...base, status: "completed" }, "paid").kind).toBe("blocked");
    expect(checkMove({ ...base, status: "in_progress", hasWinner: true }, "paid")).toEqual({ kind: "needs_payment" });
    expect(checkMove({ ...base, status: "completed", hasWinner: true, invoice: { status: "due" } }, "paid")).toEqual({ kind: "needs_payment" });
  });

  it("a paid job can only go back to Completed, or into the archive", () => {
    const paid: Movable = { status: "completed", invoice: { status: "paid" }, hasWinner: true, livePrices: 0 };
    expect(checkMove(paid, "completed")).toEqual({ kind: "ok" });
    expect(checkMove(paid, "archived")).toEqual({ kind: "ok" });
    for (const to of ["paused", "open", "awarded", "in_progress"] as const) expect(checkMove(paid, to).kind).toBe("blocked");
  });

  it("an archived job goes back where it was first, then on from there", () => {
    expect(restoredStatus({ hasWinner: false, archivedFrom: "open" })).toBe("open");
    expect(restoredStatus({ hasWinner: false, archivedFrom: "paused" })).toBe("paused");
    expect(restoredStatus({ hasWinner: true, archivedFrom: "in_progress" })).toBe("in_progress");
    expect(restoredStatus({ hasWinner: true, archivedFrom: "completed" })).toBe("completed");
    // The winner has gone since: awarded no longer makes sense.
    expect(restoredStatus({ hasWinner: false, archivedFrom: "awarded" })).toBe("open");
    expect(restoredStatus({ hasWinner: true, archivedFrom: null })).toBe("awarded");

    const archived: Movable = { status: "archived", archivedFrom: "open", invoice: null, hasWinner: false, livePrices: 1 };
    expect(checkMove(archived, "open")).toEqual({ kind: "ok" });
    expect(checkMove(archived, "archived")).toEqual({ kind: "same" });
    expect(checkMove(archived, "awarded")).toEqual({ kind: "needs_winner" });
    expect(checkMove({ ...archived, archivedFrom: "completed", hasWinner: true, invoice: { status: "paid" } }, "paid")).toEqual({ kind: "ok" });
  });
});

describe("invoice sums", () => {
  it("leave a price with no VAT alone", () => {
    expect(invoiceTotals(9500, "none")).toEqual({ netPence: 9500, vatPence: 0, totalPence: 9500 });
  });

  it("add 20% on top of a price given plus VAT", () => {
    expect(invoiceTotals(52000, "plus")).toEqual({ netPence: 52000, vatPence: 10400, totalPence: 62400 });
  });

  it("find the VAT inside a price that already includes it", () => {
    expect(invoiceTotals(58000, "inc")).toEqual({ netPence: 48333, vatPence: 9667, totalPence: 58000 });
    expect(invoiceTotals(12000, "inc")).toEqual({ netPence: 10000, vatPence: 2000, totalPence: 12000 });
  });

  it("always add up, whatever the amount", () => {
    for (const amount of [1, 99, 100, 101, 3333, 18550, 24_999_999]) {
      for (const mode of ["none", "inc", "plus"] as const) {
        const t = invoiceTotals(amount, mode);
        expect(t.netPence + t.vatPence, `${amount} ${mode}`).toBe(t.totalPence);
        expect(Number.isInteger(t.vatPence)).toBe(true);
      }
    }
  });

  it("margin is only worked out once both figures are known", () => {
    expect(marginPence(15000, 9500)).toBe(5500);
    expect(marginPence(9000, 9500)).toBe(-500);
    expect(marginPence(null, 9500)).toBeNull();
    expect(marginPence(15000, null)).toBeNull();
  });
});

describe("moving a job along the board", () => {
  it("dropping an open job on Awarded needs to be told whose price to accept", () => {
    const db = makeDb();
    const job = addJob(db);
    const dan = addTradesman(db).row;
    const aisha = addTradesman(db, "Aisha Rahman", "Rahman Electrical").row;
    const cheap = addQuote(db, job, dan, { amountPence: 9500 });
    const dear = addQuote(db, job, aisha, { amountPence: 12000 });

    expect(() => moveJob(db, job.id, "awarded", { now: NOW })).toThrowError(expect.objectContaining({ code: "needs_winner" }));
    expect(requireJob(db, job.id).status).toBe("open");

    const awarded = moveJob(db, job.id, "awarded", { now: NOW, quoteId: dear.id });
    expect(awarded).toMatchObject({ status: "awarded", awarded_quote_id: dear.id });
    expect(getQuote(db, dear.id)?.status).toBe("accepted");
    expect(getQuote(db, cheap.id)?.status).toBe("declined");
  });

  it("can award and move straight on to In progress in one go", () => {
    const db = makeDb();
    const job = addJob(db);
    const quote = addQuote(db, job, addTradesman(db).row);
    expect(moveJob(db, job.id, "in_progress", { now: NOW, quoteId: quote.id })).toMatchObject({ status: "in_progress", awarded_quote_id: quote.id });
  });

  it("won't award a job nobody has priced", () => {
    const db = makeDb();
    const job = addJob(db);
    expect(() => moveJob(db, job.id, "awarded", { now: NOW })).toThrowError(expect.objectContaining({ code: "move_blocked" }));
    expect(() => moveJob(db, job.id, "paid", { now: NOW, payment: PAYMENT })).toThrowError(expect.objectContaining({ code: "move_blocked" }));
  });

  it("completing an awarded job raises the tradesman's invoice for the agreed price", () => {
    const db = makeDb();
    const { job, tradesman } = awardedJob(db, { amountPence: 52000, vatMode: "plus" });
    expect(invoiceForJob(db, job.id)).toBeUndefined();

    moveJob(db, job.id, "completed", { now: NOW + HOUR });
    const invoice = invoiceForJob(db, job.id);
    expect(invoice).toMatchObject({ number: "INV-1001", status: "due", tradesman_id: tradesman.id, amount_pence: 52000, vat_mode: "plus", job_ref: job.ref, job_title: job.title });
    expect(invoiceDTO(invoice!)).toMatchObject({ netPence: 52000, vatPence: 10400, totalPence: 62400 });
    expect(stage(db, job)).toBe("completed");
    // Completing it again, or looking again, never raises a second one.
    ensureInvoice(db, requireJob(db, job.id), NOW);
    expect(invoicesForTradesman(db, tradesman.id)).toHaveLength(1);
  });

  it("a job finished with nobody on it has nobody to pay, so it gets no invoice", () => {
    const db = makeDb();
    const job = addJob(db);
    moveJob(db, job.id, "completed", { now: NOW });
    expect(requireJob(db, job.id).status).toBe("completed");
    expect(invoiceForJob(db, job.id)).toBeUndefined();
  });

  it("dropping a finished job on Paid records the payment; it needs the details", () => {
    const db = makeDb();
    const { job } = awardedJob(db);
    moveJob(db, job.id, "completed", { now: NOW });

    expect(() => moveJob(db, job.id, "paid", { now: NOW })).toThrowError(expect.objectContaining({ code: "needs_payment" }));
    expect(stage(db, job)).toBe("completed");

    moveJob(db, job.id, "paid", { now: NOW + DAY, payment: PAYMENT });
    expect(invoiceForJob(db, job.id)).toMatchObject({ status: "paid", paid_at: PAYMENT.paidAt, paid_ref: "SLEAK SF-1001" });
    expect(stage(db, job)).toBe("paid");
    expect(requireJob(db, job.id).status).toBe("completed");
  });

  it("a job still under way can be dropped straight on Paid: it is finished and paid together", () => {
    const db = makeDb();
    const { job } = awardedJob(db);
    moveJob(db, job.id, "paid", { now: NOW, payment: PAYMENT });
    expect(requireJob(db, job.id).status).toBe("completed");
    expect(invoiceForJob(db, job.id)?.status).toBe("paid");
  });

  it("dragging back from Paid undoes the payment and nothing else", () => {
    const db = makeDb();
    const { job } = awardedJob(db);
    moveJob(db, job.id, "paid", { now: NOW, payment: PAYMENT });

    moveJob(db, job.id, "completed", { now: NOW + DAY });
    expect(invoiceForJob(db, job.id)).toMatchObject({ status: "due", paid_at: null, paid_ref: "" });
    expect(requireJob(db, job.id)).toMatchObject({ status: "completed", awarded_quote_id: job.awarded_quote_id });
  });

  it("a paid job can't be reopened or un-awarded until the payment is undone", () => {
    const db = makeDb();
    const { job } = awardedJob(db);
    moveJob(db, job.id, "paid", { now: NOW, payment: PAYMENT });
    for (const to of ["open", "paused", "awarded", "in_progress"] as const) {
      expect(() => moveJob(db, job.id, to, { now: NOW }), to).toThrowError(expect.objectContaining({ code: "move_blocked" }));
    }
    expect(stage(db, job)).toBe("paid");
  });

  it("moving a finished job back takes the unpaid invoice away again", () => {
    const db = makeDb();
    const { job, tradesman } = awardedJob(db);
    moveJob(db, job.id, "completed", { now: NOW });
    expect(invoicesForTradesman(db, tradesman.id)).toHaveLength(1);

    moveJob(db, job.id, "in_progress", { now: NOW + HOUR });
    expect(invoicesForTradesman(db, tradesman.id)).toHaveLength(0);
    expect(requireJob(db, job.id)).toMatchObject({ status: "in_progress", awarded_quote_id: job.awarded_quote_id });

    // Finishing it again raises a fresh one, with the next number.
    moveJob(db, job.id, "completed", { now: NOW + 2 * HOUR });
    expect(invoiceForJob(db, job.id)?.number).toBe("INV-1002");
  });

  it("reopening hands every price back as live and forgets the winner", () => {
    const db = makeDb();
    const job = addJob(db);
    const dan = addTradesman(db).row;
    const aisha = addTradesman(db, "Aisha Rahman", "Rahman Electrical").row;
    const a = addQuote(db, job, dan);
    const b = addQuote(db, job, aisha, { amountPence: 12000 });
    moveJob(db, job.id, "awarded", { now: NOW, quoteId: a.id });
    moveJob(db, job.id, "completed", { now: NOW });
    expect(requireJob(db, job.id)).toMatchObject({ status: "completed", awarded_quote_id: a.id });
    expect(getQuote(db, b.id)?.status).toBe("declined");

    moveJob(db, job.id, "open", { now: NOW + HOUR });
    expect(requireJob(db, job.id)).toMatchObject({ status: "open", awarded_quote_id: null });
    expect(getQuote(db, a.id)?.status).toBe("submitted");
    expect(getQuote(db, b.id)?.status).toBe("submitted");
    expect(invoiceForJob(db, job.id)).toBeUndefined();
  });

  it("archiving remembers where a job was, and restoring puts it back there", () => {
    const db = makeDb();
    const { job } = awardedJob(db);
    moveJob(db, job.id, "in_progress", { now: NOW });
    moveJob(db, job.id, "archived", { now: NOW + HOUR });
    expect(requireJob(db, job.id)).toMatchObject({ status: "archived", archived_from: "in_progress" });

    moveJob(db, job.id, "in_progress", { now: NOW + 2 * HOUR });
    expect(requireJob(db, job.id)).toMatchObject({ status: "in_progress", archived_from: null, awarded_quote_id: job.awarded_quote_id });
  });

  it("a paid job that was archived comes back as paid", () => {
    const db = makeDb();
    const { job, tradesman } = awardedJob(db);
    moveJob(db, job.id, "paid", { now: NOW, payment: PAYMENT });
    moveJob(db, job.id, "archived", { now: NOW + HOUR });
    expect(stage(db, job)).toBe("archived");

    moveJob(db, job.id, "paid", { now: NOW + 2 * HOUR });
    expect(stage(db, job)).toBe("paid");
    // Still the one invoice: coming back out of the archive doesn't raise another.
    expect(invoicesForTradesman(db, tradesman.id)).toHaveLength(1);
  });

  it("records when the job last changed stage", () => {
    const db = makeDb();
    const { job } = awardedJob(db);
    expect(job.status_changed_at).toBe(NOW);
    moveJob(db, job.id, "in_progress", { now: NOW + 3 * HOUR });
    expect(requireJob(db, job.id).status_changed_at).toBe(NOW + 3 * HOUR);
  });

  it("removing the accepted price from a finished job reopens it and drops the unpaid invoice", () => {
    const db = makeDb();
    const { job, quote } = awardedJob(db);
    moveJob(db, job.id, "completed", { now: NOW });
    deleteQuote(db, quote.id, NOW + HOUR);
    expect(requireJob(db, job.id)).toMatchObject({ status: "open", awarded_quote_id: null });
    expect(invoiceForJob(db, job.id)).toBeUndefined();
  });

  it("the old status rules still hold: awarded and in progress need a winner", () => {
    const db = makeDb();
    const job = addJob(db);
    expect(() => setJobStatus(db, job.id, "awarded", NOW)).toThrowError(/Accept a price/);
    expect(() => setJobStatus(db, job.id, "in_progress", NOW)).toThrowError(/Accept a price/);
  });
});

describe("paying", () => {
  function finished() {
    const db = makeDb();
    const { job, tradesman } = awardedJob(db);
    moveJob(db, job.id, "completed", { now: NOW });
    return { db, job, tradesman, invoice: invoiceForJob(db, job.id)! };
  }

  it("is recorded once, with its date and reference, and can be undone", () => {
    const { db, invoice } = finished();
    const paid = payInvoice(db, invoice.id, PAYMENT, NOW + DAY);
    expect(paid).toMatchObject({ status: "paid", paid_at: PAYMENT.paidAt, paid_ref: PAYMENT.ref });
    expect(() => payInvoice(db, invoice.id, PAYMENT, NOW + DAY)).toThrowError(expect.objectContaining({ code: "already_paid" }));
    expect(unpayInvoice(db, invoice.id, NOW + 2 * DAY)).toMatchObject({ status: "due", paid_at: null });
  });

  it("the amount can be corrected until it's paid, and not after", () => {
    const { db, invoice } = finished();
    expect(updateInvoice(db, invoice.id, { amountPence: 11000, note: "Extra washer fitted" }, NOW)).toMatchObject({ amount_pence: 11000, note: "Extra washer fitted" });
    payInvoice(db, invoice.id, PAYMENT, NOW);
    expect(() => updateInvoice(db, invoice.id, { amountPence: 99900 }, NOW)).toThrowError(expect.objectContaining({ code: "already_paid" }));
    // Notes and the tradesman's own reference aren't money, so they can still be tidied.
    expect(updateInvoice(db, invoice.id, { supplierRef: "HP-0042" }, NOW)).toMatchObject({ supplier_ref: "HP-0042", amount_pence: 11000 });
  });

  it("the admin's list shows unpaid first, who each is owed to, and whether their bank details are ready", () => {
    const { db, invoice, tradesman } = finished();
    const second = awardedJobFor(db, "Aisha Rahman", "Rahman Electrical");
    moveJob(db, second.id, "paid", { now: NOW, payment: PAYMENT });

    const list = listInvoices(db);
    expect(list.map((i) => i.status)).toEqual(["due", "paid"]);
    expect(list[0]).toMatchObject({ id: invoice.id, tradesman: { id: tradesman.id, businessName: "Hartley Plumbing", hasBank: false, bankChecked: false } });
    expect(invoiceSums(list)).toEqual({ duePence: 9500, paidPence: 9500 });
  });

  it("an invoice outlives its job, and goes with its tradesman", () => {
    const { db, job, tradesman, invoice } = finished();
    db.prepare("DELETE FROM jobs WHERE id = ?").run(job.id);
    expect(invoicesForTradesman(db, tradesman.id)[0]).toMatchObject({ id: invoice.id, jobId: null, jobRef: job.ref, jobTitle: job.title });

    db.prepare("DELETE FROM tradesmen WHERE id = ?").run(tradesman.id);
    expect(listInvoices(db)).toHaveLength(0);
  });

  it("can be deleted by the admin, which is logged", () => {
    const { db, invoice } = finished();
    deleteInvoice(db, invoice.id, NOW);
    expect(listInvoices(db)).toHaveLength(0);
    expect(listEvents(db).some((e) => e.type === "invoice.deleted")).toBe(true);
  });

  it("a payment date is taken as that day, and can't be in the future", () => {
    expect(toPayment({ ref: "BACS 123" }, NOW)).toEqual({ paidAt: NOW, ref: "BACS 123" });
    expect(toPayment({ paidOn: "2026-11-20", ref: "" }, NOW)).toEqual({ paidAt: Date.UTC(2026, 10, 20, 12), ref: "" });
    expect(() => toPayment({ paidOn: "2027-01-01", ref: "" }, NOW)).toThrowError(/future/);
  });
});

/** A second finished-able job, awarded to a different tradesman. */
function awardedJobFor(db: Db, name: string, business: string): JobRow {
  const tradesman = addTradesman(db, name, business).row;
  const job = addJob(db, { title: "Replace old fuse board" });
  const quote = addQuote(db, job, tradesman);
  return awardQuote(db, job.id, quote.id, NOW);
}

describe("what the tradesman who has a job can do", () => {
  it("confirm it, which moves it to In progress", () => {
    const db = makeDb();
    const { job, tradesman } = awardedJob(db);
    expect(confirmJob(db, job, tradesman, "tradesman", NOW + HOUR, BOOKED).status).toBe("in_progress");
    expect(listEvents(db)[0].summary).toBe(`Hartley Plumbing confirmed ${job.ref} ${job.title} and agreed to the terms`);
    // Confirming twice is harmless.
    expect(confirmJob(db, requireJob(db, job.id), tradesman, "tradesman", NOW + HOUR, BOOKED).status).toBe("in_progress");
  });

  it("say it's finished, which completes it and raises their invoice", () => {
    const db = makeDb();
    const { job, tradesman } = awardedJob(db);
    expect(finishJob(db, job, tradesman, "tradesman", NOW + DAY).status).toBe("completed");
    expect(invoiceForJob(db, job.id)).toMatchObject({ status: "due", tradesman_id: tradesman.id, amount_pence: 9500 });
    expect(finishJob(db, requireJob(db, job.id), tradesman, "tradesman", NOW + DAY).status).toBe("completed");
    expect(invoicesForTradesman(db, tradesman.id)).toHaveLength(1);
  });

  it("hand it back, which reopens the job with everyone else's price live and theirs withdrawn", () => {
    const db = makeDb();
    const job = addJob(db);
    const dan = addTradesman(db).row;
    const aisha = addTradesman(db, "Aisha Rahman", "Rahman Electrical").row;
    const mine = addQuote(db, job, dan);
    const theirs = addQuote(db, job, aisha, { amountPence: 12000 });
    awardQuote(db, job.id, mine.id, NOW);

    const reopened = handBackJob(db, requireJob(db, job.id), dan, "tradesman", NOW + HOUR);
    expect(reopened).toMatchObject({ status: "open", awarded_quote_id: null });
    expect(getQuote(db, mine.id)?.status).toBe("withdrawn");
    expect(getQuote(db, theirs.id)?.status).toBe("submitted");
    expect(listEvents(db)[0].summary).toContain("can't do");
  });

  it("but not once it's finished", () => {
    const db = makeDb();
    const { job, tradesman } = awardedJob(db);
    finishJob(db, job, tradesman, "tradesman", NOW);
    expect(() => handBackJob(db, requireJob(db, job.id), tradesman, "tradesman", NOW)).toThrowError(expect.objectContaining({ code: "job_closed" }));
  });

  it("and nobody else can do any of it to a job that isn't theirs", () => {
    const db = makeDb();
    const { job } = awardedJob(db);
    const stranger = addTradesman(db, "Chris Dobson", "Dobson Fencing").row;
    const loser = addTradesman(db, "Aisha Rahman", "Rahman Electrical").row;
    // Someone who priced it and lost is no more entitled than someone who never did.
    db.prepare("INSERT INTO quotes (id, job_id, tradesman_id, amount_pence, status, created_at, updated_at) VALUES ('lost', ?, ?, 20000, 'declined', ?, ?)").run(job.id, loser.id, NOW, NOW);

    for (const who of [stranger, loser]) {
      expect(() => confirmJob(db, job, who, "tradesman", NOW)).toThrowError(expect.objectContaining({ code: "not_yours" }));
      expect(() => finishJob(db, job, who, "tradesman", NOW)).toThrowError(expect.objectContaining({ code: "not_yours" }));
      expect(() => handBackJob(db, job, who, "tradesman", NOW)).toThrowError(expect.objectContaining({ code: "not_yours" }));
    }
    expect(requireJob(db, job.id).status).toBe("awarded");
  });

  it("the admin doing it for them is recorded as the admin's doing", () => {
    const db = makeDb();
    const { job, tradesman } = awardedJob(db);
    confirmJob(db, job, tradesman, "admin", NOW);
    expect(listEvents(db)[0].summary).toBe(`You confirmed ${job.ref} ${job.title} for Hartley Plumbing`);
  });
});

describe("saying who did a job that has nobody on it", () => {
  it("accepts their price for the customer and leaves the job where it was", () => {
    const db = makeDb();
    const tradesman = addTradesman(db, "Jordan", "Sleak Property Services LTD").row;
    const job = addJob(db);
    setJobStatus(db, job.id, "completed", NOW);
    const before = requireJob(db, job.id);
    const after = assignWinner(db, job.id, tradesman, { ...QUOTE, askedVersion: undefined }, NOW + HOUR);
    expect(after).toMatchObject({ status: "completed", accepted_by: "admin", status_changed_at: before.status_changed_at });
    expect(getQuote(db, after.awarded_quote_id!)).toMatchObject({ status: "accepted", tradesman_id: tradesman.id, submitted_by: "admin" });
    expect(after.customer_price_pence).not.toBeNull();
    // Finished, so their invoice is raised as for any finished job; the customer isn't asked to pay by this.
    expect(invoiceForJob(db, job.id)).toMatchObject({ status: "due", tradesman_id: tradesman.id });
    expect(after.payment_asked_at).toBeNull();
    // Only on a job under way or done.
    const open = addJob(db);
    expect(() => assignWinner(db, open.id, tradesman, QUOTE, NOW)).toThrow(/usual way/);
    expect(requireJob(db, open.id).status).toBe(open.status);
  });

  it("puts nothing in if the price is refused", () => {
    const db = makeDb();
    const tradesman = addTradesman(db).row;
    const job = addJob(db);
    // (Nothing in the app puts a job under way with nobody on it now, but older ones are like this.)
    db.prepare("UPDATE jobs SET status = 'in_progress' WHERE id = ?").run(job.id);
    expect(() => assignWinner(db, job.id, tradesman, { ...QUOTE, askedVersion: undefined, scopeIn: "Ring 07700 900123" }, NOW)).toThrow();
    expect(requireJob(db, job.id)).toMatchObject({ status: "in_progress", awarded_quote_id: null });
    expect(db.prepare("SELECT COUNT(*) AS n FROM quotes WHERE job_id = ?").get(job.id)).toEqual({ n: 0 });
  });
});

describe("changing who is on a job", () => {
  it("swaps the tradesman at any stage, keeping the customer's charge and what they were asked for", () => {
    const db = makeDb();
    const { job, tradesman } = awardedJob(db);
    confirmJob(db, job, tradesman, "tradesman", NOW, BOOKED);
    moveJob(db, job.id, "completed", { now: NOW + HOUR });
    const charged = requireJob(db, job.id);
    expect(charged.payment_asked_at).not.toBeNull();
    expect(invoiceForJob(db, job.id)).toMatchObject({ tradesman_id: tradesman.id, status: "due" });

    const other = addTradesman(db, "Sam Other", "Other & Co").row;
    const after = assignWinner(db, job.id, other, { ...QUOTE, amountPence: 7000, askedVersion: undefined }, NOW + 2 * HOUR);
    expect(after).toMatchObject({ status: "completed", customer_price_pence: charged.customer_price_pence, payment_asked_at: charged.payment_asked_at, payment_due_on: charged.payment_due_on });
    expect(getQuote(db, after.awarded_quote_id!)).toMatchObject({ tradesman_id: other.id, status: "accepted", amount_pence: 7000 });
    expect(invoiceForJob(db, job.id)).toMatchObject({ tradesman_id: other.id, status: "due" });
    expect(getQuote(db, charged.awarded_quote_id!)?.status).toBe("declined");
    expect(listEvents(db, 5).some((e) => e.summary.includes("moved from Hartley Plumbing to Other & Co"))).toBe(true);

    // And back again, the same way; but not once the tradesman on it has been paid.
    assignWinner(db, job.id, tradesman, { ...QUOTE, askedVersion: undefined }, NOW + 3 * HOUR);
    payInvoice(db, invoiceForJob(db, job.id)!.id, PAYMENT, NOW + 3 * HOUR);
    expect(() => assignWinner(db, job.id, other, { ...QUOTE, askedVersion: undefined }, NOW + 4 * HOUR)).toThrow(/already paid/);
  });
});

describe("internal jobs (done by the business, nobody to pay)", () => {
  it("are their own stage, reachable from anywhere but a job whose tradesman was paid", () => {
    expect(stageOf({ status: "completed", internal: true })).toBe("internal");
    // Only a finished job is internal: anything else is its status.
    expect(stageOf({ status: "in_progress", internal: true })).toBe("in_progress");
    const base: Movable = { status: "open", hasWinner: false, livePrices: 0 };
    expect(checkMove(base, "internal")).toEqual({ kind: "ok" });
    expect(checkMove({ ...base, status: "completed", hasWinner: true }, "internal")).toEqual({ kind: "ok" });
    expect(checkMove({ ...base, status: "completed", hasWinner: true, invoice: { status: "paid" } }, "internal").kind).toBe("blocked");
    expect(checkMove({ ...base, status: "completed", internal: true }, "completed")).toEqual({ kind: "ok" });
    // With nobody on it, Paid says to use Internal.
    expect(checkMove({ ...base, status: "completed" }, "paid")).toMatchObject({ kind: "blocked", reason: expect.stringContaining("Internal") });
  });

  it("never raise or pay a tradesman's invoice, so nobody is paid twice, and moving out puts it back", () => {
    const db = makeDb();
    const { job, tradesman } = awardedJob(db);
    confirmJob(db, job, tradesman, "tradesman", NOW, BOOKED);
    moveJob(db, job.id, "completed", { now: NOW + HOUR });
    const raised = invoiceForJob(db, job.id)!;
    expect(raised.status).toBe("due");

    // Dropped on Internal: the unpaid invoice goes, and none comes back however it is nudged.
    moveJob(db, job.id, "internal", { now: NOW + 2 * HOUR });
    expect(requireJob(db, job.id)).toMatchObject({ status: "completed", internal_at: NOW + 2 * HOUR });
    expect(stage(db, job)).toBe("internal");
    expect(invoiceForJob(db, job.id)).toBeUndefined();
    expect(ensureInvoice(db, requireJob(db, job.id), NOW)).toBeNull();
    // The customer is still asked to pay: Jordan is paid for his own work.
    expect(requireJob(db, job.id).payment_asked_at).not.toBeNull();
    // Even an invoice slipped in some other way can't be paid.
    db.prepare("INSERT INTO invoices (id, number, job_id, tradesman_id, job_ref, job_title, job_area, amount_pence, vat_mode, is_demo, created_at, updated_at) SELECT 'sneaky', 'INV-X', job_id, tradesman_id, job_ref, job_title, job_area, amount_pence, vat_mode, is_demo, created_at, updated_at FROM (SELECT ? AS job_id, ? AS tradesman_id, 'SF' AS job_ref, 't' AS job_title, '' AS job_area, 100 AS amount_pence, 'none' AS vat_mode, 0 AS is_demo, ? AS created_at, ? AS updated_at)").run(job.id, tradesman.id, NOW, NOW);
    expect(() => payInvoice(db, "sneaky", PAYMENT, NOW)).toThrow(/internal job/);
    db.prepare("DELETE FROM invoices WHERE id = 'sneaky'").run();

    // Back to Completed: not internal any more, and the tradesman's invoice is raised again.
    moveJob(db, job.id, "completed", { now: NOW + 3 * HOUR });
    expect(requireJob(db, job.id).internal_at).toBeNull();
    expect(invoiceForJob(db, job.id)).toMatchObject({ status: "due", tradesman_id: tradesman.id });

    // Internal again, then archived and restored: it comes back internal, still with nobody to pay.
    moveJob(db, job.id, "internal", { now: NOW + 4 * HOUR });
    moveJob(db, job.id, "archived", { now: NOW + 5 * HOUR });
    moveJob(db, job.id, "completed", { now: NOW + 6 * HOUR });
    expect(invoiceForJob(db, job.id)).toMatchObject({ status: "due" });
    expect(requireJob(db, job.id).internal_at).toBeNull();
  });

  it("work with nobody on the job, and a job reopened stops being internal", () => {
    const db = makeDb();
    const job = addJob(db);
    moveJob(db, job.id, "internal", { now: NOW });
    expect(stage(db, job)).toBe("internal");
    // Putting a tradesman on it afterwards (themselves, say) raises no invoice.
    const own = addTradesman(db, "Jordan", "Sleak Property Services LTD").row;
    expect(()=>assignWinner(db,job.id,own,{...QUOTE,askedVersion:undefined},NOW+HOUR)).toThrow(/Confirm the switch/);
    db.prepare("UPDATE tradesmen SET team_member=1 WHERE id=?").run(own.id);
    assignWinner(db, job.id, {...own,team_member:1}, { ...QUOTE, askedVersion: undefined }, NOW + HOUR);
    expect(stage(db, job)).toBe("internal");
    expect(invoiceForJob(db, job.id)).toBeUndefined();
    const sub=addTradesman(db,"External worker","Other crew").row;
    assignWinner(db,job.id,sub,{...QUOTE,askedVersion:undefined},NOW+HOUR+1,true);
    expect(invoiceForJob(db,job.id)?.tradesman_id).toBe(sub.id);
    moveJob(db, job.id, "open", { now: NOW + 2 * HOUR });
    expect(requireJob(db, job.id).internal_at).toBeNull();
  });
});
