import { cancelDecisionSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { decideCancel } from "@/server/cancels";
import { handle, json, readJson, requireAdmin } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** The admin cancels the job as the customer asked, or turns the request down with a note. */
export const POST = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { cancel, note } = await readJson(request, cancelDecisionSchema);
  decideCancel(db(), (await params).id, cancel, note ?? "", Date.now());
  return json({ ok: true });
});
