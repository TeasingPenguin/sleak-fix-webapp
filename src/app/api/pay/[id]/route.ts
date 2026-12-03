import type { PaidState } from "@/lib/types";
import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { rateTake } from "@/server/guard";
import { clientIp, handle, json, rateLimit } from "@/server/http";
import { getPayment, syncPayment } from "@/server/payments";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Where a card payment has got to, for the page a customer lands on when the
 * payment service sends them back. Asking is what makes the app go and find
 * out: the answer always comes from the payment service, never from the fact
 * that somebody arrived at the "paid" address.
 *
 * Whoever asks needs the payment's own id, which is long, random, and only
 * ever given to the person who started it. It says how much and whether it
 * went through. Not whose it is, or which job.
 */
export const GET = handle(async (request, { params }: Ctx) => {
  const { id } = await params;
  rateLimit("paid", clientIp(request), 60, 60_000);
  const found = getPayment(db(), id);
  if (!found || found.method !== "card") throw notFound("We couldn't find that payment.");
  // Somebody who has just come back from paying gets a fresh answer straight away: the first few askings of a
  // payment are always put to the payment service. After that it is asked at its usual, slower pace, so a page
  // left open on an unpaid checkout can't use up the day's questions.
  const fresh = found.status === "open" && rateTake("pay-fresh", id, 4, 5 * 60_000);
  const payment = (await syncPayment(db(), id, { now: Date.now(), force: fresh })) ?? found;
  return json({ status: payment.status, amountPence: payment.amount_pence } satisfies PaidState);
});
