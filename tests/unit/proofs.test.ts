import { resetLimits } from "@/server/guard";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db, TradesmanRow } from "@/server/db";
import { AppError } from "@/server/errors";
import { listEvents } from "@/server/events";
import { saveIdPart } from "@/server/idchecks";
import { getJob } from "@/server/jobs";
import type { Fetcher } from "@/server/lookups";
import { checkLink, checkPhoto, checksFor, chooseLink, decideProof, DO_AGAIN, FIGURES_FRESH_MS, initialOf, linkDTO, linksFor, photoForPrice, profileView, proposeFigures, refreshLinks, refreshLinksNowAndThen, removeLink, safeUrl, setFigures, setIdVerified, setPhoto, trustOf, yearsSince } from "@/server/proofs";
import { awardQuote, submitQuote } from "@/server/quotes";
import { getTradesman, listTradesmen } from "@/server/tradesmen";
import { adminFeed, customerFeed, tradeFeed } from "@/server/views";
import { addTradesman, DAY, makeDb, NOW, QUOTE, SECRET, usedLink } from "./helpers";

// Lookups are counted against a daily ceiling, so each test starts from nought.
beforeEach(() => resetLimits());

const PLACE_ID = "ChIJabc123DEF456ghi";
const KEYS = { GOOGLE_PLACES_API_KEY: "g", COMPANIES_HOUSE_API_KEY: "c", FACEBOOK_APP_TOKEN: "f" };

/** The three services, answering with whatever figures the test says they hold today. */
function services(figures: { rating?: number; reviews?: number; founded?: string; status?: string; fb?: number; fbReviews?: number } = {}) {
  const calls: string[] = [];
  const fetcher: Fetcher = async (url) => {
    calls.push(url);
    if (url.includes(`/v1/places/${PLACE_ID}`)) {
      return Response.json({ id: PLACE_ID, displayName: { text: "Hartley Plumbing" }, formattedAddress: "12 Mill Yard, Manchester", rating: figures.rating ?? 4.8, userRatingCount: figures.reviews ?? 127, googleMapsUri: "https://maps.google.com/?cid=123" });
    }
    if (url.includes("/company/09876543")) return Response.json({ company_number: "09876543", company_name: "HARTLEY PLUMBING LTD", company_status: figures.status ?? "active", date_of_creation: figures.founded ?? "2016-03-14" });
    if (url.includes("/hartleyplumbing?")) return Response.json({ id: "100064000000001", name: "Hartley Plumbing", link: "https://www.facebook.com/hartleyplumbing", overall_star_rating: figures.fb ?? 4.9, rating_count: figures.fbReviews ?? 61 });
    return new Response("{}", { status: 404 });
  };
  return { calls, fetcher };
}

function setup() {
  const db = makeDb();
  const { link, job } = usedLink(db);
  const dan = addTradesman(db, "Dan Hartley", "Hartley Plumbing").row;
  const chris = addTradesman(db, "Chris Dobson", "Dobson Fencing").row;
  const price = (who: TradesmanRow, amountPence: number, at = NOW) => submitQuote(db, { job: getJob(db, job.id)!, tradesman: who, input: { ...QUOTE, amountPence }, by: "tradesman" }, at);
  return { db, link, job, dan, chris, price };
}

const fresh = (db: Db, t: TradesmanRow) => getTradesman(db, t.id)!;
const shownTo = (db: Db, link: Parameters<typeof customerFeed>[1]) => customerFeed(db, link, NOW).jobs[0].options.map((o) => o.trust);

