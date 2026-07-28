import { describe, expect, it } from "vitest";
import {
  buildBtDestinationPrefix,
  extractMalformedProjectIdToken,
  extractProjectCodeFromPath,
  findCsvFilesWithMalformedProjectId,
  findFilesWithProjectCodeMismatch,
  getMixedProjectCodesSummary,
  isBtFlowedCsvPath,
  isBtManualCountCsvFileName,
  isBtManualCountCsvInScope,
  isNumericProjectIdInput,
  normalizeTypedProjectBase,
  parseDeliverableIdsFromFileName,
  parseProjectInput,
  resolveBtManualCountCsvScope,
  sanitizeProjectIdInput,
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

  it("rejects non-csv under Flowed", () => {
    expect(isBtFlowedCsvPath("26-430064/Flowed/notes/readme.txt")).toBe(false);
  });
});

describe("normalizeTypedProjectBase", () => {
  it("extracts base NN-NNNNNN from extended project id", () => {
    expect(normalizeTypedProjectBase("26-430064-001")).toBe("26-430064");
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

describe("extractProjectCodeFromPath", () => {
  it("reads project code from parent folder when filename has none", () => {
    expect(extractProjectCodeFromPath("26-450017/Cars/data.csv")).toBe("26-450017");
  });

  it("prefers filename project code over folder", () => {
    expect(extractProjectCodeFromPath("26-450017/Cars/25-140415 Bikes-001.csv")).toBe("25-140415");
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

describe("resolveBtManualCountCsvScope", () => {
  it("prefers flowed scope when Flowed/csv present", () => {
    expect(
      resolveBtManualCountCsvScope([
        "26-430064/Flowed/csv/Cars/a.csv",
        "26-430064/other.csv",
      ])
    ).toBe("flowed");
  });

  it("falls back to all-csv", () => {
    expect(resolveBtManualCountCsvScope(["26-430064/Manual-counts/Cars/a.csv"])).toBe("all-csv");
  });
});

describe("isBtManualCountCsvInScope all-csv", () => {
  it("plots unstructured Day-folder types outside the legacy whitelist (SUV, Bobtail)", () => {
    const paths = [
      "Day 1/SUV/25-480042 SUV-001.csv",
      "Day 1/Bobtail/25-480042 Bobtail-001.csv",
      "Day 2/Fork lift/25-480042 Fork lift-003.csv",
      "Day 1/Cars/25-480042 Cars-001.csv",
    ];
    expect(resolveBtManualCountCsvScope(paths)).toBe("all-csv");
    for (const p of paths) {
      expect(isBtManualCountCsvInScope(p, "all-csv")).toBe(true);
    }
  });

  it("still plots only Flowed/csv when flowed scope applies", () => {
    expect(isBtManualCountCsvInScope("Day 1/SUV/25-480042 SUV-001.csv", "flowed")).toBe(false);
    expect(
      isBtManualCountCsvInScope("Data Archive BT/Flowed/CSV/25-150018 Cars-001.csv", "flowed")
    ).toBe(true);
  });
});

describe("isBtManualCountCsvFileName flexible types", () => {
  it("accepts any type token in YY-NNNNNN Type-loc.csv (not Cars/Bikes whitelist)", () => {
    expect(isBtManualCountCsvFileName("25-480042 SUV-001.csv")).toBe(true);
    expect(isBtManualCountCsvFileName("25-480042 Bobtail-007.csv")).toBe(true);
    expect(isBtManualCountCsvFileName("25-480042 Fork lift-003.csv")).toBe(true);
    expect(isBtManualCountCsvFileName("25-480042 Cars-001.csv")).toBe(true);
  });

  it("rejects project-loc-only names with no type token", () => {
    expect(isBtManualCountCsvFileName("26-040072-003.csv")).toBe(false);
  });
});
