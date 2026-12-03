import { isIdPart } from "@/lib/idcheck";
import { db, idChecksRoot, secret } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, rateLimit, requireTradeAccount } from "@/server/http";
import { deleteIdFiles, removeIdPart, saveIdPart, writeIdFile } from "@/server/idchecks";
import { receiveIdPicture } from "@/server/media-http";
import { profileView } from "@/server/proofs";
import { getTradesman } from "@/server/tradesmen";

type Ctx = { params: Promise<{ key: string; part: string }> };

/**
 * One of the two pictures a tradesman sends to have their ID checked: their
 * passport or driving licence, or their own face. The body of the request is
 * the picture itself.
 *
 * There is no way to get it back out of here. It is encrypted before it is
 * stored, only the admin can open it, and it is deleted as soon as they have
 * decided. Like the rest of a profile this sits behind the account: a
 * four-digit PIN must not be enough to send, swap or take away somebody's ID.
 */
export const PUT = handle(async (request, { params }: Ctx) => {
  const { key, part } = await params;
  const { tradesman, via } = await requireTradeAccount(key);
  if (!isIdPart(part)) throw notFound();
  rateLimit("id-upload", tradesman.id, 10, 10 * 60_000);
  rateLimit("id-upload-day", tradesman.id, 30, 24 * 60 * 60_000);
  const { bytes, mime } = await receiveIdPicture(request);
  const stored = await writeIdFile(idChecksRoot(), secret(), tradesman.id, part, bytes);
  const now = Date.now();
  let replaced: string | null;
  try {
    // Read them again here: the upload may have taken a while, and they may have been verified or removed since.
    const current = getTradesman(db(), tradesman.id);
    if (!current) throw notFound("That tradesman no longer exists.");
    replaced = saveIdPart(db(), current, part, { key: stored, mime }, now);
  } catch (error) {
    await deleteIdFiles(idChecksRoot(), [stored]);
    throw error;
  }
  await deleteIdFiles(idChecksRoot(), [replaced]);
  return json(profileView(db(), getTradesman(db(), tradesman.id) ?? tradesman, via, now));
});

export const DELETE = handle(async (_request, { params }: Ctx) => {
  const { key, part } = await params;
  const { tradesman, via } = await requireTradeAccount(key);
  if (!isIdPart(part)) throw notFound();
  const now = Date.now();
  await deleteIdFiles(idChecksRoot(), [removeIdPart(db(), tradesman.id, part, now)]);
  return json(profileView(db(), getTradesman(db(), tradesman.id) ?? tradesman, via, now));
});
