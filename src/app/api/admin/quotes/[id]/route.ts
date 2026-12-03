import { customerPriceSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { deleteQuote, setCustomerPrice } from "@/server/quotes";

type Ctx = { params: Promise<{ id: string }> };

/** Sets what the customer is shown for this price, or puts it back on the usual margin. Their page follows within a few seconds. */
export const PATCH = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const { customerPricePence } = await readJson(request, customerPriceSchema);
  setCustomerPrice(db(), id, customerPricePence, Date.now());
  return json({ ok: true });
});

export const DELETE = handle(async (_request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  deleteQuote(db(), id, Date.now());
  return json({ ok: true });
});
