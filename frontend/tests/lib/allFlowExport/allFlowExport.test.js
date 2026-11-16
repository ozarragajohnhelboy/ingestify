import { describe, expect, it } from "vitest";
import {
  allFlowExportSources,
  atrClassCsv,
  atrClassFilename,
  atrClassWorkbook,
  atrExportKinds,
  atrExportLocationId,
  atrExportTargets,
  atrVolumeCsv,
  atrVolumeFilename,
  atrVolumeWorkbook,
  csvDownloadName,
  tmcExportGroups,
  tmcFileCsv,
  tmcFilesCsv,
} from "../../../src/lib/allFlowExport.js";

describe("allFlowExport", () => {
  it("offers ATR then TMC on an ATR study overlay, and TMC then ATR on a TMC study overlay", () => {
    const tmcFiles = [{ object_name: "Flowed/CSV/26-770145 Cars-001.csv" }];
    const atrFiles = [{ loc_index: "a001" }, { loc_index: "a004" }];
    expect(allFlowExportSources({ atrStudy: true, tmcFiles, atrFiles })).toEqual(["atr", "tmc"]);
    expect(allFlowExportSources({ atrStudy: false, tmcFiles, atrFiles })).toEqual(["tmc", "atr"]);
  });

  it("hides a source that has no files", () => {
    expect(allFlowExportSources({ atrStudy: true, tmcFiles: [], atrFiles: [{ loc_index: "a001" }] })).toEqual(["atr"]);
    expect(allFlowExportSources({
      atrStudy: false,
      tmcFiles: [{ object_name: "Cars-001.csv" }],
      atrFiles: [],
    })).toEqual(["tmc"]);
  });

  it("uses the location ID the user saved, on two loc sets", () => {
    expect(atrExportLocationId({ loc_index: "a001", location_id: "001" })).toBe("001");
    expect(atrExportLocationId({ loc_index: "a004", location_id: "a004" })).toBe("a004");
    expect(atrExportLocationId({ loc_index: "a002" })).toBe("002");

    const targets = atrExportTargets(
      [
        { loc_index: "a001", location_id: "001", trans_id: "run-a" },
        { loc_index: "a005", location_id: "005", trans_id: "run-b" },
      ],
      "26-770145",
    );
    expect(targets).toEqual([
      { projectId: "26-770145", locationId: "001", runTransId: "run-a" },
      { projectId: "26-770145", locationId: "005", runTransId: "run-b" },
    ]);
  });

  it("exports Volume only on a volume ATR study, and Volume plus Class on a class study", () => {
    expect(atrExportKinds([{ loc_index: "a001" }, { loc_index: "a002" }])).toEqual(["volume"]);
    expect(atrExportKinds([
      { loc_index: "a001", class_keys: ["FHWA2"] },
      { loc_index: "a004", class_keys: ["FHWA5"] },
    ])).toEqual(["volume", "class"]);
  });

  it("writes a TMC CSV template with patched counts on two locs", () => {
    const cars001 = {
      file_name: "26-120066 Cars-001.csv",
      intervals: ["5/5/2026 7:00", "5/5/2026 7:15"],
      movements: ["NL", "NT"],
      series: { NL: { values: [1, 2] }, NT: { values: [9, 8] } },
    };
    const cars014 = {
      file_name: "26-120066 Cars-014.csv",
      intervals: ["5/5/2026 7:00", "5/5/2026 7:15"],
      movements: ["NL", "NT"],
      series: { NL: { values: [3, 4] }, NT: { values: [5, 6] } },
    };
    expect(tmcFileCsv(cars001)).toContain("Unit Type:,Cars");
    expect(tmcFileCsv(cars001)).toContain("Location:,001");
    expect(tmcFileCsv(cars001)).toContain("TIME,NL,NT");
    expect(tmcFileCsv(cars001)).toContain("5/5/2026 7:00,1,9");
    expect(tmcFilesCsv([cars001, cars014])).toContain("Location:,014");
    expect(tmcFilesCsv([cars001, cars014])).toContain("5/5/2026 7:15,4,6");
    expect(tmcExportGroups([cars001, cars014, { file_name: "26-120066 Trucks-001.csv" }])).toEqual([
      { label: "Cars", file_count: 2, files: [cars001, cars014] },
    ]);
  });

  it("writes ATR Volume and Class CSV templates named like the ALG reports", () => {
    const volume = {
      loc_index: "a003",
      location_id: "003",
      intervals: ["5/5/2026 7:00"],
      movements: ["NT", "ST"],
      series: { NT: { values: [10] }, ST: { values: [4] } },
    };
    const classified = {
      ...volume,
      loc_index: "a004",
      location_id: "004",
      class_keys: ["FHWA2"],
      class_series: {
        NT: { FHWA2: { values: [7] }, FHWA3: { values: [3] } },
        ST: { FHWA2: { values: [4] } },
      },
    };
    const volumeCsv = atrVolumeCsv(volume, "26-770145");
    expect(volumeCsv).toContain("Project ID & Loc,26-770145-003");
    expect(volumeCsv).toContain("TIME,NT,ST");
    expect(volumeCsv).toContain("5/5/2026 7:00,10,4");
    expect(volumeCsv).toContain("Total,10,4");
    expect(atrVolumeFilename("26-770145", volume)).toBe("26-770145-003 Volume.xlsx");
    expect(atrVolumeWorkbook(volume, "26-770145").SheetNames).toEqual(["Totals"]);

    const classCsv = atrClassCsv(classified, "26-770145");
    expect(classCsv).toContain("Sheet,NT");
    expect(classCsv).toContain("Project ID & Loc,26-770145-004");
    expect(classCsv).toMatch(/TIME,FHWA1,FHWA2,FHWA3/);
    expect(classCsv).toContain("Sheet,Totals");
    expect(atrClassFilename("26-770145", classified)).toBe("26-770145-004 Class.xlsx");
    expect(atrClassWorkbook(classified, "26-770145").SheetNames).toEqual(["NT", "ST", "Totals"]);
  });

  it("keeps edited names on .csv", () => {
    expect(csvDownloadName("26-120066 TMC all flow version 2")).toBe("26-120066 TMC all flow version 2.csv");
    expect(csvDownloadName("notes.xlsx")).toBe("notes.csv");
    expect(csvDownloadName("folder/bad:name.csv")).toBe("bad name.csv");
  });
});
