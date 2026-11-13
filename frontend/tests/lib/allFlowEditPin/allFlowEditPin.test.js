import { describe, expect, it } from "vitest";
import { editSourcesForPin, parseEditedCount, planPinSlotEdit } from "../../../src/lib/allFlowEditPin.js";
import { indexFlowCompareFiles } from "../../../src/lib/flowCompareCore.js";

const INTERVALS = ["5/5/2026 7:00", "5/5/2026 7:15"];

const tmcFile = (loc, type) => ({
  file_name: `26-120066 ${type}-${loc}`,
  intervals: INTERVALS,
  movements: ["NT"],
  series: { NT: { values: [3, 3] } },
});

const atrFile = (loc) => ({
  file_name: `26-770146 Class-${loc}`,
  loc_index: loc,
  intervals: INTERVALS,
  movements: ["NT"],
  series: { NT: { values: [100, 100] } },
  class_series: { NT: { FHWA2: { values: [60, 60] }, FHWA3: { values: [40, 40] } } },
});

const context = (overrides = {}) => {
  const scopedFiles = [tmcFile("001", "Cars"), tmcFile("001", "Trucks"), tmcFile("002", "Cars")];
  return {
    scopedFiles,
    scopedAtrFiles: [atrFile("a003"), atrFile("a004")],
    filesByLoc: indexFlowCompareFiles(scopedFiles),
    selectedTypes: ["Cars"],
    volumeOn: false,
    classes: [],
    atrIsTimeBasis: false,
    ...overrides,
  };
};

const edit = (code, raw) => ({ code, slotKey: "ST", raw, fromMin: 420, toMin: 435 });

describe("parseEditedCount", () => {
  it("accepts whole numbers only", () => {
    expect(parseEditedCount("1,234")).toBe(1234);
    expect(parseEditedCount(" 56 ")).toBe(56);
    expect(parseEditedCount("")).toBeNull();
    expect(parseEditedCount("null")).toBeNull();
    expect(parseEditedCount("-3")).toBeNull();
    expect(parseEditedCount("2.5")).toBeNull();
  });
});

describe("editSourcesForPin", () => {
  it.each(["001", "002"])("takes only the checked vehicle type for TMC loc %s", (code) => {
    const sources = editSourcesForPin({ ...context(), code });
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({ study: "tmc", loc: code, mode: "series" });
  });

  it("takes every checked vehicle type together", () => {
    const sources = editSourcesForPin({ ...context({ selectedTypes: ["Cars", "Trucks"] }), code: "001" });
    expect(sources).toHaveLength(2);
  });

  it.each(["a003", "a004"])("follows Volume for ATR %s", (code) => {
    const sources = editSourcesForPin({ ...context({ volumeOn: true }), code });
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({ study: "atr", loc: code, mode: "series", classKey: "" });
  });

  it("follows the checked classes for ATR when Volume is off", () => {
    const sources = editSourcesForPin({ ...context({ classes: ["FHWA2"] }), code: "a003" });
    expect(sources[0]).toMatchObject({ mode: "class", classKeys: ["FHWA2"] });
  });

  it("has no source for an ATR with neither Volume nor a class", () => {
    expect(editSourcesForPin({ ...context(), code: "a003" })).toEqual([]);
  });

  it("has no TMC source in an ATR time-basis study", () => {
    expect(editSourcesForPin({ ...context({ atrIsTimeBasis: true }), code: "001" })).toEqual([]);
  });
});

describe("planPinSlotEdit", () => {
  it("plans a TMC edit for the loc that was typed in", () => {
    const changes = planPinSlotEdit({ edit: edit("002", "10"), ...context() });
    expect(changes.every((change) => change.loc === "002")).toBe(true);
    expect(changes.reduce((acc, change) => acc + change.to, 0)).toBe(10);
  });

  it("plans an ATR class edit and ignores text that is not a number", () => {
    const atr = context({ classes: ["FHWA2"] });
    expect(planPinSlotEdit({ edit: edit("a004", "60"), ...atr }).length).toBeGreaterThan(0);
    expect(planPinSlotEdit({ edit: edit("a004", "abc"), ...atr })).toEqual([]);
  });
});
