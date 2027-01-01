import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, requireCustomer } from "@/server/http";
import { getJob } from "@/server/jobs";
import { calendarResponse } from "@/server/visits";

type Ctx = { params: Promise<{ id: string }> };

/** The booked visit on a signed-in customer's own job, as a calendar file. */
export const GET = handle(async (_request, { params }: Ctx) => {
  const account = await requireCustomer();
  const { id } = await params;
  const job = getJob(db(), id);
  if (!job || job.customer_account_id !== account.id) throw notFound("That job isn't available.");
  return calendarResponse(job, "customer", db());
});
