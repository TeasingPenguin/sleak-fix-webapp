import { describe, expect, it } from "vitest";
import { cleanMarginPercent, DEFAULT_MARGIN_PERCENT, formatPercent, marginPercentOf, shownMarginPercent, withMargin } from "@/lib/money";
import { acceptPriceSchema, customerPriceSchema, type QuoteInput } from "@/lib/schemas";
import type { Db, JobRow, TradesmanRow } from "@/server/db";
import { AppError } from "@/server/errors";
import { listEvents } from "@/server/events";
import { getJob, requireJob, setJobStatus, updateJob } from "@/server/jobs";
import { updateTradesman } from "@/server/tradesmen";
import { confirmJob, handBackJob, moveJob } from "@/server/pipeline";
import { awardQuote, costOf, customerPriceOf, deleteQuote, getQuote, setCustomerPrice, submitQuote, withdrawQuote } from "@/server/quotes";
import { marginPercent, setMarginPercent } from "@/server/settings";
import { adminFeed, customerFeed, tradeFeed, withoutContactDetails } from "@/server/views";
import { addJob, addTradesman, BOOKED, HOUR, makeDb, NOW, QUOTE, SECRET, usedLink } from "./helpers";

/** A job a customer posted through their link, and two tradesmen who can price it. */
function setup() {
  const db = makeDb();
  const { link, job } = usedLink(db);
  const dan = addTradesman(db, "Dan Hartley", "Hartley Plumbing").row;
  const chris = addTradesman(db, "Chris Dobson", "Dobson Fencing").row;
  return { db, link, job, dan, chris };
}

const price = (db: Db, job: JobRow, who: TradesmanRow, amountPence: number, at = NOW, extra: Partial<QuoteInput> = {}) =>
  submitQuote(db, { job: getJob(db, job.id)!, tradesman: who, input: { ...QUOTE, ...extra, amountPence }, by: "tradesman" }, at);

const customerJob = (db: Db, link: Parameters<typeof customerFeed>[1]) => customerFeed(db, link, NOW).jobs[0];

