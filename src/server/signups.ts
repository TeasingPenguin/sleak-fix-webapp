import { randomInt } from "node:crypto";
import { phoneDigits, ukMobile } from "@/lib/format";
import type { PendingSignupDTO, SignupDTO } from "@/lib/types";
import { accountForTradesman, createAccount, createCustomerAccount, createTradesmanAccount, emailTaken, getAccountByEmail, normaliseEmail } from "./accounts";
import { createTradesman, type NewTradesman, type TradesmanBase } from "./tradesmen";
import { decryptText, encryptText, fingerprint, hashPassword, safeEqual } from "./crypto";
import type { AccountRow, Db, SignupRow, TradesmanRow } from "./db";
import { AppError, badRequest, conflict, notFound } from "./errors";
import { logEvent } from "./events";
import { newResetToken } from "./ids";
import { isUkMobile, toE164, type Channel, type CodeMessage, type Delivery, type Person } from "./notify";

/**
 * Making an account takes two codes: one sent to the email, one texted to the
 * phone. Both have to come back before the account exists, so an account
 * always belongs to somebody who can really be reached both ways, and nobody
 * can make one in somebody else's name.
 *
 * Until then there is only a "sign-up": the details as typed, the password
 * already hashed, and the two codes. It lasts a quarter of an hour when both
 * codes were sent by a service, and a day when either is waiting for the admin
 * to pass it on, who may not see it for hours.
 *
 * A code is six digits, so there are a million of them, and guessing is what
 * everything here is built to make pointless: five tries per code, a new code
 * (and five more tries) at most three more times, and each try is counted in
 * the same statement that checks whether there are any left.
 *
 * The text goes to the mobile that was already on file for whoever the link
 * belongs to, not to one typed in for the occasion. Holding a tradesman's link
 * and PIN is all it takes to ask for an account, and if the code went wherever
 * the asker said, that would be all it took to get one. Where there is no
 * mobile on file, one can be typed, and its code is never sent by itself: it
 * goes to the admin, who can see whose number it is before passing it on.
 */

/** How long a sign-up, and so each code, lasts when a service sent both. */
export const CODE_MINUTES = 15;
/** How long it lasts when the admin has a code to pass on by hand. The tries are no more than before: a longer wait is not more guesses. */
export const HAND_HOURS = 24;
/** Wrong tries allowed at one code. */
export const CODE_TRIES = 5;
/** Codes one sign-up may be sent per channel: the first, and three more. */
export const CODE_SENDS = 4;
/** How long to wait before asking for another. */
export const RESEND_WAIT_MS = 45_000;

const lifeOf = (email: string, sms: string): number => (email === "manual" || sms === "manual" ? HAND_HOURS * 60 : CODE_MINUTES) * 60_000;

/** How a code reaches somebody. The route passes the real one; tests pass their own. */
export type Deliver = (channel: Channel, to: string, message: CodeMessage) => Promise<Delivery>;

type Ctx = { now: number; secret: string; deliver: Deliver };

export type SignupInput =
  | { kind: "tradesman"; tradesman: TradesmanRow; email: string; password: string; name: string; businessName: string; phone: string }
  | { kind: "customer"; linkId: string; jobId: string; isDemo: boolean; email: string; password: string; name: string; phone: string }
  /** From the home page, with no link: somebody new. Their typed mobile is the one texted, which is what proves it's theirs. */
  | { kind: "open-tradesman"; email: string; password: string; name: string; businessName: string; phone: string; trades: string[]; base: TradesmanBase }
  | { kind: "open-customer"; email: string; password: string; name: string; phone: string };

/** A sign-up started from the home page rather than from a link. */
export const isOpen = (row: Pick<SignupRow, "tradesman_id" | "link_id">): boolean => row.tradesman_id === null && row.link_id === null;

const newCode = (): string => String(randomInt(1_000_000)).padStart(6, "0");

/**
 * The mobile already held for whoever a link belongs to, or null when there
 * isn't one that can be texted. For a tradesman it is the one the admin has
 * for them. For a customer it is the one they gave with their job, or failing
 * that the one the admin put on their link.
 */
