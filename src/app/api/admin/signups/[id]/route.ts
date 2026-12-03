import { db, secret } from "@/server/app";
import { handle, json, requireAdmin } from "@/server/http";
import { dismissSignup } from "@/server/signups";

type Ctx = { params: Promise<{ id: string }> };

/** Throws away an account somebody was part-way through making. They can start again from their link. */
export const DELETE = handle(async (_request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  dismissSignup(db(), id, secret(), Date.now());
  return json({ ok: true });
});
