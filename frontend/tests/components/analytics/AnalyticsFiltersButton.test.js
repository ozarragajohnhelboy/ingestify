import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { analyticsFilterActiveCount } from "../../../src/components/analytics/AnalyticsFiltersButton.jsx";

const componentPath = fileURLToPath(
  new URL("../../../src/components/analytics/AnalyticsFiltersButton.jsx", import.meta.url),
);

describe("AnalyticsDateAndDayFilters layout", () => {
  it("renders Date, Day of Week, then Interval filters", () => {
    const src = readFileSync(componentPath, "utf8");
    const block = src.slice(src.indexOf("export function AnalyticsDateAndDayFilters"));
    const dateIdx = block.indexOf("<AnalyticsDateFilterField");
    const dayIdx = block.indexOf("<AnalyticsDayOfWeekFilterField");
    const intervalIdx = block.indexOf("<AnalyticsIntervalFilterField");

    expect(dateIdx).toBeGreaterThan(-1);
    expect(dayIdx).toBeGreaterThan(dateIdx);
    expect(intervalIdx).toBeGreaterThan(dayIdx);
  });

  it("labels the filter toolbar button Date Filters", () => {
    const src = readFileSync(componentPath, "utf8");
    expect(src).toContain("ANALYTICS_FILTERS_BUTTON_LABEL");
    expect(src).toContain("<span>{ANALYTICS_FILTERS_BUTTON_LABEL}</span>");
  });

  it("keeps filter fields mounted while the popover is hidden", () => {
    const src = readFileSync(componentPath, "utf8");
    const block = src.slice(src.indexOf("export function AnalyticsFiltersMenu"));
    expect(block).toContain('open ? "" : "hidden pointer-events-none"');
    expect(block).not.toContain("{open ? (");
  });
});

describe("analyticsFilterActiveCount", () => {
  it("counts date, weekday, and interval filters independently", () => {
    expect(analyticsFilterActiveCount("all", [0, 1, 2, 3, 4, 5, 6], null, "15m", 15)).toBe(0);
    expect(analyticsFilterActiveCount("2024-03-15", [0, 1, 2, 3, 4, 5, 6], null, "15m", 15)).toBe(1);
    expect(analyticsFilterActiveCount("all", [1, 2, 3], null, "15m", 15)).toBe(1);
    expect(analyticsFilterActiveCount("all", [0, 1, 2, 3, 4, 5, 6], null, "1h", 15)).toBe(1);
  });

  it("treats unselect-all weekdays as an active filter when dates exist", () => {
    expect(analyticsFilterActiveCount(
      "all",
      [],
      ["2024-03-15", "2024-03-16"],
      "15m",
      15,
    )).toBe(1);
  });
});
