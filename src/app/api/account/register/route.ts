import { registerSchema } from "@/lib/schemas";
import { db, secret } from "@/server/app";
import { resolveBase } from "@/server/base";
import { clientIp, handle, json, rateLimit, readJson } from "@/server/http";
import { sendCode } from "@/server/notify";
import { signupDTO, startSignup } from "@/server/signups";

const HOUR = 60 * 60_000;

/**
 * Signing up from the home page, as a tradesman or a customer, with no link
 * (Jordan, 3 December 2026). It only starts a sign-up: a code goes to the email
 * and another is texted to the mobile, and the account is made by
 * `/api/account/verify` once both come back. That is what keeps out people
 * making accounts to be nosy or to spam: each needs a real email and a real
 * UK mobile. A tradesman made this way sees no jobs until they've added two
 * things to their profile.
 */
export const POST = handle(async (request) => {
  // Counted before anything is read or sent: per address, as every other sign-up is, and for everyone at once.
  rateLimit("signup", clientIp(request), 20, HOUR);
  rateLimit("register-all", "all", 200, 24 * HOUR);
  const input = await readJson(request, registerSchema);
  const now = Date.now();
  const ctx = { now, secret: secret(), deliver: sendCode };
  const signup =
    input.kind === "tradesman"
      ? await startSignup(db(), { kind: "open-tradesman", email: input.email, password: input.password, name: input.name, businessName: input.businessName, phone: input.phone, trades: input.trades, base: await resolveBase(input.basePostcode, now) }, ctx)
      : await startSignup(db(), { kind: "open-customer", email: input.email, password: input.password, name: input.name, phone: input.phone }, ctx);
  return json({ signup: signupDTO(signup, now) }, { status: 202 });
});
