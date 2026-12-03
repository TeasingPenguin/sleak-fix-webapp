import { db, uploadsRoot } from "@/server/app";
import { handle, json, rateLimit, requireTradeAccount } from "@/server/http";
import { receivePicture } from "@/server/media-http";
import { addPortfolioPhoto, assertCanAdd } from "@/server/portfolio";
import { profileView } from "@/server/proofs";
import { deleteKeys } from "@/server/storage";
import { getTradesman } from "@/server/tradesmen";

type Ctx = { params: Promise<{ key: string }> };

/**
 * A photo for their portfolio. The body is the picture; `?agreed=` is the id of the
 * box they ticked to say there is nothing personal in it, and without it nothing is read.
 */
export const PUT = handle(async (request, { params }: Ctx) => {
  const { key } = await params;
  const { tradesman, via } = await requireTradeAccount(key);
  assertCanAdd(db(), tradesman.id, request.nextUrl.searchParams.get("agreed"));
  rateLimit("portfolio", tradesman.id, 24, 10 * 60_000);
  const { fileKey } = await receivePicture(request, "folio");
  try {
    addPortfolioPhoto(db(), tradesman.id, fileKey, via, Date.now());
  } catch (error) {
    await deleteKeys(uploadsRoot(), [fileKey]);
    throw error;
  }
  return json(profileView(db(), getTradesman(db(), tradesman.id) ?? tradesman, via, Date.now()));
});
