import { idDecisionSchema } from "@/lib/schemas";
import { db, idChecksRoot } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { decideIdCheck, deleteIdFiles, idCheckOf, listIdChecks } from "@/server/idchecks";
import { getTradesman } from "@/server/tradesmen";

type Ctx = { params: Promise<{ id: string }> };

/** One tradesman's check, for opening it from their profile. */
export const GET = handle(async (_request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const now = Date.now();
  return json({ check: idCheckOf(db(), id, now), now });
});

/**
 * The admin's decision: give the blue tick, or send it back with a reason.
 * Either way the two pictures are deleted here and now. Nothing is kept of a
 * check but the tick and the day it was given.
 */
export const POST = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const tradesman = getTradesman(db(), id);
  if (!tradesman) throw notFound("That tradesman no longer exists.");
  const input = await readJson(request, idDecisionSchema);
  const now = Date.now();
  const files = decideIdCheck(db(), tradesman, input.decision === "verify" ? { verify: true } : { verify: false, reason: input.reason, note: input.note ?? "" }, now);
  await deleteIdFiles(idChecksRoot(), files);
  return json({ checks: listIdChecks(db(), now), now });
});
