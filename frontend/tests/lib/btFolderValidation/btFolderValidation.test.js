import { resolveBtClassificationToken } from "../../../src/lib/btClassificationKeywords.js";
import { describe, expect, it, vi } from "vitest";
import {
  blockedMediaKind,
  buildCsvValidationPayload,
  csvTextHasTimeHeader,
  findBlockedMediaInSelection,
  findDuplicateContentGroupsAmongPlottableCsvs,
  csvTextHasMeaningfulCounts,
  formatCsvValidationAlert,
  formatBtPreUploadDataQualityAlert,
  formatCsvWarningsAlert,
  formatDuplicateContentAlert,
  formatMissingClassificationAlert,
  formatMisspelledClassificationAlert,
  preUploadHasDataQualityIssues,
  preUploadDataQualityResultFromCsvValidation,
  findMissingClassificationsAcrossLocations,
  findMisspelledClassificationsInUpload,
  findMisspelledClassificationsInAllFlowFiles,
  buildLocationClassificationMatrix,
  normalizeClassificationTypeKey,
  mergeUploadAlerts,
  uploadAlertFindingLines,
  formatLocalCsvValidationAlert,
  formatMalformedProjectIdAlert,
  looksLikeBinaryCsvBytes,
  plottableCsvUploadRows,
  readFileBase64Limited,
  validateAllPlottableCsvs,
  validateBtFolderStructure,
  validatePlottableCsvsLocally,
} from "@/lib/btFolderValidation.js";

vi.mock("@/api/upload.js", () => ({
  validateUploadCsvs: vi.fn(async () => ({ results: [{ object_name: "Cars/a.csv", ok: true, errors: [] }] })),
}));

describe("blockedMediaKind", () => {
  it("flags video extension", () => {
    expect(blockedMediaKind({ relativePath: "clip.mp4" })).toBe("video");
  });

  it("flags audio mime", () => {
    expect(blockedMediaKind({ relativePath: "song", file: { type: "audio/mpeg" } })).toBe("audio");
  });

  it("flags audio extension", () => {
    expect(blockedMediaKind({ relativePath: "song.mp3" })).toBe("audio");
  });

  it("flags video mime", () => {
    expect(blockedMediaKind({ relativePath: "clip", file: { type: "video/mp4" } })).toBe("video");
  });

  it("allows csv", () => {
    expect(blockedMediaKind({ relativePath: "26-430064 Cars-001.csv" })).toBeNull();
  });
});

describe("findBlockedMediaInSelection", () => {
  it("returns empty for no items", () => {
    expect(findBlockedMediaInSelection([])).toEqual([]);
  });

  it("returns blocked items with paths", () => {
    const out = findBlockedMediaInSelection([
      { relativePath: "a.mp4" },
      { relativePath: "26-430064 Cars-001.csv" },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].kind).toBe("video");
  });
});

describe("validateBtFolderStructure", () => {
  it("rejects empty selection", () => {
    const result = validateBtFolderStructure([]);
    expect(result.ok).toBe(false);
    expect(result.summary).toMatch(/No files/i);
  });

  it("rejects video files", () => {
    const result = validateBtFolderStructure([{ relativePath: "folder/clip.mp4", file: {} }]);
    expect(result.ok).toBe(false);
    expect(result.summary).toMatch(/video or audio/i);
  });

  it("rejects mixed video and audio in one summary", () => {
    const result = validateBtFolderStructure([
      { relativePath: "folder/clip.mp4", file: {} },
      { relativePath: "folder/track.mp3", file: {} },
    ]);
    expect(result.ok).toBe(false);
    expect(result.summary).toMatch(/1 video, 1 audio/);
  });

  it("rejects audio files and truncates technical preview", () => {
    const files = Array.from({ length: 8 }, (_, i) => ({
      relativePath: `folder/track-${i}.mp3`,
      file: {},
    }));
    const result = validateBtFolderStructure(files);
    expect(result.ok).toBe(false);
    expect(result.summary).toMatch(/8 audio/);
    expect(result.technical).toMatch(/\+2 more/);
  });

  it("falls back to file.name when relativePath is missing for blocked media", () => {
    expect(blockedMediaKind({ file: { name: "clip.mov", type: "" } })).toBe("video");
    expect(
      findBlockedMediaInSelection([{ file: { name: "song.wav", type: "" } }])[0].fileName,
    ).toBe("song.wav");
  });

  it("accepts flowed csv selection", () => {
    const result = validateBtFolderStructure([
      {
        relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-001.csv",
        file: { name: "26-430064 Cars-001.csv" },
      },
    ]);
    expect(result.ok).toBe(true);
    expect(result.plottableCsv).toBe(1);
  });

  it("rejects folder with no plottable manual-count csv", () => {
    const result = validateBtFolderStructure([
      { relativePath: "26-430064/readme.txt", file: { name: "readme.txt" } },
      { relativePath: "26-430064/Locations List.xlsx", file: { name: "Locations List.xlsx" } },
    ]);
    expect(result.ok).toBe(false);
    expect(result.summary).toMatch(/No manual-count CSV/i);
  });

  it("rejects when CSVs exist but none are in-scope manual-count files", async () => {
    const uploadClassification = await import("@/lib/uploadClassification.js");
    const scopeSpy = vi
      .spyOn(uploadClassification, "resolveBtManualCountCsvScope")
      .mockReturnValue("flowed");
    try {
      const result = validateBtFolderStructure([
        {
          relativePath: "26-430064/other/export.csv",
          file: { name: "export.csv" },
        },
      ]);
      expect(result.ok).toBe(false);
      expect(result.summary).toMatch(/1 CSV file\(s\) were found, but none are valid manual-count/i);
    } finally {
      scopeSpy.mockRestore();
    }
  });

  it("accepts unstructured csv when no Flowed/csv scope exists (all-csv)", () => {
    const result = validateBtFolderStructure([
      { relativePath: "26-430064/random/export.csv", file: { name: "export.csv" } },
    ]);
    expect(result.ok).toBe(true);
    expect(result.plottableCsv).toBe(1);
  });

  it("rejects folder when csv filenames use invalid project id format", () => {
    const files = Array.from({ length: 8 }, (_, i) => ({
      relativePath: `26-30014/Cars/26-30014 Bikes-00${i + 1}.csv`,
      file: { name: `26-30014 Bikes-00${i + 1}.csv` },
    }));
    const result = validateBtFolderStructure(files);
    expect(result.ok).toBe(false);
    expect(result.summary).toMatch(/invalid Project ID/i);
    expect(result.summary).toMatch(/at least 6 letters\/digits/i);
    expect(result.summary).not.toMatch(/valid manual-count CSVs/i);
    expect(result.technical).toContain("26-30014");
  });
});

