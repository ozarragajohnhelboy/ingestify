import { describe, expect, it } from "vitest";
import { applyAllFlowEdits } from "../../../src/lib/allFlowEditApply.js";
import { mergeEdits } from "../../../src/lib/allFlowEditCache.js";
import { editsFromAllFlowCsv } from "../../../src/lib/allFlowEditImport.js";
import {
  allSheets,
  planCellEdit,
  sheetCsv,
  sheetLocations,
  sheetsForLocation,
  sheetsToCsv,
} from "../../../src/lib/allFlowSheets.js";
import { atrVolumeCsv, tmcFileCsv } from "../../../src/lib/allFlowExport.js";

const INTERVALS = ["5/5/2026 7:00", "5/5/2026 7:15"];

function tmcFile(type, loc, values = [3, 4]) {
  return {
    file_name: `26-120066 ${type}-${loc}.csv`,
    intervals: INTERVALS,
    movements: ["NT", "NL"],
    series: { NT: { values }, NL: { values: [1, 1] } },
  };
}

function atrVolume(loc, locationId, values = [10, 12]) {
  return {
    loc_index: loc,
    location_id: locationId,
    file_name: `26-770145 Volume-${loc}`,
    intervals: INTERVALS,
    movements: ["NT", "ST"],
    series: { NT: { values }, ST: { values: [5, 6] } },
  };
}

function atrClass(loc, locationId) {
  return {
    loc_index: loc,
    location_id: locationId,
    file_name: `26-770145 Class-${loc}`,
    class_keys: ["FHWA2", "FHWA3"],
    intervals: INTERVALS,
    movements: ["NT", "ST"],
    series: { NT: { values: [10, 12] }, ST: { values: [5, 6] } },
    class_series: {
      NT: { FHWA2: { values: [7, 8] }, FHWA3: { values: [3, 4] } },
      ST: { FHWA2: { values: [5, 6] }, FHWA3: { values: [0, 0] } },
    },
  };
}

describe("location picker labels", () => {
  it("shows TMC as 001 and ATR as a001 so overlay studies are not the same 001", () => {
    const tmc = sheetLocations({ atrStudy: false, tmcFiles: [tmcFile("Cars", "001")] });
    const atr = sheetLocations({
      atrStudy: true,
      atrFiles: [atrVolume("a001", "001")],
      projectId: "26-240035",
    });
    expect(tmc).toEqual([{ key: "001", label: "001" }]);
    expect(atr).toEqual([{ key: "a001", label: "a001" }]);
    const [sheet] = sheetsForLocation({
      atrStudy: true, atrFiles: [atrVolume("a001", "001")], projectId: "26-240035", locKey: "a001",
    });
    expect(sheet.meta[0][1]).toBe("26-240035-001");
  });

  it("still labels ATR a001 when loc_index is the DB 001", () => {
    const atrFiles = [atrVolume("001", "001")];
    expect(sheetLocations({ atrStudy: true, atrFiles })).toEqual([{ key: "a001", label: "a001" }]);
    const [sheet] = sheetsForLocation({
      atrStudy: true, atrFiles, projectId: "26-240035", locKey: "a001",
    });
    expect(sheet.meta[0][1]).toBe("26-240035-001");
    expect(planCellEdit({ sheet, rowIndex: 0, colIndex: 0, raw: "40" })[0].loc).toBe("a001");
  });
});

