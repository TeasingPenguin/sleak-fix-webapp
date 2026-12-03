import { BRAND } from "@/lib/brand";
import { CATEGORIES, categoryOf, type CategoryId } from "@/lib/categories";
import { isPlausiblePhone, isUkMobile, phoneDigits } from "@/lib/format";
import type { OutreachDTO } from "@/lib/types";
import type { Db, JobRow, OutreachRow, OutreachTradeRow, TradesmanRow } from "./db";
import { badRequest, conflict, notFound } from "./errors";
import { logEvent } from "./events";
import { haversineMiles, whereabouts } from "./geo";
import { newId, newShareToken } from "./ids";
import { requireJob } from "./jobs";
import { tradesNear, type NearbyTrade } from "./lookups";
import { canTextTrades, textTrade, type TradeText } from "./notify";
import { parseTrades } from "./tradesmen";

/**
 * Alerting local tradesmen to an open job by text: our own first, who are
 * told to log in, then others found on Google.
 *
 * The admin presses the button, which writes a request down and tells a T3
 * thread its id (`T3_TRADES_WEBHOOK_URL`). Claude, in that thread, searches
 * Google through here and picks the businesses that suit. That is all it
 * decides. The numbers are Google's, the text was fixed when the admin pressed
 * the button, and how many, how far away, who is left out and that nothing
 * goes twice are all settled here. So knowing the webhook's address, or
 * talking Claude into something, doesn't get anybody texted anything else.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const TRADES_EACH = 10;
export const WITHIN_MILES = 20;
/** How long a request waits to be picked up. A late one must not go out as a surprise. */
export const REQUEST_LASTS = HOUR;
/** How long the public page works, while the job is still open. */
export const PAGE_LASTS = 14 * DAY;
export const REQUESTS_A_DAY = 5;
const SEARCHES_EACH = 6;

/** What each trade is called: on its contact in GoHighLevel, in the text, and to search for. */
const TRADE: Record<CategoryId, { label: string; work: string }> = {
  plumbing: { label: "plumber", work: "plumbing" },
  electrical: { label: "electrician", work: "electrical" },
  heating: { label: "heating engineer", work: "heating" },
  roofing: { label: "roofer", work: "roofing" },
  painting: { label: "decorator", work: "decorating" },
  plastering: { label: "plasterer", work: "plastering" },
  joinery: { label: "joiner", work: "joinery" },
  tiling: { label: "tiler", work: "tiling" },
  flooring: { label: "flooring fitter", work: "flooring" },
  garden: { label: "gardener", work: "garden" },
  cleaning: { label: "cleaner", work: "cleaning" },
  handyman: { label: "handyman", work: "handyman" },
  other: { label: "tradesman", work: "property maintenance" },
};
const tradeOf = (job: JobRow) => TRADE[categoryOf(job.category).id];

type Env = Record<string, string | undefined>;
const webhook = (env: Env): string => env.T3_TRADES_WEBHOOK_URL?.trim() ?? "";
const site = (env: Env): string => (env.PUBLIC_URL?.trim() ?? "").replace(/\/+$/, "");

export function outreachReady(env: Env = process.env): boolean {
  return Boolean(webhook(env) && site(env) && env.OUTREACH_AGENT_KEY?.trim() && env.GOOGLE_PLACES_API_KEY?.trim() && canTextTrades(env));
}

const aJob = (job: JobRow): string => `${/^[aeiou]/.test(tradeOf(job).work) ? "an" : "a"} ${tradeOf(job).work} job${job.town ? ` in the ${job.town} area` : ""}`;

/** The text for a trade Google found. Only the kind of work and the town: nothing about the customer, and nothing they typed. */
export function outreachText(job: JobRow, url: string): string {
  return `Hi, ${BRAND.company} has ${aJob(job)}. If you're interested, here's the link:\n${url}\n\nIf you hit the link, you can see everything without signing up. If you'd like to price it, you can either make an account or just text me the price, and I'll put it forward to the customer. Thanks!\n\nReply STOP to opt out.`;
}

/** The text for one of our own tradesmen, who already has a way in: their own link, which still asks for their PIN or sign-in. */
export function ownText(job: JobRow, url: string): string {
  return `Hi, it's ${BRAND.company}. There's ${aJob(job)}, if you're interested.\n\nLog in or use your PIN to view it and send your price:\n${url}\n\nReply STOP to opt out.`;
}

