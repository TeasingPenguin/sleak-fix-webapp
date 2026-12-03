import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { ACCEPT_IDS } from "@/lib/terms";
import { coolingOffEnds, addDays, ukDay } from "@/lib/late";
import { acceptWithTerms } from "@/server/agreements";
import type { Db } from "@/server/db";
import { drawInvoice, plain } from "@/server/invoice-pdf";
import { invoiceForJob, invoiceNeeds, invoicePdfData, invoicesForTradesman, payInvoice, setInvoiceDoc, takeStaleFiles, updateInvoice } from "@/server/invoices";
import { requireJob } from "@/server/jobs";
import { confirmJob, finishJob, handBackJob, moveJob } from "@/server/pipeline";
import { awardQuote } from "@/server/quotes";
import { agreeStart, startFor, suggestStart } from "@/server/startdate";
import { deleteTradesman, getTradesman } from "@/server/tradesmen";
import { addWorkPhoto, removeWorkPhoto, submitWork, WORK_VIDEOS_EACH } from "@/server/workphotos";
import { addQuote, addTradesman, addWorkPhotos, BOOKED, makeDb, NOW, SIGNER, usedLink } from "./helpers";

const COMPANY = { legalName: "Test Company LTD", office: "1 Test Street" };

function won(db: Db, start: "early" | "wait" = "early") {
  const { job } = usedLink(db);
  const dan = addTradesman(db).row;
  const quote = addQuote(db, job, dan);
  acceptWithTerms(db, job.id, quote.id, 13_300, { payingAs: "household", ticked: [...ACCEPT_IDS, start] }, SIGNER, NOW);
  return { job: requireJob(db, job.id), dan, quote };
}

function finished(db: Db) {
  const { job, dan } = won(db);
  confirmJob(db, job, dan, "tradesman", NOW, BOOKED);
  finishJob(db, requireJob(db, job.id), dan, "tradesman", NOW);
  return { job: requireJob(db, job.id), dan, invoice: invoiceForJob(db, job.id)! };
}

const doc = (n: number) => ({ kind: "upload" as const, fileKey: `2026-11/${n}.invoice.pdf`, mime: "application/pdf", totalPence: null });

describe("agreeing a start date", () => {
  const day = addDays(ukDay(NOW), 3);
  const at = (on: string, time = "09:00") => ({ day: on, time });

  it("needs both sides: nobody can agree to their own suggestion, or to one that has changed", () => {
    const db = makeDb();
    const { job } = won(db);
    suggestStart(db, job.id, "customer", at(day), NOW);
    expect(() => agreeStart(db, job.id, "customer", at(day), NOW)).toThrowError(expect.objectContaining({ code: "your_own" }));
    suggestStart(db, job.id, "tradesman", at(addDays(day, 1)), NOW);
    expect(() => agreeStart(db, job.id, "customer", at(day), NOW)).toThrowError(expect.objectContaining({ code: "changed" }));
    agreeStart(db, job.id, "customer", at(addDays(day, 1)), NOW);
    expect(startFor(db, requireJob(db, job.id), "tradesman", "/file")).toEqual({ time: "09:00", calendar: null, on: addDays(day, 1), agreed: true, yours: true });
    // Changing it starts again.
    suggestStart(db, job.id, "customer", at(day), NOW);
    expect(startFor(db, requireJob(db, job.id), "tradesman", "/file")).toEqual({ time: "09:00", calendar: null, on: day, agreed: false, yours: false });
  });

  it("never gets round the 14 days somebody chose to wait", () => {
    const db = makeDb();
    const { job } = won(db, "wait");
    const last = coolingOffEnds(NOW, 14);
    for (const by of ["customer", "tradesman"] as const) expect(() => suggestStart(db, job.id, by, at(last), NOW)).toThrowError(expect.objectContaining({ code: "too_soon" }));
    expect(suggestStart(db, job.id, "tradesman", at(addDays(last, 1)), NOW).start_on).toBe(addDays(last, 1));
  });

  it("waits for a customer whose price was accepted for them, refuses silly days, and goes when the job is handed back", () => {
    const db = makeDb();
    const { job: first } = usedLink(db);
    awardQuote(db, first.id, addQuote(db, first, addTradesman(db).row).id, NOW, { by: "admin" });
    expect(() => suggestStart(db, first.id, "tradesman", at(day), NOW)).toThrowError(expect.objectContaining({ code: "confirm_first" }));

    const other = makeDb();
    const { job, dan } = won(other);
    for (const bad of [addDays(ukDay(NOW), -1), addDays(ukDay(NOW), 400), "2026-02-31"]) expect(() => suggestStart(other, job.id, "customer", at(bad), NOW)).toThrowError(expect.objectContaining({ status: 400 }));
    suggestStart(other, job.id, "customer", at(day), NOW);
    handBackJob(other, requireJob(other, job.id), dan, "tradesman", NOW);
    expect(requireJob(other, job.id)).toMatchObject({ start_on: null, start_by: null, start_agreed_at: null });
  });
});

describe("sending in the work", () => {
  it("needs both halves, and then keeps what was sent while more can be added", () => {
    const db = makeDb();
    const { job, dan } = won(db);
    const before = addWorkPhoto(db, job, dan, { phase: "before", mime: "image/jpeg", fileKey: "a", bytes: 1 }, "tradesman", NOW);
    expect(() => submitWork(db, job, dan, "tradesman", NOW)).toThrowError(expect.objectContaining({ code: "needs_photos" }));
    const film = (n: number) => addWorkPhoto(db, job, dan, { phase: "after", mime: "video/mp4", fileKey: `v${n}`, bytes: 1 }, "tradesman", NOW);
    film(1);
    submitWork(db, job, dan, "tradesman", NOW);
    expect(() => removeWorkPhoto(db, job, dan, before.id)).toThrowError(expect.objectContaining({ code: "submitted" }));
    for (let n = 2; n <= WORK_VIDEOS_EACH; n++) film(n);
    expect(() => film(99)).toThrowError(expect.objectContaining({ code: "media_limit" }));
  });
});

