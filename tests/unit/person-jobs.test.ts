import { describe, expect, it } from "vitest";
import { matchPeople } from "@/lib/people";
import { customersFrom, tradesmanGroups } from "@/lib/person-jobs";
import { ALL_TRADES, filterWords } from "@/lib/trade-filter";
import type { AdminJob } from "@/lib/types";

let made = 0;
function job(id: string, customer: Partial<AdminJob["customer"]>, over: Partial<AdminJob> = {}): AdminJob {
  return {
    id, ref: `SF-${id}`, title: `Job ${id}`, category: "plumbing", status: "open", town: "Blackpool", areaLabel: "", outcode: "", postcode: "", addressLine: "", lat: 53, lng: -3,
    createdAt: ++made, isDemo: false, customerAccountId: null, awardedQuoteId: null, quotes: [], ...over,
    customer: { name: "", phone: "", email: "", type: null, preferredContact: null, ...customer },
  } as unknown as AdminJob;
}
const ids = (jobs: AdminJob[]) => jobs.map((j) => j.id).sort();

describe("customers put together from their jobs", () => {
  it("joins the same mobile however it is written, and keeps archived jobs", () => {
    const [one, ...rest] = customersFrom([job("a", { name: "Ann", phone: "07700 900111" }), job("b", { name: "Ann", phone: "+447700900111" }, { status: "archived", town: "Leeds" })]);
    expect(rest).toEqual([]);
    expect(ids(one.jobs)).toEqual(["a", "b"]);
    expect(one.id).toBe("a");
    expect(one.person.towns).toEqual(["Leeds", "Blackpool"]);
    expect(matchPeople([one.person], { query: "job a", kinds: ["customer"], towns: ["leeds"], trades: [] })).toHaveLength(1);
  });

  it("never joins on a name alone, or on blanks, or an example with a real customer", () => {
    expect(customersFrom([job("a", { name: "John Smith" }), job("b", { name: "John Smith" }), job("c", {})])).toHaveLength(3);
    expect(customersFrom([job("a", { phone: "07700900111" }), job("b", { phone: "07700900111" }, { isDemo: true })])).toHaveLength(2);
  });

  it("joins two groups when a later job links them, and shows every name", () => {
    const list = customersFrom([job("a", { name: "Ann", phone: "07700900111" }), job("b", { name: "Bob", email: "X@example.com" }), job("c", { name: "Ann", phone: "07700900111", email: "x@example.com" })]);
    expect(list).toHaveLength(1);
    expect(list[0].name).toBe("Ann");
    expect(list[0].otherNames).toEqual(["Bob"]);
  });
});

it("sorts a tradesman's jobs into theirs, priced, and open to them", () => {
  const quote = (id: string, by: string, status = "submitted") => ({ id, status, tradesman: { id: by } }) as unknown as AdminJob["quotes"][number];
  const jobs = [
    job("won", {}, { status: "archived", awardedQuoteId: "q1", quotes: [quote("q1", "t"), quote("q2", "x")] }),
    job("lost", {}, { status: "awarded", awardedQuoteId: "q4", quotes: [quote("q3", "t", "declined"), quote("q4", "x")] }),
    job("free", {}, { quotes: [quote("q5", "x")] }),
    job("took-back", {}, { quotes: [quote("q6", "t", "withdrawn")] }),
    job("paused", {}, { status: "paused" }),
    job("not-theirs", {}, { category: "garden" }),
  ];
  expect(tradesmanGroups({ id: "t", trades: ["plumbing"] }, jobs).map((group) => ids(group.jobs))).toEqual([["won"], ["lost"], ["free", "took-back"]]);
});

it("says what is ticked in a few words", () => {
  expect([ALL_TRADES, [], ["roofing"], ["roofing", "garden"]].map((f) => filterWords(f as typeof ALL_TRADES))).toEqual(["All", "None", "Roofing", "2 selected"]);
});
