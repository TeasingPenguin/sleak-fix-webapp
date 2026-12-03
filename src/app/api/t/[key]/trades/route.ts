import { tradesSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { handle, json, rateLimit, readJson, requireTradeAccess } from "@/server/http";
import { setTrades } from "@/server/tradesmen";

type Ctx = { params: Promise<{ key: string }> };

/** What a tradesman can do, changed by them or by the admin. A PIN is enough: it only decides which jobs they are shown first and told about. */
export const PUT = handle(async (request, { params }: Ctx) => {
  const { key } = await params;
  const { tradesman, via } = await requireTradeAccess(key);
  rateLimit("trades", tradesman.id, 30, 10 * 60_000);
  const { trades } = await readJson(request, tradesSchema);
  return json({ trades: setTrades(db(), tradesman, trades, via, Date.now()) });
});
