import { invoicePatchSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { deleteInvoice, invoiceDTO, payInvoice, unpayInvoice, updateInvoice } from "@/server/invoices";
import { toPayment } from "@/server/pipeline";

type Ctx = { params: Promise<{ id: string }> };

/** Records a payment, undoes one, or corrects an invoice's figures. */
export const PATCH = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const body = await readJson(request, invoicePatchSchema);
  const now = Date.now();
  if (body.action === "pay") return json({ invoice: invoiceDTO(payInvoice(db(), id, toPayment(body.payment, now), now)) });
  if (body.action === "unpay") return json({ invoice: invoiceDTO(unpayInvoice(db(), id, now)) });
  const { amountPence, vatMode, note, supplierRef } = body;
  return json({ invoice: invoiceDTO(updateInvoice(db(), id, { amountPence, vatMode, note, supplierRef }, now)) });
});

export const DELETE = handle(async (_request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  deleteInvoice(db(), id, Date.now());
  return json({ ok: true });
});
