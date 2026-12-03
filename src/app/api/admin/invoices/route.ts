import { db, uploadsRoot } from "@/server/app";
import { handle, json, requireAdmin } from "@/server/http";
import { invoiceSums, listInvoices, takeStaleFiles } from "@/server/invoices";
import { deleteKeys } from "@/server/storage";

export const GET = handle(async () => {
  await requireAdmin();
  const invoices = listInvoices(db());
  void deleteKeys(uploadsRoot(), takeStaleFiles(db()));
  return json({ invoices, ...invoiceSums(invoices), now: Date.now() });
});