describe("duplicate content among plottable CSVs", () => {
  it("returns no groups when all plottable CSVs differ", async () => {
    const groups = await findDuplicateContentGroupsAmongPlottableCsvs([
      {
        relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-001.csv",
        file: new File(["TIME,NL\n1/1/2024 8:00,1"], "26-430064 Cars-001.csv", { type: "text/csv" }),
      },
      {
        relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-002.csv",
        file: new File(["TIME,NL\n1/1/2024 8:15,2"], "26-430064 Cars-002.csv", { type: "text/csv" }),
      },
    ]);
    expect(groups).toEqual([]);
  });

  it("groups plottable CSVs with identical bytes and different filenames", async () => {
    const bytes = "TIME,NL\n12/4/2023 7:00,3\n";
    const groups = await findDuplicateContentGroupsAmongPlottableCsvs([
      {
        relativePath: "26-430064/Flowed/csv/Bikes/25-140415 Bikes-001.csv",
        file: new File([bytes], "25-140415 Bikes-001.csv", { type: "text/csv" }),
      },
      {
        relativePath: "26-430064/Flowed/csv/Bikes/25-140415 Bikes-001_Copyy.csv",
        file: new File([bytes], "25-140415 Bikes-001_Copyy.csv", { type: "text/csv" }),
      },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].files).toHaveLength(2);
    expect(groups[0].files).toContain("25-140415 Bikes-001.csv");
    expect(groups[0].files).toContain("25-140415 Bikes-001_Copyy.csv");
    expect(groups[0].content_hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("ignores duplicate groups when shared content has only empty or zero counts", async () => {
    const emptyCounts = "TIME,NL\n12/4/2023 7:00,0\n";
    const blankCounts = "TIME,NL\n12/4/2023 7:00,\n";
    expect(csvTextHasMeaningfulCounts(emptyCounts)).toBe(false);
    expect(csvTextHasMeaningfulCounts(blankCounts)).toBe(false);
    expect(csvTextHasMeaningfulCounts("TIME,NL\n12/4/2023 7:00,2\n")).toBe(true);

    const zeroGroups = await findDuplicateContentGroupsAmongPlottableCsvs([
      {
        relativePath: "26-780068/Flowed/csv/TTST/26-780068 TTST-003.csv",
        file: new File([emptyCounts], "26-780068 TTST-003.csv", { type: "text/csv" }),
      },
      {
        relativePath: "26-780068/Flowed/csv/Bikes/26-780068 S Bikesdfgs-003.csv",
        file: new File([emptyCounts], "26-780068 S Bikesdfgs-003.csv", { type: "text/csv" }),
      },
    ]);
    expect(zeroGroups).toEqual([]);
  });

  it("formats duplicate-content warning without blocking upload", () => {
    const alert = formatDuplicateContentAlert([
      {
        files: ["25-140415 Bikes-001.csv", "25-140415 Bikes-001_Copyy.csv"],
        content_hash: "abc",
      },
    ]);
    expect(alert.severity).toBe("warning");
    expect(alert.summary).toMatch(/share the same data under different filenames/i);
    expect(alert.technical).toContain(
      "25-140415 Bikes-001_Copyy.csv — same content as 25-140415 Bikes-001.csv"
    );
  });

  it("returns null for empty duplicate groups and truncates long lists", () => {
    expect(formatDuplicateContentAlert([])).toBeNull();
    expect(formatDuplicateContentAlert(null)).toBeNull();
    const many = formatDuplicateContentAlert(
      Array.from({ length: 8 }, (_, i) => ({
        files: [`a${i}.csv`, `b${i}.csv`],
        content_hash: `h${i}`,
      })),
    );
    expect(many.summary).toMatch(/8 sets/);
    expect(many.technical).toMatch(/\+2 more groups/);
  });

  it("returns no groups for a single plottable csv", async () => {
    const groups = await findDuplicateContentGroupsAmongPlottableCsvs([
      {
        relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-001.csv",
        file: new File(["TIME,NL\n1/1/2024 8:00,1"], "26-430064 Cars-001.csv", { type: "text/csv" }),
      },
    ]);
    expect(groups).toEqual([]);
  });
});

describe("formatLocalCsvValidationAlert", () => {
  it("returns null when no failures", () => {
    expect(formatLocalCsvValidationAlert([])).toBeNull();
  });

  it("summarizes failures", () => {
    const alert = formatLocalCsvValidationAlert([{ label: "a.csv", error: "File is empty." }]);
    expect(alert.summary).toMatch(/1 manual-count CSV/);
    expect(alert.technical).toContain("a.csv");
  });

  it("truncates long failure lists", () => {
    const failures = Array.from({ length: 6 }, (_, i) => ({
      label: `f${i}.csv`,
      error: "bad",
    }));
    const alert = formatLocalCsvValidationAlert(failures);
    expect(alert.summary).toMatch(/\+1 more/);
    expect(alert.technical.split("\n")).toHaveLength(5);
  });
});

describe("formatCsvValidationAlert", () => {
  it("formats API validation failures", () => {
    const alert = formatCsvValidationAlert({
      results: [{ object_name: "Cars/bad.csv", ok: false, errors: ["File is empty."] }],
    });
    expect(alert.summary).toMatch(/1 manual-count CSV/);
    expect(alert.technical).toContain("bad.csv");
  });

  it("returns null when all results ok or missing", () => {
    expect(formatCsvValidationAlert(null)).toBeNull();
    expect(formatCsvValidationAlert({ results: [{ object_name: "a.csv", ok: true, errors: [] }] })).toBeNull();
  });

  it("uses default error text and truncates long result lists", () => {
    const results = Array.from({ length: 6 }, (_, i) => ({
      object_name: `Cars/bad-${i}.csv`,
      ok: false,
      errors: [],
    }));
    const alert = formatCsvValidationAlert({ results });
    expect(alert.summary).toMatch(/\+1 more/);
    expect(alert.technical).toContain("Invalid CSV");
  });
});

describe("formatCsvWarningsAlert", () => {
  it("reports files with skipped invalid TIME rows", () => {
    const alert = formatCsvWarningsAlert({
      results: [
        {
          object_name: "Bikes/25-140415 Bikes-001.csv",
          ok: true,
          warnings: ["1 row(s) have an invalid TIME format and will not be stored in the database — line 26: 12/4/2025 5:45:00PM."],
        },
      ],
    });
    expect(alert.severity).toBe("warning");
    expect(alert.summary).toMatch(/invalid TIME format/);
    expect(alert.technical).toContain("25-140415 Bikes-001.csv");
  });

  it("reports special-character and non-numeric count cells", () => {
    const alert = formatCsvWarningsAlert({
      results: [
        {
          object_name: "Cars/26-430064 Cars-001.csv",
          ok: true,
          warnings: [
            "1 count cell(s) contain special characters and will not be stored in the database — line 4 NT: @.",
            "1 count cell(s) contain non-numeric text and will not be stored in the database — line 5 NL: abc.",
          ],
        },
      ],
    });
    expect(alert.severity).toBe("warning");
    expect(alert.summary).toMatch(/special characters/);
    expect(alert.summary).toMatch(/non-numeric/);
    expect(alert.technical).toContain("line 4 NT: @");
    expect(alert.technical).toContain("line 5 NL: abc");
  });

    it("reports empty count cells", () => {
      const alert = formatCsvWarningsAlert({
        results: [
          {
            object_name: "Peds/26-780068 Peds-001.csv",
            ok: true,
            warnings: [
              "12 count cell(s) are empty or missing and will be stored as null in the database — ENB (12, lines 13-24).",
            ],
          },
        ],
      });
      expect(alert.severity).toBe("warning");
      expect(alert.summary).toMatch(/empty counts/);
      expect(alert.technical).toContain("26-780068 Peds-001.csv");
      expect(alert.technical).toContain("ENB (12, lines 13-24)");
    });

    it("returns null when nothing is flagged", () => {
    expect(formatCsvWarningsAlert(null)).toBeNull();
    expect(
      formatCsvWarningsAlert({ results: [{ object_name: "a.csv", ok: true, warnings: [] }] }),
    ).toBeNull();
  });
});

describe("mergeUploadAlerts", () => {
  it("passes a single alert through and drops nulls", () => {
    const alert = {
      severity: "warning",
      summary: "one",
      categories: [{ name: "Missing File", items: ["Location 002 · file.csv"] }],
    };
    expect(mergeUploadAlerts([null, alert])).toMatchObject({
      ...alert,
      findings: ["Missing File", "- Location 002 · file.csv"],
    });
    expect(mergeUploadAlerts([null, null])).toBeNull();
  });

  it("combines categories from multiple alerts", () => {
    const merged = mergeUploadAlerts([
      {
        severity: "warning",
        summary: "A.",
        categories: [{ name: "Misspelled Classification", items: ["Location 001 · a.csv"] }],
        technical: "a-detail",
      },
      {
        severity: "warning",
        summary: "B.",
        categories: [{ name: "Missing File", items: ["Location 002 · b.csv"] }],
        technical: "b-detail",
      },
    ]);
    expect(merged.summary).toBe("A. B.");
    expect(merged.categories).toHaveLength(2);
    expect(merged.findings).toEqual([
      "Misspelled Classification",
      "- Location 001 · a.csv",
      "Missing File",
      "- Location 002 · b.csv",
    ]);
    expect(merged.technical).toBe("a-detail\n\nb-detail");
    expect(merged.severity).toBe("warning");
  });

  it("clears warning severity when any alert is not a warning", () => {
    const merged = mergeUploadAlerts([
      { severity: "warning", summary: "A.", technical: "a" },
      { summary: "B.", technical: "" },
    ]);
    expect(merged.severity).toBeUndefined();
    expect(merged.findings).toEqual(["A.", "B."]);
    expect(merged.technical).toBe("a");
  });
});

describe("uploadAlertFindingLines", () => {
  it("prefers categories, then explicit findings, then summary newlines", () => {
    expect(
      uploadAlertFindingLines({
        categories: [{ name: "Missing File", items: ["Location 002 · file.csv"] }],
      }),
    ).toEqual(["Missing File", "- Location 002 · file.csv"]);
    expect(uploadAlertFindingLines({ findings: ["A.", "B."] })).toEqual(["A.", "B."]);
    expect(uploadAlertFindingLines({ summary: "A.\nB." })).toEqual(["A.", "B."]);
    expect(uploadAlertFindingLines({ summary: "one" })).toEqual(["one"]);
    expect(uploadAlertFindingLines(null)).toEqual([]);
  });
});

describe("formatMalformedProjectIdAlert", () => {
  it("returns null for empty rows", () => {
    expect(formatMalformedProjectIdAlert([])).toBeNull();
    expect(formatMalformedProjectIdAlert(null)).toBeNull();
  });

  it("formats singular and truncated lists", () => {
    const one = formatMalformedProjectIdAlert([
      { fileName: "26-30014 Cars-001.csv", projectIdHint: "26-30014", relativePath: "a.csv" },
    ]);
    expect(one.summary).toMatch(/1 CSV file has/);
    const many = formatMalformedProjectIdAlert(
      Array.from({ length: 10 }, (_, i) => ({
        fileName: `26-3001${i} Cars-001.csv`,
        projectIdHint: `26-3001${i}`,
        relativePath: `f${i}.csv`,
      }))
    );
    expect(many.summary).toMatch(/10 CSV files have/);
    expect(many.technical).toMatch(/\+2 more/);
  });
});

describe("looksLikeBinaryCsvBytes / csvTextHasTimeHeader", () => {
  it("rejects empty or missing byte samples", () => {
    expect(looksLikeBinaryCsvBytes(null)).toBe(false);
    expect(looksLikeBinaryCsvBytes(undefined)).toBe(false);
    expect(looksLikeBinaryCsvBytes(new Uint8Array(0))).toBe(false);
  });

  it("returns false for short printable samples under the control-byte window", () => {
    expect(looksLikeBinaryCsvBytes(new Uint8Array(40).fill(65))).toBe(false);
  });

  it("flags DEL (127) dense samples as binary", () => {
    const bytes = new Uint8Array(80);
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = i % 2 === 0 ? 127 : 65;
    }
    expect(looksLikeBinaryCsvBytes(bytes)).toBe(true);
  });

  it("detects TIME header and ignores blank text", () => {
    expect(csvTextHasTimeHeader("")).toBe(false);
    expect(csvTextHasTimeHeader(null)).toBe(false);
    expect(csvTextHasTimeHeader("meta\nTIME,NL\n")).toBe(true);
    expect(csvTextHasTimeHeader("meta\nnot-time,NL\n")).toBe(false);
  });
});

describe("validatePlottableCsvsLocally", () => {
  const csvItem = (file) => ({
    relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-001.csv",
    file,
  });

  it("flags empty csv", async () => {
    const file = new File([], "26-430064 Cars-001.csv", { type: "text/csv" });
    const failures = await validatePlottableCsvsLocally([csvItem(file)]);
    expect(failures).toHaveLength(1);
    expect(failures[0].error).toMatch(/empty/i);
  });

  it("flags binary csv", async () => {
    const bytes = new Uint8Array([0, 1, 2]);
    const file = new File([bytes], "26-430064 Cars-001.csv", { type: "text/csv" });
    const failures = await validatePlottableCsvsLocally([csvItem(file)]);
    expect(failures[0].error).toMatch(/binary/i);
  });

  it("flags invalid utf-8", async () => {
    const bytes = new Uint8Array([0xc3, 0x28]);
    const file = new File([bytes], "26-430064 Cars-001.csv", { type: "text/csv" });
    const failures = await validatePlottableCsvsLocally([csvItem(file)]);
    expect(failures[0].error).toMatch(/utf-8/i);
  });

  it("flags whitespace-only csv", async () => {
    const file = new File(["   \n  "], "26-430064 Cars-001.csv", { type: "text/csv" });
    const failures = await validatePlottableCsvsLocally([csvItem(file)]);
    expect(failures[0].error).toMatch(/empty/i);
  });

  it("flags missing file handle as empty", async () => {
    const failures = await validatePlottableCsvsLocally([
      {
        relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-001.csv",
        file: null,
      },
    ]);
    expect(failures[0].error).toMatch(/empty/i);
  });

  it("flags root corrupted csv even when Flowed/csv plot scope exists (DEV-175)", async () => {
    const good = new File(
      ["Location,start\nTest,01/01/2024\nTIME,NL,NT\n01/01/2024 08:00,1,2\n"],
      "26-430064 Cars-001.csv",
      { type: "text/csv" },
    );
    const bad = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...new Array(80).fill(1)])], "26-430064-Corrupted.csv", {
      type: "text/csv",
    });
    const failures = await validatePlottableCsvsLocally([
      { relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-001.csv", file: good },
      { relativePath: "26-430064/26-430064-Corrupted.csv", file: bad },
    ]);
    expect(failures.some((f) => /corrupt|binary/i.test(f.error))).toBe(true);
    expect(failures.some((f) => /Corrupted/i.test(f.label))).toBe(true);
  });

  it("flags missing TIME header on plottable csv", async () => {
    const file = new File(["foo,bar\n1,2\n"], "26-430064 Cars-001.csv", { type: "text/csv" });
    const failures = await validatePlottableCsvsLocally([csvItem(file)]);
    expect(failures[0].error).toMatch(/TIME header/i);
  });

  it("accepts valid plottable csv with TIME header", async () => {
    const file = new File(
      ["Location,start\nTest,01/01/2024\nTIME,NL,NT\n01/01/2024 08:00,1,2\n"],
      "26-430064 Cars-001.csv",
      { type: "text/csv" },
    );
    const failures = await validatePlottableCsvsLocally([csvItem(file)]);
    expect(failures).toEqual([]);
  });

  it("does not require TIME on out-of-scope csv when Flowed plot scope exists", async () => {
    const good = new File(
      ["Location,start\nTest,01/01/2024\nTIME,NL,NT\n01/01/2024 08:00,1,2\n"],
      "26-430064 Cars-001.csv",
      { type: "text/csv" },
    );
    const notes = new File(["note,value\nhello,1\n"], "notes.csv", { type: "text/csv" });
    // Keep a parent segment so generatedPath retains "/Flowed/csv/" after root strip.
    const failures = await validatePlottableCsvsLocally([
      {
        relativePath: "26-430064/Data Archive BT/Flowed/csv/Cars/26-430064 Cars-001.csv",
        file: good,
      },
      { relativePath: "26-430064/Notes BT/notes.csv", file: notes },
    ]);
    expect(failures).toEqual([]);
  });

  it("flags OLE compound-file magic as binary", async () => {
    const bytes = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array(60).fill(65)]);
    const file = new File([bytes], "26-430064 Cars-001.csv", { type: "text/csv" });
    const failures = await validatePlottableCsvsLocally([csvItem(file)]);
    expect(failures[0].error).toMatch(/binary/i);
  });

  it("flags empty-zip and spanned-zip magic as binary", async () => {
    for (const sig of [
      [0x50, 0x4b, 0x05, 0x06],
      [0x50, 0x4b, 0x07, 0x08],
    ]) {
      const bytes = new Uint8Array([...sig, ...new Array(60).fill(1)]);
      const file = new File([bytes], "26-430064 Cars-001.csv", { type: "text/csv" });
      const failures = await validatePlottableCsvsLocally([csvItem(file)]);
      expect(failures[0].error).toMatch(/binary/i);
    }
  });

  it("flags high control-byte ratio as binary even without NUL", async () => {
    const bytes = new Uint8Array(80);
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = i % 3 === 0 ? 1 : 65; // many C0 controls, rest ASCII
    }
    const file = new File([bytes], "26-430064 Cars-001.csv", { type: "text/csv" });
    const failures = await validatePlottableCsvsLocally([csvItem(file)]);
    expect(failures[0].error).toMatch(/binary/i);
  });

  it("ignores tab/lf/cr when scoring control-byte corruption", async () => {
    // Mostly printable + whitespace controls — must stay under the 30% weird threshold.
    const parts = [];
    for (let i = 0; i < 70; i += 1) {
      parts.push(i % 10 === 0 ? 9 : i % 10 === 1 ? 10 : 65);
    }
    const file = new File([new Uint8Array(parts)], "26-430064 Cars-001.csv", { type: "text/csv" });
    // No TIME header → still flagged for TIME, proving it was not treated as binary.
    const failures = await validatePlottableCsvsLocally([csvItem(file)]);
    expect(failures[0].error).toMatch(/TIME header/i);
  });

  it("falls back to basename label for empty-sized plottable csv", async () => {
    const emptyHandle = await validatePlottableCsvsLocally([
      {
        relativePath: "Flowed/csv/Cars/only-generated.csv",
        file: { size: 0, slice: async () => ({ arrayBuffer: async () => new ArrayBuffer(0) }) },
      },
    ]);
    expect(emptyHandle).toHaveLength(1);
    expect(emptyHandle[0].label).toBe("only-generated.csv");
    expect(emptyHandle[0].error).toMatch(/empty/i);
  });

  it("detects TIME header with CR LF line endings", async () => {
    const file = new File(
      ["Location,start\r\nTest,01/01/2024\r\nTIME,NL,NT\r\n01/01/2024 08:00,1,2\r\n"],
      "26-430064 Cars-001.csv",
      { type: "text/csv" },
    );
    const failures = await validatePlottableCsvsLocally([csvItem(file)]);
    expect(failures).toEqual([]);
  });
});

