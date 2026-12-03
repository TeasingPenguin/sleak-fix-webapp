import { acceptPriceSchema } from "@/lib/schemas";
import { acceptWithTerms } from "@/server/agreements";
import { db } from "@/server/app";
import { badRequest, notFound } from "@/server/errors";
import { clientIp, handle, json, rateLimit, readJson, requireLink, signerOf } from "@/server/http";
import { linkStatus } from "@/server/links";
import { awardQuote } from "@/server/quotes";
import { isAdmin } from "@/server/session";

type Ctx = { params: Promise<{ token: string }> };

/**
 * A customer accepting one of the prices on their job, from the page their
 * link opens. Only ever the job this link belongs to, only at the figure they
 * were looking at, and only with the boxes ticked: the acceptance and what
 * they agreed to are written down together.
 *
 * The admin pressing the same button from their preview is written down as
 * the admin, and ticks nothing: the customer is asked to do that themselves
 * the next time they open their job.
 */
export const POST = handle(async (request, { params }: Ctx) => {
  const { token } = await params;
  rateLimit("accept", clientIp(request), 20, 60_000);
  const link = requireLink(token);
  if (linkStatus(link, Date.now()) !== "used" || !link.job_id) throw notFound("This link isn't valid.");
  const { optionId, pricePence, payingAs, agree, scopeSeen } = await readJson(request, acceptPriceSchema);
  const now = Date.now();
  if (await isAdmin()) {
    const job = awardQuote(db(), link.job_id, optionId, now, { by: "customer", sawPence: pricePence, pressedBy: "admin" });
    return json({ status: job.status });
  }
  if (!payingAs) throw badRequest("Say how you're paying.", { payingAs: "Choose one" });
  if (scopeSeen === undefined) throw badRequest("Read what's included first.", { scopeSeen: "Read what's included first" });
  const job = acceptWithTerms(db(), link.job_id, optionId, pricePence, { payingAs, ticked: agree, scopeSeen }, signerOf(request, "link"), now);
  return json({ status: job.status });
});
