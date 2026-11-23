import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { readAlgReportFile } from "../../../src/lib/algReportFile.js";
import {
  algClassDecisionKey,
  algClassPendingCount,
  applyAlgClassToVolume,
  buildAlgClassReportRows,
  classDecisionsForAll,
  savedAlgClassState,
  withSavedAlgClassSheets,
} from "../../../src/lib/algClassReportData.js";
import { classIntervalsForAlgSave } from "../../../src/lib/algClassSave.js";
import { applyAlgClassPercentageEdit } from "../../../src/lib/algClassPercentageEdit.js";
import { algCompareCount, intervalsForAlgSave, nextAlgLocationId, reviewProgress } from "../../../src/lib/algReportBatch.js";

const BUCKET = "2026-10-15T06:30:00";

function location() {
  return {
    location_id: "006",
    algorithm_movements: ["NT", "ST"],
    manual_movements: ["NT", "ST"],
    source_pair: ["NT", "ST"],
    class_sheets: [{
      sheetName: "NT",
      intervals: ["2026-10-15T06:30"],
      manualCounts: { "2026-10-15T06:30": { FHWA1: 2, FHWA2: 5 } },
    }],
    source_intervals: [{ interval_start: BUCKET, class_counts: { NT: { FHWA1: 1, FHWA2: 3 } } }],
    intervals: [{ interval_start: BUCKET, movement_counts: { NT: 4, ST: 9 } }],
  };
}

const key = algClassDecisionKey("006", "NT", BUCKET);

describe("class review changes the volume", () => {
  it("counts rows with manual counts that have no decision", () => {
    expect(algClassPendingCount(location(), {})).toBe(1);
    expect(algClassPendingCount(location(), { [key]: "rejected" })).toBe(0);
  });

  it("an accepted row sets that movement's volume to the sum of its classes", () => {
    const next = applyAlgClassToVolume(location(), { [key]: "accepted" });
    expect(next.intervals[0].movement_counts).toEqual({ NT: 7, ST: 9 });
    expect(next.intervals[0].original_algorithm_counts).toEqual({ NT: 4, ST: 9 });
  });

  it("a rejected or undecided row keeps the TRJ volume", () => {
    const rejected = location();
    expect(applyAlgClassToVolume(rejected, { [key]: "rejected" })).toBe(rejected);
    expect(applyAlgClassToVolume(rejected, {})).toBe(rejected);
  });

  it("shifts the volume by what an Adjust edit added or removed, unless the row is accepted", () => {
    const lowered = applyAlgClassPercentageEdit(location(), {
      basisClass: "FHWA2",
      targetClass: "",
      percentage: -100,
      formula: "adjust",
    });
    // FHWA2 goes from 3 to 0, so NT's class total, and its volume, drop by 3.
    for (const decisions of [{}, { [key]: "rejected" }]) {
      const next = applyAlgClassToVolume(lowered, decisions);
      expect(next.intervals[0].movement_counts).toEqual({ NT: 1, ST: 9 });
      expect(next.intervals[0].original_algorithm_counts).toEqual({ NT: 4, ST: 9 });
    }
    // An accepted row's volume is still its class sum with the manual counts.
    expect(applyAlgClassToVolume(lowered, { [key]: "accepted" }).intervals[0].movement_counts.NT).toBe(7);

    const built = intervalsForAlgSave(lowered, {}, { [key]: "rejected" });
    expect(built.intervals[0].movement_counts).toEqual({ NT: 1, ST: 9 });
    expect(built.intervals[0].original_algorithm_counts).toEqual({ NT: 4, ST: 9 });
    const { classIntervals } = classIntervalsForAlgSave(lowered, { [key]: "rejected" });
    expect(classIntervals[0].class_counts).toMatchObject({ FHWA1: 1, FHWA2: 0 });
    expect(classIntervals[0].applied_class_edits).toEqual([{
      basis_class: "FHWA2",
      target_class: null,
      percentage: -100,
      formula: "adjust",
    }]);
  });

  it("keeps the volume after a Move edit, which does not change the class total", () => {
    const moved = applyAlgClassPercentageEdit(location(), {
      basisClass: "FHWA2",
      targetClass: "FHWA1",
      percentage: 34,
      formula: "+",
    });
    expect(applyAlgClassToVolume(moved, { [key]: "rejected" })).toBe(moved);
  });

  it("compares the manual count with the shown volume in class mode", () => {
    const next = applyAlgClassToVolume(location(), { [key]: "accepted" });
    expect(algCompareCount(next.intervals[0], "NT", true)).toBe(7);
    expect(algCompareCount(next.intervals[0], "NT", false)).toBe(4);
  });

  it("accepts or rejects every class row of the location that has a manual count", () => {
    expect(classDecisionsForAll(location(), "accepted")).toEqual({ [key]: "accepted" });
    expect(classDecisionsForAll(location(), "rejected")).toEqual({ [key]: "rejected" });
  });

  it("only the class review decides a class location", () => {
    expect(reviewProgress([location()], {}, {}).complete).toBe(false);
    expect(reviewProgress([location()], {}, { [key]: "accepted" }).complete).toBe(true);
  });

  it("moves on to the next unfinished class location", () => {
    const first = location();
    const second = { ...location(), location_id: "007" };
    const secondKey = algClassDecisionKey("007", "NT", BUCKET);
    expect(nextAlgLocationId([first, second], "006", {}, { [key]: "accepted" })).toBe("007");
    expect(nextAlgLocationId([first, second], "007", {}, { [key]: "accepted", [secondKey]: "rejected" })).toBe("007");
  });
});

