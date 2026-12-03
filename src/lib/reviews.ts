import { scopeProblem } from "./scope";

/**
 * Reviews both ways once a job is finished: the customer rates the tradesman,
 * and the tradesman rates the customer, each on what matters about the other.
 * Stars count straight away; written words wait for the admin, because they go
 * to strangers and could say who somebody is.
 *
 * There is no "pays on time" for a customer: a tradesman is never told whether
 * a customer has paid (they are paid by the business either way), so it isn't
 * theirs to rate.
 */

export const FOR_TRADESMAN = [
  { id: "quality", label: "Quality of work" },
  { id: "punctuality", label: "Punctuality" },
  { id: "communication", label: "Communication" },
  { id: "friendliness", label: "Friendliness" },
  { id: "tidiness", label: "Tidiness" },
] as const;

export const FOR_CUSTOMER = [
  { id: "communication", label: "Communication" },
  { id: "friendliness", label: "Friendliness" },
  { id: "ready", label: "Ready and access as agreed" },
  { id: "described", label: "Job as described" },
] as const;

export type ReviewBy = "customer" | "tradesman";
/** What the reviewer rates the other side on. */
export const attributesFrom = (by: ReviewBy) => (by === "customer" ? FOR_TRADESMAN : FOR_CUSTOMER);

export const COMMENT_MAX = 500;

/** What's wrong with written words for a review, or null. Refused rather than trimmed. */
export function commentProblem(text: string, names: string[]): string | null {
  if (text.length > COMMENT_MAX) return `Keep it under ${COMMENT_MAX} characters`;
  const contact = scopeProblem(text, "customer");
  if (contact) return contact;
  const words = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  if (names.some((name) => name.trim().length >= 3 && words.includes(` ${name.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `))) return "Leave names out. Reviews are read by people who don't know who anybody is yet";
  return null;
}
