import { scopeSchema } from "@/lib/schemas";
import { db, secret } from "@/server/app";
import { forbidden, notFound } from "@/server/errors";
import { clientIp, handle, json, rateLimit, readJson, requireLink } from "@/server/http";
import { changeScope, getJob } from "@/server/jobs";
import { linkStatus } from "@/server/links";
import { isAdmin } from "@/server/session";

type Ctx = { params: Promise<{ token: string }> };

/** A customer changing what they want done and left out. Their words: the admin uses the job editor, which says so. */
export const PUT = handle(async (request, { params }: Ctx) => {
  const { token } = await params;
  rateLimit("scope", clientIp(request), 20, 10 * 60_000);
  const input = await readJson(request, scopeSchema);
  if (await isAdmin()) throw forbidden("Only the customer can change this here. Use Edit on the job instead.");
  const link = requireLink(token);
  const job = linkStatus(link, Date.now()) === "used" && link.job_id ? getJob(db(), link.job_id) : undefined;
  if (!job) throw notFound("This link isn't valid.");
  changeScope(db(), job.id, input, Date.now(), secret());
  return json({ ok: true });
});
