import { createHash } from "node:crypto";
import { normalisePostcode } from "@/lib/format";
import type { PostcodeResult } from "@/lib/types";
import type { Db } from "./db";

const EARTH_RADIUS_MILES = 3958.8;
const METRES_PER_DEGREE_LAT = 111_320;

export function haversineMiles(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** How far, in metres, a tradesman's pin is moved from the real address. */
export const APPROX_MIN_METRES = 180;
export const APPROX_MAX_METRES = 420;

/**
 * Moves a point a few hundred metres in a direction derived from `seed`.
 *
 * Tradesmen see this instead of the real address until a job is theirs. It is
 * deterministic, so the pin doesn't wander between requests (which would let
 * someone average it back to the true spot), and salted with the server secret,
 * so the offset can't be worked out from the job id.
 */
export function approximate(lat: number, lng: number, seed: string): { lat: number; lng: number } {
  const hash = createHash("sha256").update(seed).digest();
  const angle = (hash.readUInt32BE(0) / 0xffffffff) * 2 * Math.PI;
  const distance = APPROX_MIN_METRES + (hash.readUInt32BE(4) / 0xffffffff) * (APPROX_MAX_METRES - APPROX_MIN_METRES);
  const dLat = (Math.cos(angle) * distance) / METRES_PER_DEGREE_LAT;
  const dLng = (Math.sin(angle) * distance) / (METRES_PER_DEGREE_LAT * Math.cos((lat * Math.PI) / 180));
  return { lat: round6(lat + dLat), lng: round6(lng + dLng) };
}

export function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/* ------------------------------ where a tradesman is ------------------------------ */

export type Whereabouts = {
  /** The town to file them under first. Blank when nothing is known. */
  town: string;
  /** Every town they could be looked for under. */
  towns: string[];
  /** Where they go on the admin's map, and what put them there. */
  where: { lat: number; lng: number; from: "google" | "base" } | null;
};

/**
 * Where a tradesman is, for the admin's map and for finding them by town.
 * Their Google listing's address is used when it is known, because that is
 * where their customers think they are; otherwise the postcode they gave as
 * their base. The two can be in different towns, and they are looked for
 * under both.
 */
export function whereabouts(
  base: { base_lat: number | null; base_lng: number | null; base_town: string },
  listing?: { lat: number | null; lng: number | null; town: string } | null,
): Whereabouts {
  const towns = [...new Set([listing?.town ?? "", base.base_town].map((t) => t.trim()).filter(Boolean))];
  const where =
    listing && listing.lat !== null && listing.lng !== null
      ? { lat: listing.lat, lng: listing.lng, from: "google" as const }
      : base.base_lat !== null && base.base_lng !== null
        ? { lat: base.base_lat, lng: base.base_lng, from: "base" as const }
        : null;
  // The town that goes with wherever the pin is, when there is one.
  const town = (where?.from === "base" ? base.base_town.trim() : "") || towns[0] || "";
  return { town, towns, where };
}

/* --------------------------- postcode lookups --------------------------- */

type PostcodesIoResult = {
  postcode: string;
  outcode: string;
  latitude: number | null;
  longitude: number | null;
  admin_district: string | null;
  admin_ward: string | null;
  region: string | null;
  bua: string | null;
  country: string | null;
};

/**
 * Turns postcodes.io's administrative names into what a person would call the
 * place: a town, and "Neighbourhood, Town" for the pin's label.
 */
export function describePlace(r: Pick<PostcodesIoResult, "admin_district" | "admin_ward" | "region" | "bua">): {
  town: string;
  areaLabel: string;
} {
  // Built-up areas read like "Bootle (Sefton)"; London's are just the borough.
  const builtUp = r.bua?.replace(/\s*\(.*\)\s*$/, "").trim() || "";
  const town = r.region === "London" ? "London" : builtUp || r.admin_district || "";
  const ward = r.admin_ward?.trim() || "";
  const areaLabel = ward && ward !== town ? (town ? `${ward}, ${town}` : ward) : town;
  return { town, areaLabel };
}

const LOOKUP_TIMEOUT_MS = 4500;
const CACHE_DAYS = 90;

/** The lookup service. Overridable so the end-to-end tests can point at a local stand-in. */
const lookupBase = () => (process.env.POSTCODES_API_URL || "https://api.postcodes.io").replace(/\/+$/, "");

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

function cacheGet<T>(db: Db, key: string, now: number): T | undefined {
  const row = db.prepare("SELECT value, created_at FROM geo_cache WHERE key = ?").get(key) as
    | { value: string; created_at: number }
    | undefined;
  if (!row || now - row.created_at > CACHE_DAYS * 86_400_000) return undefined;
  return JSON.parse(row.value) as T;
}

function cachePut(db: Db, key: string, value: unknown, now: number): void {
  db.prepare("INSERT OR REPLACE INTO geo_cache (key, value, created_at) VALUES (?, ?, ?)").run(key, JSON.stringify(value), now);
}

function toResult(r: PostcodesIoResult): PostcodeResult | null {
  if (r.latitude == null || r.longitude == null) return null;
  return {
    postcode: r.postcode,
    outcode: r.outcode,
    lat: r.latitude,
    lng: r.longitude,
    ...describePlace(r),
  };
}

export type LookupOutcome = { ok: true; result: PostcodeResult } | { ok: false; reason: "invalid" | "not_found" | "unavailable" };

/**
 * Finds where a UK postcode is, using the free postcodes.io service. Results
 * are cached, including "no such postcode", so repeat lookups cost nothing.
 * If the service can't be reached the caller gets `unavailable` and should let
 * the user drop the pin by hand instead.
 */
export async function lookupPostcode(db: Db, input: string, now: number, fetcher: Fetcher = fetch): Promise<LookupOutcome> {
  const postcode = normalisePostcode(input);
  if (!postcode) return { ok: false, reason: "invalid" };

  const key = `pc:${postcode}`;
  const cached = cacheGet<PostcodeResult | null>(db, key, now);
  if (cached !== undefined) return cached ? { ok: true, result: cached } : { ok: false, reason: "not_found" };

  try {
    const res = await fetcher(`${lookupBase()}/postcodes/${encodeURIComponent(postcode)}`, {
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
      headers: { accept: "application/json" },
    });
    if (res.status === 404) {
      cachePut(db, key, null, now);
      return { ok: false, reason: "not_found" };
    }
    if (!res.ok) return { ok: false, reason: "unavailable" };
    const body = (await res.json()) as { result?: PostcodesIoResult };
    const result = body.result ? toResult(body.result) : null;
    if (!result) {
      cachePut(db, key, null, now);
      return { ok: false, reason: "not_found" };
    }
    cachePut(db, key, result, now);
    return { ok: true, result };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

/** The nearest postcode to a point, used when the admin places a job by clicking the map. */
export async function reverseGeocode(db: Db, lat: number, lng: number, now: number, fetcher: Fetcher = fetch): Promise<PostcodeResult | null> {
  // ~100m buckets: enough for labelling, and it makes the cache useful.
  const key = `rg:${lat.toFixed(3)},${lng.toFixed(3)}`;
  const cached = cacheGet<PostcodeResult | null>(db, key, now);
  if (cached !== undefined) return cached;

  try {
    const url = `${lookupBase()}/postcodes?lon=${lng}&lat=${lat}&limit=1&radius=2000`;
    const res = await fetcher(url, { signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS), headers: { accept: "application/json" } });
    if (!res.ok) return null;
    const body = (await res.json()) as { result?: PostcodesIoResult[] | null };
    const first = body.result?.[0];
    const result = first ? toResult(first) : null;
    cachePut(db, key, result, now);
    return result;
  } catch {
    return null;
  }
}
