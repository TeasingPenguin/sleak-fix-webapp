import { signInSchema } from "@/lib/schemas";
import { meDTO, signIn } from "@/server/accounts";
import { db } from "@/server/app";
import { AppError } from "@/server/errors";
import { clientIp, handle, json, rateReserve, readJson } from "@/server/http";
import { startAccountSession } from "@/server/session";

const WINDOW = 10 * 60_000;

/**
 * Signing in to an account with an email and password. Wrong guesses are
 * limited three ways: per account (in `signIn`), per address, and overall in
 * case they are spread across many addresses.
 */
export const POST = handle(async (request) => {
  // Counted before the password is looked at, so a burst of guesses sent together can't outrun the count.
  const release = rateReserve(
    [
      { name: "signin-ip", key: clientIp(request), limit: 12 },
      { name: "signin-all", key: "all", limit: 600 },
    ],
    WINDOW,
  );

  const { email, password, kind } = await readJson(request, signInSchema);
  const result = await signIn(db(), email, password, Date.now(), kind);
  if (result.ok) {
    release();
    await startAccountSession(result.account);
    return json({ me: meDTO(db(), result.account) });
  }

  if (result.reason === "locked") {
    throw new AppError(423, "locked", "Too many wrong passwords. Wait a few minutes and try again.", { extra: { lockedUntil: result.lockedUntil } });
  }
  if (result.reason === "inactive") throw new AppError(403, "inactive", "This account has been switched off. Get in touch if that's a surprise.");
  throw new AppError(401, "wrong_login", "That email or password isn't right.");
});
