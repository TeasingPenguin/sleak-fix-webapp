import { isWonStatus } from "@/lib/categories";
import { formatPence } from "@/lib/format";
import type { JobDTO, QuoteDTO } from "@/lib/types";

/** Prices that are still in play: sent and not withdrawn. */
export function liveQuotes(quotes: QuoteDTO[]): QuoteDTO[] {
  return quotes.filter((q) => q.status !== "withdrawn");
}

export type PinBadge = { kind: "count"; count: number } | { kind: "priced" } | { kind: "won" } | { kind: "awarded" } | null;

/** The small marker on the corner of a pin, which means something different to each kind of viewer. */
export function pinBadge(job: JobDTO): PinBadge {
  if (job.role === "admin") {
    if (isWonStatus(job.status)) return { kind: "awarded" };
    const count = liveQuotes(job.quotes).length;
    return count > 0 ? { kind: "count", count } : null;
  }
  if (job.role === "tradesman") {
    if (job.won) return { kind: "won" };
    return job.myQuote && job.myQuote.status === "submitted" ? { kind: "priced" } : null;
  }
  if (isWonStatus(job.status)) return { kind: "awarded" };
  // A customer's own pin counts the prices waiting for them to choose from.
  return job.options.length > 0 ? { kind: "count", count: job.options.length } : null;
}

export type Tone = "neutral" | "brand" | "green" | "amber";

/** One line about where a job stands for this viewer, shown on hover cards and in lists. */
export function roleLine(job: JobDTO): { text: string; tone: Tone } {
  if (job.role === "admin") {
    if (job.status === "awarded" || job.status === "in_progress") {
      const winner = job.quotes.find((q) => q.id === job.awardedQuoteId);
      const label = job.status === "awarded" ? "Awarded" : "In progress";
      return { text: winner ? `${label} · ${formatPence(winner.amountPence)}` : label, tone: "green" };
    }
    if (job.status === "completed") {
      if (job.invoice?.status === "paid") return { text: `Completed · paid ${formatPence(job.invoice.totalPence)}`, tone: "green" };
      return { text: job.invoice ? `Completed · ${formatPence(job.invoice.totalPence)} to pay` : "Completed", tone: "green" };
    }
    if (job.status === "paused") return { text: "Paused · hidden from tradesmen", tone: "amber" };
    if (job.status === "archived") return { text: "Archived", tone: "neutral" };
    const live = liveQuotes(job.quotes);
    if (live.length === 0) return { text: "No prices yet", tone: "neutral" };
    const lowest = Math.min(...live.map((q) => q.amountPence));
    return { text: `${live.length} ${live.length === 1 ? "price" : "prices"} · from ${formatPence(lowest)}`, tone: "brand" };
  }
  if (job.role === "tradesman") {
    const q = job.myQuote;
    if (job.won) {
      const price = formatPence(q?.amountPence ?? 0);
      if (job.status === "in_progress") return { text: `Yours · in progress · ${price}`, tone: "green" };
      if (job.status === "completed") return { text: `Finished · ${price}`, tone: "green" };
      return { text: `You won this · ${price}`, tone: "green" };
    }
    if (!q || q.status === "withdrawn") return job.status === "open" ? { text: "Not priced yet", tone: "neutral" } : { text: "Closed", tone: "neutral" };
    if (q.status === "declined") return { text: "Went to someone else", tone: "neutral" };
    if (job.status === "paused") return { text: `On hold · you said ${formatPence(q.amountPence)}`, tone: "amber" };
    if (job.status !== "open") return { text: "Closed", tone: "neutral" };
    return { text: `Your price · ${formatPence(q.amountPence)}`, tone: "brand" };
  }
  if (job.status === "awarded") return { text: job.awardedTo ? `Matched with ${job.awardedTo}` : "Tradesman matched", tone: "green" };
  if (job.status === "in_progress") return { text: job.awardedTo ? `${job.awardedTo} is on the job` : "Work booked in", tone: "green" };
  if (job.status === "completed") return { text: "Job complete", tone: "green" };
  if (job.options.length > 0) {
    const lowest = Math.min(...job.options.map((o) => o.pricePence));
    return { text: job.options.length === 1 ? `1 price to accept · ${formatPence(lowest)}` : `${job.options.length} prices · from ${formatPence(lowest)}`, tone: "brand" };
  }
  if (job.quoteCount > 0) return { text: `${job.quoteCount} ${job.quoteCount === 1 ? "price" : "prices"} in so far`, tone: "brand" };
  return { text: "Collecting prices", tone: "neutral" };
}

/** Whether this job should have a pin on this viewer's map. */
export function showsOnMap(job: JobDTO): boolean {
  if (job.role === "tradesman") return job.status === "open" || job.won;
  return true;
}
