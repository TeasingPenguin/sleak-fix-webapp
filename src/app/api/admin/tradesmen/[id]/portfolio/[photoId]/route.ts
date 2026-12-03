import { portfolioDecisionSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { decidePortfolioPhoto } from "@/server/portfolio";
import { profileView } from "@/server/proofs";
import { getTradesman } from "@/server/tradesmen";

type Ctx = { params: Promise<{ id: string; photoId: string }> };

/** The admin passing a portfolio photo, so customers see it, or saying no with a reason. */
export const POST = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id, photoId } = await params;
  const body = await readJson(request, portfolioDecisionSchema);
  const tradesman = getTradesman(db(), id);
  if (!tradesman) throw notFound("That tradesman no longer exists.");
  decidePortfolioPhoto(db(), id, photoId, body.yes, body.reason ?? "", Date.now());
  return json(profileView(db(), tradesman, "admin", Date.now()));
});
