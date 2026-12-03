import { db } from "@/server/app";
import { handle, json, requireTradeAccess } from "@/server/http";
import { touchTradesman } from "@/server/tradesmen";
import { tradeFeed } from "@/server/views";

type Ctx = { params: Promise<{ key: string }> };

export const GET = handle(async (_request, { params }: Ctx) => {
  const { key } = await params;
  const { tradesman, via, access } = await requireTradeAccess(key);
  const now = Date.now();
  // "Last seen" should mean the tradesman, not the admin previewing their view.
  if (via === "tradesman") touchTradesman(db(), tradesman.id, now);
  return json(tradeFeed(db(), tradesman, now, access));
});
