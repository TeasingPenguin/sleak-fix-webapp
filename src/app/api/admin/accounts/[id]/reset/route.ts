import { z } from "zod";
import { issueReset } from "@/server/accounts";
import { db } from "@/server/app";
import { handle, json, readJson, requireAdmin } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Makes a one-time link for somebody who has forgotten their password. The
 * admin passes it on; it is shown once, here, and only its hash is kept.
 */
export const POST = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  await readJson(request, z.object({}));
  const { token, expiresAt } = issueReset(db(), id, Date.now());
  return json({ path: `/account/reset/${token}`, expiresAt });
});
