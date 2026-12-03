import { passwordChangeSchema } from "@/lib/schemas";
import { passwordMatches, setPassword } from "@/server/accounts";
import { db } from "@/server/app";
import { AppError, unauthorized } from "@/server/errors";
import { handle, json, rateReserve, readJson } from "@/server/http";
import { currentAccount, startAccountSession } from "@/server/session";

const WINDOW = 10 * 60_000;

/**
 * Changing your own password. The current one is asked for again, so a phone
 * left unlocked on a van seat can't be used to take the account over. Every
 * other device is signed out; this one stays in.
 */
export const POST = handle(async (request) => {
  const account = await currentAccount();
  if (!account) throw unauthorized("Sign in to continue.");
  // Counted before the password is checked, so tries sent together can't outrun the count.
  const release = rateReserve([{ name: "password", key: account.id, limit: 5 }], WINDOW);

  const { current, next } = await readJson(request, passwordChangeSchema);
  if (!(await passwordMatches(account, current))) {
    throw new AppError(400, "wrong_password", "That isn't your current password.", { fields: { current: "That isn't your current password" } });
  }
  release();
  await startAccountSession(await setPassword(db(), account.id, next, Date.now()));
  return json({ ok: true });
});
