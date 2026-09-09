import { describe, expect, it } from "vitest";
import {
  estimatePeakLabelWidth,
  isPeakClassSlot,
  placePeakClassChartLabel,
} from "@/lib/peakClassChartLabel.js";

describe("isPeakClassSlot", () => {
  it("treats string and number slot ids as the same peak", () => {
    expect(isPeakClassSlot("0", 0)).toBe(true);
    expect(isPeakClassSlot(12, "12")).toBe(true);
    expect(isPeakClassSlot(7, 8)).toBe(false);
    expect(isPeakClassSlot(null, 0)).toBe(false);
  });
});

describe("placePeakClassChartLabel", () => {
  it("left-aligns a midnight peak so FHWA9 peak is not clipped", () => {
    const pos = placePeakClassChartLabel(
      { x: 18, y: 8, width: 0, height: 240 },
      { labelWidth: estimatePeakLabelWidth("FHWA9 peak") },
    );
    expect(pos.textAnchor).toBe("start");
    expect(pos.x).toBeGreaterThan(18);
  });

  it("keeps the name below the top clip when the peak is near Y max", () => {
    const pos = placePeakClassChartLabel({ x: 220, y: 4, width: 0, height: 240 });
    expect(pos.valueY).toBeGreaterThan(4);
    expect(pos.nameY).toBeGreaterThan(pos.valueY);
  });

  it("sits to the right of the peak marker so the count is not on the dot", () => {
    const pos = placePeakClassChartLabel(
      { x: 240, y: 8, width: 0, height: 240 },
      { labelWidth: estimatePeakLabelWidth("FHWA2 peak") },
    );
    expect(pos.textAnchor).toBe("start");
    expect(pos.x).toBeGreaterThan(240);
  });
});
