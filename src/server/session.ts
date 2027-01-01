import "server-only";
import { cookies, headers } from "next/headers";
import type { TradeAccess } from "@/lib/types";
import { getAccount } from "./accounts";
import { db, secret } from "./app";
import { adminPasscode } from "./config";
import { fingerprint, signToken, verifyToken } from "./crypto";
import type { AccountRow, TradesmanRow } from "./db";

/**
 * Sessions are signed cookies with nothing stored server-side.
 *
 * - The admin cookie carries a fingerprint of the passcode, so changing the
 *   passcode signs every device out.
 * - Each tradesman gets their own cookie, named after their id and carrying
 *   their PIN version, so issuing a new PIN (or switching them off) signs them
 *   out everywhere, and two tradesmen can share one phone without clashing.
 * - An account (the optional email-and-password sign-in) gets one cookie
 *   carrying the account's session version, so changing the password or
 *   switching the account off signs it out everywhere.
 */

const DAY = 86_400_000;
const SESSION_DAYS = 30;
const ADMIN_COOKIE = "sf_admin";
const ACCOUNT_COOKIE = "sf_acct";
const tradeCookie = (id: string) => `sf_t_${id}`;

type AdminPayload = { k: "admin"; fp: string; exp: number };
type TradePayload = { k: "trade"; id: string; pv: number; exp: number };
type AccountPayload = { k: "acct"; id: string; sv: number; exp: number };

/** Cookies are marked Secure whenever the visitor reached us over HTTPS, including through a proxy. */
async function cookieOptions() {
  const proto = (await headers()).get("x-forwarded-proto")?.split(",")[0]?.trim();
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: proto === "https",
    path: "/",
    maxAge: (SESSION_DAYS * DAY) / 1000,
  };
}

export async function isAdmin(): Promise<boolean> {
  const passcode = adminPasscode();
  if (!passcode) return false;
  const token = (await cookies()).get(ADMIN_COOKIE)?.value;
  const payload = verifyToken<AdminPayload>(token, secret(), Date.now());
  return payload?.k === "admin" && payload.fp === fingerprint(passcode, secret());
}

export async function startAdminSession(): Promise<void> {
  const passcode = adminPasscode();
  if (!passcode) return;
  const payload: AdminPayload = { k: "admin", fp: fingerprint(passcode, secret()), exp: Date.now() + SESSION_DAYS * DAY };
  (await cookies()).set(ADMIN_COOKIE, signToken(payload, secret()), await cookieOptions());
}

export async function endAdminSession(): Promise<void> {
  (await cookies()).delete(ADMIN_COOKIE);
}

export async function hasTradeSession(tradesman: TradesmanRow): Promise<boolean> {
  if (!tradesman.active) return false;
  const token = (await cookies()).get(tradeCookie(tradesman.id))?.value;
  const payload = verifyToken<TradePayload>(token, secret(), Date.now());
  return payload?.k === "trade" && payload.id === tradesman.id && payload.pv === tradesman.pin_version;
}

export async function startTradeSession(tradesman: TradesmanRow): Promise<void> {
  const payload: TradePayload = { k: "trade", id: tradesman.id, pv: tradesman.pin_version, exp: Date.now() + SESSION_DAYS * DAY };
  (await cookies()).set(tradeCookie(tradesman.id), signToken(payload, secret()), await cookieOptions());
}

export async function endTradeSession(tradesman: TradesmanRow): Promise<void> {
  (await cookies()).delete(tradeCookie(tradesman.id));
}

/* ---------------------------------- accounts ---------------------------------- */

/** The account signed in on this device, if there is one and it hasn't been switched off or signed out since. */
export async function currentAccount(): Promise<AccountRow | null> {
  const token = (await cookies()).get(ACCOUNT_COOKIE)?.value;
  const payload = verifyToken<AccountPayload>(token, secret(), Date.now());
  if (payload?.k !== "acct") return null;
  const account = getAccount(db(), payload.id);
  if (!account || !account.active || account.session_version !== payload.sv) return null;
  return account;
}

export async function startAccountSession(account: AccountRow): Promise<void> {
  const payload: AccountPayload = { k: "acct", id: account.id, sv: account.session_version, exp: Date.now() + SESSION_DAYS * DAY };
  (await cookies()).set(ACCOUNT_COOKIE, signToken(payload, secret()), await cookieOptions());
}

export async function endAccountSession(): Promise<void> {
  (await cookies()).delete(ACCOUNT_COOKIE);
}

/**
 * How this device may use a tradesman's link, if at all: through their
 * account, or through their PIN. The account counts for more (it opens
 * invoices and bank details), so it wins when both are present.
 */
export async function tradeAccess(tradesman: TradesmanRow): Promise<Exclude<TradeAccess, "admin"> | null> {
  if (!tradesman.active) return null;
  const account = await currentAccount();
  if (account?.kind === "tradesman" && account.tradesman_id === tradesman.id) return "account";
  return (await hasTradeSession(tradesman)) ? "pin" : null;
}

// Support staff have a separate cookie. This never grants admin access.
export async function currentStaff(){
 const token=(await cookies()).get("sf_support")?.value;
 const p=verifyToken<{k:"support";id:string;exp:number}>(token,secret(),Date.now());
 if(p?.k!=="support")return;
 return db().prepare("SELECT id,name,role,region FROM staff WHERE id=? AND active=1").get(p.id) as import("@/lib/operations").Operator | undefined;
}
export async function setStaff(id?:string){
 if(!id){(await cookies()).delete("sf_support");return}
 (await cookies()).set("sf_support",signToken({k:"support",id,exp:Date.now()+8*3600000},secret()),{...await cookieOptions(),maxAge:28800});
}
