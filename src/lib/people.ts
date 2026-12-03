import { CATEGORIES, CATEGORY_IDS, type CategoryId } from "./categories";
import type { AdminJob, TradesmanDTO } from "./types";

/**
 * Finding somebody among hundreds: the admin's tradesmen and customers as one
 * list that can be searched and narrowed.
 *
 * A search is words, and every word has to be found somewhere in what is
 * known about a person: their name, their town, their trade. So "blackpool"
 * finds everybody in Blackpool, "electrician" finds every electrician in the
 * country, and "blackpool electrician" finds only the ones who are both.
 * Ticked towns and trades narrow it in the same way, and the count beside
 * each one says how many it would leave.
 *
 * Nothing here talks to the server: it works on what the admin's screen has
 * already been sent, so the list can follow every letter typed.
 */

export type PersonKind = "tradesman" | "customer";

export type Person = {
  /** `t:<id>` or `c:<id>`: unique across both kinds. */
  key: string;
  kind: PersonKind;
  /** The tradesman's id. For a customer, the id of the job they sent: that is how a customer is known here. */
  id: string;
  /** The business, for a tradesman who has one. Otherwise the person. */
  name: string;
  /** A second line to tell two apart: who runs the business and what they do, or which job. */
  detail: string;
  /** The town to show beside them. */
  town: string;
  /** Every town they can be found under. A tradesman's listing and postcode can be in different ones. */
  towns: string[];
  trades: CategoryId[];
  lat: number | null;
  lng: number | null;
  photoUrl: string | null;
  /** False for a tradesman who has been switched off. */
  active: boolean;
  /** Everything they can be found by, in lower case. */
  text: string;
};

/** What somebody looking for a trade actually types, which is rarely its name on the form. */
const TRADE_WORDS: Record<CategoryId, string> = {
  plumbing: "plumber plumbers",
  electrical: "electrician electricians electrics electric sparky",
  heating: "heating engineer gas engineer boiler boilers",
  roofing: "roofer roofers gutters guttering",
  painting: "painter painters decorator decorators decorating",
  plastering: "plasterer plasterers rendering",
  joinery: "joiner joiners carpenter carpenters carpentry",
  tiling: "tiler tilers bathroom fitter bathrooms",
  flooring: "floor fitter floors carpet",
  garden: "gardener gardeners fencer landscaper landscaping fencing gardens",
  cleaning: "cleaner cleaners jet washing pressure washing",
  handyman: "handy man odd jobs",
  other: "",
};

const tradeText = (trades: CategoryId[]) => trades.map((id) => `${CATEGORIES[id].label} ${CATEGORIES[id].short} ${TRADE_WORDS[id]}`).join(" ");

