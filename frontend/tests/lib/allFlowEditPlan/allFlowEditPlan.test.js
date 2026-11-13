import { describe, expect, it } from "vitest";
import { distributeTotal, planSlotEdit } from "../../../src/lib/allFlowEditPlan.js";

const INTERVALS = ["5/5/2026 7:00", "5/5/2026 7:15"];
const WINDOW = { fromMin: 420, toMin: 435 };

const tmcSource = (loc, series) => ({
  study: "tmc",
  loc,
  mode: "series",
  classKey: "car",
  file: {
    file_name: `26-120066 Cars-${loc}`,
    intervals: INTERVALS,
    movements: Object.keys(series),
    series: Object.fromEntries(Object.entries(series).map(([mv, values]) => [mv, { values }])),
  },
});

const atrFile = (loc) => ({
  file_name: `26-770146 Class-${loc}`,
  loc_index: loc,
  intervals: INTERVALS,
  movements: ["NT"],
  series: { NT: { values: [100, 100] } },
  class_series: { NT: { FHWA2: { values: [60, 60] }, FHWA3: { values: [40, 40] } } },
});

const atrSource = (loc, mode) => ({
  study: "atr",
  loc,
  file: atrFile(loc),
  mode,
  classKey: "",
  classKeys: ["FHWA2"],
});

const sumTo = (changes) => changes.reduce((acc, change) => acc + change.to, 0);

describe("distributeTotal", () => {
  it("keeps whole numbers that add up to the total", () => {
    const out = distributeTotal(10, [1, 1, 1]);
    expect(out.reduce((a, b) => a + b, 0)).toBe(10);
    expect(out).toEqual([4, 3, 3]);
  });

  it("spreads evenly when every weight is zero", () => {
    expect(distributeTotal(5, [0, 0])).toEqual([3, 2]);
  });

  it("can take a total of zero", () => {
    expect(distributeTotal(0, [4, 6])).toEqual([0, 0]);
  });
});

describe("planSlotEdit on TMC", () => {
  it.each(["001", "002"])("scales a period total across the cells of loc %s", (loc) => {
    const source = tmcSource(loc, { NL: [1, 1], NT: [3, 3], NR: [1, 1] });
    const changes = planSlotEdit({ sources: [source], slotKey: "ST", window: WINDOW, target: 20 });
    expect(changes).toHaveLength(6);
    expect(sumTo(changes)).toBe(20);
    expect(changes.every((change) => change.loc === loc && change.study === "tmc")).toBe(true);
    const through = changes.filter((change) => change.movement === "NT");
    expect(through.map((change) => change.to)).toEqual([6, 6]);
  });

  it("edits one interval only when the window is a single clock time", () => {
    const source = tmcSource("001", { NL: [1, 1], NT: [3, 3], NR: [1, 1] });
    const changes = planSlotEdit({
      sources: [source], slotKey: "ST", window: { fromMin: 420, toMin: 420 }, target: 10,
    });
    expect(changes.map((change) => change.interval)).toEqual(Array(3).fill("5/5/2026 7:00"));
    expect(sumTo(changes)).toBe(10);
  });

  it("puts a total on Through when the slot is all zero", () => {
    const source = tmcSource("003", { NL: [0, 0], NT: [0, 0], NR: [0, 0] });
    const changes = planSlotEdit({ sources: [source], slotKey: "ST", window: WINDOW, target: 4 });
    expect(changes.every((change) => change.movement === "NT")).toBe(true);
    expect(sumTo(changes)).toBe(4);
  });

  it("returns nothing for the same total, a bad total, or no cells", () => {
    const source = tmcSource("001", { NT: [3, 3] });
    expect(planSlotEdit({ sources: [source], slotKey: "ST", window: WINDOW, target: 6 })).toEqual([]);
    expect(planSlotEdit({ sources: [source], slotKey: "ST", window: WINDOW, target: -1 })).toEqual([]);
    expect(planSlotEdit({ sources: [source], slotKey: "ST", window: WINDOW, target: 1.5 })).toEqual([]);
    expect(planSlotEdit({ sources: [source], slotKey: "NL", window: WINDOW, target: 9 })).toEqual([]);
  });

  it("leaves intervals with a repeated label alone", () => {
    const source = tmcSource("001", { NT: [3, 3] });
    source.file.intervals = ["7:00", "7:00"];
    expect(planSlotEdit({ sources: [source], slotKey: "ST", window: WINDOW, target: 10 })).toEqual([]);
  });
});

describe("planSlotEdit on ATR", () => {
  it.each(["a003", "a004"])("volume edit scales the class buckets of %s", (loc) => {
    const changes = planSlotEdit({
      sources: [atrSource(loc, "series")], slotKey: "ST", window: WINDOW, target: 400,
    });
    const volume = changes.filter((change) => change.classKey === "");
    expect(volume.map((change) => change.to)).toEqual([200, 200]);
    const fhwa2 = changes.filter((change) => change.classKey === "FHWA2");
    const fhwa3 = changes.filter((change) => change.classKey === "FHWA3");
    expect(fhwa2.map((change) => change.to)).toEqual([120, 120]);
    expect(fhwa3.map((change) => change.to)).toEqual([80, 80]);
  });

  it.each(["a003", "a004"])("class edit moves the volume of %s by the same delta", (loc) => {
    const changes = planSlotEdit({
      sources: [atrSource(loc, "class")], slotKey: "ST", window: WINDOW, target: 60,
    });
    expect(changes.filter((change) => change.classKey === "FHWA2").map((change) => change.to)).toEqual([30, 30]);
    expect(changes.some((change) => change.classKey === "FHWA3")).toBe(false);
    expect(changes.filter((change) => change.classKey === "").map((change) => change.to)).toEqual([70, 70]);
  });

  it("never sends a volume below zero", () => {
    const source = atrSource("a003", "class");
    source.file.series.NT.values = [10, 10];
    const changes = planSlotEdit({ sources: [source], slotKey: "ST", window: WINDOW, target: 0 });
    expect(changes.filter((change) => change.classKey === "").map((change) => change.to)).toEqual([0, 0]);
  });
});
