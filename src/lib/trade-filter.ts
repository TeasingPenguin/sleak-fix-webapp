import { CATEGORIES, CATEGORY_IDS, type CategoryId } from "./categories";

/** Which trades' jobs are shown: the ones ticked. Every trade ticked is the same as "All". */
export type TradeFilter = readonly CategoryId[];

export const ALL_TRADES: TradeFilter = CATEGORY_IDS;

const inOrder = (ids: readonly string[]): TradeFilter => CATEGORY_IDS.filter((id) => ids.includes(id));

export const isAll = (filter: TradeFilter): boolean => filter.length === CATEGORY_IDS.length;

/** What somebody starts with: their own trades, or all of them when they have none. */
export const startingFilter = (mine: readonly CategoryId[] | undefined): TradeFilter => (mine && mine.length > 0 ? inOrder(mine) : ALL_TRADES);

export const toggleTrade = (filter: TradeFilter, id: CategoryId): TradeFilter => inOrder(filter.includes(id) ? filter.filter((f) => f !== id) : [...filter, id]);

/** All ticks every trade. Pressed again it unticks them, which is the quick way to pick out one or two. */
export const toggleAll = (filter: TradeFilter): TradeFilter => (isAll(filter) ? [] : ALL_TRADES);

/** What is ticked, in as few words as will do. */
export function filterWords(filter: TradeFilter): string {
  if (isAll(filter)) return "All";
  if (filter.length === 0) return "None";
  return filter.length === 1 ? CATEGORIES[filter[0]].short : `${filter.length} selected`;
}

/** "all" is kept as a word, so it still means everything if a trade is added later. */
export const writeFilter = (filter: TradeFilter): string => (isAll(filter) ? "all" : filter.join(","));

/** What was kept, or null when there is nothing usable. Blank is a choice too: none of them. */
export function readFilter(kept: string | null): TradeFilter | null {
  if (kept === null) return null;
  if (kept === "all") return ALL_TRADES;
  const known = inOrder(kept.split(","));
  return known.length > 0 || kept === "" ? known : null;
}
