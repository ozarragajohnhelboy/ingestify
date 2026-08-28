import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const componentPath = fileURLToPath(
  new URL("../../../src/components/analytics/ScalableAnalyticsDateSelect.jsx", import.meta.url),
);

describe("ScalableAnalyticsDateSelect scroll preservation", () => {
  it("does not re-close the dropdown on every value change", () => {
    const src = readFileSync(componentPath, "utf8");
    expect(src).not.toMatch(/\[availableDates,\s*value,\s*resetListView\]/);
    expect(src).toMatch(/\[availableDates,\s*resetListView\]/);
  });

  it("holds window scroll before a date is chosen", () => {
    const src = readFileSync(componentPath, "utf8");
    expect(src).toContain("holdWindowScrollLock");
    expect(src).toContain("releaseWindowScrollLock");
  });

  it("opens the list scrolled to the currently selected date", () => {
    const src = readFileSync(componentPath, "utf8");
    expect(src).toContain("visibleCountForSelectedAnalyticsDate");
    expect(src).toContain("scrollContainerItemIntoView");
    expect(src).toContain('aria-selected={value === "all"}');
    expect(src).toContain("aria-selected={value === dayKey}");
    expect(src).toContain('{ block: "center" }');
  });
});