export function mobileOnFile(db: Db, who: { tradesmanId?: string | null; linkId?: string | null; jobId?: string | null }): string | null {
  const candidates: (string | null | undefined)[] = [];
  if (who.tradesmanId) candidates.push((db.prepare("SELECT phone FROM tradesmen WHERE id = ?").get(who.tradesmanId) as { phone: string } | undefined)?.phone);
  if (who.jobId) candidates.push((db.prepare("SELECT customer_phone AS phone FROM jobs WHERE id = ?").get(who.jobId) as { phone: string } | undefined)?.phone);
  if (who.linkId) candidates.push((db.prepare("SELECT customer_phone AS phone FROM customer_links WHERE id = ?").get(who.linkId) as { phone: string } | undefined)?.phone);
  return candidates.find((phone): phone is string => Boolean(phone) && isUkMobile(phone as string)) ?? null;
}

/** What is kept of a code: a keyed hash tied to this sign-up and channel, useless without the server's secret. */
const codeHash = (id: string, channel: Channel, code: string, secret: string): string => fingerprint(`code:${id}:${channel}:${code}`, secret);

/** A code is only kept readable when the admin is the one who has to pass it on. */
const readable = (code: string, delivery: Delivery, secret: string): string | null => (delivery === "manual" ? encryptText(code, secret, "signup-code") : null);

export function getSignup(db: Db, id: string): SignupRow | undefined {
  if (!/^[A-Za-z0-9]{24,64}$/.test(id)) return undefined;
  return db.prepare("SELECT * FROM signups WHERE id = ?").get(id) as SignupRow | undefined;
}

/** Sign-ups that ran out of time are simply forgotten. */
export function sweepSignups(db: Db, now: number): number {
  return db.prepare("DELETE FROM signups WHERE expires_at <= ?").run(now).changes;
}

const mask = {
  /** `dan@example.com` → `d••@example.com`. */
  email: (email: string): string => {
    const [name, domain] = email.split("@");
    return `${name.slice(0, 1)}${"•".repeat(Math.max(2, Math.min(6, name.length - 1)))}@${domain}`;
  },
  /** `+447700900123` → `07••• •••123`. */
  phone: (phone: string): string => `07••• •••${phone.slice(-3)}`,
};

/** What the browser is told about its own sign-up: enough to say where the codes went, and nothing that helps guess them. */
export function signupDTO(row: SignupRow, now: number): SignupDTO {
  return {
    id: row.id,
    email: mask.email(row.email),
    phone: mask.phone(row.phone),
    emailVerified: row.email_verified_at !== null,
    smsVerified: row.sms_verified_at !== null,
    emailDelivery: row.email_delivery === "sent" ? "sent" : "manual",
    smsDelivery: row.sms_delivery === "sent" ? "sent" : "manual",
    expiresAt: row.expires_at,
    resendAt: { email: resendAt(row, "email"), sms: resendAt(row, "sms") },
    now,
  };
}

/** When another code may be asked for on a channel, or null when there are none left to send. */
function resendAt(row: SignupRow, channel: Channel): number | null {
  const sends = channel === "email" ? row.email_sends : row.sms_sends;
  if (sends >= CODE_SENDS) return null;
  return (channel === "email" ? row.email_sent_at : row.sms_sent_at) + RESEND_WAIT_MS;
}

/**
 * Starts making an account: checks the details, sends the two codes and keeps
 * everything until they come back. Starting again for the same tradesman or
 * the same customer link replaces whatever was started before.
 */
