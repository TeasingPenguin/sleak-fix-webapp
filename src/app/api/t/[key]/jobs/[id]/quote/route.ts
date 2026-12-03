import { quoteSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, readJson, requireTradeAccess } from "@/server/http";
import { getJob } from "@/server/jobs";
import { submitQuote, withdrawQuote } from "@/server/quotes";
import { canTradesmanSee } from "@/server/views";

type Ctx = { params: Promise<{ key: string; id: string }> };

async function resolve(params: Ctx["params"]) {
  const { key, id } = await params;
  const { tradesman, via } = await requireTradeAccess(key);
  const job = getJob(db(), id);
  // A job this tradesman isn't allowed to see is reported exactly like one that doesn't exist.
  if (!job || !canTradesmanSee(db(), tradesman.id, job)) throw notFound("That job isn't available.");
  return { tradesman, via, job };
}

/** Send or revise this tradesman's price. The tradesman is always the one the link belongs to. */
export const PUT = handle(async (request, { params }: Ctx) => {
  const { tradesman, via, job } = await resolve(params);
  const input = await readJson(request, quoteSchema);
  const quote = submitQuote(db(), { job, tradesman, input, by: via }, Date.now());
  return json({ id: quote.id, revision: quote.revision });
});

export const DELETE = handle(async (_request, { params }: Ctx) => {
  const { tradesman, via, job } = await resolve(params);
  withdrawQuote(db(), job, tradesman, via, Date.now());
  return json({ ok: true });
});
