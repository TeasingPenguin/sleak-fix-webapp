import { db } from "@/server/app";
import { handle, json, requireTradeAccess } from "@/server/http";
import { tradesmanReviews, tradesmanSummary } from "@/server/reviews";

type Ctx = { params: Promise<{ key: string }> };

/** A tradesman's own reviews from customers, as customers read them. */
export const GET = handle(async (_request, { params }: Ctx) => {
  const { tradesman } = await requireTradeAccess((await params).key);
  return json({ about: "tradesman", summary: tradesmanSummary(db(), tradesman.id), reviews: tradesmanReviews(db(), tradesman.id) });
});
