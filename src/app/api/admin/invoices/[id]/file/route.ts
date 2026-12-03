import { db } from "@/server/app";
import { handle, requireAdmin } from "@/server/http";
import { requireInvoice } from "@/server/invoices";
import { serveInvoice } from "@/server/media-http";

type Ctx = { params: Promise<{ id: string }> };

/** The invoice a tradesman sent, for the admin. */
export const GET = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  return serveInvoice(request, requireInvoice(db(), id));
});
