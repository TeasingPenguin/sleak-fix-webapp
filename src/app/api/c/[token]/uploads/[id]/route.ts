import { db, uploadsRoot } from "@/server/app";
import { handle, json, requireLink } from "@/server/http";
import { getMedia, removeMedia } from "@/server/jobs";
import { deleteKeys } from "@/server/storage";

type Ctx = { params: Promise<{ token: string; id: string }> };

/** Takes a photo back out of the form. Only this link's own, not-yet-submitted uploads can go. */
export const DELETE = handle(async (_request, { params }: Ctx) => {
  const { token, id } = await params;
  const link = requireLink(token);
  const media = getMedia(db(), id);
  if (media && media.job_id === null && media.link_id === link.id) {
    await deleteKeys(uploadsRoot(), removeMedia(db(), id));
  }
  return json({ ok: true });
});
