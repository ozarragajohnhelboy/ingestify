import { describe, expect, it } from "vitest";
import {
  buildBtDestinationPrefix,
  buildBtGeneratedUploadPlan,
  filterBtRestrictedFolderPickItems,
  inferBtFolderPickRootFromItems,
  isBtRestrictedFolderPickRoot,
  shouldQueueBtRestrictedFolderPickPath,
  btFolderPickIncludesCanonicalFlowedCsv,
  btFolderPickIsPlottableCsvOnly,
  btMixedFolderPickRequiresFlowedCsvLayout,
  BT_UPLOAD_FILE_BUCKET,
  classifyBtUploadFileBucket,
  isBtUploadPlotBucket,
  selectionPathsIncludeFlowedFolder,
  btGeneratedObjectPath,
  isDayFolderSegment,
  buildDestinationPrefix,
  buildGeneratedUploadPlan,
  btDbPlotType,
  checkProjectIdMajorityMismatch,
  classifyFileItem,
  createBtDbPlotTypeFn,
  dbPlotType,
  extractMalformedProjectIdToken,
  extractProjectCodeFromTrjFolder,
  extractProjectCodeFromPath,
  extractProjectCodeFromFileName,
  extractProjectCodesFromFileName,
  filterBtPlottableCsvUploads,
  findCsvFilesWithMalformedProjectId,
  findFilesWithoutProjectCode,
  findFilesWithProjectCodeMismatch,
  formatFromFolderDisplayPath,
  getBaseName,
  getExtension,
  buildBtProjectCodeGroups,
  btProjectFileSignature,
  filterFileItemsByProjectCode,
  getMixedProjectCodesSummary,
  getPathInsideSelectedRoot,
  groupUploadedByExtension,
  inferDominantManualCountProject,
  inferDominantProjectCode,
  inferTrjProjectIdFromLocalFolder,
  isBtAnyCsvPath,
  isBtBareFilePickManualCountCsvPath,
  isBtCanonicalFlowedDirectoryCsvPath,
  isBtDirectChildOfUploadedFolder,
  isBtPreUploadCheckCsvPath,
  resolveBtPreUploadCsvMode,
  isBtCountFolderCsvValidationPath,
  isBtDayFolderCsvDirectoryPath,
  isBtFlowedCsvDatabasePath,
  isBtFlowedNonCsvSiblingCountPath,
  isBtFlowedCsvPath,
  isBtStandaloneCsvDirectoryPath,
  isBtStrictCountCsvFolderPathForSelection,
  isBtLocationsListPath,
  isBtManualCountCsvFileName,
  isBtManualCountCsvInScope,
  isBtPlottableManualCountCsvPath,
  isBtKmzPath,
  isKmzFile,
  isLocationsListExcel,
  isLocationsListPlotPath,
  isNumericProjectIdInput,
  isSafePathSegment,
  isTrjIdInput,
  normalizeTypedProjectBase,
  parseDeliverableIdsFromFileName,
  parseProjectInput,
  resolveBtManualCountCsvScope,
  sanitizeProjectIdInput,
  shouldQueueBtFolderUploadDatabasePath,
  sanitizeTrjIdInput,
} from "@/lib/uploadClassification.js";

describe("sanitizeProjectIdInput", () => {
  it("keeps letters, digits, and hyphens, uppercasing letters", () => {
    expect(sanitizeProjectIdInput("26-nys720x!")).toBe("26-NYS720X");
  });
});

describe("parseDeliverableIdsFromFileName", () => {
  it("parses project and padded location from deliverable stem", () => {
    expect(
      parseDeliverableIdsFromFileName(
        "26-120066-001 Country Hallow Dr West & W Waters Ave_CR 584_FDOT.xlsx",
      ),
    ).toEqual({ projectId: "26-120066", locationId: "001" });
    expect(parseDeliverableIdsFromFileName("25-360169 - 162042 Weekend.xlsx")).toEqual({
      projectId: "25-360169",
      locationId: "162042",
    });
  });

  it("returns project only when location suffix is absent", () => {
    expect(parseDeliverableIdsFromFileName("26-120066 Total.xlsx")).toEqual({
      projectId: "26-120066",
      locationId: "",
    });
  });

  it("pads short location ids to three digits", () => {
    expect(parseDeliverableIdsFromFileName("26-120066-1 AM.xlsx")).toEqual({
      projectId: "26-120066",
      locationId: "001",
    });
  });

  it("returns empty ids when filename has no project token", () => {
    expect(parseDeliverableIdsFromFileName("Peak Summary.xlsx")).toEqual({
      projectId: "",
      locationId: "",
    });
  });

  it("parses standalone location id from dash suffix without project code", () => {
    expect(
      parseDeliverableIdsFromFileName(
        "J.L. Long Middle School_6116 Reiger Ave - 053.xlsx",
      ),
    ).toEqual({ projectId: "", locationId: "053" });
    expect(parseDeliverableIdsFromFileName("#2025-90 Anita Street & Matilda Street-012.xlsx")).toEqual({
      projectId: "",
      locationId: "012",
    });
    expect(parseDeliverableIdsFromFileName("Coles Manor Pl_NO N Carroll Ave-005.xls")).toEqual({
      projectId: "",
      locationId: "005",
    });
    expect(parseDeliverableIdsFromFileName("32333E1.PRN")).toEqual({
      projectId: "",
      locationId: "32333",
    });
    expect(parseDeliverableIdsFromFileName("19284N.prn")).toEqual({
      projectId: "",
      locationId: "19284",
    });
    expect(parseDeliverableIdsFromFileName("19284.prn")).toEqual({
      projectId: "",
      locationId: "19284",
    });
    expect(parseDeliverableIdsFromFileName("311000284.prn")).toEqual({
      projectId: "",
      locationId: "311000284",
    });
  });

  it("does not confuse street numbers with location id when dash suffix exists", () => {
    expect(
      parseDeliverableIdsFromFileName("J.L. Long Middle School_6116 Reiger Ave - 053.xlsx").locationId,
    ).toBe("053");
    expect(parseDeliverableIdsFromFileName("6116 Reiger Ave.xlsx")).toEqual({
      projectId: "",
      locationId: "",
    });
  });

  it("parses alphanumeric project ids with optional location", () => {
    expect(parseDeliverableIdsFromFileName("26-NYS720-12 Peak.xlsx")).toEqual({
      projectId: "26-NYS720",
      locationId: "012",
    });
    expect(parseDeliverableIdsFromFileName("26-ABCDEF Total.xlsx")).toEqual({
      projectId: "26-ABCDEF",
      locationId: "",
    });
  });
});

describe("parseProjectInput", () => {
  it("parses project with location extension", () => {
    expect(parseProjectInput("26-430064-001")).toEqual(["26-430064", "001"]);
  });

  it("parses alphanumeric project ids", () => {
    expect(parseProjectInput("26-NYS720")).toEqual(["26-NYS720"]);
    expect(parseProjectInput("26-380034NYS")).toEqual(["26-380034NYS"]);
  });

  it("rejects invalid project id", () => {
    expect(parseProjectInput("bad")).toBeNull();
  });
});

describe("isNumericProjectIdInput", () => {
  it("accepts YY-NNNNNN", () => {
    expect(isNumericProjectIdInput("26-430064")).toBe(true);
  });

  it("accepts alphanumeric YY-XXXXXX and longer codes", () => {
    expect(isNumericProjectIdInput("26-NYS720")).toBe(true);
    expect(isNumericProjectIdInput("26-380034NYS")).toBe(true);
    expect(isNumericProjectIdInput("26-nys72")).toBe(false);
  });
});

describe("buildBtDestinationPrefix", () => {
  it("builds moved-from-storage path", () => {
    expect(buildBtDestinationPrefix(["26-430064"])).toBe("moved-from-storage/26-430064");
  });
});

describe("isBtFlowedCsvPath", () => {
  it("matches Flowed/csv csv paths", () => {
    expect(isBtFlowedCsvPath("26-430064/Flowed/csv/Cars/file.csv")).toBe(true);
  });

  it("matches Flowed/csv at the start of a generated path", () => {
    expect(isBtFlowedCsvPath("Flowed/csv/Cars/file.csv")).toBe(true);
  });

  it("rejects non-csv under Flowed", () => {
    expect(isBtFlowedCsvPath("26-430064/Flowed/notes/readme.txt")).toBe(false);
  });
});

describe("normalizeTypedProjectBase", () => {
  it("extracts base NN-NNNNNN from extended project id", () => {
    expect(normalizeTypedProjectBase("26-430064-001")).toBe("26-430064");
  });

  it("strips letter suffixes glued onto YY-NNNNNN", () => {
    expect(normalizeTypedProjectBase("26-380034NYS")).toBe("26-380034");
    expect(normalizeTypedProjectBase("26-120066ALT")).toBe("26-120066");
  });

  it("keeps alphanumeric YY-XXXXXX bases that are not pure digit cores", () => {
    expect(normalizeTypedProjectBase("26-NYS720EXTRA")).toBe("26-NYS720EXTRA");
    expect(normalizeTypedProjectBase("26-ABCDEF")).toBe("26-ABCDEF");
  });

  it("returns the normalized string when no YY- prefix base matches", () => {
    expect(normalizeTypedProjectBase("FOOBAR")).toBe("FOOBAR");
    expect(normalizeTypedProjectBase("")).toBeNull();
  });
});

