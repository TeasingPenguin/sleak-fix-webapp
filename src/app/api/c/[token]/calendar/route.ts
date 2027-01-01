import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, requireLink } from "@/server/http";
import { getJob } from "@/server/jobs";
import { linkStatus } from "@/server/links";
import { calendarResponse } from "@/server/visits";

type Ctx = { params: Promise<{ token: string }> };

/** The booked visit as a calendar file, for the customer whose link this is. */
export const GET = handle(async (_request, { params }: Ctx) => {
  const { token } = await params;
  const link = requireLink(token);
  const job = linkStatus(link, Date.now()) === "used" && link.job_id ? getJob(db(), link.job_id) : undefined;
  if (!job) throw notFound("This link isn't valid.");
  return calendarResponse(job, "customer", db());
});
