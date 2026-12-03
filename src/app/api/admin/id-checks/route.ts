import { db, idChecksRoot } from "@/server/app";
import { handle, json, requireAdmin } from "@/server/http";
import { listIdChecks, sweepIdChecksNowAndThen } from "@/server/idchecks";

/** Everybody who has sent something to have their ID checked and hasn't got the tick yet, and the ones ticked lately. */
export const GET = handle(async () => {
  await requireAdmin();
  const now = Date.now();
  // Anything kept too long goes before the list is drawn up.
  sweepIdChecksNowAndThen(db(), idChecksRoot(), now);
  return json({ checks: listIdChecks(db(), now), now });
});
