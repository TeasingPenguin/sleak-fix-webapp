import { resendSchema } from "@/lib/schemas";
import { db, secret } from "@/server/app";
import { clientIp, handle, json, rateLimit, readJson } from "@/server/http";
import { sendCode } from "@/server/notify";
import { resendCode, signupDTO } from "@/server/signups";

/** Sends a fresh code to the email or the phone of a sign-up that is still waiting. A few times at most, and not straight after the last. */
export const POST = handle(async (request) => {
  rateLimit("resend", clientIp(request), 12, 10 * 60_000);
  const { signupId, channel } = await readJson(request, resendSchema);
  const now = Date.now();
  const signup = await resendCode(db(), signupId, channel, { now, secret: secret(), deliver: sendCode });
  return json({ signup: signupDTO(signup, now) });
});
