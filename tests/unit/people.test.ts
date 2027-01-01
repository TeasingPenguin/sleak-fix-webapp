import { describe, expect, it } from "vitest";
import { customerPerson, facetsOf, isNarrowed, matchPeople, peopleFrom, plain, toggled, townKey, tradesmanPerson, type PeopleFilter } from "@/lib/people";
import type { AdminJob, TradesmanDTO } from "@/lib/types";

// Finding one tradesman or customer among hundreds: every word typed has to be found in something
// known about them, and ticks narrow it the same way.

function tradesman(over: Partial<TradesmanDTO> & { id: string; name: string }): TradesmanDTO {
  return {
    teamMember: false,
    urlKey: `${over.id}-key`,
    marginPercent: null,
    bioVerified: false,
    businessName: "",
    phone: "",
    email: "",
    trades: ["plumbing"],
    basePostcode: "",
    baseLabel: "",
    notes: "",
    active: true,
    pin: "4821",
    lockedUntil: null,
    failedAttempts: 0,
    lastSeenAt: null,
    createdAt: 0,
    quoteCount: 0,
    wonCount: 0,
    isDemo: false,
    account: null,
    bank: null,
    duePence: 0,
    paidPence: 0,
    invoiceCount: 0,
    photoUrl: null,
    photoChecked: false,
    idVerified: false,
    idVerifiedBy: null,
    links: [],
    town: "",
    towns: [],
    where: null,
    idStage: null,
    insurance: { insurer: "", coverPounds: null, expiresOn: null, hasDoc: false, docUrl: null, checked: false, expired: false, addedBy: null, seen: 0 },
    checks: [],
    ...over,
  };
}

function job(over: { id: string; name: string; town: string; category: AdminJob["category"]; status?: AdminJob["status"]; title?: string }): AdminJob {
  return {
    id: over.id,
    ref: `SF-${over.id}`,
    title: over.title ?? "A job",
    category: over.category,
    status: over.status ?? "open",
    town: over.town,
    areaLabel: `Somewhere, ${over.town}`,
    outcode: "FY4",
    postcode: "FY4 1EZ",
    addressLine: "1 Test Row",
    lat: 53.79,
    lng: -3.05,
    customer: { name: over.name, phone: "07700 900111", email: "", type: null, preferredContact: null },
  } as unknown as AdminJob;
}

const at = (town: string, lat: number, lng: number) => ({ town, towns: [town], where: { lat, lng, from: "base" as const } });

const TRADES = [
  tradesman({ id: "sam", name: "Sam Sparks", businessName: "Sparks Electrical", trades: ["electrical"], ...at("Blackpool", 53.79, -3.05) }),
  tradesman({ id: "bella", name: "Bella Volt", businessName: "Seaside Electrics", trades: ["electrical", "heating"], ...at("Blackpool", 53.8, -3.04) }),
  tradesman({ id: "pete", name: "Pete Pipe", businessName: "Blackpool Plumbing", trades: ["plumbing"], ...at("Blackpool", 53.81, -3.03) }),
  tradesman({ id: "lena", name: "Lena Leeds", businessName: "O'Neill & Sons Electrical", trades: ["electrical"], ...at("Leeds", 53.8, -1.55) }),
  // Based in Preston, with a Google listing in Blackpool: looked for under both.
  tradesman({ id: "rob", name: "Rob Roof", businessName: "Fylde Roofing", trades: ["roofing"], town: "Blackpool", towns: ["Blackpool", "Preston"], where: { lat: 53.82, lng: -3.02, from: "google" } }),
  tradesman({ id: "nora", name: "Nora Nowhere", trades: ["handyman"], active: false }),
];
const JOBS = [
  job({ id: "1", name: "Bill Blackpool", town: "Blackpool", category: "electrical", title: "Rewire the garage" }),
  job({ id: "2", name: "Lucy Leeds", town: "Leeds", category: "plumbing", title: "Dripping tap" }),
  job({ id: "3", name: "Archie Archived", town: "Blackpool", category: "electrical", status: "archived" }),
];
const PEOPLE = peopleFrom(TRADES, JOBS);

const find = (filter: Partial<PeopleFilter>) => matchPeople(PEOPLE, { query: "", kinds: ["tradesman"], towns: [], trades: [], ...filter }).map((p) => p.name);

