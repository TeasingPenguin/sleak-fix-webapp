import type { Found, LinkKind } from "@/lib/types";
import { rateTake } from "./guard";

/**
 * Finding a tradesman's Google listing, Facebook page or company, so they can
 * point at the real thing instead of typing figures in.
 *
 * Each one goes to the service that owns the information, with a key from
 * `.env.local`:
 *
 * - Google: the Places API (`GOOGLE_PLACES_API_KEY`).
 * - Companies House: its public data API (`COMPANIES_HOUSE_API_KEY`, free).
 * - Facebook: the Graph API (`FACEBOOK_APP_TOKEN`), which Meta only lets an
 *   app use for other people's Pages once it has passed their review.
 *
 * Without a key there is nothing to search, so what was typed is offered back
 * as the one choice: read as a link or a company number when it is one, and
 * otherwise kept as a name. Nobody has to know their own link or number. It
 * is then the admin who finds the real thing and fills in the figures.
 *
 * Nothing a browser sends is trusted for the figures: a pick is only an id,
 * and the stars, the count and the date are read again from the service here.
 */

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
type Env = Record<string, string | undefined>;

const TIMEOUT_MS = 6000;
const RESULTS = 6;
/**
 * The most requests that go out to any one service in a day, whoever is
 * asking. Google charges for each one that reads a rating, so however the
 * search box is leaned on, the bill has a ceiling. Past it, lookups say they
 * are unavailable until the day has turned, and the admin can still type
 * figures in by hand.
 */
export const LOOKUPS_A_DAY = 500;
const set = (value: string | undefined): string => value?.trim() ?? "";
const base = (value: string | undefined, fallback: string): string => (set(value) || fallback).replace(/\/+$/, "");

const key = {
  google: (env: Env) => set(env.GOOGLE_PLACES_API_KEY),
  company: (env: Env) => set(env.COMPANIES_HOUSE_API_KEY),
  facebook: (env: Env) => set(env.FACEBOOK_APP_TOKEN),
  // Yell has nothing to look a business up with, so it is always typed in.
  yell: () => "",
};

/** Whether a kind can really be searched, as opposed to typed in for the admin to check. */
export function canSearch(kind: LinkKind, env: Env = process.env): boolean {
  return key[kind](env) !== "";
}

export class LookupFailed extends Error {}

async function getJson(fetcher: Fetcher, url: string, init: RequestInit, service: string): Promise<unknown | null> {
  // Counted before it is sent, like every other limit here.
  if (!rateTake("lookups-out", service, LOOKUPS_A_DAY, 24 * 60 * 60_000)) {
    console.warn(`[lookups] ${service} has had its ${LOOKUPS_A_DAY} requests for today. Not asking again until the day has turned.`);
    throw new LookupFailed(`${service} has been asked enough for one day.`);
  }
  let response: Response;
  try {
    response = await fetcher(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new LookupFailed(`${service} didn't answer.`);
  }
  if (response.status === 404) return null;
  if (!response.ok) {
    // Their words go in the server's log. The person searching is only told it didn't work.
    console.error(`[lookups] ${service} answered ${response.status}: ${(await response.text().catch(() => "")).slice(0, 300)}`);
    throw new LookupFailed(`${service} couldn't be searched just now.`);
  }
  return response.json().catch(() => null);
}

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const rating = (value: unknown): number | null => (typeof value === "number" && value >= 0 && value <= 5 ? Math.round(value * 10) / 10 : null);
const count = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : null);
const isoDay = (value: unknown): string | null => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);
/** A latitude or longitude that is at least on the planet, to six places. */
const degrees = (value: unknown, limit: number): number | null => (typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit ? Math.round(value * 1e6) / 1e6 : null);
/** Both halves of a position, or neither. */
const position = (lat: number | null, lng: number | null) => (lat !== null && lng !== null ? { lat, lng } : { lat: null, lng: null });

/* ----------------------------------- Google ----------------------------------- */

// Where a listing is costs nothing extra to ask for: the stars already put the request in Google's dearest band.
const PLACE_FIELDS = ["id", "displayName", "formattedAddress", "rating", "userRatingCount", "googleMapsUri", "location", "addressComponents"];
const PLACE_ID = /^[A-Za-z0-9_-]{10,300}$/;

type Place = {
  id?: unknown;
  displayName?: { text?: unknown };
  formattedAddress?: unknown;
  rating?: unknown;
  userRatingCount?: unknown;
  googleMapsUri?: unknown;
  location?: { latitude?: unknown; longitude?: unknown };
  addressComponents?: { longText?: unknown; types?: unknown }[];
};

