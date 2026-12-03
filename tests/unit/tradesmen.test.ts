import { describe, expect, it } from "vitest";
import { decryptPin, encryptPin, fingerprint, safeEqual, signToken, verifyToken } from "@/server/crypto";
import { isWeakPin, newLinkToken, newPin, newUrlSuffix } from "@/server/ids";
import {
  createTradesman,
  getTradesman,
  getTradesmanByKey,
  listTradesmen,
  lockDurationMs,
  PIN_ATTEMPTS,
  regeneratePin,
  setTrades,
  unlockTradesman,
  updateTradesman,
  verifyPin,
} from "@/server/tradesmen";
import { addTradesman, HOUR, makeDb, NOW, SECRET } from "./helpers";

const MINUTE = 60_000;

/** A PIN that is guaranteed not to be the right one. */
const wrong = (pin: string) => (pin === "0001" ? "0002" : "0001");

describe("signed tokens", () => {
  it("round-trips a payload", () => {
    const token = signToken({ k: "admin", exp: NOW + 1000 }, SECRET);
    expect(verifyToken<{ k: string; exp: number }>(token, SECRET, NOW)).toEqual({ k: "admin", exp: NOW + 1000 });
  });

  it("rejects an expired token, including at the exact expiry instant", () => {
    const token = signToken({ exp: NOW }, SECRET);
    expect(verifyToken(token, SECRET, NOW)).toBeNull();
    expect(verifyToken(token, SECRET, NOW - 1)).not.toBeNull();
  });

  it("rejects a token with no expiry", () => {
    expect(verifyToken(signToken({ k: "admin" }, SECRET), SECRET, NOW)).toBeNull();
  });

  it("rejects a payload that has been edited", () => {
    const token = signToken({ k: "trade", id: "aaa", exp: NOW + 1000 }, SECRET);
    const [, mac] = token.split(".");
    const forged = `${Buffer.from(JSON.stringify({ k: "trade", id: "bbb", exp: NOW + 1000 })).toString("base64url")}.${mac}`;
    expect(verifyToken(forged, SECRET, NOW)).toBeNull();
  });

  it("rejects a token signed with a different secret", () => {
    const token = signToken({ exp: NOW + 1000 }, "some-other-secret-entirely");
    expect(verifyToken(token, SECRET, NOW)).toBeNull();
  });

  it.each([undefined, "", "abc", "a.b.c", ".", "x."])("rejects malformed input %j", (bad) => {
    expect(verifyToken(bad, SECRET, NOW)).toBeNull();
  });

  it("fingerprints change with the value and the secret", () => {
    expect(fingerprint("123456", SECRET)).toBe(fingerprint("123456", SECRET));
    expect(fingerprint("123456", SECRET)).not.toBe(fingerprint("123457", SECRET));
    expect(fingerprint("123456", SECRET)).not.toBe(fingerprint("123456", "other"));
  });

  it("compares strings of different lengths without throwing", () => {
    expect(safeEqual("1234", "1234")).toBe(true);
    expect(safeEqual("1234", "12345")).toBe(false);
    expect(safeEqual("", "1234")).toBe(false);
  });
});

describe("PIN storage", () => {
  it("decrypts what it encrypted, and never stores the PIN in the clear", () => {
    const stored = encryptPin("4821", SECRET);
    expect(stored).not.toContain("4821");
    expect(decryptPin(stored, SECRET)).toBe("4821");
  });

  it("encrypts the same PIN differently each time", () => {
    expect(encryptPin("4821", SECRET)).not.toBe(encryptPin("4821", SECRET));
  });

  it("returns null for the wrong secret or tampered data", () => {
    const stored = encryptPin("4821", SECRET);
    expect(decryptPin(stored, "wrong-secret")).toBeNull();
    expect(decryptPin(`${stored}x`, SECRET)).toBeNull();
    expect(decryptPin("garbage", SECRET)).toBeNull();
  });
});

describe("changing trades", () => {
  it("keeps one of each in the usual order, says who did it, and says nothing when nothing changed", () => {
    const db = makeDb();
    const { row } = addTradesman(db);
    setTrades(db, row, [], "admin", NOW);
    const said = () => (db.prepare("SELECT actor FROM events WHERE type = 'tradesman.trades' ORDER BY id").all() as { actor: string }[]).map((e) => e.actor);
    const before = said().length;
    expect(setTrades(db, row, ["garden", "plumbing", "garden"], "tradesman", NOW)).toEqual(["plumbing", "garden"]);
    expect(JSON.parse(getTradesman(db, row.id)!.trades)).toEqual(["plumbing", "garden"]);
    expect(setTrades(db, row, ["garden", "plumbing"], "admin", NOW)).toEqual(["plumbing", "garden"]);
    expect(said().slice(before)).toEqual(["tradesman"]);
  });
});

