import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, requireCustomer } from "@/server/http";
import { getJob } from "@/server/jobs";
import { tradesmanForPrice, tradesmanReviews, tradesmanSummary } from "@/server/reviews";

type Ctx = { params: Promise<{ id: string; optionId: string }> };

/** The reviews of whoever one of the prices on a signed-in customer's own job is from. */
export const GET = handle(async (_request, { params }: Ctx) => {
  const account = await requireCustomer();
  const { id, optionId } = await params;
  const job = getJob(db(), id);
  const who = job && job.customer_account_id === account.id && job.status !== "archived" ? tradesmanForPrice(db(), job.id, optionId) : null;
  if (!who) throw notFound("Those reviews aren't available.");
  return json({ about: "tradesman", summary: tradesmanSummary(db(), who), reviews: tradesmanReviews(db(), who) });
});