/** What would be sent, for the admin to read before pressing. */
export function outreachPreview(job: JobRow, env: Env = process.env): string {
  return outreachText(job, `${site(env)}/j/…`);
}

/* ------------------------------ our own tradesmen ------------------------------ */

const OWN = "own:";
type Own = Pick<TradesmanRow, "id" | "url_key" | "name" | "business_name" | "phone" | "trades" | "base_lat" | "base_lng" | "base_town">;
const doesTrade = (own: Pick<Own, "trades">, job: JobRow): boolean => parseTrades(own.trades).includes(categoryOf(job.category).id);

/**
 * Our own tradesmen who do this kind of work nearby, nearest first. They are
 * alerted before anybody from Google, once about a job. Those who have priced
 * it already aren't, nor is anybody who has opted out.
 */
function ownFor(db: Db, job: JobRow) {
  const texted = db.prepare("SELECT t.phone FROM outreach_trades t JOIN outreaches o ON o.id = t.outreach_id WHERE t.texted_at IS NOT NULL AND (o.job_id = ? OR t.status = 'opted_out')").all(job.id) as { phone: string }[];
  const skip = new Set([...texted.map((t) => t.phone), phoneDigits(job.customer_phone)]);
  const rows = db
    .prepare(
      `SELECT t.*, g.lat AS g_lat, g.lng AS g_lng FROM tradesmen t LEFT JOIN trade_links g ON g.tradesman_id = t.id AND g.kind = 'google'
       WHERE t.active = 1 AND t.is_demo = 0 AND NOT EXISTS (SELECT 1 FROM quotes q WHERE q.job_id = ? AND q.tradesman_id = t.id)`,
    )
    .all(job.id) as (Own & { g_lat: number | null; g_lng: number | null })[];
  return rows
    .flatMap((t) => {
      const { where } = whereabouts(t, { lat: t.g_lat, lng: t.g_lng, town: "" });
      if (!where || !doesTrade(t, job) || !isUkMobile(t.phone)) return [];
      const miles = Math.round(haversineMiles({ lat: job.approx_lat, lng: job.approx_lng }, where) * 10) / 10;
      return miles <= WITHIN_MILES ? [{ id: t.id, name: t.business_name || t.name, phone: phoneDigits(t.phone), miles }] : [];
    })
    .sort((x, y) => x.miles - y.miles)
    .filter((t) => !skip.has(t.phone) && skip.add(t.phone))
    .slice(0, TRADES_EACH);
}

/** The ones put on a request when it was made who can still be texted, each with their own text. */
function ownOn(db: Db, id: string, job: JobRow, env: Env) {
  const rows = db.prepare("SELECT * FROM outreach_trades WHERE outreach_id = ? AND place_id LIKE 'own:%' AND status = 'found' ORDER BY miles").all(id) as OutreachTradeRow[];
  return rows.flatMap((trade) => {
    const own = db.prepare("SELECT * FROM tradesmen WHERE id = ? AND active = 1").get(trade.place_id.slice(OWN.length)) as TradesmanRow | undefined;
    // Checked again: they may have been switched off, or changed their number or trades, since.
    return own && phoneDigits(own.phone) === trade.phone && doesTrade(own, job) ? [{ trade, text: ownText(job, `${site(env)}/t/${own.url_key}?job=${job.id}`) }] : [];
  });
}

export function getOutreach(db: Db, id: string): OutreachRow {
  const row = db.prepare("SELECT * FROM outreaches WHERE id = ?").get(id) as OutreachRow | undefined;
  if (!row) throw notFound("There's no such request.");
  return row;
}

function assertCanText(job: JobRow): void {
  if (job.status !== "open") throw conflict("Only an open job can be sent to local trades.", "not_open");
  if (job.is_demo) throw badRequest("This is a demo job, so nobody can be texted about it.");
}

