import { describe, expect, it } from "vitest";
import {
  BT_ANALYTICS_VISUAL,
  buildBtAnalyticsVisualTabs,
  buildBtResultTabs,
  defaultBtAnalyticsVisualTab,
} from "@/lib/btAnalyticsTabs.js";

describe("btAnalyticsTabs", () => {
  it("builds chart tabs then Data Quality last", () => {
    expect(buildBtAnalyticsVisualTabs({ dataVisualEnabled: true, dbCheckEnabled: true }).map((t) => t.id)).toEqual([
      BT_ANALYTICS_VISUAL.HEATMAP,
      BT_ANALYTICS_VISUAL.PEAK,
      BT_ANALYTICS_VISUAL.LINE,
      BT_ANALYTICS_VISUAL.QUALITY,
    ]);
  });

  it("shows issue badge on Data Quality tab", () => {
    const tabs = buildBtAnalyticsVisualTabs({ issueCount: 4 });
    const quality = tabs.find((t) => t.id === BT_ANALYTICS_VISUAL.QUALITY);
    expect(quality?.label).toBe("Data Quality");
    expect(quality?.badge).toBe(4);
  });

  it("omits Data Quality when disabled and defaults with no options", () => {
    expect(buildBtAnalyticsVisualTabs({ dataVisualEnabled: true, dbCheckEnabled: false }).map((t) => t.id)).toEqual([
      BT_ANALYTICS_VISUAL.HEATMAP,
      BT_ANALYTICS_VISUAL.PEAK,
      BT_ANALYTICS_VISUAL.LINE,
    ]);
    expect(buildBtAnalyticsVisualTabs().some((t) => t.id === BT_ANALYTICS_VISUAL.QUALITY)).toBe(true);
    expect(defaultBtAnalyticsVisualTab()).toBe(BT_ANALYTICS_VISUAL.HEATMAP);
  });

  it("omits chart tabs when data visual is disabled", () => {
    const tabs = buildBtAnalyticsVisualTabs({ dataVisualEnabled: false, dbCheckEnabled: true });
    expect(tabs).toEqual([{ id: BT_ANALYTICS_VISUAL.QUALITY, label: "Data Quality", badge: null }]);
  });

  it("defaults to heatmap when charts are enabled", () => {
    expect(defaultBtAnalyticsVisualTab({ dataVisualEnabled: true })).toBe(BT_ANALYTICS_VISUAL.HEATMAP);
    expect(defaultBtAnalyticsVisualTab({ dataVisualEnabled: false })).toBe(BT_ANALYTICS_VISUAL.QUALITY);
  });

  it("builds File Results + Analytics top-level tabs", () => {
    expect(buildBtResultTabs({ showAnalytics: false }).map((t) => t.id)).toEqual(["results", "analytics"]);
    expect(buildBtResultTabs({ showAnalytics: false })[1].disabled).toBe(true);
    expect(buildBtResultTabs({ showAnalytics: true }).map((t) => t.label)).toEqual([
      "File Results",
      "Analytics",
    ]);
    expect(buildBtResultTabs({ showAnalytics: true })[1].disabled).toBe(false);
  });
});