/** Runs something that should be refused and hands back the refusal. */
function refusal(run: () => unknown): AppError {
  try {
    run();
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("Expected that to be refused, and it wasn't.");
}

describe("putting the margin on a price", () => {
  it("adds the percentage to what the tradesman is paid, to the nearest pound", () => {
    expect(withMargin(9500, 40)).toBe(13300);
    expect(withMargin(12345, 40)).toBe(17300); // £172.83
    expect(withMargin(12320, 40)).toBe(17200); // £172.48
    expect(withMargin(20000, 0)).toBe(20000);
    expect(withMargin(20000, 37.5)).toBe(27500);
  });

  it("never comes out at less than a pound", () => {
    expect(withMargin(10, 40)).toBe(100);
  });

  it("goes on top of the VAT a tradesman adds, because that is what they are paid", () => {
    // £170 plus VAT is £204 to pay; 40% on that is £285.60.
    expect(costOf({ amount_pence: 17000, vat_mode: "plus" })).toBe(20400);
    expect(customerPriceOf({ amount_pence: 17000, vat_mode: "plus", customer_price_pence: null }, 40)).toBe(28600);
    // A price that already includes VAT is paid as it stands.
    expect(customerPriceOf({ amount_pence: 17000, vat_mode: "inc", customer_price_pence: null }, 40)).toBe(23800);
  });

  it("gives way to a figure the admin has set", () => {
    expect(customerPriceOf({ amount_pence: 9500, vat_mode: "none", customer_price_pence: 12000 }, 40)).toBe(12000);
  });

  it("can be turned back into a percentage for showing", () => {
    expect(marginPercentOf(13300, 9500)).toBe(40);
    expect(marginPercentOf(10000, 9500)).toBe(5.3);
    expect(marginPercentOf(9000, 9500)).toBe(-5.3);
    expect(marginPercentOf(9000, 0)).toBeNull();
    expect(formatPercent(40)).toBe("40%");
    expect(formatPercent(37.5)).toBe("37.5%");
    expect(formatPercent(-5.3)).toBe("−5.3%");
  });

  it("is shown as the margin that was asked for, not as what the rounding made of it", () => {
    // 50% on £245 is £367.50, shown to the customer as £368. Worked backwards that is 50.2%.
    expect(withMargin(24500, 50)).toBe(36800);
    expect(marginPercentOf(36800, 24500)).toBe(50.2);
    expect(shownMarginPercent(36800, 24500)).toBe(50);
    // The usual 40% on an awkward price, and a margin with a half in it.
    expect(shownMarginPercent(withMargin(12345, 40), 12345)).toBe(40);
    expect(shownMarginPercent(withMargin(24500, 37.5), 24500)).toBe(37.5);
    // A figure typed by hand is whatever it is.
    expect(shownMarginPercent(26500, 20000)).toBe(32.5);
    expect(shownMarginPercent(27777, 20000)).toBe(38.9);
    expect(shownMarginPercent(19000, 20000)).toBe(-5);
    expect(shownMarginPercent(100, 0)).toBeNull();
  });

  it("falls back to 40% when a stored setting makes no sense", () => {
    expect(DEFAULT_MARGIN_PERCENT).toBe(40);
    expect(cleanMarginPercent("35")).toBe(35);
    expect(cleanMarginPercent("12.5")).toBe(12.5);
    for (const silly of ["", "lots", "-1", "501", null, undefined, Number.NaN]) expect(cleanMarginPercent(silly)).toBe(40);
  });
});

describe("the usual margin", () => {
  it("is 40% until the admin changes it, and the change is written down", () => {
    const db = makeDb();
    expect(marginPercent(db)).toBe(40);
    expect(setMarginPercent(db, 35, NOW)).toBe(35);
    expect(marginPercent(db)).toBe(35);
    expect(listEvents(db)[0].summary).toBe("The usual margin was changed from 40% to 35%");
    // Saving the same figure again is not a change.
    setMarginPercent(db, 35, NOW);
    expect(listEvents(db).filter((e) => e.type === "settings.margin")).toHaveLength(1);
  });

  it("refuses anything that isn't a sensible percentage", () => {
    const db = makeDb();
    for (const silly of [-1, 501, Number.NaN, Number.POSITIVE_INFINITY]) expect(refusal(() => setMarginPercent(db, silly, NOW)).status).toBe(400);
    expect(marginPercent(db)).toBe(40);
  });

  it("moves every price that hasn't a figure of its own, on the admin's screen and the customer's", () => {
    const { db, link, job, dan, chris } = setup();
    price(db, job, dan, 10000);
    const set = price(db, job, chris, 20000, NOW + 1);
    setCustomerPrice(db, set.id, 25000, NOW);
    setMarginPercent(db, 50, NOW);
    expect(customerJob(db, link).options.map((o) => o.pricePence)).toEqual([15000, 25000]);
    const admin = adminFeed(db, NOW);
    expect(admin.marginPercent).toBe(50);
    expect(admin.jobs[0].quotes.map((q) => [q.customerPricePence, q.customerPriceSet])).toEqual([
      [15000, false],
      [25000, true],
    ]);
  });
});

describe("what the customer is shown", () => {
  it("is each price as it comes in, with the margin already in it and no more than a letter of who sent it", () => {
    const { db, link, job, dan, chris } = setup();
    price(db, job, dan, 9512, NOW, { startDate: "2026-12-01", durationText: "Half a day", includesMaterials: true });
    price(db, job, chris, 12034, NOW + 1, { startDate: null, durationText: "", includesMaterials: false });
    const mine = customerJob(db, link);
    expect(mine.quoteCount).toBe(2);
    // Neither tradesman has filled in a profile, so there is nothing yet to judge them by. Of who they are, one letter.
    const trust = (initial: string) => ({ photoUrl: null, photoSoft: false, initial, idVerified: false, bioVerified: false, insured: null, google: null, facebook: null, yell: null, companyYears: null, portfolio: [], sleak: null, reviewsUrl: expect.any(String) });
    const scope = { included: "The work described", excluded: "Decorating" };
    expect(mine.options).toEqual([
      { id: expect.any(String), number: 1, pricePence: 13300, startDate: "2026-12-01", durationText: "Half a day", includesMaterials: true, scope, version: 1, stale: false, trust: trust("H") },
      { id: expect.any(String), number: 2, pricePence: 16800, startDate: null, durationText: "", includesMaterials: false, scope, version: 1, stale: false, trust: trust("D") },
    ]);
    expect(mine.agreed).toBeNull();
    // What the tradesmen are paid, who they are and the notes they wrote for the admin never leave.
    const text = JSON.stringify(customerFeed(db, link, NOW));
    for (const hidden of ["9512", "12034", "Hartley", "Dobson", "Dan", "Chris", dan.phone, QUOTE.note, "amountPence", "vatMode", "margin", "tradesman"]) expect(text).not.toContain(hidden);
  });

  it("follows a figure the admin sets, and goes back to the usual margin when it is cleared", () => {
    const { db, link, job, dan } = setup();
    const q = price(db, job, dan, 10000);
    expect(customerJob(db, link).options[0].pricePence).toBe(14000);
    setCustomerPrice(db, q.id, 12550, NOW);
    expect(customerJob(db, link).options[0].pricePence).toBe(12550);
    expect(adminFeed(db, NOW).jobs[0].quotes[0]).toMatchObject({ amountPence: 10000, costPence: 10000, customerPricePence: 12550, customerPriceSet: true, optionNumber: 1 });
    expect(listEvents(db)[0].summary).toBe("You set the price from Hartley Plumbing on SF-1001 to £125.50 for the customer");
    setCustomerPrice(db, q.id, null, NOW);
    expect(customerJob(db, link).options[0].pricePence).toBe(14000);
    expect(adminFeed(db, NOW).jobs[0].quotes[0]).toMatchObject({ customerPricePence: 14000, customerPriceSet: false });
    expect(listEvents(db)[0].summary).toBe("The price from Hartley Plumbing on SF-1001 is back on the usual margin: £140 to the customer");
  });

  it("won't take a figure under a pound, over the ceiling or with a fraction of a penny", () => {
    const { db, job, dan } = setup();
    const q = price(db, job, dan, 10000);
    for (const silly of [0, 99, 100_000_001, 150.5]) expect(refusal(() => setCustomerPrice(db, q.id, silly, NOW)).status).toBe(400);
    expect(customerPriceSchema.safeParse({ customerPricePence: 99 }).success).toBe(false);
    expect(customerPriceSchema.safeParse({ customerPricePence: null }).success).toBe(true);
    expect(getQuote(db, q.id)!.customer_price_pence).toBeNull();
  });

  it("keeps each price's number when another is withdrawn, so 'price 2' always means the same one", () => {
    const { db, link, job, dan, chris } = setup();
    const eve = addTradesman(db, "Eve Marsh", "Marsh Heating").row;
    price(db, job, dan, 10000, NOW);
    price(db, job, chris, 11000, NOW + 1);
    price(db, job, eve, 12000, NOW + 2);
    withdrawQuote(db, getJob(db, job.id)!, chris, "tradesman", NOW + 3);
    expect(customerJob(db, link).options.map((o) => [o.number, o.pricePence])).toEqual([
      [1, 14000],
      [3, 16800],
    ]);
    expect(customerJob(db, link).quoteCount).toBe(2);
    // The admin's cards carry the same numbers, so both ends of a phone call mean the same price.
    expect(adminFeed(db, NOW).jobs[0].quotes.map((q) => q.optionNumber).sort()).toEqual([1, 2, 3]);
  });

  it("shows nothing to choose from while the job is paused or once it has gone to somebody", () => {
    const { db, link, job, dan } = setup();
    const q = price(db, job, dan, 10000);
    setJobStatus(db, job.id, "paused", NOW);
    expect(customerJob(db, link).options).toEqual([]);
    setJobStatus(db, job.id, "open", NOW);
    expect(customerJob(db, link).options).toHaveLength(1);
    awardQuote(db, job.id, q.id, NOW);
    expect(customerJob(db, link).options).toEqual([]);
  });

  it("shows no figures at all on a job the admin is handling the prices for", () => {
    const { db, link, job, dan } = setup();
    const q = price(db, job, dan, 10000);
    updateJob(db, job.id, { showPrices: false }, NOW, SECRET);
    expect(adminFeed(db, NOW).jobs[0].showPrices).toBe(false);
    const hidden = customerJob(db, link);
    expect(hidden.options).toEqual([]);
    expect(hidden.quoteCount).toBe(1);
    expect(JSON.stringify(hidden)).not.toContain("14000");
    // Agreed over the phone: they are told who is coming, still with no figure.
    awardQuote(db, job.id, q.id, NOW);
    expect(customerJob(db, link)).toMatchObject({ awardedTo: "Hartley Plumbing", agreed: { pricePence: null, by: "admin" } });
    expect(JSON.stringify(customerFeed(db, link, NOW))).not.toContain("14000");
  });

  it("leaves out a note on how long it takes when it reads like a way to get in touch", () => {
    expect(withoutContactDetails("  Half a day ")).toBe("Half a day");
    expect(withoutContactDetails("2-3 days")).toBe("2-3 days");
    expect(withoutContactDetails("About 4 hours, 2 of us")).toBe("About 4 hours, 2 of us");
    for (const sneaky of ["call me 07700 900123", "ring 0161 496 0000", "dan@hartley.example", "www.hartleyplumbing.co.uk", "hartleyplumbing.com", "+44 7700 900 123"]) {
      expect(withoutContactDetails(sneaky)).toBe("");
    }
    const { db, link, job, dan } = setup();
    price(db, job, dan, 10000, NOW, { durationText: "Ring me on 07700 900123" });
    expect(customerJob(db, link).options[0].durationText).toBe("");
    expect(JSON.stringify(customerFeed(db, link, NOW))).not.toContain("07700 900123");
  });

  it("is never sent to a tradesman: they see their own price and nobody's figure for the customer", () => {
    const { db, job, dan, chris } = setup();
    const q = price(db, job, dan, 10000);
    price(db, job, chris, 11111, NOW + 1);
    setCustomerPrice(db, q.id, 23456, NOW);
    const before = JSON.stringify(tradeFeed(db, dan, NOW));
    for (const hidden of ["23456", "14000", "15600", "11111", "customerPrice", "costPence", "optionNumber", "showPrices", "acceptedBy", "margin"]) expect(before).not.toContain(hidden);
    awardQuote(db, job.id, q.id, NOW, { by: "customer", sawPence: 23456 });
    const after = JSON.stringify(tradeFeed(db, dan, NOW));
    for (const hidden of ["23456", "customerPrice", "acceptedBy", "margin"]) expect(after).not.toContain(hidden);
    expect(tradeFeed(db, dan, NOW).jobs[0]).toMatchObject({ won: true, myQuote: { amountPence: 10000, status: "accepted" } });
  });
});

describe("a customer accepting a price", () => {
  it("awards the job to that tradesman at the figure they saw, and writes down that they said yes", () => {
    const { db, link, job, dan, chris } = setup();
    const a = price(db, job, dan, 10000);
    const b = price(db, job, chris, 9000, NOW + 1);
    const seen = customerJob(db, link).options.find((o) => o.id === b.id)!;
    expect(seen.pricePence).toBe(12600);
    const moved = awardQuote(db, job.id, b.id, NOW + HOUR, { by: "customer", sawPence: seen.pricePence });
    expect(moved).toMatchObject({ status: "awarded", awarded_quote_id: b.id, customer_price_pence: 12600, accepted_by: "customer", accepted_at: NOW + HOUR });
    expect(getQuote(db, b.id)).toMatchObject({ status: "accepted", customer_price_pence: 12600 });
    expect(getQuote(db, a.id)!.status).toBe("declined");
    expect(listEvents(db)[0]).toMatchObject({ type: "job.accepted", summary: "Priya accepted £126 for SF-1001 Leak under the kitchen sink. It's with Dobson Fencing at £90 to confirm" });

    const mine = customerJob(db, link);
    expect(mine).toMatchObject({ status: "awarded", awardedTo: "Dobson Fencing", options: [], agreed: { pricePence: 12600, by: "customer", at: NOW + HOUR } });
    expect(adminFeed(db, NOW).jobs[0]).toMatchObject({ acceptedBy: "customer", acceptedAt: NOW + HOUR, customerPricePence: 12600 });
    // The tradesman who got it sees the address, and still not what the customer is paying.
    expect(tradeFeed(db, chris, NOW).jobs[0]).toMatchObject({ won: true, award: { postcode: "M21 9FU" } });
  });

  it("is refused if the figure changed while their page was open, and tells them the new one", () => {
    const { db, job, dan } = setup();
    const q = price(db, job, dan, 10000);
    setCustomerPrice(db, q.id, 15000, NOW);
    const no = refusal(() => awardQuote(db, job.id, q.id, NOW, { by: "customer", sawPence: 14000 }));
    expect(no).toMatchObject({ status: 409, code: "price_changed", extra: { pricePence: 15000 } });
    expect(no.message).toBe("That price has just changed to £150. Have another look before you accept it.");
    expect(requireJob(db, job.id)).toMatchObject({ status: "open", awarded_quote_id: null, accepted_by: null });
    // The same goes for a tradesman changing their price, and for the usual margin moving.
    setCustomerPrice(db, q.id, null, NOW);
    price(db, job, dan, 11000);
    expect(refusal(() => awardQuote(db, job.id, q.id, NOW, { by: "customer", sawPence: 14000 })).code).toBe("price_changed");
    setMarginPercent(db, 30, NOW);
    expect(refusal(() => awardQuote(db, job.id, q.id, NOW, { by: "customer", sawPence: 15400 })).code).toBe("price_changed");
    expect(awardQuote(db, job.id, q.id, NOW, { by: "customer", sawPence: 14300 }).status).toBe("awarded");
  });

  it("can't be done on a paused job, a hidden price list, a withdrawn price or somebody else's job", () => {
    const { db, job, dan, chris } = setup();
    const q = price(db, job, dan, 10000);
    const yes = { by: "customer", sawPence: 14000 } as const;

    setJobStatus(db, job.id, "paused", NOW);
    expect(refusal(() => awardQuote(db, job.id, q.id, NOW, yes)).code).toBe("job_closed");
    setJobStatus(db, job.id, "open", NOW);

    updateJob(db, job.id, { showPrices: false }, NOW, SECRET);
    expect(refusal(() => awardQuote(db, job.id, q.id, NOW, yes)).code).toBe("job_closed");
    updateJob(db, job.id, { showPrices: true }, NOW, SECRET);

    const other = addJob(db, { title: "Somebody else's roof" });
    const theirs = price(db, other, chris, 10000);
    expect(refusal(() => awardQuote(db, job.id, theirs.id, NOW, yes)).status).toBe(404);
    expect(requireJob(db, other.id).status).toBe("open");

    withdrawQuote(db, getJob(db, job.id)!, dan, "tradesman", NOW);
    expect(refusal(() => awardQuote(db, job.id, q.id, NOW, yes)).code).toBe("quote_withdrawn");
    expect(requireJob(db, job.id).status).toBe("open");
  });

  it("can only be done once: a second press, or a second price, is turned away", () => {
    const { db, job, dan, chris } = setup();
    const a = price(db, job, dan, 10000);
    const b = price(db, job, chris, 9000, NOW + 1);
    awardQuote(db, job.id, a.id, NOW, { by: "customer", sawPence: 14000 });
    expect(refusal(() => awardQuote(db, job.id, a.id, NOW, { by: "customer", sawPence: 14000 })).code).toBe("job_closed");
    expect(refusal(() => awardQuote(db, job.id, b.id, NOW, { by: "customer", sawPence: 12600 })).code).toBe("job_closed");
    expect(requireJob(db, job.id).awarded_quote_id).toBe(a.id);
  });

  it("only takes whole pence, at least a pound, when it arrives from their page", () => {
    expect(acceptPriceSchema.safeParse({ optionId: "abc", pricePence: 14000 }).success).toBe(true);
    for (const bad of [{ optionId: "abc", pricePence: 99 }, { optionId: "abc", pricePence: 140.5 }, { optionId: "", pricePence: 14000 }, { optionId: "abc" }, { pricePence: 14000 }]) {
      expect(acceptPriceSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("is written down as the admin when they press the button from their preview of the customer's page", () => {
    const { db, job, dan } = setup();
    const q = price(db, job, dan, 10000);
    const moved = awardQuote(db, job.id, q.id, NOW, { by: "customer", sawPence: 14000, pressedBy: "admin" });
    expect(moved.accepted_by).toBe("admin");
    expect(listEvents(db)[0].summary).toBe("You accepted £140 for SF-1001 Leak under the kitchen sink from the customer's page. It's with Hartley Plumbing at £100 to confirm");
  });

  it("is the first of two yeses: the tradesman still has to confirm before it is booked in", () => {
    const { db, link, job, dan } = setup();
    const q = price(db, job, dan, 10000);
    awardQuote(db, job.id, q.id, NOW, { by: "customer", sawPence: 14000 });
    expect(requireJob(db, job.id).status).toBe("awarded");
    expect(customerJob(db, link).status).toBe("awarded");
    const booked = confirmJob(db, requireJob(db, job.id), dan, "tradesman", NOW, BOOKED);
    expect(booked.status).toBe("in_progress");
    expect(customerJob(db, link)).toMatchObject({ status: "in_progress", agreed: { pricePence: 14000, by: "customer" } });
  });

  it("is undone if the tradesman can't do it after all: the other prices are back for them to choose from", () => {
    const { db, link, job, dan, chris } = setup();
    const a = price(db, job, dan, 10000);
    price(db, job, chris, 9000, NOW + 1);
    awardQuote(db, job.id, a.id, NOW, { by: "customer", sawPence: 14000 });
    handBackJob(db, requireJob(db, job.id), dan, "tradesman", NOW);
    expect(requireJob(db, job.id)).toMatchObject({ status: "open", awarded_quote_id: null, accepted_by: null, accepted_at: null, customer_price_pence: null });
    expect(customerJob(db, link)).toMatchObject({ agreed: null, awardedTo: null });
    expect(customerJob(db, link).options.map((o) => [o.number, o.pricePence])).toEqual([[2, 12600]]);
  });
});

describe("the admin accepting a price for the customer", () => {
  it("agrees the figure the customer was being shown, unless told another", () => {
    const { db, link, job, dan } = setup();
    const q = price(db, job, dan, 10000);
    const moved = awardQuote(db, job.id, q.id, NOW);
    expect(moved).toMatchObject({ status: "awarded", customer_price_pence: 14000, accepted_by: "admin", accepted_at: NOW });
    expect(customerJob(db, link).agreed).toEqual({ pricePence: 14000, by: "admin", at: NOW });
    expect(listEvents(db)[0].summary).toBe("SF-1001 Leak under the kitchen sink awarded to Hartley Plumbing at £100, £140 to the customer");
  });

  it("can agree a different figure, the way a phone call might end", () => {
    const { db, link, job, dan } = setup();
    const q = price(db, job, dan, 10000);
    awardQuote(db, job.id, q.id, NOW, { by: "admin", pricePence: 13000 });
    expect(requireJob(db, job.id).customer_price_pence).toBe(13000);
    expect(getQuote(db, q.id)!.customer_price_pence).toBe(13000);
    expect(customerJob(db, link).agreed?.pricePence).toBe(13000);
  });

  it("stands by a charge that was typed in before anything was agreed", () => {
    const { db, job, dan } = setup();
    const q = price(db, job, dan, 10000);
    updateJob(db, job.id, { customerPricePence: 30000 }, NOW, SECRET);
    awardQuote(db, job.id, q.id, NOW);
    expect(requireJob(db, job.id).customer_price_pence).toBe(30000);
    expect(getQuote(db, q.id)!.customer_price_pence).toBe(30000);
  });

  it("works from the board, where dropping a card on Awarded asks whose price", () => {
    const { db, job, dan } = setup();
    const q = price(db, job, dan, 10000);
    expect(refusal(() => moveJob(db, job.id, "awarded", { now: NOW })).code).toBe("needs_winner");
    moveJob(db, job.id, "in_progress", { now: NOW, quoteId: q.id, customerPricePence: 15500 });
    expect(requireJob(db, job.id)).toMatchObject({ status: "in_progress", customer_price_pence: 15500, accepted_by: "admin" });
  });

  it("refuses a figure that makes no sense", () => {
    const { db, job, dan } = setup();
    const q = price(db, job, dan, 10000);
    for (const silly of [-1, 100_000_001, 99.5]) expect(refusal(() => awardQuote(db, job.id, q.id, NOW, { by: "admin", pricePence: silly })).status).toBe(400);
    expect(requireJob(db, job.id).status).toBe("open");
  });
});

describe("once a price has been agreed", () => {
  function agreed() {
    const made = setup();
    const q = price(made.db, made.job, made.dan, 10000);
    awardQuote(made.db, made.job.id, q.id, NOW, { by: "customer", sawPence: 14000 });
    return { ...made, q };
  }

  it("the figure is the record of what was agreed, so it can't be edited", () => {
    const { db, q } = agreed();
    expect(refusal(() => setCustomerPrice(db, q.id, 20000, NOW))).toMatchObject({ status: 409, code: "job_closed" });
    expect(getQuote(db, q.id)!.customer_price_pence).toBe(14000);
  });

  it("the admin's own charge can still be changed, and the customer goes on seeing what they agreed", () => {
    const { db, link, job } = agreed();
    updateJob(db, job.id, { customerPricePence: 99900 }, NOW, SECRET);
    expect(adminFeed(db, NOW).jobs[0].customerPricePence).toBe(99900);
    expect(customerJob(db, link).agreed?.pricePence).toBe(14000);
    expect(JSON.stringify(customerFeed(db, link, NOW))).not.toContain("99900");
  });

  it("the usual margin moving doesn't touch it", () => {
    const { db, link } = agreed();
    setMarginPercent(db, 80, NOW);
    expect(customerJob(db, link).agreed?.pricePence).toBe(14000);
    expect(adminFeed(db, NOW).jobs[0].quotes[0].customerPricePence).toBe(14000);
  });

  it("reopening forgets the agreement and the charge that came from it, and keeps the figure on that price", () => {
    const { db, link, job, q } = agreed();
    setJobStatus(db, job.id, "open", NOW);
    expect(requireJob(db, job.id)).toMatchObject({ status: "open", awarded_quote_id: null, accepted_by: null, accepted_at: null, customer_price_pence: null });
    expect(getQuote(db, q.id)).toMatchObject({ status: "submitted", customer_price_pence: 14000 });
    expect(customerJob(db, link)).toMatchObject({ agreed: null, options: [{ number: 1, pricePence: 14000 }] });
    expect(adminFeed(db, NOW).jobs[0]).toMatchObject({ acceptedBy: null, acceptedAt: null });
  });

  it("removing the accepted price forgets it too", () => {
    const { db, job, q } = agreed();
    deleteQuote(db, q.id, NOW);
    expect(requireJob(db, job.id)).toMatchObject({ status: "open", awarded_quote_id: null, accepted_by: null, accepted_at: null, customer_price_pence: null });
  });
});

describe("a tradesman changing their price", () => {
  it("moves the customer's figure with it when it follows the usual margin", () => {
    const { db, link, job, dan } = setup();
    price(db, job, dan, 10000);
    price(db, job, dan, 12000);
    expect(customerJob(db, link).options[0].pricePence).toBe(16800);
  });

  it("keeps the margin the admin had chosen, so putting a price up can't eat it", () => {
    const { db, link, job, dan } = setup();
    const q = price(db, job, dan, 10000);
    setCustomerPrice(db, q.id, 12500, NOW); // 25%
    price(db, job, dan, 20000);
    expect(getQuote(db, q.id)!.customer_price_pence).toBe(25000);
    expect(customerJob(db, link).options[0].pricePence).toBe(25000);
    // Changing only the wording leaves the figure exactly as it was typed.
    setCustomerPrice(db, q.id, 24999, NOW);
    price(db, job, dan, 20000, NOW, { note: "Can do Saturday" });
    expect(getQuote(db, q.id)!.customer_price_pence).toBe(24999);
  });
});

describe("a tradesman's own margin", () => {
  it("puts nothing on the business's own prices, and the usual margin on everybody else's", () => {
    const { db, link, job, dan, chris } = setup();
    updateTradesman(db, dan.id, { marginPercent: 0 }, NOW);
    const ownPrice = price(db, job, dan, 20000);
    const theirs = price(db, job, chris, 20000);
    const admin = adminFeed(db, NOW).jobs[0].quotes;
    expect(admin.find((q) => q.id === ownPrice.id)).toMatchObject({ customerPricePence: 20000, marginPercent: 0 });
    expect(admin.find((q) => q.id === theirs.id)).toMatchObject({ customerPricePence: withMargin(20000, DEFAULT_MARGIN_PERCENT), marginPercent: DEFAULT_MARGIN_PERCENT });
    updateJob(db, job.id, { showPrices: true }, NOW, SECRET);
    const shown = customerJob(db, link).options.map((o) => o.pricePence).sort((a, b) => a - b);
    expect(shown).toEqual([20000, withMargin(20000, DEFAULT_MARGIN_PERCENT)]);
    // Back to the usual margin when it is cleared.
    updateTradesman(db, dan.id, { marginPercent: null }, NOW);
    expect(adminFeed(db, NOW).jobs[0].quotes.find((q) => q.id === ownPrice.id)?.customerPricePence).toBe(withMargin(20000, DEFAULT_MARGIN_PERCENT));
  });

  it("is what a customer's acceptance is checked against", () => {
    const { db, job, dan } = setup();
    updateTradesman(db, dan.id, { marginPercent: 10 }, NOW);
    const q = price(db, job, dan, 10000);
    expect(refusal(() => awardQuote(db, job.id, q.id, NOW, { by: "customer", sawPence: withMargin(10000, DEFAULT_MARGIN_PERCENT) })).status).toBe(409);
  });
});

it("keeps the dispatch crew, travel buffer and van out of a customer job", () => {
  const { db, job, link, dan } = setup();
  const q = price(db, job, dan, 9500);
  awardQuote(db, job.id, q.id, NOW);
  db.prepare("INSERT INTO crews VALUES('first',?,'North team','Van Six')").run(dan.id);
  db.prepare("INSERT INTO slots VALUES(?,?,'first',90,20)").run(job.id,q.id);
  expect(JSON.stringify(customerJob(db,link))).not.toMatch(/North team|Van Six|dispatch/);
});
