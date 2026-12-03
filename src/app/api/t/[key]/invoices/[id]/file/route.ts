import { db, uploadsRoot } from "@/server/app";
import { companyDetails } from "@/server/config";
import { notFound } from "@/server/errors";
import { handle, json, rateLimit, requireTradeAccount } from "@/server/http";
import { drawInvoice } from "@/server/invoice-pdf";
import { assertCanSendInvoice, getInvoice, invoiceDTO, invoicePdfData, setInvoiceDoc, takeStaleFiles } from "@/server/invoices";
import { receiveInvoice, serveInvoice, storeInvoice } from "@/server/media-http";
import { deleteKeys } from "@/server/storage";

type Ctx = { params: Promise<{ key: string; id: string }> };

/** The invoice a tradesman sent, for them to look at. Only ever their own. */
export const GET = handle(async (request, { params }: Ctx) => {
  const { key, id } = await params;
  const { tradesman } = await requireTradeAccount(key);
  const invoice = getInvoice(db(), id);
  if (!invoice || invoice.tradesman_id !== tradesman.id) throw notFound("That invoice isn't available.");
  return serveInvoice(request, invoice);
});

/**
 * A tradesman sending their invoice. The body is their own file or, with
 * `?make=1`, nothing: it is made from their saved details. Money, so a PIN
 * alone doesn't open it.
 */
export const POST = handle(async (request, { params }: Ctx) => {
  const { key, id } = await params;
  const { tradesman, via } = await requireTradeAccount(key);
  rateLimit("invoice-file", tradesman.id, 20, 10 * 60_000);
  assertCanSendInvoice(db(), id, tradesman.id);

  let doc: Parameters<typeof setInvoiceDoc>[3];
  if (request.nextUrl.searchParams.get("make") === "1") {
    const data = invoicePdfData(db(), id, tradesman, companyDetails(), Date.now());
    doc = { kind: "made", fileKey: await storeInvoice(await drawInvoice(data), "pdf"), mime: "application/pdf", totalPence: data.totalPence };
  } else {
    doc = { kind: "upload", ...(await receiveInvoice(request)), totalPence: null };
  }
  try {
    const invoice = setInvoiceDoc(db(), id, tradesman, doc, via, Date.now());
    await deleteKeys(uploadsRoot(), takeStaleFiles(db()));
    return json({ invoice: invoiceDTO(invoice) }, { status: 201 });
  } catch (error) {
    // Only if it wasn't kept: a problem clearing the old file mustn't delete the new one.
    if (getInvoice(db(), id)?.doc_key !== doc.fileKey) await deleteKeys(uploadsRoot(), [doc.fileKey]);
    throw error;
  }
});
