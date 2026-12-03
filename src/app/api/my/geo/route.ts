import { db } from "@/server/app";
import { AppError, badRequest, notFound } from "@/server/errors";
import { lookupPostcode, reverseGeocode } from "@/server/geo";
import { handle, json, rateLimit, requireCustomer } from "@/server/http";

/** Postcode lookup for the job form of a signed-in customer. */
export const GET = handle(async (request) => {
  const account = await requireCustomer();
  rateLimit("geo", account.id, 40, 60_000);
  const now = Date.now();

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