export async function startSignup(db: Db, input: SignupInput, ctx: Ctx): Promise<SignupRow> {
  const { now, secret, deliver } = ctx;
  const open = input.kind === "open-tradesman" || input.kind === "open-customer";
  const kind: "tradesman" | "customer" = input.kind === "tradesman" || input.kind === "open-tradesman" ? "tradesman" : "customer";
  const email = normaliseEmail(input.email);
  if (getAccountByEmail(db, email, kind)) throw emailTaken();
  // From a link, the number on file wins over anything typed, and a typed one is only used where there is none on file.
  // From the home page there is nothing on file: the typed number is texted, and the code coming back is what proves it.
  const onFile =
    input.kind === "tradesman" ? mobileOnFile(db, { tradesmanId: input.tradesman.id }) : input.kind === "customer" ? mobileOnFile(db, { linkId: input.linkId, jobId: input.jobId }) : null;
  const mobile = onFile ?? input.phone;
  if (!isUkMobile(mobile)) {
    throw badRequest("Enter a UK mobile number we can text a code to.", { phone: "Enter a UK mobile number we can text a code to" });
  }
  if (input.kind === "tradesman") {
    if (!input.tradesman.active) throw conflict("This link has been switched off.");
    if (accountForTradesman(db, input.tradesman.id)) throw conflict("This tradesman already has an account. Sign in with it instead.", "account_exists");
  } else if (input.kind === "customer") {
    const owner = db.prepare("SELECT customer_account_id FROM jobs WHERE id = ?").get(input.jobId) as { customer_account_id: string | null } | undefined;
    if (!owner) throw notFound("That job no longer exists.");
    if (owner.customer_account_id) throw conflict("This job already belongs to an account. Sign in with it instead.", "account_exists");
  }

  const phone = toE164(mobile);
  const texted = open || onFile !== null;
  const passwordHash = await hashPassword(input.password);
  const id = newResetToken();
  const codes = { email: newCode(), sms: newCode() };
  // One object for both codes, so they share one contact. A number from a link that isn't on file proves nothing yet, so it is left out.
  const isDemo = input.kind === "tradesman" ? input.tradesman.is_demo === 1 : input.kind === "customer" ? input.isDemo : false;
  const person: Person | undefined = isDemo ? undefined : { name: input.name, email, phone: texted ? phone : null };
  const [emailDelivery, smsDelivery] = await Promise.all([
    deliver("email", email, { code: codes.email, minutes: CODE_MINUTES, person }),
    // From a link, texted by itself only to the number that was on file; otherwise it is the admin's to pass on.
    texted ? deliver("sms", phone, { code: codes.sms, minutes: CODE_MINUTES, person }) : Promise.resolve<Delivery>("manual"),
  ]);
  const businessName = input.kind === "tradesman" || input.kind === "open-tradesman" ? input.businessName : "";
  const extra = input.kind === "open-tradesman" ? JSON.stringify({ trades: input.trades, base: input.base }) : null;

  db.transaction(() => {
    sweepSignups(db, now);
    // One at a time for each tradesman, link, or email from the home page: the newest replaces the last.
    if (input.kind === "tradesman") db.prepare("DELETE FROM signups WHERE tradesman_id = ?").run(input.tradesman.id);
    else if (input.kind === "customer") db.prepare("DELETE FROM signups WHERE link_id = ?").run(input.linkId);
    else db.prepare("DELETE FROM signups WHERE tradesman_id IS NULL AND link_id IS NULL AND kind = ? AND email = ?").run(kind, email);
    db.prepare(
      `INSERT INTO signups (id, kind, tradesman_id, link_id, job_id, email, phone, name, business_name, password_hash,
         email_code_hash, sms_code_hash, email_code_enc, sms_code_enc, email_delivery, sms_delivery,
         email_sent_at, sms_sent_at, is_demo, expires_at, created_at, extra)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      kind,
      input.kind === "tradesman" ? input.tradesman.id : null,
      input.kind === "customer" ? input.linkId : null,
      input.kind === "customer" ? input.jobId : null,
      email,
      phone,
      input.name,
      businessName,
      passwordHash,
      codeHash(id, "email", codes.email, secret),
      codeHash(id, "sms", codes.sms, secret),
      readable(codes.email, emailDelivery, secret),
      readable(codes.sms, smsDelivery, secret),
      emailDelivery,
      smsDelivery,
      now,
      now,
      isDemo ? 1 : 0,
      now + lifeOf(emailDelivery, smsDelivery),
      now,
      extra,
    );
    const who = input.kind === "tradesman" ? input.tradesman.business_name || input.tradesman.name : businessName || input.name || "A customer";
    const byHand = [emailDelivery === "manual" ? "email" : null, smsDelivery === "manual" ? "text" : null].filter(Boolean);
    const making = open ? `is signing up from the home page as a ${kind}` : "is making an account";
    logEvent(
      db,
      {
        type: "signup.started",
        actor: kind,
        tradesmanId: input.kind === "tradesman" ? input.tradesman.id : null,
        jobId: input.kind === "customer" ? input.jobId : null,
        linkId: input.kind === "customer" ? input.linkId : null,
        summary: byHand.length > 0 ? `${who} ${making} and needs their ${byHand.join(" and ")} code from you. It's under Accounts` : `${who} ${making}. Their codes have been sent`,
      },
      now,
    );
  })();
  return getSignup(db, id) as SignupRow;
}

export type CodeOutcome = "right" | "wrong" | "none_left" | "not_given" | "already";

