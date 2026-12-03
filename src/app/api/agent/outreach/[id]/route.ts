import { outreachActionSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { handle, json, readJson, requireAgent } from "@/server/http";
import { findTrades, outreachBrief, sendToTrades } from "@/server/outreach";

type Ctx = { params: Promise<{ id: string }> };

/** What Claude needs to know to pick trades for one request. */
export const GET = handle(async (request, { params }: Ctx) => {
  requireAgent(request);
  return json(outreachBrief(db(), (await params).id, Date.now()));
});

/** Searches for trades, or texts the ones picked. Picks are Google's ids: never a number, never any words. */
export const POST = handle(async (request, { params }: Ctx) => {
  requireAgent(request);
  const { id } = await params;
  const body = await readJson(request, outreachActionSchema);
  if (body.action === "find") return json({ found: await findTrades(db(), id, body.query, Date.now()) });
  return json({ results: await sendToTrades(db(), id, body.placeIds, Date.now()) });
});
