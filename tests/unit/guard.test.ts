import { beforeEach, describe, expect, it } from "vitest";
import { AppError } from "@/server/errors";
import { fromAnotherSite, limitsHeld, rateCheck, rateLimit, rateReserve, rateTake, resetLimits } from "@/server/guard";

const WINDOW = 10 * 60_000;
const T = 1_800_000_000_000;

beforeEach(() => resetLimits());

/** How many of `tries` guesses get as far as being looked at, when all of them arrive before any is answered. */
function burst(tries: number, limits: Parameters<typeof rateReserve>[0]): number {
  let looked = 0;
  for (let i = 0; i < tries; i++) {
    try {
      // Nothing is awaited between asking and counting, which is the whole point.
      rateReserve(limits, WINDOW, T + i);
      looked++;
    } catch (error) {
      if (!(error instanceof AppError) || error.status !== 429) throw error;
    }
  }
  return looked;
}

describe("counting guesses", () => {
  it("lets through exactly as many as the limit, however many arrive together", () => {
    expect(burst(10_000, [{ name: "login-ip", key: "203.0.113.7", limit: 8 }])).toBe(8);
    // Somebody else's address has its own count.
    expect(burst(100, [{ name: "login-ip", key: "198.51.100.9", limit: 8 }])).toBe(8);
  });

  it("gives the slot back when the guess was right, so getting it right never slows anyone down", () => {
    for (let i = 0; i < 500; i++) rateReserve([{ name: "login-ip", key: "a", limit: 8 }], WINDOW, T + i)();
    expect(burst(20, [{ name: "login-ip", key: "a", limit: 8 }])).toBe(8);
  });

  it("only gives back its own slot, and only once", () => {
    const first = rateReserve([{ name: "pin", key: "a", limit: 3 }], WINDOW, T);
    rateReserve([{ name: "pin", key: "a", limit: 3 }], WINDOW, T + 1);
    first();
    first();
    first();
    // One wrong guess is still on the count: two more fit, a third doesn't.
    expect(burst(10, [{ name: "pin", key: "a", limit: 3 }])).toBe(2);
  });

  it("takes no slot anywhere when one of several limits is already full", () => {
    const both = (key: string) => [
      { name: "login-ip", key, limit: 8 },
      { name: "login-all", key: "all", limit: 10 },
    ];
    expect(burst(8, both("a"))).toBe(8);
    expect(burst(8, both("b"))).toBe(2);
    // The overall limit turned `c` away six times; none of those counted against `c` itself.
    expect(burst(8, both("c"))).toBe(0);
    resetLimits();
    expect(burst(9, both("c"))).toBe(8);
  });

  it("forgets a wrong guess once the window has passed", () => {
    expect(burst(8, [{ name: "login-ip", key: "a", limit: 8 }])).toBe(8);
    expect(() => rateReserve([{ name: "login-ip", key: "a", limit: 8 }], WINDOW, T + WINDOW - 1)).toThrow();
    expect(() => rateReserve([{ name: "login-ip", key: "a", limit: 8 }], WINDOW, T + WINDOW + 8)).not.toThrow();
  });

  it("says how long to wait", () => {
    burst(3, [{ name: "gate", key: "a", limit: 3 }]);
    try {
      rateLimit("gate", "a", 3, WINDOW, T + 60_000);
      throw new Error("should have been refused");
    } catch (error) {
      expect(error).toMatchObject({ status: 429, extra: { retryAfterMs: WINDOW - 60_000 } });
    }
  });
});

describe("a ceiling that doesn't turn anybody away", () => {
  it("says yes exactly as many times as the limit, however many ask together, and never throws", () => {
    const taken = Array.from({ length: 1000 }, (_, i) => rateTake("code-to", "sms:+447700900123", 6, WINDOW, T + i)).filter(Boolean).length;
    expect(taken).toBe(6);
    // Another address has its own count, and the first one comes back when the time has passed.
    expect(rateTake("code-to", "sms:+447700900124", 6, WINDOW, T)).toBe(true);
    expect(rateTake("code-to", "sms:+447700900123", 6, WINDOW, T + WINDOW - 1)).toBe(false);
    expect(rateTake("code-to", "sms:+447700900123", 6, WINDOW, T + WINDOW + 6)).toBe(true);
  });

  it("doesn't use a slot up when it says no", () => {
    for (let i = 0; i < 3; i++) expect(rateTake("gate", "a", 3, WINDOW, T)).toBe(true);
    for (let i = 0; i < 50; i++) expect(rateTake("gate", "a", 3, WINDOW, T + 1)).toBe(false);
    // The three that were taken at T have gone by now. Had the fifty refusals been counted, this would still say no.
    expect(rateTake("gate", "a", 3, WINDOW, T + WINDOW)).toBe(true);
  });
});

