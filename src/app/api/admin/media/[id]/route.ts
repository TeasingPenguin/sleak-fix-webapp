import { db, uploadsRoot } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, requireAdmin } from "@/server/http";
import { getMedia, removeMedia } from "@/server/jobs";
import { serveMedia } from "@/server/media-http";
import { deleteKeys } from "@/server/storage";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const media = getMedia(db(), id);
  if (!media) throw notFound("That file no longer exists.");
  return serveMedia(request, media);
});

/** Removes an upload that hasn't been attached to a job yet (the admin took it back out of the form). */
export const DELETE = handle(async (_request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const media = getMedia(db(), id);
  if (media && media.job_id === null) await deleteKeys(uploadsRoot(), removeMedia(db(), id));
  return json({ ok: true });
});
