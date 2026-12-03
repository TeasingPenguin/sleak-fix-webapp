import "server-only";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Where things live on disk, and the two secrets the app needs.
 *
 * Everything the app writes goes under one folder (`DATA_DIR`, `./data` by
 * default): the SQLite database, uploaded photos and videos, and a generated
 * signing key. Back that folder up and you have backed up the app.
 */

export function dataDir(): string {
  // A setting chooses this folder, so the bundler can't know where it is. Left to guess, it lists
  // the whole project as files the server might read: the comments tell it not to follow this path.
  const dir = path.resolve(/* turbopackIgnore: true */ process.env.DATA_DIR || path.join(process.cwd(), "data"));
  if (!existsSync(/* turbopackIgnore: true */ dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

export function uploadsDir(): string {
  const dir = path.join(dataDir(), "uploads");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Where the pictures people send to have their ID checked are kept until the
 * admin has looked: a folder of its own, away from the photos anybody else is
 * ever sent, that only this app's user can open. What is in it is encrypted.
 *
 * It sits in the data folder unless `ID_CHECKS_DIR` says otherwise. That is
 * there because the data folder is the one thing that gets backed up, and a
 * backup is the one place a picture would outlive being deleted: set it to
 * somewhere the backups don't reach and "deleted" means gone.
 */
export function idChecksDir(): string {
  const elsewhere = process.env.ID_CHECKS_DIR?.trim();
  const dir = elsewhere && path.isAbsolute(elsewhere) ? path.resolve(elsewhere) : path.join(dataDir(), "id-checks");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export function databasePath(): string {
  return path.join(dataDir(), "sleakfix.db");
}

type Cache = { secret?: string };
const cache: Cache = ((globalThis as { __sleakfixConfig?: Cache }).__sleakfixConfig ??= {});

/**
 * The key that signs session cookies and encrypts stored PINs. Set
 * `SESSION_SECRET` in production. Without it one is generated on first run and
 * kept in the data folder, so sessions survive restarts.
 */
export function sessionSecret(): string {
  if (cache.secret) return cache.secret;
  const fromEnv = process.env.SESSION_SECRET?.trim();
  if (fromEnv && fromEnv.length >= 16) {
    cache.secret = fromEnv;
    return fromEnv;
  }
  const file = path.join(dataDir(), "secret.key");
  if (existsSync(file)) {
    const stored = readFileSync(file, "utf8").trim();
    if (stored.length >= 32) {
      cache.secret = stored;
      return stored;
    }
  }
  const generated = randomBytes(48).toString("base64url");
  writeFileSync(file, `${generated}\n`, { mode: 0o600 });
  cache.secret = generated;
  return generated;
}

/**
 * Who the business is, for the terms customers and tradesmen agree to: a
 * company has to say its registered name, number and office wherever it
 * trades online. Anything not set is left out of the page rather than guessed.
 */
export function companyDetails(): { legalName: string; number: string; office: string; email: string } {
  const set = (value: string | undefined) => value?.trim() ?? "";
  return {
    legalName: set(process.env.COMPANY_LEGAL_NAME) || set(process.env.NEXT_PUBLIC_BRAND_COMPANY) || "Sleak Property Services",
    number: set(process.env.COMPANY_NUMBER),
    office: set(process.env.COMPANY_REGISTERED_OFFICE),
    email: set(process.env.CONTACT_EMAIL),
  };
}

/** The fewest characters an admin passcode may have. Shorter than this, sign-in is refused outright. */
export const PASSCODE_MIN_LENGTH = 8;

/** The admin passcode. Deliberately has no default: with none set, nobody can sign in. */
export function adminPasscode(): string | null {
  const value = process.env.ADMIN_PASSCODE?.trim();
  return value ? value : null;
}

/** Demo jobs, tradesmen and links are added to an empty database unless this is off. */
export function seedDemoData(): boolean {
  return process.env.SEED_DEMO_DATA !== "false";
}