/** The town in an address as Google breaks it down. In Britain that is the "postal town"; elsewhere the nearest thing to it. */
function placeTown(parts: Place["addressComponents"]): string {
  if (!Array.isArray(parts)) return "";
  for (const wanted of ["postal_town", "locality", "administrative_area_level_2"]) {
    const part = parts.find((p) => Array.isArray(p?.types) && p.types.includes(wanted));
    const name = text(part?.longText);
    if (name) return name.slice(0, 80);
  }
  return "";
}

function fromPlace(place: Place): Found | null {
  const id = text(place.id);
  if (!PLACE_ID.test(id)) return null;
  return {
    id,
    name: text(place.displayName?.text),
    detail: text(place.formattedAddress),
    url: text(place.googleMapsUri),
    status: "",
    rating: rating(place.rating),
    reviewCount: count(place.userRatingCount),
    foundedOn: null,
    typed: false,
    ...position(degrees(place.location?.latitude, 90), degrees(place.location?.longitude, 180)),
    town: placeTown(place.addressComponents),
  };
}

async function googleSearch(query: string, env: Env, fetcher: Fetcher): Promise<Found[]> {
  const body = await getJson(
    fetcher,
    `${base(env.GOOGLE_PLACES_API_URL, "https://places.googleapis.com")}/v1/places:searchText`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key.google(env), "x-goog-fieldmask": PLACE_FIELDS.map((f) => `places.${f}`).join(",") },
      // Most tradesmen have no shop, only an area they cover. Google leaves those out unless asked, and then nothing comes up for them.
      body: JSON.stringify({ textQuery: query, regionCode: "GB", languageCode: "en-GB", pageSize: RESULTS, includePureServiceAreaBusinesses: true }),
    },
    "Google",
  );
  const places = (body as { places?: Place[] } | null)?.places;
  return Array.isArray(places) ? places.flatMap((p) => fromPlace(p) ?? []).slice(0, RESULTS) : [];
}

async function googleOne(id: string, env: Env, fetcher: Fetcher): Promise<Found | null> {
  if (!PLACE_ID.test(id)) return null;
  const body = await getJson(fetcher, `${base(env.GOOGLE_PLACES_API_URL, "https://places.googleapis.com")}/v1/places/${encodeURIComponent(id)}`, { headers: { "x-goog-api-key": key.google(env), "x-goog-fieldmask": PLACE_FIELDS.join(",") } }, "Google");
  return body ? fromPlace(body as Place) : null;
}

/** A business near a job, with the phone number on its listing. */
export type NearbyTrade = { placeId: string; name: string; address: string; kind: string; phone: string; rating: number | null; reviewCount: number | null; lat: number; lng: number };

/** Up to sixty businesses Google has for `query` around a point, for texting local trades (`outreach.ts`). */
export async function tradesNear(query: string, near: { lat: number; lng: number }, env: Env = process.env, fetcher: Fetcher = fetch): Promise<NearbyTrade[]> {
  const fields = ["id", "displayName", "formattedAddress", "primaryTypeDisplayName", "nationalPhoneNumber", "rating", "userRatingCount", "location", "businessStatus"];
  const found: NearbyTrade[] = [];
  let pageToken = "";
  for (let page = 0; page < 3; page++) {
    const body = (await getJson(
      fetcher,
      `${base(env.GOOGLE_PLACES_API_URL, "https://places.googleapis.com")}/v1/places:searchText`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": key.google(env), "x-goog-fieldmask": [...fields.map((f) => `places.${f}`), "nextPageToken"].join(",") },
        body: JSON.stringify({ textQuery: query, regionCode: "GB", languageCode: "en-GB", pageSize: 20, locationBias: { circle: { center: { latitude: near.lat, longitude: near.lng }, radius: 25_000 } }, ...(pageToken ? { pageToken } : {}) }),
      },
      "Google",
    )) as { places?: (Place & { nationalPhoneNumber?: unknown; businessStatus?: unknown; primaryTypeDisplayName?: { text?: unknown } })[]; nextPageToken?: unknown } | null;
    for (const place of Array.isArray(body?.places) ? body.places : []) {
      const listing = fromPlace(place);
      if (!listing || listing.lat == null || listing.lng == null || (place.businessStatus !== undefined && place.businessStatus !== "OPERATIONAL")) continue;
      found.push({ placeId: listing.id, name: listing.name.slice(0, 100), address: listing.detail, kind: text(place.primaryTypeDisplayName?.text), phone: text(place.nationalPhoneNumber), rating: listing.rating, reviewCount: listing.reviewCount, lat: listing.lat, lng: listing.lng });
    }
    pageToken = text(body?.nextPageToken);
    if (!pageToken) break;
  }
  return found;
}