export type VerifyResult = {
  /** The sign-up as it now stands, or null once it has become an account (or been used up). */
  signup: SignupRow | null;
  email: CodeOutcome;
  sms: CodeOutcome;
  triesLeft: { email: number; sms: number };
  /** Present once both codes are in and the account exists. */
  account: AccountRow | null;
  /** The sign-up as it stood when it became that account: what they typed on the way in. */
  started: SignupRow | null;
};

const gone = () => new AppError(410, "signup_expired", "That ran out of time. Start again and we'll send new codes.");

/** Checks one code, counting the try first. Returns what happened and how many tries that channel has left. */
function tryCode(db: Db, row: SignupRow, channel: Channel, code: string | undefined, ctx: Pick<Ctx, "now" | "secret">): { outcome: CodeOutcome; left: number } {
  const tries = channel === "email" ? "email_tries" : "sms_tries";
  const verified = channel === "email" ? "email_verified_at" : "sms_verified_at";
  const used = channel === "email" ? row.email_tries : row.sms_tries;
  if (row[verified] !== null) return { outcome: "already", left: CODE_TRIES - used };
  if (code === undefined) return { outcome: "not_given", left: CODE_TRIES - used };

  // Take the try and check there was one to take in a single statement, so a flood of guesses
  // sent together still gets five between them and not five each.
  const claimed = db.prepare(`UPDATE signups SET ${tries} = ${tries} + 1 WHERE id = ? AND ${tries} < ? AND ${verified} IS NULL RETURNING ${tries} AS used`).get(row.id, CODE_TRIES) as
    | { used: number }
    | undefined;
  if (!claimed) return { outcome: "none_left", left: 0 };
  const expected = channel === "email" ? row.email_code_hash : row.sms_code_hash;
  if (!safeEqual(codeHash(row.id, channel, code, ctx.secret), expected)) return { outcome: "wrong", left: CODE_TRIES - claimed.used };
  db.prepare(`UPDATE signups SET ${verified} = ? WHERE id = ?`).run(ctx.now, row.id);
  return { outcome: "right", left: CODE_TRIES - claimed.used };
}

/**
 * Checks whichever codes were sent in. Each is judged by itself, so getting
 * the email one right is kept even if the text one was mistyped. Once both
 * are right the account is made and the sign-up is finished with.
 */
export async function verifySignup(db: Db, id: string, codes: { email?: string; sms?: string }, ctx: Omit<Ctx, "deliver">): Promise<VerifyResult> {
  const row = getSignup(db, id);
  if (!row || row.expires_at <= ctx.now) throw gone();
  const email = tryCode(db, row, "email", codes.email, ctx);
  const sms = tryCode(db, row, "sms", codes.sms, ctx);
  const now = getSignup(db, id);
  const result: VerifyResult = { signup: now ?? null, email: email.outcome, sms: sms.outcome, triesLeft: { email: email.left, sms: sms.left }, account: null, started: null };
  if (!now || now.email_verified_at === null || now.sms_verified_at === null) return result;

  // Both are in. Claim the sign-up before anything is awaited, so two requests arriving together can't both turn it into an account.
  if (db.prepare("DELETE FROM signups WHERE id = ?").run(id).changes === 0) throw gone();
  const account = await finish(db, now, ctx.now, ctx.secret);
  return { ...result, signup: null, account, started: now };
}

async function finish(db: Db, row: SignupRow, now: number, secret: string): Promise<AccountRow> {
  // The number was kept the international way for texting. It goes on file the way people write it, like every other number here.
  const phone = ukMobile(row.phone);
  if (isOpen(row)) return finishOpen(db, row, phone, now, secret);
  if (row.kind === "tradesman") {
    const tradesman = row.tradesman_id ? (db.prepare("SELECT * FROM tradesmen WHERE id = ?").get(row.tradesman_id) as TradesmanRow | undefined) : undefined;
    if (!tradesman) throw notFound("That tradesman no longer exists.");
    // A sign-up can wait a day for its codes. If they were switched off in the meantime, it doesn't go through.
    if (!tradesman.active) throw conflict("This link has been switched off.");
    return createTradesmanAccount(db, tradesman, { email: row.email, passwordHash: row.password_hash, phone, verifiedAt: now }, now);
  }
  if (!row.link_id || !row.job_id) throw notFound("That job no longer exists.");
  const link = db.prepare("SELECT revoked_at FROM customer_links WHERE id = ?").get(row.link_id) as { revoked_at: number | null } | undefined;
  if (!link || link.revoked_at !== null) throw conflict("This link has been switched off.");
  return createCustomerAccount(db, { linkId: row.link_id, jobId: row.job_id, isDemo: row.is_demo === 1, email: row.email, passwordHash: row.password_hash, name: row.name, phone, verifiedAt: now }, now);
}

