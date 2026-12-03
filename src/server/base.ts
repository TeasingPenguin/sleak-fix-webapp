import "server-only";
import { db } from "./app";
import { badRequest } from "./errors";
import { lookupPostcode } from "./geo";
import type { TradesmanBase } from "./tradesmen";

/**
 * Where a tradesman works from, used to show them how far away each job is.
 * If the lookup service is down the tradesman is still saved, just without distances.
 */
export async function resolveBase(postcode: string, now: number): Promise<TradesmanBase> {
  if (!postcode) return null;
  const found = await lookupPostcode(db(), postcode, now);
  if (found.ok) return { postcode: found.result.postcode, lat: found.result.lat, lng: found.result.lng, label: found.result.areaLabel, town: found.result.town };
  if (found.reason === "not_found") throw badRequest("We couldn't find that postcode.", { basePostcode: "We couldn't find that postcode" });
  return null;
}
