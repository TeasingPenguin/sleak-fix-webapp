import { tooMany } from "./errors";

/**
 * The two things that stand between the open internet and a guess: counting
 * tries, and refusing requests that another website sent. Kept free of
 * anything that needs a running server, so the rules can be tested directly.
 */

/* -------------------------------- rate limits -------------------------------- */

type Buckets = Map<string, number[]>;
type Shared = { __sleakfixRate?: Buckets; __sleakfixRateUntil?: Map<string, number>; __sleakfixRateTidied?: number };
const shared = globalThis as Shared;
const buckets: Buckets = (shared.__sleakfixRate ??= new Map());
/** When each count runs out: its newest entry plus its own window. */
const until: Map<string, number> = (shared.__sleakfixRateUntil ??= new Map());
/** With more counts than this, the ones that have run out are cleared away as new ones arrive. */
const TIDY_ABOVE = 5000;
/**
 * How long between one clearing away and the next: a second, or a tenth of a millisecond for
 * every count kept if that is longer. Clearing away looks at every count there is (65,000 of
 * them take about 14 ms), so a crowd that keeps the list long must not be able to make every
 * request do it. Spaced like this it stays under a hundredth of the server's time, however
 * long the list gets.
 */
const tidyGapMs = (counts: number): number => Math.max(1000, counts / 10);

/**
 * A sliding-window limit kept in memory. Good for one server process, which is
 * what this app runs as; a multi-instance deployment would move this to Redis.
 *
 * `rateLimit` counts every call. For guessing-style limits (passcodes, PINs,
 * passwords) use `rateReserve`, which counts the guess before it is looked at
 * and gives the slot back if it was right, so people who get it right are
 * never slowed down.
 *
 * Don't check first and count afterwards with anything awaited in between.
 * Guesses sent together would all be checked before any of them was counted,
 * which turns "eight tries" into as many as fit down the wire at once.
 */
export function rateCheck(name: string, key: string, limit: number, windowMs: number, now = Date.now()): void {
  const id = `${name}:${key}`;
  const recent = (buckets.get(id) ?? []).filter((t) => now - t < windowMs);
  buckets.set(id, recent);
  if (recent.length >= limit) {
    throw tooMany("Too many attempts. Please wait a little and try again.", windowMs - (now - recent[0]));
  }
}

export function rateHit(name: string, key: string, windowMs: number, now = Date.now()): void {
  const id = `${name}:${key}`;
  const recent = (buckets.get(id) ?? []).filter((t) => now - t < windowMs);
  recent.push(now);
  buckets.set(id, recent);
  until.set(id, Math.max(until.get(id) ?? 0, now + windowMs));
  if (buckets.size > TIDY_ABOVE) forget(now);
}

/**
 * Clears away the counts that have run out, each by its own window. A limit that lasts a minute
 * and a ceiling that lasts a day share this list, so a count must never be judged by the window
 * of whichever limit happens to be asking: that would let a busy minute wipe a day's count.
 */
function forget(now: number): void {
  const last = shared.__sleakfixRateTidied;
  // Either side of the last time: a clock that is put back mustn't stop this for good.
  if (last !== undefined && Math.abs(now - last) < tidyGapMs(buckets.size)) return;
  shared.__sleakfixRateTidied = now;
  for (const [id, times] of buckets) {
    const end = until.get(id);
    // One that was only ever looked at, never counted, has no end: it goes once it is empty.
    if (end === undefined ? times.length === 0 : now >= end) {
      buckets.delete(id);
      until.delete(id);
    }
  }
}

export function rateLimit(name: string, key: string, limit: number, windowMs: number, now = Date.now()): void {
  rateCheck(name, key, limit, windowMs, now);
  rateHit(name, key, windowMs, now);
}

/**
 * Takes a slot if there is one and says whether it did, without refusing
 * anybody. For limits where running out means doing something else rather
 * than turning the request away. Checked and taken in one go, like the rest.
 */
export function rateTake(name: string, key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const id = `${name}:${key}`;
  const recent = (buckets.get(id) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) {
    buckets.set(id, recent);
    return false;
  }
  rateHit(name, key, windowMs, now);
  return true;
}

export type Limit = { name: string; key: string; limit: number };

/**
 * Takes a slot in each of `limits` for a guess that is about to be checked,
 * or refuses if any of them is full (and then takes none). Checking and
 * taking happen in one go, with nothing awaited in between, so however many
 * guesses arrive together each one is counted before the next is let in.
 *
 * Call the function it returns when the guess was right, to give the slots
 * back. A wrong guess just keeps them.
 */
export function rateReserve(limits: Limit[], windowMs: number, now = Date.now()): () => void {
  for (const { name, key, limit } of limits) rateCheck(name, key, limit, windowMs, now);
  for (const { name, key } of limits) rateHit(name, key, windowMs, now);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const { name, key } of limits) {
      const id = `${name}:${key}`;
      const times = buckets.get(id);
      const index = times ? times.lastIndexOf(now) : -1;
      if (times && index >= 0) times.splice(index, 1);
    }
  };
}

/** Empties every limit. For tests. */
export function resetLimits(): void {
  buckets.clear();
  until.clear();
  shared.__sleakfixRateTidied = undefined;
}

/** How many counts are being kept, going by whichever of the two lists is longer. For tests. */
export function limitsHeld(): number {
  return Math.max(buckets.size, until.size);
}

/* ------------------------------ other websites ------------------------------ */

type Asked = { method: string; headers: { get(name: string): string | null } };

/**
 * Whether a request that changes something was sent by a page on another
 * site. Nothing here is meant to be called from anywhere but the app's own
 * pages, so those are refused before they reach a handler.
 *
 * Browsers say where a request came from in `Sec-Fetch-Site`, which a page
 * can't forge. Older ones only send `Origin`, which is compared with the
 * address the request was made to. Anything that sends neither isn't a
 * browser acting for a signed-in visitor (the cookies are `SameSite=Lax`, so
 * another site's form never carries them), and is let through.
 */
export function fromAnotherSite(request: Asked): boolean {
  if (request.method === "GET" || request.method === "HEAD" || request.method === "OPTIONS") return false;
  const site = request.headers.get("sec-fetch-site");
  if (site) return site !== "same-origin" && site !== "none";
  const origin = request.headers.get("origin");
  if (!origin) return false;
  let host: string;
  try {
    host = new URL(origin).host.toLowerCase();
  } catch {
    return true;
  }
  const ours = [request.headers.get("x-forwarded-host"), request.headers.get("host")].flatMap((value) => (value ? [value.split(",")[0].trim().toLowerCase()] : []));
  return !ours.includes(host);
}
