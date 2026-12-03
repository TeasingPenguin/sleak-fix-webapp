import { db } from "@/server/app";
import { conflict } from "@/server/errors";
import { handle, json, requireAdmin } from "@/server/http";
import { ensureInvoice, invoiceDTO } from "@/server/invoices";
import { requireJob } from "@/server/jobs";

type Ctx = { params: Promise<{ id: string }> };

/** Raises the invoice for a finished job by hand, for when it was deleted or the job was finished before it had a winner. */
export const POST = handle(async (_request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const job = requireJob(db(), id);
  if (job.status !== "completed") throw conflict("Mark the job complete first.");
  const invoice = ensureInvoice(db(), job, Date.now(), "admin");
  if (!invoice) throw conflict("Nobody has been awarded this job, so there's nobody to invoice for it.");
  return json({ invoice: invoiceDTO(invoice) }, { status: 201 });
});