describe("clearing away counts that have run out", () => {
  const MINUTE = 60_000;
  const DAY = 24 * 60 * MINUTE;

  /** More visitors than are kept without tidying up, each counted once on a limit that lasts a minute. */
  function crowd(now: number): void {
    for (let i = 0; i < 5001; i++) rateLimit("gate", `visitor-${i}`, 30, MINUTE, now);
  }

  it("keeps a day's count for the whole day, however many shorter ones come and go", () => {
    for (let i = 0; i < 3; i++) expect(rateTake("texts-out", "all", 3, DAY, T)).toBe(true);
    expect(rateTake("texts-out", "all", 3, DAY, T + 1)).toBe(false);
    // Two minutes later a crowd arrives, which is when old counts are cleared away. Each is judged by
    // its own window: by the crowd's, the day's count would look two minutes stale and be thrown out.
    crowd(T + 2 * MINUTE);
    expect(rateTake("texts-out", "all", 3, DAY, T + 2 * MINUTE + 1)).toBe(false);
    expect(rateTake("texts-out", "all", 3, DAY, T + DAY - 1)).toBe(false);
    expect(rateTake("texts-out", "all", 3, DAY, T + DAY + 3)).toBe(true);
  });

  it("keeps a wrong guess on the count while a crowd comes and goes", () => {
    const tenMinutes = [{ name: "login-ip", key: "203.0.113.7", limit: 8 }];
    expect(burst(8, tenMinutes)).toBe(8);
    crowd(T + 2 * MINUTE);
    expect(() => rateReserve(tenMinutes, WINDOW, T + 2 * MINUTE + 1)).toThrow();
  });

  it("forgets the ones whose time has passed, so the list can't grow for ever", () => {
    crowd(T);
    expect(limitsHeld()).toBe(5001);
    // A minute on, one more visitor: everybody before them has run out.
    rateLimit("gate", "late", 30, MINUTE, T + MINUTE);
    expect(limitsHeld()).toBe(1);
  });

  it("keeps a count that is still being added to, going by its newest entry and not its first", () => {
    expect(rateTake("slow", "a", 2, MINUTE, T)).toBe(true);
    expect(rateTake("slow", "a", 2, MINUTE, T + 50_000)).toBe(true);
    // A crowd arrives when the first entry has run out and the second hasn't.
    crowd(T + 61_000);
    expect(rateTake("slow", "a", 2, MINUTE, T + 61_001)).toBe(true);
    // Had the whole count been thrown out with its first entry, this would be let through as well.
    expect(rateTake("slow", "a", 2, MINUTE, T + 61_002)).toBe(false);
  });

  it("clears away what is left by guesses that were turned away without being counted", () => {
    const both = (key: string) => [
      { name: "login-ip", key, limit: 8 },
      { name: "login-all", key: "all", limit: 1 },
    ];
    rateReserve(both("a"), WINDOW, T);
    // The limit for everybody is now full. Each new address is looked up, refused, and leaves an empty count behind.
    for (let i = 0; i < 6000; i++) expect(() => rateReserve(both(`visitor-${i}`), WINDOW, T + 1)).toThrow();
    expect(limitsHeld()).toBe(6000 + 2);
    rateLimit("gate", "late", 30, MINUTE, T + 2);
    // Left: the two real counts and the newcomer's.
    expect(limitsHeld()).toBe(3);
  });

  it("goes through the whole list at most once a second, however long a crowd keeps it", () => {
    // One count that lasts a tenth of a second, and then the crowd. The list is gone through as the
    // crowd arrives, with nothing in it run out yet.
    rateLimit("blink", "a", 1, 100, T);
    crowd(T);
    expect(limitsHeld()).toBe(5001 + 1);
    // Just under a second on, the first count has long run out, but it is too soon to go through the list again.
    rateLimit("gate", "late", 30, MINUTE, T + 900);
    expect(limitsHeld()).toBe(5001 + 2);
    // Still being kept doesn't make it count against anybody: its one slot is free again.
    expect(rateTake("blink", "a", 1, 100, T + 900)).toBe(true);
    // A full second after the last time, the list is gone through, and what has run out goes.
    rateLimit("gate", "later", 30, MINUTE, T + 1000);
    expect(limitsHeld()).toBe(5001 + 2);
    rateLimit("gate", "last", 30, MINUTE, T + 1001);
    expect(limitsHeld()).toBe(5001 + 3);
  });

  it("goes through a longer list less often: a second for every ten thousand counts", () => {
    for (let i = 0; i < 30_000; i++) rateLimit("gate", `visitor-${i}`, 30, MINUTE, T);
    // Somebody is looked up and not counted, which leaves an empty count for the next time through.
    rateCheck("door", "a", 5, MINUTE, T);
    rateLimit("gate", "late", 30, MINUTE, T + 2000);
    expect(limitsHeld()).toBe(30_000 + 2);
    // Three seconds after the last time, the empty one goes.
    rateLimit("gate", "later", 30, MINUTE, T + 3001);
    expect(limitsHeld()).toBe(30_000 + 2);
  });

  it("carries on clearing away if the clock is put back", () => {
    crowd(T + 10 * MINUTE);
    // By the clock it is now ten minutes earlier. Somebody is looked up and not counted, which leaves an empty count.
    rateCheck("door", "a", 5, MINUTE, T);
    expect(limitsHeld()).toBe(5001 + 1);
    rateLimit("gate", "late", 30, MINUTE, T);
    // The crowd and the newcomer. The empty one has gone, which only happens when the list is gone through.
    expect(limitsHeld()).toBe(5001 + 1);
  });

  it("keeps a count that was added to after the clock was put back, for as long as its latest entry lasts", () => {
    expect(rateTake("slow", "a", 2, MINUTE, T + 10 * MINUTE)).toBe(true);
    // By the clock it is now ten minutes earlier, and the same count is added to.
    expect(rateTake("slow", "a", 2, MINUTE, T)).toBe(true);
    // A crowd arrives when the entry stamped earlier has run out and the one stamped later hasn't.
    crowd(T + MINUTE + 1);
    // One of the two still counts, so there is room for one more and no more than that. Had the
    // count been judged by the last entry made and not the latest, it would have been thrown out.
    expect(rateTake("slow", "a", 2, MINUTE, T + MINUTE + 2)).toBe(true);
    expect(rateTake("slow", "a", 2, MINUTE, T + MINUTE + 3)).toBe(false);
  });
});

