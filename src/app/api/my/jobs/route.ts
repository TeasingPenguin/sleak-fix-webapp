import { customerJobSchema } from "@/lib/schemas";
import { db, secret } from "@/server/app";
import { handle, json, rateLimit, readJson, requireCustomer, signerOf } from "@/server/http";
import { submitJobViaAccount } from "@/server/links";

/** A signed-in customer posting another job. No link needed: the account is what says who they are. */
export const POST = handle(async (request) => {
  const account = await requireCustomer();
  // Generous for a real customer, tight enough that a stolen login can't flood the map.
  rateLimit("my-jobs", account.id, 6, 60 * 60_000);
  const input = await readJson(request, customerJobSchema);
  const job = submitJobViaAccount(db(), account, input, Date.now(), secret(), signerOf(request, "account"));
  return json({ id: job.id, ref: job.ref }, { status: 201 });
});