describe("findFilesWithProjectCodeMismatch", () => {
  it("flags files whose filename project code differs from typed id", () => {
    const items = [
      { relativePath: "26-450017 Cars-001.csv" },
      { relativePath: "26-450017 Cars-002.csv" },
      { relativePath: "25-140415 Bikes-001.csv" },
    ];
    const mismatched = findFilesWithProjectCodeMismatch(items, "26-450017");
    expect(mismatched).toHaveLength(1);
    expect(mismatched[0].fileName).toBe("25-140415 Bikes-001.csv");
    expect(mismatched[0].fileProjectCode).toBe("25-140415");
    expect(mismatched[0].expectedProjectCode).toBe("26-450017");
  });

  it("returns empty when all files match typed id", () => {
    const items = [
      { relativePath: "26-450017 Cars-001.csv" },
      { relativePath: "26-450017 Bikes-001.csv" },
    ];
    expect(findFilesWithProjectCodeMismatch(items, "26-450017")).toEqual([]);
  });

  it("treats ALT/SYNCHRO/TRAFFIX glued suffixes as the same project", () => {
    const items = [
      { relativePath: "26-120066 Cars-001.csv" },
      { relativePath: "26-120066ALT Synchro-001.kmz" },
      { relativePath: "26-120066SYNCHRO report.xlsx" },
      { relativePath: "26-120066TRAFFIX export.xls" },
    ];
    expect(findFilesWithProjectCodeMismatch(items, "26-120066")).toEqual([]);
  });

  it("flags mismatched files in folder upload paths", () => {
    const items = [
      { relativePath: "26-450017/Cars/26-450017 Cars-001.csv" },
      { relativePath: "26-450017/Bikes/25-140415 Bikes-001.csv" },
    ];
    const mismatched = findFilesWithProjectCodeMismatch(items, "26-450017");
    expect(mismatched).toHaveLength(1);
    expect(mismatched[0].fileProjectCode).toBe("25-140415");
  });
});

describe("extractProjectCodesFromFileName", () => {
  it("returns every YY-NNNNNN in the file name", () => {
    expect(extractProjectCodesFromFileName("26-240035 26-240036 ATR Google Map.kmz")).toEqual([
      "26-240035",
      "26-240036",
    ]);
    expect(extractProjectCodeFromFileName("26-240035 26-240036 ATR Google Map.kmz")).toBe("26-240035");
  });

  it("still returns one id when the name has only one", () => {
    expect(extractProjectCodesFromFileName("26-450017 TMC Google Map.kmz")).toEqual(["26-450017"]);
  });
});

describe("extractProjectCodeFromPath", () => {
  it("reads project code from parent folder when filename has none", () => {
    expect(extractProjectCodeFromPath("26-450017/Cars/data.csv")).toBe("26-450017");
  });

  it("prefers filename project code over folder", () => {
    expect(extractProjectCodeFromPath("26-450017/Cars/25-140415 Bikes-001.csv")).toBe("25-140415");
  });

  it("strips letter suffixes glued onto YY-NNNNNN in filenames and folders", () => {
    expect(extractProjectCodeFromPath("26-120066ALT Synchro.kmz")).toBe("26-120066");
    expect(extractProjectCodeFromPath("26-120066SYNCHRO/file.xlsx")).toBe("26-120066");
    expect(extractProjectCodeFromPath("26-120066TRAFFIX/report.xls")).toBe("26-120066");
  });
});

describe("extractProjectCodeFromTrjFolder", () => {
  it("extracts a project code from a selected GCS folder path", () => {
    expect(extractProjectCodeFromTrjFolder("moved-from-storage/26-430064")).toBe("26-430064");
    expect(extractProjectCodeFromTrjFolder("archive/26-NYS720/TRJ")).toBe("26-NYS720");
  });

  it("returns empty when the selected folder has no project code", () => {
    expect(extractProjectCodeFromTrjFolder("moved-from-storage/Test100")).toBe("");
  });
});

describe("malformed project id detection", () => {
  it("flags project ids with too few digits", () => {
    expect(extractMalformedProjectIdToken("26-30014 Bikes-001.csv")).toBe("26-30014");
  });

  it("flags project ids that are too short", () => {
    expect(extractMalformedProjectIdToken("26-0234J Bikes-001.csv")).toBe("26-0234J");
  });

  it("accepts alphanumeric YY-XXXXXX as valid", () => {
    expect(extractMalformedProjectIdToken("26-0234JI Bikes-001.csv")).toBeNull();
  });

  it("ignores valid project ids", () => {
    expect(extractMalformedProjectIdToken("26-430064 Bikes-001.csv")).toBeNull();
  });

  it("finds csv files with malformed project ids in a folder selection", () => {
    const rows = findCsvFilesWithMalformedProjectId([
      { relativePath: "26-30014/Cars/26-30014 Bikes-001.csv" },
      { relativePath: "26-430064/Cars/26-430064 Bikes-001.csv" },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].projectIdHint).toBe("26-30014");
  });

  it("with plottableOnly, skips malformed CSVs outside CSV/Flowed/CSV count folders", () => {
    const rows = findCsvFilesWithMalformedProjectId(
      [
        { relativePath: "Export/26-30014 export.csv" },
        { relativePath: "Flowed/CSV/26-30014 Cars-001.csv" },
      ],
      { plottableOnly: true },
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].relativePath).toBe("Flowed/CSV/26-30014 Cars-001.csv");
  });
});

describe("getMixedProjectCodesSummary", () => {
  it("detects multiple project codes in one selection", () => {
    const items = [
      { relativePath: "26-450017 Cars-001.csv" },
      { relativePath: "25-140415 Bikes-001.csv" },
    ];
    const summary = getMixedProjectCodesSummary(items);
    expect(summary?.codes).toHaveLength(2);
    expect(summary?.codes.map((row) => row.code).sort()).toEqual(["25-140415", "26-450017"]);
  });

  it("does not treat ALT/SYNCHRO/TRAFFIX variants as multiple projects", () => {
    const items = [
      { relativePath: "26-120066 Cars-001.csv" },
      { relativePath: "26-120066ALT layout.kmz" },
      { relativePath: "26-120066SYNCHRO am.xlsx" },
      { relativePath: "26-120066TRAFFIX pm.xls" },
    ];
    expect(getMixedProjectCodesSummary(items)).toBeNull();
    expect(inferDominantProjectCode(items)?.code).toBe("26-120066");
  });
});

describe("buildBtProjectCodeGroups", () => {
  it("groups files by detected project code with extension counts", () => {
    const items = [
      { relativePath: "25-010051/Cars/25-010051 Cars-001.csv" },
      { relativePath: "25-010051/Data/report.xlsx" },
      { relativePath: "25-010052/Cars/25-010052 Cars-001.csv" },
    ];
    const groups = buildBtProjectCodeGroups(items);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ code: "25-010051", count: 2 });
    expect(groups[0].byExtension).toEqual(
      expect.arrayContaining([
        [".csv", 1],
        [".xlsx", 1],
      ]),
    );
    expect(groups[1]).toMatchObject({ code: "25-010052", count: 1 });
  });

  it("returns an empty list for empty or missing selections", () => {
    expect(buildBtProjectCodeGroups([])).toEqual([]);
    expect(buildBtProjectCodeGroups(null)).toEqual([]);
    expect(buildBtProjectCodeGroups(undefined)).toEqual([]);
  });

  it("uses file.name when relativePath is missing", () => {
    const groups = buildBtProjectCodeGroups([{ file: { name: "25-010052 Cars-001.csv" } }]);
    expect(groups).toEqual([
      expect.objectContaining({
        code: "25-010052",
        count: 1,
        byExtension: [[".csv", 1]],
      }),
    ]);
  });

  it("counts extensionless files under (no extension)", () => {
    const groups = buildBtProjectCodeGroups([{ relativePath: "25-010051/README" }]);
    expect(groups[0].byExtension).toEqual([["(no extension)", 1]]);
  });

  it("includes unassigned files without a project code", () => {
    const groups = buildBtProjectCodeGroups([
      { relativePath: "notes/readme.txt" },
      { relativePath: "25-010051/Cars/25-010051 Cars-001.csv" },
    ]);
    expect(groups).toHaveLength(2);
    expect(groups.some((group) => group.code === null && group.label === "Unassigned")).toBe(true);
  });

  it("can return only an unassigned group", () => {
    const groups = buildBtProjectCodeGroups([
      { relativePath: "notes/readme.txt" },
      { relativePath: "archive/export" },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      code: null,
      label: "Unassigned",
      count: 2,
    });
  });

  it("merges multiple files into the same project group", () => {
    const groups = buildBtProjectCodeGroups([
      { relativePath: "25-010051/a.csv" },
      { relativePath: "25-010051/b.xlsx" },
      { relativePath: "25-010051/c.csv" },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].count).toBe(3);
    expect(groups[0].byExtension).toEqual(
      expect.arrayContaining([
        [".csv", 2],
        [".xlsx", 1],
      ]),
    );
  });

  it("sorts groups by file count then project code", () => {
    const groups = buildBtProjectCodeGroups([
      { relativePath: "25-010053/x.csv" },
      { relativePath: "25-010051/a.csv" },
      { relativePath: "25-010051/b.csv" },
      { relativePath: "25-010052/y.csv" },
    ]);
    expect(groups.map((group) => group.code)).toEqual(["25-010051", "25-010052", "25-010053"]);
  });

  it("supports mixed nested folder picks like 25-010051/25-010051", () => {
    const items = [
      { relativePath: "25-010051/25-010051/Cars/25-010051 Cars-001.csv" },
      { relativePath: "25-010051/25-010051/Data/25-010051 report.xlsx" },
      { relativePath: "25-010051/25-010052/Cars/25-010052 Cars-001.csv" },
      { relativePath: "25-010051/25-010053/Cars/25-010053 Cars-001.csv" },
    ];
    const groups = buildBtProjectCodeGroups(items);
    expect(getMixedProjectCodesSummary(items)?.codes).toHaveLength(3);
    expect(groups.map((group) => group.code)).toEqual(["25-010051", "25-010052", "25-010053"]);
    expect(filterFileItemsByProjectCode(items, "25-010051")).toHaveLength(2);
    expect(filterFileItemsByProjectCode(items, "25-010052")).toHaveLength(1);
    expect(filterFileItemsByProjectCode(items, "25-010053")).toHaveLength(1);
  });
});

