import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { readAlgReportFile } from "../../../src/lib/algReportFile.js";
import {
  ALG_CLASS_KEYS,
  algClass15MinuteBucket,
  algClassDecisionKey,
  algClassDisplayCount,
  buildAlgClassReportRows,
} from "../../../src/lib/algClassReportData.js";
import {
  algClassSheetsOf,
  algLocationFromTrj,
  trjDatesForReport,
  trjMovementsForReport,
} from "../../../src/lib/algReportBatch.js";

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

const NT_CLASS = [
  [null, "MANUAL COUNTS", null, null],
  [null, "FHWA1", "FHWA2", "FHWA14"],
  ["TIME", null, null, null],
  ["10/15/2026 6:30", 1, 9, 7],
  ["10/15/2026 6:45", null, 3, 2],
];

describe("ALG report Class sheets", () => {
  it("reads each extra sheet's manual FHWA counts next to the Totals sheet", async () => {
    const report = await readAlgReportFile(workbookFile("26-770145-006.xlsx", [["Totals", TOTALS], ["NT", NT_CLASS]]));

    expect(report.movements).toEqual(["NT", "ST"]);
    expect(report.manualCounts["2026-10-15T06:30"]).toEqual({ NT: 11, ST: 5 });
    expect(report.classSheets).toEqual([{
      sheetName: "NT",
      dates: ["2026-10-15"],
      intervals: ["2026-10-15T06:30", "2026-10-15T06:45"],
      manualCounts: {
        "2026-10-15T06:30": { FHWA1: 1, FHWA2: 9 },
        "2026-10-15T06:45": { FHWA1: "", FHWA2: 3 },
      },
    }]);
  });

  it("has no Class sheets when the workbook only has the volume sheet", async () => {
    const report = await readAlgReportFile(workbookFile("26-770145-006.xlsx", [["Totals", TOTALS]]));
    expect(report.classSheets).toEqual([]);
  });

  it("asks the TRJ data for the Class sheet movements and dates too", () => {
    const report = {
      dates: ["2026-10-15"],
      movements: ["NT", "ST"],
      classSheets: [{ sheetName: "eb", dates: ["2026-10-16"] }],
    };
    expect(trjMovementsForReport(report)).toContain("EB");
    expect(trjDatesForReport(report)).toEqual(["2026-10-15", "2026-10-16"]);
    expect(algClassSheetsOf({ classSheets: [{ sheetName: "" }, { sheetName: "NT" }] })).toHaveLength(1);
  });

  it("keeps the Class sheets and the TRJ intervals on the location", () => {
    const report = { locationId: "006", movements: ["NT", "ST"], classSheets: [{ sheetName: "NT" }] };
    const trj = [{ interval_start: "2026-10-15T06:30:00", movement_counts: { NT: 1 }, class_counts: {} }];
    const location = algLocationFromTrj(report, trj);
    expect(location.class_sheets).toEqual([{ sheetName: "NT" }]);
    expect(location.source_intervals).toEqual(trj);
  });
});

describe("15-minute ALG times", () => {
  it("rounds drifted Excel minutes onto the 15-minute grid", () => {
    expect(algClass15MinuteBucket("2026-10-15T00:00")).toBe("2026-10-15T00:00:00");
    expect(algClass15MinuteBucket("2026-10-15T00:15")).toBe("2026-10-15T00:15:00");
    expect(algClass15MinuteBucket("2026-10-15T00:29")).toBe("2026-10-15T00:30:00");
    expect(algClass15MinuteBucket("2026-10-15T00:44")).toBe("2026-10-15T00:45:00");
    expect(algClass15MinuteBucket("2026-10-15T00:59")).toBe("2026-10-15T01:00:00");
    expect(algClass15MinuteBucket("2026-10-15T23:53")).toBe("2026-10-16T00:00:00");
  });

  it("shows the snapped TIME on a Class row, not the drifted Excel minute", () => {
    const rows = buildAlgClassReportRows([], {
      sheetName: "ET",
      intervals: ["2026-10-15T00:29", "2026-10-15T00:44"],
      manualCounts: { "2026-10-15T00:29": { FHWA2: 9 } },
    });
    expect(rows.map((row) => row.dateTime)).toEqual(["10/15/2026 0:30", "10/15/2026 0:45"]);
    expect(rows[0].manualCounts.FHWA2).toBe(9);
  });
});

describe("buildAlgClassReportRows", () => {
  const sheet = {
    sheetName: "nt",
    intervals: ["2026-10-15T06:30", "2026-10-15T06:45"],
    manualCounts: { "2026-10-15T06:30": { FHWA2: 9 } },
  };
  const trjIntervals = [
    { interval_start: "2026-10-15T06:30:00", class_counts: { NT: { FHWA2: 8, FHWA5: 1 }, ST: { FHWA2: 99 } } },
    { interval_start: "2026-10-15T07:00:00", class_counts: { NT: { FHWA2: 50 } } },
  ];

  it("builds the sheet's TIME rows with this movement's TRJ counts and the manual counts", () => {
    const rows = buildAlgClassReportRows(trjIntervals, sheet);

    expect(rows.map((row) => row.dateTime)).toEqual(["10/15/2026 6:30", "10/15/2026 6:45"]);
    expect(rows[0].counts.FHWA2).toBe(8);
    expect(rows[0].counts.FHWA5).toBe(1);
    expect(rows[0].manualCounts.FHWA2).toBe(9);
    expect(rows[1].counts).toEqual(Object.fromEntries(ALG_CLASS_KEYS.map((key) => [key, 0])));
  });

  it("shows zeros when the location has no class counts", () => {
    const rows = buildAlgClassReportRows([], sheet);
    expect(rows).toHaveLength(2);
    expect(rows[0].counts.FHWA2).toBe(0);
  });

  it("returns nothing for a sheet without a movement name", () => {
    expect(buildAlgClassReportRows(trjIntervals, { sheetName: " ", intervals: ["2026-10-15T06:30"] })).toEqual([]);
  });

  it("shows the manual count only for an accepted row", () => {
    const [row] = buildAlgClassReportRows(trjIntervals, sheet);
    expect(algClassDisplayCount(row, "FHWA2", undefined)).toBe(8);
    expect(algClassDisplayCount(row, "FHWA2", "rejected")).toBe(8);
    expect(algClassDisplayCount(row, "FHWA2", "accepted")).toBe(9);
    expect(algClassDisplayCount(row, "FHWA1", "accepted")).toBe(0);
  });

  it("keys decisions by location, sheet, and row", () => {
    expect(algClassDecisionKey("006", "NT", "2026-10-15T06:30:00")).toBe("006|NT|2026-10-15T06:30:00");
  });
});
