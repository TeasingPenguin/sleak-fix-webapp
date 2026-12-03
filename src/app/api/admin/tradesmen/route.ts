import { tradesmanSchema } from "@/lib/schemas";
import { db, secret } from "@/server/app";
import { resolveBase } from "@/server/base";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { refreshLinksNowAndThen } from "@/server/proofs";
import { createTradesman, listTradesmen, toTradesmanDTO } from "@/server/tradesmen";

export const GET = handle(async () => {
  await requireAdmin();
  const now = Date.now();
  // Stars and review counts read from a service go stale. This is where they get read again, once an hour at most.
  refreshLinksNowAndThen(db(), now);
  return json({ tradesmen: listTradesmen(db(), secret()), now });
});

export const POST = handle(async (request) => {
  await requireAdmin();
  const input = await readJson(request, tradesmanSchema);
  const now = Date.now();
  const base = await resolveBase(input.basePostcode, now);
  const { row } = createTradesman(db(), { ...input, base }, now, secret());
  return json({ tradesman: toTradesmanDTO(row, secret()) }, { status: 201 });
});
