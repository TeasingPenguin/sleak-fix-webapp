import { describe, expect, it } from "vitest";
import { bioView, startBioCheck, syncBioCheck, clearBioTick } from "@/server/biometric";
import type { Fetcher } from "@/server/stripe";
import { getTradesman } from "@/server/tradesmen";
import { trustOf } from "@/server/proofs";
import { setIdVerified } from "@/server/idchecks";
import { tradeFeed } from "@/server/views";
import { addTradesman, makeDb, NOW } from "./helpers";

const ENV = { STRIPE_SECRET_KEY: "rk_test_unit", STRIPE_API_URL: "https://stripe.test", STRIPE_VERIFY_ORIGIN: "https://verify.test" };

/** A Stripe that keeps its checks in memory, and what it was asked. */
function fakeStripe() {
  const sessions = new Map<string, { id: string; status: string; last_error: { code: string } | null }>();
  const asked: { method: string; path: string; body: string }[] = [];
  let url = (id: string) => `https://verify.test/start/${id}`;
  const fetcher: Fetcher = async (address, init) => {
    const path = new URL(address).pathname;
    const body = String(init?.body ?? "");
    asked.push({ method: init?.method ?? "GET", path, body });
    if (path === "/v1/identity/verification_sessions") {
      const id = `vs_unit${String(sessions.size + 1).padStart(6, "0")}`;
      sessions.set(id, { id, status: "requires_input", last_error: null });
      return Response.json({ ...sessions.get(id), url: url(id) });
    }
    const id = path.split("/")[4];
    const s = sessions.get(id);
    if (!s) return Response.json({ error: {} }, { status: 404 });
    if (path.endsWith("/cancel")) s.status = "canceled";
    return Response.json({ ...s, url: null });
  };
  return { sessions, asked, fetcher, setUrl: (f: typeof url) => (url = f) };
}

describe("the biometric ID check", () => {
  it("is only given when Stripe says it passed, and coming back proves nothing", async () => {
    const db = makeDb();
    const t = addTradesman(db, "Dan Hartley", "Hartley Plumbing").row;
    const stripe = fakeStripe();
    const url = await startBioCheck(db, t, "https://app.test/t/x?bio=1", NOW, ENV, stripe.fetcher);
    expect(url).toMatch(/^https:\/\/verify\.test\//);
    const made = new URLSearchParams(stripe.asked[0].body);
    expect(made.get("options[document][require_matching_selfie]")).toBe("true");
    expect(made.get("metadata[tradesman]")).toBe(t.id);
    // Nothing about who they are goes to Stripe.
    expect(stripe.asked[0].body).not.toContain("Hartley");
    expect(bioView(db, getTradesman(db, t.id)!, ENV).state).toBe("started");

    // Still waiting at Stripe: no tick.
    await syncBioCheck(db, t.id, NOW + 60_000, ENV, stripe.fetcher);
    expect(getTradesman(db, t.id)!.bio_verified_at).toBeNull();

    [...stripe.sessions.values()][0].status = "verified";
    await syncBioCheck(db, t.id, NOW + 120_000, ENV, stripe.fetcher);
    const after = getTradesman(db, t.id)!;
    expect(after.bio_verified_at).toBe(NOW + 120_000);
    expect(bioView(db, after, ENV).state).toBe("verified");
    expect(trustOf(db, after, null, NOW).bioVerified).toBe(true);

    clearBioTick(db, after, NOW + 200_000);
    expect(getTradesman(db, t.id)!.bio_verified_at).toBeNull();
  });

  it("says why a check failed, in plain words", async () => {
    const db = makeDb();
    const t = addTradesman(db, "Dan Hartley", "Hartley Plumbing").row;
    const stripe = fakeStripe();
    await startBioCheck(db, t, "https://app.test/r", NOW, ENV, stripe.fetcher);
    [...stripe.sessions.values()][0].last_error = { code: "selfie_face_mismatch" };
    await syncBioCheck(db, t.id, NOW + 60_000, ENV, stripe.fetcher);
    const view = bioView(db, getTradesman(db, t.id)!, ENV);
    expect(view.state).toBe("failed");
    expect(view.reason).toMatch(/selfie didn't match/);
  });

  it("calls off a waiting check when a new one starts, and limits how many a day", async () => {
    const db = makeDb();
    const t = addTradesman(db, "Chris Dobson", "Dobson Fencing").row;
    const stripe = fakeStripe();
    await startBioCheck(db, t, "https://app.test/r", NOW, ENV, stripe.fetcher);
    await startBioCheck(db, t, "https://app.test/r", NOW, ENV, stripe.fetcher);
    expect([...stripe.sessions.values()].map((s) => s.status)).toEqual(["canceled", "requires_input"]);
    await startBioCheck(db, t, "https://app.test/r", NOW, ENV, stripe.fetcher);
    await expect(startBioCheck(db, t, "https://app.test/r", NOW, ENV, stripe.fetcher)).rejects.toMatchObject({ status: 429 });
  });

  it("never sends anybody to a page that isn't Stripe's", async () => {
    const db = makeDb();
    const t = addTradesman(db, "Sam Price", "Price Roofing").row;
    const stripe = fakeStripe();
    stripe.setUrl((id) => `https://evil.test/${id}`);
    await expect(startBioCheck(db, t, "https://app.test/r", NOW, ENV, stripe.fetcher)).rejects.toMatchObject({ status: 502 });
  });

  it("isn't offered without a Stripe key", () => {
    const db = makeDb();
    const t = addTradesman(db, "Sam Price", "Price Roofing").row;
    expect(bioView(db, t, {}).available).toBe(false);
  });
});

describe("the nudge to fill in a profile", () => {
  it("lists only what they haven't added, and counts something waiting for the admin as added", () => {
    const db = makeDb();
    const t = addTradesman(db, "Nina Nudge", "Nudge Joinery").row;
    expect(tradeFeed(db, t, NOW).me.profileToAdd).toEqual(["google", "facebook", "company", "id", "bio"]);
    db.prepare("INSERT INTO trade_links (tradesman_id, kind, external_id, name, source, added_by, created_at, updated_at) VALUES (?, 'google', 'abc', 'Nudge Joinery', 'search', 'tradesman', ?, ?)").run(t.id, NOW, NOW);
    setIdVerified(db, getTradesman(db, t.id)!, true, "admin", NOW);
    db.prepare("UPDATE tradesmen SET bio_verified_at = ? WHERE id = ?").run(NOW, t.id);
    expect(tradeFeed(db, getTradesman(db, t.id)!, NOW).me.profileToAdd).toEqual(["facebook", "company"]);
  });
});
