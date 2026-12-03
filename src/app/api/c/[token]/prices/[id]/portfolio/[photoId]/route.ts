import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, requireLink } from "@/server/http";
import { linkStatus } from "@/server/links";
import { servePhoto } from "@/server/media-http";
import { portfolioForPrice } from "@/server/portfolio";

type Ctx = { params: Promise<{ token: string; id: string; photoId: string }> };

/** A portfolio photo of whoever one of the prices on this link's job is from. The address is the price's, so it says nothing about whose it is. */
export const GET = handle(async (request, { params }: Ctx) => {
  const { token, id, photoId } = await params;
  const link = requireLink(token);
  const key = linkStatus(link, Date.now()) === "used" && link.job_id ? portfolioForPrice(db(), link.job_id, id, photoId) : null;
  if (!key) throw notFound("That photo isn't available.");
  return servePhoto(request, key);
});
