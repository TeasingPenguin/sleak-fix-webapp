import { rateTake } from "./guard";

/**
 * Taking a card payment through Stripe Checkout: the customer is sent to a
 * payment page that Stripe hosts, and sent back when they have paid. No card
 * number ever reaches this app, and nothing of Stripe's loads in its pages.
 *
 * Three calls, and nothing else: start a checkout, ask what became of one,
 * and close one that is no longer wanted. The money goes to the business's
 * own Stripe account (`STRIPE_SECRET_KEY`, which can be a restricted key).
 * `call` is shared by `biometric.ts` (ID checks) and `payouts.ts` (paying
 * tradesmen through Stripe Connect, from 11 December 2026), so every request
 * to Stripe counts against the same daily allowance.
 *
 * Like every outside service here it is optional. With no key the customer is
 * not offered a card payment, and the admin records what was paid by hand.
 */

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
type Env = Record<string, string | undefined>;

const TIMEOUT_MS = 12_000;
/** The most requests sent to Stripe in a day, whoever is asking. They cost nothing, but nothing here should be a tap somebody can leave running. */
export const STRIPE_REQUESTS_A_DAY = 10_000;
/** Stripe's own limits for a card payment in pounds: at least 30p, and under a million pounds. */
export const CARD_MIN_PENCE = 30;
export const CARD_MAX_PENCE = 99_999_999;
/** The amounts Klarna is offered for. Its own limits differ by plan and can move; these sit inside them, and it decides on each customer. */
export const KLARNA_MIN_PENCE = 100;
export const KLARNA_MAX_PENCE = 400_000;
/**
 * How long a checkout stays open. Stripe allows between half an hour and a day. Three hours is long
 * enough to go and find a card, and short enough that one nobody comes back to isn't asked after all night.
 */
export const CHECKOUT_MINUTES = 3 * 60;

const set = (value: string | undefined): string => value?.trim() ?? "";
const apiBase = (env: Env): string => (set(env.STRIPE_API_URL) || "https://api.stripe.com").replace(/\/+$/, "");
/** Where a checkout page must live. Anything else Stripe (or something posing as it) hands back is refused. */
export const checkoutOrigin = (env: Env): string => (set(env.STRIPE_CHECKOUT_ORIGIN) || "https://checkout.stripe.com").replace(/\/+$/, "");

/** Whether card payments can be taken at all. */
export function cardsConnected(env: Env = process.env): boolean {
  return set(env.STRIPE_SECRET_KEY) !== "";
}

export class StripeFailed extends Error {
  constructor(
    message: string,
    /** What Stripe answered with, when it answered. */
    readonly status: number | null = null,
    /** Stripe's own code for a refusal (`balance_insufficient`, say), when it gave one. Only ever a plain word. */
    readonly code: string | null = null,
  ) {
    super(message);
  }
}

export type Checkout = {
  id: string;
  /** Where to send the customer. Null once it is finished or has run out. */
  url: string | null;
  /** `open` until they pay or it runs out. */
  status: "open" | "complete" | "expired";
  paid: boolean;
  /** Finished on Stripe's page, with the money not confirmed yet. */
  pending: boolean;
  /** What was (or would be) taken, in pence. */
  amountPence: number | null;
  /** Stripe's id for the payment itself, once there is one. */
  paymentRef: string;
  expiresAt: number | null;
};

const SESSION_ID = /^cs_[A-Za-z0-9_]{8,200}$/;

function shape(raw: unknown, env: Env): Checkout {
  const body = (raw ?? {}) as Record<string, unknown>;
  const id = typeof body.id === "string" && SESSION_ID.test(body.id) ? body.id : "";
  if (!id) throw new StripeFailed("Stripe sent back something that isn't a checkout.");
  const status = body.status === "complete" || body.status === "expired" ? body.status : "open";
  // Only ever a page on Stripe's own checkout site: this is where a customer is about to be sent to type a card number.
  const url = typeof body.url === "string" && body.url.startsWith(`${checkoutOrigin(env)}/`) ? body.url : null;
  const intent = typeof body.payment_intent === "string" ? body.payment_intent : "";
  return {
    id,
    url,
    status,
    paid: status === "complete" && body.payment_status === "paid",
    pending: status === "complete" && body.payment_status === "unpaid",
    amountPence: typeof body.amount_total === "number" && Number.isInteger(body.amount_total) ? body.amount_total : null,
    paymentRef: /^[A-Za-z0-9_]{1,120}$/.test(intent) ? intent : "",
    expiresAt: typeof body.expires_at === "number" ? body.expires_at * 1000 : null,
  };
}

