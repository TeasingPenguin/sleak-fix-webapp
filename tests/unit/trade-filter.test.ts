import { describe, expect, it } from "vitest";
import { ALL_TRADES, isAll, readFilter, startingFilter, toggleAll, toggleTrade, writeFilter } from "@/lib/trade-filter";

describe("the trades ticked over the map", () => {
  it("start with a tradesman's own, or all of them for anybody with none", () => {
    expect(startingFilter(["roofing", "plumbing"])).toEqual(["plumbing", "roofing"]);
    expect(isAll(startingFilter([]))).toBe(true);
    expect(isAll(startingFilter(undefined))).toBe(true);
  });

  it("go on and off one at a time, and All ticks or unticks every one", () => {
    expect(toggleTrade(["roofing"], "plumbing")).toEqual(["plumbing", "roofing"]);
    expect(isAll(toggleTrade(ALL_TRADES, "roofing"))).toBe(false);
    expect(isAll(toggleTrade(toggleTrade(ALL_TRADES, "roofing"), "roofing"))).toBe(true);
    expect(toggleAll(["roofing"])).toEqual(ALL_TRADES);
    expect(toggleAll(ALL_TRADES)).toEqual([]);
  });

  it("come back as they were kept, and nonsense counts as nothing kept", () => {
    for (const filter of [ALL_TRADES, ["roofing"] as const, []]) expect(readFilter(writeFilter(filter))).toEqual(filter);
    expect(writeFilter(ALL_TRADES)).toBe("all");
    expect(readFilter(null)).toBeNull();
    expect(readFilter("made-up")).toBeNull();
    expect(readFilter("made-up,roofing")).toEqual(["roofing"]);
  });
});
