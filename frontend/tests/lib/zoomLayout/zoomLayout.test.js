import { describe, expect, it } from "vitest";
import {
  CHART_BAR_LABEL_HIDDEN_PX,
  CHART_BAR_LABEL_PCT_ONLY_PX,
  chartBarLabelFits,
  chartBarLabelMode,
} from "@/lib/zoomLayout.js";

describe("chartBarLabelMode", () => {
  it("hides labels when the bar is too narrow for text", () => {
    expect(chartBarLabelMode(0)).toBe("hidden");
    expect(chartBarLabelMode(CHART_BAR_LABEL_HIDDEN_PX - 1)).toBe("hidden");
  });

  it("keeps labels when width is unknown (line/area points)", () => {
    expect(chartBarLabelMode(NaN)).toBe("full");
    expect(chartBarLabelMode(undefined)).toBe("full");
  });

  it("shows percentage only on medium bars", () => {
    expect(chartBarLabelMode(CHART_BAR_LABEL_HIDDEN_PX)).toBe("pct");
    expect(chartBarLabelMode(CHART_BAR_LABEL_PCT_ONLY_PX - 1)).toBe("pct");
  });

  it("shows count and percentage when the bar is wide enough", () => {
    expect(chartBarLabelMode(CHART_BAR_LABEL_PCT_ONLY_PX)).toBe("full");
    expect(chartBarLabelMode(80)).toBe("full");
  });
});

describe("chartBarLabelFits", () => {
  it("requires a finite width at or above the minimum", () => {
    expect(chartBarLabelFits(32)).toBe(true);
    expect(chartBarLabelFits(27)).toBe(false);
    expect(chartBarLabelFits(40, 48)).toBe(false);
    expect(chartBarLabelFits("36")).toBe(true);
    expect(chartBarLabelFits(undefined)).toBe(true);
  });
});
