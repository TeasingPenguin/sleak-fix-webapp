import { db, secret } from "@/server/app";
import { handle, json, requireAdmin } from "@/server/http";
import { toTradesmanDTO, unlockTradesman } from "@/server/tradesmen";

type Ctx = { params: Promise<{ id: string }> };

export const POST = handle(async (_request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  return json({ tradesman: toTradesmanDTO(unlockTradesman(db(), id, Date.now()), secret()) });
});
