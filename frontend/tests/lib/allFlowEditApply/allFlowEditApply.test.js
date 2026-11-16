// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { applyAllFlowEdits, atrEditsByLocation, tmcEditClassKey, tmcEditsByObjectName } from "../../../src/lib/allFlowEditApply.js";
import {
  editCount,
  mergeEdits,
  readStoredEdits,
  writeStoredEdits,
} from "../../../src/lib/allFlowEditCache.js";
import { planSlotEdit } from "../../../src/lib/allFlowEditPlan.js";
import { atrFileForClasses } from "../../../src/lib/atrClassGroups.js";
import { startSlotValues } from "../../../src/lib/flowCompareCore.js";

const INTERVALS = ["5/5/2026 7:00", "5/5/2026 7:15"];
const WINDOW = { fromMin: 420, toMin: 435 };

const tmcFile = (loc, type = "Cars") => ({
  file_name: `26-120066 ${type}-${loc}`,
  intervals: INTERVALS,
  movements: ["NL", "NT", "NR"],
  series: { NL: { values: [1, 1] }, NT: { values: [3, 3] }, NR: { values: [1, 1] } },
});

const atrFile = (loc) => ({
  file_name: `26-770146 Class-${loc}`,
  loc_index: loc,
  intervals: INTERVALS,
  movements: ["NT"],
  series: { NT: { values: [100, 100] } },
  class_series: { NT: { FHWA2: { values: [60, 60] }, FHWA3: { values: [40, 40] } } },
});

const tmcSource = (file, loc) => ({
  study: "tmc", loc, file, mode: "series", classKey: tmcEditClassKey(file),
});

describe("applyAllFlowEdits", () => {
  it("returns the same array when there is nothing to apply", () => {
    const files = [tmcFile("001")];
    expect(applyAllFlowEdits(files, {})).toBe(files);
    const other = mergeEdits({}, [
      { study: "tmc", loc: "009", interval: INTERVALS[0], movement: "NT", classKey: "car", from: 3, to: 9 },
    ]);
    expect(applyAllFlowEdits(files, other)).toBe(files);
  });

  it.each(["001", "014"])("edits loc %s and leaves its neighbours and the raw file alone", (loc) => {
    const files = [tmcFile(loc), tmcFile("099"), tmcFile(loc, "Trucks")];
    files.countDates = ["5/5/2026"];
    const changes = planSlotEdit({
      sources: [tmcSource(files[0], loc)], slotKey: "ST", window: WINDOW, target: 20,
    });
    const edited = applyAllFlowEdits(files, mergeEdits({}, changes));
    expect(startSlotValues(edited[0], 420, 435).ST).toBe("20");
    expect(startSlotValues(edited[1], 420, 435).ST).toBe("10");
    expect(startSlotValues(edited[2], 420, 435).ST).toBe("10");
    expect(startSlotValues(files[0], 420, 435).ST).toBe("10");
    expect(edited.countDates).toEqual(["5/5/2026"]);
  });

  it("restores the raw count when the edit is typed back", () => {
    const file = tmcFile("001");
    const up = planSlotEdit({ sources: [tmcSource(file, "001")], slotKey: "ST", window: WINDOW, target: 20 });
    const cache = mergeEdits({}, up);
    const edited = applyAllFlowEdits([file], cache)[0];
    const back = planSlotEdit({ sources: [tmcSource(edited, "001")], slotKey: "ST", window: WINDOW, target: 10 });
    expect(editCount(mergeEdits(cache, back))).toBe(0);
  });

  it.each(["a003", "a004"])("keeps ATR class and volume together for %s", (loc) => {
    const file = atrFile(loc);
    const source = { study: "atr", loc, file, mode: "class", classKeys: ["FHWA2"] };
    const cache = mergeEdits({}, planSlotEdit({ sources: [source], slotKey: "ST", window: WINDOW, target: 60 }));
    const edited = applyAllFlowEdits([file], cache)[0];
    expect(edited.class_series.NT.FHWA2.values).toEqual([30, 30]);
    expect(edited.class_series.NT.FHWA3.values).toEqual([40, 40]);
    expect(edited.series.NT.values).toEqual([70, 70]);
    expect(file.series.NT.values).toEqual([100, 100]);
    expect(startSlotValues(atrFileForClasses(edited, ["FHWA2"]), 420, 435).ST).toBe("60");
  });

  it("shows an ATR volume edit in the volume view and in every class", () => {
    const file = atrFile("a003");
    const source = { study: "atr", loc: "a003", file, mode: "series", classKey: "" };
    const cache = mergeEdits({}, planSlotEdit({ sources: [source], slotKey: "ST", window: WINDOW, target: 400 }));
    const edited = applyAllFlowEdits([file], cache)[0];
    expect(startSlotValues(edited, 420, 435).ST).toBe("400");
    expect(startSlotValues(atrFileForClasses(edited, ["FHWA2", "FHWA3"]), 420, 435).ST).toBe("400");
  });

  it("applies an ATR volume Totals edit when the file loc_index is the DB 001", () => {
    const file = {
      file_name: "26-770145 Volume-001",
      loc_index: "001",
      location_id: "001",
      source: "alg_report",
      intervals: INTERVALS,
      movements: ["NT", "ST"],
      series: { NT: { values: [10, 10] }, ST: { values: [5, 5] } },
    };
    const cache = mergeEdits({}, [{
      study: "atr", loc: "a001", movement: "NT", classKey: "", interval: INTERVALS[0], from: 10, to: 40,
    }]);
    const edited = applyAllFlowEdits([file], cache)[0];
    expect(edited.series.NT.values).toEqual([40, 10]);
    expect(startSlotValues(edited, 420, 435).ST).toBe("50");
  });
});

