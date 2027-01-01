import { VAT_MODE_IDS, type VatMode } from "@/lib/categories";
import { formatPence } from "@/lib/format";
import { invoiceTotals } from "@/lib/money";
import type { InvoiceDTO } from "@/lib/types";
import type { Db, InvoiceRow, JobRow, QuoteRow, TradesmanRow } from "./db";
import { AppError, badRequest, conflict, notFound } from "./errors";
import { logEvent, type Actor } from "./events";
import { newId } from "./ids";
import type { InvoicePdf } from "./invoice-pdf";
import { photosIn, workPhotoCount, workPhotoCounts, type PhotoCount } from "./workphotos";

/**
 * Invoices: what a tradesman is owed for a job they finished, and whether it
 * has been paid.
 *
 * One is raised automatically, for the agreed price, the moment a job that
 * was awarded to somebody is marked complete. Nothing here moves any money.
 * "Paid" is a record that the admin has paid, with the date and a reference.
 */

const tradeName = (t: Pick<TradesmanRow, "name" | "business_name">) => t.business_name || t.name;

const vatModeOf = (value: string): VatMode => ((VAT_MODE_IDS as readonly string[]).includes(value) ? (value as VatMode) : "none");

export function getInvoice(db: Db, id: string): InvoiceRow | undefined {
  return db.prepare("SELECT * FROM invoices WHERE id = ?").get(id) as InvoiceRow | undefined;
}

export function requireInvoice(db: Db, id: string): InvoiceRow {
  const invoice = getInvoice(db, id);
  if (!invoice) throw notFound("That invoice no longer exists.");
  return invoice;
}

/** The invoice that counts for a job: the newest one. */
export function invoiceForJob(db: Db, jobId: string): InvoiceRow | undefined {
  return db.prepare("SELECT * FROM invoices WHERE job_id = ? ORDER BY created_at DESC, number DESC LIMIT 1").get(jobId) as InvoiceRow | undefined;
}

export function invoicesByJob(db: Db, jobIds: string[]): Map<string, InvoiceRow> {
  const out = new Map<string, InvoiceRow>();
  if (jobIds.length === 0) return out;
  const marks = jobIds.map(() => "?").join(",");
  // Oldest first, so the newest for each job is the one left in the map.
  const rows = db.prepare(`SELECT * FROM invoices WHERE job_id IN (${marks}) ORDER BY created_at, number`).all(...jobIds) as InvoiceRow[];
  for (const row of rows) out.set(row.job_id as string, row);
  return out;
}

