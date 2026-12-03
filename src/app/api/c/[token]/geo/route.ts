import { db } from "@/server/app";
import { AppError, badRequest, notFound } from "@/server/errors";
import { lookupPostcode, reverseGeocode } from "@/server/geo";
import { clientIp, handle, json, rateLimit, requireLink } from "@/server/http";
import { linkStatus, linkUnusable } from "@/server/links";

type Ctx = { params: Promise<{ token: string }> };

/** Postcode lookup for the customer form. Only works while the link can still be used. */
export const GET = handle(async (request, { params }: Ctx) => {
  const { token } = await params;
  const link = requireLink(token);
  const now = Date.now();
  const status = linkStatus(link, now);
  if (status !== "active") throw linkUnusable(status);
  rateLimit("geo", `${link.id}:${clientIp(request)}`, 40, 60_000);

  const q = request.nextUrl.searchParams;
  const postcode = q.get("postcode");
  if (postcode !== null) {
    const found = await lookupPostcode(db(), postcode, now);
    if (found.ok) return json(found.result);
    if (found.reason === "invalid") throw badRequest("That doesn't look like a UK postcode.");
    if (found.reason === "not_found") throw notFound("We couldn't find that postcode. Check it and try again.");
    throw new AppError(503, "lookup_unavailable", "We couldn't look that up just now. Move the pin to the right spot on the map instead.");
  }

  const lat = Number(q.get("lat"));
  const lng = Number(q.get("lng"));
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw badRequest("Give a postcode or a location.");
  return json({ place: await reverseGeocode(db(), lat, lng, now) });
});
