import { moveSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { moveJob, stageOfJob, toPayment } from "@/server/pipeline";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Moves a job to a stage: what happens when a card is dropped on a column of
 * the board. If the move needs something it wasn't given (whose price to
 * accept, or the payment details) it is refused with `needs_winner` or
 * `needs_payment`, and the board asks.
 */
export const POST = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const { to, quoteId, customerPricePence, payment } = await readJson(request, moveSchema);
  const now = Date.now();
  const job = moveJob(db(), id, to, { now, quoteId, customerPricePence, payment: payment ? toPayment(payment, now) : undefined });
  return json({ stage: stageOfJob(db(), job) });
});