describe("who can be looked for", () => {
  it("is every tradesman, and the customer of every job that isn't over", () => {
    expect(PEOPLE.filter((p) => p.kind === "tradesman")).toHaveLength(6);
    expect(PEOPLE.filter((p) => p.kind === "customer").map((p) => p.name)).toEqual(["Bill Blackpool", "Lucy Leeds"]);
  });

  it("goes by the business where there is one, with the person and their trades on the line under it", () => {
    expect(tradesmanPerson(TRADES[1])).toMatchObject({ key: "t:bella", name: "Seaside Electrics", detail: "Bella Volt · Electrical, Heating", town: "Blackpool", lat: 53.8, active: true });
    expect(tradesmanPerson(TRADES[5])).toMatchObject({ name: "Nora Nowhere", detail: "Handyman", town: "", lat: null, lng: null, active: false });
    expect(customerPerson(JOBS[0])).toMatchObject({ key: "c:1", name: "Bill Blackpool", detail: "SF-1 · Rewire the garage", town: "Blackpool", trades: ["electrical"], lat: 53.79 });
    expect(customerPerson(job({ id: "9", name: "", town: "", category: "other" }))).toMatchObject({ name: "Customer with no name", towns: [] });
  });
});

describe("searching", () => {
  it("finds a trade everywhere, a town's everybody, and only the ones who are both when both are typed", () => {
    expect(find({ query: "electrician" })).toEqual(["O'Neill & Sons Electrical", "Seaside Electrics", "Sparks Electrical"]);
    expect(find({ query: "blackpool" })).toEqual(["Blackpool Plumbing", "Fylde Roofing", "Seaside Electrics", "Sparks Electrical"]);
    expect(find({ query: "blackpool electrician" })).toEqual(["Seaside Electrics", "Sparks Electrical"]);
    // The order the words come in makes no odds, nor does how they are capitalised or spaced.
    expect(find({ query: "  ELECTRICIAN   Blackpool " })).toEqual(["Seaside Electrics", "Sparks Electrical"]);
  });

  it("narrows with every letter", () => {
    const counts = ["", "s", "sp", "spa", "spar", "spark", "sparks", "sparksx"].map((query) => find({ query }).length);
    // ("spark" is on its way to "sparky" as well as to "Sparks", so the three electricians stay until the next letter.)
    expect(counts).toEqual([6, 6, 3, 3, 3, 3, 1, 0]);
    for (let i = 1; i < counts.length; i++) expect(counts[i]).toBeLessThanOrEqual(counts[i - 1]);
  });

  it("finds somebody by any part of a name, by what people call the trade, and without the punctuation", () => {
    expect(find({ query: "volt" })).toEqual(["Seaside Electrics"]);
    expect(find({ query: "sparky" })).toHaveLength(3);
    expect(find({ query: "roofer" })).toEqual(["Fylde Roofing"]);
    expect(find({ query: "oneill" })).toEqual(["O'Neill & Sons Electrical"]);
    expect(find({ query: "o'neill sons" })).toEqual(["O'Neill & Sons Electrical"]);
    expect(find({ query: "preston" })).toEqual(["Fylde Roofing"]);
    expect(plain("O'Neill & Sons – Café")).toBe("o'neill & sons – cafe oneill  sons – cafe");
  });

  it("looks among customers only when asked, and then by the work they want as well as who they are", () => {
    expect(find({ query: "bill" })).toEqual([]);
    expect(find({ query: "bill", kinds: ["customer"] })).toEqual(["Bill Blackpool"]);
    expect(find({ query: "blackpool electrician", kinds: ["tradesman", "customer"] })).toEqual(["Seaside Electrics", "Sparks Electrical", "Bill Blackpool"]);
    expect(find({ query: "rewire", kinds: ["customer"] })).toEqual(["Bill Blackpool"]);
    expect(find({ query: "07700 900111", kinds: ["customer"] })).toEqual(["Bill Blackpool", "Lucy Leeds"]);
    expect(find({ kinds: [] })).toEqual([]);
  });

  it("puts anybody switched off last", () => {
    expect(find({}).at(-1)).toBe("Nora Nowhere");
  });
});

