import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, requireCustomer } from "@/server/http";
import { getJob, getMedia } from "@/server/jobs";
import { serveMedia } from "@/server/media-http";

type Ctx = { params: Promise<{ id: string }> };

/**
 * A signed-in customer can see two kinds of file: photos they have uploaded
 * but not yet sent, and the photos on jobs that are on their account.
 */
export const GET = handle(async (request, { params }: Ctx) => {
  const { id } = await params;
  const account = await requireCustomer();
  const media = getMedia(db(), id);
  const pending = media && media.job_id === null && media.account_id === account.id;
  const job = media?.job_id ? getJob(db(), media.job_id) : undefined;
  const onTheirJob = job && job.customer_account_id === account.id && job.status !== "archived";
  if (!media || !(pending || onTheirJob)) throw notFound("That file isn't available.");
  return serveMedia(request, media);
});
