import { db, idChecksRoot } from "@/server/app";
import { handle, json, requireTradeAccount } from "@/server/http";
import { sweepIdChecksNowAndThen } from "@/server/idchecks";
import { syncBioCheck } from "@/server/biometric";
import { profileView } from "@/server/proofs";
import { getTradesman } from "@/server/tradesmen";

type Ctx = { params: Promise<{ key: string }> };

/** A tradesman's profile: their photo, their ID tick and the listings a customer can judge them by. Behind their account, like their other details. */
export const GET = handle(async (_request, { params }: Ctx) => {
  const { key } = await params;
  const { tradesman, via } = await requireTradeAccount(key);
  const now = Date.now();
  sweepIdChecksNowAndThen(db(), idChecksRoot(), now);
  // A biometric check still waiting is asked after (no more than every few seconds), so a pass shows without anybody pressing anything.
  await syncBioCheck(db(), tradesman.id, now);
  return json(profileView(db(), getTradesman(db(), tradesman.id) ?? tradesman, via, now));
});
