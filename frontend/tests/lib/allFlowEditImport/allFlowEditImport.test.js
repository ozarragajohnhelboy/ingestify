import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { applyAllFlowEdits } from "../../../src/lib/allFlowEditApply.js";
import { mergeEdits } from "../../../src/lib/allFlowEditCache.js";
import { atrClassCsv, atrClassWorkbook, atrVolumeCsv, atrVolumeWorkbook, tmcFileCsv, tmcFilesCsv } from "../../../src/lib/allFlowExport.js";
import { editsFromAllFlowCsv, editsFromAllFlowWorkbook, importResultFromFile } from "../../../src/lib/allFlowEditImport.js";

const INTERVALS = ["5/5/2026 7:00", "5/5/2026 7:15"];

function tmcFile(loc, values = [3, 3]) {
  return {
    file_name: `26-120066 Cars-${loc}.csv`,
    intervals: INTERVALS,
    movements: ["NT"],
    series: { NT: { values } },
  };
}

function atrFile(loc, locationId, volume = [10, 10], fhwa2 = [7, 8]) {
  return {
    loc_index: loc,
    location_id: locationId,
    class_keys: ["FHWA2"],
    intervals: INTERVALS,
    movements: ["NT"],
    series: { NT: { values: volume } },
    class_series: { NT: { FHWA2: { values: fhwa2 } } },
  };
}