/** One request to Stripe, counted against the day's allowance before it goes. Also used by `biometric.ts`. */
export async function call(env: Env, fetcher: Fetcher, method: "GET" | "POST", path: string, form?: Record<string, string>, idempotencyKey?: string): Promise<unknown> {
  const key = set(env.STRIPE_SECRET_KEY);
  if (!key) throw new StripeFailed("Card payments aren't connected.");
  // Counted before it is sent, like every other limit here.
  if (!rateTake("stripe-out", "day", STRIPE_REQUESTS_A_DAY, 24 * 60 * 60_000)) {
    console.warn(`[stripe] ${STRIPE_REQUESTS_A_DAY} requests have gone to Stripe today. Not asking again until the day has turned.`);
    throw new StripeFailed("Stripe has been asked enough for one day.");
  }
  let response: Response;
  try {
    response = await fetcher(`${apiBase(env)}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${key}`,
        accept: "application/json",
        "user-agent": "sleak-fix-payments",
        ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}),
        ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
      },
      body: form ? new URLSearchParams(form).toString() : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new StripeFailed("Stripe didn't answer.");
  }
  if (!response.ok) {
    // Its words go in the server's log, with anything that looks like a key taken out. The customer is only told it didn't work.
    const text = await response.text().catch(() => "");
    const said = text.replace(/\b[rsp]k_(live|test)_[A-Za-z0-9*]+/g, "[key]").slice(0, 300);
    console.error(`[stripe] ${method} ${path.replace(/(cs|vs|acct|tr|pi)_[A-Za-z0-9_]+/, "$1_…")} answered ${response.status}: ${said}`);
    // Its code, and nothing else of what it said, is kept for the caller to explain (a payout refused for want of balance, say).
    let code: string | null = null;
    try {
      const raw = (JSON.parse(text) as { error?: { code?: unknown } }).error?.code;
      if (typeof raw === "string" && /^[a-z_]{1,60}$/.test(raw)) code = raw;
    } catch {
      // Not JSON: no code.
    }
    throw new StripeFailed(`Stripe answered ${response.status}.`, response.status, code);
  }
  return response.json().catch(() => null);
}

/**
 * Starts a checkout for one amount, by card. Stripe's page adds Apple Pay and
 * Google Pay to that by itself on devices that have them. Klarna is offered
 * too where `klarna` says so; if Stripe refuses it, the customer still gets a
 * page to pay by card on. Nothing slower is turned on. What Stripe
 * is told about the job is its reference and a line of description. No name,
 * no address, no phone number.
 */
export async function createCheckout(
  input: { paymentId: string; amountPence: number; name: string; description: string; successUrl: string; cancelUrl: string; now: number; klarna?: boolean },
  env: Env = process.env,
  fetcher: Fetcher = fetch,
): Promise<Checkout> {
  if (!Number.isInteger(input.amountPence) || input.amountPence < CARD_MIN_PENCE || input.amountPence > CARD_MAX_PENCE) throw new StripeFailed("That amount can't be taken by card.");
  const form: Record<string, string> = {
    mode: "payment",
    "payment_method_types[0]": "card",
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "gbp",
    "line_items[0][price_data][unit_amount]": String(input.amountPence),
    "line_items[0][price_data][product_data][name]": input.name.slice(0, 120),
    client_reference_id: input.paymentId,
    "metadata[payment]": input.paymentId,
    "payment_intent_data[description]": input.name.slice(0, 120),
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    expires_at: String(Math.floor(input.now / 1000) + CHECKOUT_MINUTES * 60),
  };
  if (input.description) form["line_items[0][price_data][product_data][description]"] = input.description.slice(0, 200);
  // The same payment asked for twice (a retry after a dropped connection) gets the same checkout, not a second one.
  const start = (extra: Record<string, string>, suffix: string) => call(env, fetcher, "POST", "/v1/checkout/sessions", { ...form, ...extra }, `sleakfix-${input.paymentId}${suffix}`);
  let made: unknown;
  if (input.klarna) {
    try {
      made = await start({ "payment_method_types[1]": "klarna" }, "-k");
    } catch (error) {
      // Only when Stripe looked at it and said no, so nothing was made. Anything else could have left a checkout behind.
      if (!(error instanceof StripeFailed) || error.status !== 400) throw error;
      made = await start({}, "");
    }
  } else made = await start({}, "");
  const checkout = shape(made, env);
  if (!checkout.url || checkout.status !== "open") throw new StripeFailed("Stripe didn't hand back a page to pay on.");
  if (checkout.amountPence !== null && checkout.amountPence !== input.amountPence) throw new StripeFailed("Stripe set up a different amount from the one asked for.");
  return checkout;
}

/** What has become of a checkout: still open, paid, or run out. */
export async function readCheckout(sessionId: string, env: Env = process.env, fetcher: Fetcher = fetch): Promise<Checkout> {
  if (!SESSION_ID.test(sessionId)) throw new StripeFailed("That isn't a checkout.");
  return shape(await call(env, fetcher, "GET", `/v1/checkout/sessions/${sessionId}`), env);
}

/**
 * Closes a checkout nobody should pay any more, because the amount has
 * changed or payment is no longer being asked for. One that has already been
 * paid can't be closed: Stripe refuses, and the caller should read it instead.
 */
export async function expireCheckout(sessionId: string, env: Env = process.env, fetcher: Fetcher = fetch): Promise<Checkout> {
  if (!SESSION_ID.test(sessionId)) throw new StripeFailed("That isn't a checkout.");
  return shape(await call(env, fetcher, "POST", `/v1/checkout/sessions/${sessionId}/expire`), env);
}