describe("generated ids", () => {
  it("makes 4-digit PINs that avoid the obvious ones", () => {
    for (let i = 0; i < 2000; i++) {
      const pin = newPin();
      expect(pin).toMatch(/^\d{4}$/);
      expect(isWeakPin(pin)).toBe(false);
    }
    expect(isWeakPin("1234")).toBe(true);
    expect(isWeakPin("0000")).toBe(true);
  });

  it("makes link tokens that are long, unique and URL-safe", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) seen.add(newLinkToken());
    expect(seen.size).toBe(500);
    for (const token of seen) expect(token).toMatch(/^[A-Za-z0-9]{22}$/);
    expect(newUrlSuffix()).toMatch(/^[a-z0-9]{6}$/);
  });
});

describe("tradesman links", () => {
  it("builds the link from the business name plus a random tail", () => {
    const db = makeDb();
    const { row, pin } = addTradesman(db, "Dan Hartley", "Hartley Plumbing & Heating");
    expect(row.url_key).toMatch(/^hartley-plumbing-and-heating-[a-z0-9]{6}$/);
    expect(pin).toMatch(/^\d{4}$/);
    expect(getTradesmanByKey(db, row.url_key)?.id).toBe(row.id);
  });

  it("gives two tradesmen with the same name different links", () => {
    const db = makeDb();
    const a = addTradesman(db, "Dan Hartley", "Same Name Ltd").row;
    const b = addTradesman(db, "Dan Hartley", "Same Name Ltd").row;
    expect(a.url_key).not.toBe(b.url_key);
  });

  it("honours a custom slug and falls back when there is nothing to slugify", () => {
    const db = makeDb();
    const custom = createTradesman(db, { name: "Dan", businessName: "", phone: "", email: "", trades: [], notes: "", slug: "dans-plumbing", base: null }, NOW, SECRET).row;
    expect(custom.url_key).toMatch(/^dans-plumbing-[a-z0-9]{6}$/);
    const blank = createTradesman(db, { name: "!!!", businessName: "", phone: "", email: "", trades: [], notes: "", slug: "", base: null }, NOW, SECRET).row;
    expect(blank.url_key).toMatch(/^trade-[a-z0-9]{6}$/);
  });

  it("does not find a tradesman from the readable half of the link alone", () => {
    const db = makeDb();
    addTradesman(db, "Dan Hartley", "Hartley Plumbing");
    expect(getTradesmanByKey(db, "hartley-plumbing")).toBeUndefined();
    expect(getTradesmanByKey(db, "")).toBeUndefined();
    expect(getTradesmanByKey(db, "' OR 1=1 --")).toBeUndefined();
  });

  it("only ever exposes the PIN through the admin listing", () => {
    const db = makeDb();
    const { row, pin } = addTradesman(db);
    expect(JSON.stringify(row)).not.toContain(`"${pin}"`);
    expect(listTradesmen(db, SECRET)[0].pin).toBe(pin);
  });
});

