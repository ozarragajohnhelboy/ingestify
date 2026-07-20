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

  it("detects a sustained drop (not only V-shaped recovery)", () => {
    const points = [90, 90, 90, 15, 15, 15].map((value, index) => ({
      index,
      label: `t${index}`,
      value,
    }));
    const anomalies = detectSuddenEdges(points);
    expect(anomalies.some((a) => a.type === "drop" && a.baseline === 90 && a.nextLevel === 15)).toBe(true);
  });

  it("does not treat null gaps as fake zero spikes", () => {
    const chart = buildBtVolumeAnomalyChart(
      ["06:00", "06:15", "06:30", "06:45", "07:00"],
      [71, null, null, 28, 71],
    );
    const spikes = chart.anomalies.filter((a) => a.type === "spike");
    const drops = chart.anomalies.filter((a) => a.type === "drop");
    expect(spikes.some((a) => a.baseline === 28 && a.nextLevel === 71)).toBe(true);
    expect(drops.some((a) => a.baseline === 71 && a.nextLevel === 28)).toBe(false);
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

  it("flags flatline after volume with two consecutive zeros (PRN 2-bin concept)", () => {
    const chart = buildBtVolumeAnomalyChart(
      ["07:00", "07:15", "07:30", "07:45", "08:00", "08:15"],
      [40, 35, 38, 0, 0, 42],
    );
    const flats = chart.anomalies.filter((a) => a.type === "flatline");
    expect(flats.length).toBe(1);
    expect(flats[0].length).toBe(2);
  });

  it("does not flag a single zero after volume as flatline", () => {
    const chart = buildBtVolumeAnomalyChart(
      ["07:00", "07:15", "07:30", "07:45", "08:00"],
      [40, 35, 38, 0, 42],
    );
    expect(chart.anomalies.some((a) => a.type === "flatline")).toBe(false);
  });
});
