import { confirmTermsSchema } from "@/lib/schemas";
import { confirmTerms } from "@/server/agreements";
import { db } from "@/server/app";
import { forbidden, notFound } from "@/server/errors";
import { clientIp, handle, json, rateLimit, readJson, requireLink, signerOf } from "@/server/http";
import { getJob } from "@/server/jobs";
import { linkStatus } from "@/server/links";
import { isAdmin } from "@/server/session";

type Ctx = { params: Promise<{ token: string }> };

/**
 * A customer ticking the boxes for a price that was accepted for them. Theirs
 * alone to do: the admin, looking at this page as its customer, is refused.
 */
export const POST = handle(async (request, { params }: Ctx) => {
  const { token } = await params;
  rateLimit("accept", clientIp(request), 20, 60_000);
  const link = requireLink(token);
  const job = linkStatus(link, Date.now()) === "used" && link.job_id ? getJob(db(), link.job_id) : undefined;
  if (!job) throw notFound("This link isn't valid.");
  const { pricePence, payingAs, agree, scopeSeen } = await readJson(request, confirmTermsSchema);
  if (await isAdmin()) throw forbidden("Only the customer can tick these. Send them their link and they'll be asked when they open it.");
  confirmTerms(db(), job, pricePence, { payingAs, ticked: agree, scopeSeen }, signerOf(request, "link"), Date.now());
  return json({ ok: true });
});
