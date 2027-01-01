import { adminJobPatchSchema } from "@/lib/schemas";
import { db, secret, uploadsRoot } from "@/server/app";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { attachMedia, deleteJob, mediaByJob, removeMedia, reorderMedia, requireJob, updateJob } from "@/server/jobs";
import { assertBackedUp } from "@/server/keeper";
import { closeOpenCard } from "@/server/payments";
import { moveJob } from "@/server/pipeline";
import { r2Config } from "@/server/r2";
import { deleteKeys } from "@/server/storage";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const { status, mediaIds, draftKey, ...fields } = await readJson(request, adminJobPatchSchema);
  const now = Date.now();
  const removedFiles: string[] = [];

  db().transaction(() => {
    requireJob(db(), id);
    updateJob(db(), id, fields, now, secret());
    if (mediaIds) {
      // The list is the job's media as it should end up: anything missing was removed in the editor.
      const current = mediaByJob(db(), [id]).get(id) ?? [];
      for (const media of current) {
        if (!mediaIds.includes(media.id)) removedFiles.push(...removeMedia(db(), media.id));
      }
      if (draftKey) attachMedia(db(), id, mediaIds, { draftKey }, current.length);
      reorderMedia(db(), id, mediaIds);
    }
    // A status is a stage of the board, so it goes the same way a dragged card does.
    if (status) moveJob(db(), id, status, { now });
  })();

  if (fields.customerPricePence !== undefined || status) await closeOpenCard(db(), id, { now });
  await deleteKeys(uploadsRoot(), removedFiles);
  return json({ ok: true });
});

export const DELETE = handle(async (_request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  if (r2Config()) assertBackedUp(db(), id);
  const files = deleteJob(db(), id, Date.now());
  await deleteKeys(uploadsRoot(), files);
  return json({ ok: true });
});