/** Writes down that the admin asked. One at a time for a job, and a few a day altogether. */
export function requestOutreach(db: Db, jobId: string, now: number, env: Env = process.env): OutreachRow {
  const job = requireJob(db, jobId);
  assertCanText(job);
  if (!outreachReady(env)) throw badRequest("Texting local trades isn't set up yet.");
  return db.transaction(() => {
    const busy = db.prepare("SELECT 1 FROM outreaches WHERE job_id = ? AND closed_at IS NULL AND status IN ('requested', 'sending') AND created_at > ?").get(jobId, now - REQUEST_LASTS);
    if (busy) throw conflict("Claude is already working on this one.", "busy");
    const { n } = db.prepare("SELECT COUNT(*) AS n FROM outreaches WHERE status != 'failed' AND by_admin = 0 AND created_at > ?").get(now - DAY) as { n: number };
    if (n >= REQUESTS_A_DAY) throw conflict(`That's the limit of ${REQUESTS_A_DAY} in a day. Try again tomorrow.`, "limit");
    const id = newId();
    const token = newShareToken();
    db.prepare("INSERT INTO outreaches (id, job_id, token, message, status, created_at) VALUES (?, ?, ?, ?, 'requested', ?)").run(id, jobId, token, outreachText(job, `${site(env)}/j/${token}`), now);
    const add = db.prepare("INSERT INTO outreach_trades (outreach_id, place_id, name, phone, miles) VALUES (?, ?, ?, ?, ?)");
    for (const own of ownFor(db, job)) add.run(id, `${OWN}${own.id}`, own.name, own.phone, own.miles);
    logEvent(db, { type: "job.outreach", actor: "admin", jobId, summary: `Claude was asked to text local trades about ${job.ref}` }, now);
    return getOutreach(db, id);
  })();
}

/**
 * Tells the T3 thread. Only the id goes. A refusal ends the request; no answer
 * doesn't, because it may well have arrived, and it can only be used once.
 */
export async function handToClaude(db: Db, id: string, env: Env = process.env, fetcher: typeof fetch = fetch): Promise<void> {
  let response: Response;
  try {
    response = await fetcher(webhook(env), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ source: "sleak-fix", id }), signal: AbortSignal.timeout(15_000) });
  } catch {
    return;
  }
  if (response.ok) return;
  db.prepare("UPDATE outreaches SET status = 'failed', closed_at = created_at WHERE id = ? AND status = 'requested'").run(id);
  throw conflict("T3 couldn't be reached, so nobody has been texted. Check T3 is connected and try again.", "offline");
}

/* ------------------------------- what Claude can do ------------------------------- */

/** A request that can still be acted on, with its job. */
function live(db: Db, id: string, now: number): { row: OutreachRow; job: JobRow } {
  const row = getOutreach(db, id);
  if (row.status !== "requested") throw conflict("This request has already been used. Don't send anything.", "used");
  if (row.closed_at !== null || now - row.created_at > REQUEST_LASTS) throw conflict("This request has been stopped or is over an hour old. Don't send anything.", "expired");
  const job = requireJob(db, row.job_id);
  assertCanText(job);
  return { row, job };
}

/** What Claude is told. No customer details, and nothing anybody typed. */
export function outreachBrief(db: Db, id: string, now: number, env: Env = process.env) {
  const row = getOutreach(db, id);
  const job = requireJob(db, row.job_id);
  const { status, texts } = outreachDTO(db, row, job, now);
  return { status, ref: job.ref, category: CATEGORIES[categoryOf(job.category).id].label, trade: tradeOf(job).label, town: job.town, message: row.message, own: ownOn(db, id, job, env).length, most: TRADES_EACH - ownOn(db, id, job, env).length, withinMiles: WITHIN_MILES, texts };
}

/** Numbers never to text about this job: our own tradesmen, the customer, anybody texted about it before, and anybody texted today. */
function leftOut(db: Db, job: JobRow, now: number): Set<string> {
  const own = db.prepare("SELECT phone FROM tradesmen UNION SELECT customer_phone FROM jobs UNION SELECT customer_phone FROM customer_links").all() as { phone: string }[];
  const texted = db
    .prepare("SELECT t.phone FROM outreach_trades t JOIN outreaches o ON o.id = t.outreach_id WHERE t.texted_at IS NOT NULL AND (o.job_id = ? OR t.texted_at > ? OR t.status = 'opted_out')")
    .all(job.id, now - DAY) as { phone: string }[];
  return new Set([...own, ...texted].map((r) => phoneDigits(r.phone)));
}

