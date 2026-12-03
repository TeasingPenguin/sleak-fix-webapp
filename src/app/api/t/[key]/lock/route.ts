import { db } from "@/server/app";
import { handle, json } from "@/server/http";
import { endTradeSession } from "@/server/session";
import { getTradesmanByKey } from "@/server/tradesmen";

type Ctx = { params: Promise<{ key: string }> };

/** Signs this device out. The PIN is needed again next time. */
export const POST = handle(async (_request, { params }: Ctx) => {
  const { key } = await params;
  const tradesman = getTradesmanByKey(db(), key);
  if (tradesman) await endTradeSession(tradesman);
  return json({ ok: true });
});
