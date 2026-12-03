import { directAlertSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { directAlert, outreachFor, shareLink } from "@/server/outreach";

type Ctx = { params: Promise<{ id: string }> };

/** The admin alerting one person about this job: one of their tradesmen, or a number by WhatsApp. Takes who, never any words. */
export const POST = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const body = await readJson(request, directAlertSchema);
  const result = await directAlert(db(), id, body, Date.now());
  return json({ result, state: outreachFor(db(), id, Date.now()) }, { status: 201 });
});

/** A public link to copy and give to anybody. Takes nothing from the request. */
export const PUT = handle(async (_request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const url = shareLink(db(), id, Date.now());
  return json({ url, state: outreachFor(db(), id, Date.now()) });
});