type Search = (query: string, near: { lat: number; lng: number }) => Promise<NearbyTrade[]>;

/** Searches Google, keeps the businesses that could be texted, and lists them nearest first. */
export async function findTrades(db: Db, id: string, query: string, now: number, search: Search = tradesNear) {
  const { job } = live(db, id, now);
  // Counted before it goes out: each search costs money.
  if (db.prepare("UPDATE outreaches SET searches = searches + 1 WHERE id = ? AND searches < ?").run(id, SEARCHES_EACH).changes === 0) throw conflict("That's all the searches for this request. Choose from what was found.", "limit");
  const near = { lat: job.approx_lat, lng: job.approx_lng };
  const found = await search(query, near);
  const skip = leftOut(db, job, now);
  const keep = db.prepare("INSERT OR IGNORE INTO outreach_trades (outreach_id, place_id, name, phone, miles) VALUES (?, ?, ?, ?, ?)");
  return found
    .filter((t) => t.name && isUkMobile(t.phone) && !skip.has(phoneDigits(t.phone)))
    .map((t) => ({ ...t, miles: Math.round(haversineMiles(near, t) * 10) / 10 }))
    .filter((t) => t.miles <= WITHIN_MILES)
    .sort((a, b) => a.miles - b.miles)
    .map(({ placeId, name, address, kind, rating, reviewCount, miles, phone }) => {
      keep.run(id, placeId, name, phoneDigits(phone), miles);
      return { placeId, name, address, kind, rating, reviewCount, miles };
    });
}

type SendText = (trade: { name: string; phone: string; label: string }, text: string) => Promise<TradeText>;

/** Texts the ones chosen, once. Choosing uses the request up, whatever comes of it. */
export async function sendToTrades(db: Db, id: string, placeIds: string[], now: number, send: SendText = textTrade, env: Env = process.env): Promise<{ name: string; status: string; messageId: string | null }[]> {
  const { job, chosen } = db.transaction(() => {
    const { row, job } = live(db, id, now);
    const unique = [...new Set(placeIds)];
    const own = ownOn(db, id, job, env);
    const most = TRADES_EACH - own.length;
    if (unique.length > most || unique.length + own.length === 0) throw badRequest(`Choose between ${own.length > 0 ? 0 : 1} and ${most}.`);
    const skip = leftOut(db, job, now);
    const picked = unique.map((placeId) => {
      const trade = db.prepare("SELECT * FROM outreach_trades WHERE outreach_id = ? AND place_id = ? AND place_id NOT LIKE 'own:%'").get(id, placeId) as OutreachTradeRow | undefined;
      if (!trade) throw badRequest("One of those wasn't found by a search for this request.");
      if (skip.has(trade.phone)) throw badRequest(`${trade.name} can't be texted: choose another, or leave it out.`);
      skip.add(trade.phone);
      return { trade, text: row.message };
    });
    const chosen = [...own, ...picked];
    for (const { trade } of chosen) db.prepare("UPDATE outreach_trades SET status = 'sending', texted_at = ? WHERE outreach_id = ? AND place_id = ?").run(now, id, trade.place_id);
    db.prepare("UPDATE outreaches SET status = 'sending' WHERE id = ?").run(id);
    return { job, chosen };
  })();

  const results = [];
  for (const { trade, text } of chosen) {
    // The admin can stop it, or the job can go, part-way through.
    const still = db.prepare("SELECT 1 FROM outreaches o JOIN jobs j ON j.id = o.job_id WHERE o.id = ? AND o.closed_at IS NULL AND j.status = 'open'").get(id);
    const became: TradeText = still ? await send({ name: trade.name, phone: trade.phone, label: tradeOf(job).label }, text) : { status: "failed", messageId: null };
    db.prepare("UPDATE outreach_trades SET status = ?, message_id = ? WHERE outreach_id = ? AND place_id = ?").run(became.status, became.messageId, id, trade.place_id);
    results.push({ name: trade.name, ...became });
  }
  db.prepare("UPDATE outreaches SET status = 'done' WHERE id = ?").run(id);
  return results;
}

/* ------------------------------- the public page ------------------------------- */

