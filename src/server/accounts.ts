import type { AccountDTO, MeDTO } from "@/lib/types";
import { phoneDigits } from "@/lib/format";
import { hashPassword, hashToken, verifyPassword } from "./crypto";
import type { AccountRow, Db, TradesmanRow } from "./db";
import { conflict, notFound } from "./errors";
import { logEvent } from "./events";
import { newId, newResetToken } from "./ids";

/**
 * Optional accounts.
 *
 * Nobody needs one: a tradesman's link and PIN, or a customer's link, still do
 * everything they did before. An account is a second way in (an email and a
 * password) that also remembers things. For a tradesman it opens their
 * invoices, bank details and saved details. For a customer it lists every job
 * they have posted and lets them post another without being sent a new link.
 *
 * Accounts are only ever created from a link the admin has already handed
 * out, so there is no open sign-up: a tradesman's from their link once the PIN
 * is in, a customer's from the link they posted a job through.
 */

/** Wrong passwords in a row before sign-in is paused. */
export const SIGN_IN_ATTEMPTS = 8;
/** How long the pause lasts. Short, so guessing at someone's email can't keep them out for long. */
export const SIGN_IN_LOCK_MS = 15 * 60_000;
/** How long a reset link works for. */
export const RESET_HOURS = 24;

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function getAccount(db: Db, id: string): AccountRow | undefined {
  return db.prepare("SELECT * FROM accounts WHERE id = ?").get(id) as AccountRow | undefined;
}

/**
 * The account with this email. One email can have a tradesman's account and a
 * customer's, so say which; left out, a tradesman's is found before a customer's.
 */
export function getAccountByEmail(db: Db, email: string, kind?: AccountRow["kind"]): AccountRow | undefined {
  if (kind) return db.prepare("SELECT * FROM accounts WHERE email = ? AND kind = ?").get(normaliseEmail(email), kind) as AccountRow | undefined;
  return db.prepare("SELECT * FROM accounts WHERE email = ? ORDER BY kind = 'tradesman' DESC LIMIT 1").get(normaliseEmail(email)) as AccountRow | undefined;
}

/**
 * The same person's account of the other kind, for switching between being a
 * tradesman and a customer without signing in again. It counts only where the
 * two share an email or a mobile that was proved with a code on both, so
 * nobody can reach somebody else's by typing their address into a sign-up.
 */
export function otherAccount(db: Db, account: AccountRow): AccountRow | undefined {
  const other = account.kind === "tradesman" ? "customer" : "tradesman";
  if (account.email_verified_at !== null) {
    const byEmail = db.prepare("SELECT * FROM accounts WHERE email = ? AND kind = ? AND active = 1 AND email_verified_at IS NOT NULL").get(account.email, other) as AccountRow | undefined;
    if (byEmail) return byEmail;
  }
  const phone = phoneDigits(account.phone);
  if (account.phone_verified_at === null || !phone) return undefined;
  const rows = db.prepare("SELECT * FROM accounts WHERE kind = ? AND active = 1 AND phone_verified_at IS NOT NULL AND phone != ''").all(other) as AccountRow[];
  return rows.find((row) => phoneDigits(row.phone) === phone);
}

export function accountForTradesman(db: Db, tradesmanId: string): AccountRow | undefined {
  return db.prepare("SELECT * FROM accounts WHERE tradesman_id = ?").get(tradesmanId) as AccountRow | undefined;
}

export const emailTaken = () => conflict("That email already has an account of this kind. Sign in with it instead.", "email_taken");

