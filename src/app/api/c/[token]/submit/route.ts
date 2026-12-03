import { customerJobSchema } from "@/lib/schemas";
import { db, secret } from "@/server/app";
import { clientIp, handle, json, rateLimit, readJson, requireLink, signerOf } from "@/server/http";
import { linkStatus, linkUnusable, submitJobViaLink } from "@/server/links";
import { currentAccount, isAdmin } from "@/server/session";

type Ctx = { params: Promise<{ token: string }> };

export const POST = handle(async (request, { params }: Ctx) => {
  const { token } = await params;
  rateLimit("submit", clientIp(request), 10, 60_000);
  const link = requireLink(token);
  // Say why straight away if the link can't take a job, before picking over what was sent.
  // (It is checked again, inside the transaction, when the job is created.)
  const status = linkStatus(link, Date.now());
  if (status !== "active") throw linkUnusable(status);
  const input = await readJson(request, customerJobSchema);
  // A customer who is signed in gets the job on their account as well as on this link.
  const account = await currentAccount();
  // The box they tick to send it is theirs to tick. The admin filling the form in from their preview sends the job without it:
  // nothing is written down as agreed by somebody who wasn't there.
  const signer = (await isAdmin()) ? undefined : signerOf(request, "link");
  const job = submitJobViaLink(db(), link.id, input, Date.now(), secret(), account?.kind === "customer" ? account.id : null, signer);
  return json({ id: job.id, ref: job.ref }, { status: 201 });
});