function refusal(run: () => unknown): AppError {
  try {
    run();
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("Expected that to be refused, and it wasn't.");
}

describe("years since a day", () => {
  it("counts whole years, and only ones that have fully gone by", () => {
    const now = Date.UTC(2026, 10, 28);
    expect(yearsSince("2016-03-14", now)).toBe(10);
    expect(yearsSince("2016-11-28", now)).toBe(10);
    expect(yearsSince("2016-11-29", now)).toBe(9);
    expect(yearsSince("2026-06-01", now)).toBe(0);
    for (const nothing of [null, "", "2030-01-01", "not a day"]) expect(yearsSince(nothing, now)).toBeNull();
  });
});

describe("pointing at a Google listing, a Facebook page or a company", () => {
  it("takes only the pick from the browser: the name and figures are read from the service", async () => {
    const { db, dan } = setup();
    const { calls, fetcher } = services();
    const row = await chooseLink(db, dan, "google", PLACE_ID, "tradesman", NOW, KEYS, fetcher);
    expect(row).toMatchObject({ kind: "google", external_id: PLACE_ID, name: "Hartley Plumbing", rating: 4.8, review_count: 127, source: "lookup", added_by: "tradesman", checked_at: null, fetched_at: NOW });
    expect(calls).toHaveLength(1);
    await chooseLink(db, dan, "company", "9876543", "tradesman", NOW, KEYS, fetcher);
    await chooseLink(db, dan, "facebook", "hartleyplumbing", "tradesman", NOW, KEYS, fetcher);
    expect(linksFor(db, dan.id).map((l) => [l.kind, l.name, l.rating, l.review_count, l.founded_on])).toEqual([
      ["google", "Hartley Plumbing", 4.8, 127, null],
      ["facebook", "Hartley Plumbing", 4.9, 61, null],
      ["company", "HARTLEY PLUMBING LTD", null, null, "2016-03-14"],
    ]);
    expect(listEvents(db)[0].summary).toBe("Hartley Plumbing added their Facebook page. Check it's really theirs under Tradesmen");
  });

  it("is refused for something the service doesn't have", async () => {
    const { db, dan } = setup();
    const { fetcher } = services();
    await expect(chooseLink(db, dan, "google", "ChIJsomebodyElse000", "tradesman", NOW, KEYS, fetcher)).rejects.toMatchObject({ status: 404 });
    await expect(chooseLink(db, dan, "company", "Hartley Plumbing", "tradesman", NOW, KEYS, fetcher)).rejects.toMatchObject({ status: 404 });
    expect(linksFor(db, dan.id)).toEqual([]);
  });

  it("with no service connected, keeps the link or number as typed, with no figures at all", async () => {
    const { db, dan } = setup();
    const { calls, fetcher } = services();
    const row = await chooseLink(db, dan, "facebook", "https://www.facebook.com/hartleyplumbing", "tradesman", NOW, {}, fetcher);
    expect(row).toMatchObject({ external_id: "hartleyplumbing", url: "https://www.facebook.com/hartleyplumbing", rating: null, review_count: null, source: "typed", checked_at: null, fetched_at: null });
    await expect(chooseLink(db, dan, "google", "javascript:alert(1)", "tradesman", NOW, {}, fetcher)).rejects.toMatchObject({ status: 400 });
    await expect(chooseLink(db, dan, "company", "https://example.com/hartley", "tradesman", NOW, {}, fetcher)).rejects.toMatchObject({ status: 400 });
    expect(calls).toHaveLength(0);
  });

  it("with no service connected, a name on its own is kept for the admin to find, and shows a customer nothing until they have", async () => {
    const { db, dan } = setup();
    const { calls, fetcher } = services();
    const row = await chooseLink(db, dan, "company", "Hartley Plumbing Ltd", "tradesman", NOW, {}, fetcher);
    expect(row).toMatchObject({ external_id: "", name: "Hartley Plumbing Ltd", url: "", founded_on: null, source: "typed", added_by: "tradesman", checked_at: null });
    expect(linkDTO(row, NOW)).toMatchObject({ toFind: true, checked: false, years: null });
    expect(listEvents(db)[0].summary).toBe("Hartley Plumbing gave the name of their Companies House company. Find it for them under Tradesmen");
    await chooseLink(db, dan, "google", "Hartley Plumbing Manchester", "tradesman", NOW, {}, fetcher);
    expect(trustOf(db, getTradesman(db, dan.id)!, null, NOW)).toMatchObject({ google: null, companyYears: null });
    // Even ticked as theirs, a name with no figures has nothing in it to show.
    checkLink(db, dan.id, "google", true, NOW);
    expect(trustOf(db, getTradesman(db, dan.id)!, null, NOW).google).toBeNull();
    // Once the admin has found it and typed the figures in, they are the admin's word, and are shown.
    setFigures(db, dan.id, "company", { foundedOn: "2016-03-14" }, NOW);
    expect(trustOf(db, getTradesman(db, dan.id)!, null, NOW).companyYears).toBe(10);
    // Pasting the real link over the name is no longer something to find.
    const linked = await chooseLink(db, dan, "google", "https://maps.app.goo.gl/AbCdEf123", "admin", NOW, {}, fetcher);
    expect(linkDTO(linked, NOW)).toMatchObject({ toFind: false, checked: true });
    expect(calls).toHaveLength(0);
  });

  it("can be changed for another, or taken away", async () => {
    const { db, dan } = setup();
    const { fetcher } = services();
    await chooseLink(db, dan, "company", "09876543", "admin", NOW, KEYS, fetcher);
    await chooseLink(db, dan, "company", "SC123456", "tradesman", NOW + 1, {}, fetcher);
    expect(linksFor(db, dan.id)).toMatchObject([{ external_id: "SC123456", source: "typed", checked_at: null, founded_on: null }]);
    removeLink(db, dan.id, "company");
    expect(linksFor(db, dan.id)).toEqual([]);
  });
});

describe("what a customer is shown about whoever a price is from", () => {
  it("is nothing a tradesman added themselves until the admin has confirmed it is really theirs", async () => {
    const { db, link, dan, price } = setup();
    const { fetcher } = services();
    price(dan, 10000);
    await chooseLink(db, dan, "google", PLACE_ID, "tradesman", NOW, KEYS, fetcher);
    await chooseLink(db, dan, "company", "09876543", "tradesman", NOW, KEYS, fetcher);
    expect(shownTo(db, link)).toEqual([{ photoUrl: null, photoSoft: false, initial: "H", idVerified: false, bioVerified: false, insured: null, google: null, facebook: null, yell: null, companyYears: null, portfolio: [], sleak: null, reviewsUrl: expect.any(String) }]);

    checkLink(db, dan.id, "google", true, NOW);
    expect(shownTo(db, link)).toEqual([{ photoUrl: null, photoSoft: false, initial: "H", idVerified: false, bioVerified: false, insured: null, google: { rating: 4.8, reviews: 127 }, facebook: null, yell: null, companyYears: null, portfolio: [], sleak: null, reviewsUrl: expect.any(String) }]);
    checkLink(db, dan.id, "company", true, NOW);
    expect(shownTo(db, link)[0].companyYears).toBe(10);
    // And it can be taken back.
    checkLink(db, dan.id, "google", false, NOW);
    expect(shownTo(db, link)[0].google).toBeNull();
    expect(refusal(() => checkLink(db, dan.id, "facebook", true, NOW)).status).toBe(404);
  });

  it("is taken as checked when the admin is the one who added it", async () => {
    const { db, link, dan, price } = setup();
    price(dan, 10000);
    await chooseLink(db, dan, "google", PLACE_ID, "admin", NOW, KEYS, services().fetcher);
    expect(shownTo(db, link)[0].google).toEqual({ rating: 4.8, reviews: 127 });
  });

  it("lets two prices be told apart by who is behind them, without saying who that is", async () => {
    const { db, link, dan, chris, price } = setup();
    const { fetcher } = services();
    const a = price(dan, 12000, NOW);
    const b = price(chris, 9000, NOW + 1);
    await chooseLink(db, dan, "google", PLACE_ID, "admin", NOW, KEYS, fetcher);
    await chooseLink(db, dan, "facebook", "hartleyplumbing", "admin", NOW, KEYS, fetcher);
    await chooseLink(db, dan, "company", "09876543", "admin", NOW, KEYS, fetcher);
    setIdVerified(db, dan, true, "admin", NOW);
    setPhoto(db, dan.id, "2026/11/abc.face.jpg", "admin", NOW);

    const feed = customerFeed(db, link, NOW);
    expect(feed.jobs[0].options.map((o) => [o.number, o.pricePence, o.trust])).toEqual([
      // The photo's address asks for the blurred copy, and of the name there is one letter.
      [1, 16800, { photoUrl: `/api/c/${link.token}/prices/${a.id}/photo?v=${NOW}&soft=1`, photoSoft: true, initial: "H", idVerified: true, bioVerified: false, insured: null, google: { rating: 4.8, reviews: 127 }, facebook: { rating: 4.9, reviews: 61 }, yell: null, companyYears: 10, portfolio: [], sleak: null, reviewsUrl: expect.any(String) }],
      [2, 12600, { photoUrl: null, photoSoft: false, initial: "D", idVerified: false, bioVerified: false, insured: null, google: null, facebook: null, yell: null, companyYears: null, portfolio: [], sleak: null, reviewsUrl: expect.any(String) }],
    ]);
    // Everything that would say who it is stays behind: the names, the links, the ids, the file.
    const text = JSON.stringify(feed);
    for (const hidden of ["Hartley", "HARTLEY", "Dan", "Dobson", PLACE_ID, "09876543", "hartleyplumbing", "maps.google", "facebook.com", "company-information", "abc.face", dan.id, chris.id, "12 Mill Yard", b.tradesman_id]) {
      expect(text, hidden).not.toContain(hidden);
    }
  });

  it("carries on to the tradesman they are matched with, now by name", async () => {
    const { db, link, job, dan, price } = setup();
    const q = price(dan, 10000);
    await chooseLink(db, dan, "google", PLACE_ID, "admin", NOW, KEYS, services().fetcher);
    setIdVerified(db, dan, true, "admin", NOW);
    awardQuote(db, job.id, q.id, NOW, { by: "customer", sawPence: 14000 });
    expect(customerFeed(db, link, NOW).jobs[0]).toMatchObject({ awardedTo: "Hartley Plumbing", awardedTrust: { idVerified: true, insured: null, google: { rating: 4.8, reviews: 127 } } });
  });

  it("is a blurred photo and the first letter of the name while they choose, and the clear photo and the name once they have accepted", () => {
    const { db, link, job, dan, price } = setup();
    const q = price(dan, 10000);
    setPhoto(db, dan.id, "2026/11/dan.face.jpg", "admin", NOW);
    const choosing = customerFeed(db, link, NOW).jobs[0];
    expect(choosing.options[0].trust).toMatchObject({ photoUrl: `/api/c/${link.token}/prices/${q.id}/photo?v=${NOW}&soft=1`, photoSoft: true, initial: "H" });
    expect(choosing).toMatchObject({ awardedTo: null, awardedTrust: null });
    // One letter is all there is of the name: not the rest of it, and not his own.
    const text = JSON.stringify(choosing);
    for (const hidden of ["Hartley", "artley", "Plumbing", "Dan", "dan.face"]) expect(text, hidden).not.toContain(hidden);
    expect(photoForPrice(db, job.id, q.id)).toEqual({ key: "2026/11/dan.face.jpg", soft: true });

    awardQuote(db, job.id, q.id, NOW, { by: "customer", sawPence: 14000 });
    const theirs = customerFeed(db, link, NOW).jobs[0];
    expect(theirs).toMatchObject({ awardedTo: "Hartley Plumbing", awardedTrust: { photoUrl: `/api/c/${link.token}/prices/${q.id}/photo?v=${NOW}`, photoSoft: false } });
    expect(photoForPrice(db, job.id, q.id)).toEqual({ key: "2026/11/dan.face.jpg", soft: false });
  });

  it("takes the one letter from the business, or from the person when there is no business, and never more than one", () => {
    expect(initialOf("Hartley Plumbing")).toBe("H");
    expect(initialOf("dobson fencing")).toBe("D");
    // A name that opens with a bracket, a quotation mark or a space is known by the letter after it.
    expect(initialOf("  (A1) Roofing")).toBe("A");
    expect(initialOf("'Best' Builders")).toBe("B");
    expect(initialOf("24/7 Drains")).toBe("2");
    expect(initialOf("élan Décor")).toBe("É");
    for (const nothing of ["", "   ", "!!!", "🔧"]) expect(initialOf(nothing), nothing).toBe("");
    for (const name of ["Hartley Plumbing", "ß", "ǆ", "İstanbul Tiling"]) expect([...initialOf(name)].length, name).toBeLessThanOrEqual(1);

    const db = makeDb();
    const sole = addTradesman(db, "Tom Whitaker", "").row;
    expect(trustOf(db, sole, null, NOW).initial).toBe("T");
    expect(trustOf(db, addTradesman(db, "Chris Dobson", "Dobson Fencing").row, null, NOW).initial).toBe("D");
  });

  it("leaves out a company that has been struck off, however old it is", async () => {
    const { db, link, dan, price } = setup();
    price(dan, 10000);
    await chooseLink(db, dan, "company", "09876543", "admin", NOW, KEYS, services({ status: "dissolved", founded: "1998-01-01" }).fetcher);
    expect(shownTo(db, link)[0].companyYears).toBeNull();
    expect(profileView(db, fresh(db, dan), "admin", NOW, KEYS).links[0]).toMatchObject({ status: "dissolved", years: 28 });
  });

  it("never reaches another tradesman: their own map says nothing of anybody's profile", async () => {
    const { db, dan, chris, price } = setup();
    price(dan, 10000);
    price(chris, 9000, NOW + 1);
    await chooseLink(db, dan, "google", PLACE_ID, "admin", NOW, KEYS, services().fetcher);
    setIdVerified(db, dan, true, "admin", NOW);
    const text = JSON.stringify(tradeFeed(db, chris, NOW));
    for (const hidden of ["Hartley", PLACE_ID, "idVerified", "trust", "reviewCount", "photo"]) expect(text, hidden).not.toContain(hidden);
    // The only reviews in it are of the customer, never of another tradesman.
    expect(text.replace(/"reviewsUrl":"[^"]*customer-reviews"/g, "")).not.toContain("reviews");
  });
});

describe("figures typed in by hand", () => {
  it("are the admin's to type, for a link nothing can look up, and typing them vouches for it", async () => {
    const { db, link, dan, price } = setup();
    price(dan, 10000);
    await chooseLink(db, dan, "facebook", "https://www.facebook.com/hartleyplumbing", "tradesman", NOW, {}, services().fetcher);
    expect(shownTo(db, link)[0].facebook).toBeNull();
    setFigures(db, dan.id, "facebook", { rating: 4.86, reviewCount: 61 }, NOW);
    expect(linksFor(db, dan.id)[0]).toMatchObject({ rating: 4.9, review_count: 61, source: "typed", checked_at: NOW });
    expect(shownTo(db, link)[0].facebook).toEqual({ rating: 4.9, reviews: 61 });
    // A company's date, the same way.
    await chooseLink(db, dan, "company", "9876543", "tradesman", NOW, {}, services().fetcher);
    setFigures(db, dan.id, "company", { foundedOn: "2019-06-01" }, NOW);
    expect(shownTo(db, link)[0].companyYears).toBe(7);
  });

  it("have to make sense", async () => {
    const { db, dan } = setup();
    await chooseLink(db, dan, "google", "https://g.page/r/abcDEF", "tradesman", NOW, {}, services().fetcher);
    for (const bad of [{ rating: 5.1 }, { rating: -1 }, { reviewCount: -3 }, { reviewCount: 2.5 }, { reviewCount: 2_000_000 }, { foundedOn: "2099-01-01" }, { foundedOn: "last year" }]) {
      expect(refusal(() => setFigures(db, dan.id, "google", bad, NOW)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(refusal(() => setFigures(db, dan.id, "company", { foundedOn: "2019-06-01" }, NOW)).status).toBe(404);
    expect(linksFor(db, dan.id)[0]).toMatchObject({ rating: null, review_count: null, checked_at: null });
  });
});

describe("figures a tradesman types in", () => {
  const row = (db: Db, t: TradesmanRow, kind: string) => linksFor(db, t.id).find((l) => l.kind === kind)!;

  it("wait for the admin, and so does every change to them", async () => {
    const { db, link, dan, price } = setup();
    price(dan, 10000);
    await chooseLink(db, dan, "yell", "https://www.yell.com/biz/hartley-plumbing-manchester-123/", "tradesman", NOW, {});
    expect(row(db, dan, "yell")).toMatchObject({ url: "https://www.yell.com/biz/hartley-plumbing-manchester-123/", rating: null });
    proposeFigures(db, dan, "yell", { rating: 4.7, reviewCount: 12 }, row(db, dan, "yell").updated_at, NOW);
    expect(shownTo(db, link)[0].yell).toBeNull();
    const old = row(db, dan, "yell").updated_at;
    decideProof(db, dan, "yell", "yes", old, NOW);
    expect(shownTo(db, link)[0].yell).toEqual({ rating: 4.7, reviews: 12 });

    // Saved again unchanged, it stays approved. Changed, it goes, and a yes to the old figures can't land on the new.
    proposeFigures(db, dan, "yell", { rating: 4.7, reviewCount: 12 }, old, NOW);
    expect(shownTo(db, link)[0].yell).not.toBeNull();
    proposeFigures(db, dan, "yell", { rating: 5, reviewCount: 900 }, old, NOW);
    expect(shownTo(db, link)[0].yell).toBeNull();
    expect(refusal(() => decideProof(db, dan, "yell", "yes", old, NOW)).code).toBe("changed");
    expect(listEvents(db)[0].summary).toContain("changed their Yell figures");

    // A no is cleared by putting them right.
    decideProof(db, dan, "yell", "no", row(db, dan, "yell").updated_at, NOW);
    proposeFigures(db, dan, "yell", { rating: 4.7, reviewCount: null }, row(db, dan, "yell").updated_at, NOW);
    expect(checksFor(db, dan).find((c) => c.what === "yell")).toMatchObject({ state: "waiting", reason: "" });
  });

  it("are never Google's, a company's, or over ones a service gave", async () => {
    const { db, dan } = setup();
    await chooseLink(db, dan, "google", PLACE_ID, "tradesman", NOW, KEYS, services().fetcher);
    await chooseLink(db, dan, "facebook", "hartleyplumbing", "tradesman", NOW, KEYS, services().fetcher);
    for (const kind of ["google", "facebook", "company"] as const) expect(refusal(() => proposeFigures(db, dan, kind, { rating: 5, reviewCount: 999 }, NOW, NOW)).status).toBe(400);
    expect(row(db, dan, "google")).toMatchObject({ rating: 4.8, source: "lookup" });
  });

  it("need a link first, something in them, and the version that was on screen", async () => {
    const { db, dan } = setup();
    expect(refusal(() => proposeFigures(db, dan, "yell", { rating: 5, reviewCount: 1 }, 0, NOW)).status).toBe(404);
    await chooseLink(db, dan, "yell", "Hartley Plumbing", "tradesman", NOW, {});
    expect(refusal(() => proposeFigures(db, dan, "yell", { rating: null, reviewCount: null }, NOW, NOW)).status).toBe(400);
    expect(refusal(() => setFigures(db, dan.id, "yell", { rating: 5 }, NOW, NOW - 1)).code).toBe("changed");
    expect(refusal(() => setFigures(db, dan.id, "yell", { rating: null, reviewCount: null }, NOW)).status).toBe(400);
    // Only a listing's own address is a link. Anything else that looks like an address is turned away.
    for (const bad of ["https://www.yell.com.evil.example/biz/x-123/", "https://www.yelp.com/biz/hartley"]) expect((await chooseLink(db, dan, "yell", bad, "tradesman", NOW, {}).catch((e: AppError) => e)) as AppError).toMatchObject({ status: 400 });
  });
});

describe("the ID tick", () => {
  it("is the admin's to give and to take away, and both are written down", () => {
    const { db, link, dan, price } = setup();
    price(dan, 10000);
    expect(shownTo(db, link)[0].idVerified).toBe(false);
    setIdVerified(db, dan, true, "admin", NOW);
    expect(fresh(db, dan)).toMatchObject({ id_verified_at: NOW, id_verified_by: "admin" });
    expect(shownTo(db, link)[0].idVerified).toBe(true);
    expect(listTradesmen(db, SECRET).find((t) => t.id === dan.id)).toMatchObject({ idVerified: true, idVerifiedBy: "admin" });
    expect(listEvents(db)[0].summary).toBe("Hartley Plumbing is marked as ID verified");
    setIdVerified(db, fresh(db, dan), false, "admin", NOW + 1);
    expect(fresh(db, dan)).toMatchObject({ id_verified_at: null, id_verified_by: null });
    expect(listEvents(db)[0].summary).toBe("Hartley Plumbing is no longer marked as ID verified");
    // Saying the same thing twice isn't news.
    setIdVerified(db, fresh(db, dan), false, "admin", NOW + 2);
    expect(listEvents(db).filter((e) => e.type.startsWith("tradesman.id_"))).toHaveLength(2);
  });
});

describe("the admin's yes or no", () => {
  const check = (db: Db, t: TradesmanRow, what: string) => checksFor(db, fresh(db, t)).find((c) => c.what === what)!;
  const redo = (db: Db, t: TradesmanRow) => tradeFeed(db, fresh(db, t), NOW).me.redo;

  it("shows a link on yes, hides it and says why on no, and can be undone", async () => {
    const { db, link, dan, price } = setup();
    price(dan, 10000);
    await chooseLink(db, dan, "google", PLACE_ID, "tradesman", NOW, KEYS, services().fetcher);
    const decide = (decision: "yes" | "no" | "clear") => decideProof(db, fresh(db, dan), "google", decision, check(db, dan, "google").seen, NOW + 1);
    expect(check(db, dan, "google").state).toBe("waiting");
    decide("yes");
    expect(check(db, dan, "google").state).toBe("yes");
    expect(shownTo(db, link)[0].google).not.toBeNull();
    decide("no");
    expect(check(db, dan, "google")).toMatchObject({ state: "no", reason: DO_AGAIN.google });
    expect(shownTo(db, link)[0].google).toBeNull();
    expect(redo(db, dan)).toBe(1);
    expect(profileView(db, fresh(db, dan), "tradesman", NOW, {}).checks.find((c) => c.what === "google")?.reason).toBe(DO_AGAIN.google);
    decide("clear");
    expect(check(db, dan, "google")).toMatchObject({ state: "waiting", reason: "" });
    expect(redo(db, dan)).toBe(0);
  });

  it("doesn't land on something changed since, and doing it again goes back to waiting", async () => {
    const { db, dan } = setup();
    await chooseLink(db, dan, "google", PLACE_ID, "tradesman", NOW, KEYS, services().fetcher);
    const old = check(db, dan, "google").seen;
    decideProof(db, fresh(db, dan), "google", "no", old, NOW + 1);
    await chooseLink(db, dan, "google", PLACE_ID, "tradesman", NOW + 2, KEYS, services().fetcher);
    expect(check(db, dan, "google")).toMatchObject({ state: "waiting", reason: "" });
    expect(refusal(() => decideProof(db, fresh(db, dan), "google", "yes", old, NOW + 3)).code).toBe("changed");

    setPhoto(db, dan.id, "a.jpg", "tradesman", NOW);
    decideProof(db, fresh(db, dan), "photo", "no", NOW, NOW + 1);
    expect(check(db, dan, "photo").state).toBe("no");
    setPhoto(db, dan.id, "b.jpg", "tradesman", NOW + 2);
    expect(check(db, dan, "photo").state).toBe("waiting");
    expect(refusal(() => decideProof(db, fresh(db, dan), "photo", "yes", NOW, NOW + 3)).code).toBe("changed");
  });

  it("can't be yes when there would be nothing to show", async () => {
    const { db, dan } = setup();
    await chooseLink(db, dan, "facebook", "https://facebook.com/hartleyplumbing", "admin", NOW, {});
    expect(check(db, dan, "facebook").state).toBe("waiting");
    expect(refusal(() => decideProof(db, fresh(db, dan), "facebook", "yes", NOW, NOW)).code).toBe("nothing_to_show");
    await chooseLink(db, dan, "company", "09876543", "tradesman", NOW, KEYS, services({ status: "dissolved" }).fetcher);
    expect(refusal(() => decideProof(db, fresh(db, dan), "company", "yes", NOW, NOW)).code).toBe("nothing_to_show");
    expect(refusal(() => decideProof(db, fresh(db, dan), "google", "yes", 0, NOW)).status).toBe(404);
  });

  it("on an ID is having seen it, or asking for it, and never decides on pictures that are waiting", () => {
    const { db, dan } = setup();
    const decide = (decision: "yes" | "no" | "clear") => decideProof(db, fresh(db, dan), "id", decision, 0, NOW);
    decide("yes");
    expect(check(db, dan, "id").state).toBe("yes");
    decide("no");
    expect(fresh(db, dan).id_verified_at).toBeNull();
    expect(check(db, dan, "id").state).toBe("no");
    expect(redo(db, dan)).toBe(1);
    decide("clear");
    expect(check(db, dan, "id").state).toBe("none");
    saveIdPart(db, fresh(db, dan), "document", { key: "x", mime: "image/jpeg" }, NOW);
    for (const decision of ["yes", "no", "clear"] as const) expect(refusal(() => decide(decision)).code).toBe("pictures_waiting");
    expect(check(db, dan, "id").state).toBe("waiting");
  });
});

describe("a tradesman's photo", () => {
  it("is one file at a time: a new one hands back the old one to be deleted", () => {
    const { db, dan } = setup();
    expect(setPhoto(db, dan.id, "2026/11/first.face.jpg", "tradesman", NOW)).toBeNull();
    expect(setPhoto(db, dan.id, "2026/11/second.face.jpg", "tradesman", NOW + 5)).toBe("2026/11/first.face.jpg");
    expect(fresh(db, dan)).toMatchObject({ photo_key: "2026/11/second.face.jpg", photo_updated_at: NOW + 5 });
    expect(profileView(db, fresh(db, dan), "tradesman", NOW, {}).photoUrl).toBe(`/api/t/${dan.url_key}/profile/photo?v=${NOW + 5}`);
    expect(listTradesmen(db, SECRET).find((t) => t.id === dan.id)?.photoUrl).toBe(`/api/admin/tradesmen/${dan.id}/photo?v=${NOW + 5}`);
    expect(setPhoto(db, dan.id, null, "tradesman", NOW + 9)).toBe("2026/11/second.face.jpg");
    expect(fresh(db, dan)).toMatchObject({ photo_key: null, photo_updated_at: null, photo_checked_at: null });
  });

  it("waits for the admin to look at it before any customer is shown it, and waits again when it is changed", () => {
    const { db, link, job, dan, price } = setup();
    const a = price(dan, 10000);
    const shown = () => customerFeed(db, link, NOW).jobs[0].options[0].trust.photoUrl;

    // A picture can say who somebody is as easily as words can, so one a tradesman adds is not passed straight on.
    setPhoto(db, dan.id, "2026/11/first.face.jpg", "tradesman", NOW);
    expect(profileView(db, fresh(db, dan), "tradesman", NOW, {})).toMatchObject({ photoChecked: false, shown: { photoUrl: null, photoSoft: false, initial: "H" } });
    expect(listTradesmen(db, SECRET).find((t) => t.id === dan.id)).toMatchObject({ photoChecked: false });
    expect(shown()).toBeNull();
    expect(photoForPrice(db, job.id, a.id)).toBeNull();
    expect(listEvents(db)[0].summary).toBe("Hartley Plumbing added a photo. Have a look at it under Tradesmen before customers see it");

    checkPhoto(db, dan.id, true, NOW + 1);
    expect(profileView(db, fresh(db, dan), "admin", NOW, {}).photoChecked).toBe(true);
    // The tradesman's own preview is the same blurred copy a customer would get.
    expect(profileView(db, fresh(db, dan), "tradesman", NOW, {}).shown).toMatchObject({ photoUrl: `/api/t/${dan.url_key}/profile/photo?v=${NOW}&soft=1`, photoSoft: true });
    expect(shown()).toBe(`/api/c/${link.token}/prices/${a.id}/photo?v=${NOW}&soft=1`);
    expect(photoForPrice(db, job.id, a.id)).toEqual({ key: "2026/11/first.face.jpg", soft: true });

    // A different photo is a different picture: it waits again.
    setPhoto(db, dan.id, "2026/11/second.face.jpg", "tradesman", NOW + 2);
    expect(shown()).toBeNull();
    expect(photoForPrice(db, job.id, a.id)).toBeNull();
    // One the admin puts there has been looked at already, and the admin can take a pass back.
    setPhoto(db, dan.id, "2026/11/third.face.jpg", "admin", NOW + 3);
    expect(photoForPrice(db, job.id, a.id)).toEqual({ key: "2026/11/third.face.jpg", soft: true });
    checkPhoto(db, dan.id, false, NOW + 4);
    expect(shown()).toBeNull();
    // There has to be a photo to pass.
    setPhoto(db, dan.id, null, "admin", NOW + 5);
    expect(refusal(() => checkPhoto(db, dan.id, true, NOW + 6)).status).toBe(404);
  });

  it("can only be loaded by a customer for a price they are being shown, or the one they accepted", () => {
    const { db, job, dan, chris, price } = setup();
    const a = price(dan, 10000);
    const b = price(chris, 9000, NOW + 1);
    setPhoto(db, dan.id, "2026/11/dan.face.jpg", "admin", NOW);
    setPhoto(db, chris.id, "2026/11/chris.face.jpg", "admin", NOW);
    const other = usedLink(db, "Somebody Else").job;

    // While they are choosing it is the blurred copy, and only that.
    expect(photoForPrice(db, job.id, a.id)).toEqual({ key: "2026/11/dan.face.jpg", soft: true });
    // Not through somebody else's job, and not for a price that doesn't exist.
    expect(photoForPrice(db, other.id, a.id)).toBeNull();
    expect(photoForPrice(db, job.id, "nothing")).toBeNull();
    // Not while the admin is keeping this job's prices to themselves.
    db.prepare("UPDATE jobs SET show_prices = 0 WHERE id = ?").run(job.id);
    expect(photoForPrice(db, job.id, a.id)).toBeNull();
    db.prepare("UPDATE jobs SET show_prices = 1 WHERE id = ?").run(job.id);

    awardQuote(db, job.id, a.id, NOW);
    // Once one is accepted: the tradesman they are matched with, clearly now, and nobody they turned down.
    expect(photoForPrice(db, job.id, a.id)).toEqual({ key: "2026/11/dan.face.jpg", soft: false });
    expect(photoForPrice(db, job.id, b.id)).toBeNull();
  });
});

describe("figures read from a service", () => {
  it("are read again after a week, a few at a time, and a typed link is never touched", async () => {
    const { db, dan, chris } = setup();
    await chooseLink(db, dan, "google", PLACE_ID, "admin", NOW, KEYS, services().fetcher);
    await chooseLink(db, chris, "facebook", "https://www.facebook.com/dobsonfencing", "tradesman", NOW, {}, services().fetcher);
    const later = services({ rating: 4.6, reviews: 140 });
    expect(await refreshLinks(db, NOW + DAY, KEYS, later.fetcher)).toBe(0);
    expect(later.calls).toHaveLength(0);
    expect(await refreshLinks(db, NOW + FIGURES_FRESH_MS + 1, KEYS, later.fetcher)).toBe(1);
    expect(linksFor(db, dan.id)[0]).toMatchObject({ rating: 4.6, review_count: 140, fetched_at: NOW + FIGURES_FRESH_MS + 1, checked_at: NOW });
    expect(linksFor(db, chris.id)[0]).toMatchObject({ source: "typed", fetched_at: null });
    // Just done: nothing to read again.
    expect(await refreshLinks(db, NOW + FIGURES_FRESH_MS + 2, KEYS, later.fetcher)).toBe(0);
  });

  it("keep what they had when the service is down", async () => {
    const { db, dan } = setup();
    await chooseLink(db, dan, "google", PLACE_ID, "admin", NOW, KEYS, services().fetcher);
    const dead: Fetcher = async () => {
      throw new Error("down");
    };
    expect(await refreshLinks(db, NOW + FIGURES_FRESH_MS + 1, KEYS, dead)).toBe(0);
    expect(linksFor(db, dan.id)[0]).toMatchObject({ rating: 4.8, review_count: 127, fetched_at: NOW });
  });
});

describe("what the admin sees of a profile", () => {
  it("is everything: every link, checked or not, and exactly what a customer is being shown", async () => {
    const { db, dan } = setup();
    await chooseLink(db, dan, "google", PLACE_ID, "tradesman", NOW, KEYS, services().fetcher);
    const view = profileView(db, fresh(db, dan), "admin", NOW, { GOOGLE_PLACES_API_KEY: "g" });
    expect(view).toMatchObject({ viewer: "admin", idVerified: false, canSearch: { google: true, facebook: false, company: false }, shown: { google: null } });
    expect(view.links).toMatchObject([{ kind: "google", name: "Hartley Plumbing", url: "https://maps.google.com/?cid=123", rating: 4.8, reviewCount: 127, checked: false, addedBy: "tradesman", source: "lookup" }]);
    expect(listTradesmen(db, SECRET).find((t) => t.id === dan.id)?.links).toMatchObject([{ kind: "google", checked: false }]);
    // The admin's map of jobs doesn't need any of it.
    expect(JSON.stringify(adminFeed(db, NOW))).not.toContain(PLACE_ID);
  });
});

describe("a link's address", () => {
  it("is only kept when it is a plain https one, whatever a service sends back", async () => {
    expect(safeUrl("https://maps.google.com/?cid=123")).toBe("https://maps.google.com/?cid=123");
    for (const bad of ["javascript:alert(1)", "http://maps.google.com/?cid=1", "data:text/html,<script>alert(1)</script>", "https://maps.google.com/\"onmouseover=\"alert(1)", "https://a.example/ b", "//evil.example", "", `https://a.example/${"x".repeat(600)}`]) {
      expect(safeUrl(bad), bad).toBe("");
    }
    // A listing whose address comes back as something a browser would run is saved without one.
    const { db, dan } = setup();
    const poisoned: Fetcher = async () => Response.json({ id: PLACE_ID, displayName: { text: "Hartley Plumbing" }, formattedAddress: "12 Mill Yard", rating: 4.8, userRatingCount: 127, googleMapsUri: "javascript:alert(document.cookie)" });
    await chooseLink(db, dan, "google", PLACE_ID, "tradesman", NOW, KEYS, poisoned);
    expect(linksFor(db, dan.id)[0]).toMatchObject({ name: "Hartley Plumbing", url: "", rating: 4.8 });
  });
});

describe("keeping figures fresh without a timer", () => {
  it("looks for stale ones at most once an hour, however often it is asked", async () => {
    const { db, dan } = setup();
    const first = services();
    await chooseLink(db, dan, "google", PLACE_ID, "admin", NOW, KEYS, first.fetcher);
    const later = NOW + FIGURES_FRESH_MS + DAY;
    const now = services({ rating: 4.2, reviews: 150 });
    expect(refreshLinksNowAndThen(db, later, KEYS, now.fetcher)).toBe(true);
    // Asked again a second later, and again most of an hour later: nothing is started.
    expect(refreshLinksNowAndThen(db, later + 1000, KEYS, now.fetcher)).toBe(false);
    expect(refreshLinksNowAndThen(db, later + 59 * 60_000, KEYS, now.fetcher)).toBe(false);
    // It runs in the background: give it a moment, and the newer figures are there.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(now.calls).toHaveLength(1);
    expect(linksFor(db, dan.id)[0]).toMatchObject({ rating: 4.2, review_count: 150 });
    expect(refreshLinksNowAndThen(db, later + 61 * 60_000, KEYS, now.fetcher)).toBe(true);
  });
});
