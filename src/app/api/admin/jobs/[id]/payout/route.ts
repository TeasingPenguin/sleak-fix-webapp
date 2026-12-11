import { payoutSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { requireJob } from "@/server/jobs";
import { markReversed, payNowByStripe, payoutForJob, resumePayout, stopPayout } from "@/server/payouts";

type Ctx = { params: Promise<{ id: string }> };

/**
 * The admin's say over paying a job's tradesman through Stripe (payouts.ts):
 * stop the automatic payout or let it go again, pay by Stripe now (which also
 * tries a failed one again), or record that a sent one was reversed in
 * Stripe. Paying by bank transfer is still the Paid stage, with a note.
 */
export const POST = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const input = await readJson(request, payoutSchema);
  const now = Date.now();
  requireJob(db(), id);
  if (input.action === "stop") stopPayout(db(), id, now);
  else if (input.action === "resume") resumePayout(db(), id, now);
  else if (input.action === "now") await payNowByStripe(db(), id, { withoutPhotos: input.withoutPhotos }, { now });
  else await markReversed(db(), id, { now });
  return json({ payout: payoutForJob(db(), requireJob(db(), id), Date.now()) });
});