describe("btProjectFileSignature", () => {
  it("returns empty signature for empty selections", () => {
    expect(btProjectFileSignature([])).toBe("");
    expect(btProjectFileSignature(null)).toBe("");
  });

  it("changes when file membership or metadata changes", () => {
    const itemsA = [
      { relativePath: "26-010051/a.csv", file: { size: 100, lastModified: 1 } },
      { relativePath: "26-010051/b.csv", file: { size: 200, lastModified: 2 } },
    ];
    const itemsB = [
      { relativePath: "26-010051/a.csv", file: { size: 100, lastModified: 1 } },
    ];
    const sigA = btProjectFileSignature(itemsA);
    const sigB = btProjectFileSignature(itemsB);
    expect(sigA).not.toBe(sigB);
    expect(btProjectFileSignature(itemsA)).toBe(sigA);
  });
});

describe("filterFileItemsByProjectCode", () => {
  it("returns only files matching the requested project code", () => {
    const items = [
      { relativePath: "25-010051/Cars/25-010051 Cars-001.csv" },
      { relativePath: "25-010052/Cars/25-010052 Cars-001.csv" },
    ];
    const filtered = filterFileItemsByProjectCode(items, "25-010051");
    expect(filtered).toHaveLength(1);
    expect(filtered[0].relativePath).toContain("25-010051");
  });

  it("returns empty when project code is blank or items are missing", () => {
    expect(filterFileItemsByProjectCode(null, "25-010051")).toEqual([]);
    expect(filterFileItemsByProjectCode([], "25-010051")).toEqual([]);
    expect(filterFileItemsByProjectCode([{ relativePath: "25-010051/a.csv" }], "")).toEqual([]);
    expect(filterFileItemsByProjectCode([{ relativePath: "25-010051/a.csv" }], "  ")).toEqual([]);
  });

  it("matches case-insensitively and ignores non-matching files", () => {
    const items = [
      { relativePath: "25-010051/Cars/25-010051 Cars-001.csv" },
      { relativePath: "25-010052/Cars/25-010052 Cars-001.csv" },
      { relativePath: "notes/readme.txt" },
    ];
    expect(filterFileItemsByProjectCode(items, "25-010051")).toHaveLength(1);
    expect(filterFileItemsByProjectCode(items, "25-010052")).toHaveLength(1);
    expect(filterFileItemsByProjectCode(items, "25-010051")).not.toEqual(
      filterFileItemsByProjectCode(items, "25-010052"),
    );
  });

  it("uses file.name when relativePath is missing", () => {
    const filtered = filterFileItemsByProjectCode(
      [{ file: { name: "25-010053 Cars-001.csv" } }],
      "25-010053",
    );
    expect(filtered).toHaveLength(1);
  });

  it("excludes files whose path does not resolve to the requested project", () => {
    const filtered = filterFileItemsByProjectCode(
      [{ relativePath: "notes/readme.txt" }],
      "25-010051",
    );
    expect(filtered).toEqual([]);
  });
});

describe("folder upload without embedded project codes", () => {
  const items = [
    { relativePath: "manual-counts/Manual-counts/Cars/Cars-001.csv" },
    { relativePath: "manual-counts/Data Archive BT/Export/report.xlsx" },
    { relativePath: "manual-counts/screenshots/site.jpg" },
  ];

  it("does not flag mismatch when files lack NN-NNNNNN in path", () => {
    expect(findFilesWithProjectCodeMismatch(items, "26-430064")).toEqual([]);
  });

  it("does not report mixed codes when no file embeds a project id", () => {
    expect(getMixedProjectCodesSummary(items)).toBeNull();
  });
});

describe("isBtFlowedCsvPath", () => {
  it("recognizes Flowed/CSV manual-count paths only", () => {
    expect(isBtFlowedCsvPath("Data Archive BT/Flowed/csv/Bikes/26-120066 Bikes-001.csv")).toBe(true);
    expect(isBtFlowedCsvPath("CSV/26-120066 Bikes-001.csv")).toBe(false);
    expect(isBtFlowedCsvPath("Flowed/CSV/26-120066 Cars-002.csv")).toBe(true);
  });

  it("rejects non-csv extensions and Flowed folders outside CSV/", () => {
    expect(isBtFlowedCsvPath("CSV/notes.txt")).toBe(false);
    expect(isBtFlowedCsvPath("Flowed/Bikes/26-120066 Bikes-001.csv")).toBe(false);
    expect(isBtFlowedCsvPath("26-120066Synchro_AM.csv")).toBe(false);
    expect(isBtFlowedCsvPath("")).toBe(false);
  });
});

