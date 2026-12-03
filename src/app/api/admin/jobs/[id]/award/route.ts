import { awardSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { awardQuote } from "@/server/quotes";

type Ctx = { params: Promise<{ id: string }> };

/**
 * The admin accepting a price for the customer, as if agreed over the phone.
 * `customerPricePence` is what the customer agreed to pay; left out, it is the
 * figure they were being shown for that price.
 */
export const POST = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const { quoteId, customerPricePence } = await readJson(request, awardSchema);
  awardQuote(db(), id, quoteId, Date.now(), { by: "admin", pricePence: customerPricePence });
  return json({ ok: true });
});