describe("TMC sheets", () => {
  it("lists one sheet per vehicle type for every loc", () => {
    const tmcFiles = [tmcFile("Cars", "001"), tmcFile("Trucks", "001"), tmcFile("Cars", "014")];
    const args = { atrStudy: false, tmcFiles };
    expect(sheetLocations(args)).toEqual([
      { key: "001", label: "001" },
      { key: "014", label: "014" },
    ]);
    expect(sheetsForLocation({ ...args, locKey: "001" }).map((sheet) => sheet.label)).toEqual(["Cars", "Trucks"]);
    expect(sheetsForLocation({ ...args, locKey: "014" }).map((sheet) => sheet.label)).toEqual(["Cars"]);
  });

  it("keeps only TMC Flow Type sidebar types, on a TMC study and on a TMC+ATR overlay", () => {
    const tmcFiles = [
      tmcFile("Bikes", "001"),
      tmcFile("Cars", "001"),
      tmcFile("HT", "001"),
      tmcFile("Peds_Peds", "001"),
      tmcFile("Peds", "001"),
      tmcFile("Others", "001"),
    ];
    const args = { atrStudy: false, tmcFiles, atrFiles: [atrVolume("a001", "001")] };
    expect(sheetsForLocation({ ...args, locKey: "001" }).map((sheet) => sheet.label)).toEqual(["Bikes", "Cars", "HT"]);
    expect(allSheets(args).map((sheet) => sheet.label)).toEqual(["Bikes", "Cars", "HT"]);
    expect(allSheets({ ...args, atrStudy: true }).map((sheet) => sheet.label)).toEqual(["Totals"]);
  });

  it("looks like the TMC template and exports the same CSV as the upload template", () => {
    const file = tmcFile("Cars", "001");
    const [sheet] = sheetsForLocation({ atrStudy: false, tmcFiles: [file], locKey: "001" });
    expect(sheet.meta).toEqual([["Unit Type:", "Cars"], ["Location:", "001"]]);
    expect(sheet.timeHeader).toBe("TIME");
    expect(sheet.columns.map((column) => column.label)).toEqual(["NL", "NT"]);
    expect(sheet.columns.every((column) => column.editable)).toBe(true);
    expect(sheet.summary).toBeNull();
    expect(sheetCsv(sheet)).toBe(tmcFileCsv({ ...file, movements: ["NT", "NL"] }));
  });

  it("turns a typed cell into one edit and ignores text or the same number", () => {
    const [sheet] = sheetsForLocation({ atrStudy: false, tmcFiles: [tmcFile("Cars", "014")], locKey: "014" });
    expect(planCellEdit({ sheet, rowIndex: 1, colIndex: 1, raw: "9" })).toEqual([
      { study: "tmc", loc: "014", movement: "NT", classKey: "car", interval: INTERVALS[1], from: 4, to: 9 },
    ]);
    expect(planCellEdit({ sheet, rowIndex: 1, colIndex: 1, raw: "4" })).toEqual([]);
    expect(planCellEdit({ sheet, rowIndex: 1, colIndex: 1, raw: "abc" })).toEqual([]);
    expect(planCellEdit({ sheet, rowIndex: 1, colIndex: 1, raw: "-2" })).toEqual([]);
  });

  it("does not let a repeated interval label be edited", () => {
    const file = { ...tmcFile("Cars", "001"), intervals: [INTERVALS[0], INTERVALS[0]] };
    const [sheet] = sheetsForLocation({ atrStudy: false, tmcFiles: [file], locKey: "001" });
    expect(sheet.rows.every((row) => !row.editable)).toBe(true);
    expect(planCellEdit({ sheet, rowIndex: 0, colIndex: 0, raw: "9" })).toEqual([]);
  });
});

describe("ATR volume sheets", () => {
  it("has only a Totals sheet that can be edited, on two locs", () => {
    const atrFiles = [atrVolume("a003", "003"), atrVolume("a004", "004", [1, 2])];
    const args = { atrStudy: true, atrFiles, projectId: "26-770145" };
    expect(sheetLocations(args).map((item) => item.label)).toEqual(["a003", "a004"]);
    for (const locKey of ["a003", "a004"]) {
      const sheets = sheetsForLocation({ ...args, locKey });
      expect(sheets.map((sheet) => sheet.label)).toEqual(["Totals"]);
      expect(sheets[0].columns.every((column) => column.editable)).toBe(true);
    }
    const [sheet] = sheetsForLocation({ ...args, locKey: "a003" });
    expect(sheet.summary).toEqual([22, 11]);
    expect(sheetCsv(sheet)).toBe(atrVolumeCsv(atrFiles[0], "26-770145"));
    expect(planCellEdit({ sheet, rowIndex: 0, colIndex: 0, raw: "40" })).toEqual([
      { study: "atr", loc: "a003", movement: "NT", classKey: "", interval: INTERVALS[0], from: 10, to: 40 },
    ]);
  });
});