describe("resolveBtManualCountCsvScope", () => {
  it("prefers flowed scope when Flowed/csv present", () => {
    expect(
      resolveBtManualCountCsvScope([
        "26-430064/Flowed/csv/Cars/26-430064 Cars-001.csv",
        "26-430064/other.csv",
      ])
    ).toBe("flowed");
  });

  it("prefers flowed scope when Flowed is the pick root (CSV/ subfolder only)", () => {
    expect(
      resolveBtManualCountCsvScope(["CSV/26-120066 Bikes-001.csv"], {
        filePickMode: "folder",
        pickRoot: "Flowed",
      }),
    ).toBe("flowed");
    expect(
      resolveBtManualCountCsvScope(["26-120066Synchro_AM.csv", "CSV/26-120066 Bikes-001.csv"]),
    ).toBe("flowed");
    expect(isBtFlowedCsvPath("CSV/26-120066 Bikes-001.csv")).toBe(false);
    expect(isBtFlowedCsvPath("26-120066Synchro_AM.csv")).toBe(false);
    expect(
      isBtManualCountCsvInScope("26-120066Synchro_AM.csv", "flowed"),
    ).toBe(false);
  });

  it("does not plot CSVs outside folders whose names contain CSV", () => {
    expect(resolveBtManualCountCsvScope(["26-430064/Manual-counts/Cars/a.csv"])).toBe("none");
    expect(isBtFlowedCsvPath("Day 1 CSV/26-120066 Cars-002.csv")).toBe(false);
    expect(isBtFlowedCsvPath("Day 2 CSV/Cars/26-120066 Bikes-001.csv")).toBe(false);
    expect(isBtFlowedCsvPath("Day 1/Cars/26-120066 Cars-001.csv")).toBe(false);
    expect(isBtFlowedCsvPath("Data Archive BT/Processed/CSV/26-120066 Bikes-001.csv")).toBe(false);
    expect(isBtFlowedCsvPath("Processed/CSV/26-120066 Cars-002.csv")).toBe(false);
    expect(isBtFlowedCsvPath("Data Archive BT/Export/26-120066 Bikes-001.csv")).toBe(false);
    expect(
      isBtFlowedCsvPath("Data Archive BT/Export/Flowed/CSV/26-120066 Cars-002.csv"),
    ).toBe(false);
  });

  it("isBtCountFolderCsvValidationPath scopes empty/corrupt checks to count folders", () => {
    expect(
      isBtCountFolderCsvValidationPath("Data Archive BT/Flowed/CSV/26-120066 Cars-002.csv"),
    ).toBe(true);
    expect(isBtCountFolderCsvValidationPath("26-430064/Notes BT/bad.csv")).toBe(false);
    expect(isBtCountFolderCsvValidationPath("26-120066Synchro_AM.csv")).toBe(false);
    expect(
      isBtCountFolderCsvValidationPath("CSV/26-120066 Bikes-001.csv", {
        filePickMode: "folder",
        pickRoot: "Flowed",
        selectionPaths: ["CSV/26-120066 Bikes-001.csv"],
      }),
    ).toBe(true);
    expect(
      isBtDayFolderCsvDirectoryPath("Counted Data 26-510022 Day 3/CSV/Bikes/26-510022 Bikes-001.csv"),
    ).toBe(true);
    expect(isBtDayFolderCsvDirectoryPath("Day 1 CSV/26-020098 Cars-001.csv")).toBe(true);
    expect(
      isBtDayFolderCsvDirectoryPath("Day 2 CSV/Cars/26-120066 Bikes-001.csv"),
    ).toBe(true);
    expect(
      isBtCountFolderCsvValidationPath("Day 1 CSV/26-020098 Cars-001.csv", {
        selectionPaths: ["Day 1 CSV/26-020098 Cars-001.csv"],
      }),
    ).toBe(true);
    expect(
      isBtCountFolderCsvValidationPath(
        "Counted Data 26-510022 Day 3/CSV/Bikes/26-510022 Bikes-001.csv",
        { selectionPaths: ["Counted Data 26-510022 Day 3/CSV/Bikes/26-510022 Bikes-001.csv"] },
      ),
    ).toBe(true);
    expect(
      isBtCountFolderCsvValidationPath("26-120066 Cars-001.csv", { filePickMode: "files" }),
    ).toBe(true);
    expect(
      isBtCountFolderCsvValidationPath("notes.csv", { filePickMode: "files" }),
    ).toBe(false);
  });

  it("isBtCanonicalFlowedDirectoryCsvPath accepts Flowed/CSV and rejects Export/Flowed/CSV", () => {
    expect(isBtCanonicalFlowedDirectoryCsvPath("Flowed/CSV/26-120066 Cars-002.csv")).toBe(true);
    expect(
      isBtCanonicalFlowedDirectoryCsvPath("Data Archive BT/Flowed/CSV/Bikes/26-120066 Bikes-003.csv"),
    ).toBe(true);
    expect(
      isBtCanonicalFlowedDirectoryCsvPath("Data Archive BT/Export/Flowed/CSV/26-120066 Cars-002.csv"),
    ).toBe(false);
  });

  it("isBtStrictCountCsvFolderPathForSelection allows only Flowed/CSV paths", () => {
    const selection = [
      "Flowed/CSV/26-120066 Cars-002.csv",
      "Counted Data 26-510022 Day 3/CSV/Bikes/26-510022 Bikes-001.csv",
      "CSV/26-120066 Bikes-001.csv",
    ];
    expect(isBtStrictCountCsvFolderPathForSelection(selection[0], selection)).toBe(true);
    expect(isBtStrictCountCsvFolderPathForSelection(selection[1], selection)).toBe(false);
    expect(isBtStrictCountCsvFolderPathForSelection(selection[2], selection)).toBe(false);
  });

  it("shouldQueueBtFolderUploadDatabasePath uses relativePath for Data Archive BT/Flowed/CSV", () => {
    expect(
      shouldQueueBtFolderUploadDatabasePath("26-430064/001/26-430064 Cars-001.csv", "26-430064", {
        relativePath: "26-430064/Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv",
      }),
    ).toBe(true);
    expect(
      shouldQueueBtFolderUploadDatabasePath("Flowed/CSV/26-430064 Cars-001.csv", "Day 1 CSV"),
    ).toBe(false);
    expect(
      shouldQueueBtFolderUploadDatabasePath("Export/26-430064 Cars-001.csv", "26-430064", {
        relativePath: "26-430064/Export/26-430064 Cars-001.csv",
      }),
    ).toBe(false);
    expect(
      shouldQueueBtFolderUploadDatabasePath("26-020098 Cars-001.csv", "Day 1 CSV", {
        relativePath: "Day 1 CSV/26-020098 Cars-001.csv",
      }),
    ).toBe(true);
    expect(
      shouldQueueBtFolderUploadDatabasePath("Bikes/26-120066 Bikes-001.csv", "Bikes", {
        relativePath: "Bikes/26-120066 Bikes-001.csv",
      }),
    ).toBe(true);
    expect(
      isBtFlowedNonCsvSiblingCountPath("Data Archive BT/Flowed/26-480110 Totals-001.csv"),
    ).toBe(true);
    expect(
      shouldQueueBtFolderUploadDatabasePath(
        "Data Archive BT/Flowed/26-480110 Totals-001.csv",
        "26-480110",
        { relativePath: "26-480110/Data Archive BT/Flowed/26-480110 Totals-001.csv" },
      ),
    ).toBe(false);
    expect(
      shouldQueueBtFolderUploadDatabasePath(
        "Data Archive BT/Flowed/CSV/26-480110 Cars-001.csv",
        "26-480110",
        { relativePath: "26-480110/Data Archive BT/Flowed/CSV/26-480110 Cars-001.csv" },
      ),
    ).toBe(true);
  });

  it("isBtStrictCountCsvFolderPathForSelection allows CSV/ when the batch is a CSV-folder pick", () => {
    const onlyRootCsv = ["CSV/26-120066 Bikes-001.csv"];
    expect(isBtStrictCountCsvFolderPathForSelection(onlyRootCsv[0], onlyRootCsv)).toBe(true);
  });

  it("isBtStandaloneCsvDirectoryPath and isBtFlowedCsvDatabasePath cover CSV-folder picks", () => {
    expect(isBtStandaloneCsvDirectoryPath("CSV/26-120066 Bikes-001.csv")).toBe(true);
    expect(isBtStandaloneCsvDirectoryPath("Flowed/CSV/26-120066 Bikes-001.csv")).toBe(false);
    expect(isBtBareFilePickManualCountCsvPath("26-120066 Bikes-001.csv")).toBe(true);
    expect(isBtBareFilePickManualCountCsvPath("CSV/26-120066 Bikes-001.csv")).toBe(false);
    expect(
      isBtFlowedCsvDatabasePath("CSV/26-120066 Bikes-001.csv", null, {
        selectionPaths: ["CSV/26-120066 Bikes-001.csv"],
      }),
    ).toBe(true);
    expect(
      isBtFlowedCsvDatabasePath("CSV/26-120066 Bikes-001.csv", null, {
        selectionPaths: ["CSV/26-120066 Bikes-001.csv"],
        pickRoot: "flowed",
      }),
    ).toBe(true);
    expect(isBtFlowedCsvDatabasePath("notes.csv", null, { pickRoot: "csv" })).toBe(false);
    expect(
      isBtStrictCountCsvFolderPathForSelection("26-120066 Bikes-001.csv", [
        "26-120066 Bikes-001.csv",
        "26-120066 Cars-002.csv",
      ]),
    ).toBe(false);
    expect(
      isBtStrictCountCsvFolderPathForSelection("26-120066 Bikes-001.csv", [
        "26-120066 Bikes-001.csv",
      ], { pickRoot: "csv" }),
    ).toBe(false);
  });

  it("isBtManualCountCsvInScope files scope with file pick mode", () => {
    expect(
      isBtManualCountCsvInScope("26-120066 Cars-002.csv", "files", { filePickMode: "files" }),
    ).toBe(true);
    expect(isBtManualCountCsvInScope("26-120066 Cars-002.csv", "files")).toBe(true);
    expect(
      isBtManualCountCsvInScope("Flowed/CSV/26-120066 Cars-002.csv", "files", {
        filePickMode: "folder",
      }),
    ).toBe(false);
    expect(isBtManualCountCsvInScope("notes.csv", "none")).toBe(false);
    expect(
      isBtManualCountCsvInScope("Flowed/CSV/26-120066 Cars-002.csv", "flowed", {
        selectionPaths: ["Flowed/CSV/26-120066 Cars-002.csv"],
      }),
    ).toBe(true);
  });

  it("plots every Flowed/CSV path in a folder pick without a pick root", () => {
    const items = [
      {
        generatedPath: "Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv",
        relativePath: "26-430064/Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv",
      },
      {
        generatedPath: "Flowed/CSV/26-430064 Bikes-002.csv",
        relativePath: "26-430064/Flowed/CSV/26-430064 Bikes-002.csv",
      },
    ];
    const plotFn = createBtDbPlotTypeFn(items, { filePickMode: "folder" });
    expect(plotFn(items[0].generatedPath)).toBe("csv");
    expect(plotFn(items[1].generatedPath)).toBe("csv");
  });

  it("rejects Flowed/CSV when Flowed is under Processed Original", () => {
    expect(
      isBtFlowedCsvPath("Data Archive BT/Processed Original/Flowed/CSV/26-120066 Cars-002.csv"),
    ).toBe(false);
  });

  it("resolveBtManualCountCsvScope honors csv and data archive bt pick roots", () => {
    expect(
      resolveBtManualCountCsvScope(["CSV/26-120066 Bikes-001.csv"], {
        filePickMode: "folder",
        pickRoot: "csv",
      }),
    ).toBe("flowed");
    expect(
      resolveBtManualCountCsvScope(["Processed/CSV/a.csv", "Flowed/CSV/26-430064 Cars-001.csv"], {
        filePickMode: "folder",
        pickRoot: "data archive bt",
      }),
    ).toBe("flowed");
    expect(
      resolveBtManualCountCsvScope(["Export/report.csv"], {
        filePickMode: "folder",
        pickRoot: "flowed",
      }),
    ).toBe("none");
    expect(
      resolveBtManualCountCsvScope(["Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv"], {
        filePickMode: "folder",
        pickRoot: "26-430064",
      }),
    ).toBe("flowed");
    expect(
      resolveBtManualCountCsvScope(["26-430064/other.csv"], {
        filePickMode: "folder",
        pickRoot: "26-430064",
      }),
    ).toBe("none");
    expect(
      resolveBtManualCountCsvScope(["Day 1 CSV/26-020098 Cars-001.csv"], {
        filePickMode: "folder",
        pickRoot: "Day 1 CSV",
      }),
    ).toBe("flowed");
    expect(resolveBtManualCountCsvScope(["26-120066 Cars-002.csv"], { filePickMode: "files" })).toBe(
      "files",
    );
  });

  it("filterBtPlottableCsvUploads includes every Flowed/CSV path without pickRoot", () => {
    const plotted = filterBtPlottableCsvUploads(
      [
        { filename: "Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv" },
        { filename: "Flowed/CSV/26-430064 Bikes-002.csv" },
        { filename: "Day 1/Cars/a.csv" },
      ],
      { filePickMode: "folder" },
    );
    expect(plotted.map((row) => row.filename)).toEqual([
      "Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv",
      "Flowed/CSV/26-430064 Bikes-002.csv",
    ]);
  });

  it("isBtManualCountCsvInScope honors data archive bt pick root", () => {
    expect(
      isBtManualCountCsvInScope("Flowed/CSV/26-430064 Cars-001.csv", "flowed", {
        filePickMode: "folder",
        pickRoot: "data archive bt",
        relativePath: "Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv",
      }),
    ).toBe(true);
    expect(
      isBtManualCountCsvInScope("Processed/CSV/26-430064 Cars-002.csv", "flowed", {
        filePickMode: "folder",
        pickRoot: "data archive bt",
      }),
    ).toBe(false);
  });

  it("covers additional DB queue and scope branches", () => {
    expect(shouldQueueBtFolderUploadDatabasePath("Day 1 CSV/readme.txt", "Day 1 CSV")).toBe(false);
    expect(
      isBtManualCountCsvInScope("Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv", "flowed", {
        filePickMode: "folder",
        restrictDbExtractToDataArchiveFlowedCsv: true,
      }),
    ).toBe(true);
    expect(
      resolveBtManualCountCsvScope(["Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv"], {
        filePickMode: "folder",
      }),
    ).toBe("flowed");
    expect(resolveBtManualCountCsvScope(["26-120066 Cars-002.csv"])).toBe("files");
    expect(isBtFlowedCsvPath("26-120066 - Issues/Flowed/CSV/26-120066 Cars-001.csv")).toBe(true);
    expect(isBtFlowedCsvPath("Branch/Data Archive BT/Flowed/CSV/26-120066 Cars-001.csv")).toBe(
      true,
    );
    expect(isBtCanonicalFlowedDirectoryCsvPath("not-a-csv-path")).toBe(false);
    expect(
      isBtManualCountCsvInScope("Flowed/CSV/notes.csv", "flowed", {
        selectionPaths: ["Flowed/CSV/notes.csv"],
      }),
    ).toBe(false);
    expect(
      createBtDbPlotTypeFn([{ generatedPath: "26-450017 TMC Google Map.kmz" }])(
        "26-450017 TMC Google Map.kmz",
      ),
    ).toBe("kmz");
    expect(isBtRestrictedFolderPickRoot("26-430064")).toBe(false);
    expect(shouldQueueBtRestrictedFolderPickPath("Flowed/CSV/26-430064 Cars-001.csv", "Other")).toBe(
      true,
    );
    expect(inferBtFolderPickRootFromItems([{ relativePath: "a/x.csv" }, { relativePath: "b/y.csv" }])).toBeNull();
  });

  it("uses only Flowed/CSV when sibling folders named CSV exist beside Flowed", () => {
    const selection = [
      "Flowed/CSV/26-120066 Cars-002.csv",
      "CSV/26-120066 Bikes-001.csv",
      "Branch/CSV/26-120066 Bikes-003.csv",
      "Data Archive BT/Processed/CSV/26-120066 Cars-004.csv",
    ];
    expect(resolveBtManualCountCsvScope(selection)).toBe("flowed");
    expect(
      isBtManualCountCsvInScope(selection[0], "flowed", { selectionPaths: selection }),
    ).toBe(true);
    expect(
      isBtManualCountCsvInScope(selection[1], "flowed", { selectionPaths: selection }),
    ).toBe(false);
    expect(
      isBtManualCountCsvInScope(selection[2], "flowed", { selectionPaths: selection }),
    ).toBe(false);
    expect(
      isBtManualCountCsvInScope(selection[3], "flowed", { selectionPaths: selection }),
    ).toBe(false);
  });
});

