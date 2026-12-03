import "server-only";
import { connection, type NextRequest } from "next/server";
import { z } from "zod";
import { fieldErrors } from "@/lib/schemas";
import type { ApiError, TradeAccess } from "@/lib/types";
import { findApiKey } from "./apikeys";
import { addressBucket, forwardedAddress } from "./address";
import { db } from "./app";
import { safeEqual } from "./crypto";
import type { AccountRow, ApiKeyRow, LinkRow, TradesmanRow } from "./db";
import { AppError, badRequest, forbidden, notFound, tooLarge, unauthorized } from "./errors";
import { fromAnotherSite, rateLimit, rateReserve } from "./guard";
import { getLinkByToken } from "./links";
import { currentAccount, isAdmin, tradeAccess } from "./session";
import { getTradesmanByKey } from "./tradesmen";

/** JSON that must never be cached: every response here depends on who is asking. */
export function json(data: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return Response.json(data, {
    status: init.status ?? 200,
    headers: { "cache-control": "no-store", ...init.headers },
  });
}

function errorResponse(error: unknown): Response {
  if (error instanceof AppError) {
    const body: ApiError = { error: error.code, message: error.message, ...(error.fields ? { fields: error.fields } : {}), ...error.extra };
    const headers: Record<string, string> = {};
    const retry = error.extra?.retryAfterMs;
    if (typeof retry === "number") headers["retry-after"] = String(Math.max(1, Math.ceil(retry / 1000)));
    return json(body, { status: error.status, headers });
  }
  if (error instanceof z.ZodError) {
    const fields = fieldErrors(error);
    const first = Object.values(fields)[0] ?? "Some of that isn't right.";
    return json({ error: "invalid", message: first, fields } satisfies ApiError, { status: 400 });
  }
  console.error("[api] unexpected error", error);
  return json({ error: "server_error", message: "Something went wrong on our side. Please try again." } satisfies ApiError, { status: 500 });
}

/**
 * Wraps a route handler so thrown errors become tidy JSON responses. Next.js's
 * own control-flow throws (redirects, not-found) are passed straight through.
 */
export function handle<Ctx>(fn: (request: NextRequest, context: Ctx) => Promise<Response>) {
  return async (request: NextRequest, context: Ctx): Promise<Response> => {
    // Every response depends on who is asking, so none of them may be prerendered at build time.
    // This sits outside the `try` on purpose: during a build it rejects, which is how Next.js is
    // told to leave the route for request time, and that must reach Next.js rather than be
    // turned into an error response here.
    await connection();
    try {
      if (fromAnotherSite(request)) throw forbidden("That request didn't come from this site.");
      return await fn(request, context);
    } catch (error) {
      if (isNextControlFlow(error)) throw error;
      return errorResponse(error);
    }
  };
}

function isNextControlFlow(error: unknown): boolean {
  const digest = (error as { digest?: unknown } | null)?.digest;
  return typeof digest === "string" && (digest.startsWith("NEXT_") || digest === "DYNAMIC_SERVER_USAGE");
}

/** The most a JSON request may weigh. The biggest real one, a job with a long description, is a few kilobytes. */
export const JSON_LIMIT_BYTES = 128 * 1024;

/**
 * Reads a request body as text, stopping the moment it goes over `maxBytes`.
 * Without this anyone could post a hundred megabytes at the sign-in page and
 * have the server hold all of it in memory just to say no.
 */
async function readText(request: NextRequest, maxBytes: number): Promise<string> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw tooLarge("That request is too big.");
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > maxBytes) throw tooLarge("That request is too big.");
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Reads and validates a JSON body. Requiring the JSON content type also rules out cross-site form posts. */
export async function readJson<S extends z.ZodType>(request: NextRequest, schema: S): Promise<z.infer<S>> {
  if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    throw badRequest("Expected a JSON request.");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(await readText(request, JSON_LIMIT_BYTES));
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw badRequest("That request couldn't be read.");
  }
  return schema.parse(raw);
}

/**
 * Claude, working in T3 on this same machine. It holds a key of its own, which
 * only opens `/api/agent/*`, and anything that came in through Cloudflare is
 * turned away even with it. With no key set, nobody gets in.
 */
export function requireAgent(request: NextRequest): void {
  const key = process.env.OUTREACH_AGENT_KEY?.trim() ?? "";
  const given = request.headers.get("authorization") ?? "";
  const outside = request.headers.has("cf-ray") || request.headers.has("cf-connecting-ip");
  if (outside || key.length < 32 || !safeEqual(given, `Bearer ${key}`)) throw notFound();
}