const pageWorks = (row: OutreachRow, job: JobRow, now: number): boolean => row.closed_at === null && row.status !== "failed" && now - row.created_at < PAGE_LASTS && job.status === "open" && !job.is_demo;

/** The job behind a public link, or nothing once it's turned off, has run out or the job isn't open. */
export function publicJobRow(db: Db, token: string, now: number): JobRow | null {
  const row = db.prepare("SELECT * FROM outreaches WHERE token = ?").get(token) as OutreachRow | undefined;
  const job = row ? (db.prepare("SELECT * FROM jobs WHERE id = ?").get(row.job_id) as JobRow | undefined) : undefined;
  return row && job && pageWorks(row, job, now) ? job : null;
}

/** Turns off every public link for a job, and stops anything not yet sent. */
export function closeOutreach(db: Db, jobId: string, now: number): void {
  db.prepare("UPDATE outreaches SET closed_at = ? WHERE job_id = ? AND closed_at IS NULL").run(now, jobId);
}

function outreachDTO(db: Db, row: OutreachRow, job: JobRow, now: number): OutreachDTO {
  const texts = db.prepare("SELECT name, miles, status FROM outreach_trades WHERE outreach_id = ? AND status != 'found' ORDER BY miles").all(row.id) as OutreachDTO["texts"];
  const late = row.status === "requested" && (row.closed_at !== null || now - row.created_at > REQUEST_LASTS);
  return { id: row.id, status: late ? "expired" : row.status, createdAt: row.created_at, path: pageWorks(row, job, now) ? `/j/${row.token}` : null, texts, byAdmin: row.by_admin === 1 };
}

/** For the admin: the text, and every time it has been done for this job, newest first. */
export function outreachFor(db: Db, jobId: string, now: number, env: Env = process.env) {
  const job = requireJob(db, jobId);
  const rows = db.prepare("SELECT * FROM outreaches WHERE job_id = ? ORDER BY created_at DESC").all(jobId) as OutreachRow[];
  return {
    ready: outreachReady(env),
    message: outreachPreview(job, env),
    ownMessage: ownText(job, `${site(env)}/t/…`),
    own: ownFor(db, job).length,
    /** Whether the admin can text one of their own, and WhatsApp anybody, by hand. */
    direct: { text: Boolean(site(env)) && canTextTrades(env), whatsapp: Boolean(site(env)) },
    whatsappMessage: whatsappText(job, `${site(env)}/j/…`),
    smsMessage: outreachText(job, `${site(env)}/j/…`),
    requests: rows.map((row) => outreachDTO(db, row, job, now)),
  };
}

/* ------------------------------- one person, by hand ------------------------------- */

/** How many the admin can alert by hand in a day: plenty for real use, few enough that a stuck button can't text a crowd. */
export const DIRECT_A_DAY = 60;
/** The same tradesman isn't texted twice about one job this close together: a second press is a mistake. */
const AGAIN_AFTER = 10 * 60_000;

/** The WhatsApp message for anybody with a number: the public page, and nothing about the customer. */
export function whatsappText(job: JobRow, url: string): string {
  return `Hi, it's ${BRAND.company}. There's ${aJob(job)}, if you're interested.\n\nHere is the link to view it:\n${url}\n\nWant to price it? Reply here and we'll set you up. Already on ${BRAND.name}? Log in to send your price.`;
}

/** The WhatsApp message for one of our own: their own link, which still asks for their PIN or sign-in. */
export function ownWhatsappText(job: JobRow, url: string): string {
  return `Hi, it's ${BRAND.company}. There's ${aJob(job)}, if you're interested.\n\nLog in or use your PIN to view it and send your price:\n${url}`;
}