describe("isBtManualCountCsvInScope strict folders", () => {
  it("plots Day-folder counts when the batch has no Flowed folder", () => {
    const paths = [
      "Day 1/SUV/25-480042 SUV-001.csv",
      "Day 1/Bobtail/25-480042 Bobtail-001.csv",
      "Day 2/Fork lift/25-480042 Fork lift-003.csv",
      "Day 1/Cars/25-480042 Cars-001.csv",
    ];
    expect(resolveBtManualCountCsvScope(paths)).toBe("flowed");
    for (const p of paths) {
      expect(isBtManualCountCsvInScope(p, "flowed", { selectionPaths: paths })).toBe(true);
    }
  });

  it("plots data-count CSVs only under Flowed/CSV directories", () => {
    const allowed = [
      "Flowed/CSV/26-120066 Cars-002.csv",
      "Data Archive BT/Flowed/CSV/Bikes/26-120066 Bikes-003.csv",
      "26-120066 - Issues/Data Archive BT/Flowed/CSV/26-120066 Cars-001.csv",
    ];
    const rejectedInBatch = [
      "CSV/26-120066 Bikes-001.csv",
      "Day 1 CSV/26-120066 Cars-002.csv",
      "Day 2 CSV/Cars/26-120066 Bikes-001.csv",
    ];
    expect(resolveBtManualCountCsvScope([...allowed, ...rejectedInBatch])).toBe("flowed");
    for (const p of allowed) {
      expect(isBtManualCountCsvInScope(p, "flowed")).toBe(true);
    }
    const fullBatch = [...allowed, ...rejectedInBatch];
    for (const p of rejectedInBatch) {
      expect(isBtManualCountCsvInScope(p, "flowed", { selectionPaths: fullBatch })).toBe(false);
    }
    expect(isBtManualCountCsvInScope("CSV/notes.csv", "flowed")).toBe(false);
    expect(
      isBtManualCountCsvInScope("Data Archive BT/Processed/CSV/26-120066 Cars-002.csv", "flowed"),
    ).toBe(false);
    expect(isBtManualCountCsvInScope("Data Archive BT/Export/26-120066 Bikes-001.csv", "flowed")).toBe(
      false,
    );
  });

  it("still plots only Flowed/csv when flowed scope applies", () => {
    const batch = [
      "Data Archive BT/Flowed/CSV/25-150018 Cars-001.csv",
      "Day 1/SUV/25-480042 SUV-001.csv",
    ];
    expect(
      isBtManualCountCsvInScope("Day 1/SUV/25-480042 SUV-001.csv", "flowed", { selectionPaths: batch }),
    ).toBe(false);
    expect(
      isBtManualCountCsvInScope("Data Archive BT/Flowed/CSV/25-150018 Cars-001.csv", "flowed")
    ).toBe(true);
  });

  it("plots bare data-count basenames in File(s) pick scope", () => {
    const bare = [
      "26-120066 Cars-002.csv",
      "26-120066 Bikes-001.csv",
      "26-120066 Peds_Peds-002.csv",
    ];
    expect(resolveBtManualCountCsvScope(bare)).toBe("files");
    for (const p of bare) {
      expect(isBtManualCountCsvInScope(p, "files")).toBe(true);
    }
    expect(isBtManualCountCsvInScope("26-120066Synchro_AM.csv", "files")).toBe(false);
    const plotFn = createBtDbPlotTypeFn(bare.map((generatedPath) => ({ generatedPath })));
    expect(plotFn("26-120066 Cars-002.csv")).toBe("csv");
    expect(plotFn("26-120066Synchro_AM.csv")).toBe(null);
  });

  it("File(s) pick mode accepts manual-count basenames with parent path segments", () => {
    const paths = ["Downloads/26-120066 Cars-002.csv", "Downloads/26-120066 Bikes-001.csv"];
    expect(resolveBtManualCountCsvScope(paths, { filePickMode: "files" })).toBe("files");
    for (const p of paths) {
      expect(isBtManualCountCsvInScope(p, "files", { filePickMode: "files" })).toBe(true);
    }
    expect(
      isBtManualCountCsvInScope("Export/26-120066 Cars-002.csv", "flowed", { filePickMode: "folder" }),
    ).toBe(false);
  });
});

describe("isBtManualCountCsvFileName flexible types", () => {
  it("accepts any type token in YY-NNNNNN Type-loc.csv (not Cars/Bikes whitelist)", () => {
    expect(isBtManualCountCsvFileName("25-480042 SUV-001.csv")).toBe(true);
    expect(isBtManualCountCsvFileName("25-480042 Bobtail-007.csv")).toBe(true);
    expect(isBtManualCountCsvFileName("25-480042 Fork lift-003.csv")).toBe(true);
    expect(isBtManualCountCsvFileName("25-480042 Cars-001.csv")).toBe(true);
  });

  it("accepts numeric location ids with more than three digits", () => {
    expect(isBtManualCountCsvFileName("26-360037 Auto-163075.csv")).toBe(true);
    expect(isBtManualCountCsvFileName("26-360037 Auto-123456789012.csv")).toBe(true);
  });

  it("requires a type token and a numeric location id", () => {
    expect(isBtManualCountCsvFileName("26-360037-163075.csv")).toBe(false);
    expect(isBtManualCountCsvFileName("26-360037 Auto-location.csv")).toBe(false);
  });

  it("rejects project-loc-only names with no type token", () => {
    expect(isBtManualCountCsvFileName("26-040072-003.csv")).toBe(false);
  });
});

describe("path and id helpers", () => {
  it("parses base names, extensions, and nested roots", () => {
    expect(getBaseName("a/b/c.csv")).toBe("c.csv");
    expect(getExtension("file.CSV")).toBe(".csv");
    expect(getExtension("noext")).toBe("");
    expect(getPathInsideSelectedRoot("root/inner/file.csv")).toBe("inner/file.csv");
    expect(getPathInsideSelectedRoot("file.csv")).toBe("file.csv");
  });

  it("keeps day folders in the BT object path so sequential day uploads are not duplicates", () => {
    expect(isDayFolderSegment("Day 1 CSV")).toBe(true);
    expect(isDayFolderSegment("Day 2")).toBe(true);
    expect(isDayFolderSegment("Counted Data 26-510022 Day 3")).toBe(true);
    expect(isDayFolderSegment("Day-2")).toBe(true);
    expect(isDayFolderSegment("Cars")).toBe(false);
    expect(isDayFolderSegment("26-020098 Test")).toBe(false);

    expect(btGeneratedObjectPath("Day 1 CSV/26-020098 Cars-001.csv")).toBe(
      "Day 1 CSV/26-020098 Cars-001.csv",
    );
    expect(btGeneratedObjectPath("Day 2 CSV/26-020098 Cars-001.csv")).toBe(
      "Day 2 CSV/26-020098 Cars-001.csv",
    );
    expect(btGeneratedObjectPath("Day 1 CSV/Cars/26-020098 Cars-001.csv")).toBe(
      "Day 1 CSV/Cars/26-020098 Cars-001.csv",
    );
    expect(
      btGeneratedObjectPath("26-020098 Test/Day 1 CSV/26-020098 Cars-001.csv"),
    ).toBe("Day 1 CSV/26-020098 Cars-001.csv");
    expect(
      btGeneratedObjectPath("26-020098 Test/Day 2 CSV/Cars/26-020098 Cars-001.csv"),
    ).toBe("Day 2 CSV/Cars/26-020098 Cars-001.csv");
    expect(btGeneratedObjectPath("Cars/26-020098 Cars-001.csv")).toBe("26-020098 Cars-001.csv");
    expect(btGeneratedObjectPath("Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv")).toBe(
      "Flowed/CSV/26-430064 Cars-001.csv",
    );
    expect(btGeneratedObjectPath("CSV/26-120066 Bikes-001.csv")).toBe(
      "CSV/26-120066 Bikes-001.csv",
    );
    expect(btGeneratedObjectPath("26-430064 Cars-001.csv")).toBe("26-430064 Cars-001.csv");
  });

  it("formats display paths with optional picked root", () => {
    expect(formatFromFolderDisplayPath("", "Root")).toBe("Root");
    expect(formatFromFolderDisplayPath("Root/inner", "Root")).toBe("Root/inner");
    expect(formatFromFolderDisplayPath("other", "Root")).toBe("Root/other");
    expect(formatFromFolderDisplayPath("inner", "")).toBe("inner");
  });

  it("validates safe segments and TRJ ids", () => {
    expect(isSafePathSegment("ok-id")).toBe(true);
    expect(isSafePathSegment("bad/id")).toBe(false);
    expect(isSafePathSegment(".")).toBe(false);
    expect(isTrjIdInput("LOC-01")).toBe(true);
    expect(isTrjIdInput("bad/id")).toBe(false);
    expect(sanitizeTrjIdInput("loc-01!")).toBe("LOC-01");
  });

  it("builds destination prefixes", () => {
    expect(buildDestinationPrefix(["26-430064"], "001")).toBe(
      "moved-from-storage/26-430064/001"
    );
    expect(buildDestinationPrefix(["26-430064"], "")).toBe("");
    expect(buildBtDestinationPrefix([])).toBe("");
  });
});

