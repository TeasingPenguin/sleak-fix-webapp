import type { PayingAs } from "./terms";

/**
 * What paying late costs, worked out from dates. Pure sums: nothing here
 * charges anybody. The admin is shown the figure and decides whether to add
 * it to what a customer owes.
 *
 * Two different rules, because the law has two:
 *
 * - A private customer is charged simple interest at a modest rate above the
 *   Bank of England base rate (the rate above it is a setting, and is in the
 *   terms they agreed to). No fixed fees: a charge that is out of proportion
 *   to what being paid late costs is an unfair term, and unenforceable.
 * - A business owes statutory interest under the Late Payment of Commercial
 *   Debts (Interest) Act 1998: 8% a year above the "reference rate", which is
 *   the base rate as it stood on the last 30 June or 31 December, plus a fixed
 *   sum that depends on the size of the debt.
 *
 * Every day here is a calendar day in the UK, written `YYYY-MM-DD`.
 */

/** The base rate from a day onwards. A list of these, oldest first, is the rate's history. */
export type RateChange = { from: string; percent: number };

/**
 * The base rate's recent history, for when the admin has never set it. The
 * 3.75% is what applied on 30 June 2026, which makes it the reference rate
 * for business debts for the rest of that year.
 */
export const DEFAULT_BASE_RATES: RateChange[] = [
  { from: "2025-12-18", percent: 3.75 },
  { from: "2026-11-05", percent: 4 },
];

/** What the law adds to the reference rate for a business debt, in percent a year. */
export const STATUTORY_PERCENT = 8;

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const asUtc = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);

export function isIsoDay(value: unknown): value is string {
  return typeof value === "string" && ISO.test(value) && !Number.isNaN(asUtc(value));
}

/** A day so many days after another (or before, with a minus). */
export function addDays(iso: string, days: number): string {
  return new Date(asUtc(iso) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Whole days from one day to another: nought for the same day, negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((asUtc(to) - asUtc(from)) / 86_400_000);
}

/** The day in the UK that a moment falls on. */
export function ukDay(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(ms);
}

/** A history tidied for use: real entries only, oldest first. Falls back to the built-in one when nothing usable is left. */
export function cleanRates(history: unknown): RateChange[] {
  const rows = Array.isArray(history)
    ? history.filter((row): row is RateChange => Boolean(row) && isIsoDay((row as RateChange).from) && typeof (row as RateChange).percent === "number" && (row as RateChange).percent >= 0 && (row as RateChange).percent <= 25)
    : [];
  if (rows.length === 0) return DEFAULT_BASE_RATES;
  return [...rows].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
}

/** The base rate in force on a day. Before the history starts, its first figure. */
export function baseRateOn(history: RateChange[], day: string): number {
  let rate = history[0]?.percent ?? 0;
  for (const change of history) {
    if (change.from <= day) rate = change.percent;
    else break;
  }
  return rate;
}

/**
 * The reference rate for a business debt on a day: the base rate on the 31
 * December before it for January to June, and on the 30 June before it for
 * July to December. It stays put for six months whatever the base rate does.
 */
export function referenceRateOn(history: RateChange[], day: string): number {
  const year = Number(day.slice(0, 4));
  const firstHalf = Number(day.slice(5, 7)) <= 6;
  return baseRateOn(history, firstHalf ? `${year - 1}-12-31` : `${year}-06-30`);
}

/** The fixed sum the law gives a business that is paid late, by the size of the debt. In pence. */
export function fixedSumPence(debtPence: number): number {
  if (debtPence < 100_000) return 4_000;
  if (debtPence < 1_000_000) return 7_000;
  return 10_000;
}

export type LateCharge = {
  /** Whole days past the day it was due. Nought when it isn't late. */
  daysLate: number;
  /** The yearly rate being charged today, in percent. */
  ratePercent: number;
  interestPence: number;
  /** The fixed sum, for a business. Nought for a private customer. */
  fixedPence: number;
  totalPence: number;
};

/** The most days interest is ever worked out over: ten years. Past that it is a job for a court, not a sum. */
const MAX_DAYS = 3_660;

/**
 * What could be added to an overdue amount today. Interest is simple, never
 * compound, and runs from the day after the due date. Each day is charged at
 * the rate that applied on that day.
 */
export function lateCharge(input: { amountPence: number; dueDay: string; today: string; payingAs: PayingAs; history: RateChange[]; householdPercent: number }): LateCharge {
  const { amountPence, dueDay, today, payingAs, history, householdPercent } = input;
  const rateOn = (day: string) => (payingAs === "business" ? STATUTORY_PERCENT + referenceRateOn(history, day) : householdPercent + baseRateOn(history, day));
  const daysLate = Math.max(0, Math.min(MAX_DAYS, daysBetween(dueDay, today)));
  const ratePercent = rateOn(today);
  if (daysLate === 0 || amountPence <= 0) return { daysLate: 0, ratePercent, interestPence: 0, fixedPence: 0, totalPence: 0 };

  let interest = 0;
  for (let day = 1; day <= daysLate; day++) interest += (amountPence * rateOn(addDays(dueDay, day))) / 100 / 365;
  const interestPence = Math.round(interest);
  const fixedPence = payingAs === "business" ? fixedSumPence(amountPence) : 0;
  return { daysLate, ratePercent, interestPence, fixedPence, totalPence: interestPence + fixedPence };
}

/** The last day a private customer can cancel on, having accepted at `acceptedAt`: fourteen days after the day they accepted. */
export function coolingOffEnds(acceptedAt: number, days: number): string {
  return addDays(ukDay(acceptedAt), days);
}
