import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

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
});