/** One of the team's tools, by its key. It opens `/api/v1/*` and nothing else, and no cookie opens that. */
export function requireApiKey(request: NextRequest): ApiKeyRow {
  // Counted before it is looked at, and given back if it was right.
  const release = rateReserve([{ name: "api-key", key: clientIp(request), limit: 30 }], 10 * 60_000);
  const given = /^Bearer (sfk_[A-Za-z0-9]{40})$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  const key = given ? findApiKey(db(), given, Date.now()) : undefined;
  if (!key) throw unauthorized("That API key isn't valid. Send it as: Authorization: Bearer sfk_...");
  release();
  rateLimit("api-calls", key.id, 120, 60_000);
  return key;
}

/* -------------------------------- rate limits -------------------------------- */

/**
 * The visitor's address, used to key the limits in `guard.ts`. See `address.ts`
 * for why it's the last entry of the header, and why an IPv6 address is
 * counted as the /64 it sits in.
 */
export function clientIp(request: NextRequest): string {
  const address = forwardedAddress(request.headers.get("x-forwarded-for")) || request.headers.get("x-real-ip");
  return address ? addressBucket(address) : "local";
}

export { rateLimit, rateReserve } from "./guard";

/**
 * This site's own address, for the one place an outside service needs it: to
 * send somebody back here after they have paid. `PUBLIC_URL` says what it is.
 * Without that it is taken from the request, which is right behind the tunnel
 * and on a developer's machine, and can only ever send the person asking back
 * to wherever they themselves said.
 */
export function siteOrigin(request: NextRequest): string {
  const fixed = process.env.PUBLIC_URL?.trim().replace(/\/+$/, "") ?? "";
  if (/^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(fixed)) return fixed;
  const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "").split(",")[0].trim();
  if (!/^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(host)) throw badRequest("That request couldn't be read.");
  const local = /^(localhost|127\.0\.0\.1)(:|$)/.test(host);
  const proto = (request.headers.get("x-forwarded-proto") ?? "").split(",")[0].trim();
  return `${proto === "http" || proto === "https" ? proto : local ? "http" : "https"}://${host}`;
}

/** How whoever sent a request is written down beside something they agreed to: where it came from and what with. */
export function signerOf(request: NextRequest, via: "link" | "account" | "pin"): { via: "link" | "account" | "pin"; address: string; agent: string } {
  return { via, address: clientIp(request), agent: request.headers.get("user-agent") ?? "" };
}

/* ---------------------------------- access ---------------------------------- */

export async function requireAdmin(): Promise<void> {
  if (!(await isAdmin())) throw unauthorized("Your session has ended. Sign in again.");
}

/**
 * Who may use a tradesman's endpoints: that tradesman, once their PIN is in or
 * they have signed in to their account, or the admin, who can view and act as
 * any of them. `via` records which, so a price entered by the admin is
 * labelled as such; `access` says how they got in.
 */
export async function requireTradeAccess(urlKey: string): Promise<{ tradesman: TradesmanRow; via: "tradesman" | "admin"; access: TradeAccess }> {
  const tradesman = getTradesmanByKey(db(), urlKey);
  if (!tradesman) throw notFound("This link isn't valid.");
  const access = await tradeAccess(tradesman);
  if (access) return { tradesman, via: "tradesman", access };
  if (await isAdmin()) return { tradesman, via: "admin", access: "admin" };
  if (!tradesman.active) throw forbidden("This link has been switched off.");
  throw unauthorized("Enter your PIN to continue.");
}

/**
 * The same, for the parts of a tradesman's link that sit behind their account:
 * invoices, bank details and saved details. A PIN alone isn't enough for
 * these. It is four digits, and this is where the money goes.
 */
export async function requireTradeAccount(urlKey: string): Promise<{ tradesman: TradesmanRow; via: "tradesman" | "admin" }> {
  const { tradesman, via, access } = await requireTradeAccess(urlKey);
  if (access === "pin") throw new AppError(403, "account_required", "Sign in to your account to see this.");
  return { tradesman, via };
}

/** A signed-in customer account. */
export async function requireCustomer(): Promise<AccountRow> {
  const account = await currentAccount();
  if (!account || account.kind !== "customer") throw unauthorized("Sign in to continue.");
  return account;
}

/** A customer link's token is its credential: holding the URL is the access. */
export function requireLink(token: string): LinkRow {
  const link = getLinkByToken(db(), token);
  if (!link) throw notFound("This link isn't valid.");
  return link;
}
