import type { AdminJob } from "./types";
import { ukMoment } from "./visit";

const work = ["Awarded", "Booked", "In progress", "Work finished"] as const;
export const pipelines = {
  Incoming: ["New enquiry", "Open for prices", "Prices received", "Needs assignment"],
  Internal: [...work, "Awaiting payment", "Complete"],
  Subcontractors: [...work, "Awaiting customer payment", "Awaiting subcontractor payment", "Complete"],
} as const;
export type Pipeline = keyof typeof pipelines;

export function pipelineOf(job: AdminJob): Pipeline {
  if (job.internal || job.teamJob) return "Internal";
  return job.awardedQuoteId || job.invoice ? "Subcontractors" : "Incoming";
}

// Payment columns are projections of the two ledgers. Moving a card must never settle a bill.
export function stepOf(job: AdminJob, now: number) {
  const pipeline = pipelineOf(job);
  if (pipeline === "Incoming") {
    if (job.status === "paused") return "New enquiry";
    if (job.status !== "open") return "Needs assignment";
    return job.quotes.some(q => q.status === "submitted") ? "Prices received" : "Open for prices";
  }
  if (job.status === "awarded") return "Awarded";
  if (job.status === "in_progress") {
    const start = job.start;
    return start?.agreed && start.time && ukMoment(start.on, start.time) > now ? "Booked" : "In progress";
  }
  const settled = job.bill.pricePence != null && job.bill.duePence === 0;
  if (!settled && !job.bill.asked) return "Work finished";
  if (!settled) return pipeline === "Internal" ? "Awaiting payment" : "Awaiting customer payment";
  if (pipeline === "Internal" || job.invoice?.status === "paid") return "Complete";
  return job.invoice && (job.workSubmittedAt != null || (job.invoice.photos.before > 0 && job.invoice.photos.after > 0)) ? "Awaiting subcontractor payment" : "Work finished";
}

export function boardMoney(jobs: AdminJob[]) {
  const totals = { outstanding: 0, received: 0, owed: 0, scheduled: 0, gross: 0 };
  for (const job of jobs) {
    if (job.isDemo || job.status === "archived") continue;
    const { bill, invoice, payout } = job;
    totals.received += bill.paidPence - (job.refunded ?? 0);
    if (job.status !== "completed") continue;
    totals.outstanding += bill.duePence;
    if (invoice?.status === "due") {
      totals.owed += invoice.totalPence;
      if (payout?.state === "scheduled") totals.scheduled += payout.amountPence ?? invoice.totalPence;
    }
    // A refund of excess cash does not reduce the agreed charge. Deduct recorded job costs once.
    if (bill.pricePence != null && (invoice || pipelineOf(job) === "Internal"))
      totals.gross +=
        bill.pricePence -
        Math.max(0, (job.refunded ?? 0) - Math.max(0, bill.paidPence - bill.pricePence - bill.lateFeePence)) +
        bill.lateFeePence -
        (invoice?.totalPence ?? 0) -
        (job.directCosts ?? 0);
  }
  return totals;
}