describe("PIN checks", () => {
  it("accepts the right PIN and records the visit", () => {
    const db = makeDb();
    const { row, pin } = addTradesman(db);
    expect(verifyPin(db, row, pin, NOW, SECRET)).toEqual({ ok: true });
    expect(getTradesman(db, row.id)?.last_seen_at).toBe(NOW);
  });

  it("counts down the attempts left on each wrong PIN", () => {
    const db = makeDb();
    const { row, pin } = addTradesman(db);
    for (let left = PIN_ATTEMPTS - 1; left >= 1; left--) {
      const result = verifyPin(db, getTradesman(db, row.id)!, wrong(pin), NOW, SECRET);
      expect(result).toEqual({ ok: false, reason: "wrong", attemptsLeft: left });
    }
  });

  it("counts every guess of a burst sent together, though they all arrive holding the same old count", () => {
    const db = makeDb();
    const { row, pin } = addTradesman(db);
    // Every request reads the tradesman before its PIN arrives, so a thousand sent at once all carry
    // "no wrong tries yet". Each one still has to be counted against what the one before it left.
    const results = Array.from({ length: 1000 }, (_, i) => verifyPin(db, row, i === 600 ? pin : wrong(pin), NOW, SECRET));
    expect(results.filter((r) => !r.ok && r.reason === "wrong")).toHaveLength(PIN_ATTEMPTS - 1);
    expect(results.filter((r) => !r.ok && r.reason === "locked")).toHaveLength(1000 - (PIN_ATTEMPTS - 1));
    // The right PIN was in the burst, far too late to be looked at.
    expect(results.some((r) => r.ok)).toBe(false);
    expect(getTradesman(db, row.id)).toMatchObject({ failed_attempts: PIN_ATTEMPTS, locked_until: NOW + lockDurationMs(PIN_ATTEMPTS) });
  });

  it("locks the link on the fifth wrong PIN, and the right PIN no longer works while locked", () => {
    const db = makeDb();
    const { row, pin } = addTradesman(db);
    let last;
    for (let i = 0; i < PIN_ATTEMPTS; i++) last = verifyPin(db, getTradesman(db, row.id)!, wrong(pin), NOW, SECRET);
    expect(last).toEqual({ ok: false, reason: "locked", lockedUntil: NOW + 15 * MINUTE });

    // Even the correct PIN is refused during the lock, so a lock can't be used to confirm a guess.
    expect(verifyPin(db, getTradesman(db, row.id)!, pin, NOW + MINUTE, SECRET)).toEqual({
      ok: false,
      reason: "locked",
      lockedUntil: NOW + 15 * MINUTE,
    });
  });

  it("does not count attempts made while locked", () => {
    const db = makeDb();
    const { row, pin } = addTradesman(db);
    for (let i = 0; i < PIN_ATTEMPTS; i++) verifyPin(db, getTradesman(db, row.id)!, wrong(pin), NOW, SECRET);
    for (let i = 0; i < 20; i++) verifyPin(db, getTradesman(db, row.id)!, wrong(pin), NOW + MINUTE, SECRET);
    expect(getTradesman(db, row.id)?.failed_attempts).toBe(PIN_ATTEMPTS);
  });

  it("lets them in with the right PIN once the lock has run out", () => {
    const db = makeDb();
    const { row, pin } = addTradesman(db);
    for (let i = 0; i < PIN_ATTEMPTS; i++) verifyPin(db, getTradesman(db, row.id)!, wrong(pin), NOW, SECRET);
    const after = NOW + 15 * MINUTE;
    expect(verifyPin(db, getTradesman(db, row.id)!, pin, after, SECRET)).toEqual({ ok: true });
    const fresh = getTradesman(db, row.id)!;
    expect(fresh.failed_attempts).toBe(0);
    expect(fresh.locked_until).toBeNull();
  });

  it("locks for longer each time: 15 minutes, 1 hour, 6 hours, then a day", () => {
    expect(lockDurationMs(5)).toBe(15 * MINUTE);
    expect(lockDurationMs(10)).toBe(HOUR);
    expect(lockDurationMs(15)).toBe(6 * HOUR);
    expect(lockDurationMs(20)).toBe(24 * HOUR);
    expect(lockDurationMs(500)).toBe(24 * HOUR);

    const db = makeDb();
    const { row, pin } = addTradesman(db);
    let clock = NOW;
    const expected = [15 * MINUTE, HOUR, 6 * HOUR, 24 * HOUR, 24 * HOUR];
    for (const duration of expected) {
      let last;
      for (let i = 0; i < PIN_ATTEMPTS; i++) last = verifyPin(db, getTradesman(db, row.id)!, wrong(pin), clock, SECRET);
      expect(last).toEqual({ ok: false, reason: "locked", lockedUntil: clock + duration });
      clock += duration;
    }
  });

  it("keeps brute force impractical: a week of hammering gets about 50 guesses out of 10,000", () => {
    const db = makeDb();
    const { row, pin } = addTradesman(db);
    // Try a wrong PIN every second for a simulated week, skipping ahead whenever the link is locked.
    let guesses = 0;
    for (let t = NOW; t < NOW + 7 * 24 * HOUR; t += 1000) {
      const result = verifyPin(db, getTradesman(db, row.id)!, wrong(pin), t, SECRET);
      guesses++;
      if (result.ok === false && result.reason === "locked") t = result.lockedUntil - 1000;
    }
    expect(guesses).toBeLessThanOrEqual(55);
  });

  it("a new PIN replaces the old one, clears the lock and signs every device out", () => {
    const db = makeDb();
    const { row, pin } = addTradesman(db);
    for (let i = 0; i < PIN_ATTEMPTS; i++) verifyPin(db, getTradesman(db, row.id)!, wrong(pin), NOW, SECRET);

    const next = regeneratePin(db, row.id, NOW, SECRET);
    expect(next.pin).not.toBe(pin);
    expect(next.row.pin_version).toBe(row.pin_version + 1);
    expect(next.row.locked_until).toBeNull();
    expect(verifyPin(db, next.row, pin, NOW, SECRET).ok).toBe(false);
    expect(verifyPin(db, getTradesman(db, row.id)!, next.pin, NOW, SECRET)).toEqual({ ok: true });
  });

  it("the admin can lift a lock without changing the PIN", () => {
    const db = makeDb();
    const { row, pin } = addTradesman(db);
    for (let i = 0; i < PIN_ATTEMPTS; i++) verifyPin(db, getTradesman(db, row.id)!, wrong(pin), NOW, SECRET);
    const unlocked = unlockTradesman(db, row.id, NOW);
    expect(verifyPin(db, unlocked, pin, NOW, SECRET)).toEqual({ ok: true });
  });

  it("refuses a switched-off tradesman even with the right PIN, and signs them out", () => {
    const db = makeDb();
    const { row, pin } = addTradesman(db);
    const off = updateTradesman(db, row.id, { active: false }, NOW);
    expect(off.pin_version).toBe(row.pin_version + 1);
    expect(verifyPin(db, off, pin, NOW, SECRET)).toEqual({ ok: false, reason: "inactive" });
  });

  it.each(["", "12", "12345", "abcd", "48 21"])("treats %j as a wrong PIN rather than crashing", (bad) => {
    const db = makeDb();
    const { row } = addTradesman(db);
    expect(verifyPin(db, row, bad, NOW, SECRET).ok).toBe(false);
  });
});
