import { revokeApiKey } from "@/server/apikeys";
import { db } from "@/server/app";
import { handle, json, requireAdmin } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** Turns a key off, for good. */
export const DELETE = handle(async (_request, { params }: Ctx) => {
  await requireAdmin();
  revokeApiKey(db(), (await params).id, Date.now());
  return json({ ok: true });
});
