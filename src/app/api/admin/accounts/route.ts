import { listAccounts } from "@/server/accounts";
import { db, secret } from "@/server/app";
import { handle, json, requireAdmin } from "@/server/http";
import { listSignups } from "@/server/signups";

/** Every account, and anybody part-way through making one. A code is only in the answer when it is the admin's to pass on. */
export const GET = handle(async () => {
  await requireAdmin();
  const now = Date.now();
  return json({ accounts: listAccounts(db(), now), signups: listSignups(db(), now, secret()), now });
});
