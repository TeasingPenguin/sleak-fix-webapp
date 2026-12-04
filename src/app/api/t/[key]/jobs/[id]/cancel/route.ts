import { db } from "@/server/app";
import { tradeAgreesToCancel } from "@/server/cancels";
import { notFound } from "@/server/errors";
import { handle, json, requireTradeAccess } from "@/server/http";
import { getJob } from "@/server/jobs";
import { canTradesmanSee } from "@/server/views";

type Ctx = { params: Promise<{ key: string; id: string }> };

/** The tradesman agrees to the customer's request to cancel, which cancels the job. The admin decides on the admin's own screen. */
export const POST = handle(async (_request, { params }: Ctx) => {
  const { key, id } = await params;
  const { tradesman, via } = await requireTradeAccess(key);
  const job = getJob(db(), id);
  if (!job || !canTradesmanSee(db(), tradesman.id, job)) throw notFound("That job isn't available.");
  if (via === "admin") throw notFound("Only the tradesman can agree. Decide on the job itself instead.");
  tradeAgreesToCancel(db(), job.id, tradesman.id, Date.now());
  return json({ ok: true });
});
