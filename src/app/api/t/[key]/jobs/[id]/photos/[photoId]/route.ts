import { db, uploadsRoot } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, requireTradeAccess } from "@/server/http";
import { getJob } from "@/server/jobs";
import { serveWorkFile } from "@/server/media-http";
import { deleteKeys } from "@/server/storage";
import { getWorkPhoto, removeWorkPhoto } from "@/server/workphotos";

type Ctx = { params: Promise<{ key: string; id: string; photoId: string }> };

/** One of a tradesman's own photos of the work. Only ever their own: another tradesman's, on the same job or any other, is reported as not there. */
export const GET = handle(async (request, { params }: Ctx) => {
  const { key, id, photoId } = await params;
  const { tradesman } = await requireTradeAccess(key);
  const photo = getWorkPhoto(db(), photoId);
  if (!photo || photo.job_id !== id || photo.tradesman_id !== tradesman.id) throw notFound("That photo isn't available.");
  return serveWorkFile(request, photo);
});

export const DELETE = handle(async (_request, { params }: Ctx) => {
  const { key, id, photoId } = await params;
  const { tradesman } = await requireTradeAccess(key);
  const job = getJob(db(), id);
  if (!job) throw notFound("That job isn't available.");
  await deleteKeys(uploadsRoot(), [removeWorkPhoto(db(), job, tradesman, photoId)]);
  return json({ ok: true });
});
