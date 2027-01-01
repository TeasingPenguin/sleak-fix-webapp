import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, requireTradeAccess } from "@/server/http";
import { getJob } from "@/server/jobs";
import { quoteFor } from "@/server/quotes";
import { calendarResponse } from "@/server/visits";

type Ctx = { params: Promise<{ key: string; id: string }> };

/** The booked visit as a calendar file, for the tradesman who has the job and nobody else: it has the address in it. */
export const GET = handle(async (_request, { params }: Ctx) => {
  const { key, id } = await params;
  const { tradesman } = await requireTradeAccess(key);
  const job = getJob(db(), id);
  const quote = job ? quoteFor(db(), job.id, tradesman.id) : undefined;
  if (!job || !quote || quote.status !== "accepted" || job.awarded_quote_id !== quote.id) throw notFound("That job isn't available.");
  return calendarResponse(job, "tradesman", db());
});
