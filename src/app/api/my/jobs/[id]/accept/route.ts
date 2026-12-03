import { acceptPriceSchema } from "@/lib/schemas";
import { acceptWithTerms } from "@/server/agreements";
import { db } from "@/server/app";
import { badRequest, notFound } from "@/server/errors";
import { handle, json, rateLimit, readJson, requireCustomer, signerOf } from "@/server/http";
import { getJob } from "@/server/jobs";

type Ctx = { params: Promise<{ id: string }> };

/** A signed-in customer accepting one of the prices on a job of theirs, boxes ticked. Somebody else's job is reported exactly like one that doesn't exist. */
export const POST = handle(async (request, { params }: Ctx) => {
  const account = await requireCustomer();
  const { id } = await params;
  rateLimit("accept", account.id, 20, 60_000);
  const job = getJob(db(), id);
  if (!job || job.customer_account_id !== account.id) throw notFound("That job isn't available.");
  const { optionId, pricePence, payingAs, agree, scopeSeen } = await readJson(request, acceptPriceSchema);
  if (!payingAs) throw badRequest("Say how you're paying.", { payingAs: "Choose one" });
  if (scopeSeen === undefined) throw badRequest("Read what's included first.", { scopeSeen: "Read what's included first" });
  const moved = acceptWithTerms(db(), job.id, optionId, pricePence, { payingAs, ticked: agree, scopeSeen }, signerOf(request, "account"), Date.now());
  return json({ status: moved.status });
});
