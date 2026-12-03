import { linkPatchSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { deleteLink, patchLink, toLinkDTO } from "@/server/links";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const { action, hours } = await readJson(request, linkPatchSchema);
  const now = Date.now();
  return json({ link: toLinkDTO(db(), patchLink(db(), id, action, now, hours), now) });
});

export const DELETE = handle(async (_request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  deleteLink(db(), id);
  return json({ ok: true });
});
