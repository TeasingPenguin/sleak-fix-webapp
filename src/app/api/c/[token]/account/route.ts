import { customerSignUpSchema } from "@/lib/schemas";
import { db, secret } from "@/server/app";
import { conflict } from "@/server/errors";
import { clientIp, handle, json, rateLimit, readJson, requireLink } from "@/server/http";
import { linkStatus } from "@/server/links";
import { sendCode } from "@/server/notify";
import { signupDTO, startSignup } from "@/server/signups";

type Ctx = { params: Promise<{ token: string }> };

/**
 * Starts turning a customer's link into an account, once they have posted a
 * job through it. Holding the link is what says they are that customer, so
 * there is no open sign-up: only people who have been sent a link can do this.
 * A code goes to their email and another to their phone, and the account is
 * made by `/api/account/verify` once both have come back.
 */
export const POST = handle(async (request, { params }: Ctx) => {
  const { token } = await params;
  const link = requireLink(token);
  rateLimit("signup", clientIp(request), 20, 60 * 60_000);
  if (linkStatus(link, Date.now()) !== "used" || !link.job_id) throw conflict("Send your job first, then you can save your details.", "link_unused");
  // Each go sends a text and an email, so one link only gets a few an hour whatever address it comes from.
  rateLimit("signup-for", link.id, 6, 60 * 60_000);

  const input = await readJson(request, customerSignUpSchema);
  const now = Date.now();
  const signup = await startSignup(db(), { kind: "customer", linkId: link.id, jobId: link.job_id, isDemo: link.is_demo === 1, ...input }, { now, secret: secret(), deliver: sendCode });
  return json({ signup: signupDTO(signup, now) }, { status: 202 });
});
