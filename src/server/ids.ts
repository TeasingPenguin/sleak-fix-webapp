import { randomInt } from "node:crypto";

/** No 0/O, 1/l/i: these get read out over the phone and typed from texts. */
const READABLE = "23456789abcdefghjkmnpqrstuvwxyz";
const TOKEN = "23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz";

export function randomString(length: number, alphabet: string): string {
  let out = "";
  for (let i = 0; i < length; i++) out += alphabet[randomInt(alphabet.length)];
  return out;
}

/** Row id. 12 readable characters, about 59 bits. */
export function newId(): string {
  return randomString(12, READABLE);
}

/** The secret in a customer link. 22 characters, about 127 bits. */
export function newLinkToken(): string {
  return randomString(22, TOKEN);
}

/** The end of a public job page's address: 12 characters, about 69 bits. Short enough to look tidy in a text, far too many to guess. */
export function newShareToken(): string {
  return randomString(12, TOKEN);
}

/** The secret in a password-reset link. 32 characters, about 185 bits. */
export function newResetToken(): string {
  return randomString(32, TOKEN);
}

/** A key for the team's own tools. The start says what it is, for anybody (or any secret scanner) that comes across one. */
export function newApiKey(): string {
  return `sfk_${randomString(40, TOKEN)}`;
}

/** A customer payment's id. It is in the address a card payment comes back to, so it is as long as a reset link's. */
export function newPaymentId(): string {
  return randomString(32, TOKEN);
}

/** The random tail on a tradesman's link, so knowing their name isn't enough to find it. */
export function newUrlSuffix(): string {
  return randomString(6, READABLE);
}

const WEAK_PINS = new Set(["0000", "1111", "2222", "3333", "4444", "5555", "6666", "7777", "8888", "9999", "1234", "4321", "0123", "2580", "1212", "1122", "6969", "1004", "2000", "2468", "1357"]);

/** A 4-digit PIN that isn't one of the first ones anybody would guess. */
export function newPin(): string {
  for (;;) {
    const pin = String(randomInt(10_000)).padStart(4, "0");
    if (!WEAK_PINS.has(pin)) return pin;
  }
}

export function isWeakPin(pin: string): boolean {
  return WEAK_PINS.has(pin);
}
