import { reviewSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, readJson, requireLink } from "@/server/http";
import { getJob } from "@/server/jobs";
import { linkStatus } from "@/server/links";
import { leaveReview, reviewSlot } from "@/server/reviews";

type Ctx = { params: Promise<{ token: string }> };

/** The customer's review of the tradesman who did their job, once it's finished. */
export const POST = handle(async (request, { params }: Ctx) => {
  const link = requireLink((await params).token);
  const job = linkStatus(link, Date.now()) === "used" && link.job_id ? getJob(db(), link.job_id) : null;
  if (!job) throw notFound("That job isn't available.");
  leaveReview(db(), job, "customer", await readJson(request, reviewSchema), Date.now());
  return json({ review: reviewSlot(db(), job, "customer") }, { status: 201 });
});
