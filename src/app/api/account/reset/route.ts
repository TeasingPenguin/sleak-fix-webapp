import { resetSchema } from "@/lib/schemas";
import { meDTO, redeemReset } from "@/server/accounts";
import { db } from "@/server/app";
import { AppError } from "@/server/errors";
import { clientIp, handle, json, rateLimit, readJson } from "@/server/http";
import { startAccountSession } from "@/server/session";

/**
 * Choosing a new password from a reset link. The link is the credential: it
 * works once, for a day, and using it signs every other device out.
 */
export const POST = handle(async (request) => {
  rateLimit("reset", clientIp(request), 10, 10 * 60_000);
  const { token, password } = await readJson(request, resetSchema);
  const account = await redeemReset(db(), token, password, Date.now());
  if (!account) throw new AppError(410, "reset_invalid", "This link has been used or has run out. Ask us for a new one.");
  await startAccountSession(account);
  return json({ me: meDTO(db(), account) });
});
