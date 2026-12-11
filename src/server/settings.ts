import { baseRateOn, cleanRates, ukDay, type RateChange } from "@/lib/late";
import { cleanMarginPercent, DEFAULT_MARGIN_PERCENT, formatPercent, MAX_MARGIN_PERCENT } from "@/lib/money";
import { DEFAULT_PAY_TERMS, percentWords, type PayTerms } from "@/lib/terms";
import type { ConnectionsDTO } from "@/lib/types";
import type { Db } from "./db";
import { canSearch } from "./lookups";
import { sendersFor, type Channel } from "./notify";
import { badRequest } from "./errors";
import { logEvent } from "./events";
import { cardsConnected } from "./stripe";

/**
 * The few things the admin can change about how the app behaves, kept in the
 * database so they survive restarts and need no file editing.
 */

/** What goes on top of a tradesman's price to make the customer's, as a percentage, unless a figure has been set for that price. */
export function marginPercent(db: Db): number {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'margin_percent'").get() as { value: string } | undefined;
  return row ? cleanMarginPercent(row.value) : DEFAULT_MARGIN_PERCENT;
}

/**
 * The margin each tradesman's prices take: their own where the admin gave them
 * one (none at all for the business's own), otherwise the usual one.
 */
export function marginsOf(db: Db): (tradesmanId: string) => number {
  const usual = marginPercent(db);
  const own = new Map<string, number>();
  for (const row of db.prepare("SELECT id, margin_percent FROM tradesmen WHERE margin_percent IS NOT NULL").all() as { id: string; margin_percent: number }[]) {
    own.set(row.id, cleanMarginPercent(row.margin_percent));
  }
  return (tradesmanId) => own.get(tradesmanId) ?? usual;
}

/**
 * Changes the usual margin. Every price the admin hasn't set a figure for
 * follows it straight away, on the admin's screen and the customer's.
 * Prices already agreed don't move.
 */
export function setMarginPercent(db: Db, percent: number, now: number): number {
  if (!Number.isFinite(percent) || percent < 0 || percent > MAX_MARGIN_PERCENT) {
    throw badRequest(`Enter a margin between 0 and ${MAX_MARGIN_PERCENT}%.`, { marginPercent: `Enter a margin between 0 and ${MAX_MARGIN_PERCENT}%` });
  }
  const rounded = Math.round(percent * 10) / 10;
  const before = marginPercent(db);
  if (rounded === before) return before;
  db.transaction(() => {
    db.prepare("INSERT INTO meta (key, value) VALUES ('margin_percent', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(rounded));
    logEvent(db, { type: "settings.margin", actor: "admin", summary: `The usual margin was changed from ${formatPercent(before)} to ${formatPercent(rounded)}` }, now);
  })();
  return rounded;
}

/* ------------------------------ paying, and paying late ------------------------------ */

const meta = (db: Db, key: string): string | undefined => (db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined)?.value;
const setMeta = (db: Db, key: string, value: string): void => {
  db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
};

/** The most days a customer can be given to pay, and the most a private customer can be charged above the base rate. Past these it is a typing slip. */
export const MAX_PAYMENT_DAYS = 90;
export const MAX_HOUSEHOLD_PERCENT = 8;

/** The base rate's history as the admin has kept it, oldest first. */
export function baseRates(db: Db): RateChange[] {
  try {
    return cleanRates(JSON.parse(meta(db, "base_rates") ?? "null"));
  } catch {
    return cleanRates(null);
  }
}

/**
 * How long a customer has to pay, and what paying late costs a private
 * customer. These are quoted in the boxes a customer ticks, so each agreement
 * keeps a copy of them as they stood: changing one never changes what
 * somebody already agreed to.
 */
export function payTerms(db: Db, now: number): PayTerms {
  // Nothing saved yet reads as "not a number", which is what sends each one to its default.
  const saved = (key: string): number => Number(meta(db, key) ?? "unset");
  const days = saved("payment_days");
  const percent = saved("household_percent");
  return {
    paymentDays: Number.isInteger(days) && days >= 0 && days <= MAX_PAYMENT_DAYS ? days : DEFAULT_PAY_TERMS.paymentDays,
    householdPercent: Number.isFinite(percent) && percent >= 0 && percent <= MAX_HOUSEHOLD_PERCENT ? percent : DEFAULT_PAY_TERMS.householdPercent,
    basePercent: baseRateOn(baseRates(db), ukDay(now)),
  };
}

/**
 * Changes them. A new base rate is written into the history from today, so
 * interest on something already overdue is still worked out at the rate that
 * applied on each day it was late.
 */
export function setPayTerms(db: Db, input: Partial<PayTerms>, now: number): PayTerms {
  const before = payTerms(db, now);
  const { paymentDays, householdPercent, basePercent } = { ...before, ...input };
  if (!Number.isInteger(paymentDays) || paymentDays < 0 || paymentDays > MAX_PAYMENT_DAYS) {
    throw badRequest(`Enter how many days customers have to pay, up to ${MAX_PAYMENT_DAYS}.`, { paymentDays: `Enter a whole number of days, up to ${MAX_PAYMENT_DAYS}` });
  }
  if (!Number.isFinite(householdPercent) || householdPercent < 0 || householdPercent > MAX_HOUSEHOLD_PERCENT) {
    throw badRequest(`Enter the interest above the base rate, up to ${MAX_HOUSEHOLD_PERCENT}%.`, { householdPercent: `Enter a figure between 0 and ${MAX_HOUSEHOLD_PERCENT}` });
  }
  if (!Number.isFinite(basePercent) || basePercent < 0 || basePercent > 25) throw badRequest("Enter the Bank of England base rate, like 4 or 3.75.", { basePercent: "Enter the base rate as a percentage" });

  db.transaction(() => {
    const changes: string[] = [];
    if (paymentDays !== before.paymentDays) {
      setMeta(db, "payment_days", String(paymentDays));
      changes.push(`customers now have ${paymentDays} ${paymentDays === 1 ? "day" : "days"} to pay`);
    }
    const household = Math.round(householdPercent * 100) / 100;
    if (household !== before.householdPercent) {
      setMeta(db, "household_percent", String(household));
      changes.push(`late interest for private customers is ${percentWords(household)} above the base rate`);
    }
    const base = Math.round(basePercent * 100) / 100;
    if (base !== before.basePercent) {
      const today = ukDay(now);
      setMeta(db, "base_rates", JSON.stringify([...baseRates(db).filter((change) => change.from !== today), { from: today, percent: base }]));
      changes.push(`the base rate is ${percentWords(base)}`);
    }
    if (changes.length > 0) logEvent(db, { type: "settings.payment", actor: "admin", summary: `Payment terms changed: ${changes.join(", ")}` }, now);
  })();
  return payTerms(db, now);
}

/**
 * Which outside services the app is connected to, for showing the admin what
 * is switched on. It says which, never the keys.
 */
export function connections(env: Record<string, string | undefined> = process.env): ConnectionsDTO {
  const through = (channel: Channel) => {
    const senders = sendersFor(channel, env);
    // Named in the order they are tried. "Known only" when every one of them only reaches people it already has.
    return { name: senders.length > 0 ? senders.map((s) => s.name).join(", then ") : null, knownOnly: senders.length > 0 && senders.every((s) => s.knownOnly === true) };
  };
  const sms = through("sms");
  const email = through("email");
  return {
    sms: sms.name,
    email: email.name,
    knownOnly: { sms: sms.knownOnly, email: email.knownOnly },
    google: canSearch("google", env),
    company: canSearch("company", env),
    facebook: canSearch("facebook", env),
    card: cardsConnected(env),
  };
}