/* ----------------------------- a pasted Google link ----------------------------- */

/** Only Google's own short-link and search hosts are ever followed. */
const GOOGLE_HOST = /^(share\.google|maps\.app\.goo\.gl|goo\.gl|g\.page|g\.co|(www\.|maps\.)?google\.(com|co\.uk))$/i;
const HOPS = 4;

/** What a Google address says about the listing it points at: its name, and its `cid` when it has one. */
function readGoogleAddress(url: URL): { name: string; cid: string } | null {
  const cid = /^\d{5,25}$/.test(url.searchParams.get("cid") ?? "") ? url.searchParams.get("cid")! : "";
  const place = /^\/maps\/place\/([^/@]{2,200})/.exec(url.pathname);
  const name = place ? decodeURIComponent(place[1].replace(/\+/g, " ")) : url.pathname === "/search" || url.pathname === "/maps" ? (url.searchParams.get("q") ?? "") : "";
  const tidy = name.replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  return tidy.length >= 2 || cid ? { name: tidy, cid } : null;
}

/**
 * A share link pasted into the search box (`share.google/…`, `maps.app.goo.gl/…`),
 * followed through Google's own redirects, never anywhere else, until it says
 * which business it is. Only the name is taken from it: the listing itself,
 * and its figures, still come from the Places API.
 */