describe("locations list and plot helpers", () => {
  it("detects locations-list excel names and paths", () => {
    expect(isLocationsListExcel("Site Locations List.xlsx", ".xlsx")).toBe(true);
    expect(isLocationsListExcel("readme.txt", ".txt")).toBe(false);
    expect(isLocationsListPlotPath("Manual-counts/Locations List.xlsx")).toBe(true);
    expect(isLocationsListPlotPath("Manual-counts/Cars/file.csv")).toBe(false);
    expect(isBtLocationsListPath("Day 1/Locations List.xlsx")).toBe(true);
  });

  it("detects KMZ/KML map files and plot type", () => {
    expect(isKmzFile("26-450017 TMC Google Map.kmz", ".kmz")).toBe(true);
    expect(isKmzFile("map.kml", ".kml")).toBe(true);
    expect(isKmzFile("Locations List.xlsx", ".xlsx")).toBe(false);
    expect(isBtKmzPath("maps/26-450017 TMC Google Map.kmz")).toBe(true);
    expect(btDbPlotType("26-450017 TMC Google Map.kmz")).toBe("kmz");
    expect(dbPlotType("folder/doc.kml")).toBe("kmz");
  });

  it("resolves plot types and filters plottable CSVs", () => {
    expect(isBtPlottableManualCountCsvPath("Manual-counts/Cars/26-430064 Cars-001.csv")).toBe(
      true
    );
    expect(isBtPlottableManualCountCsvPath("Day 1/SUV/25-480042 SUV-001.csv")).toBe(true);
    expect(isBtPlottableManualCountCsvPath("Day 1/notes.txt")).toBe(false);
    expect(isBtAnyCsvPath("other/file.csv")).toBe(true);
    expect(dbPlotType("Day 1/Cars/a.csv")).toBeNull();
    expect(btDbPlotType("Manual-counts/Locations List.xlsx")).toBe("excel");
    expect(btDbPlotType("Day 1/Cars/a.csv")).toBeNull();
    expect(btDbPlotType("CSV/26-120066 Bikes-001.csv")).toBeNull();
    expect(btDbPlotType("Flowed/CSV/26-120066 Bikes-001.csv")).toBe("csv");
    expect(btDbPlotType("notes.txt")).toBeNull();

    const plotFn = createBtDbPlotTypeFn([
      { generatedPath: "Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv" },
      { generatedPath: "Day 1/SUV/25-480042 SUV-001.csv" },
    ]);
    expect(plotFn("Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv")).toBe("csv");
    expect(plotFn("Day 1/SUV/25-480042 SUV-001.csv")).toBeNull();

    expect(
      filterBtPlottableCsvUploads([
        { filename: "Day 1/Cars/a.csv" },
        { filename: "Flowed/CSV/26-120066 Cars-002.csv" },
        { filename: "notes.txt" },
      ])
    ).toEqual([{ filename: "Flowed/CSV/26-120066 Cars-002.csv" }]);
    expect(filterBtPlottableCsvUploads([])).toEqual([]);
  });
});

