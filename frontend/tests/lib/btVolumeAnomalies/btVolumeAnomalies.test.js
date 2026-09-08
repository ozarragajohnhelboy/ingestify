import { describe, expect, it } from "vitest";
import {
  buildBtVolumeAnomalyChart,
  buildGapSpans,
  buildGapSpansForAllNull,
  clipGapSpansToLabels,
  detectSuddenEdges,
} from "@/lib/btVolumeAnomalies.js";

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

  it("detects a sudden spike and keeps the stronger of close duplicates", () => {
    const points = [20, 22, 21, 120, 125, 24].map((value, index) => ({
      index,
      label: `t${index}`,
      value,
    }));
    const anomalies = detectSuddenEdges(points);
    expect(anomalies.some((a) => a.type === "spike")).toBe(true);
  });

  it("applies high-baseline spike thresholds", () => {
    const points = [400, 400, 400, 700, 400].map((value, index) => ({
      index,
      label: `t${index}`,
      value,
    }));
    const anomalies = detectSuddenEdges(points);
    expect(anomalies.some((a) => a.type === "spike" && a.baseline === 400)).toBe(true);
  });

  it("keeps the larger jump when two same-type edges are adjacent", () => {
    const points = [30, 30, 200, 210, 30].map((value, index) => ({
      index,
      label: `t${index}`,
      value,
    }));
    const anomalies = detectSuddenEdges(points);
    const spikes = anomalies.filter((a) => a.type === "spike");
    expect(spikes.length).toBeGreaterThanOrEqual(1);
    expect(spikes.some((a) => a.absChange >= 170)).toBe(true);
  });

  it("replaces an adjacent same-type anomaly when the later absChange is larger", () => {
    // Long quiet baseline so localNoise stays low; two rising edges within 2 bins.
    const values = [
      50, 50, 50, 50, 50, 50, 50, 50, 50, 50,
      120, 220,
      50, 50, 50, 50, 50, 50,
    ];
    const points = values.map((value, index) => ({
      index,
      label: `t${index}`,
      value,
    }));
    const anomalies = detectSuddenEdges(points);
    const spikes = anomalies.filter((a) => a.type === "spike");
    expect(spikes.some((a) => a.absChange === 100 && a.baseline === 120)).toBe(true);
    // First edge (50→120) should have been replaced by the stronger 120→220.
    expect(spikes.some((a) => a.baseline === 50 && a.nextLevel === 120)).toBe(false);
  });

  it("keeps the earlier anomaly when an adjacent same-type jump is weaker", () => {
    const values = [
      50, 50, 50, 50, 50, 50, 50, 50, 50, 50,
      200, 210,
      50, 50, 50, 50, 50, 50,
    ];
    const points = values.map((value, index) => ({
      index,
      label: `t${index}`,
      value,
    }));
    const anomalies = detectSuddenEdges(points);
    const spikes = anomalies.filter((a) => a.type === "spike");
    expect(spikes.some((a) => a.absChange === 150 && a.baseline === 50)).toBe(true);
    expect(spikes.filter((a) => a.type === "spike")).toHaveLength(1);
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
    expect(chart.data[0].label).toBe("06:00");
  });

  it("returns an empty anomaly payload for short series", () => {
    const chart = buildBtVolumeAnomalyChart(["06:00", "06:15"], [10, 12]);
    expect(chart.anomalies).toEqual([]);
    expect(chart.changeSegments).toEqual([]);
    expect(chart.data).toHaveLength(2);
  });

  it("flags flatline after volume with two consecutive zeros (PRN 2-bin concept)", () => {
    const chart = buildBtVolumeAnomalyChart(
      ["07:00", "07:15", "07:30", "07:45", "08:00", "08:15"],
      [40, 35, 38, 0, 0, 42],
    );
    const flats = chart.anomalies.filter((a) => a.type === "flatline");
    expect(flats.length).toBe(1);
    expect(flats[0].length).toBe(2);
    expect(chart.flatSegments).toHaveLength(1);
  });

  it("does not flag a single zero after volume as flatline", () => {
    const chart = buildBtVolumeAnomalyChart(
      ["07:00", "07:15", "07:30", "07:45", "08:00"],
      [40, 35, 38, 0, 42],
    );
    expect(chart.anomalies.some((a) => a.type === "flatline")).toBe(false);
  });

  it("builds mid-series and trailing gap spans", () => {
    const mid = buildGapSpans([
      { label: "a", count: 1 },
      { label: "b", count: null },
      { label: "c", count: 2 },
    ]);
    expect(mid).toEqual([{ x1: "a", x2: "c" }]);

    const trailing = buildGapSpans([
      { label: "a", count: 1 },
      { label: "b", count: null },
      { label: "c", count: null },
    ]);
    expect(trailing).toEqual([{ x1: "a", x2: "c" }]);
  });

  it("keeps back-to-back null runs as separate BT gap spans", () => {
    expect(buildGapSpans([
      { label: "1 AM", count: 10 },
      { label: "2 AM", count: null },
      { label: "3 AM", count: null },
      { label: "4 AM", count: 8 },
      { label: "5 AM", count: null },
      { label: "6 AM", count: null },
      { label: "7 AM", count: 12 },
    ])).toEqual([
      { x1: "1 AM", x2: "4 AM" },
      { x1: "4 AM", x2: "7 AM" },
    ]);
  });

  it("builds all-null multi-series gap spans", () => {
    expect(buildGapSpansForAllNull([{ label: "a", x: 1 }], [])).toEqual([]);
    const spans = buildGapSpansForAllNull(
      [
        { label: "a", cars: 1, bikes: 1 },
        { label: "b", cars: null, bikes: null },
        { label: "c", cars: 2, bikes: null },
        { label: "d", cars: null, bikes: null },
        { label: "e", cars: null, bikes: null },
      ],
      ["cars", "bikes"],
    );
    expect(spans).toEqual([
      { x1: "a", x2: "c" },
      { x1: "c", x2: "e" },
    ]);
  });

  it("drops gap bands that would extend the sliced From/To axis", () => {
    expect(
      clipGapSpansToLabels(
        [
          { x1: "6:00 AM", x2: "7:00 AM" },
          { x1: "7:15 AM", x2: "7:45 AM" },
          { x1: "8:15 AM", x2: "9:00 AM" },
        ],
        ["7:15 AM", "7:30 AM", "7:45 AM", "8:00 AM", "8:15 AM"],
      ),
    ).toEqual([{ x1: "7:15 AM", x2: "7:45 AM" }]);
  });
});
