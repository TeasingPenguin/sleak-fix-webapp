import { startSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, rateLimit, readJson, requireCustomer } from "@/server/http";
import { getJob } from "@/server/jobs";
import { agreeStart, suggestStart } from "@/server/startdate";

type Ctx = { params: Promise<{ id: string }> };

/** A signed-in customer suggesting a day and time for the visit, or agreeing to the tradesman's. */
export const POST = handle(async (request, { params }: Ctx) => {
  const account = await requireCustomer();
  const { id } = await params;
  rateLimit("start-date", account.id, 20, 10 * 60_000);
  const { action, startOn, startTime } = await readJson(request, startSchema);
  const job = getJob(db(), id);
  if (!job || job.customer_account_id !== account.id) throw notFound("That job isn't available.");
  (action === "agree" ? agreeStart : suggestStart)(db(), job.id, "customer", { day: startOn, time: startTime }, Date.now());
  return json({ ok: true });
});