export async function nameFromGoogleLink(input: string, fetcher: Fetcher = fetch): Promise<{ name: string; cid: string } | null> {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  for (let hop = 0; hop <= HOPS; hop++) {
    if (url.protocol !== "https:" || !GOOGLE_HOST.test(url.hostname)) return null;
    const read = readGoogleAddress(url);
    if (read?.name) return read;
    if (hop === HOPS) return null;
    if (!rateTake("lookups-out", "Google links", LOOKUPS_A_DAY, 24 * 60 * 60_000)) throw new LookupFailed("Google has been asked enough for one day.");
    let response: Response;
    try {
      response = await fetcher(url.href, { redirect: "manual", headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new LookupFailed("Google didn't answer.");
    }
    const next = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
    if (!next) return read;
    url = new URL(next, url);
  }
  return null;
}

/* ------------------------------- Companies House ------------------------------- */

/** `1234567` → `01234567`; `sc123456` → `SC123456`. Null when it isn't shaped like a company number. */
export function companyNumber(input: string): string | null {
  const tidy = input.replace(/\s+/g, "").toUpperCase();
  if (/^\d{1,8}$/.test(tidy)) return tidy.padStart(8, "0");
  return /^[A-Z]{2}\d{6}$/.test(tidy) || /^[A-Z]{2}\d{5}[A-Z]$/.test(tidy) ? tidy : null;
}

const companyUrl = (number: string) => `https://find-and-update.company-information.service.gov.uk/company/${number}`;
const companyAuth = (env: Env) => ({ authorization: `Basic ${Buffer.from(`${key.company(env)}:`).toString("base64")}` });

type Company = { company_number?: unknown; title?: unknown; company_name?: unknown; company_status?: unknown; date_of_creation?: unknown; address_snippet?: unknown; registered_office_address?: Record<string, unknown> };

function fromCompany(company: Company): Found | null {
  const number = companyNumber(text(company.company_number));
  if (!number) return null;
  const office = company.registered_office_address;
  const address = text(company.address_snippet) || (office ? [office.address_line_1, office.locality, office.postal_code].map(text).filter(Boolean).join(", ") : "");
  // A registered office is very often an accountant's, so it is never used to say where the tradesman is.
  return { id: number, name: text(company.title) || text(company.company_name), detail: address, url: companyUrl(number), status: text(company.company_status).toLowerCase(), rating: null, reviewCount: null, foundedOn: isoDay(company.date_of_creation), typed: false };
}

async function companyOne(id: string, env: Env, fetcher: Fetcher): Promise<Found | null> {
  const number = companyNumber(id);
  if (!number) return null;
  const body = await getJson(fetcher, `${base(env.COMPANIES_HOUSE_API_URL, "https://api.company-information.service.gov.uk")}/company/${number}`, { headers: companyAuth(env) }, "Companies House");
  return body ? fromCompany(body as Company) : null;
}

async function companySearch(query: string, env: Env, fetcher: Fetcher): Promise<Found[]> {
  // A number typed in is looked up as itself: that is the one they mean.
  const number = companyNumber(query);
  if (number) {
    const exact = await companyOne(number, env, fetcher);
    if (exact) return [exact];
  }
  const body = await getJson(
    fetcher,
    `${base(env.COMPANIES_HOUSE_API_URL, "https://api.company-information.service.gov.uk")}/search/companies?q=${encodeURIComponent(query)}&items_per_page=${RESULTS}`,
    { headers: companyAuth(env) },
    "Companies House",
  );
  const items = (body as { items?: Company[] } | null)?.items;
  return Array.isArray(items) ? items.flatMap((c) => fromCompany(c) ?? []).slice(0, RESULTS) : [];
}

/* ---------------------------------- Facebook ---------------------------------- */

/**
 * The name a Page goes by in its address: `facebook.com/hartleyplumbing`,
 * `fb.com/hartleyplumbing/`, `facebook.com/profile.php?id=1000123`. Null for
 * anything that isn't a Page's address.
 */
export function facebookHandle(input: string): string | null {
  const tidy = input.trim();
  const match = /^(?:https?:\/\/)?(?:[a-z0-9-]+\.)?(?:facebook|fb)\.com\/(.+)$/i.exec(tidy);
  if (!match) return /^[A-Za-z0-9.]{3,80}$/.test(tidy) && !/^\d{1,4}$/.test(tidy) ? tidy : null;
  const rest = match[1];
  const byId = /^profile\.php\?(?:.*&)?id=(\d{5,20})/.exec(rest) ?? /^(?:people|pages)\/[^/]+\/(\d{5,20})/.exec(rest);
  if (byId) return byId[1];
  const name = rest.split(/[/?#]/)[0];
  return /^[A-Za-z0-9.-]{3,80}$/.test(name) && !/^(share|sharer|login|watch|groups|events|marketplace|photo|story|reel)$/i.test(name) ? name : null;
}

const facebookUrl = (handle: string) => `https://www.facebook.com/${/^\d+$/.test(handle) ? `profile.php?id=${handle}` : handle}`;

type Page = { id?: unknown; name?: unknown; link?: unknown; overall_star_rating?: unknown; rating_count?: unknown; location?: { city?: unknown; country?: unknown } };

function fromPage(page: Page): Found | null {
  const id = text(page.id);
  if (!/^\d{5,20}$/.test(id)) return null;
  return {
    id,
    name: text(page.name),
    detail: [page.location?.city, page.location?.country].map(text).filter(Boolean).join(", "),
    url: text(page.link) || facebookUrl(id),
    status: "",
    rating: rating(page.overall_star_rating),
    reviewCount: count(page.rating_count),
    foundedOn: null,
    typed: false,
    town: text(page.location?.city).slice(0, 80),
  };
}

const graph = (env: Env) => `${base(env.FACEBOOK_API_URL, "https://graph.facebook.com")}/${set(env.FACEBOOK_API_VERSION) || "v24.0"}`;
const PAGE_FIELDS = "id,name,link,location{city,country},overall_star_rating,rating_count";

async function facebookSearch(query: string, env: Env, fetcher: Fetcher): Promise<Found[]> {
  const body = await getJson(fetcher, `${graph(env)}/pages/search?q=${encodeURIComponent(query)}&fields=${encodeURIComponent(PAGE_FIELDS)}&limit=${RESULTS}&access_token=${encodeURIComponent(key.facebook(env))}`, {}, "Facebook");
  const pages = (body as { data?: Page[] } | null)?.data;
  return Array.isArray(pages) ? pages.flatMap((p) => fromPage(p) ?? []).slice(0, RESULTS) : [];
}

async function facebookOne(id: string, env: Env, fetcher: Fetcher): Promise<Found | null> {
  if (!/^[A-Za-z0-9.-]{3,80}$/.test(id)) return null;
  const body = await getJson(fetcher, `${graph(env)}/${encodeURIComponent(id)}?fields=${encodeURIComponent(PAGE_FIELDS)}&access_token=${encodeURIComponent(key.facebook(env))}`, {}, "Facebook");
  return body ? fromPage(body as Page) : null;
}

/* ------------------------------ typed in, not found ------------------------------ */

/**
 * What somebody typed when it is neither a link nor a number: a name, kept as
 * it is for the admin to find. Null for nothing-like-a-name, and for a web
 * address of some other kind, which is somebody pasting the wrong link and
 * should be told so rather than have it filed as their business's name.
 */
export function typedName(input: string): string | null {
  const tidy = input.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (tidy.length < 2 || tidy.length > 120) return null;
  // A web address that didn't read as the right kind of link is the wrong link pasted, not a name. Nor is anything
  // else that starts the way an address does (`mailto:`, `javascript:`): a name is only ever kept as plain words.
  if (!/[\p{L}\p{N}]/u.test(tidy) || /^(www\.|[a-z][a-z0-9+.-]*:)/i.test(tidy) || /:\/\//.test(tidy) || /\.(com|co\.uk|uk|org|net|gl|page|app|me)\//i.test(tidy)) return null;
  // No business has angle brackets in its name. Something that does is somebody trying their luck.
  if (/[<>]/.test(tidy)) return null;
  return tidy;
}

/** A Google listing's own address: a share link, a `g.page` link or a Maps address. */
function googleLink(input: string): string | null {
  const tidy = input.trim();
  return /^https:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|g\.page|g\.co\/kgs|(www\.)?google\.[a-z.]{2,6}\/maps|share\.google)\/[^\s]{3,400}$/i.test(tidy) ? tidy : null;
}

/** The line under a name that is waiting to be found. A blank address is how the rest of the app knows it still is. */
export const TO_FIND = "A name to look up";

/**
 * What somebody typed, for when there is no service to search: read as the
 * thing itself when it is a link or a company number, and otherwise kept as
 * the name of their business, which is all most people know. Either way it
 * carries no figures: those are for the admin to add once they have looked.
 */
export function typedChoice(kind: LinkKind, input: string): Found | null {
  const blank = { status: "", rating: null, reviewCount: null, foundedOn: null, typed: true };
  const named = () => {
    const name = typedName(input);
    return name ? { ...blank, id: "", name, detail: TO_FIND, url: "" } : null;
  };
  if (kind === "google") {
    const url = googleLink(input);
    return url ? { ...blank, id: "", name: "Your Google listing", detail: url.replace(/^https:\/\//, ""), url } : named();
  }
  if (kind === "facebook") {
    // Only a pasted address, or a name written with an @, is taken as the Page itself. A bare word is as likely to be the business's name.
    const tidy = input.trim();
    const handle = /(?:facebook|fb)\.com\//i.test(tidy) ? facebookHandle(tidy) : /^@[A-Za-z0-9.]{3,80}$/.test(tidy) ? tidy.slice(1) : null;
    return handle ? { ...blank, id: handle, name: /^\d+$/.test(handle) ? "Your Facebook page" : handle, detail: facebookUrl(handle).replace(/^https:\/\/www\./, ""), url: facebookUrl(handle) } : named();
  }
  if (kind === "yell") {
    const url = /^(?:https?:\/\/)?(?:www\.)?yell\.com(\/biz\/[A-Za-z0-9_-]{3,160})\/?(?:[?#].*)?$/i.exec(input.trim());
    return url ? { ...blank, id: "", name: "Your Yell listing", detail: `yell.com${url[1]}`, url: `https://www.yell.com${url[1]}/` } : named();
  }
  const number = companyNumber(input);
  return number ? { ...blank, id: number, name: `Company ${number}`, detail: "Registered at Companies House", url: companyUrl(number) } : named();
}

/* ------------------------------------ both ------------------------------------ */

/** Searches for what was typed. With no service to search, gives it back as the one choice: a link, a number, or a name for the admin to find. */
export async function find(kind: LinkKind, query: string, env: Env = process.env, fetcher: Fetcher = fetch): Promise<Found[]> {
  const q = query.trim().slice(0, 200);
  if (q.length < 2) return [];
  if (!canSearch(kind, env)) {
    const typed = typedChoice(kind, q);
    return typed ? [typed] : [];
  }
  if (kind === "google") {
    // A share link is read for the business's name, and that is what is searched for.
    if (googleLink(q)) {
      const named = await nameFromGoogleLink(q, fetcher);
      if (!named?.name) return [];
      const found = await googleSearch(named.name, env, fetcher);
      const same = named.cid ? found.filter((f) => new URL(f.url || "https://x.invalid").searchParams.get("cid") === named.cid) : [];
      return same.length > 0 ? same : found;
    }
    return googleSearch(q, env, fetcher);
  }
  if (kind === "company") return companySearch(q, env, fetcher);
  // A Page's address pasted in is looked up as that Page.
  const handle = /facebook\.com|fb\.com/i.test(q) ? facebookHandle(q) : null;
  if (handle) {
    const exact = await facebookOne(handle, env, fetcher);
    if (exact) return [exact];
  }
  return facebookSearch(q, env, fetcher);
}

/** Reads one thing by its id, with its figures as they stand today. Null if it isn't there. */
export async function fetchOne(kind: LinkKind, id: string, env: Env = process.env, fetcher: Fetcher = fetch): Promise<Found | null> {
  if (!canSearch(kind, env)) return null;
  if (kind === "google") return googleOne(id, env, fetcher);
  if (kind === "company") return companyOne(id, env, fetcher);
  return facebookOne(id, env, fetcher);
}