/** Lower case, and without the marks and punctuation people leave out when they type: "O'Neill's" is found by "oneills". */
export function plain(text: string): string {
  const lower = text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
  const bare = lower.replace(/['’.&-]/g, "");
  return bare === lower ? lower : `${lower} ${bare}`;
}

/** Two spellings of a town are the same town. */
export const townKey = (town: string) => town.trim().toLowerCase();

export function tradesmanPerson(t: TradesmanDTO): Person {
  const name = t.businessName || t.name;
  const trades = t.trades.map((id) => CATEGORIES[id].short).join(", ");
  return {
    key: `t:${t.id}`,
    kind: "tradesman",
    id: t.id,
    name,
    detail: [t.businessName ? t.name : "", trades].filter(Boolean).join(" · "),
    town: t.town,
    towns: t.towns,
    trades: t.trades,
    lat: t.where?.lat ?? null,
    lng: t.where?.lng ?? null,
    photoUrl: t.photoUrl,
    active: t.active,
    text: plain([t.name, t.businessName, t.phone, t.email, t.basePostcode, t.baseLabel, ...t.towns, tradeText(t.trades), ...t.links.map((l) => l.name)].join(" ")),
  };
}

export function customerPerson(job: AdminJob): Person {
  return {
    key: `c:${job.id}`,
    kind: "customer",
    id: job.id,
    name: job.customer.name || "Customer with no name",
    detail: `${job.ref} · ${job.title}`,
    town: job.town,
    towns: job.town ? [job.town] : [],
    trades: [job.category],
    lat: job.lat,
    lng: job.lng,
    photoUrl: null,
    active: true,
    text: plain([job.customer.name, job.customer.phone, job.customer.email, job.postcode, job.outcode, job.town, job.areaLabel, job.addressLine, job.ref, job.title, tradeText([job.category])].join(" ")),
  };
}

/** Everybody the admin could be looking for. A job that has been archived is over, and its customer is left out. */
export function peopleFrom(tradesmen: TradesmanDTO[], jobs: AdminJob[]): Person[] {
  return [...tradesmen.map(tradesmanPerson), ...jobs.filter((job) => job.status !== "archived").map(customerPerson)];
}

export type PeopleFilter = {
  query: string;
  /** Which of the two to show. Empty shows neither. */
  kinds: PersonKind[];
  /** Ticked towns, as `townKey`s. None ticked means every town. */
  towns: string[];
  trades: CategoryId[];
};

export const isNarrowed = (filter: PeopleFilter) => filter.query.trim() !== "" || filter.towns.length > 0 || filter.trades.length > 0;

const wordsOf = (query: string) => plain(query).split(/\s+/).filter(Boolean);

function passes(person: Person, filter: PeopleFilter, words: string[], leaveOut?: "towns" | "trades" | "kinds"): boolean {
  if (leaveOut !== "kinds" && !filter.kinds.includes(person.kind)) return false;
  if (leaveOut !== "towns" && filter.towns.length > 0 && !person.towns.some((town) => filter.towns.includes(townKey(town)))) return false;
  if (leaveOut !== "trades" && filter.trades.length > 0 && !person.trades.some((trade) => filter.trades.includes(trade))) return false;
  return words.every((word) => person.text.includes(word));
}

const byName = (a: Person, b: Person) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, "en-GB", { sensitivity: "base" }) || a.detail.localeCompare(b.detail, "en-GB");

/** Everybody who fits: tradesmen first, each lot in order of name, anyone switched off last. */
export function matchPeople(people: Person[], filter: PeopleFilter): Person[] {
  const words = wordsOf(filter.query);
  const found = people.filter((person) => passes(person, filter, words));
  return [...found.filter((p) => p.kind === "tradesman").sort(byName), ...found.filter((p) => p.kind === "customer").sort(byName)];
}

export type Facets = {
  /** How many of each kind fit everything else that is set. */
  kinds: Record<PersonKind, number>;
  /** Every town that could be ticked, most people first, with how many ticking it would show. */
  towns: { key: string; name: string; count: number; on: boolean }[];
  trades: { id: CategoryId; count: number; on: boolean }[];
};

/**
 * What could be ticked next, and how many people each would show. Each count
 * is worked out with its own kind of tick left out, so ticking Blackpool
 * doesn't make every other town read nought: it says what ticking that one
 * as well would add.
 */
export function facetsOf(people: Person[], filter: PeopleFilter): Facets {
  const words = wordsOf(filter.query);
  const kinds: Record<PersonKind, number> = { tradesman: 0, customer: 0 };
  const towns = new Map<string, { name: string; count: number }>();
  const trades = new Map<CategoryId, number>();

  for (const person of people) {
    if (passes(person, filter, words, "kinds")) kinds[person.kind]++;
    if (passes(person, filter, words, "towns")) {
      for (const key of new Set(person.towns.map(townKey))) {
        const name = person.towns.find((town) => townKey(town) === key) ?? key;
        const seen = towns.get(key);
        if (seen) seen.count++;
        else towns.set(key, { name: name.trim(), count: 1 });
      }
    }
    if (passes(person, filter, words, "trades")) for (const trade of new Set(person.trades)) trades.set(trade, (trades.get(trade) ?? 0) + 1);
  }
  // A ticked town stays in the list even when nothing else set leaves anybody in it, so it can be unticked.
  for (const key of filter.towns) {
    if (towns.has(key)) continue;
    const name = people.flatMap((p) => p.towns).find((town) => townKey(town) === key);
    towns.set(key, { name: name?.trim() ?? key, count: 0 });
  }

  return {
    kinds,
    towns: [...towns.entries()]
      .map(([key, value]) => ({ key, name: value.name, count: value.count, on: filter.towns.includes(key) }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "en-GB")),
    trades: CATEGORY_IDS.filter((id) => trades.has(id) || filter.trades.includes(id)).map((id) => ({ id, count: trades.get(id) ?? 0, on: filter.trades.includes(id) })),
  };
}

/** Adds something to a list of ticks, or takes it out if it was there. */
export function toggled<T>(list: T[], item: T): T[] {
  return list.includes(item) ? list.filter((other) => other !== item) : [...list, item];
}
