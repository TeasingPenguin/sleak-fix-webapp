import { describe, expect, it } from "vitest";
import { matchesMedia, readMediaFilter } from "@/lib/media-filter";

describe("the photos switch", () => {
  it("shows jobs with photos, without, or all, and starts on all", () => {
    const withOne = { media: [{}] };
    const none = { media: [] };
    expect([matchesMedia(withOne, "with"), matchesMedia(none, "with")]).toEqual([true, false]);
    expect([matchesMedia(withOne, "without"), matchesMedia(none, "without")]).toEqual([false, true]);
    expect([matchesMedia(withOne, "all"), matchesMedia(none, "all")]).toEqual([true, true]);
    expect(readMediaFilter(null)).toBe("all");
    expect(readMediaFilter("nonsense")).toBe("all");
    expect(readMediaFilter("without")).toBe("without");
  });
});
