import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { readAlgReportFile } from "../../../src/lib/algReportFile.js";
import { algClassSections } from "../../../src/lib/algClassReportData.js";
import {
  algAlgorithmMovements,
  algDirectionMismatchMessage,
  algDifference,
  algLocationMatchingExplorer,
  algPercentage,
  algManualMovements,
  algProjectMismatchError,
  algResultFromTrj,
  algUploadCountMessage,
  formatAlgIntervalStart,
  hasManualCount,
  intervalsForAlgSave,
  locationIdFromAlgFileName,
  nextAlgLocationId,
  originalAlgorithmCount,
  projectIdFromAlgFileName,
  detectedAlgDirectionPair,
  remapAlgLocation,
  resolveAlgReportLocations,
  rowsForAlgLocation,
  volumeDecisionsForAll,
  reviewProgress,
  reviewStorageKey,
  savedManualCounts,
  trjMovementsForReport,
  validateAlgReportSelection,
  withTypedLocationIds,
} from "../../../src/lib/algReportBatch.js";

function excelFile(name, rows) {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "Report");
  const data = XLSX.write(book, { type: "array", bookType: "xlsx" });
  return {
    name,
    arrayBuffer: async () => data,
  };
}

describe("alg report files", () => {
  it("reads the location id from the ALG report file name", () => {
    expect(locationIdFromAlgFileName("26-770145-006.xlsx")).toBe("006");
    expect(locationIdFromAlgFileName("notes.xlsx")).toBe("");
  });

  it("reads algorithm counts and manual counts from the workbook", async () => {
    const file = excelFile("26-770145-006.xlsx", [
      [null, "ALGORITHM COUNTS", null, "MANUAL COUNTS", null],
      [null, "NT", "ST", "NT", "ST"],
      ["TIME", null, null, null, null],
      ["10/15/2026 6:30", 10, 4, 11, 5],
    ]);

    const report = await readAlgReportFile(file);

    expect(report.dates).toEqual(["2026-10-15"]);
    expect(report.movements).toEqual(["NT", "ST"]);
    expect(report.algorithmCounts["2026-10-15T06:30"]).toEqual({ NT: 10, ST: 4 });
    expect(report.manualCounts["2026-10-15T06:30"]).toEqual({ NT: 11, ST: 5 });
  });

  it("ignores the report's own Difference columns and the Total row", async () => {
    const file = excelFile("26-770145-001_ALG Report.xlsx", [
      ["Project ID & Loc", "26-770145-001"],
      [null, "Algorithm Counts", null, "Manual Counts", null, "Difference", null],
      ["TIME", "NT", "ST", "NT", "ST", "NT", "ST"],
      [46310, 0, 1, null, null, 0, -1],
      [46310.0104166667, 2, 0, 2, 0, 0, 0],
      ["Total", 2, 1, null, null, null, null],
    ]);

    const report = await readAlgReportFile(file);

    expect(report.movements).toEqual(["NT", "ST"]);
    expect(Object.keys(report.algorithmCounts)).toEqual(["2026-10-15T00:00", "2026-10-15T00:15"]);
    expect(report.algorithmCounts["2026-10-15T00:00"]).toEqual({ NT: 0, ST: 1 });
    expect(report.manualCounts["2026-10-15T00:00"]).toEqual({ NT: "", ST: "" });
    expect(report.manualCounts["2026-10-15T00:15"]).toEqual({ NT: 2, ST: 0 });
  });

  it("snaps Excel times that drifted off the 15-minute grid", async () => {
    const file = excelFile("26-770145-006.xlsx", [
      [null, "ALGORITHM COUNTS", null, "MANUAL COUNTS", null],
      [null, "NT", "ST", "NT", "ST"],
      ["TIME", null, null, null, null],
      ["10/15/2026 0:29", 1, 0, 2, 0],
      [46310.0208333333, 3, 0, 4, 0],
      ["10/15/2026 0:44", 5, 0, 6, 0],
      ["10/15/2026 0:59", 7, 0, 8, 0],
    ]);

    const report = await readAlgReportFile(file);

    expect(Object.keys(report.algorithmCounts)).toEqual([
      "2026-10-15T00:30",
      "2026-10-15T00:45",
      "2026-10-15T01:00",
    ]);
    expect(report.algorithmCounts["2026-10-15T00:30"]).toEqual({ NT: 3, ST: 0 });
    expect(report.manualCounts["2026-10-15T00:45"]).toEqual({ NT: 6, ST: 0 });
    expect(report.manualCounts["2026-10-15T01:00"]).toEqual({ NT: 8, ST: 0 });
  });

  it("joins a drifted Excel minute onto the TRJ 15-minute interval", () => {
    const rows = rowsForAlgLocation(
      [{ interval_start: "2026-10-15T00:30:00", movement_counts: { ET: 7 } }],
      { "2026-10-15T00:29": { ET: 8 } },
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].key).toBe("2026-10-15T00:30");
    expect(rows[0].interval.movement_counts.ET).toBe(7);
    expect(rows[0].manual.ET).toBe(8);
  });

  it("accepts or rejects every volume row that has a manual count", () => {
    const location = {
      location_id: "006",
      intervals: [
        { interval_start: "2026-10-15T00:30:00", movement_counts: { NT: 1 } },
        { interval_start: "2026-10-15T00:45:00", movement_counts: { NT: 2 } },
      ],
    };
    const manuals = { "2026-10-15T00:30": { NT: 3 } };
    expect(volumeDecisionsForAll(location, manuals, "accepted")).toEqual({ "006::2026-10-15T00:30": "accepted" });
    expect(volumeDecisionsForAll(location, manuals, "rejected")).toEqual({ "006::2026-10-15T00:30": "rejected" });
  });

  it("requires one file for each location ID typed in the TRJ upload", () => {
    const typed = ["001", "002", "003", "004", "005", "006"];
    expect(algUploadCountMessage(typed)).toContain("6 ALG report files");
    expect(algUploadCountMessage(typed)).toContain("001, 002, 003, 004, 005, 006");
    expect(validateAlgReportSelection([{ locationId: "006", fileName: "a.xlsx" }], typed)).toContain("6 ALG report files");
    expect(validateAlgReportSelection([
      { locationId: "006", fileName: "a.xlsx" },
      { locationId: "006", fileName: "b.xlsx" },
    ], ["001", "006"])).toContain("more than one");
    expect(validateAlgReportSelection([
      { locationId: "001", fileName: "a.xlsx" },
      { locationId: "006", fileName: "b.xlsx" },
    ], ["001", "006"])).toBe("");
  });

  it("rejects a file whose location ID was not typed in the TRJ upload", () => {
    const message = validateAlgReportSelection([
      { locationId: "001", fileName: "a.xlsx" },
      { locationId: "009", fileName: "b.xlsx" },
    ], ["001", "006"]);
    expect(message).toContain("009");
    expect(message).toContain("001, 006");
    expect(validateAlgReportSelection([{ locationId: "1", fileName: "a.xlsx" }], ["001"])).toBe("");
    expect(validateAlgReportSelection([{ locationId: "", fileName: "a.xlsx" }], ["001"])).toContain("no location ID");
  });

  it("rejects a file for a different project than the one typed in the TRJ upload", () => {
    const ok = { locationId: "001", fileName: "26-770145-001.xlsx", projectId: "26-770145" };
    expect(validateAlgReportSelection([ok], ["001"], "26-770145")).toBe("");
    expect(validateAlgReportSelection([ok], ["001"], " 26-770145 ")).toBe("");
    expect(validateAlgReportSelection([ok], ["001"], "")).toBe("");
    const mismatch = "Project ID mismatch. Please upload a file with the matching Project ID.";
    expect(validateAlgReportSelection([ok], ["001"], "26-999999")).toBe(mismatch);
    expect(validateAlgReportSelection([
      { locationId: "001", fileName: "report.xlsx", sheetProjectId: "26-770145" },
    ], ["001"], "26-999999")).toBe(mismatch);
  });

  it("accepts xlsx and csv, and rejects empty, corrupt, and wrong-template files", async () => {
    const okCsv = [
      ",ALGORITHM COUNTS,,MANUAL COUNTS,",
      ",NT,ST,NT,ST",
      "TIME,,,,",
      "10/15/2026 6:30,10,4,11,5",
    ].join("\n");
    const csvBytes = new TextEncoder().encode(okCsv);
    const csv = {
      name: "26-770145-001.csv",
      size: csvBytes.byteLength,
      arrayBuffer: async () => csvBytes.buffer,
    };
    const csvReport = await readAlgReportFile(csv);
    expect(csvReport.algorithmCounts["2026-10-15T06:30"]).toEqual({ NT: 10, ST: 4 });

    await expect(readAlgReportFile({
      name: "report.xls",
      size: 20,
      arrayBuffer: async () => new Uint8Array(20).buffer,
    })).rejects.toThrow("Choose an .xlsx or .csv file.");
    await expect(readAlgReportFile({
      name: "empty.xlsx",
      size: 0,
      arrayBuffer: async () => new ArrayBuffer(0),
    })).rejects.toThrow("This file is empty.");
    await expect(readAlgReportFile({
      name: "broken.xlsx",
      size: 8,
      arrayBuffer: async () => new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer,
    })).rejects.toThrow("This file is corrupted or could not be read.");
    await expect(readAlgReportFile(excelFile("notes.xlsx", [["Hello"], ["World"]])))
      .rejects.toThrow("This file does not match the ALG report template.");
  });

  it("reads the project ID from the ALG report file name and sheet", async () => {
    expect(projectIdFromAlgFileName("26-770145-006.xlsx")).toBe("26-770145");
    expect(projectIdFromAlgFileName("notes.xlsx")).toBe("");
    const report = await readAlgReportFile(excelFile("report.xlsx", [
      ["Project ID & Loc", "26-770145-001"],
      [null, "Algorithm Counts", null, "Manual Counts", null],
      ["TIME", "NT", "ST", "NT", "ST"],
      [46310, 0, 1, null, null],
    ]));
    expect(report.sheetProjectId).toBe("26-770145");
  });

  it("uses the typed spelling and the typed order for the location dropdown", () => {
    const reports = withTypedLocationIds([
      { locationId: "6", fileName: "b.xlsx" },
      { locationId: "001", fileName: "a.xlsx" },
    ], ["001", "006"]);
    expect(reports.map((report) => report.locationId)).toEqual(["001", "006"]);
  });

  it("builds the view from the TRJ counts of each report's location, not the report's own Algorithm Counts", () => {
    const trj = [
      { interval_start: "2026-10-15T00:00:00", movement_counts: { NT: 2, ST: 0, ET: 0, WT: 0 } },
      { interval_start: "2026-10-15T00:15:00", movement_counts: { NT: 0, ST: 1, ET: 0, WT: 0 } },
    ];
    const result = algResultFromTrj([
      { locationId: "001", movements: ["NT", "ST"], algorithmCounts: { "2026-10-15T00:00": { NT: 99, ST: 99 } } },
    ], "run-1", { "001": trj });

    expect(result.run_trans_id).toBe("run-1");
    expect(result.locations).toHaveLength(1);
    expect(result.locations[0].location_id).toBe("001");
    expect(algAlgorithmMovements(result.locations[0])).toEqual(["NT", "ST"]);
    expect(algManualMovements(result.locations[0])).toEqual(["NT", "ST"]);
    expect(result.locations[0].intervals).toEqual([
      { interval_start: "2026-10-15T00:00:00", movement_counts: { NT: 2, ST: 0 } },
      { interval_start: "2026-10-15T00:15:00", movement_counts: { NT: 0, ST: 1 } },
    ]);
  });

  it("reads every ATR direction from the TRJ data so a pair can be shown", () => {
    expect(trjMovementsForReport({ movements: ["NT", "ST"] })).toEqual(["NT", "ST", "ET", "WT"]);
    expect(trjMovementsForReport({ movements: ["NBL"] })).toEqual(["NT", "ST", "ET", "WT", "NBL"]);
  });

  it("shows the TRJ pair that has volume, even when the report's Manual Counts are the other pair", () => {
    const trj = [
      { interval_start: "2026-10-15T00:00:00", movement_counts: { NT: 0, ST: 0, ET: 12, WT: 8 } },
    ];
    expect(detectedAlgDirectionPair(trj, ["NT", "ST"])).toEqual(["ET", "WT"]);
    const [location] = algResultFromTrj(
      [{ locationId: "001", movements: ["NT", "ST"] }],
      "run-1",
      { "001": trj },
    ).locations;
    expect(algAlgorithmMovements(location)).toEqual(["ET", "WT"]);
    expect(algManualMovements(location)).toEqual(["NT", "ST"]);
    expect(location.intervals[0].movement_counts).toEqual({ ET: 12, WT: 8 });
    expect(algDirectionMismatchMessage(location)).toBe(
      "TRJ and ALG Report directions do not match. Choose the direction to use before reviewing.",
    );
    expect(algDirectionMismatchMessage(remapAlgLocation(location, ["NT", "ST"]))).toBe("");
    expect(algDirectionMismatchMessage({
      source_pair: ["NT", "ST"],
      algorithm_movements: ["NT", "ST"],
      manual_movements: ["NT", "ST"],
    })).toBe("");
  });

  it("unlocks a location once a direction pair has been selected", () => {
    const [location] = algResultFromTrj([{ locationId: "002", movements: ["NT", "ST"] }], "run-1", {
      "002": [{ interval_start: "2026-10-15T00:00:00", movement_counts: { NT: 4, ST: 5, ET: 0, WT: 0 } }],
    }).locations;
    expect(algAlgorithmMovements(location)).toEqual(["NT", "ST"]);
    expect(algDirectionMismatchMessage(location)).toBe("");
    expect(algDirectionMismatchMessage(remapAlgLocation(location, ["ET", "WT"]))).toBe("");
  });

  it("relabels Algorithm Counts as a pair and leaves the TRJ numbers in the same columns", () => {
    const [location] = algResultFromTrj([{ locationId: "001", movements: ["NT", "ST"] }], "run-1", {
      "001": [{ interval_start: "2026-10-15T00:00:00", movement_counts: { NT: 0, ST: 0, ET: 12, WT: 8 } }],
    }).locations;
    expect(location.intervals[0].movement_counts).toEqual({ ET: 12, WT: 8 });

    const relabeled = remapAlgLocation(location, ["NT", "ST"]);
    expect(algAlgorithmMovements(relabeled)).toEqual(["NT", "ST"]);
    expect(algManualMovements(relabeled)).toEqual(["NT", "ST"]);
    expect(relabeled.intervals[0].movement_counts).toEqual({ NT: 12, ST: 8 });
    expect(relabeled.source_intervals).toBe(location.source_intervals);
    expect(remapAlgLocation({ location_id: "001", intervals: [] }, ["ET", "WT"]).intervals).toEqual([]);
  });

  it("relabels Class sheet movements to the selected direction pair", () => {
    const [location] = algResultFromTrj([{
      locationId: "001",
      movements: ["NT", "ST"],
      classSheets: [
        { sheetName: "NT", intervals: ["2026-10-15T08:00:00"], manualCounts: { "2026-10-15T08:00:00": { FHWA1: 3 } } },
        { sheetName: "ST", intervals: ["2026-10-15T08:00:00"], manualCounts: { "2026-10-15T08:00:00": { FHWA1: 4 } } },
      ],
    }], "run-1", {
      "001": [{
        interval_start: "2026-10-15T08:00:00",
        movement_counts: { ET: 12, WT: 8, NT: 0, ST: 0 },
        class_counts: {
          ET: { FHWA1: 12 },
          WT: { FHWA1: 8 },
        },
      }],
    }).locations;

    const remapped = remapAlgLocation(location, ["ET", "WT"]);
    expect(remapped.class_sheets.map((sheet) => sheet.sheetName)).toEqual(["ET", "WT"]);
    expect(remapped.class_sheets[0].manualCounts).toEqual(location.class_sheets[0].manualCounts);
    expect(remapped.class_sheets[1].manualCounts).toEqual(location.class_sheets[1].manualCounts);
    expect(algClassSections(remapped).map((section) => [section.sheetName, section.rows[0].counts.FHWA1]))
      .toEqual([["ET", 12], ["WT", 8]]);
  });

  it("saves algorithm counts under the displayed pair and reads manual counts from the report pair", () => {
    const location = {
      location_id: "001",
      algorithm_movements: ["ET", "WT"],
      manual_movements: ["NT", "ST"],
      intervals: [{ interval_start: "2026-10-15T03:15:00", movement_counts: { ET: 12, WT: 8 } }],
    };
    const saved = intervalsForAlgSave(
      location,
      { "2026-10-15T03:15": { NT: 2, ST: 0 } },
      { [reviewStorageKey("001", "2026-10-15T03:15")]: "accepted" },
    );
    expect(saved.error).toBeUndefined();
    expect(saved.intervals[0].original_algorithm_counts).toEqual({ ET: 12, WT: 8 });
    expect(saved.intervals[0].movement_counts).toEqual({ ET: 2, WT: 0 });
    expect(saved.intervals[0].manual_counts).toEqual({ ET: 2, WT: 0 });
  });

  it("prefers matching report notes and falls back to the filename location ID", () => {
    const reports = [
      { fileName: "a.xlsx", locationId: "009", notes: "Use TRJ of ATR 002 for this site" },
      { fileName: "b.xlsx", locationId: "010", notes: "Zone 26-770145-001 counts" },
    ];
    const ok = resolveAlgReportLocations(reports, ["001", "002"], { edited: false });
    expect(ok.error).toBe("");
    expect(ok.reports.map((report) => report.locationId)).toEqual(["002", "001"]);

    const noNotes = resolveAlgReportLocations([{ fileName: "26-240035-001_ALG Class.xlsx", locationId: "001", notes: "" }], ["001", "002"], { edited: false });
    expect(noNotes.error).toBe("");
    expect(noNotes.reports[0].locationId).toBe("001");

    const notesMismatch = resolveAlgReportLocations([{
      fileName: "26-240035-001_ALG Class.xlsx",
      locationId: "001",
      notes: "Use TRJ location 009",
    }], ["001", "002"], { edited: false });
    expect(notesMismatch.error).toBe("");
    expect(notesMismatch.reports[0].locationId).toBe("001");

    const missing = resolveAlgReportLocations([{ fileName: "c.xlsx", locationId: "009", notes: "" }], ["001"], { edited: false });
    expect(missing.error).toContain("c.xlsx");
    expect(missing.error).toContain("001");
  });

  it("matches the report file's location ID to the edited IDs", () => {
    const reports = [{ fileName: "a.xlsx", locationId: "777", notes: "ATR 002" }];
    const edited = resolveAlgReportLocations(reports, ["777"], { edited: true });
    expect(edited.error).toBe("");
    expect(edited.reports[0].locationId).toBe("777");
  });

  it("reports a project mismatch before anything else", () => {
    const mismatch = "Project ID mismatch. Please upload a file with the matching Project ID.";
    expect(algProjectMismatchError([{ projectId: "26-770140" }], "26-770145")).toBe(mismatch);
    expect(algProjectMismatchError([{ projectId: "26-770145" }], "26-770145")).toBe("");
  });

  it("reads the Notes cell of the ALG report", async () => {
    const report = await readAlgReportFile(excelFile("report.xlsx", [
      ["Project ID & Loc", "26-770145-009"],
      ["Notes:", "Use TRJ location 002"],
      [null, "Algorithm Counts", null, "Manual Counts", null],
      ["TIME", "NT", "ST", "NT", "ST"],
      [46310, 0, 1, null, null],
    ]));
    expect(report.notes).toContain("002");
  });

  it("shows Manual minus Algorithm as the difference, and nothing without a manual count", () => {
    expect(algDifference(11, 10)).toBe(1);
    expect(algDifference(9, 10)).toBe(-1);
    expect(algDifference(0, 0)).toBe(0);
    expect(algDifference("", 3)).toBe("");
    expect(algDifference(null, 3)).toBe("");
    expect(algDifference(undefined, 3)).toBe("");
  });

  it("shows Difference / Manual as the percentage, and nothing without a usable manual count", () => {
    expect(algPercentage(11, 10)).toBe("9%");
    expect(algPercentage(2, 0)).toBe("100%");
    expect(algPercentage(10, 10)).toBe("0%");
    expect(algPercentage(9, 10)).toBe("-11%");
    expect(algPercentage(6, 7)).toBe("-17%");
    expect(algPercentage(200, 167)).toBe("17%");
    expect(algPercentage(200, 233)).toBe("-17%");
    expect(algPercentage(1000, 1001)).toBe("0%");
    expect(algPercentage("", 3)).toBe("");
    expect(algPercentage(0, 0)).toBe("");
  });

  it("keeps each location on its own TRJ counts", () => {
    const result = algResultFromTrj([
      { locationId: "001", movements: ["NT", "ST"] },
      { locationId: "002", movements: ["NT", "ST"] },
    ], "run-1", {
      "001": [{ interval_start: "2026-10-15T00:00:00", movement_counts: { NT: 0, ST: 0, ET: 12, WT: 8 } }],
      "002": [{ interval_start: "2026-10-15T00:00:00", movement_counts: { NT: 4, ST: 5, ET: 0, WT: 0 } }],
    });
    expect(result.locations[0].intervals[0].movement_counts).toEqual({ ET: 12, WT: 8 });
    expect(result.locations[1].intervals[0].movement_counts).toEqual({ NT: 4, ST: 5 });
    const aligned = result.locations.map((location) => remapAlgLocation(location, ["NT", "ST"]));
    expect(aligned[0].intervals[0].movement_counts).toEqual({ NT: 12, ST: 8 });
    expect(aligned[1].intervals[0].movement_counts).toEqual({ NT: 4, ST: 5 });
  });

  it("compares against the original algorithm count even after a manual count was accepted", () => {
    const savedInterval = { movement_counts: { NT: 11 }, original_algorithm_counts: { NT: 10 } };
    expect(originalAlgorithmCount(savedInterval, "NT")).toBe(10);
    expect(algDifference(11, originalAlgorithmCount(savedInterval, "NT"))).toBe(1);
    expect(originalAlgorithmCount({ movement_counts: { NT: 4 } }, "NT")).toBe(4);
    expect(originalAlgorithmCount(null, "NT")).toBe(0);
  });

  it("keeps Finish off until every location with manual counts is reviewed", () => {
    const locations = [
      { location_id: "001", intervals: [{ interval_start: "2026-10-15T06:30:00", movement_counts: { NT: 1 } }] },
      { location_id: "006", intervals: [{ interval_start: "2026-10-15T06:30:00", movement_counts: { NT: 4 } }] },
    ];
    const manuals = {
      "001": { "2026-10-15T06:30": { NT: 2 } },
      "006": { "2026-10-15T06:30": { NT: 5 } },
    };
    const decisions = { [reviewStorageKey("001", "2026-10-15T06:30")]: "accepted" };

    expect(reviewProgress(locations, manuals, decisions).complete).toBe(false);
    decisions[reviewStorageKey("006", "2026-10-15T06:30")] = "rejected";
    expect(reviewProgress(locations, manuals, decisions)).toMatchObject({ reviewed: 2, total: 2, complete: true });
  });

  it("moves to the next unfinished location, then wraps to leftovers at the front", () => {
    const locations = [
      { location_id: "001", intervals: [{ interval_start: "2026-10-15T06:30:00", movement_counts: { NT: 1 } }] },
      { location_id: "002", intervals: [{ interval_start: "2026-10-15T06:30:00", movement_counts: { NT: 2 } }] },
      { location_id: "003", intervals: [{ interval_start: "2026-10-15T06:30:00", movement_counts: { NT: 3 } }] },
    ];
    const manuals = {
      "001": { "2026-10-15T06:30": { NT: 1 } },
      "002": { "2026-10-15T06:30": { NT: 2 } },
      "003": { "2026-10-15T06:30": { NT: 3 } },
    };
    const none = {};
    const after001 = { [reviewStorageKey("001", "2026-10-15T06:30")]: "accepted" };
    const after002 = {
      ...after001,
      [reviewStorageKey("002", "2026-10-15T06:30")]: "rejected",
    };
    const after003 = {
      ...after002,
      [reviewStorageKey("003", "2026-10-15T06:30")]: "accepted",
    };
    const only002And003Done = {
      [reviewStorageKey("002", "2026-10-15T06:30")]: "accepted",
      [reviewStorageKey("003", "2026-10-15T06:30")]: "accepted",
    };

    expect(nextAlgLocationId(locations, "001", manuals, none)).toBe("001");
    expect(nextAlgLocationId(locations, "001", manuals, after001)).toBe("002");
    expect(nextAlgLocationId(locations, "002", manuals, after002)).toBe("003");
    expect(nextAlgLocationId(locations, "002", manuals, {
      [reviewStorageKey("002", "2026-10-15T06:30")]: "accepted",
    })).toBe("003");
    expect(nextAlgLocationId(locations, "003", manuals, only002And003Done)).toBe("001");
    expect(nextAlgLocationId(locations, "003", manuals, after003)).toBe("003");
  });
});

