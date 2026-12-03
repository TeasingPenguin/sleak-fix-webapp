import { reviewSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, readJson, requireCustomer } from "@/server/http";
import { getJob } from "@/server/jobs";
import { leaveReview, reviewSlot } from "@/server/reviews";

type Ctx = { params: Promise<{ id: string }> };

/** A signed-in customer's review of the tradesman who did their job. */
export const POST = handle(async (request, { params }: Ctx) => {
  const account = await requireCustomer();
  const job = getJob(db(), (await params).id);
  if (!job || job.customer_account_id !== account.id) throw notFound("That job isn't available.");
  leaveReview(db(), job, "customer", await readJson(request, reviewSchema), Date.now());
  return json({ review: reviewSlot(db(), job, "customer") }, { status: 201 });
});
