import type { Movable } from "./stages";
import type { AdminJob } from "./types";

/** What the stage rules need to know about a job. */
export function movableOf(job: AdminJob): Movable {
  return {
    status: job.status,
    invoice: job.invoice,
    internal: job.internal,
    teamJob: job.teamJob,
    hasWinner: Boolean(job.awardedQuoteId),
    livePrices: job.quotes.filter((q) => q.status === "submitted").length,
    archivedFrom: job.archivedFrom,
  };
}