describe("class save and saved view", () => {
  it("builds the class rows to save and blocks an undecided row", () => {
    expect(classIntervalsForAlgSave(location(), {}).error).toMatch(/still needs Accept or Reject/);
    const { classIntervals } = classIntervalsForAlgSave(location(), { [key]: "accepted" });
    expect(classIntervals).toHaveLength(1);
    expect(classIntervals[0]).toMatchObject({
      interval_start: BUCKET,
      movement: "NT",
      review_decision: "accepted",
    });
    expect(classIntervals[0].original_class_counts.FHWA2).toBe(3);
    expect(classIntervals[0].manual_class_counts.FHWA2).toBe(5);
    expect(classIntervals[0].class_counts.FHWA2).toBe(5);
    expect(classIntervals[0].class_counts.FHWA3).toBe(0);
  });

  it("keeps the TRJ class counts when the row is rejected", () => {
    const { classIntervals } = classIntervalsForAlgSave(location(), { [key]: "rejected" });
    expect(classIntervals[0].class_counts.FHWA2).toBe(3);
  });

  it("saves edited counts separately from the original algorithm counts", () => {
    const edited = applyAlgClassPercentageEdit(location(), {
      basisClass: "FHWA2",
      targetClass: "FHWA1",
      percentage: 34,
      formula: "+",
    });
    const { classIntervals } = classIntervalsForAlgSave(edited, { [key]: "rejected" });

    expect(classIntervals[0].original_class_counts).toMatchObject({ FHWA1: 1, FHWA2: 3 });
    // 34% of 3 is 1.02, which rounds to 1 moved.
    expect(classIntervals[0].class_counts).toMatchObject({ FHWA1: 2, FHWA2: 2 });
    expect(classIntervals[0].applied_class_edits).toEqual([{
      basis_class: "FHWA2",
      target_class: "FHWA1",
      percentage: 34,
      formula: "+",
    }]);

    const saved = savedAlgClassState({
      location_id: "006",
      class_intervals: classIntervals,
    });
    const savedRows = buildAlgClassReportRows([], saved.classSheets[0]);
    expect(savedRows[0].counts).toMatchObject({ FHWA1: 2, FHWA2: 2 });
    expect(savedRows[0].originalCounts).toMatchObject({ FHWA1: 1, FHWA2: 3 });
  });

  it("rejects a manual class count that is not a whole number", () => {
    const bad = location();
    bad.class_sheets[0].manualCounts["2026-10-15T06:30"].FHWA1 = 1.5;
    expect(classIntervalsForAlgSave(bad, { [key]: "accepted" }).error).toMatch(/whole number/);
  });

  it("saves volume without a decision in class mode", () => {
    const built = intervalsForAlgSave(location(), { "2026-10-15T06:30": { NT: 11, ST: "" } }, {});
    expect(built.error).toBeUndefined();
    expect(built.intervals[0].review_decision ?? null).toBeNull();
  });

  it("saves the accepted class sum as that movement's volume", () => {
    const built = intervalsForAlgSave(location(), {}, { [key]: "accepted" });
    expect(built.error).toBeUndefined();
    expect(built.intervals[0].interval_start).toBe(BUCKET);
    expect(built.intervals[0].movement_counts).toEqual({ NT: 7, ST: 9 });
    expect(built.intervals[0].original_algorithm_counts).toEqual({ NT: 4, ST: 9 });
  });

  it("saves the accepted class sum even when the TRJ stamp has a timezone", () => {
    const loc = location();
    loc.intervals = [{ interval_start: "2026-10-15T06:30:00+00:00", movement_counts: { NT: 4, ST: 9 } }];
    const built = intervalsForAlgSave(loc, {}, { [key]: "accepted" });
    expect(built.intervals[0].interval_start).toBe(BUCKET);
    expect(built.intervals[0].movement_counts.NT).toBe(7);
  });

  it("keeps the TRJ volume when the class row is rejected", () => {
    const built = intervalsForAlgSave(location(), {}, { [key]: "rejected" });
    expect(built.intervals[0].movement_counts).toEqual({ NT: 4, ST: 9 });
  });

  it("rebuilds the class sheets and decisions of a saved location", () => {
    const saved = {
      location_id: "006",
      class_intervals: [{
        interval_start: BUCKET,
        movement: "NT",
        class_counts: { FHWA2: 5 },
        original_class_counts: { FHWA2: 3 },
        manual_class_counts: { FHWA2: 5, FHWA1: null },
        review_decision: "accepted",
      }],
    };
    const state = savedAlgClassState(saved);
    expect(state.decisions).toEqual({ [key]: "accepted" });
    expect(state.classSheets[0]).toMatchObject({ sheetName: "NT", dates: ["2026-10-15"] });
    expect(state.classSheets[0].manualCounts[BUCKET].FHWA1).toBe("");

    expect(withSavedAlgClassSheets(saved).class_sheets).toHaveLength(1);
    expect(withSavedAlgClassSheets({ location_id: "007" }).class_sheets).toBeUndefined();
  });
});

