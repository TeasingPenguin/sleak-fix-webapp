import { bioSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { startBioCheck, syncBioCheck } from "@/server/biometric";
import { forbidden } from "@/server/errors";
import { handle, json, readJson, requireTradeAccount, siteOrigin } from "@/server/http";
import { profileView } from "@/server/proofs";
import { getTradesman } from "@/server/tradesmen";

type Ctx = { params: Promise<{ key: string }> };

/**
 * A tradesman's biometric ID check through Stripe. `start` hands back the
 * address of Stripe's page; `check` asks Stripe what became of it. Behind
 * their account, and only theirs: it needs their face, so the admin can't
 * start one for them.
 */
export const POST = handle(async (request, { params }: Ctx) => {
  const { key } = await params;
  const { tradesman, via } = await requireTradeAccount(key);
  const { action } = await readJson(request, bioSchema);
  const now = Date.now();
  if (action === "start") {
    if (via === "admin") throw forbidden("Only the tradesman can do their own ID check: it needs their face.");
    const url = await startBioCheck(db(), tradesman, `${siteOrigin(request)}/t/${tradesman.url_key}?bio=1`, now);
    return json({ url });
  }
  await syncBioCheck(db(), tradesman.id, now);
  return json(profileView(db(), getTradesman(db(), tradesman.id) ?? tradesman, via, now));
});
