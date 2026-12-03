import { db, secret } from "@/server/app";
import { handle, json, requireAdmin } from "@/server/http";
import { regeneratePin, toTradesmanDTO } from "@/server/tradesmen";

type Ctx = { params: Promise<{ id: string }> };

/** Issues a new PIN. The old one stops working and every device is signed out. */
export const POST = handle(async (_request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const { row } = regeneratePin(db(), id, Date.now(), secret());
  return json({ tradesman: toTradesmanDTO(row, secret()) });
});