/** Opens WhatsApp, on whatever the admin is using, with the message written and nothing sent. */
const whatsappLink = (digits: string, text: string): string => `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;

export type DirectAlert = { to: "tradesman"; tradesmanId: string; via: "text" | "whatsapp" } | { to: "number"; phone: string; via?: "text" | "whatsapp"; name?: string };
export type DirectResult = { status: "sent" | "failed" | "opted_out" | "unsure" | "whatsapp"; name: string; whatsapp: string | null };

/**
 * The admin alerting one person about an open job: one of their own
 * tradesmen, whatever their trade or distance, by text or WhatsApp; or any
 * number by WhatsApp. A WhatsApp is only written here: it opens on the admin's
 * own phone, and they press send. The words are fixed, as with Claude's.
 */
export async function directAlert(db: Db, jobId: string, alert: DirectAlert, now: number, send: SendText = textTrade, env: Env = process.env): Promise<DirectResult> {
  const job = requireJob(db, jobId);
  assertCanText(job);
  if (!site(env)) throw badRequest("PUBLIC_URL isn't set, so there's no link to send.");
  if (alert.via === "text" && !canTextTrades(env)) throw badRequest("Texting isn't set up. Use WhatsApp instead.");

  const claimed = db.transaction(() => {
    const { n } = db.prepare("SELECT COUNT(*) AS n FROM outreaches WHERE by_admin = 1 AND created_at > ?").get(now - DAY) as { n: number };
    if (n >= DIRECT_A_DAY) throw conflict(`That's the limit of ${DIRECT_A_DAY} in a day. Try again tomorrow.`, "limit");
    const id = newId();
    const token = newShareToken();
    if (alert.to === "tradesman") {
      const own = db.prepare("SELECT * FROM tradesmen WHERE id = ?").get(alert.tradesmanId) as TradesmanRow | undefined;
      if (!own || own.is_demo) throw notFound("There's no such tradesman.");
      if (!own.active) throw badRequest("This tradesman is switched off. Switch them on first.");
      const phone = phoneDigits(own.phone);
      const name = own.business_name || own.name;
      if (alert.via === "text" && !isUkMobile(own.phone)) throw badRequest(`${name} has no UK mobile on file, so can't be texted. Try WhatsApp.`);
      if (alert.via === "whatsapp" && !isPlausiblePhone(own.phone)) throw badRequest(`${name} has no phone number on file.`);
      if (alert.via === "text") {
        const recent = db.prepare("SELECT 1 FROM outreach_trades t JOIN outreaches o ON o.id = t.outreach_id WHERE o.job_id = ? AND t.place_id = ? AND t.status IN ('sending', 'sent', 'unsure') AND t.texted_at > ?").get(job.id, `${OWN}${own.id}`, now - AGAIN_AFTER);
        if (recent) throw conflict(`${name} was texted about this job a few minutes ago.`, "again");
      }
      const url = `${site(env)}/t/${own.url_key}?job=${job.id}`;
      const text = alert.via === "text" ? ownText(job, url) : ownWhatsappText(job, url);
      // Their way in is their own link, so this request's public page is never turned on.
      db.prepare("INSERT INTO outreaches (id, job_id, token, message, status, created_at, closed_at, by_admin) VALUES (?, ?, ?, ?, 'done', ?, ?, 1)").run(id, job.id, token, text, now, now);
      db.prepare("INSERT INTO outreach_trades (outreach_id, place_id, name, phone, miles, status, texted_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, `${OWN}${own.id}`, name, phone, milesTo(job, own), alert.via === "text" ? "sending" : "whatsapp", now);
      logEvent(db, { type: "job.outreach", actor: "admin", jobId: job.id, summary: `${name} was ${alert.via === "text" ? "texted" : "sent a WhatsApp"} about ${job.ref}` }, now);
      return { id, name, phone, text, via: alert.via };
    }
    const phone = phoneDigits(alert.phone);
    if (!isPlausiblePhone(alert.phone) || !/^\d{10,15}$/.test(phone)) throw badRequest("That doesn't look like a phone number.");
    const customers = (db.prepare("SELECT customer_phone AS phone FROM jobs UNION SELECT customer_phone FROM customer_links").all() as { phone: string }[]).filter((r) => r.phone && phoneDigits(r.phone) === phone);
    if (customers.length > 0) throw badRequest("That's a customer's number, so the job can't be sent to it.");
    const ours = (db.prepare("SELECT * FROM tradesmen WHERE is_demo = 0").all() as TradesmanRow[]).find((t) => t.phone && phoneDigits(t.phone) === phone);
    if (ours) throw badRequest(`That's ${ours.business_name || ours.name}'s number. Choose them from your tradesmen, so they get their own link.`);
    const via = alert.via ?? "whatsapp";
    if (via === "text") {
      if (!isUkMobile(phone)) throw badRequest("Only a UK mobile can be texted. Try WhatsApp.");
      const recent = db.prepare("SELECT 1 FROM outreach_trades t JOIN outreaches o ON o.id = t.outreach_id WHERE o.job_id = ? AND t.phone = ? AND t.status IN ('sending', 'sent', 'unsure') AND t.texted_at > ?").get(job.id, phone, now - AGAIN_AFTER);
      if (recent) throw conflict("That number was texted about this job a few minutes ago.", "again");
    }
    // The SMS has the opt-out line a text needs; the WhatsApp doesn't.
    const url = `${site(env)}/j/${token}`;
    const text = via === "text" ? outreachText(job, url) : whatsappText(job, url);
    const name = alert.name?.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 60) || formatTyped(phone);
    db.prepare("INSERT INTO outreaches (id, job_id, token, message, status, created_at, by_admin) VALUES (?, ?, ?, ?, 'done', ?, 1)").run(id, job.id, token, text, now);
    db.prepare("INSERT INTO outreach_trades (outreach_id, place_id, name, phone, miles, status, texted_at) VALUES (?, ?, ?, ?, 0, ?, ?)").run(id, `number:${phone}`, name, phone, via === "text" ? "sending" : "whatsapp", now);
    logEvent(db, { type: "job.outreach", actor: "admin", jobId: job.id, summary: via === "text" ? `A number was texted about ${job.ref}` : `A WhatsApp about ${job.ref} was written for a number` }, now);
    return { id, name, phone, text, via };
  })();

  if (claimed.via === "whatsapp") return { status: "whatsapp", name: claimed.name, whatsapp: whatsappLink(claimed.phone, claimed.text) };
  const became = await send({ name: claimed.name, phone: claimed.phone, label: tradeOf(job).label }, claimed.text);
  db.prepare("UPDATE outreach_trades SET status = ?, message_id = ? WHERE outreach_id = ?").run(became.status, became.messageId, claimed.id);
  return { status: became.status, name: claimed.name, whatsapp: null };
}

