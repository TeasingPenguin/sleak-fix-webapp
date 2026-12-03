import { db } from "@/server/app";
import { handle, json, requireAdmin } from "@/server/http";
import { closeOutreach, handToClaude, outreachFor, requestOutreach } from "@/server/outreach";

type Ctx = { params: Promise<{ id: string }> };

/** The text that would go to local trades, and what has been sent about this job already. */
export const GET = handle(async (_request, { params }: Ctx) => {
  await requireAdmin();
  return json(outreachFor(db(), (await params).id, Date.now()));
});

/** Asks Claude, in its T3 thread, to text local trades about this job. Takes nothing from the request. */
export const POST = handle(async (_request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  await handToClaude(db(), requestOutreach(db(), id, Date.now()).id);
  return json(outreachFor(db(), id, Date.now()), { status: 201 });
});

/** Turns the public links off, and stops anything not sent yet. */
export const DELETE = handle(async (_request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  closeOutreach(db(), id, Date.now());
  return json(outreachFor(db(), id, Date.now()));
});