describe("plottableCsvUploadRows", () => {
  it("returns only in-scope manual count csv rows", () => {
    const rows = plottableCsvUploadRows([
      {
        relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-001.csv",
        file: { name: "26-430064 Cars-001.csv" },
      },
      { relativePath: "26-430064/Flowed/support/readme.txt", file: { name: "readme.txt" } },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].generatedPath).toMatch(/Cars\/26-430064 Cars-001\.csv$/);
  });
});

describe("readFileBase64Limited", () => {
  it("encodes file bytes and truncates large files", async () => {
    const file = new File(["hello"], "a.csv", { type: "text/csv" });
    const encoded = await readFileBase64Limited(file, 2);
    expect(typeof encoded).toBe("string");
    expect(encoded.length).toBeGreaterThan(0);
  });

  it("encodes whole file when under the byte limit", async () => {
    const file = new File(["ab"], "a.csv", { type: "text/csv" });
    const encoded = await readFileBase64Limited(file, 100);
    expect(encoded).toBe(btoa("ab"));
  });
});

describe("buildCsvValidationPayload", () => {
  it("builds capped validation payload rows", async () => {
    const payload = await buildCsvValidationPayload([
      {
        relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-001.csv",
        file: new File(["a,b\n1,2"], "26-430064 Cars-001.csv", { type: "text/csv" }),
      },
    ]);
    expect(payload).toHaveLength(1);
    expect(payload[0].object_name).toMatch(/Cars\/26-430064 Cars-001\.csv$/);
    expect(payload[0].content_b64).toBeTruthy();
  });
});