function workbookFile(name, sheets) {
  const book = XLSX.utils.book_new();
  for (const [sheetName, rows] of sheets) {
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), sheetName);
  }
  const data = XLSX.write(book, { type: "array", bookType: "xlsx" });
  return { name, arrayBuffer: async () => data };
}

const TOTALS = [
  [null, "ALGORITHM COUNTS", null, "MANUAL COUNTS", null],
  [null, "NT", "ST", "NT", "ST"],
  ["TIME", null, null, null, null],
  ["10/15/2026 6:30", 10, 4, 11, 5],
];

const DIFFERENT_TOTALS = [
  [null, "ALGORITHM COUNTS", null, "MANUAL COUNTS", null],
  [null, "ET", "WT", "ET", "WT"],
  ["TIME", null, null, null, null],
  ["10/15/2026 6:30", 10, 4, 11, 5],
];

function classSheet(rows) {
  return [[null, "MANUAL COUNTS", null], [null, "FHWA1", "FHWA2"], ["TIME", null, null], ...rows];
}

describe("class file validation", () => {
  const read = (sheets) => readAlgReportFile(workbookFile("26-770145-006.xlsx", [["Totals", TOTALS], ...sheets]));

  it("accepts a valid class sheet", async () => {
    const report = await read([["NT", classSheet([["10/15/2026 6:30", 1, 2]])]]);
    expect(report.classSheets).toHaveLength(1);
  });

  it("rejects a class sheet whose movement is missing from the Volume sheet", async () => {
    const file = workbookFile("26-770145-006.xlsx", [
      ["Totals", DIFFERENT_TOTALS],
      ["NT", classSheet([["10/15/2026 6:30", 1, 2]])],
      ["ST", classSheet([["10/15/2026 6:30", 3, 4]])],
    ]);
    await expect(readAlgReportFile(file)).rejects.toThrow(
      /Movement mismatch.*"NT".*"ST".*ET, WT/,
    );
  });

  it("rejects a class sheet without valid dates", async () => {
    await expect(read([["NT", classSheet([["not a date", 1, 2]])]])).rejects.toThrow(/No valid dates/);
  });

  it("rejects a manual class count that is not a whole number", async () => {
    await expect(read([["NT", classSheet([["10/15/2026 6:30", 1.5, 2]])]])).rejects.toThrow(/whole number/);
  });

  it("rejects a movement sheet that does not match the class template", async () => {
    const junk = [["TIME", "Notes"], ["10/15/2026 6:30", "x"]];
    await expect(read([["NT", junk]])).rejects.toThrow(/Class template/);
  });

  it("still rejects an empty or corrupted file", async () => {
    await expect(readAlgReportFile({ name: "a.xlsx", arrayBuffer: async () => new ArrayBuffer(0) })).rejects.toThrow(/empty/);
    await expect(
      readAlgReportFile({ name: "a.xlsx", arrayBuffer: async () => new TextEncoder().encode("not a workbook").buffer }),
    ).rejects.toThrow();
  });
});