describe("classify and generated upload plans", () => {
  it("classifies locations list, supporting files, and vehicle folders", () => {
    expect(
      classifyFileItem({ relativePath: "root/Locations List.xlsx" })
    ).toEqual({ folder: "Manual-counts", fileName: "Locations List.xlsx" });
    expect(classifyFileItem({ relativePath: "root/photo.jpg" }).folder).toBe(
      "Supporting-files"
    );
    expect(classifyFileItem({ relativePath: "root/site cars-001.csv" }).folder).toBe(
      "Manual-counts/Cars"
    );
    expect(classifyFileItem({ relativePath: "root/26-450017 Total-001.csv" }).folder).toBe(
      "Manual-counts/Totals"
    );
    expect(classifyFileItem({ relativePath: "root/26-450017 Totals-002.csv" }).folder).toBe(
      "Manual-counts/Totals"
    );
    expect(classifyFileItem({ relativePath: "root/class 3 volume.csv" }).folder).toBe(
      "Manual-counts/Class 3"
    );
    expect(classifyFileItem({ relativePath: "root/unknown-token.csv" }).folder).toBe(
      "Supporting-files"
    );
    expect(classifyFileItem({ relativePath: "root/site e-scooter.csv" }).folder).toBe(
      "Manual-counts/E-scooter"
    );
    expect(classifyFileItem({ relativePath: "root/golf cart counts.csv" }).folder).toBe(
      "Manual-counts/Golf-cart"
    );
  });

  it("covers restricted folder pick helpers and edge branches", () => {
    expect(isBtRestrictedFolderPickRoot("Data Archive BT")).toBe(true);
    expect(isBtRestrictedFolderPickRoot("FLOWED")).toBe(true);
    expect(isBtRestrictedFolderPickRoot("26-430064")).toBe(false);
    expect(isBtRestrictedFolderPickRoot(null)).toBe(false);

    expect(
      inferBtFolderPickRootFromItems([
        { relativePath: "Flowed/CSV/a.csv" },
        { relativePath: "Flowed/CSV/b.csv" },
      ]),
    ).toBe("Flowed");
    expect(
      inferBtFolderPickRootFromItems([
        { relativePath: "North/a.csv" },
        { relativePath: "South/b.csv" },
      ]),
    ).toBeNull();
    expect(inferBtFolderPickRootFromItems([])).toBeNull();

    expect(shouldQueueBtRestrictedFolderPickPath("Flowed/CSV/a.txt", "Data Archive BT")).toBe(false);
    expect(shouldQueueBtRestrictedFolderPickPath("Export/a.csv", "Flowed")).toBe(false);
    expect(
      shouldQueueBtRestrictedFolderPickPath("Day 1 CSV/26-020098 Cars-001.csv", "Day 1 CSV"),
    ).toBe(false);

    const barePick = [{ relativePath: "26-120066 Cars-002.csv" }];
    expect(filterBtRestrictedFolderPickItems(barePick, { filePickMode: "files", pickRoot: "Flowed" })).toBe(
      barePick,
    );
    const projectPick = [
      {
        relativePath: "26-430064/Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv",
        file: { name: "26-430064 Cars-001.csv" },
      },
      { relativePath: "26-430064/001/26-430064 Bikes-001.csv", file: { name: "26-430064 Bikes-001.csv" } },
      { relativePath: "26-430064/Export/x.csv", file: { name: "x.csv" } },
    ];
    const projectDbRows = filterBtRestrictedFolderPickItems(projectPick, { pickRoot: "26-430064" });
    expect(projectDbRows).toHaveLength(2);
    expect(projectDbRows.some((row) => row.relativePath.includes("Data Archive BT/Flowed/CSV/"))).toBe(
      true,
    );
    expect(projectDbRows.some((row) => row.relativePath.includes("/001/"))).toBe(true);
    expect(projectDbRows.some((row) => row.relativePath.includes("/Export/"))).toBe(false);
    expect(filterBtRestrictedFolderPickItems(null, { pickRoot: "Flowed" })).toEqual([]);
    expect(filterBtRestrictedFolderPickItems(undefined, { filePickMode: "files" })).toEqual([]);
  });

  it("uploads all allowed files and DB-extracts valid count CSVs on project folder pick", () => {
    const items = [
      {
        relativePath: "26-480110/26-480110/Data Archive BT/Flowed/CSV/26-480110 Cars-001.csv",
        file: { name: "26-480110 Cars-001.csv" },
      },
      {
        relativePath: "26-480110/001/26-480110 Bikes-001.csv",
        file: { name: "26-480110 Bikes-001.csv" },
      },
      { relativePath: "26-480110/notes.txt", file: { name: "notes.txt" } },
    ];
    const plan = buildBtGeneratedUploadPlan(items, { pickRoot: "26-480110" });
    expect(plan.uploadItems).toHaveLength(3);
    const dbRows = filterBtRestrictedFolderPickItems(items, { pickRoot: "26-480110" });
    expect(dbRows).toHaveLength(2);
    expect(dbRows.some((row) => row.relativePath.includes("Data Archive BT/Flowed/CSV/"))).toBe(true);
    expect(dbRows.some((row) => row.relativePath.includes("/001/"))).toBe(true);
  });

  it("detects Data Archive BT/Flowed/CSV at any depth in a folder pick", () => {
    const deepPath =
      "26-480110/26-480110/extra/nested/Data Archive BT/Flowed/CSV/Bikes/26-480110 Bikes-002.csv";
    const items = [{ relativePath: deepPath, file: { name: "26-480110 Bikes-002.csv" } }];
    const plan = buildBtGeneratedUploadPlan(items, { pickRoot: "26-480110" });
    expect(plan.uploadItems).toHaveLength(1);
    expect(plan.uploadItems[0].relativePath).toBe(deepPath);
    expect(isBtFlowedCsvPath(deepPath)).toBe(true);
  });

  it("queues only Flowed/CSV data-count CSVs when the picked root is Data Archive BT", () => {
    const items = [
      {
        relativePath: "Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv",
        file: { name: "26-430064 Cars-001.csv" },
      },
      {
        relativePath: "Data Archive BT/Processed/CSV/26-430064 Cars-002.csv",
        file: { name: "26-430064 Cars-002.csv" },
      },
      {
        relativePath: "Data Archive BT/Export/report.xlsx",
        file: { name: "report.xlsx" },
      },
      {
        relativePath: "Data Archive BT/Flowed/Bikes/26-430064 Bikes-001.csv",
        file: { name: "26-430064 Bikes-001.csv" },
      },
    ];
    const filtered = filterBtRestrictedFolderPickItems(items, { pickRoot: "Data Archive BT" });
    expect(filtered).toHaveLength(1);
    expect(filtered[0].relativePath).toContain("Flowed/CSV/");
    const plan = buildBtGeneratedUploadPlan(items, { pickRoot: "Data Archive BT" });
    expect(plan.uploadItems).toHaveLength(4);
    expect(plan.uploadItems.map((row) => row.generatedPath)).toContain(
      "Flowed/CSV/26-430064 Cars-001.csv",
    );
  });

  it("plots manual-count CSVs when the picked folder is CSV", () => {
    const items = [
      {
        relativePath: "CSV/26-480110 Totals-001.csv",
        file: { name: "26-480110 Totals-001.csv" },
      },
      {
        relativePath: "CSV/26-480110 Totals-002.csv",
        file: { name: "26-480110 Totals-002.csv" },
      },
    ];
    const plan = buildBtGeneratedUploadPlan(items, { filePickMode: "folder", pickRoot: "CSV" });
    expect(plan.uploadItems).toHaveLength(2);
    expect(
      filterBtRestrictedFolderPickItems(items, { pickRoot: "CSV" }).map((row) => row.relativePath),
    ).toEqual(items.map((row) => row.relativePath));
    expect(isBtManualCountCsvInScope("CSV/26-480110 Totals-001.csv", "flowed", {
      filePickMode: "folder",
      pickRoot: "CSV",
      relativePath: "CSV/26-480110 Totals-001.csv",
    })).toBe(true);
  });

  it("queues only CSV/ data-count CSVs when the picked root is Flowed", () => {
    const items = [
      {
        relativePath: "Flowed/CSV/26-120066 Cars-002.csv",
        file: { name: "26-120066 Cars-002.csv" },
      },
      {
        relativePath: "Flowed/Export/26-120066 Cars-003.csv",
        file: { name: "26-120066 Cars-003.csv" },
      },
      {
        relativePath: "Flowed/Bikes/26-120066 Bikes-001.csv",
        file: { name: "26-120066 Bikes-001.csv" },
      },
    ];
    const plan = buildBtGeneratedUploadPlan(items, { pickRoot: "Flowed" });
    expect(plan.uploadItems).toHaveLength(3);
    expect(plan.uploadItems.map((row) => row.generatedPath)).toContain("CSV/26-120066 Cars-002.csv");
    expect(filterBtRestrictedFolderPickItems(items, { pickRoot: "Flowed" })).toHaveLength(1);
    expect(
      shouldQueueBtRestrictedFolderPickPath("Flowed/CSV/26-430064 Cars-001.csv", "Data Archive BT"),
    ).toBe(true);
    expect(shouldQueueBtRestrictedFolderPickPath("Processed/CSV/a.csv", "Data Archive BT")).toBe(
      false,
    );
  });

  it("builds generated and BT upload plans", () => {
    const items = [
      { relativePath: "root/26-430064 Cars-001.csv", file: { name: "26-430064 Cars-001.csv" } },
      { relativePath: "root/notes.txt", file: { name: "notes.txt" } },
    ];
    const plan = buildGeneratedUploadPlan(items);
    expect(plan.totalClassified).toBe(2);
    expect(plan.uploadItems[0].generatedFolder).toBe("Manual-counts/Cars");
    expect(plan.byFolder.some((row) => row.folder === "Manual-counts/Cars" && row.files.length)).toBe(
      true
    );

    const btPlan = buildBtGeneratedUploadPlan(items);
    expect(btPlan.totalClassified).toBe(2);
    expect(btPlan.uploadItems[0].generatedPath).toBe("root/26-430064 Cars-001.csv");

    const dayPlan = buildBtGeneratedUploadPlan([
      { relativePath: "Day 1 CSV/26-020098 Cars-001.csv", file: { name: "26-020098 Cars-001.csv" } },
      { relativePath: "Day 2 CSV/26-020098 Cars-001.csv", file: { name: "26-020098 Cars-001.csv" } },
    ]);
    expect(dayPlan.uploadItems.map((row) => row.generatedPath)).toEqual([
      "Day 1 CSV/26-020098 Cars-001.csv",
      "Day 2 CSV/26-020098 Cars-001.csv",
    ]);
  });

  it("groups uploaded files by extension", () => {
    expect(groupUploadedByExtension(undefined)).toEqual([]);
    expect(groupUploadedByExtension([])).toEqual([]);
    const groups = groupUploadedByExtension([
      { filename: "a/Cars/one.csv", relativePath: "a/Cars/one.csv" },
      { filename: "a/two.csv", relativePath: "a/two.csv" },
      { filename: "b/notes.txt", relativePath: "b/notes.txt" },
      { filename: "bare", relativePath: "bare" },
    ]);
    expect(groups[0].ext).toBe(".csv");
    expect(groups[0].count).toBe(2);
    expect(groups.some((g) => g.ext === "(no extension)")).toBe(true);
    const nested = groupUploadedByExtension([
      { filename: "folder/one.csv", relativePath: "pick/root/folder/one.csv" },
    ]);
    expect(nested[0].files[0].sourceFolder).toBe("pick/root/folder");
  });
});

describe("dominant project helpers", () => {
  it("finds files without project codes", () => {
    expect(
      findFilesWithoutProjectCode([
        { relativePath: "Cars/data.csv" },
        { relativePath: "26-430064 Cars-001.csv" },
      ])
    ).toEqual([{ relativePath: "Cars/data.csv", fileName: "data.csv" }]);
  });

  it("infers dominant codes and majority mismatch", () => {
    const items = [
      { relativePath: "26-450017 Cars-001.csv" },
      { relativePath: "26-450017 Cars-002.csv" },
      { relativePath: "25-140415 Bikes-001.csv" },
    ];
    expect(inferDominantProjectCode(items)).toEqual({
      code: "26-450017",
      count: 2,
      total: 3,
    });
    expect(inferDominantProjectCode([])).toBeNull();
    expect(checkProjectIdMajorityMismatch(items, "")).toBeNull();
    expect(checkProjectIdMajorityMismatch(items, "26-450017").hasMismatch).toBe(false);
    expect(checkProjectIdMajorityMismatch(items, "25-140415").hasMismatch).toBe(true);
    expect(
      inferDominantManualCountProject([
        { relativePath: "26-450017 Cars-001.csv" },
        { relativePath: "notes.txt" },
        { relativePath: "25-140415 Bikes-001.csv" },
        { relativePath: "26-450017 Bikes-002.csv" },
      ])
    ).toBe("26-450017");
    expect(inferDominantManualCountProject([{ relativePath: "notes.txt" }])).toBeNull();
  });

  it("infers TRJ project id from local folder name or file paths", () => {
    expect(
      inferTrjProjectIdFromLocalFolder(
        [{ relativePath: "26-360050/site/file.trj" }],
        "26-360050",
      ),
    ).toBe("26-360050");
    expect(
      inferTrjProjectIdFromLocalFolder(
        [{ relativePath: "26-NYS720/data/file.trj" }],
        "26-NYS720 Manual Counts",
      ),
    ).toBe("26-NYS720");
    expect(
      inferTrjProjectIdFromLocalFolder(
        [{ relativePath: "uploads/26-430064-001.trj" }],
        "uploads",
      ),
    ).toBe("26-430064");
    expect(inferTrjProjectIdFromLocalFolder([], "random-folder")).toBe("");
  });
});

describe("BT mixed folder vs plottable-only picks", () => {
  it("treats empty picks as not plottable-only", () => {
    expect(btFolderPickIsPlottableCsvOnly([])).toBe(false);
    expect(btMixedFolderPickRequiresFlowedCsvLayout([])).toBe(true);
  });

  it("detects plottable-only and mixed folder picks", () => {
    const onlyCounts = [
      { relativePath: "Day 1 CSV/26-020098 Cars-001.csv" },
      { relativePath: "Day 2 CSV/26-020098 Bikes-001.csv" },
    ];
    expect(btFolderPickIsPlottableCsvOnly(onlyCounts)).toBe(true);
    expect(btMixedFolderPickRequiresFlowedCsvLayout(onlyCounts)).toBe(false);

    const mixed = [
      { relativePath: "26-430064/readme.txt" },
      { relativePath: "Day 1 CSV/26-020098 Cars-001.csv" },
    ];
    expect(btFolderPickIsPlottableCsvOnly(mixed)).toBe(false);
    expect(btMixedFolderPickRequiresFlowedCsvLayout(mixed)).toBe(false);
    expect(
      btMixedFolderPickRequiresFlowedCsvLayout(
        [
          { relativePath: "readme.txt" },
          { relativePath: "Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv" },
        ],
        { pickRoot: "26-430064" },
      ),
    ).toBe(false);
    expect(btFolderPickIncludesCanonicalFlowedCsv(mixed)).toBe(false);
    expect(
      btFolderPickIncludesCanonicalFlowedCsv([
        { relativePath: "Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv" },
      ]),
    ).toBe(true);
    expect(
      btFolderPickIncludesCanonicalFlowedCsv([
        { file: { name: "Flowed/CSV/26-430064 Cars-001.csv" } },
      ]),
    ).toBe(true);
  });

  it("skips mixed-folder Flowed rule for File(s) pick and restricted roots", () => {
    expect(
      btMixedFolderPickRequiresFlowedCsvLayout(
        [{ relativePath: "readme.txt" }, { relativePath: "notes.csv" }],
        { filePickMode: "files" },
      ),
    ).toBe(false);
    expect(
      btMixedFolderPickRequiresFlowedCsvLayout(
        [{ relativePath: "CSV/export.csv" }],
        { pickRoot: "CSV" },
      ),
    ).toBe(false);
    expect(isBtPlottableManualCountCsvPath("26-120066 Cars-001.csv")).toBe(true);
    expect(isBtPlottableManualCountCsvPath("notes.csv")).toBe(false);
  });
});