describe("the invoice a tradesman sends", () => {
  it("waits until everything else is done", () => {
    const db = makeDb();
    const { job, dan } = won(db);
    confirmJob(db, job, dan, "tradesman", NOW, BOOKED);
    finishJob(db, requireJob(db, job.id), dan, "tradesman", NOW);
    const invoice = invoiceForJob(db, job.id)!;
    expect(invoiceNeeds(db, invoice)).toBe("photos");
    expect(() => setInvoiceDoc(db, invoice.id, dan, doc(1), "tradesman", NOW)).toThrowError(expect.objectContaining({ code: "not_ready" }));
    addWorkPhotos(db, requireJob(db, job.id), dan);
    expect(invoiceNeeds(db, invoice)).toBe("submit");
    submitWork(db, requireJob(db, job.id), dan, "tradesman", NOW);
    expect(invoicesForTradesman(db, dan.id)[0]).toMatchObject({ needs: null, doc: null });
    setInvoiceDoc(db, invoice.id, dan, doc(1), "tradesman", NOW);
    expect(invoicesForTradesman(db, dan.id)[0].doc).toEqual({ kind: "upload", at: NOW, differs: false });
    const chris = addTradesman(db, "Chris Dobson", "Dobson Fencing").row;
    expect(() => setInvoiceDoc(db, invoice.id, chris, doc(2), "tradesman", NOW)).toThrowError(expect.objectContaining({ status: 404 }));
    payInvoice(db, invoice.id, { paidAt: NOW, ref: "" }, NOW);
    expect(() => setInvoiceDoc(db, invoice.id, dan, doc(2), "tradesman", NOW)).toThrowError(expect.objectContaining({ code: "already_paid" }));
  });

  it("leaves no file behind, whichever way it goes", () => {
    const db = makeDb();
    const { job, dan, invoice } = finished(db);
    addWorkPhotos(db, job, dan);
    submitWork(db, job, dan, "tradesman", NOW);
    setInvoiceDoc(db, invoice.id, dan, doc(1), "tradesman", NOW);
    expect(takeStaleFiles(db)).toEqual([]);
    setInvoiceDoc(db, invoice.id, dan, doc(2), "tradesman", NOW);
    expect(takeStaleFiles(db)).toEqual([doc(1).fileKey]);
    moveJob(db, job.id, "in_progress", { now: NOW });
    expect(takeStaleFiles(db)).toEqual([doc(2).fileKey]);
    finishJob(db, requireJob(db, job.id), dan, "tradesman", NOW);
    setInvoiceDoc(db, invoiceForJob(db, job.id)!.id, dan, doc(3), "tradesman", NOW);
    deleteTradesman(db, dan.id);
    expect(takeStaleFiles(db)).toEqual([doc(3).fileKey]);
  });

  it("made here needs an address, and a VAT number when it charges VAT, and says when the amount has moved since", async () => {
    const db = makeDb();
    const { job, dan, invoice } = finished(db);
    addWorkPhotos(db, job, dan);
    submitWork(db, job, dan, "tradesman", NOW);
    const make = () => invoicePdfData(db, invoice.id, getTradesman(db, dan.id)!, COMPANY, NOW);
    db.prepare("UPDATE tradesmen SET address = '', vat_number = '' WHERE id = ?").run(dan.id);
    expect(make).toThrowError(expect.objectContaining({ message: expect.stringContaining("address") }));
    db.prepare("UPDATE tradesmen SET address = '1 Valve Street' WHERE id = ?").run(dan.id);
    updateInvoice(db, invoice.id, { vatMode: "plus", amountPence: 10_000 }, NOW);
    expect(make).toThrowError(expect.objectContaining({ message: expect.stringContaining("VAT number") }));
    db.prepare("UPDATE tradesmen SET vat_number = 'GB123456789' WHERE id = ?").run(dan.id);
    const data = make();
    expect(data).toMatchObject({ netPence: 10_000, vatPence: 2_000, totalPence: 12_000, to: { name: "Test Company LTD" } });
    expect(JSON.stringify(data)).not.toMatch(/sortCode|accountNumber|bank/i);
    expect((await PDFDocument.load(await drawInvoice(data))).getPageCount()).toBe(1);

    setInvoiceDoc(db, invoice.id, dan, { ...doc(1), kind: "made", totalPence: data.totalPence }, "tradesman", NOW);
    updateInvoice(db, invoice.id, { amountPence: 11_000 }, NOW);
    expect(invoicesForTradesman(db, dan.id)[0].doc?.differs).toBe(true);
  });

  it("can be drawn whatever somebody has typed", async () => {
    expect(plain("Łukasz’s 🔧\nnew – line")).toMatch(/^.ukasz's \? new - line$/);
    const long = "W".repeat(400);
    const bytes = await drawInvoice({ number: long, at: NOW, from: { name: long, contact: "日本", address: `${long}\n🔧`, email: "", phone: "", vatNumber: "" }, to: { name: "T", office: "" }, job: { ref: "SF-1", title: long, area: "" }, netPence: 1, vatPence: 0, totalPence: 1 });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  });
});
