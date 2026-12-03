import { db, uploadsRoot } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, rateLimit, requireTradeAccount } from "@/server/http";
import { receivePhoto, servePhoto, serveSoftPhoto } from "@/server/media-http";
import { profileView, setPhoto } from "@/server/proofs";
import { deleteKeys, withSoft } from "@/server/storage";
import { getTradesman } from "@/server/tradesmen";

type Ctx = { params: Promise<{ key: string }> };

export const GET = handle(async (request, { params }: Ctx) => {
  const { key } = await params;
  const { tradesman } = await requireTradeAccount(key);
  if (!tradesman.photo_key) throw notFound("There's no photo yet.");
  // Their own photo, or (with `soft=1`) the blurred copy a customer is shown before accepting, so they can see what that looks like.
  return request.nextUrl.searchParams.get("soft") === "1" ? serveSoftPhoto(request, tradesman.photo_key) : servePhoto(request, tradesman.photo_key);
});

/** A new photo. The body of the request is the picture itself. The one it replaces is deleted, and its blurred copy with it. */
export const PUT = handle(async (request, { params }: Ctx) => {
  const { key } = await params;
  const { tradesman, via } = await requireTradeAccount(key);
  rateLimit("photo", tradesman.id, 12, 10 * 60_000);
  const fileKey = await receivePhoto(request);
  const now = Date.now();
  await deleteKeys(uploadsRoot(), withSoft(setPhoto(db(), tradesman.id, fileKey, via, now)));
  return json(profileView(db(), getTradesman(db(), tradesman.id) ?? tradesman, via, now));
});

export const DELETE = handle(async (_request, { params }: Ctx) => {
  const { key } = await params;
  const { tradesman, via } = await requireTradeAccount(key);
  const now = Date.now();
  await deleteKeys(uploadsRoot(), withSoft(setPhoto(db(), tradesman.id, null, via, now)));
  return json(profileView(db(), getTradesman(db(), tradesman.id) ?? tradesman, via, now));
});
