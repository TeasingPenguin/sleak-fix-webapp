import { meDTO, otherAccount } from "@/server/accounts";
import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json } from "@/server/http";
import { currentAccount, startAccountSession } from "@/server/session";

/**
 * Swaps this device from someone's tradesman account to their customer one,
 * or back. Only between two accounts that share a proved email or mobile
 * (`otherAccount`), so it opens nothing they couldn't sign in to themselves.
 */
export const POST = handle(async () => {
  const account = await currentAccount();
  const other = account ? otherAccount(db(), account) : undefined;
  if (!other) throw notFound("There's no other account to switch to.");
  await startAccountSession(other);
  return json({ me: meDTO(db(), other) });
});
