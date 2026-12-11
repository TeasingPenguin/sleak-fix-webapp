import type { AdminJob } from "./types";

/**
 * How a job got onto the board, in the admin's words (Jordan, 11 December 2026): whether the
 * customer wrote it themselves, or the admin (or one of their tools) put it in for them. A job
 * the customer posted is one whose words and pictures are theirs, and who can accept a price and
 * tick the terms themselves; one put in for them often has neither until they are sent the link.
 */
export function originWords(origin: AdminJob["origin"]): { short: string; long: string; customer: boolean } {
  switch (origin.how) {
    case "link":
      return { short: "Customer posted", long: "Posted by the customer, through their link", customer: true };
    case "account":
      return { short: "Customer posted", long: "Posted by the customer, from their account", customer: true };
    case "api":
      return { short: "Added by API", long: origin.keyName ? `Added for the customer by ${origin.keyName}, through the API` : "Added for the customer through the API", customer: false };
    default:
      return { short: "Added by you", long: "Added for the customer by you", customer: false };
  }
}
