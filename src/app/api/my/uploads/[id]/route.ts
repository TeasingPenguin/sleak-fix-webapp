import { db, uploadsRoot } from "@/server/app";
import { handle, json, requireCustomer } from "@/server/http";
import { getMedia, removeMedia } from "@/server/jobs";
import { deleteKeys } from "@/server/storage";

type Ctx = { params: Promise<{ id: string }> };

/** Takes a photo back out of the form. Only this account's own, not-yet-sent uploads can go. */
export const DELETE = handle(async (_request, { params }: Ctx) => {
  const { id } = await params;
  const account = await requireCustomer();
  const media = getMedia(db(), id);
  if (media && media.job_id === null && media.account_id === account.id) {
    await deleteKeys(uploadsRoot(), removeMedia(db(), id));
  }
  return json({ ok: true });
});
