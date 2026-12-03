import { startSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { conflict, notFound } from "@/server/errors";
import { handle, json, rateLimit, readJson, requireTradeAccess } from "@/server/http";
import { getJob } from "@/server/jobs";
import { quoteFor } from "@/server/quotes";
import { agreeStart, suggestStart } from "@/server/startdate";
import { canTradesmanSee } from "@/server/views";

type Ctx = { params: Promise<{ key: string; id: string }> };

/** The tradesman who has a job (or the admin for them) suggesting a day and time to arrive, or agreeing to the customer's. */
export const POST = handle(async (request, { params }: Ctx) => {
  const { key, id } = await params;
  const { tradesman, via } = await requireTradeAccess(key);
  rateLimit("start-date", `t:${tradesman.id}`, 20, 10 * 60_000);
  const job = getJob(db(), id);
  if (!job || !canTradesmanSee(db(), tradesman.id, job)) throw notFound("That job isn't available.");
  const { action, startOn, startTime } = await readJson(request, startSchema);
  // Looked up again after the body has arrived: the job may have gone to somebody else meanwhile.
  const quote = quoteFor(db(), id, tradesman.id);
  if (!quote || quote.status !== "accepted" || getJob(db(), id)?.awarded_quote_id !== quote.id) throw conflict("This job isn't yours.", "not_yours");
  (action === "agree" ? agreeStart : suggestStart)(db(), id, "tradesman", { day: startOn, time: startTime }, Date.now(), via);
  return json({ ok: true });
});
