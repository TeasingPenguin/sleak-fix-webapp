import { db, idChecksRoot, uploadsRoot } from "@/server/app";
import { handle, json, requireAdmin } from "@/server/http";
import { deleteIdFiles } from "@/server/idchecks";
import { removeDemoData } from "@/server/seed";
import { deleteKeys } from "@/server/storage";

/** Clears out the example jobs, tradesmen and links, leaving anything real alone. */
export const DELETE = handle(async () => {
  await requireAdmin();
  const removed = removeDemoData(db());
  await deleteKeys(uploadsRoot(), removed.files);
  await deleteIdFiles(idChecksRoot(), removed.idFiles);
  return json({ jobs: removed.jobs, tradesmen: removed.tradesmen, links: removed.links });
});
