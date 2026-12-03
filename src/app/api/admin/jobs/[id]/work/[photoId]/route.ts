import { db } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, requireAdmin } from "@/server/http";
import { serveWorkFile } from "@/server/media-http";
import { getWorkPhoto } from "@/server/workphotos";

type Ctx = { params: Promise<{ id: string; photoId: string }> };

/** A before or after photo of the work on a job, for the admin. */
export const GET = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id, photoId } = await params;
  const photo = getWorkPhoto(db(), photoId);
  if (!photo || photo.job_id !== id) throw notFound("That photo isn't available.");
  return serveWorkFile(request, photo);
});
