import { db } from "@/server/app";
import { handle, requireCustomer } from "@/server/http";
import { getJob } from "@/server/jobs";
import { servePricePhoto } from "@/server/media-http";
import { photoForPrice } from "@/server/proofs";

type Ctx = { params: Promise<{ id: string; optionId: string }> };

/** The photo that goes with one of the prices on a signed-in customer's own job: a blurred copy until the price is accepted. */
export const GET = handle(async (request, { params }: Ctx) => {
  const account = await requireCustomer();
  const { id, optionId } = await params;
  const job = getJob(db(), id);
  return servePricePhoto(request, job && job.customer_account_id === account.id && job.status !== "archived" ? photoForPrice(db(), job.id, optionId) : null);
});