/**
 * Somebody new from the home page, with both codes back. A tradesman becomes a
 * tradesman on the books, marked as having signed themselves up: they see no
 * jobs until they have added enough to their profile (`setupOf` in
 * `proofs.ts`). A customer gets an account with no jobs yet.
 */
function finishOpen(db: Db, row: SignupRow, phone: string, now: number, secret: string): AccountRow {
  if (row.kind === "customer") {
    const account = createAccount(db, { kind: "customer", email: row.email, passwordHash: row.password_hash, name: row.name, phone, verifiedAt: now }, now);
    logEvent(db, { type: "account.created", actor: "customer", summary: `${row.name || row.email} made a customer account from the home page` }, now);
    return account;
  }
  const extra = JSON.parse(row.extra ?? "{}") as { trades?: string[]; base?: TradesmanBase };
  return db.transaction(() => {
    const { row: tradesman } = createTradesman(
      db,
      { name: row.name, businessName: row.business_name, phone, email: row.email, trades: (extra.trades ?? []) as NewTradesman["trades"], notes: "Signed themselves up from the home page.", slug: "", base: extra.base ?? null },
      now,
      secret,
    );
    db.prepare("UPDATE tradesmen SET self_joined_at = ? WHERE id = ?").run(now, tradesman.id);
    logEvent(db, { type: "tradesman.joined", actor: "tradesman", tradesmanId: tradesman.id, summary: `${row.business_name || row.name} signed up as a tradesman from the home page. They see jobs once they've added two things to their profile` }, now);
    return createAccount(db, { kind: "tradesman", email: row.email, passwordHash: row.password_hash, name: row.name, phone, tradesmanId: tradesman.id, verifiedAt: now }, now);
  })();
}

/**
 * Sends a fresh code on one channel, which also gives it five fresh tries and
 * starts the clock again. Refused if the last one was only just
 * sent, or if this sign-up has had all the codes it is going to get.
 */
export async function resendCode(db: Db, id: string, channel: Channel, ctx: Ctx): Promise<SignupRow> {
  const row = getSignup(db, id);
  if (!row || row.expires_at <= ctx.now) throw gone();
  if ((channel === "email" ? row.email_verified_at : row.sms_verified_at) !== null) return row;
  const at = resendAt(row, channel);
  if (at === null) throw new AppError(429, "no_more_codes", "That's as many codes as we can send for one go. Start again to get new ones.");
  if (at > ctx.now) throw new AppError(429, "too_soon", "Give the last one a moment to arrive, then try again.", { extra: { retryAfterMs: at - ctx.now } });

  const sends = channel === "email" ? "email_sends" : "sms_sends";
  const sent = channel === "email" ? "email_sent_at" : "sms_sent_at";
  // Count the send before sending, for the same reason a guess is counted before it is checked.
  const claimed = db.prepare(`UPDATE signups SET ${sends} = ${sends} + 1, ${sent} = ? WHERE id = ? AND ${sends} < ? AND ${sent} = ?`).run(ctx.now, id, CODE_SENDS, row[sent]);
  if (claimed.changes === 0) throw new AppError(429, "too_soon", "Give the last one a moment to arrive, then try again.");

  const code = newCode();
  // A fresh text follows the same rule as the first: sent by itself only to the mobile that is on file, and still is.
  const onFile = mobileOnFile(db, { tradesmanId: row.tradesman_id, linkId: row.link_id, jobId: row.job_id });
  // From the home page, the typed number is the one being proved, so it is texted again.
  const phoneOnFile = isOpen(row) || (onFile !== null && toE164(onFile) === row.phone);
  const person: Person | undefined = row.is_demo === 1 ? undefined : { name: row.name, email: row.email, phone: phoneOnFile ? row.phone : null };
  const delivery =
    channel === "email" ? await ctx.deliver("email", row.email, { code, minutes: CODE_MINUTES, person }) : phoneOnFile ? await ctx.deliver("sms", row.phone, { code, minutes: CODE_MINUTES, person }) : "manual";
  const prefix = channel === "email" ? "email" : "sms";
  db.prepare(`UPDATE signups SET ${prefix}_code_hash = ?, ${prefix}_code_enc = ?, ${prefix}_delivery = ?, ${prefix}_tries = 0, expires_at = ? WHERE id = ?`).run(
    codeHash(id, channel, code, ctx.secret),
    readable(code, delivery, ctx.secret),
    delivery,
    ctx.now + lifeOf(channel === "email" ? delivery : row.email_delivery, channel === "sms" ? delivery : row.sms_delivery),
    id,
  );
  return getSignup(db, id) as SignupRow;
}

