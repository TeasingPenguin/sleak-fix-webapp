import { describe, expect, it } from "vitest";
import type { TradesmanRow } from "@/server/db";
import { getJob } from "@/server/jobs";
import { addPortfolioPhoto, assertCanAdd, decidePortfolioPhoto, PORTFOLIO_MAX, portfolioForPrice, removePortfolioPhoto } from "@/server/portfolio";
import { profileView } from "@/server/proofs";
import { submitQuote } from "@/server/quotes";
import { deleteTradesman, getTradesman } from "@/server/tradesmen";
import { customerFeed, tradeFeed } from "@/server/views";
import { PORTFOLIO_BOX } from "@/lib/terms";
import { addTradesman, makeDb, NOW, QUOTE, usedLink } from "./helpers";

function setup() {
  const db = makeDb();
  const { link, job } = usedLink(db);
  const dan = addTradesman(db, "Dan Hartley", "Hartley Plumbing").row;
  const chris = addTradesman(db, "Chris Dobson", "Dobson Fencing").row;
  const price = (who: TradesmanRow, amountPence: number) => submitQuote(db, { job: getJob(db, job.id)!, tradesman: who, input: { ...QUOTE, amountPence }, by: "tradesman" }, NOW);
  return { db, link, job, dan, chris, price };
}

describe("a tradesman's portfolio", () => {
  it("can't be added to without the box ticked, nor past the most it holds", () => {
    const { db, dan } = setup();
    expect(() => assertCanAdd(db, dan.id, null)).toThrow(/Tick the box/);
    expect(() => assertCanAdd(db, dan.id, "yes")).toThrow(/Tick the box/);
    assertCanAdd(db, dan.id, PORTFOLIO_BOX.id);
    for (let i = 0; i < PORTFOLIO_MAX; i++) addPortfolioPhoto(db, dan.id, `2026/12/p${i}.folio.jpg`, "tradesman", NOW);
    expect(() => assertCanAdd(db, dan.id, PORTFOLIO_BOX.id)).toThrow(/most a portfolio holds/);
    expect(() => addPortfolioPhoto(db, dan.id, "2026/12/extra.folio.jpg", "tradesman", NOW)).toThrow(/most a portfolio holds/);
  });

  it("keeps the words they ticked, and waits for the admin unless the admin added it", () => {
    const { db, dan } = setup();
    const theirs = addPortfolioPhoto(db, dan.id, "2026/12/a.folio.jpg", "tradesman", NOW);
    expect(theirs).toMatchObject({ agreed_text: PORTFOLIO_BOX.text, checked_at: null });
    // A moment later, so the two come back in the order they were added and not by their (random) ids.
    expect(addPortfolioPhoto(db, dan.id, "2026/12/b.folio.jpg", "admin", NOW + 1).checked_at).toBe(NOW + 1);
    expect(() => decidePortfolioPhoto(db, dan.id, theirs.id, false, "", NOW)).toThrow(/Say why/);
    decidePortfolioPhoto(db, dan.id, theirs.id, false, "There's a phone number on the van", NOW);
    expect(profileView(db, getTradesman(db, dan.id)!, "tradesman", NOW).portfolio.map((p) => [p.state, p.reason])).toEqual([
      ["no", "There's a phone number on the van"],
      ["yes", ""],
    ]);
  });

  it("is shown to a customer only once passed, under the price's address, with nothing that says whose it is", () => {
    const { db, link, job, dan, chris, price } = setup();
    const a = price(dan, 12000);
    price(chris, 9000);
    const waiting = addPortfolioPhoto(db, dan.id, "2026/12/a.folio.jpg", "tradesman", NOW);
    const shown = () => customerFeed(db, link, NOW).jobs[0].options.map((o) => o.trust.portfolio);
    expect(shown()).toEqual([[], []]);
    expect(portfolioForPrice(db, job.id, a.id, waiting.id)).toBeNull();

    decidePortfolioPhoto(db, dan.id, waiting.id, true, "", NOW);
    const feed = customerFeed(db, link, NOW);
    const dans = feed.jobs[0].options.find((o) => o.trust.initial === "H")!;
    expect(dans.trust.portfolio).toEqual([`/api/c/${link.token}/prices/${a.id}/portfolio/${waiting.id}`]);
    expect(feed.jobs[0].options.find((o) => o.trust.initial === "D")!.trust.portfolio).toEqual([]);
    const text = JSON.stringify(feed);
    for (const secret of ["Hartley", dan.id, dan.url_key, "a.folio.jpg"]) expect(text).not.toContain(secret);
    expect(portfolioForPrice(db, job.id, a.id, waiting.id)).toBe("2026/12/a.folio.jpg");

    // Not through somebody else's price, and not once it's no longer on offer.
    const chrisQuote = db.prepare("SELECT id FROM quotes WHERE tradesman_id = ?").get(chris.id) as { id: string };
    expect(portfolioForPrice(db, job.id, chrisQuote.id, waiting.id)).toBeNull();
    db.prepare("UPDATE jobs SET show_prices = 0 WHERE id = ?").run(job.id);
    expect(portfolioForPrice(db, job.id, a.id, waiting.id)).toBeNull();
  });

  it("isn't sent to other tradesmen, and goes with its tradesman", () => {
    const { db, dan, chris, price } = setup();
    price(dan, 12000);
    const photo = addPortfolioPhoto(db, dan.id, "2026/12/a.folio.jpg", "admin", NOW);
    expect(JSON.stringify(tradeFeed(db, getTradesman(db, chris.id)!, NOW))).not.toContain(photo.id);
    expect(removePortfolioPhoto(db, dan.id, photo.id)).toBe("2026/12/a.folio.jpg");
    addPortfolioPhoto(db, dan.id, "2026/12/b.folio.jpg", "admin", NOW);
    expect(deleteTradesman(db, dan.id).files).toContain("2026/12/b.folio.jpg");
  });
});