describe("validateAllPlottableCsvs", () => {
  it("batches API validation calls", async () => {
    const { results } = await validateAllPlottableCsvs([
      {
        relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-001.csv",
        file: new File(["a,b\n1,2"], "26-430064 Cars-001.csv", { type: "text/csv" }),
      },
    ], "req-1");
    expect(results).toHaveLength(1);
    expect(results[0].ok).toBe(true);
  });

  it("returns empty results when nothing is plottable", async () => {
    const { results } = await validateAllPlottableCsvs([
      { relativePath: "readme.txt", file: new File(["x"], "readme.txt") },
    ]);
    expect(results).toEqual([]);
  });
});

describe("pre-upload data quality parity", () => {
  const structuredPayload = {
    results: [
      {
        object_name: "Cars/26-430064 Cars-001.csv",
        ok: true,
        issues: {
          empty_cells: [{ time: "01/01/2024 08:00", column: "NL", line: 4 }],
          invalid_time_rows: [],
        },
        issue_counts: { empty_cells: 1, invalid_time_rows: 0 },
      },
    ],
  };

  it("builds the same model shape as post-upload Data Quality", () => {
    const mapped = preUploadDataQualityResultFromCsvValidation(structuredPayload);
    expect(mapped.results).toHaveLength(1);
    expect(mapped.results[0].ok).toBe(false);
  });

  it("flags blocking issues and formats a non-blocking upload alert", () => {
    expect(preUploadHasDataQualityIssues(structuredPayload)).toBe(true);
    const alert = formatBtPreUploadDataQualityAlert(structuredPayload);
    expect(alert?.severity).toBe("warning");
    expect(alert?.summary).toMatch(/data quality issue/i);
    expect(alert?.summary).toMatch(/still upload/i);
    expect(alert?.findings?.some((line) => /Empty or missing count values/i.test(line))).toBe(true);
  });

  it("returns no alert when structured issues are clean", () => {
    const clean = {
      results: [
        {
          object_name: "Cars/26-430064 Cars-001.csv",
          ok: true,
          issues: {},
          issue_counts: {},
        },
      ],
    };
    expect(preUploadHasDataQualityIssues(clean)).toBe(false);
    expect(formatBtPreUploadDataQualityAlert(clean)).toBeNull();
  });

  it("falls back to legacy warnings when structured issues are absent", () => {
    const legacy = {
      results: [
        {
          object_name: "Cars/26-430064 Cars-001.csv",
          ok: true,
          warnings: ["1 count cell(s) are empty or missing and will be stored as null in the database."],
        },
      ],
    };
    expect(preUploadHasDataQualityIssues(legacy)).toBe(true);
    expect(formatBtPreUploadDataQualityAlert(legacy)?.summary).toMatch(/manual-count CSV/);
  });

  it("skips failed validation rows when mapping pre-upload data quality", () => {
    const payload = {
      results: [
        { object_name: "bad.csv", ok: false, errors: ["corrupt"] },
        {
          object_name: "Cars/26-430064 Cars-001.csv",
          ok: true,
          issues: {
            empty_cells: [{ time: "01/01/2024 08:00", column: "NL", line: 4 }],
          },
          issue_counts: { empty_cells: 1 },
        },
      ],
    };
    expect(preUploadDataQualityResultFromCsvValidation(payload).results).toHaveLength(1);
    expect(preUploadDataQualityResultFromCsvValidation(payload).files_checked).toBe(1);
  });

  it("formats plural issue counts and truncates long category lists", () => {
    const issueTypes = [
      "empty_cells",
      "decimal_count_cells",
      "negative_count_cells",
      "invalid_numeric_cells",
      "invalid_time_rows",
      "unknown_columns",
      "duplicate_time_rows",
      "out_of_order_time_rows",
    ];
    const issues = Object.fromEntries(
      issueTypes.map((key, index) => [
        key,
        [{ time: `01/01/2024 08:0${index}`, column: "NL", line: index + 2 }],
      ]),
    );
    const issue_counts = Object.fromEntries(issueTypes.map((key) => [key, 1]));
    const payload = {
      results: [{
        object_name: "Cars/26-430064 Cars-001.csv",
        ok: true,
        issues,
        issue_counts,
      }],
    };
    const alert = formatBtPreUploadDataQualityAlert(payload);
    expect(alert?.summary).toMatch(/8 data quality issues across 1 file/i);
    expect(alert?.categories).toHaveLength(6);
    expect(alert?.findings?.[0]).toBeTruthy();
    expect(alert?.technical).toMatch(/\+2 more categories/i);
    expect(alert?.technical).toMatch(/26-430064 Cars-001\.csv:/);
  });

  it("uses singular wording for a single structured issue", () => {
    const payload = {
      results: [{
        object_name: "Cars/26-430064 Cars-001.csv",
        ok: true,
        issues: {
          empty_cells: [{ time: "01/01/2024 08:00", column: "NL", line: 4 }],
        },
        issue_counts: { empty_cells: 1 },
      }],
    };
    const alert = formatBtPreUploadDataQualityAlert(payload);
    expect(alert?.summary).toMatch(/1 data quality issue across 1 file/i);
  });

  it("shows one alert line per file when many empty cells repeat", () => {
    const payload = {
      results: [{
        object_name: "Peds/26-780068 Peds_Peds-002.csv",
        ok: true,
        issues: {
          empty_cells: [
            { time: "01/01/2024 08:00", column: "NL", line: 2 },
            { time: "01/01/2024 09:00", column: "NL", line: 3 },
            { time: "01/01/2024 10:00", column: "NL", line: 4 },
          ],
        },
        issue_counts: { empty_cells: 3 },
      }],
    };
    const alert = formatBtPreUploadDataQualityAlert(payload);
    const emptyCategory = alert?.categories?.find((cat) => /empty or missing count values/i.test(cat.name));
    expect(emptyCategory?.items).toHaveLength(1);
    expect(emptyCategory?.items?.[0]).toMatch(/Empty \(3 cells\)/);
  });

  it("collapses repeated non-empty data quality details per file", () => {
    const payload = {
      results: [{
        object_name: "Cars/26-430064 Cars-001.csv",
        ok: true,
        issues: {
          decimal_count_cells: [
            { time: "01/01/2024 08:00", column: "NL", value: "1.5", line: 2 },
            { time: "01/01/2024 09:00", column: "NL", value: "2.5", line: 3 },
          ],
        },
        issue_counts: { decimal_count_cells: 2 },
      }],
    };
    const alert = formatBtPreUploadDataQualityAlert(payload);
    const category = alert?.categories?.find((cat) => /decimal count cells/i.test(cat.name));
    expect(category?.items).toHaveLength(1);
    expect(category?.items?.[0]).toMatch(/\+1 more/);
  });

  it("returns false when structured issue counts are all zero", () => {
    const clean = {
      results: [{
        object_name: "Cars/26-430064 Cars-001.csv",
        ok: true,
        issues: {},
        issue_counts: { empty_cells: 0, invalid_time_rows: 0 },
      }],
    };
    expect(preUploadHasDataQualityIssues(clean)).toBe(false);
    expect(formatBtPreUploadDataQualityAlert(clean)).toBeNull();
  });
});

