import { describe, expect, it } from "vitest";
import { addDays, baseRateOn, cleanRates, coolingOffEnds, daysBetween, DEFAULT_BASE_RATES, fixedSumPence, lateCharge, referenceRateOn, ukDay, type RateChange } from "@/lib/late";
import { ACCEPT_IDS, acceptWording, allTicked, BOOK_IDS, bookStatements, DEFAULT_PAY_TERMS, isPayingAs, percentWords, POST_IDS, postStatements, START_IDS, startChosen, TRADE_PAY_WORDS } from "@/lib/terms";

// What each side is asked to agree to, and what paying late costs. The words and the sums are in one
// place each, so the screen, the record and the terms page can't disagree.

const PAY = { paymentDays: 7, householdPercent: 4, basePercent: 4 };
const RATES: RateChange[] = [
  { from: "2025-12-18", percent: 3.75 },
  { from: "2026-11-05", percent: 4 },
];

describe("the boxes", () => {
  it("a customer sending a job ticks one, about what they've said and their right to arrange the work", () => {
    const [only, ...rest] = postStatements();
    expect(rest).toEqual([]);
    expect([only.id]).toEqual([...POST_IDS]);
    expect(only.text).toMatch(/accurate/);
    expect(only.text).toMatch(/allowed to arrange/);
  });

  it("a customer accepting a price ticks six, and the second names the figure on their screen", () => {
    const wording = acceptWording(28_000, "household", PAY, "2026-11-30", true);
    expect(wording.required.map((s) => s.id)).toEqual([...ACCEPT_IDS]);
    // How cancelling works has a box of its own, and it comes first.
    expect(wording.required[0].text).toMatch(/^I understand my cancellation options.*cancel for free, with a full refund.*work done, or nothing if none.*full price.*rights/);
    expect(wording.required[1].text).toContain("£280");
    // Who the contract is with is said in so many words, and so is that their rights stand.
    expect(wording.required[3].text).toContain("my contract is with Sleak Property Services");
    expect(wording.required[4].text).toContain("This doesn't affect my legal rights");
  });

  it("a private customer has to say when the work should start: as soon as possible, or after their 14 days", () => {
    const wording = acceptWording(28_000, "household", PAY, "2026-11-30", true);
    expect(wording.start.map((s) => s.id)).toEqual([...START_IDS]);
    // Asking for it early is said in so many words, with what that costs them if they then cancel.
    expect(wording.start[0].text).toMatch(/I'm asking for the work to begin within my 14 days to cancel/);
    expect(wording.start[0].text).toMatch(/If I cancel after it has begun, I'll pay a fair share of the price for the work done/);
    expect(wording.start[0].text).not.toMatch(/call-out|travel/);
    expect(wording.start[0].text).toMatch(/lose my 14-day right to cancel once all the work is finished/);
    // Waiting names the first day work could start: the day after the fourteenth.
    expect(wording.start[1].text).toBe("Wait until my 14 days to cancel are up. Nobody is sent out, and no materials are bought, before Tue 15 Dec.");
    // One or the other. Neither is no answer, and nor is both.
    expect(startChosen(["terms", "early"])).toBe("early");
    expect(startChosen(["wait"])).toBe("wait");
    expect(startChosen(["terms", "contract", "pay"])).toBeNull();
    expect(startChosen(["early", "wait"])).toBeNull();
  });

  it("a private customer is told what late payment costs, and that they can cancel", () => {
    const wording = acceptWording(28_000, "household", PAY, "2026-11-30", true);
    const notes = Object.fromEntries(wording.notes.map((n) => [n.id, n.text]));
    expect(notes.due).toContain("within 7 days of the work being finished");
    expect(notes.late).toContain("4% a year above the Bank of England base rate (8% a year today)");
    expect(notes.late).toContain("dispute");
    expect(notes.cancel).toContain("cancel within 14 days");
    expect(notes.rights).toContain("legal rights");
    // Free until the tradesman arrives. After that only work done is charged for, and inside the 14 days only if they asked for it early.
    expect(notes.cancel).toContain("free until the tradesman arrives");
    expect(notes.cancel).toContain("you only pay for work done if you asked for an early start");
    expect(notes.conduct).toContain("documented evidence");
  });

  it("a business is told about statutory interest and the fixed sum instead, and is offered no cooling-off", () => {
    const wording = acceptWording(28_000, "business", PAY, "2026-11-30", true);
    expect(wording.start).toEqual([]);
    const notes = Object.fromEntries(wording.notes.map((n) => [n.id, n.text]));
    expect(notes.late).toContain("8% a year above the Bank of England base rate");
    expect(notes.late).toContain("£40, £70 or £100");
    expect(notes.cancel).toContain("no 14-day cancellation period");
    expect(notes.rights).toBeUndefined();
  });

  it("the figures quoted follow the settings", () => {
    const wording = acceptWording(9_950, "household", { paymentDays: 1, householdPercent: 3, basePercent: 3.75 }, "2026-11-30", true);
    expect(wording.required[1].text).toContain("£99.50");
    expect(wording.notes.find((n) => n.id === "due")?.text).toContain("within 1 day of");
    expect(wording.notes.find((n) => n.id === "late")?.text).toContain("3% a year above the Bank of England base rate (6.75% a year today)");
  });

  it("a tradesman booking a job in ticks seven: no photos, no payment, and nothing taken from the customer directly", () => {
    const boxes = bookStatements();
    expect(boxes.map((s) => s.id)).toEqual([...BOOK_IDS]);
    expect(boxes[0].text).toMatch(/reasonable care and skill/);
    expect(boxes[0].text).toMatch(/treat the customer with respect/);
    expect(boxes[2].text).toMatch(/Gas Safe/);
    expect(TRADE_PAY_WORDS).toMatch(/within 14 days.*aim for 1 to 7 days/);
    expect(boxes[3].text).toMatch(/in writing before I start/);
    expect(boxes[4].text).toMatch(/put right any problem/);
    expect(boxes[5].text).toMatch(/before and after photos/);
    expect(boxes[5].text).toMatch(/won't be paid for this job until they are uploaded/);
    expect(boxes[6].text).toMatch(/won't take payment from the customer/);
  });

  it("every one has to be ticked: one missing is not agreement", () => {
    expect(allTicked(ACCEPT_IDS, ["options", "terms", "scope", "contract", "pay", "direct"])).toBe(true);
    expect(allTicked(ACCEPT_IDS, ["terms", "contract", "pay"])).toBe(false);
    expect(allTicked(ACCEPT_IDS, ["terms", "pay"])).toBe(false);
    expect(allTicked(ACCEPT_IDS, [])).toBe(false);
    expect(allTicked(BOOK_IDS, ["care", "scope", "cover", "extras", "right"])).toBe(false);
  });

  it("only two ways of paying exist", () => {
    expect(isPayingAs("household")).toBe(true);
    expect(isPayingAs("business")).toBe(true);
    for (const other of ["", "landlord", null, undefined, 1]) expect(isPayingAs(other)).toBe(false);
    // Due when the work is finished, unless the admin gives longer.
    expect(DEFAULT_PAY_TERMS.paymentDays).toBe(0);
    const now = acceptWording(10_000, "household", DEFAULT_PAY_TERMS, "2026-11-30", true);
    expect(now.required[1].text).toContain("due on the day the work is finished");
    expect(now.notes[0].text).toContain("due on the day the work is finished");
    expect(now.required[5].text).toContain("Money paid to the tradesman doesn't count as payment");
    expect(percentWords(7.75)).toBe("7.75%");
    expect(percentWords(8)).toBe("8%");
  });
});

describe("days", () => {
  it("are counted on the calendar", () => {
    expect(addDays("2026-12-25", 7)).toBe("2027-01-01");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(daysBetween("2026-12-01", "2026-12-08")).toBe(7);
    expect(daysBetween("2026-12-08", "2026-12-01")).toBe(-7);
    expect(daysBetween("2026-12-08", "2026-12-08")).toBe(0);
  });

  it("are the UK's: just after midnight in summer is already the next day here", () => {
    expect(ukDay(Date.UTC(2026, 5, 30, 23, 30))).toBe("2026-07-01");
    expect(ukDay(Date.UTC(2026, 11, 30, 23, 30))).toBe("2026-12-30");
  });

  it("a private customer who accepts has until the end of the fourteenth day after", () => {
    expect(coolingOffEnds(Date.UTC(2026, 10, 30, 14, 0), 14)).toBe("2026-12-14");
  });
});

describe("the base rate", () => {
  it("is whatever was in force on the day", () => {
    expect(baseRateOn(RATES, "2026-06-30")).toBe(3.75);
    expect(baseRateOn(RATES, "2026-11-04")).toBe(3.75);
    expect(baseRateOn(RATES, "2026-11-05")).toBe(4);
    expect(baseRateOn(RATES, "2030-01-01")).toBe(4);
    // Before the history starts, its first figure.
    expect(baseRateOn(RATES, "2020-01-01")).toBe(3.75);
  });

  it("for a business debt is frozen at the last 30 June or 31 December", () => {
    // July to December 2026: the rate on 30 June 2026, whatever happened in November.
    expect(referenceRateOn(RATES, "2026-07-01")).toBe(3.75);
    expect(referenceRateOn(RATES, "2026-12-31")).toBe(3.75);
    // January to June 2027: the rate on 31 December 2026.
    expect(referenceRateOn(RATES, "2027-01-01")).toBe(4);
    expect(referenceRateOn(RATES, "2027-06-30")).toBe(4);
  });

  it("falls back to the built-in history when what is saved is no use", () => {
    expect(cleanRates(null)).toEqual(DEFAULT_BASE_RATES);
    expect(cleanRates("4")).toEqual(DEFAULT_BASE_RATES);
    expect(cleanRates([{ from: "soon", percent: 4 }, { from: "2026-01-01", percent: -1 }])).toEqual(DEFAULT_BASE_RATES);
    // Kept oldest first, however it was saved.
    expect(cleanRates([{ from: "2027-01-01", percent: 5 }, { from: "2026-01-01", percent: 4 }]).map((r) => r.from)).toEqual(["2026-01-01", "2027-01-01"]);
  });
});

describe("the fixed sum for a business paid late", () => {
  it("is £40 under £1,000, £70 under £10,000, and £100 from there", () => {
    expect(fixedSumPence(1)).toBe(4_000);
    expect(fixedSumPence(99_999)).toBe(4_000);
    expect(fixedSumPence(100_000)).toBe(7_000);
    expect(fixedSumPence(999_999)).toBe(7_000);
    expect(fixedSumPence(1_000_000)).toBe(10_000);
  });
});

describe("what paying late costs", () => {
  const late = (over: Partial<Parameters<typeof lateCharge>[0]>) => lateCharge({ amountPence: 100_000, dueDay: "2026-12-07", today: "2027-01-06", payingAs: "household", history: [{ from: "2020-01-01", percent: 4 }], householdPercent: 4, ...over });

  it("is nothing until the day after it was due", () => {
    expect(late({ today: "2026-12-01" })).toMatchObject({ daysLate: 0, interestPence: 0, fixedPence: 0, totalPence: 0 });
    expect(late({ today: "2026-12-07" })).toMatchObject({ daysLate: 0, totalPence: 0 });
    expect(late({ today: "2026-12-08" }).daysLate).toBe(1);
  });

  it("for a private customer is simple interest at the agreed rate above base, and no fixed fee", () => {
    // £1,000 for 30 days at 8% a year: 1000 × 0.08 × 30 ÷ 365 = £6.58.
    expect(late({})).toEqual({ daysLate: 30, ratePercent: 8, interestPence: 658, fixedPence: 0, totalPence: 658 });
    // One day on £280 is six pence.
    expect(late({ amountPence: 28_000, today: "2026-12-08" }).totalPence).toBe(6);
  });

  it("for a business is 8% above the reference rate, plus the fixed sum", () => {
    // Due in December 2026, so the reference rate is June's 3.75% until the year turns, then December's 4%.
    const charge = lateCharge({ amountPence: 100_000, dueDay: "2026-12-07", today: "2027-01-06", payingAs: "business", history: RATES, householdPercent: 4 });
    // 24 days at 11.75% and 6 at 12%: 1000 × (0.1175 × 24 + 0.12 × 6) ÷ 365 = £9.70.
    expect(charge).toEqual({ daysLate: 30, ratePercent: 12, interestPence: 970, fixedPence: 7_000, totalPence: 7_970 });
  });

  it("charges each day at the rate that applied that day", () => {
    const history = [
      { from: "2026-01-01", percent: 4 },
      { from: "2026-12-18", percent: 5 },
    ];
    // Ten days at 8%, then twenty at 9%.
    const charge = late({ history });
    expect(charge.interestPence).toBe(Math.round((100_000 * (0.08 * 10 + 0.09 * 20)) / 365));
    expect(charge.ratePercent).toBe(9);
  });

  it("is nothing on nothing, and never runs away", () => {
    expect(late({ amountPence: 0 }).totalPence).toBe(0);
    // Twenty years late is capped at ten: past that it is a court's business.
    expect(late({ today: "2046-12-07" }).daysLate).toBe(3_660);
  });
});