const asked = (method: string, headers: Record<string, string>) => ({ method, headers: { get: (name: string) => headers[name.toLowerCase()] ?? null } });

describe("requests sent by another website", () => {
  it("lets our own pages change things", () => {
    expect(fromAnotherSite(asked("POST", { "sec-fetch-site": "same-origin", origin: "https://sleakfix.com", host: "sleakfix.com" }))).toBe(false);
    // Typed into the address bar, or opened from a bookmark.
    expect(fromAnotherSite(asked("POST", { "sec-fetch-site": "none" }))).toBe(false);
  });

  it("refuses anything a browser says came from somewhere else, whatever it claims about its origin", () => {
    for (const site of ["cross-site", "same-site"]) {
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        expect(fromAnotherSite(asked(method, { "sec-fetch-site": site, origin: "https://sleakfix.com", host: "sleakfix.com" })), `${method} ${site}`).toBe(true);
      }
    }
  });

  it("falls back to comparing the origin with where the request was sent, for browsers that don't say", () => {
    expect(fromAnotherSite(asked("POST", { origin: "https://sleakfix.com", host: "sleakfix.com" }))).toBe(false);
    expect(fromAnotherSite(asked("POST", { origin: "https://sleakfix.com", host: "127.0.0.1:3000", "x-forwarded-host": "sleakfix.com" }))).toBe(false);
    expect(fromAnotherSite(asked("POST", { origin: "http://127.0.0.1:3310", host: "127.0.0.1:3310" }))).toBe(false);
    for (const origin of ["https://evil.example", "https://sleakfix.com.evil.example", "https://www.sleakfix.com", "http://sleakfix.com:8080", "null", "not a url"]) {
      expect(fromAnotherSite(asked("POST", { origin, host: "sleakfix.com" })), origin).toBe(true);
    }
  });

  it("never gets in the way of reading, or of things that aren't browsers", () => {
    for (const method of ["GET", "HEAD", "OPTIONS"]) expect(fromAnotherSite(asked(method, { "sec-fetch-site": "cross-site", origin: "https://evil.example" }))).toBe(false);
    expect(fromAnotherSite(asked("POST", {}))).toBe(false);
    expect(fromAnotherSite(asked("POST", { host: "sleakfix.com" }))).toBe(false);
  });
});
