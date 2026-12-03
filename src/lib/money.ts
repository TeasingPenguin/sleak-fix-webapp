import type { VatMode } from "./categories";

/** The standard UK rate, as a whole percentage. */
export const VAT_PERCENT = 20;

export type Totals = {
  /** Before VAT. */
  netPence: number;
  vatPence: number;
  /** What actually changes hands. */
  totalPence: number;
};

/**
 * Works a price out into net, VAT and total from how the tradesman gave it:
 * with no VAT to add, with VAT already inside it, or with VAT to go on top.
 *
 * This is ordinary 20% VAT and nothing cleverer. It knows nothing of CIS
 * deductions or the VAT reverse charge for construction; where those apply
 * the admin changes the invoice's amount by hand.
 */
export function invoiceTotals(amountPence: number, vatMode: VatMode): Totals {
  if (vatMode === "plus") {
    const vatPence = Math.round((amountPence * VAT_PERCENT) / 100);
    return { netPence: amountPence, vatPence, totalPence: amountPence + vatPence };
  }
  if (vatMode === "inc") {
    const vatPence = Math.round((amountPence * VAT_PERCENT) / (100 + VAT_PERCENT));
    return { netPence: amountPence - vatPence, vatPence, totalPence: amountPence };
  }
  return { netPence: amountPence, vatPence: 0, totalPence: amountPence };
}

/**
 * What is left of the customer's price after paying the tradesman, or null
 * until both figures are known. A plain subtraction of the two totals, so it
 * is only as right as the figures typed in.
 */
export function marginPence(customerPricePence: number | null, tradesmanTotalPence: number | null): number | null {
  if (customerPricePence == null || tradesmanTotalPence == null) return null;
  return customerPricePence - tradesmanTotalPence;
}

/* ---------------------------- what the customer sees ---------------------------- */

/** What goes on top of a tradesman's price to make the customer's, unless the admin sets a figure. A whole percentage. */
export const DEFAULT_MARGIN_PERCENT = 40;

/** The most a margin setting may be. Above this it is far more likely a typing slip than a plan. */
export const MAX_MARGIN_PERCENT = 500;

/** A margin setting as it should be used: the default when missing or silly, never below nothing. */
export function cleanMarginPercent(value: unknown): number {
  const percent = typeof value === "string" ? Number.parseFloat(value) : typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(percent) || percent < 0 || percent > MAX_MARGIN_PERCENT) return DEFAULT_MARGIN_PERCENT;
  return percent;
}

/**
 * The customer's price for a tradesman's price: what the tradesman is paid,
 * VAT and all, plus the margin, to the nearest pound. A customer is shown this
 * as one figure and never how it is made up.
 */
export function withMargin(costPence: number, marginPercent: number): number {
  return Math.max(100, Math.round((costPence * (100 + marginPercent)) / 10_000) * 100);
}

/**
 * The margin a customer's price leaves on a tradesman's, as a percentage of
 * the tradesman's, to one decimal place. Null when there is nothing to work
 * it out against.
 */
export function marginPercentOf(pricePence: number, costPence: number): number | null {
  if (costPence <= 0) return null;
  return Math.round(((pricePence - costPence) / costPence) * 1000) / 10;
}

/**
 * The margin to show for a customer's price. Prices are rounded to the pound,
 * so a margin typed as 50% on £245 gives £368, which worked backwards is
 * 50.2%. Showing that would look like a mistake, so this gives back the
 * tidiest margin that produces exactly this price: a whole number if one
 * does, then a half, and only otherwise the figure to one decimal place.
 */
export function shownMarginPercent(pricePence: number, costPence: number): number | null {
  const exact = marginPercentOf(pricePence, costPence);
  if (exact === null) return null;
  for (const tidy of [Math.round(exact), Math.round(exact * 2) / 2]) {
    if (tidy >= 0 && withMargin(costPence, tidy) === pricePence) return tidy;
  }
  return exact;
}

/** `40` → `"40%"`, `37.5` → `"37.5%"`, `-5` → `"−5%"`. */
export function formatPercent(percent: number): string {
  const text = Number.isInteger(percent) ? String(Math.abs(percent)) : Math.abs(percent).toFixed(1);
  return `${percent < 0 ? "−" : ""}${text}%`;
}

/* -------------------------------- bank details -------------------------------- */

/** `"123456"`, `"12 34 56"` or `"12-34-56"` → `"12-34-56"`. Null when it isn't six digits. */
export function normaliseSortCode(input: string): string | null {
  const digits = input.replace(/[\s-]/g, "");
  if (!/^\d{6}$/.test(digits)) return null;
  return `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
}

/**
 * UK account numbers are eight digits. A few older ones are six or seven and
 * are written with zeros in front, which is what this does. Null for anything else.
 */
export function normaliseAccountNumber(input: string): string | null {
  const digits = input.replace(/[\s-]/g, "");
  if (!/^\d{6,8}$/.test(digits)) return null;
  return digits.padStart(8, "0");
}

/** `"12345678"` → `"••••5678"`. */
export function maskAccountNumber(accountNumber: string): string {
  return `••••${accountNumber.slice(-4)}`;
}
