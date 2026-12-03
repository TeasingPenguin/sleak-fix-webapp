/** Display helpers. Pure functions, safe on both server and client. */

const GBP0 = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP", maximumFractionDigits: 0 });
const GBP2 = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP", minimumFractionDigits: 2 });

/** `125000` → `£1,250`, `12550` → `£125.50`. */
export function formatPence(pence: number): string {
  return pence % 100 === 0 ? GBP0.format(pence / 100) : GBP2.format(pence / 100);
}

export function formatPounds(pounds: number): string {
  return GBP0.format(pounds);
}

/** A customer's budget as one short phrase. */
export function formatBudget(min: number | null, max: number | null): string {
  if (min == null && max == null) return "Budget open";
  if (min != null && max != null) {
    return min === max ? formatPounds(min) : `${formatPounds(min)} – ${formatPounds(max)}`;
  }
  if (max != null) return `Up to ${formatPounds(max)}`;
  return `${formatPounds(min as number)}+`;
}

/** Parses what someone types into a price box: `"1,250.50"`, `"£80"`, `"80"`. Returns pence. */
export function parsePounds(input: string): number | null {
  const cleaned = input.replace(/[£,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const pence = Math.round(Number.parseFloat(cleaned) * 100);
  return Number.isFinite(pence) ? pence : null;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** `"just now"`, `"12 min ago"`, `"3h ago"`, `"2 days ago"`, then a date. */
export function timeAgo(then: number, now: number): string {
  const diff = Math.max(0, now - then);
  if (diff < MINUTE) return "just now";
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)} min ago`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h ago`;
  if (diff < 2 * DAY) return "yesterday";
  if (diff < 14 * DAY) return `${Math.floor(diff / DAY)} days ago`;
  return formatDate(then);
}

/** How long a link has left, phrased for people: `"in 3 days"`, `"in 5 hours"`, `"expired 2 days ago"`. */
export function untilLabel(target: number, now: number): string {
  const diff = target - now;
  if (diff <= 0) {
    const ago = -diff;
    if (ago < HOUR) return "expired just now";
    if (ago < DAY) return `expired ${Math.floor(ago / HOUR)}h ago`;
    return `expired ${Math.floor(ago / DAY)} day${Math.floor(ago / DAY) === 1 ? "" : "s"} ago`;
  }
  if (diff < HOUR) return `in ${Math.max(1, Math.ceil(diff / MINUTE))} min`;
  if (diff < DAY) return `in ${Math.ceil(diff / HOUR)} hour${Math.ceil(diff / HOUR) === 1 ? "" : "s"}`;
  const days = Math.ceil(diff / DAY);
  return `in ${days} day${days === 1 ? "" : "s"}`;
}

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" });
const DATE_SHORT = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/London" });
const DATE_TIME = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/London",
});

export function formatDate(ms: number): string {
  return DATE.format(ms);
}

/** `"Fri 4 Dec"`. */
export function formatDay(ms: number): string {
  return DATE_SHORT.format(ms);
}

export function formatDateTime(ms: number): string {
  return DATE_TIME.format(ms);
}

/** Formats a stored `YYYY-MM-DD` without letting the timezone shift the day. */
export function formatIsoDay(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return DATE_SHORT.format(Date.UTC(y, m - 1, d, 12));
}

/** Today in London as `YYYY-MM-DD`, for date inputs. */
export function todayIso(now: number): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(now);
  return parts;
}

export function formatMiles(miles: number): string {
  if (miles < 1) return "under a mile";
  if (miles < 10) return `${miles.toFixed(1)} miles`;
  return `${Math.round(miles)} miles`;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

const LIST = new Intl.ListFormat("en-GB", { style: "long", type: "conjunction" });

/** `["Google", "Facebook", "Company"]` → `"Google, Facebook and Company"`. */
export function listOf(words: string[]): string {
  return LIST.format(words);
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? "";
}

/** Shortens text on a word boundary. */
export function excerpt(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[,.;:!?-]+$/, "")}…`;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/* ------------------------------- UK specifics ------------------------------- */

const POSTCODE = /^([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})$/;

/** `"m1 1ae"` → `"M1 1AE"`. Returns null when it isn't shaped like a UK postcode. */
export function normalisePostcode(input: string): string | null {
  const match = POSTCODE.exec(input.trim().toUpperCase().replace(/\s+/g, ""));
  return match ? `${match[1]} ${match[2]}` : null;
}

/** `"M21 9AB"` → `"M21"`. */
export function outcodeOf(postcode: string): string {
  const normal = normalisePostcode(postcode);
  return normal ? normal.split(" ")[0] : postcode.trim().toUpperCase().split(/\s+/)[0] ?? "";
}

/** Strips a phone number to what a dialler or WhatsApp needs. UK numbers become `44…`. */
export function phoneDigits(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) return digits.slice(1);
  if (digits.startsWith("00")) return digits.slice(2);
  if (digits.startsWith("0")) return `44${digits.slice(1)}`;
  return digits;
}

/** `+447700900123` or `447700900123` → `07700 900123`. Anything else comes back as it was. */
export function ukMobile(phone: string): string {
  const digits = phoneDigits(phone);
  return /^447\d{9}$/.test(digits) ? `0${digits.slice(2, 6)} ${digits.slice(6)}` : phone;
}

/** Whether a number is a UK mobile. Codes are only ever texted to these, so the texting bill can't be run up on numbers abroad or premium lines. */
export function isUkMobile(phone: string): boolean {
  return /^447\d{9}$/.test(phoneDigits(phone));
}

export function isPlausiblePhone(phone: string): boolean {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15;
}

/** Turns a name into the readable half of a tradesman's link. */
export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}