/** Stores a new account. `passwordHash` comes from `hashPassword`: this module never sees a plain password it keeps. */
export function createAccount(
  db: Db,
  input: {
    kind: "tradesman" | "customer";
    email: string;
    passwordHash: string;
    name: string;
    phone: string;
    tradesmanId?: string | null;
    isDemo?: boolean;
    /** When both the email and the phone were proved with a code. Left out for accounts made before codes existed. */
    verifiedAt?: number;
  },
  now: number,
): AccountRow {
  const email = normaliseEmail(input.email);
  if (getAccountByEmail(db, email, input.kind)) throw emailTaken();
  if (input.kind === "tradesman") {
    if (!input.tradesmanId) throw conflict("A tradesman's account has to belong to a tradesman.");
    if (accountForTradesman(db, input.tradesmanId)) throw conflict("This tradesman already has an account. Sign in with it instead.", "account_exists");
  }
  const id = newId();
  db.prepare(
    `INSERT INTO accounts (id, kind, email, password_hash, name, phone, tradesman_id, is_demo, last_login_at, created_at, updated_at, email_verified_at, phone_verified_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.kind,
    email,
    input.passwordHash,
    input.name,
    input.phone,
    input.kind === "tradesman" ? input.tradesmanId : null,
    input.isDemo ? 1 : 0,
    now,
    now,
    now,
    input.verifiedAt ?? null,
    input.verifiedAt ?? null,
  );
  return getAccount(db, id) as AccountRow;
}

/** A password as it arrives (to be hashed here), or one hashed earlier, while the codes were on their way. */
type Secret = { password: string } | { passwordHash: string };
const hashed = (secret: Secret): Promise<string> => ("passwordHash" in secret ? Promise.resolve(secret.passwordHash) : hashPassword(secret.password));

/**
 * A tradesman turning their link and PIN into an account. From their link this
 * only happens once both codes are in (`signups.ts`), which passes `verifiedAt`.
 */
export async function createTradesmanAccount(db: Db, tradesman: TradesmanRow, input: { email: string; phone?: string; verifiedAt?: number } & Secret, now: number): Promise<AccountRow> {
  // Check before hashing, so a taken email is reported straight away.
  if (getAccountByEmail(db, input.email, "tradesman")) throw emailTaken();
  const passwordHash = await hashed(input);
  return db.transaction(() => {
    const account = createAccount(
      db,
      { kind: "tradesman", email: input.email, passwordHash, name: tradesman.name, phone: input.phone ?? tradesman.phone, tradesmanId: tradesman.id, isDemo: tradesman.is_demo === 1, verifiedAt: input.verifiedAt },
      now,
    );
    logEvent(db, { type: "account.created", actor: "tradesman", tradesmanId: tradesman.id, summary: `${tradesman.business_name || tradesman.name} created an account` }, now);
    return account;
  })();
}

/**
 * A customer turning the link they posted a job through into an account. The
 * job that came through the link becomes the first one on it.
 */
export async function createCustomerAccount(
  db: Db,
  args: { linkId: string; jobId: string; isDemo: boolean; email: string; name: string; phone: string; verifiedAt?: number } & Secret,
  now: number,
): Promise<AccountRow> {
  if (getAccountByEmail(db, args.email, "customer")) throw emailTaken();
  const passwordHash = await hashed(args);
  return db.transaction(() => {
    const owner = db.prepare("SELECT customer_account_id FROM jobs WHERE id = ?").get(args.jobId) as { customer_account_id: string | null } | undefined;
    if (!owner) throw notFound("That job no longer exists.");
    if (owner.customer_account_id) throw conflict("This job already belongs to an account. Sign in with it instead.", "account_exists");
    const account = createAccount(db, { kind: "customer", email: args.email, passwordHash, name: args.name, phone: args.phone, isDemo: args.isDemo, verifiedAt: args.verifiedAt }, now);
    db.prepare("UPDATE jobs SET customer_account_id = ? WHERE id = ?").run(account.id, args.jobId);
    logEvent(db, { type: "account.created", actor: "customer", jobId: args.jobId, linkId: args.linkId, summary: `${args.name || "A customer"} created an account` }, now);
    return account;
  })();
}

/* ---------------------------------- sign-in ---------------------------------- */

export type SignInResult =
  | { ok: true; account: AccountRow }
  | { ok: false; reason: "wrong" }
  | { ok: false; reason: "locked"; lockedUntil: number }
  | { ok: false; reason: "inactive" };

/** A real hash of nothing in particular, checked when the email is unknown so that takes just as long. */
let decoy: Promise<string> | null = null;
const decoyHash = () => (decoy ??= hashPassword(newResetToken()));

/**
 * Checks an email and password. An unknown email and a wrong password are
 * reported identically, and take the same time, so this can't be used to find
 * out who has an account. Eight wrong passwords in a row pause sign-in for
 * that account for fifteen minutes.
 */
export async function signIn(db: Db, email: string, password: string, now: number, kind?: AccountRow["kind"]): Promise<SignInResult> {
  const account = getAccountByEmail(db, email, kind);
  if (!account) {
    await verifyPassword(password, await decoyHash());
    return { ok: false, reason: "wrong" };
  }
  if (account.locked_until && account.locked_until > now) return { ok: false, reason: "locked", lockedUntil: account.locked_until };

  // Count this try before the password is checked, in one statement. Checking takes a moment,
  // and if the count were only written afterwards, guesses sent together would all be checked
  // against a count that none of them had changed yet. This way the eighth one to arrive locks
  // the account, and any that arrive behind it are turned away without being looked at.
  const claimed = db
    .prepare(
      `UPDATE accounts SET failed_attempts = failed_attempts + 1,
         locked_until = CASE WHEN (failed_attempts + 1) % ? = 0 THEN ? ELSE NULL END
       WHERE id = ? AND (locked_until IS NULL OR locked_until <= ?)
       RETURNING locked_until`,
    )
    .get(SIGN_IN_ATTEMPTS, now + SIGN_IN_LOCK_MS, account.id, now) as { locked_until: number | null } | undefined;
  if (!claimed) {
    const current = getAccount(db, account.id);
    return { ok: false, reason: "locked", lockedUntil: current?.locked_until ?? now + SIGN_IN_LOCK_MS };
  }

  if (!(await verifyPassword(password, account.password_hash))) {
    return claimed.locked_until ? { ok: false, reason: "locked", lockedUntil: claimed.locked_until } : { ok: false, reason: "wrong" };
  }

  // Only somebody who knows the password is told the account has been switched off.
  if (!account.active) return { ok: false, reason: "inactive" };
  db.prepare("UPDATE accounts SET failed_attempts = 0, locked_until = NULL, last_login_at = ? WHERE id = ?").run(now, account.id);
  return { ok: true, account: getAccount(db, account.id) as AccountRow };
}

/** Sets a new password and signs every device out (the caller starts a fresh session for the one in hand). */
export async function setPassword(db: Db, accountId: string, password: string, now: number): Promise<AccountRow> {
  const passwordHash = await hashPassword(password);
  const result = db
    .prepare(
      `UPDATE accounts SET password_hash = ?, session_version = session_version + 1, failed_attempts = 0, locked_until = NULL,
         reset_hash = NULL, reset_expires_at = NULL, updated_at = ? WHERE id = ?`,
    )
    .run(passwordHash, now, accountId);
  if (result.changes === 0) throw notFound("That account no longer exists.");
  return getAccount(db, accountId) as AccountRow;
}

export async function passwordMatches(account: AccountRow, password: string): Promise<boolean> {
  return verifyPassword(password, account.password_hash);
}

/* ------------------------------- password resets ------------------------------- */

/**
 * Makes a one-time link for choosing a new password. There is no email
 * service, so the admin issues it and passes it on, the same way every other
 * link in the app is handed out. Issuing a new one cancels the last.
 */
export function issueReset(db: Db, accountId: string, now: number): { token: string; expiresAt: number } {
  const account = getAccount(db, accountId);
  if (!account) throw notFound("That account no longer exists.");
  const token = newResetToken();
  const expiresAt = now + RESET_HOURS * 3_600_000;
  db.prepare("UPDATE accounts SET reset_hash = ?, reset_expires_at = ?, updated_at = ? WHERE id = ?").run(hashToken(token), expiresAt, now, accountId);
  logEvent(db, { type: "account.reset_issued", actor: "admin", tradesmanId: account.tradesman_id, summary: `Password reset link made for ${account.name || account.email}` }, now);
  return { token, expiresAt };
}

/** The account a reset link belongs to, if the link is real and still in date. */
export function accountForReset(db: Db, token: string, now: number): AccountRow | undefined {
  if (!/^[A-Za-z0-9]{24,64}$/.test(token)) return undefined;
  const account = db.prepare("SELECT * FROM accounts WHERE reset_hash = ?").get(hashToken(token)) as AccountRow | undefined;
  if (!account || !account.active || !account.reset_expires_at || account.reset_expires_at <= now) return undefined;
  return account;
}

/** Uses a reset link. It works once: setting the password clears it. */
export async function redeemReset(db: Db, token: string, password: string, now: number): Promise<AccountRow | null> {
  const account = accountForReset(db, token, now);
  if (!account) return null;
  const updated = await setPassword(db, account.id, password, now);
  logEvent(db, { type: "account.password_reset", actor: account.kind, tradesmanId: account.tradesman_id, summary: `${account.name || account.email} chose a new password` }, now);
  return updated;
}

/* --------------------------------- management --------------------------------- */

export function updateAccountProfile(db: Db, accountId: string, patch: { name?: string; phone?: string }, now: number): AccountRow {
  const account = getAccount(db, accountId);
  if (!account) throw notFound("That account no longer exists.");
  db.prepare("UPDATE accounts SET name = ?, phone = ?, updated_at = ? WHERE id = ?").run(patch.name ?? account.name, patch.phone ?? account.phone, now, accountId);
  return getAccount(db, accountId) as AccountRow;
}

/** Switching an account off signs it out everywhere. The link and PIN, or the customer's link, keep working. */
export function setAccountActive(db: Db, accountId: string, active: boolean, now: number): AccountRow {
  const result = db
    .prepare("UPDATE accounts SET active = ?, session_version = session_version + ?, updated_at = ? WHERE id = ?")
    .run(active ? 1 : 0, active ? 0 : 1, now, accountId);
  if (result.changes === 0) throw notFound("That account no longer exists.");
  return getAccount(db, accountId) as AccountRow;
}

/** Removes the sign-in. Jobs, prices, invoices and bank details all stay: only the email and password go. */
export function deleteAccount(db: Db, accountId: string, now: number): void {
  const account = getAccount(db, accountId);
  if (!account) throw notFound("That account no longer exists.");
  db.transaction(() => {
    db.prepare("DELETE FROM accounts WHERE id = ?").run(accountId);
    logEvent(db, { type: "account.deleted", actor: "admin", tradesmanId: account.tradesman_id, summary: `Account removed for ${account.name || account.email}` }, now);
  })();
}

export function meDTO(db: Db, account: AccountRow): MeDTO {
  const key = account.tradesman_id ? (db.prepare("SELECT url_key FROM tradesmen WHERE id = ?").get(account.tradesman_id) as { url_key: string } | undefined) : undefined;
  return { id: account.id, kind: account.kind, email: account.email, name: account.name, phone: account.phone, home: accountHome(account, key?.url_key) };
}

/** Where an account lands after signing in. */
export function accountHome(account: AccountRow, urlKey: string | undefined): string {
  return account.kind === "tradesman" && urlKey ? `/t/${urlKey}` : "/account";
}

export function listAccounts(db: Db, now: number): AccountDTO[] {
  const rows = db
    .prepare(
      `SELECT a.*, t.name AS t_name, t.business_name AS t_business, t.url_key AS t_key,
              (SELECT COUNT(*) FROM jobs j WHERE j.customer_account_id = a.id) AS jobs
       FROM accounts a LEFT JOIN tradesmen t ON t.id = a.tradesman_id
       ORDER BY a.created_at DESC`,
    )
    .all() as (AccountRow & { t_name: string | null; t_business: string | null; t_key: string | null; jobs: number })[];
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    email: row.email,
    name: row.kind === "tradesman" ? row.t_business || row.t_name || row.name : row.name,
    phone: row.phone,
    tradesman: row.tradesman_id && row.t_key ? { id: row.tradesman_id, name: row.t_name ?? "", businessName: row.t_business ?? "", urlKey: row.t_key } : null,
    active: row.active === 1,
    lockedUntil: row.locked_until && row.locked_until > now ? row.locked_until : null,
    resetExpiresAt: row.reset_hash && row.reset_expires_at && row.reset_expires_at > now ? row.reset_expires_at : null,
    verified: row.email_verified_at !== null && row.phone_verified_at !== null,
    jobCount: row.jobs,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
    isDemo: row.is_demo === 1,
  }));
}