describe("ticking towns and trades", () => {
  it("narrows to any of the towns ticked, and any of the trades, and both at once", () => {
    expect(find({ towns: ["blackpool"] })).toEqual(["Blackpool Plumbing", "Fylde Roofing", "Seaside Electrics", "Sparks Electrical"]);
    expect(find({ towns: ["blackpool", "leeds"] })).toHaveLength(5);
    expect(find({ trades: ["electrical"] })).toHaveLength(3);
    expect(find({ trades: ["electrical", "roofing"] })).toHaveLength(4);
    expect(find({ towns: ["blackpool"], trades: ["electrical"] })).toEqual(["Seaside Electrics", "Sparks Electrical"]);
    expect(find({ towns: ["blackpool"], trades: ["electrical"], query: "seaside" })).toEqual(["Seaside Electrics"]);
    expect(find({ towns: [townKey(" Preston ")] })).toEqual(["Fylde Roofing"]);
  });

  it("shows beside each one how many people ticking it would give, whatever else is set", () => {
    const all = facetsOf(PEOPLE, { query: "", kinds: ["tradesman"], towns: [], trades: [] });
    expect(all.kinds).toEqual({ tradesman: 6, customer: 2 });
    expect(all.towns).toEqual([
      { key: "blackpool", name: "Blackpool", count: 4, on: false },
      { key: "leeds", name: "Leeds", count: 1, on: false },
      { key: "preston", name: "Preston", count: 1, on: false },
    ]);
    expect(all.trades.map((t) => [t.id, t.count])).toEqual([
      ["plumbing", 1],
      ["electrical", 3],
      ["heating", 1],
      ["roofing", 1],
      ["handyman", 1],
    ]);

    // With Blackpool ticked: the other towns still say what they would add, and the trades count Blackpool's only.
    const blackpool = facetsOf(PEOPLE, { query: "", kinds: ["tradesman"], towns: ["blackpool"], trades: [] });
    expect(blackpool.towns.map((t) => [t.key, t.count, t.on])).toEqual([
      ["blackpool", 4, true],
      ["leeds", 1, false],
      ["preston", 1, false],
    ]);
    expect(blackpool.trades.map((t) => [t.id, t.count])).toEqual([
      ["plumbing", 1],
      ["electrical", 2],
      ["heating", 1],
      ["roofing", 1],
    ]);

    // Typing narrows what can be ticked too.
    const typed = facetsOf(PEOPLE, { query: "electrician", kinds: ["tradesman", "customer"], towns: [], trades: [] });
    expect(typed.towns.map((t) => [t.key, t.count])).toEqual([
      ["blackpool", 3],
      ["leeds", 1],
    ]);
    expect(typed.kinds).toEqual({ tradesman: 3, customer: 1 });
  });

  it("keeps a ticked town in the list even when it has nobody left in it, so it can be unticked", () => {
    const stuck = facetsOf(PEOPLE, { query: "roofer", kinds: ["tradesman"], towns: ["leeds"], trades: ["plumbing"] });
    expect(stuck.towns.find((t) => t.key === "leeds")).toEqual({ key: "leeds", name: "Leeds", count: 0, on: true });
    expect(stuck.trades.find((t) => t.id === "plumbing")).toEqual({ id: "plumbing", count: 0, on: true });
  });

  it("ticks and unticks", () => {
    expect(toggled(["blackpool"], "leeds")).toEqual(["blackpool", "leeds"]);
    expect(toggled(["blackpool", "leeds"], "blackpool")).toEqual(["leeds"]);
    expect(isNarrowed({ query: " ", kinds: ["tradesman"], towns: [], trades: [] })).toBe(false);
    expect(isNarrowed({ query: "", kinds: [], towns: ["leeds"], trades: [] })).toBe(true);
  });
});

describe("hundreds of people", () => {
  it("are searched in no time at all", () => {
    const towns = ["Blackpool", "Preston", "Leeds", "Manchester", "Liverpool", "Lancaster", "Bolton", "Wigan"];
    const many = peopleFrom(
      Array.from({ length: 600 }, (_, i) => tradesman({ id: `t${i}`, name: `Person ${i}`, businessName: `Business ${i}`, trades: [i % 2 ? "electrical" : "plumbing"], ...at(towns[i % towns.length], 53 + (i % 50) / 100, -3 + (i % 70) / 100) })),
      Array.from({ length: 400 }, (_, i) => job({ id: `j${i}`, name: `Customer ${i}`, town: towns[i % towns.length], category: i % 2 ? "electrical" : "plumbing" })),
    );
    const filter: PeopleFilter = { query: "blackpool electrician", kinds: ["tradesman", "customer"], towns: [], trades: [] };
    const started = performance.now();
    for (let i = 0; i < 20; i++) {
      matchPeople(many, filter);
      facetsOf(many, filter);
    }
    // Twenty keystrokes' worth, on a thousand people.
    expect(performance.now() - started).toBeLessThan(1500);
    expect(matchPeople(many, filter).every((p) => p.town === "Blackpool" && p.trades.includes("electrical"))).toBe(true);
  });
});