describe("editsFromAllFlowCsv", () => {
  it("turns a TMC version CSV back into cache edits on two locs", () => {
    const files = [tmcFile("001"), tmcFile("014")];
    const exported = tmcFilesCsv([
      tmcFile("001", [9, 3]),
      tmcFile("014", [3, 12]),
    ]);
    const changes = editsFromAllFlowCsv(exported, { tmcFiles: files });
    expect(changes).toEqual(expect.arrayContaining([
      {
        study: "tmc",
        loc: "001",
        interval: INTERVALS[0],
        movement: "NT",
        classKey: "car",
        from: 3,
        to: 9,
      },
      {
        study: "tmc",
        loc: "014",
        interval: INTERVALS[1],
        movement: "NT",
        classKey: "car",
        from: 3,
        to: 12,
      },
    ]));
    expect(changes.every((change) => change.classKey === "car")).toBe(true);
    const edited = applyAllFlowEdits(files, mergeEdits({}, changes));
    expect(edited[0].series.NT.values).toEqual([9, 3]);
    expect(edited[1].series.NT.values).toEqual([3, 12]);
  });

  it("imports ATR volume and class templates without touching unmatched cells", () => {
    const volumeFiles = [atrFile("a003", "003"), atrFile("a004", "004")];
    const volumeCsv = [
      atrVolumeCsv({ ...volumeFiles[0], series: { NT: { values: [40, 10] } } }, "26-770145"),
      atrVolumeCsv(volumeFiles[1], "26-770145"),
    ].join("\n\n");
    const volumeChanges = editsFromAllFlowCsv(volumeCsv, { atrFiles: volumeFiles });
    expect(volumeChanges).toEqual([
      {
        study: "atr",
        loc: "a003",
        interval: INTERVALS[0],
        movement: "NT",
        classKey: "",
        from: 10,
        to: 40,
      },
    ]);

    const classFiles = [atrFile("a003", "003"), atrFile("a004", "004")];
    const classCsv = atrClassCsv({
      ...classFiles[0],
      class_series: { NT: { FHWA2: { values: [20, 8] } } },
    }, "26-770145");
    const classChanges = editsFromAllFlowCsv(classCsv, { atrFiles: classFiles });
    expect(classChanges).toEqual(expect.arrayContaining([
      {
        study: "atr",
        loc: "a003",
        interval: INTERVALS[0],
        movement: "NT",
        classKey: "FHWA2",
        from: 7,
        to: 20,
      },
    ]));
    expect(classChanges.some((change) => change.loc === "a004")).toBe(false);
  });

  it("matches AM/PM interval labels to the file clock", () => {
    const files = [tmcFile("001")];
    const csv = [
      "Unit Type:,Cars",
      "Location:,001",
      "TIME,NT",
      "5/5/2026 7:00 AM,9",
    ].join("\n");
    expect(editsFromAllFlowCsv(csv, { tmcFiles: files })).toEqual([
      {
        study: "tmc",
        loc: "001",
        interval: INTERVALS[0],
        movement: "NT",
        classKey: "car",
        from: 3,
        to: 9,
      },
    ]);
  });

  it("matches Excel times that include seconds, and a combined Location id", () => {
    const files = [tmcFile("001")];
    const csv = [
      "Unit Type:,Cars",
      "Location:,26-120066-001",
      "TIME,NT",
      "5/5/2026 7:00:00,9",
    ].join("\n");
    expect(editsFromAllFlowCsv(csv, { tmcFiles: files })).toEqual([
      {
        study: "tmc",
        loc: "001",
        interval: INTERVALS[0],
        movement: "NT",
        classKey: "car",
        from: 3,
        to: 9,
      },
    ]);
  });

  it("imports a TMC Excel workbook without treating it as ATR", () => {
    const files = [tmcFile("001")];
    const workbook = XLSX.read(tmcFileCsv({ ...files[0], series: { NT: { values: [9, 3] } } }), { type: "string" });
    expect(editsFromAllFlowWorkbook(workbook, { tmcFiles: files })).toEqual([
      {
        study: "tmc",
        loc: "001",
        interval: INTERVALS[0],
        movement: "NT",
        classKey: "car",
        from: 3,
        to: 9,
      },
    ]);
  });

  it("imports ATR Volume and Class xlsx workbooks on two locs", () => {
    const volumeOnly = (loc, id) => {
      const { class_keys: _keys, class_series: _classes, ...volume } = atrFile(loc, id);
      return volume;
    };
    const volumeFiles = [volumeOnly("a003", "003"), volumeOnly("a004", "004")];
    const volumeWb = atrVolumeWorkbook({
      ...volumeFiles[0],
      series: { NT: { values: [40, 10] } },
    }, "26-770145");
    const volumeChanges = editsFromAllFlowWorkbook(volumeWb, { atrFiles: volumeFiles });
    expect(volumeChanges).toEqual([
      {
        study: "atr",
        loc: "a003",
        interval: INTERVALS[0],
        movement: "NT",
        classKey: "",
        from: 10,
        to: 40,
      },
    ]);

    const classFiles = [atrFile("a003", "003"), atrFile("a004", "004")];
    const classWb = atrClassWorkbook({
      ...classFiles[0],
      class_series: { NT: { FHWA2: { values: [20, 8] } } },
    }, "26-770145");
    expect(classWb.SheetNames).toEqual(["NT", "Totals"]);
    const classChanges = editsFromAllFlowWorkbook(classWb, { atrFiles: classFiles });
    expect(classChanges).toEqual(expect.arrayContaining([
      {
        study: "atr",
        loc: "a003",
        interval: INTERVALS[0],
        movement: "NT",
        classKey: "FHWA2",
        from: 7,
        to: 20,
      },
    ]));
    expect(classChanges.some((change) => change.loc === "a004")).toBe(false);
  });

  it("moves the volume with an imported class edit and skips the computed Totals sheet", () => {
    const classFiles = [atrFile("a003", "003"), atrFile("a004", "004")];
    const classWb = atrClassWorkbook({
      ...classFiles[0],
      class_series: { NT: { FHWA2: { values: [20, 8] } } },
      series: { NT: { values: [99, 99] } },
    }, "26-770145");
    const changes = editsFromAllFlowWorkbook(classWb, { atrFiles: classFiles });
    expect(changes).toEqual([
      {
        study: "atr", loc: "a003", interval: INTERVALS[0], movement: "NT", classKey: "FHWA2", from: 7, to: 20,
      },
      {
        study: "atr", loc: "a003", interval: INTERVALS[0], movement: "NT", classKey: "", from: 10, to: 23,
      },
    ]);
  });
});

