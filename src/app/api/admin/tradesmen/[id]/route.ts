import { tradesmanPatchSchema } from "@/lib/schemas";
import { db, idChecksRoot, secret, uploadsRoot } from "@/server/app";
import { resolveBase } from "@/server/base";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { deleteIdFiles } from "@/server/idchecks";
import { repairAwards } from "@/server/quotes";
import { deleteKeys, withSoft } from "@/server/storage";
import { deleteTradesman, toTradesmanDTO, updateTradesman } from "@/server/tradesmen";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const { basePostcode, ...patch } = await readJson(request, tradesmanPatchSchema);
  const now = Date.now();
  const base = basePostcode === undefined ? undefined : await resolveBase(basePostcode, now);
  return json({ tradesman: toTradesmanDTO(updateTradesman(db(), id, { ...patch, base }, now), secret()) });
});

export const DELETE = handle(async (_request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  // Their prices go with them; a job they had been awarded goes back out to everyone else.
  const { files, idFiles } = deleteTradesman(db(), id, () => repairAwards(db(), Date.now()));
  // (Their photo, and the blurred copy of it that customers were shown.)
  await deleteKeys(uploadsRoot(), files.flatMap(withSoft));
  await deleteIdFiles(idChecksRoot(), idFiles);
  return json({ ok: true });
});
