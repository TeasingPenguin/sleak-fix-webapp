import { stripeLinkSchema } from "@/lib/schemas";
import { db, secret } from "@/server/app";
import { forbidden } from "@/server/errors";
import { handle, json, readJson, requireTradeAccount, siteOrigin } from "@/server/http";
import { checkStripeLink, startStripeLink } from "@/server/payouts";
import { getTradesman } from "@/server/tradesmen";
import { tradeAccountView } from "@/server/views";

type Ctx = { params: Promise<{ key: string }> };

/**
 * A tradesman linking their own Stripe account so they can be paid through it
 * (payouts.ts). `start` hands back the address of Stripe's page; `check` asks
 * Stripe where it has got to. Behind their account, never a PIN alone, and
 * only they can start it: Stripe asks for their own bank details and ID.
 */
export const POST = handle(async (request, { params }: Ctx) => {
  const { key } = await params;
  const { tradesman, via } = await requireTradeAccount(key);
  const { action } = await readJson(request, stripeLinkSchema);
  const now = Date.now();
  if (action === "start") {
    if (via === "admin") throw forbidden("Only the tradesman can link their Stripe account: Stripe asks for their own bank details and ID.");
    const url = await startStripeLink(db(), tradesman, `${siteOrigin(request)}/t/${tradesman.url_key}?stripe=1`, now);
    return json({ url });
  }
  await checkStripeLink(db(), tradesman.id, { now });
  return json(tradeAccountView(db(), getTradesman(db(), tradesman.id) ?? tradesman, via, secret()));
});
