import { ukMobile } from "@/lib/format";
import { verifySchema } from "@/lib/schemas";
import { meDTO } from "@/server/accounts";
import { db, secret } from "@/server/app";
import { AppError } from "@/server/errors";
import { clientIp, handle, json, rateLimit, readJson } from "@/server/http";
import { markVerified } from "@/server/notify";
import { startAccountSession } from "@/server/session";
import { CODE_TRIES, getSignup, signupDTO, verifySignup, type CodeOutcome } from "@/server/signups";
import { getTradesman, updateProfile } from "@/server/tradesmen";

const said = (outcome: CodeOutcome, left: number, what: string): string | undefined =>
  outcome === "wrong"
    ? `That ${what} code isn't right. ${left === 0 ? "That was the last try" : left === 1 ? "One more try" : `${left} tries left`}`
    : outcome === "none_left"
      ? `That's ${CODE_TRIES} wrong tries at the ${what} code. Ask for a new one`
      : undefined;

/**
 * Where a sign-up has got to, for somebody coming back to it: a code passed on
 * by hand can take hours to arrive, and they won't have kept the page open.
 * The long random id their own browser was given is what says whose it is. It
 * answers with where the codes went (mostly hidden) and never with a code.
 */
export const GET = handle(async (request) => {
  rateLimit("verify-look", clientIp(request), 60, 10 * 60_000);
  const now = Date.now();
  const row = getSignup(db(), request.nextUrl.searchParams.get("signup") ?? "");
  if (!row || row.expires_at <= now) throw new AppError(410, "signup_expired", "That ran out of time. Start again and we'll send new codes.");
  return json({ signup: signupDTO(row, now) });
});

/**
 * The two codes that finish making an account. They can arrive together or
 * one at a time. Each is counted before it is checked, five tries apiece, and
 * the sign-up's own long random id is what says whose codes these are. Once
 * both are right the account exists and this device is signed in to it.
 */
export const POST = handle(async (request) => {
  rateLimit("verify", clientIp(request), 40, 10 * 60_000);
  const { signupId, emailCode, smsCode } = await readJson(request, verifySchema);
  const now = Date.now();
  const result = await verifySignup(db(), signupId, { email: emailCode, sms: smsCode }, { now, secret: secret() });

  if (result.account) {
    const account = result.account;
    if (account.tradesman_id) {
      // What they typed on the way in becomes their details on file, saved as the admin would save
      // it so the log gets one line ("created an account") and not two.
      const tradesman = getTradesman(db(), account.tradesman_id);
      const started = result.started;
      if (tradesman && started) updateProfile(db(), tradesman.id, { name: started.name, businessName: started.business_name, phone: ukMobile(started.phone), email: tradesman.email || account.email }, "admin", now);
    }
    await startAccountSession(account);
    // Only a label, so nobody waits for it. It logs its own failures.
    if (result.started && result.started.is_demo !== 1) void markVerified({ name: result.started.name, email: result.started.email, phone: result.started.phone });
    return json({ me: meDTO(db(), account) }, { status: 201 });
  }

  const fields: Record<string, string> = {};
  const email = said(result.email, result.triesLeft.email, "email");
  const sms = said(result.sms, result.triesLeft.sms, "text");
  if (email) fields.emailCode = email;
  if (sms) fields.smsCode = sms;
  if (!result.signup) throw new AppError(410, "signup_expired", "That ran out of time. Start again and we'll send new codes.");
  const signup = signupDTO(result.signup, now);
  // A wrong code is an error like any other, with the sign-up as it now stands alongside it, so
  // the page can show which code is still wanted and how many tries are left.
  if (Object.keys(fields).length > 0) return json({ error: "wrong_code", message: Object.values(fields)[0], fields, signup }, { status: 400 });
  return json({ signup });
});