/** Invoice numbers count up from INV-1001 and are never reused. */
function nextNumber(db: Db): string {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'invoice_seq'").get() as { value: string } | undefined;
  const next = (row ? Number(row.value) : 1000) + 1;
  db.prepare("INSERT INTO meta (key, value) VALUES ('invoice_seq', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(next));
  return `INV-${next}`;
}

/**
 * Raises the invoice for a finished job, if it should have one and doesn't.
 * A job nobody was awarded (the admin did it themselves, say) has nobody to
 * pay, so it gets none. Returns the job's invoice either way.
 */
export function ensureInvoice(db: Db, job: JobRow, now: number, actor: Actor = "system"): InvoiceRow | null {
  const existing = invoiceForJob(db, job.id);
  if (!job.awarded_quote_id) return existing ?? null;
  // Internal: the business did it itself, so nobody is owed for it (Jordan, 11 December 2026). This is what
  // stops a double payment: with no invoice, there is nothing to pay, by hand or by any payout added later.
  if (job.team_job || job.internal_at != null) return null;
  const quote = db.prepare("SELECT * FROM quotes WHERE id = ?").get(job.awarded_quote_id) as QuoteRow | undefined;
  if (!quote) return existing ?? null;
  // Already invoiced for whoever has the job now: nothing to do.
  if (existing && existing.tradesman_id === quote.tradesman_id) return existing;

  const tradesman = db.prepare("SELECT * FROM tradesmen WHERE id = ?").get(quote.tradesman_id) as TradesmanRow;
  const id = newId();
  const number = nextNumber(db);
  db.prepare(
    `INSERT INTO invoices (id, number, job_id, tradesman_id, job_ref, job_title, job_area, amount_pence, vat_mode, is_demo, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, number, job.id, tradesman.id, job.ref, job.title, job.area_label || job.town, quote.amount_pence, vatModeOf(quote.vat_mode), job.is_demo, now, now);
  const invoice = getInvoice(db, id) as InvoiceRow;
  logEvent(
    db,
    {
      type: "invoice.raised",
      actor,
      jobId: job.id,
      tradesmanId: tradesman.id,
      summary: `${number} raised: ${formatPence(invoiceTotals(invoice.amount_pence, vatModeOf(invoice.vat_mode)).totalPence)} owed to ${tradeName(tradesman)} for ${job.ref}`,
    },
    now,
  );
  return invoice;
}

/**
 * Takes back the unpaid invoice on a job that is no longer finished. A paid one is a record of money sent, so it stays,
 * and so does one a Stripe payout is being sent for this moment (payouts.ts): it is about to be paid.
 */
export function dropUnpaidInvoice(db: Db, jobId: string): number {
  return db
    .prepare(
      "DELETE FROM invoices WHERE job_id = ? AND status = 'due' AND id NOT IN (SELECT invoice_id FROM trade_payouts WHERE (status = 'sending' OR (status='failed' AND unclear=1)) AND invoice_id IS NOT NULL)",
    )
    .run(jobId).changes;
}

/**
 * Records that an invoice has been paid. A tradesman is told when they book a
 * job in that they aren't paid until their before and after photos are here,
 * so without both this is refused (`needs_photos`) unless the admin says to
 * pay anyway: the rule is theirs to waive, one job at a time.
 */
export function payInvoice(db: Db, id: string, payment: { paidAt: number; ref: string; withoutPhotos?: boolean; payout?: string }, now: number): InvoiceRow {
  const invoice = requireInvoice(db, id);
  if (!payment.payout && db.prepare("SELECT 1 FROM trade_payouts WHERE invoice_id=? AND unclear=1 AND status!='sent'").get(id))
    throw conflict("Check the uncertain transfer in Stripe first.", "unclear");
  if (invoice.status === "paid") throw conflict("That invoice has already been marked as paid.", "already_paid");
  // A Stripe payout going through right now is the only thing that may mark it paid until it has finished (payouts.ts).
  const sending = db.prepare("SELECT id FROM trade_payouts WHERE invoice_id = ? AND status = 'sending'").get(id) as { id: string } | undefined;
  if (sending && sending.id !== payment.payout) throw conflict("A Stripe payout to them is going through right now. Try again in a minute.", "payout_sending");
  // An internal job's work was the business's own: never pay a tradesman for it, whatever invoice is about.
  const internal = db.prepare("SELECT internal_at, team_job FROM jobs WHERE id = ?").get(invoice.job_id) as { team_job: number; internal_at: number | null } | undefined;
  if (internal?.team_job || internal?.internal_at != null) throw conflict("This is an internal job, done by you, so there's nobody to pay. Move it back to Completed first if that was a mistake.", "internal_job");
  const photos = workPhotoCount(db, invoice.job_id, invoice.tradesman_id);
  if (!photosIn(photos) && !payment.withoutPhotos) {
    const missing = photos.before === 0 && photos.after === 0 ? "before or after photos" : photos.before === 0 ? "before photos" : "after photos";
    throw new AppError(409, "needs_photos", `There are no ${missing} for this job yet. Tick "Pay anyway" if you're happy to pay without them.`, { extra: { photos } });
  }
  const tradesman = db.prepare("SELECT name, business_name FROM tradesmen WHERE id = ?").get(invoice.tradesman_id) as Pick<TradesmanRow, "name" | "business_name">;
  db.transaction(() => {
    db.prepare("UPDATE invoices SET status = 'paid', paid_at = ?, paid_ref = ?, updated_at = ? WHERE id = ?").run(payment.paidAt, payment.ref, now, id);
    // Paid by hand (a bank transfer with a note): any Stripe payout still waiting is called off, so nobody is paid twice.
    if (!payment.payout)
      db.prepare("UPDATE trade_payouts SET status = 'cancelled', error = 'Paid by hand.', updated_at = ? WHERE invoice_id = ? AND status IN ('scheduled', 'stopped', 'failed')").run(now, id);
    logEvent(
      db,
      {
        type: "invoice.paid",
        actor: "admin",
        jobId: invoice.job_id,
        tradesmanId: invoice.tradesman_id,
        summary: `${invoice.number} paid: ${formatPence(invoiceTotals(invoice.amount_pence, vatModeOf(invoice.vat_mode)).totalPence)} to ${tradeName(tradesman)}`,
      },
      now,
    );
  })();
  return requireInvoice(db, id);
}

/** Undoes "paid", for a payment recorded by mistake. */
export function unpayInvoice(db: Db, id: string, now: number): InvoiceRow {
  const invoice = requireInvoice(db, id);
  if (invoice.status !== "paid") return invoice;
  // Money sent through Stripe is a fact: it is undone by reversing the transfer in Stripe, then "It's been reversed" (`markReversed`).
  const sent = db.prepare("SELECT transfer_id FROM trade_payouts WHERE invoice_id = ? AND status = 'sent'").get(id) as { transfer_id: string } | undefined;
  if (sent) throw conflict("This was paid by a Stripe transfer. Reverse it in your Stripe dashboard, then press \"It's been reversed\" on the job.", "paid_by_stripe");
  db.transaction(() => {
    db.prepare("UPDATE invoices SET status = 'due', paid_at = NULL, paid_ref = '', updated_at = ? WHERE id = ?").run(now, id);
    logEvent(db, { type: "invoice.unpaid", actor: "admin", jobId: invoice.job_id, tradesmanId: invoice.tradesman_id, summary: `${invoice.number} put back to unpaid` }, now);
  })();
  return requireInvoice(db, id);
}

export type InvoicePatch = Partial<{ amountPence: number; vatMode: VatMode; note: string; supplierRef: string }>;

/** Changes an invoice's figures or notes. The amount is frozen once it has been paid. */
export function updateInvoice(db: Db, id: string, patch: InvoicePatch, now: number): InvoiceRow {
  const invoice = requireInvoice(db, id);
  const moneyChanged = (patch.amountPence !== undefined && patch.amountPence !== invoice.amount_pence) || (patch.vatMode !== undefined && patch.vatMode !== invoice.vat_mode);
  if (moneyChanged && invoice.status === "paid") throw conflict("This invoice has been paid, so its amount can't be changed. Put it back to unpaid first.", "already_paid");
  if (moneyChanged && sendingFor(db, id)) throw conflict("A Stripe payout of this invoice is going through right now. Try again in a minute.", "payout_sending");
  db.prepare("UPDATE invoices SET amount_pence = ?, vat_mode = ?, note = ?, supplier_ref = ?, updated_at = ? WHERE id = ?").run(
    patch.amountPence ?? invoice.amount_pence,
    patch.vatMode ?? invoice.vat_mode,
    patch.note ?? invoice.note,
    patch.supplierRef ?? invoice.supplier_ref,
    now,
    id,
  );
  return requireInvoice(db, id);
}

/** Whether a Stripe payout of this invoice is being sent this moment (payouts.ts): nothing may change it until that has finished. */
const sendingFor = (db: Db, invoiceId: string): boolean =>
  db.prepare("SELECT 1 FROM trade_payouts WHERE invoice_id = ? AND (status = 'sending' OR (unclear=1 AND status='failed'))").get(invoiceId) !== undefined;

export function deleteInvoice(db: Db, id: string, now: number): void {
  if (requireInvoice(db, id).status === "paid") throw conflict("Keep paid invoices as the settlement record.", "already_paid");
  const invoice = requireInvoice(db, id);
  if (sendingFor(db, id)) throw conflict("A Stripe payout of this invoice is going through right now. Try again in a minute.", "payout_sending");
  db.transaction(() => {
    db.prepare("DELETE FROM invoices WHERE id = ?").run(id);
    logEvent(db, { type: "invoice.deleted", actor: "admin", jobId: invoice.job_id, tradesmanId: invoice.tradesman_id, summary: `${invoice.number} was deleted` }, now);
  })();
}

/* ------------------------ the invoice its tradesman sends ------------------------ */

/** What a tradesman still has to do before they can send their invoice: finish the job, add both photos, and send them in. */
export function invoiceNeeds(db: Db, invoice: InvoiceRow): "finish" | "photos" | "submit" | null {
  const job = invoice.job_id ? (db.prepare("SELECT status, work_submitted_at FROM jobs WHERE id = ?").get(invoice.job_id) as Pick<JobRow, "status" | "work_submitted_at"> | undefined) : undefined;
  if (!job || job.status !== "completed") return "finish";
  if (!photosIn(workPhotoCount(db, invoice.job_id, invoice.tradesman_id))) return "photos";
  return job.work_submitted_at == null ? "submit" : null;
}

const NEEDS_WORDS = {
  finish: "Mark the job as finished before you send your invoice.",
  photos: "Add your before and after photos before you send your invoice.",
  submit: "Press Submit under your before and after photos, then send your invoice.",
} as const;

/** Refuses unless this is the tradesman's own unpaid invoice and everything else is done. Checked before a file is taken, and again when it is kept. */
export function assertCanSendInvoice(db: Db, id: string, tradesmanId: string): InvoiceRow {
  const invoice = getInvoice(db, id);
  if (!invoice || invoice.tradesman_id !== tradesmanId) throw notFound("That invoice isn't available.");
  if (invoice.status === "paid") throw conflict("This has been paid, so its invoice is kept as it is.", "already_paid");
  const needs = invoiceNeeds(db, invoice);
  if (needs) throw conflict(NEEDS_WORDS[needs], "not_ready");
  return invoice;
}

/** Keeps the invoice a tradesman sent. Sending another replaces it, until it is paid. The old file is queued for deleting by the database itself. */
export function setInvoiceDoc(db: Db, id: string, tradesman: TradesmanRow, doc: { kind: "upload" | "made"; fileKey: string; mime: string; totalPence: number | null }, by: Actor, now: number): InvoiceRow {
  return db.transaction((): InvoiceRow => {
    const invoice = assertCanSendInvoice(db, id, tradesman.id);
    db.prepare("UPDATE invoices SET doc_kind = ?, doc_key = ?, doc_mime = ?, doc_at = ?, doc_total_pence = ?, updated_at = ? WHERE id = ?").run(doc.kind, doc.fileKey, doc.mime, now, doc.totalPence, now, id);
    logEvent(db, { type: "invoice.sent", actor: by, jobId: invoice.job_id, tradesmanId: tradesman.id, summary: `${tradeName(tradesman)} sent their invoice for ${invoice.job_ref} (${invoice.number})` }, now);
    return requireInvoice(db, id);
  })();
}

/**
 * What goes on an invoice made here, all from what is on file. An address is
 * needed on any invoice, and a VAT number on one that charges VAT, so without
 * those it is refused and they are told where to add them.
 */
export function invoicePdfData(db: Db, id: string, tradesman: TradesmanRow, company: { legalName: string; office: string }, now: number): InvoicePdf {
  const invoice = assertCanSendInvoice(db, id, tradesman.id);
  const totals = invoiceTotals(invoice.amount_pence, vatModeOf(invoice.vat_mode));
  if (!tradesman.address.trim()) throw badRequest("Add your business address under Details first. It has to be on your invoice.");
  if (totals.vatPence > 0 && !tradesman.vat_number.trim()) throw badRequest("Your price includes VAT, so add your VAT number under Details first.");
  return {
    number: invoice.supplier_ref || invoice.number,
    at: now,
    from: { name: tradeName(tradesman), contact: tradesman.name, address: tradesman.address, email: tradesman.email, phone: tradesman.phone, vatNumber: totals.vatPence > 0 ? tradesman.vat_number : "" },
    to: { name: company.legalName, office: company.office },
    job: { ref: invoice.job_ref, title: invoice.job_title, area: invoice.job_area },
    netPence: totals.netPence,
    vatPence: totals.vatPence,
    totalPence: totals.totalPence,
  };
}

/** Takes the invoice files nothing points at any more off the list, for the caller to delete. */
export function takeStaleFiles(db: Db): string[] {
  return (db.prepare("DELETE FROM stale_files RETURNING file_key").all() as { file_key: string }[]).map((row) => row.file_key);
}

export function invoiceDTO(row: InvoiceRow, photos: PhotoCount = { before: 0, after: 0 }): InvoiceDTO {
  const vatMode = vatModeOf(row.vat_mode);
  const totals = invoiceTotals(row.amount_pence, vatMode);
  return {
    photos,
    doc: row.doc_kind && row.doc_at ? { kind: row.doc_kind, at: row.doc_at, differs: row.doc_total_pence !== null && row.doc_total_pence !== totals.totalPence } : null,
    id: row.id,
    number: row.number,
    status: row.status === "paid" ? "paid" : "due",
    jobId: row.job_id,
    jobRef: row.job_ref,
    jobTitle: row.job_title,
    jobArea: row.job_area,
    amountPence: row.amount_pence,
    vatMode,
    netPence: totals.netPence,
    vatPence: totals.vatPence,
    totalPence: totals.totalPence,
    supplierRef: row.supplier_ref,
    note: row.note,
    createdAt: row.created_at,
    paidAt: row.paid_at,
    paidRef: row.paid_ref,
  };
}

/** One tradesman's invoices, what they are still owed first, then newest first: what they see in their account. */
export function invoicesForTradesman(db: Db, tradesmanId: string): InvoiceDTO[] {
  const rows = db.prepare("SELECT * FROM invoices WHERE tradesman_id = ? ORDER BY (status = 'paid'), created_at DESC, number DESC").all(tradesmanId) as InvoiceRow[];
  return rows.map((row) => ({ ...invoiceDTO(row, workPhotoCount(db, row.job_id, row.tradesman_id)), needs: invoiceNeeds(db, row) }));
}

/** Every invoice, unpaid first, each with who it is owed to: the admin's list. */
export function listInvoices(db: Db): InvoiceDTO[] {
  const rows = db
    .prepare(
      `SELECT i.*, t.name AS t_name, t.business_name AS t_business, t.bank_enc AS t_bank, t.bank_checked_at AS t_checked
       FROM invoices i JOIN tradesmen t ON t.id = i.tradesman_id
       ORDER BY (i.status = 'paid'), CASE WHEN i.status = 'paid' THEN -i.paid_at ELSE i.created_at END, i.number`,
    )
    .all() as (InvoiceRow & { t_name: string; t_business: string; t_bank: string | null; t_checked: number | null })[];
  const photos = workPhotoCounts(db);
  return rows.map((row) => ({
    ...invoiceDTO(row, photos.get(`${row.job_id}:${row.tradesman_id}`)),
    tradesman: { id: row.tradesman_id, name: row.t_name, businessName: row.t_business, hasBank: Boolean(row.t_bank), bankChecked: Boolean(row.t_bank && row.t_checked) },
  }));
}

/** What a tradesman is owed and has been paid, in pence. */
export function invoiceSums(invoices: InvoiceDTO[]): { duePence: number; paidPence: number } {
  let duePence = 0;
  let paidPence = 0;
  for (const invoice of invoices) {
    if (invoice.status === "paid") paidPence += invoice.totalPence;
    else duePence += invoice.totalPence;
  }
  return { duePence, paidPence };
}