describe("ATR class sheets", () => {
  const args = { atrStudy: true, atrFiles: [atrClass("a003", "003"), atrClass("a004", "004")], projectId: "26-770145" };

  it("has a sheet per direction with FHWA columns plus a Totals sheet on every loc", () => {
    for (const locKey of ["a003", "a004"]) {
      const sheets = sheetsForLocation({ ...args, locKey });
      expect(sheets.map((sheet) => sheet.label)).toEqual(["NT", "ST", "Totals"]);
      expect(sheets[0].columns.map((column) => column.label)).toEqual(["FHWA2", "FHWA3"]);
      expect(sheets[0].rowTotalHeader).toBe("Total");
      expect(sheets[0].rows.map((row) => row.rowTotal)).toEqual([10, 12]);
    }
  });

  it("never lets Totals be edited, but a direction cell is", () => {
    const [direction, , totals] = sheetsForLocation({ ...args, locKey: "a003" });
    expect(totals.columns.every((column) => !column.editable)).toBe(true);
    expect(planCellEdit({ sheet: totals, rowIndex: 0, colIndex: 0, raw: "99" })).toEqual([]);
    expect(totals.rows.map((row) => row.values)).toEqual([[10, 5], [12, 6]]);
    expect(direction.columns.every((column) => column.editable)).toBe(true);
  });

  it("moves the Totals series with a class edit so Totals stay the sum of the classes", () => {
    const [direction] = sheetsForLocation({ ...args, locKey: "a003" });
    const changes = planCellEdit({ sheet: direction, rowIndex: 0, colIndex: 0, raw: "17" });
    expect(changes).toEqual([
      { study: "atr", loc: "a003", movement: "NT", classKey: "FHWA2", interval: INTERVALS[0], from: 7, to: 17 },
      { study: "atr", loc: "a003", movement: "NT", classKey: "", interval: INTERVALS[0], from: 10, to: 20 },
    ]);
    const edited = applyAllFlowEdits(args.atrFiles, mergeEdits({}, changes));
    const sheets = sheetsForLocation({ ...args, atrFiles: edited, locKey: "a003" });
    expect(sheets[0].rows[0].rowTotal).toBe(20);
    expect(sheets[2].rows[0].values[0]).toBe(20);
    const other = sheetsForLocation({ ...args, atrFiles: edited, locKey: "a004" });
    expect(other[2].rows[0].values[0]).toBe(10);
  });

  it("exports Sheet blocks that import back to the same edits", () => {
    const sheets = allSheets(args);
    const csv = sheetsToCsv(sheets);
    expect(csv).toContain("Sheet,NT");
    expect(csv).toContain("Sheet,Totals");
    expect(csv).toContain("Project ID & Loc,26-770145-003");
    expect(csv).toContain("Project ID & Loc,26-770145-004");

    const [direction] = sheetsForLocation({ ...args, locKey: "a004" });
    const changes = planCellEdit({ sheet: direction, rowIndex: 1, colIndex: 1, raw: "5" });
    const editedFiles = applyAllFlowEdits(args.atrFiles, mergeEdits({}, changes));
    const editedCsv = sheetsToCsv(allSheets({ ...args, atrFiles: editedFiles }));
    const imported = editsFromAllFlowCsv(editedCsv, { atrFiles: args.atrFiles });
    expect(imported).toEqual(expect.arrayContaining(changes.map((change) => expect.objectContaining(change))));
    expect(imported.every((change) => change.loc === "a004")).toBe(true);
  });
});
