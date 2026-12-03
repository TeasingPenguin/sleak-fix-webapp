import { progressSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { forbidden, notFound } from "@/server/errors";
import { handle, json, readJson, requireTradeAccess, signerOf } from "@/server/http";
import { getJob } from "@/server/jobs";
import { closeOpenCard } from "@/server/payments";
import { agreeToJob, confirmJob, finishJob, handBackJob } from "@/server/pipeline";
import { canTradesmanSee } from "@/server/views";
import { submitWork } from "@/server/workphotos";

type Ctx = { params: Promise<{ key: string; id: string }> };

/**
 * What the tradesman who has a job does with it: confirm they'll take it
 * (with the boxes ticked), tick them later if it was booked in for them, hand
 * it back, or say it's finished. Works with a PIN or an account, and for the
 * admin acting on their behalf, who can do everything but tick the boxes.
 */
export const POST = handle(async (request, { params }: Ctx) => {
  const { key, id } = await params;
  const { tradesman, via, access } = await requireTradeAccess(key);
  const job = getJob(db(), id);
  if (!job || !canTradesmanSee(db(), tradesman.id, job)) throw notFound("That job isn't available.");

  const { action, agree } = await readJson(request, progressSchema);
  const now = Date.now();
  const signed = { ticked: agree ?? [], signer: signerOf(request, access === "account" ? "account" : "pin") };

  if (action === "agree") {
    if (via === "admin") throw forbidden("Only the tradesman can tick these. They'll be asked when they next open the job.");
    return json({ status: agreeToJob(db(), job, tradesman, signed, now).status });
  }
  if (action === "submit_work") {
    submitWork(db(), job, tradesman, via, now);
    return json({ status: job.status });
  }
  if (action === "confirm") return json({ status: confirmJob(db(), job, tradesman, via, now, signed).status });
  if (action === "finish") return json({ status: finishJob(db(), job, tradesman, via, now).status });

  const moved = handBackJob(db(), job, tradesman, via, now);
  // Handed back, there is nothing for the customer to pay: any card payment they had begun is closed.
  await closeOpenCard(db(), job.id, { now });
  return json({ status: moved.status });
});
