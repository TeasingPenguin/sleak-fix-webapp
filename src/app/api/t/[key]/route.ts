import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { clientIp, handle, json, rateLimit } from "@/server/http";
import { isAdmin, tradeAccess } from "@/server/session";
import { getTradesmanByKey } from "@/server/tradesmen";
import { tradeGate } from "@/server/views";

type Ctx = { params: Promise<{ key: string }> };

/** What the PIN screen needs: who to greet, and whether the link is locked. Public by design. */
export const GET = handle(async (request, { params }: Ctx) => {
  const { key } = await params;
  // Stops someone cycling through made-up links to find real ones.
  rateLimit("gate", clientIp(request), 60, 60_000);
  const tradesman = getTradesmanByKey(db(), key);
  if (!tradesman || (!tradesman.active && !(await isAdmin()))) throw notFound("This link isn't valid.");
  const unlocked = (await tradeAccess(tradesman)) !== null || (await isAdmin());
  return json(tradeGate(tradesman, unlocked, Date.now()));
});
