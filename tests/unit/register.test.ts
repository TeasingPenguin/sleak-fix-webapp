import { describe, expect, it } from "vitest";
import { getAccountByEmail } from "@/server/accounts";
import type { Channel, Delivery } from "@/server/notify";
import { setupOf } from "@/server/proofs";
import { resendCode, startSignup, verifySignup, type Deliver } from "@/server/signups";
import { getTradesman } from "@/server/tradesmen";
import { canTradesmanSee, tradeFeed } from "@/server/views";
import { addJob, makeDb, NOW, PASSWORD, SECRET } from "./helpers";

function outbox() {
  const sent: { channel: Channel; to: string; code: string }[] = [];
  const deliver: Deliver = async (channel, to, message) => {
    sent.push({ channel, to, code: message.code });
    return "sent" as Delivery;
  };
  const last = (channel: Channel) => sent.filter((m) => m.channel === channel).at(-1)!.code;
  return { sent, deliver, last };
}

const BASE = { postcode: "PR1 1AA", lat: 53.76, lng: -2.7, label: "Preston", town: "Preston" };

describe("signing up from the home page", () => {
  it("texts the mobile they typed, and makes a customer account only once both codes are back", async () => {
    const db = makeDb();
    const box = outbox();
    const signup = await startSignup(db, { kind: "open-customer", email: "Nia@example.com", password: PASSWORD, name: "Nia New", phone: "07700 900481" }, { now: NOW, secret: SECRET, deliver: box.deliver });
    expect(box.sent.map((m) => [m.channel, m.to])).toEqual([
      ["email", "nia@example.com"],
      ["sms", "+447700900481"],
    ]);
    expect(getAccountByEmail(db, "nia@example.com")).toBeUndefined();
    const half = await verifySignup(db, signup.id, { email: box.last("email") }, { now: NOW, secret: SECRET });
    expect(half.account).toBeNull();
    // A new text goes to the same typed mobile.
    await resendCode(db, signup.id, "sms", { now: NOW + 60_000, secret: SECRET, deliver: box.deliver });
    expect(box.sent.at(-1)).toMatchObject({ channel: "sms", to: "+447700900481" });
    const done = await verifySignup(db, signup.id, { sms: box.last("sms") }, { now: NOW + 61_000, secret: SECRET });
    expect(done.account).toMatchObject({ kind: "customer", email: "nia@example.com", tradesman_id: null });
    expect(done.account?.phone_verified_at).not.toBeNull();
  });

  it("makes a tradesman who sees no jobs until two things are on their profile", async () => {
    const db = makeDb();
    const job = addJob(db);
    const box = outbox();
    const signup = await startSignup(
      db,
      { kind: "open-tradesman", email: "tom@example.com", password: PASSWORD, name: "Tom New", businessName: "New Roofing", phone: "07700 900482", trades: ["roofing"], base: BASE },
      { now: NOW, secret: SECRET, deliver: box.deliver },
    );
    const { account } = await verifySignup(db, signup.id, { email: box.last("email"), sms: box.last("sms") }, { now: NOW, secret: SECRET });
    const t = getTradesman(db, account!.tradesman_id!)!;
    expect(t).toMatchObject({ business_name: "New Roofing", base_postcode: "PR1 1AA", phone: "07700 900482" });
    expect(t.self_joined_at).toBe(NOW);
    expect(setupOf(db, t)).toEqual({ have: [], needed: 2, done: false });
    expect(tradeFeed(db, t, NOW, "account").jobs).toHaveLength(0);
    expect(canTradesmanSee(db, t.id, job)).toBe(false);

    // A profile picture is one; a Google listing makes two.
    db.prepare("UPDATE tradesmen SET photo_key = 'p.jpg' WHERE id = ?").run(t.id);
    expect(setupOf(db, getTradesman(db, t.id)!)?.done).toBe(false);
    db.prepare("INSERT INTO trade_links (tradesman_id, kind, external_id, name, source, added_by, created_at, updated_at) VALUES (?, 'google', 'abc', 'New Roofing', 'search', 'tradesman', ?, ?)").run(t.id, NOW, NOW);
    const ready = getTradesman(db, t.id)!;
    expect(setupOf(db, ready)).toMatchObject({ have: ["photo", "google"], done: true });
    expect(tradeFeed(db, ready, NOW, "account").jobs.length).toBeGreaterThan(0);
    expect(canTradesmanSee(db, t.id, job)).toBe(true);
  });

  it("never holds back a tradesman the admin added", async () => {
    const db = makeDb();
    addJob(db);
    const t = (await import("./helpers")).addTradesman(db).row;
    expect(setupOf(db, t)).toBeNull();
    expect(tradeFeed(db, t, NOW).jobs.length).toBeGreaterThan(0);
  });
});
