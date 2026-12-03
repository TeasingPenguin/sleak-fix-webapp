import { linkPickSchema, ownFiguresSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { badRequest } from "@/server/errors";
import { handle, json, rateLimit, readJson, requireTradeAccount } from "@/server/http";
import { chooseLink, isLinkKind, profileView, proposeFigures, removeLink, setFigures } from "@/server/proofs";

type Ctx = { params: Promise<{ key: string; kind: string }> };

/**
 * Sets one of them from what was picked. Only the pick is taken from the
 * browser; its name and figures are read from the service again here. Picked
 * by the tradesman it waits for the admin to confirm it is really theirs;
 * picked by the admin it is taken as checked.
 */
export const PUT = handle(async (request, { params }: Ctx) => {
  const { key, kind } = await params;
  const { tradesman, via } = await requireTradeAccount(key);
  if (!isLinkKind(kind)) throw badRequest("Choose Google, Facebook, Yell or Companies House.");
  // Picking one reads it from the service again, which costs the same as a search.
  rateLimit("profile-link", tradesman.id, 12, 10 * 60_000);
  rateLimit("profile-link-day", tradesman.id, 40, 24 * 60 * 60_000);
  const { pick } = await readJson(request, linkPickSchema);
  const now = Date.now();
  await chooseLink(db(), tradesman, kind, pick, via, now);
  return json(profileView(db(), tradesman, via, now));
});

/**
 * The stars and reviews for a page nothing can look up. Typed by the
 * tradesman they wait for the admin's approval; typed by the admin they are
 * approved already.
 */
export const PATCH = handle(async (request, { params }: Ctx) => {
  const { key, kind } = await params;
  const { tradesman, via } = await requireTradeAccount(key);
  if (!isLinkKind(kind)) throw badRequest("Choose Google, Facebook, Yell or Companies House.");
  rateLimit("profile-figures", tradesman.id, 12, 10 * 60_000);
  const { seen, ...figures } = await readJson(request, ownFiguresSchema);
  const now = Date.now();
  if (via === "admin") setFigures(db(), tradesman.id, kind, figures, now, seen);
  else proposeFigures(db(), tradesman, kind, figures, seen, now);
  return json(profileView(db(), tradesman, via, now));
});

export const DELETE = handle(async (_request, { params }: Ctx) => {
  const { key, kind } = await params;
  const { tradesman, via } = await requireTradeAccount(key);
  if (!isLinkKind(kind)) throw badRequest("Choose Google, Facebook, Yell or Companies House.");
  removeLink(db(), tradesman.id, kind);
  return json(profileView(db(), tradesman, via, Date.now()));
});