describe("findMissingClassificationsAcrossLocations", () => {
  const csvFile = (name) => ({
    file: new File(["TIME\n08:00,1"], name, { type: "text/csv" }),
  });

  const locFiles = (loc, types, project = "26-340108") => types.map((type) => ({
    relativePath: `${project}/${loc}/${project} ${type}-${loc}.csv`,
    ...csvFile(`${project} ${type}-${loc}.csv`),
  }));

  it("returns no gaps for a single location", () => {
    const gaps = findMissingClassificationsAcrossLocations(locFiles("001", ["Bikes", "Buses", "Cars"]));
    expect(gaps).toEqual([]);
  });

  it("flags missing classification at one location", () => {
    const items = [
      ...locFiles("001", ["Bikes", "Buses", "Cars", "HT", "Peds_Peds"]),
      ...locFiles("002", ["Bikes", "Cars", "HT", "Peds_Peds"]),
      ...locFiles("003", ["Bikes", "Buses", "Cars", "HT", "Peds_Peds"]),
    ];
    const gaps = findMissingClassificationsAcrossLocations(items);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({ loc: "002", type: "Buses" });
    expect(gaps[0].exampleFileName).toBe("26-340108 Buses-002.csv");
  });

  it("formats a user-facing warning", () => {
    const alert = formatMissingClassificationAlert([
      { loc: "002", type: "Buses", exampleFileName: "26-340108 Buses-002.csv" },
    ]);
    expect(alert?.severity).toBe("warning");
    expect(alert?.summary).toMatch(/missing across/i);
    expect(alert?.categories?.[0]?.name).toBe("Missing File");
    expect(alert?.categories?.[0]?.items?.[0]).toBe("Location 002 · 26-340108 Buses-002.csv");
    expect(alert?.technical).toMatch(/Missing File: 26-340108 Buses-002\.csv/);
  });

  it("treats singular and plural class names as the same type", () => {
    const items = [
      ...locFiles("001", ["R Bike", "S Bike", "Bus", "Car"]),
      ...locFiles("002", ["R Bikes", "S Bikes", "Buses", "Cars"]),
      ...locFiles("003", ["R Bike", "S Bikes", "Buses", "Cars"]),
    ];
    expect(findMissingClassificationsAcrossLocations(items)).toEqual([]);
  });

  it("handles hyphenated and non-ASCII classification names", () => {
    const items = [
      ...locFiles("001", ["E-Bike", "Bicicletas", "Car"]),
      ...locFiles("002", ["E-Bikes", "Bicicleta", "Cars"]),
      ...locFiles("003", ["E-Bike", "Bicicleta", "Cars"]),
    ];
    expect(findMissingClassificationsAcrossLocations(items)).toEqual([]);
  });

  it("still flags a class that is truly missing after singular/plural matching", () => {
    const items = [
      ...locFiles("001", ["R Bike", "S Bikes", "TTST"]),
      ...locFiles("002", ["R Bikes", "S Bike"]),
    ];
    const gaps = findMissingClassificationsAcrossLocations(items);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({ loc: "002", type: "TTST" });
  });

  it("prefers alphabetical spelling when singular and plural counts tie", () => {
    const items = [
      ...locFiles("001", ["Bike", "Cars"]),
      ...locFiles("002", ["Bikes", "Cars"]),
      ...locFiles("003", ["Cars"]),
    ];
    const gaps = findMissingClassificationsAcrossLocations(items);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({ loc: "003", type: "Bikes" });
  });

  it("flags Bik as misspelled Bike (singular catalog)", () => {
    expect(resolveBtClassificationToken("Bik")).toMatchObject({
      status: "misspelled",
      suggestedDisplay: "Bike",
    });
  });

  it("flags R Biks as misspelled R Bikes (compound prefix)", () => {
    expect(resolveBtClassificationToken("R Biks")).toMatchObject({
      status: "misspelled",
      suggestedDisplay: "R Bikes",
    });
  });

  it("flags S Bik as misspelled S Bike (compound prefix, truncated)", () => {
    expect(resolveBtClassificationToken("S Bik")).toMatchObject({
      status: "misspelled",
      suggestedDisplay: "S Bike",
    });
  });

  it("finds compound prefix misspellings in upload filenames", () => {
    const project = "26-780068";
    const scenario = [
      ...locFiles("001", ["S Bik"], project),
      ...locFiles("002", ["S Bike"], project),
    ];
    expect(findMisspelledClassificationsInUpload(scenario)).toMatchObject([
      {
        loc: "001",
        token: "S Bik",
        expected: "S Bike",
        fileName: `${project} S Bik-001.csv`,
      },
    ]);
  });

  it("treats direction-prefixed master keywords as valid classes (C Bikes)", () => {
    expect(resolveBtClassificationToken("C Bikes")).toMatchObject({
      status: "custom",
      displayName: "C Bikes",
    });
    const project = "26-780068";
    const scenario = [
      ...locFiles("001", ["C Bikes", "Bikes"], project),
      ...locFiles("002", ["C Bikes", "Bikes"], project),
      ...locFiles("003", ["C Bikes", "Bikes"], project),
    ];
    expect(findMisspelledClassificationsInUpload(scenario)).toEqual([]);
    expect(findMissingClassificationsAcrossLocations(scenario)).toEqual([]);
  });

  it("flags garbage suffixes on direction-prefixed classes (Bikesdfgs, Bikessss)", () => {
    expect(resolveBtClassificationToken("S Bikesdfgs")).toMatchObject({
      status: "misspelled",
      suggestedDisplay: "S Bikes",
    });
    expect(resolveBtClassificationToken("S Bikessss")).toMatchObject({
      status: "misspelled",
      suggestedDisplay: "S Bikes",
    });

    const project = "26-780068";
    const scenario = [
      ...locFiles("002", ["S Bikessss"], project),
      ...locFiles("003", ["S Bikesdfgs"], project),
      ...locFiles("001", ["S Bikes"], project),
    ];
    expect(findMisspelledClassificationsInUpload(scenario)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          loc: "002",
          token: "S Bikessss",
          expected: "S Bikes",
        }),
        expect.objectContaining({
          loc: "003",
          token: "S Bikesdfgs",
          expected: "S Bikes",
        }),
      ]),
    );
  });

  it("flags misspelled master keywords separately and avoids false missing-file flags", () => {
    const project = "26-450017";
    const loc001 = locFiles("001", ["Biks"], project);
    const loc002 = locFiles("002", ["Bikes"], project);
    const loc003 = locFiles("003", ["Bikes"], project);
    const scenario = [...loc001, ...loc002, ...loc003];

    const misspellings = findMisspelledClassificationsInUpload(scenario);
    expect(misspellings).toHaveLength(1);
    expect(misspellings[0]).toMatchObject({
      loc: "001",
      token: "Biks",
      expected: "Bikes",
      fileName: `${project} Biks-001.csv`,
    });

    const gaps = findMissingClassificationsAcrossLocations(scenario);
    expect(gaps).toEqual([]);
    expect(gaps.some((gap) => /Biks/i.test(gap.exampleFileName))).toBe(false);
    expect(gaps.some((gap) => gap.loc === "001" && /Bikes/i.test(gap.exampleFileName))).toBe(false);

    const misspelledAlert = formatMisspelledClassificationAlert(misspellings);
    expect(misspelledAlert?.categories?.[0]?.name).toBe("Misspelled Classification");
    expect(misspelledAlert?.categories?.[0]?.items?.[0]).toMatch(/Location 001 · .*Biks-001\.csv/);
    expect(misspelledAlert?.technical).toMatch(/Expected Bikes/);
  });

  it("truncates long misspelling alert lists", () => {
    const project = "26-450017";
    const rows = Array.from({ length: 11 }, (_, index) => ({
      loc: String(index + 1).padStart(3, "0"),
      fileName: `${project} Biks-${String(index + 1).padStart(3, "0")}.csv`,
      token: "Biks",
      expected: "Bikes",
    }));
    const alert = formatMisspelledClassificationAlert(rows);
    expect(alert?.categories?.[0]?.items).toHaveLength(10);
    expect(alert?.summary).toMatch(/11 misspelled classification keyword/);
    expect(alert?.summary).toMatch(/locations/);
    expect(alert?.technical).toMatch(/\+1 more/);
  });

  it("formats missing classification alerts across multiple locations", () => {
    const gaps = [
      { loc: "002", type: "Buses", exampleFileName: "26-340108 Buses-002.csv" },
      { loc: "003", type: "HT", exampleFileName: "26-340108 HT-003.csv" },
    ];
    const alert = formatMissingClassificationAlert(gaps);
    expect(alert?.categories?.[0]?.items).toHaveLength(2);
    expect(alert?.summary).toMatch(/2 classification file/);
    expect(alert?.summary).toMatch(/2 locations/);
  });

  it("flags Bik against Bike uploads without false missing-file flags", () => {
    const project = "26-450017";
    const scenario = [
      ...locFiles("001", ["Bik"], project),
      ...locFiles("002", ["Bike"], project),
      ...locFiles("003", ["Bike"], project),
    ];
    expect(findMisspelledClassificationsInUpload(scenario)).toMatchObject([
      { loc: "001", token: "Bik", expected: "Bike" },
    ]);
    expect(findMissingClassificationsAcrossLocations(scenario)).toEqual([]);
  });

  it("flags R Biks against R Bikes uploads without false missing-file flags", () => {
    const project = "26-450017";
    const scenario = [
      ...locFiles("001", ["R Biks"], project),
      ...locFiles("002", ["R Bikes"], project),
      ...locFiles("003", ["R Bikes"], project),
    ];
    expect(findMisspelledClassificationsInUpload(scenario)).toMatchObject([
      { loc: "001", token: "R Biks", expected: "R Bikes" },
    ]);
    expect(findMissingClassificationsAcrossLocations(scenario)).toEqual([]);
  });

  it("still reports genuine missing files after excluding misspellings", () => {
    const project = "26-450017";
    const scenario = [
      ...locFiles("001", ["Biks"], project),
      ...locFiles("002", ["Bikes"], project),
      ...locFiles("003", ["Bikes", "HT"], project),
    ];

    const gaps = findMissingClassificationsAcrossLocations(scenario);
    expect(gaps.some((gap) => gap.loc === "002" && gap.exampleFileName === `${project} HT-002.csv`)).toBe(true);
    expect(gaps.some((gap) => /Biks/i.test(gap.exampleFileName))).toBe(false);
  });

  it("never expects misspelled typo labels at other locations", () => {
    const project = "26-450017";
    const scenarios = [
      [...locFiles("001", ["Biks"], project), ...locFiles("002", ["Bikes"], project)],
      [...locFiles("001", ["R Biks"], project), ...locFiles("002", ["R Bikes"], project)],
      [
        ...locFiles("001", ["Biks"], project),
        ...locFiles("002", ["Bikes"], project),
        ...locFiles("003", ["Buses"], project),
      ],
    ];
    for (const scenario of scenarios) {
      const gaps = findMissingClassificationsAcrossLocations(scenario);
      const misspellings = findMisspelledClassificationsInUpload(scenario);
      const typoTokens = misspellings.map((m) => m.token.toLowerCase());
      expect(gaps.some((gap) => typoTokens.some((t) => gap.type.toLowerCase().includes(t)))).toBe(false);
      expect(gaps.some((gap) => typoTokens.some((t) => gap.exampleFileName.toLowerCase().includes(t)))).toBe(
        false,
      );
    }
  });

  it("does not treat custom vehicle labels as misspellings", () => {
    const items = [
      ...locFiles("001", ["Bobtail"]),
      ...locFiles("002", ["Bobtail"]),
      ...locFiles("003", ["Bobtail"]),
    ];
    expect(findMisspelledClassificationsInUpload(items)).toEqual([]);
    expect(findMissingClassificationsAcrossLocations(items)).toEqual([]);
  });

  it("builds a location classification matrix from plottable uploads", () => {
    const items = [
      ...locFiles("001", ["Bikes", "Cars"]),
      ...locFiles("002", ["Bikes"]),
    ];
    const matrix = buildLocationClassificationMatrix(items);
    expect(matrix.get("001")?.get(normalizeClassificationTypeKey("Bikes"))?.fileName).toMatch(/Bikes-001/);
    expect(matrix.get("002")?.has(normalizeClassificationTypeKey("Cars"))).toBe(false);
  });

  it("skips misspelling when the same typo token appears on multiple files", () => {
    const project = "26-780068";
    const scenario = [
      ...locFiles("001", ["S Bikesdfgs"], project),
      ...locFiles("002", ["S Bikesdfgs"], project),
    ];
    expect(findMisspelledClassificationsInUpload(scenario)).toEqual([]);
  });
});

