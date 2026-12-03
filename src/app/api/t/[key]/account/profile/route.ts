import { tradeProfileSchema } from "@/lib/schemas";
import { db, secret } from "@/server/app";
import { resolveBase } from "@/server/base";
import { handle, json, readJson, requireTradeAccount } from "@/server/http";
import { updateProfile } from "@/server/tradesmen";
import { tradeAccountView } from "@/server/views";

type Ctx = { params: Promise<{ key: string }> };

/** Saves the details a tradesman keeps on file. The admin can save them on a tradesman's behalf. */
export const PUT = handle(async (request, { params }: Ctx) => {
  const { key } = await params;
  const { tradesman, via } = await requireTradeAccount(key);
  const { basePostcode, ...details } = await readJson(request, tradeProfileSchema);
  const now = Date.now();
  // Only look the postcode up again if it has changed.
  const base = basePostcode === tradesman.base_postcode ? undefined : await resolveBase(basePostcode, now);
  const saved = updateProfile(db(), tradesman.id, { ...details, base }, via, now);
  return json(tradeAccountView(db(), saved, via, secret()));
});
