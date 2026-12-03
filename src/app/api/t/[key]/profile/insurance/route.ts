import { insuranceSchema } from "@/lib/schemas";
import { db, uploadsRoot } from "@/server/app";
import { handle, json, rateLimit, readJson, requireTradeAccount } from "@/server/http";
import { receivePicture } from "@/server/media-http";
import { profileView, removeInsurance, setInsurance, setInsuranceDoc } from "@/server/proofs";
import { deleteKeys } from "@/server/storage";
import { getTradesman } from "@/server/tradesmen";

type Ctx = { params: Promise<{ key: string }> };

/**
 * A tradesman's public liability insurance, behind their account like the
 * rest of their profile (or the admin, for them). `PUT` saves who it is with,
 * how much for and the day it runs out. `POST` takes a photo of the
 * certificate, which only the admin is ever sent back. What a tradesman adds
 * waits for the admin; a customer sees nothing of it until then.
 */
export const PUT = handle(async (request, { params }: Ctx) => {
  const { key } = await params;
  const { tradesman, via } = await requireTradeAccount(key);
  rateLimit("insurance", tradesman.id, 20, 10 * 60_000);
  const input = await readJson(request, insuranceSchema);
  const now = Date.now();
  setInsurance(db(), tradesman.id, input, via, now);
  return json(profileView(db(), getTradesman(db(), tradesman.id) ?? tradesman, via, now));
});

export const POST = handle(async (request, { params }: Ctx) => {
  const { key } = await params;
  const { tradesman, via } = await requireTradeAccount(key);
  rateLimit("insurance-doc", tradesman.id, 12, 10 * 60_000);
  const stored = await receivePicture(request, "cover");
  const now = Date.now();
  await deleteKeys(uploadsRoot(), [setInsuranceDoc(db(), tradesman.id, stored.fileKey, via, now)]);
  return json(profileView(db(), getTradesman(db(), tradesman.id) ?? tradesman, via, now));
});

export const DELETE = handle(async (_request, { params }: Ctx) => {
  const { key } = await params;
  const { tradesman, via } = await requireTradeAccount(key);
  const now = Date.now();
  await deleteKeys(uploadsRoot(), [removeInsurance(db(), tradesman.id, now)]);
  return json(profileView(db(), getTradesman(db(), tradesman.id) ?? tradesman, via, now));
});
