import { reviewSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, readJson, requireTradeAccess } from "@/server/http";
import { getJob } from "@/server/jobs";
import { leaveReview, reviewSlot } from "@/server/reviews";
import { canTradesmanSee } from "@/server/views";

type Ctx = { params: Promise<{ key: string; id: string }> };

/** The tradesman's review of the customer on a job that was theirs. The admin can't leave one for them. */
export const POST = handle(async (request, { params }: Ctx) => {
  const { key, id } = await params;
  const { tradesman, via } = await requireTradeAccess(key);
  const job = getJob(db(), id);
  if (!job || !canTradesmanSee(db(), tradesman.id, job)) throw notFound("That job isn't available.");
  if (via === "admin") throw notFound("Only the tradesman can review the customer.");
  leaveReview(db(), job, "tradesman", await readJson(request, reviewSchema), Date.now(), tradesman.id);
  return json({ review: reviewSlot(db(), job, "tradesman", tradesman.id) }, { status: 201 });
});
