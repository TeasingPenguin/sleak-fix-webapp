import { adminQuoteSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { requireJob } from "@/server/jobs";
import { submitQuote } from "@/server/quotes";
import { getTradesman } from "@/server/tradesmen";

type Ctx = { params: Promise<{ id: string }> };

/** The admin entering a price on a tradesman's behalf, e.g. one they texted over. */
export const POST = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const { tradesmanId, ...input } = await readJson(request, adminQuoteSchema);
  const tradesman = getTradesman(db(), tradesmanId);
  if (!tradesman) throw notFound("That tradesman no longer exists.");
  const quote = submitQuote(db(), { job: requireJob(db(), id), tradesman, input, by: "admin" }, Date.now());
  return json({ id: quote.id }, { status: 201 });
});
