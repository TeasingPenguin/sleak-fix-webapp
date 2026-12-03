import { z } from "zod";
import { db, secret } from "@/server/app";
import { notFound } from "@/server/errors";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { getTradesman, markBankChecked } from "@/server/tradesmen";
import { tradePaymentView } from "@/server/views";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Everything the admin needs to pay a tradesman, bank details in full. Sent
 * only when asked for, never as part of a list, so it is on screen for as
 * short a time as possible.
 */
export const GET = handle(async (_request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  const tradesman = getTradesman(db(), id);
  if (!tradesman) throw notFound("That tradesman no longer exists.");
  return json(tradePaymentView(db(), tradesman, secret()));
});

/** The admin saying they have confirmed the bank details with the tradesman. */
export const POST = handle(async (request, { params }: Ctx) => {
  await requireAdmin();
  const { id } = await params;
  await readJson(request, z.object({ action: z.literal("check") }));
  return json(tradePaymentView(db(), markBankChecked(db(), id, Date.now()), secret()));
});
