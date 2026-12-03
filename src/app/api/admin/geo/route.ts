import { db } from "@/server/app";
import { AppError, badRequest, notFound } from "@/server/errors";
import { lookupPostcode, reverseGeocode } from "@/server/geo";
import { handle, json, requireAdmin } from "@/server/http";

/** `?postcode=M21 9FU` finds a postcode; `?lat=..&lng=..` names the place under a pin. */
export const GET = handle(async (request) => {
  await requireAdmin();
  const q = request.nextUrl.searchParams;
  const now = Date.now();

  const postcode = q.get("postcode");
  if (postcode !== null) {
    const found = await lookupPostcode(db(), postcode, now);
    if (found.ok) return json(found.result);
    if (found.reason === "invalid") throw badRequest("That doesn't look like a UK postcode.");
    if (found.reason === "not_found") throw notFound("We couldn't find that postcode.");
    throw new AppError(503, "lookup_unavailable", "Postcode lookup isn't available right now. Click the map to place the job instead.");
  }

  const lat = Number(q.get("lat"));
  const lng = Number(q.get("lng"));
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw badRequest("Give a postcode or a location.");
  return json({ place: await reverseGeocode(db(), lat, lng, now) });
});