describe("edit cache storage", () => {
  it("round trips through sessionStorage per project", () => {
    const cache = mergeEdits({}, [
      { study: "tmc", loc: "001", interval: INTERVALS[0], movement: "NT", classKey: "car", from: 3, to: 9 },
    ]);
    writeStoredEdits("26-120066", cache);
    expect(readStoredEdits("26-120066")).toEqual(cache);
    expect(readStoredEdits("26-999999")).toEqual({});
    writeStoredEdits("26-120066", {});
    expect(readStoredEdits("26-120066")).toEqual({});
  });

  it("reads bad stored data as empty", () => {
    sessionStorage.setItem("bt-allflow-edits:26-1", "{not json");
    expect(readStoredEdits("26-1")).toEqual({});
    sessionStorage.setItem("bt-allflow-edits:26-2", JSON.stringify({ version: 1, entries: [{ study: "tmc" }] }));
    expect(readStoredEdits("26-2")).toEqual({});
  });
});

describe("tmcEditsByObjectName", () => {
  const upload = (loc, type = "Cars") => ({
    ...tmcFile(loc, type),
    object_name: `Flowed/CSV/26-120066 ${type}-${loc}.csv`,
  });

  it("returns nothing without edits", () => {
    expect(tmcEditsByObjectName([upload("001")], {})).toEqual({});
  });

  it.each([["001", "014"], ["003", "027"]])(
    "gives each uploaded file only its own edited cells (locs %s and %s)",
    (first, second) => {
      const files = [upload(first), upload(second), upload(first, "Trucks"), { ...atrFile("a001"), object_name: "atr" }];
      const cache = mergeEdits({}, [
        { study: "tmc", loc: first, interval: INTERVALS[0], movement: "NT", classKey: "car", from: 3, to: 9 },
        { study: "tmc", loc: second, interval: INTERVALS[1], movement: "NL", classKey: "car", from: 1, to: 4 },
        { study: "atr", loc: "a001", interval: INTERVALS[0], movement: "NT", classKey: "", from: 100, to: 120 },
      ]);
      expect(tmcEditsByObjectName(files, cache)).toEqual({
        [`Flowed/CSV/26-120066 Cars-${first}.csv`]: [{ interval: INTERVALS[0], movement: "NT", value: 9 }],
        [`Flowed/CSV/26-120066 Cars-${second}.csv`]: [{ interval: INTERVALS[1], movement: "NL", value: 4 }],
      });
    },
  );
});

describe("atrEditsByLocation", () => {
  const locationId = (loc) => String(loc).replace(/^a/i, "").padStart(3, "0");
  const atrAt = (loc) => ({ ...atrFile(loc), location_id: locationId(loc) });

  it("returns nothing without edits", () => {
    expect(atrEditsByLocation([atrAt("a001")], {})).toEqual({});
  });

  it.each([["a001", "a003"], ["a002", "a014"]])(
    "gives each location only its volume and class edits (locs %s and %s)",
    (first, second) => {
      const files = [atrAt(first), atrAt(second), tmcFile("001")];
      const cache = mergeEdits({}, [
        { study: "atr", loc: first, interval: INTERVALS[0], movement: "NT", classKey: "", from: 100, to: 120 },
        { study: "atr", loc: first, interval: INTERVALS[0], movement: "NT", classKey: "FHWA2", from: 60, to: 80 },
        { study: "atr", loc: second, interval: INTERVALS[1], movement: "NT", classKey: "", from: 100, to: 150 },
        { study: "tmc", loc: "001", interval: INTERVALS[0], movement: "NT", classKey: "car", from: 3, to: 9 },
      ]);
      expect(atrEditsByLocation(files, cache)).toEqual({
        [locationId(first)]: [
          { interval: INTERVALS[0], movement: "NT", class_key: "", value: 120 },
          { interval: INTERVALS[0], movement: "NT", class_key: "FHWA2", value: 80 },
        ],
        [locationId(second)]: [
          { interval: INTERVALS[1], movement: "NT", class_key: "", value: 150 },
        ],
      });
    },
  );

  it("uses the Location ID the ALG export writes when loc_index is a004", () => {
    const cache = mergeEdits({}, [{
      study: "atr", loc: "a004", interval: INTERVALS[0], movement: "NT", classKey: "FHWA3", from: 40, to: 55,
    }]);
    expect(atrEditsByLocation([atrFile("a004")], cache)).toEqual({
      "004": [{ interval: INTERVALS[0], movement: "NT", class_key: "FHWA3", value: 55 }],
    });
  });
});
