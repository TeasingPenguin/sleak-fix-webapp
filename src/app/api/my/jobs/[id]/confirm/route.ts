import { confirmTermsSchema } from "@/lib/schemas";
import { confirmTerms } from "@/server/agreements";
import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, rateLimit, readJson, requireCustomer, signerOf } from "@/server/http";
import { getJob } from "@/server/jobs";

type Ctx = { params: Promise<{ id: string }> };

/** A signed-in customer ticking the boxes for a price that was accepted for them on a job of theirs. */
export const POST = handle(async (request, { params }: Ctx) => {
  const account = await requireCustomer();
  const { id } = await params;
  rateLimit("accept", account.id, 20, 60_000);
  const job = getJob(db(), id);
  if (!job || job.customer_account_id !== account.id) throw notFound("That job isn't available.");
  const { pricePence, payingAs, agree, scopeSeen } = await readJson(request, confirmTermsSchema);
  confirmTerms(db(), job, pricePence, { payingAs, ticked: agree, scopeSeen }, signerOf(request, "account"), Date.now());
  return json({ ok: true });
});
