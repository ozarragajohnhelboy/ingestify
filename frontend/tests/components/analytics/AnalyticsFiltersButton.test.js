import { describe, expect, it } from "vitest";
import { analyticsFilterActiveCount } from "../../../src/components/analytics/AnalyticsFiltersButton.jsx";

describe("analyticsFilterActiveCount", () => {
  it("counts date, weekday, and interval filters independently", () => {
    expect(analyticsFilterActiveCount("all", [0, 1, 2, 3, 4, 5, 6], null, "15m", 15)).toBe(0);
    expect(analyticsFilterActiveCount("2024-03-15", [0, 1, 2, 3, 4, 5, 6], null, "15m", 15)).toBe(1);
    expect(analyticsFilterActiveCount("all", [1, 2, 3], null, "15m", 15)).toBe(1);
    expect(analyticsFilterActiveCount("all", [0, 1, 2, 3, 4, 5, 6], null, "1h", 15)).toBe(1);
  });

  it("does not double-count weekday when a specific date is scoped", () => {
    expect(analyticsFilterActiveCount(
      "2024-03-15",
      [5],
      ["2024-03-15", "2024-03-16"],
      "15m",
      15,
    )).toBe(1);
  });
});
