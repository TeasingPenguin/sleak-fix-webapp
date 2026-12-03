import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, requireTradeAccess } from "@/server/http";
import { getJob } from "@/server/jobs";
import { customerReviews, customerSummary } from "@/server/reviews";
import { canTradesmanSee } from "@/server/views";

type Ctx = { params: Promise<{ key: string; id: string }> };

/** How other tradesmen rated the customer on a job this tradesman can see. Never who the customer is, or who wrote them. */
export const GET = handle(async (_request, { params }: Ctx) => {
  const { key, id } = await params;
  const { tradesman } = await requireTradeAccess(key);
  const job = getJob(db(), id);
  if (!job || !canTradesmanSee(db(), tradesman.id, job)) throw notFound("That job isn't available.");
  return json({ about: "customer", summary: customerSummary(db(), job), reviews: customerReviews(db(), job) });
});
