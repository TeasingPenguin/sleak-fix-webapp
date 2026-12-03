import { db, uploadsRoot } from "@/server/app";
import { handle, json, requireTradeAccount } from "@/server/http";
import { servePhoto } from "@/server/media-http";
import { getPortfolioPhoto, removePortfolioPhoto } from "@/server/portfolio";
import { profileView } from "@/server/proofs";
import { deleteKeys } from "@/server/storage";
import { getTradesman } from "@/server/tradesmen";

type Ctx = { params: Promise<{ key: string; photoId: string }> };

/** One of their own portfolio photos, for them and the admin. */
export const GET = handle(async (request, { params }: Ctx) => {
  const { key, photoId } = await params;
  const { tradesman } = await requireTradeAccount(key);
  return servePhoto(request, getPortfolioPhoto(db(), tradesman.id, photoId).file_key);
});

export const DELETE = handle(async (_request, { params }: Ctx) => {
  const { key, photoId } = await params;
  const { tradesman, via } = await requireTradeAccount(key);
  await deleteKeys(uploadsRoot(), [removePortfolioPhoto(db(), tradesman.id, photoId)]);
  return json(profileView(db(), getTradesman(db(), tradesman.id) ?? tradesman, via, Date.now()));
});
