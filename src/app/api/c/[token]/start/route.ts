import { startSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { forbidden, notFound } from "@/server/errors";
import { clientIp, handle, json, rateLimit, readJson, requireLink } from "@/server/http";
import { getJob } from "@/server/jobs";
import { linkStatus } from "@/server/links";
import { isAdmin } from "@/server/session";
import { agreeStart, suggestStart } from "@/server/startdate";

type Ctx = { params: Promise<{ token: string }> };

/** A customer suggesting a day and time for the visit, or agreeing to the tradesman's. Theirs to say: the admin, looking at their page, is refused. */
export const POST = handle(async (request, { params }: Ctx) => {
  const { token } = await params;
  rateLimit("start-date", clientIp(request), 20, 10 * 60_000);
  const { action, startOn, startTime } = await readJson(request, startSchema);
  if (await isAdmin()) throw forbidden("Only the customer can agree a date. Send them their link.");
  const link = requireLink(token);
  const job = linkStatus(link, Date.now()) === "used" && link.job_id ? getJob(db(), link.job_id) : undefined;
  if (!job) throw notFound("This link isn't valid.");
  (action === "agree" ? agreeStart : suggestStart)(db(), job.id, "customer", { day: startOn, time: startTime }, Date.now());
  return json({ ok: true });
});
