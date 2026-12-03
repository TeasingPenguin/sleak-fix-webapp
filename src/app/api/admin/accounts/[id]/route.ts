import { z } from "zod";
import { deleteAccount, setAccountActive } from "@/server/accounts";
import { db } from "@/server/app";
import { handle, json, readJson, requireAdmin } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** Switches an account off or back on. Off signs it out everywhere; their link still works. */
export const PATCH = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const { active } = await readJson(request, z.object({ active: z.boolean() }));
  setAccountActive(db(), id, active, Date.now());
  return json({ ok: true });
});

/** Removes the sign-in only. Their jobs, prices, invoices and bank details stay. */
export const DELETE = handle(async (_request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  deleteAccount(db(), id, Date.now());
  return json({ ok: true });
});
