import { meDTO } from "@/server/accounts";
import { db } from "@/server/app";
import { unauthorized } from "@/server/errors";
import { handle, json } from "@/server/http";
import { currentAccount } from "@/server/session";

/** Who is signed in on this device. */
export const GET = handle(async () => {
  const account = await currentAccount();
  if (!account) throw unauthorized("Sign in to continue.");
  return json({ me: meDTO(db(), account) });
});
