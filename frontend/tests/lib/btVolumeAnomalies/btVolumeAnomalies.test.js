import { describe, expect, it } from "vitest";
import { buildBtVolumeAnomalyChart, detectSuddenEdges } from "@/lib/btVolumeAnomalies.js";

describe("btVolumeAnomalies", () => {
  it("detects a sudden drop between consecutive intervals", () => {
    const points = [50, 55, 52, 50, 10, 48, 45].map((value, index) => ({
      index,
      label: `t${index}`,
      value,
    }));
    const anomalies = detectSuddenEdges(points);
    expect(anomalies.some((a) => a.type === "drop")).toBe(true);
  });

  it("builds chart rows and overlay keys from BT interval data", () => {
    const chart = buildBtVolumeAnomalyChart(
      ["01/01/2024 06:00", "01/01/2024 06:15", "01/01/2024 06:30", "01/01/2024 06:45"],
      [12, 14, null, 3],
    );
    expect(chart.data).toHaveLength(4);
    expect(chart.data[2].count).toBeNull();
    expect(chart.gapSpans.length).toBeGreaterThan(0);
  });
});
