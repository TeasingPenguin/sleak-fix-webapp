import { db } from "@/server/app";
import { handle, requireLink } from "@/server/http";
import { linkStatus } from "@/server/links";
import { servePricePhoto } from "@/server/media-http";
import { photoForPrice } from "@/server/proofs";

type Ctx = { params: Promise<{ token: string; id: string }> };

/**
 * The photo that goes with one of the prices on this link's job. Its address
 * is the price's, not the tradesman's, so it says nothing about whose it is.
 * Until the price is accepted, what comes back is a blurred copy.
 */
export const GET = handle(async (request, { params }: Ctx) => {
  const { token, id } = await params;
  const link = requireLink(token);
  return servePricePhoto(request, linkStatus(link, Date.now()) === "used" && link.job_id ? photoForPrice(db(), link.job_id, id) : null);
});
