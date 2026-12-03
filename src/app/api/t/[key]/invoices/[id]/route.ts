import { invoiceRefSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, readJson, requireTradeAccount } from "@/server/http";
import { getInvoice, invoiceDTO, updateInvoice } from "@/server/invoices";

type Ctx = { params: Promise<{ key: string; id: string }> };

/** A tradesman adding their own invoice number to one of their invoices. Nothing else on it is theirs to change. */
export const PATCH = handle(async (request, { params }: Ctx) => {
  const { key, id } = await params;
  const { tradesman } = await requireTradeAccount(key);
  const invoice = getInvoice(db(), id);
  // Somebody else's invoice is reported exactly like one that doesn't exist.
  if (!invoice || invoice.tradesman_id !== tradesman.id) throw notFound("That invoice isn't available.");
  const { supplierRef } = await readJson(request, invoiceRefSchema);
  return json({ invoice: invoiceDTO(updateInvoice(db(), id, { supplierRef }, Date.now())) });
});