describe("classifyBtUploadFileBucket", () => {
  it("enforces Flowed/CSV when mixedFolderRequiresFlowedCsvLayout is set", () => {
    const selectionPaths = ["readme.txt", "Flowed/CSV/26-020098 Cars-001.csv", "Day 1 CSV/26-020098 Bikes-001.csv"];
    expect(
      classifyBtUploadFileBucket("Day 1 CSV/26-020098 Bikes-001.csv", {
        mixedFolderRequiresFlowedCsvLayout: true,
        selectionPaths,
      }),
    ).toBe(BT_UPLOAD_FILE_BUCKET.ARCHIVE);
    expect(
      classifyBtUploadFileBucket("Flowed/CSV/26-020098 Cars-001.csv", {
        mixedFolderRequiresFlowedCsvLayout: true,
        selectionPaths,
      }),
    ).toBe(BT_UPLOAD_FILE_BUCKET.PLOT);
  });

  it("scopes Day-folder picks to the selected root segment", () => {
    expect(
      classifyBtUploadFileBucket("26-020098 Cars-001.csv", {
        pickRoot: "Day 1 CSV",
        relativePath: "Day 1 CSV/26-020098 Cars-001.csv",
      }),
    ).toBe(BT_UPLOAD_FILE_BUCKET.PLOT);
    expect(
      classifyBtUploadFileBucket("Flowed/CSV/26-020098 Cars-001.csv", {
        pickRoot: "Day 1 CSV",
        relativePath: "Flowed/CSV/26-020098 Cars-001.csv",
      }),
    ).toBe(BT_UPLOAD_FILE_BUCKET.ARCHIVE);
  });

  it("detects Flowed segments and legacy manual-counts archive paths", () => {
    expect(selectionPathsIncludeFlowedFolder(["proj/Flowed/CSV/a.csv"])).toBe(true);
    expect(selectionPathsIncludeFlowedFolder(["Day 1 CSV/a.csv"])).toBe(false);
    expect(classifyBtUploadFileBucket("Manual-counts/Cars/26-430064 Cars-001.csv", {})).toBe(
      BT_UPLOAD_FILE_BUCKET.ARCHIVE,
    );
    expect(
      isBtUploadPlotBucket("26-120066 Cars-002.csv", { filePickMode: "files", relativePath: "26-120066 Cars-002.csv" }),
    ).toBe(true);
  });

  it("plots loose counts when selection has Flowed but path is under Flowed/CSV", () => {
    const path = "Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv";
    expect(
      classifyBtUploadFileBucket(path, {
        relativePath: path,
        selectionPaths: [path, "Data Archive BT/Flowed/Totals-001.csv"],
        selectionHasFlowed: true,
      }),
    ).toBe(BT_UPLOAD_FILE_BUCKET.PLOT);
    expect(
      classifyBtUploadFileBucket("Data Archive BT/Flowed/Totals-001.csv", {
        relativePath: "Data Archive BT/Flowed/Totals-001.csv",
        selectionPaths: [path, "Data Archive BT/Flowed/Totals-001.csv"],
        selectionHasFlowed: true,
      }),
    ).toBe(BT_UPLOAD_FILE_BUCKET.ARCHIVE);
  });

  it("returns archive for non-csv and invalid basenames", () => {
    expect(classifyBtUploadFileBucket("notes.txt", {})).toBe(BT_UPLOAD_FILE_BUCKET.ARCHIVE);
    expect(classifyBtUploadFileBucket("export.csv", {})).toBe(BT_UPLOAD_FILE_BUCKET.ARCHIVE);
  });

  it("honors Data Archive BT, Flowed, and CSV pick roots", () => {
    expect(
      classifyBtUploadFileBucket("26-430064 Cars-001.csv", {
        pickRoot: "CSV",
        relativePath: "CSV/26-430064 Cars-001.csv",
      }),
    ).toBe(BT_UPLOAD_FILE_BUCKET.PLOT);
    expect(
      classifyBtUploadFileBucket("26-430064 Cars-001.csv", {
        pickRoot: "Flowed",
        relativePath: "CSV/26-430064 Cars-001.csv",
      }),
    ).toBe(BT_UPLOAD_FILE_BUCKET.PLOT);
    expect(
      classifyBtUploadFileBucket("26-430064 Cars-001.csv", {
        pickRoot: "Data Archive BT",
        relativePath: "Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv",
      }),
    ).toBe(BT_UPLOAD_FILE_BUCKET.PLOT);
    expect(
      classifyBtUploadFileBucket("26-430064 Cars-001.csv", {
        pickRoot: "Data Archive BT",
        relativePath: "Data Archive BT/Export/26-430064 Cars-001.csv",
      }),
    ).toBe(BT_UPLOAD_FILE_BUCKET.ARCHIVE);
  });

  it("archives export and processed segments on general folder picks", () => {
    expect(
      classifyBtUploadFileBucket("Data Archive BT/Export/26-120066 Cars-001.csv", {
        relativePath: "Data Archive BT/Export/26-120066 Cars-001.csv",
      }),
    ).toBe(BT_UPLOAD_FILE_BUCKET.ARCHIVE);
    expect(
      classifyBtUploadFileBucket("Data Archive BT/Processed/CSV/26-120066 Cars-002.csv", {
        relativePath: "Data Archive BT/Processed/CSV/26-120066 Cars-002.csv",
      }),
    ).toBe(BT_UPLOAD_FILE_BUCKET.ARCHIVE);
    expect(
      classifyBtUploadFileBucket("26-120066 Cars-003.csv", {
        relativePath: "Day 1 CSV/26-120066 Cars-003.csv",
        selectionPaths: ["Day 1 CSV/26-120066 Cars-003.csv"],
      }),
    ).toBe(BT_UPLOAD_FILE_BUCKET.PLOT);
  });

  it("limits pre-upload CSV paths to Flowed/CSV and direct children of the upload", () => {
    expect(isBtDirectChildOfUploadedFolder("26-430064 Cars-001.csv")).toBe(true);
    expect(isBtDirectChildOfUploadedFolder("Project/26-430064 Cars-001.csv")).toBe(true);
    expect(isBtDirectChildOfUploadedFolder("Day 1 CSV/26-020098 Cars-001.csv")).toBe(true);
    expect(isBtDirectChildOfUploadedFolder("Project/Day 1 CSV/26-020098 Cars-001.csv")).toBe(false);
    expect(isBtDirectChildOfUploadedFolder("Project/Bikes/26-430064 Bikes-001.csv")).toBe(false);
    expect(isBtDirectChildOfUploadedFolder("Project/notes.txt")).toBe(false);

    expect(
      isBtPreUploadCheckCsvPath(
        "Project/Flowed/CSV/26-430064 Cars-001.csv",
        "Flowed/CSV/26-430064 Cars-001.csv",
      ),
    ).toBe(true);
    expect(
      isBtPreUploadCheckCsvPath("Project/26-430064 Cars-001.csv", "26-430064 Cars-001.csv"),
    ).toBe(true);
    expect(
      isBtPreUploadCheckCsvPath(
        "Project/Day 1 CSV/26-020098 Cars-001.csv",
        "Day 1 CSV/26-020098 Cars-001.csv",
      ),
    ).toBe(false);
    expect(
      isBtPreUploadCheckCsvPath(
        "Project/Export/26-120066 Cars-001.csv",
        "Export/26-120066 Cars-001.csv",
      ),
    ).toBe(false);
    expect(isBtPreUploadCheckCsvPath(
      "Project/26-430064 Cars-001.csv",
      "Project/26-430064 Cars-001.csv",
      "flowed",
    )).toBe(false);
    expect(resolveBtPreUploadCsvMode([
      { relativePath: "Project/Flowed/CSV/26-430064 Cars-001.csv" },
      { relativePath: "Project/26-430064 Bikes-002.csv" },
    ])).toBe("flowed");
    expect(resolveBtPreUploadCsvMode([
      { relativePath: "Project/26-430064 Cars-001.csv" },
    ])).toBe("direct");
    expect(resolveBtPreUploadCsvMode([
      { relativePath: "Project/Bikes/26-430064 Bikes-001.csv" },
    ])).toBe("blocked");
  });

  it("passes explicit mixedFolderRequiresFlowedCsvLayout into scope resolution", () => {
    const paths = ["readme.txt", "26-120066 Cars-002.csv"];
    expect(
      resolveBtManualCountCsvScope(paths, { mixedFolderRequiresFlowedCsvLayout: true }),
    ).toBe("none");
    expect(
      filterBtPlottableCsvUploads(
        paths.map((filename) => ({ filename })),
        { mixedFolderRequiresFlowedCsvLayout: true, selectionPaths: paths },
      ),
    ).toEqual([]);
  });
});
