import { settingsSchema } from "@/lib/schemas";
import { db } from "@/server/app";
import { handle, json, readJson, requireAdmin } from "@/server/http";
import { storageState } from "@/server/keeper";
import { r2Config } from "@/server/r2";
import { connections, marginPercent, payTerms, setMarginPercent, setPayTerms } from "@/server/settings";

export const GET = handle(async () => {
  await requireAdmin();
  return json({ marginPercent: marginPercent(db()), payTerms: payTerms(db(), Date.now()), connections: connections(), storage: storageState(db(), r2Config(), Date.now()) });
});

/**
 * Changes the usual margin, or how long customers have to pay and what paying
 * late costs. Only what is sent is changed. Every price without a figure of
 * its own follows a new margin straight away; nothing already agreed moves.
 */
export const PUT = handle(async (request) => {
  await requireAdmin();
  const { marginPercent: percent, ...pay } = await readJson(request, settingsSchema);
  const now = Date.now();
  if (percent !== undefined) setMarginPercent(db(), percent, now);
  if (Object.values(pay).some((value) => value !== undefined)) setPayTerms(db(), pay, now);
  return json({ marginPercent: marginPercent(db()), payTerms: payTerms(db(), now) });
});