describe("findMisspelledClassificationsInAllFlowFiles", () => {
  const flowFile = (loc, type, project = "26-450017") => ({
    file_name: `${project} ${type}-${loc}.csv`,
    object_name: `Flowed/csv/${project}/${loc}/${project} ${type}-${loc}.csv`,
    movements: ["NL", "NT"],
  });

  it("detects misspelled vehicle classes from All Flow API file records", () => {
    const files = [
      flowFile("001", "Biks"),
      flowFile("002", "Bikes"),
      flowFile("003", "Bikes"),
    ];
    expect(findMisspelledClassificationsInAllFlowFiles(files)).toMatchObject([
      {
        loc: "001",
        token: "Biks",
        expected: "Bikes",
        fileName: "26-450017 Biks-001.csv",
      },
    ]);
  });

  it("ignores peds-only files that All Flow excludes", () => {
    const files = [
      {
        file_name: "26-450017 Peds-001.csv",
        object_name: "Flowed/csv/26-450017/001/26-450017 Peds-001.csv",
        movements: ["NEB", "NWB"],
      },
      flowFile("002", "Bikes"),
    ];
    expect(findMisspelledClassificationsInAllFlowFiles(files)).toEqual([]);
  });

  it("formats an All Flow warning alert", () => {
    const rows = findMisspelledClassificationsInAllFlowFiles([flowFile("001", "Biks")]);
    const alert = formatMisspelledClassificationAlert(rows, { context: "allFlow" });
    expect(alert?.summary).toMatch(/unknown or misspelled vehicle class/i);
    expect(alert?.categories?.[0]?.name).toBe("Unknown vehicle class");
    expect(alert?.technical).toMatch(/Expected Bikes/);
  });
});

