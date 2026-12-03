import { tradeSignUpSchema } from "@/lib/schemas";
import { db, secret } from "@/server/app";
import { forbidden } from "@/server/errors";
import { clientIp, handle, json, rateLimit, readJson, requireTradeAccess, requireTradeAccount } from "@/server/http";
import { sendCode } from "@/server/notify";
import { signupDTO, startSignup } from "@/server/signups";
import { tradeAccountView } from "@/server/views";

type Ctx = { params: Promise<{ key: string }> };

/** A tradesman's account: saved details, where to pay them, and their invoices. */
export const GET = handle(async (_request, { params }: Ctx) => {
  const { key } = await params;
  const { tradesman, via } = await requireTradeAccount(key);
  return json(tradeAccountView(db(), tradesman, via, secret()));
});

/**
 * Starts turning a tradesman's link and PIN into an account. Only the
 * tradesman can do this, and only once their PIN is in: that is what ties the
 * account to their business. Nothing exists yet when this returns. A code has
 * gone to their email and another to their phone, and the account is made by
 * `/api/account/verify` once both have come back.
 */
export const POST = handle(async (request, { params }: Ctx) => {
  const { key } = await params;
  const { tradesman, access } = await requireTradeAccess(key);
  if (access !== "pin") throw forbidden(access === "admin" ? "Only the tradesman can create their own account, from their link." : "You're already signed in to your account.");
  rateLimit("signup", clientIp(request), 20, 60 * 60_000);
  // Each go sends a text and an email, so one link and PIN only gets a few an hour whatever address it comes from.
  rateLimit("signup-for", tradesman.id, 6, 60 * 60_000);

  const input = await readJson(request, tradeSignUpSchema);
  const now = Date.now();
  const signup = await startSignup(db(), { kind: "tradesman", tradesman, ...input }, { now, secret: secret(), deliver: sendCode });
  return json({ signup: signupDTO(signup, now) }, { status: 202 });
});
