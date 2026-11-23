import { describe, expect, it } from "vitest";
import { adjustFlowPeriodRanges } from "../../src/lib/flowCompareCore.js";

const availableTimes = Array.from({ length: 48 }, (_, index) => 7 * 60 + index * 15);
const ranges = {
  AM: { from: 7 * 60, to: 10 * 60 },
  NOON: { from: 12 * 60 + 45, to: 14 * 60 + 45 },
  PM: { from: 15 * 60, to: 18 * 60 + 45 },
};

describe("adjustFlowPeriodRanges", () => {
  it("reflows Noon around a PM start moved earlier without overlapping periods", () => {
    const adjusted = adjustFlowPeriodRanges(ranges, "PM", "from", 12 * 60 + 45, availableTimes);

    expect(adjusted).toEqual({
      AM: { from: 7 * 60, to: 10 * 60 },
      NOON: { from: 10 * 60 + 15, to: 12 * 60 + 30 },
      PM: { from: 12 * 60 + 45, to: 18 * 60 + 45 },
    });
    expect(adjusted.AM.to).toBeLessThan(adjusted.NOON.from);
    expect(adjusted.NOON.to).toBeLessThan(adjusted.PM.from);
  });

  it("moves Noon From to the next available interval when AM To moves later", () => {
    const current = {
      ...ranges,
      AM: { from: 7 * 60, to: 9 * 60 + 45 },
      NOON: { from: 10 * 60, to: 13 * 60 + 45 },
      PM: { from: 14 * 60, to: 18 * 60 + 45 },
    };

    const adjusted = adjustFlowPeriodRanges(current, "AM", "to", 10 * 60, availableTimes);

    expect(adjusted.AM.to).toBe(10 * 60);
    expect(adjusted.NOON.from).toBe(10 * 60 + 15);
    expect(adjusted.NOON.to).toBe(13 * 60 + 45);
    expect(adjusted.PM.from).toBe(14 * 60);
  });
});