describe("csvTextHasMeaningfulCounts", () => {
  it("returns false for header-only, blank, or non-TIME CSV text", () => {
    expect(csvTextHasMeaningfulCounts("")).toBe(false);
    expect(csvTextHasMeaningfulCounts("DATE,NL\n1,2")).toBe(false);
    expect(csvTextHasMeaningfulCounts("TIME,NL")).toBe(false);
    expect(csvTextHasMeaningfulCounts("TIME,NL\n12/4/2023 7:00,0\n")).toBe(false);
  });

  it("returns true when any count cell is non-zero", () => {
    expect(csvTextHasMeaningfulCounts("TIME,NL\n12/4/2023 7:00,2\n")).toBe(true);
  });
});

describe("normalizeClassificationTypeKey", () => {
  it("collapses Bike/Bikes, Bus/Buses, and prefixed variants", () => {
    expect(normalizeClassificationTypeKey("Bike")).toBe(normalizeClassificationTypeKey("Bikes"));
    expect(normalizeClassificationTypeKey("R Bike")).toBe(normalizeClassificationTypeKey("R Bikes"));
    expect(normalizeClassificationTypeKey("Bus")).toBe(normalizeClassificationTypeKey("Buses"));
    expect(normalizeClassificationTypeKey("Car")).toBe(normalizeClassificationTypeKey("Cars"));
    expect(normalizeClassificationTypeKey("Truck")).toBe(normalizeClassificationTypeKey("Trucks"));
    expect(normalizeClassificationTypeKey("Other")).toBe(normalizeClassificationTypeKey("Others"));
  });

  it("normalizes -ies and -ses endings and ignores empty input", () => {
    expect(normalizeClassificationTypeKey("")).toBe("");
    expect(normalizeClassificationTypeKey("  ")).toBe("");
    expect(normalizeClassificationTypeKey("Box")).toBe(normalizeClassificationTypeKey("Boxes"));
    expect(normalizeClassificationTypeKey("Class")).toBe(normalizeClassificationTypeKey("Classes"));
    expect(normalizeClassificationTypeKey("Peds_Peds")).toBe("ped ped");
  });

  it("normalizes hyphenated and international (Latin) class names", () => {
    expect(normalizeClassificationTypeKey("E-Bike")).toBe(normalizeClassificationTypeKey("E-Bikes"));
    expect(normalizeClassificationTypeKey("Bicicletas")).toBe(normalizeClassificationTypeKey("Bicicleta"));
  });
});