/**
 * A public link for the admin to copy and give to anybody: the same page a
 * texted trade gets, with no PIN. One working link a job is reused, so
 * pressing again doesn't make another.
 */
export function shareLink(db: Db, jobId: string, now: number, env: Env = process.env): string {
  const job = requireJob(db, jobId);
  assertCanText(job);
  if (!site(env)) throw badRequest("PUBLIC_URL isn't set, so there's no link to give.");
  return db.transaction(() => {
    const rows = db.prepare("SELECT o.* FROM outreaches o WHERE o.job_id = ? AND o.by_admin = 1 AND NOT EXISTS (SELECT 1 FROM outreach_trades t WHERE t.outreach_id = o.id) ORDER BY o.created_at DESC").all(job.id) as OutreachRow[];
    const working = rows.find((row) => pageWorks(row, job, now));
    if (working) return `${site(env)}/j/${working.token}`;
    const { n } = db.prepare("SELECT COUNT(*) AS n FROM outreaches WHERE by_admin = 1 AND created_at > ?").get(now - DAY) as { n: number };
    if (n >= DIRECT_A_DAY) throw conflict(`That's the limit of ${DIRECT_A_DAY} in a day. Try again tomorrow.`, "limit");
    const token = newShareToken();
    const url = `${site(env)}/j/${token}`;
    db.prepare("INSERT INTO outreaches (id, job_id, token, message, status, created_at, by_admin) VALUES (?, ?, ?, ?, 'done', ?, 1)").run(newId(), job.id, token, url, now);
    logEvent(db, { type: "job.outreach", actor: "admin", jobId: job.id, summary: `A public link to ${job.ref} was made to copy` }, now);
    return url;
  })();
}

/** How far one of our own is from the job, or 0 when we don't know where they are. */
function milesTo(job: JobRow, own: TradesmanRow): number {
  const { where } = whereabouts(own, { lat: null, lng: null, town: "" });
  return where ? Math.round(haversineMiles({ lat: job.approx_lat, lng: job.approx_lng }, where) * 10) / 10 : 0;
}

/** A typed number as the admin would write it, for the list: `447700900123` → `+44 7700 900123`. */
const formatTyped = (digits: string): string => (digits.startsWith("44") ? `+44 ${digits.slice(2, 6)} ${digits.slice(6)}` : `+${digits}`);