describe("importResultFromFile", () => {
  const files = { tmcFiles: [tmcFile("001"), tmcFile("014")] };

  it.each(["notes.txt", "export.zip", "counts.xlsx", "counts.xls", "counts"])(
    "rejects %s because it is not a CSV file",
    async (name) => {
      const result = await importResultFromFile(new File(["x"], name), files);
      expect(result.ok).toBe(false);
      expect(result.text).toMatch(/not a CSV file/);
    },
  );

  it.each([
    ["has no bytes", ""],
    ["has only spaces and line breaks", "  \n\r\n  \n"],
    ["has only commas", ",,,\n,,,\n"],
  ])("rejects an empty CSV (%s)", async (_label, text) => {
    const result = await importResultFromFile(new File([text], "empty.csv"), files);
    expect(result).toEqual({ ok: false, text: "Import failed. That CSV file is empty." });
  });

  it.each([
    ["binary bytes", "Unit Type,Cars\u0000\u0000\nLocation,001\nTime,NT\n"],
    ["a broken character", "Unit Type,Cars\nLocation,001\nTime,N\uFFFDT\n"],
    ["a quote that never closes", 'Unit Type,"Cars\nLocation,001\nTime,NT\n5/5/2026 7:00,3\n'],
  ])("rejects a corrupted CSV (%s)", async (_label, text) => {
    const result = await importResultFromFile(new File([text], "broken.csv"), files);
    expect(result).toEqual({ ok: false, text: "Import failed. That CSV file is corrupted and could not be read." });
  });

  it.each([
    ["plain rows", "nothing,here\n1,2\n"],
    ["a header with no count block", "Time,NT,ST\n5/5/2026 7:00,3,4\n"],
    ["a location with no Time header", "Unit Type,Cars\nLocation,001\n"],
  ])("rejects a CSV outside the export template (%s)", async (_label, text) => {
    const result = await importResultFromFile(new File([text], "other.csv"), files);
    expect(result.ok).toBe(false);
    expect(result.text).toMatch(/does not match the Edit data export template/);
  });
  it("returns the changes and a success message for a matching export", async () => {
    const exported = tmcFilesCsv([tmcFile("001", [9, 3]), tmcFile("014", [3, 12])]);
    const result = await importResultFromFile(new File([exported], "edited.csv"), files);
    expect(result.ok).toBe(true);
    expect(result.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ loc: "001", to: 9 }),
      expect.objectContaining({ loc: "014", to: 12 }),
    ]));
    expect(result.changes).toHaveLength(4);
    expect(result.text).toBe("Import succeeded. 4 matching counts applied.");
  });

  it("succeeds when the CSV matches the original counts, so Import can restore them", async () => {
    const exported = tmcFilesCsv(files.tmcFiles);
    const result = await importResultFromFile(new File([exported], "original.csv"), files);
    expect(result.ok).toBe(true);
    expect(result.changes.every((change) => change.to === change.from)).toBe(true);
    expect(result.text).toMatch(/^Import succeeded\./);
  });

  it("reports a CSV of the right template with no matching counts for this study", async () => {
    const exported = tmcFilesCsv([tmcFile("077")]);
    const result = await importResultFromFile(new File([exported], "other-study.csv"), files);
    expect(result.ok).toBe(false);
    expect(result.text).toMatch(/No matching counts/);
  });

  it.each([
    [
      "TMC",
      { tmcFiles: [tmcFile("001"), tmcFile("014")] },
      [
        "Unit Type:,Cars",
        "Location:,001",
        "TIME,NT",
        "5/5/2026 7:00,9.5",
      ].join("\n"),
    ],
    [
      "TMC letters",
      { tmcFiles: [tmcFile("001"), tmcFile("014")] },
      [
        "Unit Type:,Cars",
        "Location:,014",
        "TIME,NT",
        "5/5/2026 7:00,abc",
      ].join("\n"),
    ],
    [
      "ATR volume",
      { atrFiles: [atrFile("a003", "003"), atrFile("a004", "004")] },
      [
        "Project ID & Loc,26-770145-003",
        "TIME,NT",
        "5/5/2026 7:00,10.25",
      ].join("\n"),
    ],
    [
      "ATR class",
      { atrFiles: [atrFile("a003", "003"), atrFile("a004", "004")] },
      [
        "Sheet,NT",
        "Project ID & Loc,26-770145-004",
        "TIME,FHWA2,Total",
        "5/5/2026 7:00,nope,8",
      ].join("\n"),
    ],
  ])("rejects %s counts that Edit data would not accept", async (_label, studyFiles, text) => {
    const result = await importResultFromFile(new File([text], "edited.csv"), studyFiles);
    expect(result.ok).toBe(false);
    expect(result.changes).toBeUndefined();
    expect(result.text).toMatch(/whole numbers/);
    expect(result.text).not.toMatch(/No matching counts/);
  });

  it("rejects a TMC template that mixes a valid count with a letter cell", async () => {
    const text = [
      "Unit Type:,Cars",
      "Location:,001",
      "TIME,NT",
      "5/5/2026 7:00,9",
      "5/5/2026 7:15,xx",
    ].join("\n");
    const result = await importResultFromFile(new File([text], "edited.csv"), files);
    expect(result.ok).toBe(false);
    expect(result.changes).toBeUndefined();
    expect(result.text).toMatch(/whole numbers/);
  });
});