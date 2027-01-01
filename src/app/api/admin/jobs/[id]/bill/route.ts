import { billSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { requireJob } from "@/server/jobs";
import { askForPayment, closeOpenCard, recordPayment, setLateFee, stopAsking, undoPayment } from "@/server/payments";
import { toPayment } from "@/server/pipeline";

type Ctx = { params: Promise<{ id: string }> };

/**
 * What the admin does about what a customer owes: ask them to pay or stop
 * asking, write down money that came in some other way, take such a record
 * back, add or remove a charge for paying late, and say how they are paying.
 * None of it moves money.
 */
export const POST = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const input = await readJson(request, billSchema);
  const now = Date.now();
  requireJob(db(), id);

  if (input.action === "ask") askForPayment(db(), id, now);
  else if (input.action === "stop") {
    stopAsking(db(), id, now);
    // Nobody should be able to finish paying for something that is no longer being asked for.
    await closeOpenCard(db(), id, { now });
  } else if (input.action === "record") recordPayment(db(), id, { amountPence: input.amountPence, paidAt: toPayment({ paidOn: input.paidOn, ref: input.ref }, now).paidAt, ref: input.ref }, now);
  else if (input.action === "undo") undoPayment(db(), input.paymentId, now);
  else if (input.action === "late_fee") setLateFee(db(), id, input.amountPence, input.note, now);
  else db().prepare("UPDATE jobs SET paying_as = ?, updated_at = ? WHERE id = ?").run(input.payingAs, now, id);
  if (input.action !== "stop" && input.action !== "paying_as") await closeOpenCard(db(), id, { now });
  return json({ ok: true });
});
