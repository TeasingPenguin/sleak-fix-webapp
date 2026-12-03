import { loginSchema } from "@/lib/schemas";
import { secret } from "@/server/app";
import { adminPasscode, PASSCODE_MIN_LENGTH } from "@/server/config";
import { safeEqual } from "@/server/crypto";
import { AppError } from "@/server/errors";
import { clientIp, handle, json, rateReserve, readJson } from "@/server/http";
import { startAdminSession } from "@/server/session";

const WINDOW = 10 * 60_000;

export const POST = handle(async (request) => {
  const passcode = adminPasscode();
  if (!passcode) {
    throw new AppError(503, "not_configured", "No admin passcode has been set. Add ADMIN_PASSCODE to .env.local and restart.");
  }
  // Everything behind this passcode is on the public internet. A short one would fall to guessing however carefully guesses are counted.
  if (passcode.length < PASSCODE_MIN_LENGTH) {
    throw new AppError(503, "not_configured", `The admin passcode is too short to be safe. Use at least ${PASSCODE_MIN_LENGTH} characters for ADMIN_PASSCODE in .env.local and restart.`);
  }
  // Wrong guesses are limited per address, and overall in case they are spread across many. The
  // guess is counted before it is read, so a burst sent together can't get past the count. The
  // overall limit is loose on purpose: tight enough that guessing gets nowhere, loose enough
  // that it takes real effort for an outsider to use it to keep the owner out.
  const release = rateReserve(
    [
      { name: "login-ip", key: clientIp(request), limit: 8 },
      { name: "login-all", key: "all", limit: 300 },
    ],
    WINDOW,
  );

  const body = await readJson(request, loginSchema);
  // Touch the secret so a missing one fails here rather than on the next request.
  secret();
  if (!safeEqual(body.passcode.trim(), passcode)) throw new AppError(401, "wrong_passcode", "That passcode isn't right.");
  release();
  await startAdminSession();
  return json({ ok: true });
});