describe("saved ALG report helpers", () => {
  it("formats the interval start like the TIME column", () => {
    expect(formatAlgIntervalStart("2026-05-05T07:00:00")).toBe("05/05/2026 7:00");
    expect(formatAlgIntervalStart("not a time")).toBe("not a time");
    expect(formatAlgIntervalStart(null)).toBe("");
  });

  it("tells whether a manual count has any value", () => {
    expect(hasManualCount({ NT: null, ST: "" })).toBe(false);
    expect(hasManualCount({ NT: 0 })).toBe(true);
    expect(hasManualCount(null)).toBe(false);
  });

  it("keys the saved manual counts by interval time", () => {
    const location = {
      intervals: [
        { interval_start: "2026-05-05T07:00:00", manual_counts: { NT: 3 } },
        { interval_start: "2026-05-05T07:15:00" },
        { interval_start: "" },
      ],
    };
    expect(savedManualCounts(location)).toEqual({
      "2026-05-05T07:00": { NT: 3 },
      "2026-05-05T07:15": {},
    });
    expect(savedManualCounts(null)).toEqual({});
  });
});

describe("alg location matching explorer", () => {
  const firstSet = [{ location_id: "001" }, { location_id: "002" }];
  const secondSet = [{ location_id: "004" }, { location_id: "005" }];

  it("picks the explorer location on more than one loc set, including 1 vs 001", () => {
    expect(algLocationMatchingExplorer(firstSet, "002").location_id).toBe("002");
    expect(algLocationMatchingExplorer(firstSet, "1").location_id).toBe("001");
    expect(algLocationMatchingExplorer(secondSet, "005").location_id).toBe("005");
    expect(algLocationMatchingExplorer(secondSet, "4").location_id).toBe("004");
  });

  it("does not fall back to the first location when the explorer location has no report", () => {
    expect(algLocationMatchingExplorer(firstSet, "009")).toBeNull();
    expect(algLocationMatchingExplorer(secondSet, "001")).toBeNull();
  });

  it("uses the first saved location when Project Explorer has not picked one", () => {
    expect(algLocationMatchingExplorer(firstSet, "").location_id).toBe("001");
    expect(algLocationMatchingExplorer(secondSet, null).location_id).toBe("004");
    expect(algLocationMatchingExplorer([], "001")).toBeNull();
  });
});
