import { scopeSchema } from "@/lib/schemas";
import { db, secret } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, rateLimit, readJson, requireCustomer } from "@/server/http";
import { changeScope, getJob } from "@/server/jobs";

type Ctx = { params: Promise<{ id: string }> };

/** A signed-in customer changing what they want done and left out. */
export const PUT = handle(async (request, { params }: Ctx) => {
  const account = await requireCustomer();
  const { id } = await params;
  rateLimit("scope", account.id, 20, 10 * 60_000);
  const input = await readJson(request, scopeSchema);
  const job = getJob(db(), id);
  if (!job || job.customer_account_id !== account.id) throw notFound("That job isn't available.");
  changeScope(db(), job.id, input, Date.now(), secret());
  return json({ ok: true });
});
