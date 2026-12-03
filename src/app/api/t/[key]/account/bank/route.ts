import { bankSchema } from "@/lib/schemas";
import { db, secret } from "@/server/app";
import { handle, json, rateLimit, readJson, requireTradeAccount } from "@/server/http";
import { clearBank, setBank } from "@/server/tradesmen";
import { tradeAccountView } from "@/server/views";

type Ctx = { params: Promise<{ key: string }> };

/**
 * Saves where a tradesman is to be paid. Details they enter themselves start
 * out unchecked (see `setBank`); the admin confirms them before paying.
 */
export const PUT = handle(async (request, { params }: Ctx) => {
  const { key } = await params;
  const { tradesman, via } = await requireTradeAccount(key);
  rateLimit("bank", tradesman.id, 10, 60 * 60_000);
  const details = await readJson(request, bankSchema);
  const saved = setBank(db(), tradesman.id, details, via, Date.now(), secret());
  return json(tradeAccountView(db(), saved, via, secret()));
});

export const DELETE = handle(async (_request, { params }: Ctx) => {
  const { key } = await params;
  const { tradesman, via } = await requireTradeAccount(key);
  const saved = clearBank(db(), tradesman.id, via, Date.now());
  return json(tradeAccountView(db(), saved, via, secret()));
});
