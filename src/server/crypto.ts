import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

/**
 * Small, dependency-free primitives. Every function takes the secret as an
 * argument so the tests can run them without touching the environment.
 */

function b64url(buf: Buffer): string {
  return buf.toString("base64url");
}

function key(secret: string, purpose: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, "sleakfix", purpose, 32));
}

/** Compares two strings without leaking where they first differ, or how long either is. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** Signs a JSON payload: `<payload>.<mac>`, both base64url. */
export function signToken(payload: Record<string, unknown>, secret: string): string {
  const body = b64url(Buffer.from(JSON.stringify(payload)));
  const mac = b64url(createHmac("sha256", key(secret, "session")).update(body).digest());
  return `${body}.${mac}`;
}

/**
 * Returns the payload if the signature is valid and it hasn't expired. The
 * payload must carry `exp` (ms since epoch); a token without one is rejected.
 */
export function verifyToken<T extends { exp: number }>(token: string | undefined, secret: string, now: number): T | null {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return null;
  const body = token.slice(0, dot);
  const mac = token.slice(dot + 1);
  const expected = b64url(createHmac("sha256", key(secret, "session")).update(body).digest());
  if (!safeEqual(mac, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
    if (typeof payload !== "object" || payload === null) return null;
    if (typeof payload.exp !== "number" || payload.exp <= now) return null;
    return payload;
  } catch {
    return null;
  }
}

/** A short, stable fingerprint, used to tie a session to the passcode that created it. */
export function fingerprint(value: string, secret: string): string {
  return b64url(createHmac("sha256", key(secret, "fingerprint")).update(value).digest()).slice(0, 16);
}

/**
 * Encrypts a short piece of text that has to be read back later (AES-256-GCM).
 * `purpose` gives each kind of secret its own key, so a PIN can never be
 * decrypted as bank details or the other way round.
 */
export function encryptText(text: string, secret: string, purpose: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(secret, purpose), iv);
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return `${b64url(iv)}.${b64url(data)}.${b64url(cipher.getAuthTag())}`;
}

/** Returns null if the text was tampered with, or encrypted with a different secret or purpose. */
export function decryptText(stored: string, secret: string, purpose: string): string | null {
  const [iv, data, tag] = stored.split(".");
  if (!iv || !data || !tag) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key(secret, purpose), Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/**
 * Encrypts a whole file's bytes (AES-256-GCM) into one buffer: a version
 * byte, the nonce, the tag, then the scrambled bytes. `bound` names what the
 * file belongs to (whose it is, which of their files), and has to be given
 * again to read it, so a file moved onto somebody else's record can't be
 * opened as theirs.
 */
export function encryptBytes(data: Buffer, secret: string, purpose: string, bound = ""): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(secret, purpose), iv);
  cipher.setAAD(Buffer.from(bound, "utf8"));
  const body = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), body]);
}

/** Returns null if the bytes were tampered with, cut short, or encrypted with a different secret, purpose or `bound`. */
export function decryptBytes(stored: Buffer, secret: string, purpose: string, bound = ""): Buffer | null {
  if (stored.length < 29 || stored[0] !== 1) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key(secret, purpose), stored.subarray(1, 13));
    decipher.setAAD(Buffer.from(bound, "utf8"));
    decipher.setAuthTag(stored.subarray(13, 29));
    return Buffer.concat([decipher.update(stored.subarray(29)), decipher.final()]);
  } catch {
    return null;
  }
}

/**
 * PINs are stored encrypted rather than hashed. The admin needs to be able to
 * read one back to a tradesman over the phone, and a hash of a 4-digit number
 * protects nothing anyway: there are only 10,000 to try.
 */
export function encryptPin(pin: string, secret: string): string {
  return encryptText(pin, secret, "pin");
}

export function decryptPin(stored: string, secret: string): string | null {
  return decryptText(stored, secret, "pin");
}

/* --------------------------------- passwords --------------------------------- */

/**
 * Account passwords are hashed with scrypt and can't be read back by anyone,
 * the admin included. The cost settings are stored with each hash, so they
 * can be raised later without locking anybody out.
 *
 * N = 2^15, r = 8, p = 3 is one of the settings OWASP lists for scrypt.
 */
const SCRYPT = { logN: 15, r: 8, p: 3, keyLength: 32, saltLength: 16 } as const;

function scryptKey(password: string, salt: Buffer, logN: number, r: number, p: number, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const N = 2 ** logN;
    // Node refuses anything needing more than 32 MB unless told it may use more.
    scrypt(password.normalize("NFKC"), salt, length, { N, r, p, maxmem: 256 * N * r }, (error, derived) => (error ? reject(error) : resolve(derived)));
  });
}

export type PasswordCost = { logN: number; r: number; p: number };

/** `cost` is there for the day the settings are raised, and so the tests can use a cheap one. Leave it alone otherwise. */
export async function hashPassword(password: string, cost: PasswordCost = SCRYPT): Promise<string> {
  const salt = randomBytes(SCRYPT.saltLength);
  const derived = await scryptKey(password, salt, cost.logN, cost.r, cost.p, SCRYPT.keyLength);
  return `scrypt$${cost.logN}$${cost.r}$${cost.p}$${b64url(salt)}$${b64url(derived)}`;
}

/** True when `password` is the one `stored` was made from. Never throws: a malformed hash just doesn't match. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, logN, r, p, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const cost = [Number(logN), Number(r), Number(p)];
  // Bounds stop a corrupted row from asking for gigabytes of memory.
  if (!cost.every(Number.isInteger) || cost[0] < 10 || cost[0] > 20 || cost[1] < 1 || cost[1] > 16 || cost[2] < 1 || cost[2] > 8) return false;
  try {
    const expected = Buffer.from(hash, "base64url");
    const derived = await scryptKey(password, Buffer.from(salt, "base64url"), cost[0], cost[1], cost[2], expected.length);
    return derived.length === expected.length && timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/**
 * What is stored for a one-time link (a password reset): a plain SHA-256 of
 * the token. The token itself is long and random, so unlike a password it
 * needs no slow hash, and the database never holds anything that would work
 * as the link.
 */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("base64url");
}