/**
 * Sign-ups still waiting for a code, for the admin. A code is only included
 * when it is the admin's to pass on: one a service has sent is known to nobody
 * but the person it was sent to.
 */
export function listSignups(db: Db, now: number, secret: string): PendingSignupDTO[] {
  sweepSignups(db, now);
  // Alongside what they typed goes what the admin already knows of whoever the link belongs to. Holding a link
  // (and a PIN) is all it takes to ask, so the admin is shown when the mobile isn't the one on file.
  type Row = SignupRow & { known_name: string | null; known_phone: string | null };
  const rows = db
    .prepare(
      `SELECT s.*, COALESCE(NULLIF(t.business_name, ''), t.name, l.customer_name) AS known_name,
              COALESCE(NULLIF(t.phone, ''), NULLIF(j.customer_phone, ''), NULLIF(l.customer_phone, '')) AS known_phone
       FROM signups s LEFT JOIN tradesmen t ON t.id = s.tradesman_id LEFT JOIN customer_links l ON l.id = s.link_id LEFT JOIN jobs j ON j.id = s.job_id
       ORDER BY s.created_at DESC`,
    )
    .all() as Row[];
  const code = (enc: string | null, verifiedAt: number | null) => (enc && verifiedAt === null ? decryptText(enc, secret, "signup-code") : null);
  return rows.map((row) => ({
    id: fingerprint(`signup-list:${row.id}`, secret),
    kind: row.kind,
    name: row.business_name || row.name,
    linkName: row.known_name ?? "",
    phoneOnFile: row.known_phone ?? "",
    phoneMatches: Boolean(row.known_phone) && phoneDigits(row.known_phone ?? "") === phoneDigits(row.phone),
    email: row.email,
    phone: row.phone,
    emailVerified: row.email_verified_at !== null,
    smsVerified: row.sms_verified_at !== null,
    emailCode: code(row.email_code_enc, row.email_verified_at),
    smsCode: code(row.sms_code_enc, row.sms_verified_at),
    emailDelivery: row.email_delivery === "sent" ? "sent" : "manual",
    smsDelivery: row.sms_delivery === "sent" ? "sent" : "manual",
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    isDemo: row.is_demo === 1,
  }));
}

/** How many people are waiting for a code that only the admin can give them. */
export function codesToPassOn(db: Db, now: number): number {
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM signups WHERE expires_at > ? AND ((email_code_enc IS NOT NULL AND email_verified_at IS NULL) OR (sms_code_enc IS NOT NULL AND sms_verified_at IS NULL))")
    .get(now) as { n: number };
  return row.n;
}

/**
 * The admin throwing a waiting sign-up away: nobody they know, or somebody who
 * gave up. `listId` is the id the admin's list carries, which is not the
 * sign-up's own. Whoever started it can simply start again.
 */
export function dismissSignup(db: Db, listId: string, secret: string, now: number): void {
  const rows = db.prepare("SELECT * FROM signups").all() as SignupRow[];
  const row = rows.find((r) => safeEqual(fingerprint(`signup-list:${r.id}`, secret), listId));
  if (!row) throw notFound("That sign-up has already gone.");
  db.transaction(() => {
    db.prepare("DELETE FROM signups WHERE id = ?").run(row.id);
    const known = row.tradesman_id ? (db.prepare("SELECT COALESCE(NULLIF(business_name, ''), name) AS name FROM tradesmen WHERE id = ?").get(row.tradesman_id) as { name: string } | undefined)?.name : undefined;
    logEvent(db, { type: "signup.dismissed", actor: "admin", tradesmanId: row.tradesman_id, jobId: row.job_id, linkId: row.link_id, summary: `You removed the account ${known || row.business_name || row.name || row.email} was part-way through making` }, now);
  })();
}
