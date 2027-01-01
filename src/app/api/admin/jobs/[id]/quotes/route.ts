import { adminQuoteSchema } from "@/lib/schemas";
import { db, uploadsRoot } from "@/server/app";
import { takeStaleFiles } from "@/server/invoices";
import { deleteKeys } from "@/server/storage";
import { notFound } from "@/server/errors";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { requireJob } from "@/server/jobs";
import { isWonStatus } from "@/lib/categories";
import { assignWinner } from "@/server/pipeline";
import { submitQuote } from "@/server/quotes";
import { getTradesman } from "@/server/tradesmen";

type Ctx = { params: Promise<{ id: string }> };

/** The admin entering a price on a tradesman's behalf, e.g. one they texted over. */
export const POST = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const { tradesmanId, confirmSubcontract, ...input } = await readJson(request, adminQuoteSchema);
  const tradesman = getTradesman(db(), tradesmanId);
  if (!tradesman) throw notFound("That tradesman no longer exists.");
  const job = requireJob(db(), id);
  // Under way or done: this is who is doing it (instead of anybody before), and their price is accepted with it.
  if (isWonStatus(job.status)) {
    const after = assignWinner(db(), id, tradesman, input, Date.now(), confirmSubcontract);
    // The last one's unpaid invoice went, and with it any file they had sent.
    void deleteKeys(uploadsRoot(), takeStaleFiles(db()));
    return json({ id: after.awarded_quote_id }, { status: 201 });
  }
  const quote = submitQuote(db(), { job, tradesman, input, by: "admin" }, Date.now());
  return json({ id: quote.id }, { status: 201 });
});
