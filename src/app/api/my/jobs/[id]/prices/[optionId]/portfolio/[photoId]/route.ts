import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, requireCustomer } from "@/server/http";
import { getJob } from "@/server/jobs";
import { servePhoto } from "@/server/media-http";
import { portfolioForPrice } from "@/server/portfolio";

type Ctx = { params: Promise<{ id: string; optionId: string; photoId: string }> };

/** A portfolio photo for one of the prices on a signed-in customer's own job. */
export const GET = handle(async (request, { params }: Ctx) => {
  const account = await requireCustomer();
  const { id, optionId, photoId } = await params;
  const job = getJob(db(), id);
  const key = job && job.customer_account_id === account.id && job.status !== "archived" ? portfolioForPrice(db(), job.id, optionId, photoId) : null;
  if (!key) throw notFound("That photo isn't available.");
  return servePhoto(request, key);
});
