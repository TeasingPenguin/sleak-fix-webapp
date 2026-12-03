import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { clientIp, handle, json, rateLimit, requireLink, siteOrigin } from "@/server/http";
import { linkStatus } from "@/server/links";
import { startCardPayment } from "@/server/payments";

type Ctx = { params: Promise<{ token: string }> };

/**
 * Starts a card payment for whatever is owed on this link's job, and says
 * where to send the customer. Nothing is taken from the request but the link
 * itself: the amount is worked out on the server from the job.
 */
export const POST = handle(async (request, { params }: Ctx) => {
  const { token } = await params;
  rateLimit("pay", clientIp(request), 12, 10 * 60_000);
  const link = requireLink(token);
  if (linkStatus(link, Date.now()) !== "used" || !link.job_id) throw notFound("This link isn't valid.");
  // A handful an hour and a couple of dozen a day for any one job: each one is a checkout set up at the payment service.
  rateLimit("pay-job", link.job_id, 8, 60 * 60_000);
  rateLimit("pay-job-day", link.job_id, 24, 24 * 60 * 60_000);
  const { url, paymentId } = await startCardPayment(db(), link.job_id, { now: Date.now(), origin: siteOrigin(request) });
  return json({ url, paymentId });
});
