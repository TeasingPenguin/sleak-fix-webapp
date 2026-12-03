import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, rateLimit, requireCustomer, siteOrigin } from "@/server/http";
import { getJob } from "@/server/jobs";
import { startCardPayment } from "@/server/payments";

type Ctx = { params: Promise<{ id: string }> };

/** A signed-in customer starting a card payment for a job of theirs. The amount is the server's to work out. */
export const POST = handle(async (request, { params }: Ctx) => {
  const account = await requireCustomer();
  const { id } = await params;
  rateLimit("pay", account.id, 12, 10 * 60_000);
  const job = getJob(db(), id);
  if (!job || job.customer_account_id !== account.id) throw notFound("That job isn't available.");
  // A handful an hour and a couple of dozen a day for any one job: each one is a checkout set up at the payment service.
  rateLimit("pay-job", job.id, 8, 60 * 60_000);
  rateLimit("pay-job-day", job.id, 24, 24 * 60 * 60_000);
  const { url, paymentId } = await startCardPayment(db(), job.id, { now: Date.now(), origin: siteOrigin(request) });
  return json({ url, paymentId });
});
