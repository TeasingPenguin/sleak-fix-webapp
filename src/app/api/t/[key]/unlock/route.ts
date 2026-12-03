import { pinSchema } from "@/lib/schemas";
import { db, secret } from "@/server/app";
import { AppError, forbidden, notFound } from "@/server/errors";
import { clientIp, handle, json, rateReserve, readJson } from "@/server/http";
import { startTradeSession } from "@/server/session";
import { getTradesmanByKey, verifyPin } from "@/server/tradesmen";

type Ctx = { params: Promise<{ key: string }> };

const WINDOW = 10 * 60_000;

export const POST = handle(async (request, { params }: Ctx) => {
  const { key } = await params;
  // On top of the per-link lockout: caps one address trying PINs across many links. The try is
  // counted before anything is read, so a burst of them sent together is still thirty tries.
  const release = rateReserve([{ name: "pin-ip", key: clientIp(request), limit: 30 }], WINDOW);

  const tradesman = getTradesmanByKey(db(), key);
  if (!tradesman) throw notFound("This link isn't valid.");
  const { pin } = await readJson(request, pinSchema);

  const result = verifyPin(db(), tradesman, pin, Date.now(), secret());
  if (result.ok) {
    release();
    await startTradeSession(tradesman);
    return json({ ok: true });
  }
  if (result.reason === "inactive") throw forbidden("This link has been switched off. Get in touch if that's a surprise.");
  if (result.reason === "locked") {
    throw new AppError(423, "locked", "Too many wrong PINs. This link is locked for now.", { extra: { lockedUntil: result.lockedUntil } });
  }
  throw new AppError(401, "wrong_pin", "That PIN isn't right.", { extra: { attemptsLeft: result.attemptsLeft } });
});
