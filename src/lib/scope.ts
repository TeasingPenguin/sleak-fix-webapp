/**
 * What is and isn't part of a job, in each side's own words. The customer
 * writes what they want done and what they don't; each tradesman writes what
 * their price covers and what it doesn't. Each side is shown the other's and
 * agrees to it.
 */
export type Scope = { included: string; excluded: string };

/** The most either list can hold. */
export const SCOPE_MAX = 2000;

export const hasScope = (scope: Scope): boolean => scope.included !== "" || scope.excluded !== "";

/** Why photos matter, in the words a customer is shown. */
/** A customer can't send a job without one. The admin can, and adds them later. */
export const PHOTOS_NEEDED = "Add at least one photo or video of the job before you carry on.";

export const PHOTOS_MATTER =
  "Not only does this help with the accuracy of the scope of works, but it keeps it recorded on the website to help with any potential disputes about what's included and what's not included.";

/** Why to write both lists, wherever either side is asked for them. */
export const SCOPE_MATTERS = "Please declare everything you want included or done, and anything you want left out. It covers you, and helps prevent mistakes before they happen.";

/** Why a tradesman should fill in both. */
export const TRADE_SCOPE_MATTERS = "List everything your price covers, then anything it doesn't. It covers you, and helps prevent mistakes before they happen. The customer sees this and agrees to it.";

/** A UK or international phone number, however it's spaced. Not any long run of digits, or a list of measurements would be one. */
const PHONE = /(?:\+|\b00)[ ().-]*\d(?:[ ().-]*\d){8,}|\b(?:44|0)(?:[ ().-]*\d){9,10}/;
const CONTACT = /@|https?:|www\.|\w\.(?:co|com|uk|net|org)\b/i;
const MONEY = /£|\bGBP\b|\b\d[\d,.]*\s*(?:pounds?|quid)\b/i;

/**
 * What is wrong with a list, or null. These go word for word to somebody who
 * mustn't be given a way to get in touch or, from a tradesman, a figure. It is
 * refused rather than quietly trimmed, so both sides always agree to the
 * same words.
 */
export function scopeProblem(text: string, from: "customer" | "tradesman", names: string[] = []): string | null {
  if (PHONE.test(text) || CONTACT.test(text)) return "Take out any phone numbers, emails or web addresses";
  if (from === "tradesman") {
    if (MONEY.test(text)) return "Take out any prices. Your price goes in its own box";
    // As whole words, so somebody called Mark can still write "marking out".
    const words = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `;
    if (names.some((name) => name.trim().length >= 4 && words.includes(` ${name.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `))) return "Take out your name. The customer sees it once they've accepted";
  }
  return null;
}
