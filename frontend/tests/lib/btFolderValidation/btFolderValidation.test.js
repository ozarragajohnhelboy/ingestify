import { describe, expect, it, vi, afterEach } from "vitest";
import * as uploadClassification from "@/lib/uploadClassification.js";
import { collectFlowCompareTypes, isFlowCompareFile } from "@/lib/flowCompareCore.js";
import {
  buildCsvValidationPayload,
  csvTextHasTimeHeader,
  csvTextHasMeaningfulCellContent,
  findDuplicateContentGroupsAmongPlottableCsvs,
  formatCsvValidationAlert,
  formatBtPreUploadDataQualityAlert,
  formatCsvWarningsAlert,
  formatDuplicateContentAlert,
  formatMissingClassificationAlert,
  formatMisspelledClassificationAlert,
  buildLocationClassificationMatrix,
  findMisspelledClassificationsInUpload,
  findMisspelledClassificationsInAllFlowFiles,
  latestAllFlowClassFiles,
  preUploadHasDataQualityIssues,
  preUploadDataQualityResultFromCsvValidation,
  csvValidationFileResultsForObjectNames,
  findMissingClassificationsAcrossLocations,
  btClassificationScopeFromUploadPath,
  normalizeClassificationTypeKey,
  mergeUploadAlerts,
  uploadAlertFindingLines,
  formatLocalCsvValidationAlert,
  formatMalformedProjectIdAlert,
  allCsvUploadRows,
  btFlowedCsvDatabaseRows,
  interleaveRowsBySourceFolder,
  looksLikeBinaryCsvBytes,
  mapWithConcurrency,
  plottableCsvUploadRows,
  preUploadCheckCsvRows,
  preUploadReviewCsvRows,
  countFolderCsvPreflightRows,
  countFolderCsvPreflightRowsAsync,
  allCsvUploadRowsAsync,
  hasCountFolderCsvPreflight,
  readFileBase64Limited,
  validateAllPlottableCsvs,
  btCsvLocalPreflightFileItems,
  btPreUploadEmptyCsvItems,
  btFolderRequiresPlottableCsv,
  btFlowedFolderPickLacksCsvSubfolder,
  btSelectionIncludesFlowedOrCsvFolder,
  formatBtCsvFolderNoValidCountsAlert,
  formatBtFlowedMissingCsvFolderAlert,
  formatBtMixedFolderRequiresFlowedCsvAlert,
  formatBtMissingFlowedCsvLayoutWarningIfNeeded,
  formatBtGcsOnlyNoDatabasePlotAlert,
  validateBtFolderStructure,
  validatePlottableCsvPathNames,
  validatePlottableCsvsLocally,
} from "@/lib/btFolderValidation.js";
import {
  findDisallowedBtUploadFiles,
  formatDisallowedBtUploadFilesAlert,
  isAllowedBtUploadExtension,
} from "@/lib/btUploadExtensions.js";

import { validateUploadCsvs } from "@/api/upload.js";

vi.mock("@/api/upload.js", () => ({
  validateUploadCsvs: vi.fn(async (items) => ({
    results: (items || []).map((item) => ({
      object_name: item.object_name,
      ok: true,
      errors: [],
      issues: {},
      issue_counts: {},
    })),
  })),
}));

describe("BT upload extension allowlist", () => {
  it("rejects video and audio extensions", () => {
    expect(isAllowedBtUploadExtension("clip.mp4")).toBe(false);
    expect(isAllowedBtUploadExtension("song.mp3")).toBe(false);
  });

  it("allows csv, excel, pdf, images, kmz, txt, and doc", () => {
    expect(isAllowedBtUploadExtension("26-430064 Cars-001.csv")).toBe(true);
    expect(isAllowedBtUploadExtension("notes.txt")).toBe(true);
    expect(isAllowedBtUploadExtension("readme.md")).toBe(true);
    expect(isAllowedBtUploadExtension("map.kmz")).toBe(true);
    expect(isAllowedBtUploadExtension("report.pdf")).toBe(true);
    expect(isAllowedBtUploadExtension("photo.jpeg")).toBe(true);
    expect(isAllowedBtUploadExtension("photo.jpg")).toBe(true);
    expect(isAllowedBtUploadExtension("scan.png")).toBe(true);
    expect(isAllowedBtUploadExtension("25-010052 Loc.xlsx")).toBe(true);
    expect(isAllowedBtUploadExtension("memo.docx")).toBe(true);
  });

  it("findDisallowedBtUploadFiles skips allowed paths", () => {
    const out = findDisallowedBtUploadFiles([
      { relativePath: "a.mp4" },
      { relativePath: "26-430064 Cars-001.csv" },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].fileName).toBe("a.mp4");
  });
});

describe("validateBtFolderStructure", () => {
  it("rejects empty selection", () => {
    const result = validateBtFolderStructure([]);
    expect(result.ok).toBe(false);
    expect(result.summary).toMatch(/No files/i);
  });

  it("rejects disallowed file types such as video", () => {
    const result = validateBtFolderStructure([{ relativePath: "folder/clip.mp4", file: {} }]);
    expect(result.ok).toBe(false);
    expect(result.summary).toMatch(/does not allow \(\.mp4\)/i);
    expect(result.technical).toMatch(/clip\.mp4.*\.mp4/i);
  });

  it("formatDisallowedBtUploadFilesAlert names disallowed extensions", () => {
    const alert = formatDisallowedBtUploadFilesAlert([
      { fileName: "clip.mp4", relativePath: "clip.mp4", extension: ".mp4" },
    ]);
    expect(alert.summary).toMatch(/\.mp4/);
    expect(alert.technical).toContain("clip.mp4: .mp4");
  });

  it("rejects multiple disallowed files in one summary", () => {
    const result = validateBtFolderStructure([
      { relativePath: "folder/clip.mp4", file: {} },
      { relativePath: "folder/track.mp3", file: {} },
    ]);
    expect(result.ok).toBe(false);
    expect(result.summary).toMatch(/2 selected files/);
    expect(result.summary).toMatch(/\.mp4, \.mp3/);
  });

  it("rejects disallowed files and truncates technical preview", () => {
    const files = Array.from({ length: 8 }, (_, i) => ({
      relativePath: `folder/track-${i}.mp3`,
      file: {},
    }));
    const result = validateBtFolderStructure(files);
    expect(result.ok).toBe(false);
    expect(result.summary).toMatch(/8 selected files/);
    expect(result.summary).toMatch(/\.mp3/);
    expect(result.technical).toMatch(/\+2 more/);
  });

  it("falls back to file.name when relativePath is missing for disallowed types", () => {
    expect(
      findDisallowedBtUploadFiles([{ file: { name: "song.wav", type: "" } }])[0].fileName,
    ).toBe("song.wav");
  });

  it("accepts xlsx-only when plottable CSVs are not required", () => {
    const result = validateBtFolderStructure(
      [{ relativePath: "25-010052/25-010052 Loc.xlsx", file: { name: "25-010052 Loc.xlsx" } }],
      { requirePlottableCsv: false },
    );
    expect(result.ok).toBe(true);
    expect(result.csvFiles).toBe(0);
  });

  it("still requires a plottable CSV by default", () => {
    const result = validateBtFolderStructure([
      { relativePath: "25-010052/25-010052 Loc.xlsx", file: { name: "25-010052 Loc.xlsx" } },
    ]);
    expect(result.ok).toBe(false);
  });

  it("accepts File(s) picks with valid manual-count basenames regardless of pickRoot label", () => {
    const items = [
      { relativePath: "26-480110 Totals-001.csv", file: { name: "26-480110 Totals-001.csv" } },
      { relativePath: "26-480110 Totals-002.csv", file: { name: "26-480110 Totals-002.csv" } },
    ];
    const result = validateBtFolderStructure(items, {
      filePickMode: "files",
      pickRoot: "4 files selected",
    });
    expect(result.ok).toBe(true);
    expect(result.plottableCsv).toBe(2);
  });

  it("btFolderRequiresPlottableCsv is false when project is known", () => {
    expect(btFolderRequiresPlottableCsv({})).toBe(true);
    expect(btFolderRequiresPlottableCsv({ mixedProjectCodes: { codes: [] } })).toBe(false);
    expect(btFolderRequiresPlottableCsv({ projectIdValid: true })).toBe(false);
    expect(btFolderRequiresPlottableCsv({ projectCode: "26-430064" })).toBe(false);
    expect(
      btFolderRequiresPlottableCsv({
        mixedProjectCodes: { codes: [{ code: "26-430064" }] },
        projectIdValid: false,
      }),
    ).toBe(false);
  });

  it("mirrors BT pick flow: strict fails excel-only until project context relaxes CSV requirement", () => {
    const items = [
      {
        relativePath: "26-430064/26-430064 Loc.xlsx",
        file: { name: "26-430064 Loc.xlsx" },
      },
    ];
    const strict = validateBtFolderStructure(items, { requirePlottableCsv: true });
    const relaxed = validateBtFolderStructure(items, { requirePlottableCsv: false });
    expect(strict.ok).toBe(false);
    expect(relaxed.ok).toBe(true);
    expect(relaxed.plottableCsv).toBe(0);
    expect(relaxed.csvFiles).toBe(0);
  });

  it("allows GCS-only upload when CSVs are not DB plottable and plottable CSV is not required", async () => {
    const uploadClassification = await import("@/lib/uploadClassification.js");
    const scopeSpy = vi
      .spyOn(uploadClassification, "resolveBtManualCountCsvScope")
      .mockReturnValue("flowed");
    try {
      const result = validateBtFolderStructure(
        [
          {
            relativePath: "26-430064/other/export.csv",
            file: { name: "export.csv" },
          },
        ],
        { requirePlottableCsv: false },
      );
      expect(result.ok).toBe(true);
      expect(result.plottableCsv).toBe(0);
      expect(result.gcsOnlyCsv).toBe(true);
    } finally {
      scopeSpy.mockRestore();
    }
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

  it("accepts File(s) pick with bare manual-count CSV basenames", () => {
    const files = [
      "26-120066 Cars-002.csv",
      "26-120066 Bikes-001.csv",
      "26-120066 Peds_Peds-002.csv",
    ].map((name) => ({ relativePath: name, file: { name } }));
    const result = validateBtFolderStructure(files, { filePickMode: "files" });
    expect(result.ok).toBe(true);
    expect(result.plottableCsv).toBe(3);
  });

  it("accepts File(s) pick when relative paths include a parent folder segment", () => {
    const files = [
      { relativePath: "Downloads/26-120066 Cars-002.csv", file: { name: "26-120066 Cars-002.csv" } },
      { relativePath: "Downloads/26-120066 Bikes-001.csv", file: { name: "26-120066 Bikes-001.csv" } },
    ];
    const result = validateBtFolderStructure(files, { filePickMode: "files" });
    expect(result.ok).toBe(true);
    expect(result.plottableCsv).toBe(2);
  });

  it("ignores Processed and Export when validating a Data Archive BT folder pick", () => {
    const result = validateBtFolderStructure(
      [
        {
          relativePath: "Data Archive BT/Processed/CSV/26-120066 Cars-002.csv",
          file: { name: "26-120066 Cars-002.csv" },
        },
        {
          relativePath: "Data Archive BT/Flowed/CSV/26-120066 Cars-001.csv",
          file: { name: "26-120066 Cars-001.csv" },
        },
      ],
      { pickRoot: "Data Archive BT" },
    );
    expect(result.ok).toBe(true);
    expect(result.plottableCsv).toBe(1);
  });

  it("ignores Export and Bikes CSVs when validating a Flowed folder pick", () => {
    const result = validateBtFolderStructure(
      [
        {
          relativePath: "Flowed/Export/26-120066 Cars-002.csv",
          file: { name: "26-120066 Cars-002.csv" },
        },
        {
          relativePath: "Flowed/CSV/26-120066 Cars-001.csv",
          file: { name: "26-120066 Cars-001.csv" },
        },
      ],
      { pickRoot: "Flowed" },
    );
    expect(result.ok).toBe(true);
    expect(result.plottableCsv).toBe(1);
  });

  it("rejects Flowed folder pick when no CSV subfolder is present", () => {
    expect(
      btFlowedFolderPickLacksCsvSubfolder(
        [{ relativePath: "Export/26-120066 Cars-002.csv", file: {} }],
        "Flowed",
      ),
    ).toBe(true);
    const result = validateBtFolderStructure(
      [{ relativePath: "Export/26-120066 Cars-002.csv", file: { name: "26-120066 Cars-002.csv" } }],
      { pickRoot: "Flowed" },
    );
    expect(result.ok).toBe(false);
    expect(result.summary).toBe(formatBtFlowedMissingCsvFolderAlert().summary);
    expect(result.severity).toBe("warning");
  });

  it("accepts Flowed folder pick when CSV is the direct subfolder", () => {
    expect(
      btFlowedFolderPickLacksCsvSubfolder(
        [{ relativePath: "CSV/26-120066 Cars-001.csv", file: {} }],
        "Flowed",
      ),
    ).toBe(false);
    const result = validateBtFolderStructure(
      [{ relativePath: "CSV/26-120066 Cars-001.csv", file: { name: "26-120066 Cars-001.csv" } }],
      { pickRoot: "Flowed" },
    );
    expect(result.ok).toBe(true);
    expect(result.plottableCsv).toBe(1);
  });

  it("formatBtGcsOnlyNoDatabasePlotAlert warns for non-CSV folder picks only", () => {
    expect(
      formatBtGcsOnlyNoDatabasePlotAlert({ pickRoot: "CSV", plottableCsv: 0, csvFiles: 3 }),
    ).toBeNull();
    const alert = formatBtGcsOnlyNoDatabasePlotAlert({
      pickRoot: "Processed",
      plottableCsv: 0,
      csvFiles: 3,
    });
    expect(alert?.severity).toBe("warning");
    expect(alert?.summary).toMatch(/will upload to cloud storage/i);
    expect(formatBtGcsOnlyNoDatabasePlotAlert({ plottableCsv: 2, csvFiles: 2 })).toBeNull();
  });

  it("rejects direct CSV folder pick when no valid traffic-count CSVs are present", () => {
    const result = validateBtFolderStructure(
      [{ relativePath: "CSV/export.csv", file: { name: "export.csv" } }],
      { pickRoot: "CSV" },
    );
    expect(result.ok).toBe(false);
    expect(result.summary).toBe(formatBtCsvFolderNoValidCountsAlert().summary);
    expect(result.gcsOnlyCsv).toBeUndefined();
  });

  it("warns when folder pick lacks Flowed or CSV folders and no plottable counts", () => {
    expect(
      btSelectionIncludesFlowedOrCsvFolder([
        { relativePath: "26-020098 Test/notes.txt" },
        { relativePath: "26-020098 Test/export.csv" },
      ]),
    ).toBe(false);
    const alert = formatBtMissingFlowedCsvLayoutWarningIfNeeded(
      [{ relativePath: "26-020098 Test/readme.txt", file: {} }],
      { ok: true, plottableCsv: 0 },
      { filePickMode: "folder" },
    );
    expect(alert?.severity).toBe("warning");
    expect(alert?.summary).toMatch(/does not include Flowed or CSV/i);
    expect(
      formatBtMissingFlowedCsvLayoutWarningIfNeeded(
        [{ relativePath: "Flowed/CSV/26-120066 Cars-001.csv", file: {} }],
        { ok: true, plottableCsv: 0 },
        { filePickMode: "folder" },
      ),
    ).toBeNull();
  });

  it("plots valid traffic-count CSVs when folder pick root is not named CSV", () => {
    const result = validateBtFolderStructure(
      [
        {
          relativePath: "Day 1 CSV/26-020098 Cars-001.csv",
          file: { name: "26-020098 Cars-001.csv" },
        },
      ],
      { pickRoot: "Day 1 CSV" },
    );
    expect(result.ok).toBe(true);
    expect(result.plottableCsv).toBe(1);
  });

  it("allows GCS-only upload for loose CSVs under Flowed/Export on folder pick", () => {
    const folderOnly = validateBtFolderStructure([
      {
        relativePath: "Flowed/Export/26-120066 Cars-002.csv",
        file: { name: "26-120066 Cars-002.csv" },
      },
    ]);
    expect(folderOnly.ok).toBe(true);
    expect(folderOnly.plottableCsv).toBe(0);
    expect(folderOnly.gcsOnlyCsv).toBe(true);
  });

  it("still allows excel-only folder pick when plottable CSV is not required", () => {
    const result = validateBtFolderStructure(
      [
        { relativePath: "26-430064/readme.txt", file: { name: "readme.txt" } },
        { relativePath: "26-430064/notes.xlsx", file: { name: "notes.xlsx" } },
      ],
      { requirePlottableCsv: false },
    );
    expect(result.ok).toBe(true);
    expect(result.plottableCsv).toBe(0);
  });

  it("rejects folder with no plottable manual-count csv when CSV is required", () => {
    const result = validateBtFolderStructure([
      { relativePath: "26-430064/readme.txt", file: { name: "readme.txt" } },
      { relativePath: "26-430064/notes.xlsx", file: { name: "notes.xlsx" } },
    ]);
    expect(result.ok).toBe(false);
    expect(result.mixedFolderRequiresFlowedCsv).toBe(true);
  });

  it("accepts folder pick when every file is a valid traffic count CSV", () => {
    const result = validateBtFolderStructure([
      {
        relativePath: "Day 1 CSV/26-020098 Cars-001.csv",
        file: { name: "26-020098 Cars-001.csv" },
      },
      {
        relativePath: "Day 2 CSV/26-020098 Bikes-001.csv",
        file: { name: "26-020098 Bikes-001.csv" },
      },
    ]);
    expect(result.ok).toBe(true);
    expect(result.plottableCsv).toBe(2);
  });

  it("allows mixed folder pick when Flowed/CSV is present", () => {
    const result = validateBtFolderStructure([
      { relativePath: "26-430064/readme.txt", file: { name: "readme.txt" } },
      {
        relativePath: "Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv",
        file: { name: "26-430064 Cars-001.csv" },
      },
    ]);
    expect(result.ok).toBe(true);
    expect(result.plottableCsv).toBe(1);
  });

  it("formatBtMixedFolderRequiresFlowedCsvAlert describes the mixed-folder rule", () => {
    const alert = formatBtMixedFolderRequiresFlowedCsvAlert();
    expect(alert.severity).toBe("warning");
    expect(alert.summary).toMatch(/Flowed\/CSV/i);
  });

  it("blocks mixed folder pick when Flowed/CSV layout is missing", () => {
    const result = validateBtFolderStructure([
      {
        relativePath: "26-430064/other/export.csv",
        file: { name: "export.csv" },
      },
    ]);
    expect(result.ok).toBe(false);
    expect(result.mixedFolderRequiresFlowedCsv).toBe(true);
  });

  it("blocks folder with invalid csv names and no Flowed/CSV layout", () => {
    const result = validateBtFolderStructure([
      { relativePath: "26-430064/random/export.csv", file: { name: "export.csv" } },
    ]);
    expect(result.ok).toBe(false);
    expect(result.mixedFolderRequiresFlowedCsv).toBe(true);
  });

  it("accepts Processed/CSV folder pick with only GCS-bound CSVs", () => {
    const files = Array.from({ length: 8 }, (_, i) => ({
      relativePath: `Processed/CSV/26-120066 Cars-00${i + 1}.csv`,
      file: { name: `26-120066 Cars-00${i + 1}.csv` },
    }));
    const result = validateBtFolderStructure(files, { pickRoot: "Processed" });
    expect(result.ok).toBe(true);
    expect(result.csvFiles).toBe(8);
    expect(result.plottableCsv).toBe(0);
    expect(result.gcsOnlyCsv).toBe(true);
  });

  it("rejects folder when csv filenames use invalid project id format", () => {
    const files = Array.from({ length: 8 }, (_, i) => ({
      relativePath: `Flowed/CSV/26-30014 Bikes-00${i + 1}.csv`,
      file: { name: `26-30014 Bikes-00${i + 1}.csv` },
    }));
    const result = validateBtFolderStructure(files);
    expect(result.ok).toBe(false);
    expect(result.summary).toMatch(/invalid Project ID/i);
    expect(result.summary).toMatch(/at least 6 letters\/digits/i);
    expect(result.summary).not.toMatch(/valid manual-count CSVs/i);
    expect(result.technical).toContain("26-30014");
  });

  it("ignores malformed project ids on CSVs outside count folders when Flowed/CSV has valid data", () => {
    const result = validateBtFolderStructure([
      {
        relativePath: "Export/26-30014 bad-export.csv",
        file: { name: "26-30014 bad-export.csv" },
      },
      {
        relativePath: "Bikes/26-30014 Bikes-001.csv",
        file: { name: "26-30014 Bikes-001.csv" },
      },
      {
        relativePath: "Flowed/CSV/25-010051 Cars-001.csv",
        file: { name: "25-010051 Cars-001.csv" },
      },
    ]);
    expect(result.ok).toBe(true);
    expect(result.plottableCsv).toBe(1);
    expect(result.summary).toBeNull();
  });
});

describe("btClassificationScopeFromUploadPath", () => {
  it("does not treat a multi-digit location folder as a classification scope", () => {
    expect(
      btClassificationScopeFromUploadPath(
        "Flowed/CSV/163075/26-360037 Auto-163075.csv",
      ),
    ).toBe("");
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

  it("aborts duplicate detection when the signal is already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      findDuplicateContentGroupsAmongPlottableCsvs(
        [
          {
            relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-001.csv",
            file: new File(["TIME,NL\n1/1/2024 8:00,1"], "26-430064 Cars-001.csv", { type: "text/csv" }),
          },
          {
            relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-002.csv",
            file: new File(["TIME,NL\n1/1/2024 8:15,2"], "26-430064 Cars-002.csv", { type: "text/csv" }),
          },
        ],
        { signal: controller.signal },
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("reports byte progress while comparing duplicate CSV contents", async () => {
    const bytes = "TIME,NL\n12/4/2023 7:00,0\n";
    const onProgress = vi.fn();
    await findDuplicateContentGroupsAmongPlottableCsvs(
      [
        {
          relativePath: "26-430064/Flowed/csv/Bikes/25-140415 Bikes-001.csv",
          file: new File([bytes], "25-140415 Bikes-001.csv", { type: "text/csv" }),
        },
        {
          relativePath: "26-430064/Flowed/csv/Bikes/25-140415 Bikes-002.csv",
          file: new File([bytes], "25-140415 Bikes-002.csv", { type: "text/csv" }),
        },
      ],
      { onProgress },
    );
    expect(onProgress).toHaveBeenCalled();
    expect(onProgress.mock.calls.some(([p]) => p.label === "Comparing CSV contents…")).toBe(true);
  });

  it("groups plottable CSVs with identical bytes and different filenames", async () => {
    const bytes = "TIME,NL\n12/4/2023 7:00,0\n";
    const groups = await findDuplicateContentGroupsAmongPlottableCsvs([
      {
        relativePath: "26-430064/Flowed/csv/Bikes/25-140415 Bikes-001.csv",
        file: new File([bytes], "25-140415 Bikes-001.csv", { type: "text/csv" }),
      },
      {
        relativePath: "26-430064/Flowed/csv/Bikes/25-140415 Bikes-002.csv",
        file: new File([bytes], "25-140415 Bikes-002.csv", { type: "text/csv" }),
      },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].files).toHaveLength(2);
    expect(groups[0].files).toContain("Flowed/csv/Bikes/25-140415 Bikes-001.csv");
    expect(groups[0].files).toContain("Flowed/csv/Bikes/25-140415 Bikes-002.csv");
    expect(groups[0].content_hash).toMatch(/^[a-f0-9]{64}$/);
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
    const alert = formatLocalCsvValidationAlert([{
      label: "Flowed/CSV/26-130218 Cars-002.csv",
      path: "Flowed/CSV/26-130218 Cars-002.csv",
      error: "File is empty.",
    }]);
    expect(alert.summary).toMatch(/1 CSV file\(s\) are empty or corrupted/i);
    expect(alert.technical).toContain("Flowed/CSV/26-130218 Cars-002.csv");
    expect(alert.categories).toEqual([{
      name: "Invalid CSV",
      items: ["Location 002 · Flowed/CSV/26-130218 Cars-002.csv (File is empty.)"],
    }]);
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
    expect(alert.categories[0].name).toBe("Invalid CSV");
    expect(alert.categories[0].items[0]).toMatch(/File is empty/);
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
  it("keeps nested day folders in technical details", () => {
    const alert = formatCsvWarningsAlert({
      results: [
        {
          object_name: "day2/26-020098 Cars-020.csv",
          ok: true,
          warnings: ["1 row(s) have an invalid or missing TIME value."],
        },
      ],
    });
    expect(alert.technical).toContain("day2/26-020098 Cars-020.csv");
  });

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
    const alert = { severity: "warning", summary: "one" };
    expect(mergeUploadAlerts([null, alert])).toEqual({ ...alert, findings: ["one"] });
    expect(mergeUploadAlerts([null, null])).toBeNull();
  });

  it("combines summaries and technical details as separate findings", () => {
    const merged = mergeUploadAlerts([
      { severity: "warning", summary: "A.", technical: "a-detail" },
      { severity: "warning", summary: "B.", technical: "b-detail" },
    ]);
    expect(merged.summary).toBe("A.\nB.");
    expect(merged.findings).toEqual(["A.", "B."]);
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
  it("prefers explicit findings and splits summary newlines", () => {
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

describe("allCsvUploadRows", () => {
  it("includes csv files outside the restricted Flowed upload queue", () => {
    const good = new File(["TIME,NL\n1/1/2024 8:00,1"], "26-430064 Cars-001.csv", { type: "text/csv" });
    const rows = allCsvUploadRows(
      [
        { relativePath: "Flowed/CSV/Cars/26-430064 Cars-001.csv", file: good },
        { relativePath: "Flowed/26-430064-Corrupted.csv", file: good },
      ],
      { filePickMode: "folder", pickRoot: "Flowed" },
    );
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.generatedPath || r.relativePath)).toEqual(
      expect.arrayContaining(["CSV/Cars/26-430064 Cars-001.csv", "26-430064-Corrupted.csv"]),
    );
  });

  it("dedupes csv rows already present in the upload plan", () => {
    const good = new File(["TIME,NL\n1/1/2024 8:00,1"], "26-430064 Cars-001.csv", { type: "text/csv" });
    const item = { relativePath: "Flowed/CSV/26-430064 Cars-001.csv", file: good };
    const rows = allCsvUploadRows([item], { filePickMode: "folder", pickRoot: "Flowed" });
    expect(rows).toHaveLength(1);
    expect(rows[0].generatedPath).toBe("CSV/26-430064 Cars-001.csv");
  });

});

describe("btFlowedCsvDatabaseRows", () => {
  const csv = (name) => new File(["TIME,NL\n08:00,1"], name, { type: "text/csv" });

  it("keeps only Flowed/CSV database rows for a Flowed folder pick", () => {
    const rows = btFlowedCsvDatabaseRows(
      [
        { relativePath: "Flowed/CSV/26-430064 Cars-001.csv", file: csv("Cars-001.csv") },
        { relativePath: "Flowed/26-430064-Corrupted.csv", file: csv("Corrupted.csv") },
        { relativePath: "Flowed/Processed/26-430064 Bikes-001.csv", file: csv("Bikes-001.csv") },
      ],
      { filePickMode: "folder", pickRoot: "Flowed" },
    );

    expect(rows).toHaveLength(1);
    expect(rows[0].generatedPath).toBe("CSV/26-430064 Cars-001.csv");
  });

  it("recognizes Flowed/CSV rows beneath a Data Archive BT pick root", () => {
    const rows = btFlowedCsvDatabaseRows(
      [
        {
          relativePath: "Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv",
          file: csv("Cars-001.csv"),
        },
        {
          relativePath: "Data Archive BT/Processed/CSV/26-430064 Bikes-001.csv",
          file: csv("Bikes-001.csv"),
        },
      ],
      { filePickMode: "folder", pickRoot: "Data Archive BT" },
    );

    expect(rows).toHaveLength(1);
    expect(rows[0].generatedPath).toBe("Flowed/CSV/26-430064 Cars-001.csv");
  });

  it("returns an empty list when no CSVs are selected", () => {
    expect(btFlowedCsvDatabaseRows([], { filePickMode: "folder", pickRoot: "Flowed" })).toEqual([]);
  });
});

describe("BT validation branch edge cases", () => {
  it("handles empty and CSV-root selections without Flowed database rows", () => {
    expect(btFlowedFolderPickLacksCsvSubfolder([], "Flowed")).toBe(true);
    expect(btFlowedFolderPickLacksCsvSubfolder([], "Other")).toBe(false);
    expect(btFlowedFolderPickLacksCsvSubfolder(
      [{ file: { name: "CSV/26-430064 Cars-001.csv" } }],
      "Flowed",
    )).toBe(false);
    expect(btSelectionIncludesFlowedOrCsvFolder([])).toBe(false);
    expect(btSelectionIncludesFlowedOrCsvFolder([
      { file: { name: "Flowed/CSV/26-430064 Cars-001.csv" } },
    ])).toBe(true);
  });

  it("formats the GCS-only warning only when database plotting is unavailable", () => {
    expect(formatBtGcsOnlyNoDatabasePlotAlert({ csvFiles: 0 })).toBeNull();
    expect(formatBtGcsOnlyNoDatabasePlotAlert({ csvFiles: 2, pickRoot: "CSV" })).toBeNull();
    expect(formatBtGcsOnlyNoDatabasePlotAlert({ csvFiles: 2, pickRoot: "Flowed" })).toMatchObject({
      severity: "warning",
    });
  });

  it("skips the missing-layout warning when the selection already has a usable layout", () => {
    expect(formatBtMissingFlowedCsvLayoutWarningIfNeeded([], { ok: true }, { filePickMode: "files" })).toBeNull();
    expect(formatBtMissingFlowedCsvLayoutWarningIfNeeded([], { ok: false })).toBeNull();
    expect(formatBtMissingFlowedCsvLayoutWarningIfNeeded([], { ok: true, plottableCsv: 1 })).toBeNull();
    expect(formatBtMissingFlowedCsvLayoutWarningIfNeeded([], { ok: true })).toMatchObject({ severity: "warning" });
  });

  it("uses available item lists for local CSV preflight", () => {
    const allItems = [{ relativePath: "all.csv" }];
    const scopedItems = [{ relativePath: "scoped.csv" }];
    expect(btCsvLocalPreflightFileItems(allItems, scopedItems)).toBe(scopedItems);
    expect(btCsvLocalPreflightFileItems(allItems, [])).toBe(allItems);
    expect(btCsvLocalPreflightFileItems([], [])).toEqual([]);
  });

  it("returns no meaningful-content match for whitespace and separators only", () => {
    expect(csvTextHasMeaningfulCellContent("  \n\t")).toBe(false);
    expect(csvTextHasMeaningfulCellContent(",;\t\n ;,\t")).toBe(false);
    expect(csvTextHasMeaningfulCellContent("TIME, count")).toBe(true);
  });

  it("formats single-file duplicate groups and classification alerts with fallback labels", () => {
    const duplicate = formatDuplicateContentAlert([{ files: ["26-430064 Cars-001.csv"] }]);
    expect(duplicate.categories[0].items).toContain("26-430064 Cars-001.csv");

    const misspellings = Array.from({ length: 11 }, (_, index) => ({
      loc: index === 0 ? "001" : "002",
      fileName: `26-430064 Bikesdfgs-${String(index + 1).padStart(3, "0")}.csv`,
      token: "Bikesdfgs",
      expected: "Bikes",
    }));
    const misspelledAlert = formatMisspelledClassificationAlert(misspellings, { context: "allFlow" });
    expect(misspelledAlert.summary).toMatch(/2 locations/);
    expect(misspelledAlert.technical).toMatch(/\+1 more/);
    expect(misspelledAlert.categories[0].name).toBe("Unknown vehicle class");

    const gaps = Array.from({ length: 11 }, (_, index) => ({
      loc: index === 0 ? "001" : "002",
      type: "Buses",
      exampleFileName: `26-430064 Buses-${String(index + 1).padStart(3, "0")}.csv`,
    }));
    const missingAlert = formatMissingClassificationAlert(gaps);
    expect(missingAlert.summary).toMatch(/2 locations/);
    expect(missingAlert.technical).toMatch(/\+1 more/);
  });

  it("formats validation failures that only have file names", () => {
    const alert = formatCsvValidationAlert({
      results: [{ file_name: "26-430064 Cars-001.csv", ok: false, errors: null }],
    });
    expect(alert.technical).toContain("Invalid CSV");
    expect(alert.categories[0].items[0]).toContain("Invalid CSV");
    expect(uploadAlertFindingLines({ findings: [null, " found ", ""] })).toEqual(["found"]);
  });

  it("keeps path validation results when the API response has no matching rows", async () => {
    validateUploadCsvs.mockResolvedValueOnce({});
    const { results } = await validateAllPlottableCsvs([
      {
        relativePath: "26-430064/Flowed/CSV/26-430064 Cars-001.csv",
        file: new File(["TIME,NL\n08:00,1"], "26-430064 Cars-001.csv", { type: "text/csv" }),
      },
    ]);
    expect(results).toHaveLength(1);
    expect(results[0].ok).toBe(true);
  });

  it("normalizes an aborted API request to AbortError", async () => {
    validateUploadCsvs.mockRejectedValueOnce(Object.assign(new Error("aborted"), { name: "AbortError" }));
    await expect(validateAllPlottableCsvs([
      {
        relativePath: "26-430064/Flowed/CSV/26-430064 Cars-001.csv",
        file: new File(["TIME,NL\n08:00,1"], "26-430064 Cars-001.csv", { type: "text/csv" }),
      },
    ])).rejects.toMatchObject({ name: "AbortError" });
  });

  it("handles empty and non-CSV inputs in sync and async scanners", async () => {
    expect(allCsvUploadRows(undefined)).toEqual([]);
    await expect(allCsvUploadRowsAsync(undefined)).resolves.toEqual([]);
    const csvItem = { relativePath: "Flowed/CSV/26-430064 Cars-001.csv" };
    expect(await allCsvUploadRowsAsync([csvItem])).toHaveLength(1);
    expect(await allCsvUploadRowsAsync([{ relativePath: "notes.txt" }])).toEqual([]);
    await expect(countFolderCsvPreflightRowsAsync([])).resolves.toEqual([]);
    expect(hasCountFolderCsvPreflight([])).toBe(false);
    expect(await countFolderCsvPreflightRowsAsync([{ relativePath: "notes.txt" }])).toEqual([]);
  });

  it("returns early for empty mapping and single-source interleave inputs", async () => {
    expect(await mapWithConcurrency(undefined, 0, async (item) => item)).toEqual([]);
    const rows = [{ generatedPath: "CSV/26-430064 Cars-001.csv" }];
    expect(interleaveRowsBySourceFolder(undefined)).toEqual([]);
    expect(interleaveRowsBySourceFolder(rows)).toBe(rows);
  });

  it("keeps only valid manual-count files in pre-upload review rows", () => {
    const items = [
      { relativePath: "Project/26-430064 Cars-001.csv" },
      { relativePath: "Project/notes.csv" },
      { relativePath: "Project/Bikes/26-430064 Bikes-001.csv" },
    ];
    expect(preUploadCheckCsvRows(items)).toHaveLength(1);
  });
});

describe("mapWithConcurrency", () => {
  it("invokes onProgress as workers finish", async () => {
    const onProgress = vi.fn();
    const out = await mapWithConcurrency(
      [1, 2, 3, 4, 5, 6, 7, 8],
      2,
      async (n) => n * 2,
      undefined,
      { onProgress },
    );
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14, 16]);
    expect(onProgress).toHaveBeenCalled();
    expect(onProgress.mock.calls.at(-1)?.[0]).toEqual({ done: 8, total: 8 });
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
    expect(failures[0].error).toBe("File is empty or corrupted.");
  });

  it("reports local preflight progress", async () => {
    const file = new File(["TIME,NL\n1/1/2024 8:00,1"], "26-430064 Cars-001.csv", { type: "text/csv" });
    const onProgress = vi.fn();
    const failures = await validatePlottableCsvsLocally([csvItem(file)], { onProgress });
    expect(failures).toEqual([]);
    expect(onProgress.mock.calls.some(([p]) => p.label === "Checking CSV files for corruption…")).toBe(true);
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
    expect(failures[0].error).toBe("File is empty or corrupted.");
  });

  it("flags comma-only csv with no cell values", async () => {
    const file = new File([",\r\n,\r\n,\r\n"], "25-140415 Bikes-001_Empty_Data.csv", {
      type: "text/csv",
    });
    const failures = await validatePlottableCsvsLocally([csvItem(file)]);
    expect(failures).toHaveLength(1);
    expect(failures[0].error).toBe("File is empty or corrupted.");
  });

  it("checks a comma-only csv that is a direct child and skips nested class and day folders", async () => {
    const file = new File([",\r\n,\r\n"], "25-140415 Bikes-001_Empty_Data.csv", { type: "text/csv" });
    const failures = await validatePlottableCsvsLocally([
      { relativePath: "Project/25-140415 Bikes-001.csv", file },
      { relativePath: "Project/Bikes/25-140415 Bikes-001.csv", file },
      { relativePath: "Project/Day 1 CSV/25-140415 Bikes-001.csv", file },
      { relativePath: "Project/Export/25-140415 Bikes-001.csv", file },
    ]);
    expect(failures).toHaveLength(1);
    expect(failures[0].label).toBe("Project/25-140415 Bikes-001.csv");
    expect(failures[0].error).toBe("File is empty or corrupted.");
  });

  it("reports empty or corrupt csvs only for the selected project in a mixed folder", async () => {
    const binary = new File(
      [new Uint8Array([0x50, 0x4b, 0x03, 0x04])],
      "24-140415-Cars-000.csv",
      { type: "text/csv" },
    );
    const otherEmpty = new File([",\r\n,\r\n"], "25-140415 Bikes-001_Empty_Data.csv", {
      type: "text/csv",
    });
    const selectedEmpty = new File([], "26-120066 Cars-001_Empty_Data.csv", { type: "text/csv" });
    const good = new File(
      ["Location,start\nTest,01/01/2024\nTIME,NL,NT\n01/01/2024 08:00,1,2\n"],
      "26-120066 Cars-002.csv",
      { type: "text/csv" },
    );
    const allItems = [
      {
        relativePath: "26-130218/Data Archive BT/Flowed/CSV/24-140415-Cars-000.csv",
        file: binary,
      },
      {
        relativePath: "26-130218/Data Archive BT/Flowed/CSV/25-140415 Bikes-001_Empty_Data.csv",
        file: otherEmpty,
      },
      {
        relativePath: "26-130218/Data Archive BT/Flowed/CSV/26-120066 Cars-001_Empty_Data.csv",
        file: selectedEmpty,
      },
      {
        relativePath: "26-130218/Data Archive BT/Flowed/CSV/26-120066 Cars-002.csv",
        file: good,
      },
    ];

    const selected = uploadClassification.filterFileItemsByProjectCode(allItems, "26-120066");
    const selectedFailures = await validatePlottableCsvsLocally(
      btCsvLocalPreflightFileItems(allItems, selected),
    );
    expect(selectedFailures).toHaveLength(1);
    expect(selectedFailures[0].label).toMatch(/26-120066 Cars-001_Empty_Data\.csv/);
    expect(selectedFailures[0].error).toBe("File is empty or corrupted.");
    expect(formatLocalCsvValidationAlert(selectedFailures).summary).toMatch(
      /1 CSV file\(s\) are empty or corrupted/i,
    );

    const other = uploadClassification.filterFileItemsByProjectCode(allItems, "24-140415");
    const otherFailures = await validatePlottableCsvsLocally(
      btCsvLocalPreflightFileItems(allItems, other),
    );
    expect(otherFailures).toHaveLength(1);
    expect(otherFailures[0].label).toMatch(/24-140415-Cars-000\.csv/);
    expect(otherFailures[0].error).toMatch(/binary/i);
  });

  it("flags comma-only csv inside Flowed/CSV in a mixed project folder", async () => {
    const good = new File(
      ["Location,start\nTest,01/01/2024\nTIME,NL,NT\n01/01/2024 08:00,1,2\n"],
      "26-430064 Cars-001.csv",
      { type: "text/csv" },
    );
    const empty = new File([",\r\n,\r\n"], "25-140415 Bikes-001_Empty_Data.csv", { type: "text/csv" });
    const failures = await validatePlottableCsvsLocally([
      {
        relativePath: "26-430064/Data Archive BT/Flowed/CSV/25-140415 Bikes-001_Empty_Data.csv",
        file: empty,
      },
      {
        relativePath: "26-430064/Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv",
        file: good,
      },
      { relativePath: "26-430064/Notes BT/25-140415 Bikes-001_Empty_Data.csv", file: empty },
    ]);
    expect(failures).toHaveLength(1);
    expect(failures[0].error).toBe("File is empty or corrupted.");
    expect(failures[0].label).toMatch(/Empty_Data/i);
  });

  it("flags missing file handle as empty", async () => {
    const failures = await validatePlottableCsvsLocally([
      {
        relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-001.csv",
        file: null,
      },
    ]);
    expect(failures[0].error).toBe("File is empty or corrupted.");
  });

  it("flags a corrupted csv that is a direct child of the uploaded folder", async () => {
    const bad = new File([new Uint8Array([0x76, 0x2b, 0x00, 0xcb, ...new Array(200).fill(0xab)])], "24-140415-Corrupted.csv", {
      type: "text/csv",
    });
    const failures = await validatePlottableCsvsLocally([
      { relativePath: "24-140415-Corrupted.csv", file: bad },
    ]);
    expect(failures).toHaveLength(1);
    expect(failures[0].error).toMatch(/binary/i);
  });

  it("skips a corrupted csv beside the uploaded folder when Flowed/CSV is present", async () => {
    const good = new File(
      ["Location,start\nTest,01/01/2024\nTIME,NL,NT\n01/01/2024 08:00,1,2\n"],
      "26-130218 HT-002.csv",
      { type: "text/csv" },
    );
    const bad = new File([], "26-130218 HT-001.csv", { type: "text/csv" });
    const failures = await validatePlottableCsvsLocally([
      { relativePath: "26-130218/Flowed/CSV/26-130218 HT-002.csv", file: good },
      { relativePath: "26-130218/26-130218 HT-001.csv", file: bad },
      { relativePath: "26-130218/Export/26-130218 HT-001.csv", file: bad },
    ]);
    expect(failures).toHaveLength(0);
  });

  it("checks a corrupted csv sitting directly in the uploaded folder when Flowed/CSV is absent", async () => {
    const bad = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...new Array(80).fill(1)])], "26-430064-Corrupted.csv", {
      type: "text/csv",
    });
    const failures = await validatePlottableCsvsLocally([
      { relativePath: "26-430064/26-430064-Corrupted.csv", file: bad },
      { relativePath: "26-430064/Export/26-430064-Corrupted.csv", file: bad },
      { relativePath: "26-430064/Processed/CSV/26-430064 Cars-001.csv", file: bad },
    ]);
    expect(failures).toHaveLength(1);
    expect(failures[0].label).toBe("26-430064/26-430064-Corrupted.csv");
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

  it("skips Synchro CSVs at Flowed root when CSV/ manual counts exist", async () => {
    const good = new File(
      ["Location,start\nTest,01/01/2024\nTIME,NL,NT\n01/01/2024 08:00,1,2\n"],
      "26-120066 Bikes-001.csv",
      { type: "text/csv" },
    );
    const synchro = new File(
      ["INTID,NBL,NBT\n1,2,3\n"],
      "26-120066Synchro_AM.csv",
      { type: "text/csv" },
    );
    const failures = await validatePlottableCsvsLocally([
      { relativePath: "CSV/26-120066 Bikes-001.csv", file: good },
      { relativePath: "26-120066Synchro_AM.csv", file: synchro },
      { relativePath: "26-120066Synchro_NOON.csv", file: synchro },
      { relativePath: "26-120066Synchro_PM.csv", file: synchro },
    ]);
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
        relativePath: "Flowed/csv/Cars/26-430064 Cars-001.csv",
        file: { size: 0, slice: async () => ({ arrayBuffer: async () => new ArrayBuffer(0) }) },
      },
    ]);
    expect(emptyHandle).toHaveLength(1);
    expect(emptyHandle[0].label).toBe("Flowed/csv/Cars/26-430064 Cars-001.csv");
    expect(emptyHandle[0].error).toBe("File is empty or corrupted.");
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

describe("interleaveRowsBySourceFolder", () => {
  it("spreads nested day folders so later folders are not left at the end", () => {
    const out = interleaveRowsBySourceFolder([
      { generatedPath: "Day 1 CSV/a.csv" },
      { generatedPath: "Day 1 CSV/b.csv" },
      { generatedPath: "Day 2 CSV/c.csv" },
      { generatedPath: "Day 3 CSV/d.csv" },
    ]);
    expect(out.map((row) => row.generatedPath)).toEqual([
      "Day 1 CSV/a.csv",
      "Day 2 CSV/c.csv",
      "Day 3 CSV/d.csv",
      "Day 1 CSV/b.csv",
    ]);
  });

  it("leaves a flat file list in the original order", () => {
    const rows = [{ generatedPath: "a.csv" }, { generatedPath: "b.csv" }];
    expect(interleaveRowsBySourceFolder(rows)).toEqual(rows);
  });
});

describe("hasCountFolderCsvPreflight", () => {
  it("stops at the first count-folder csv and ignores other files", () => {
    expect(hasCountFolderCsvPreflight(null)).toBe(false);
    expect(hasCountFolderCsvPreflight([
      { relativePath: "notes.txt", file: { name: "notes.txt" } },
    ])).toBe(false);
    expect(hasCountFolderCsvPreflight([
      { relativePath: "Flowed/CSV/26-430064 Cars-001.csv", file: { name: "26-430064 Cars-001.csv" } },
    ])).toBe(true);
    expect(hasCountFolderCsvPreflight([
      { relativePath: "CSV/26-430064 Cars-001.csv", file: { name: "26-430064 Cars-001.csv" } },
    ])).toBe(true);
    expect(hasCountFolderCsvPreflight([
      { relativePath: "Day 1/CSV/26-430064 Cars-001.csv", file: { name: "26-430064 Cars-001.csv" } },
    ])).toBe(true);
    expect(hasCountFolderCsvPreflight([
      { file: { name: "Flowed/CSV/26-430064 Cars-002.csv" } },
    ])).toBe(true);
    expect(hasCountFolderCsvPreflight([
      { relativePath: "Export/misc.csv", file: { name: "misc.csv" } },
    ], { filePickMode: "folder", pickRoot: "Export" })).toBe(false);
  });
});

describe("yielding csv row scans", () => {
  it("matches the sync scan and yields across a long file list", async () => {
    const items = Array.from({ length: 128 }, (_, index) => ({
      relativePath: index % 2 === 0
        ? `Flowed/CSV/26-430064 Cars-${String(index).padStart(3, "0")}.csv`
        : `notes-${index}.txt`,
      file: { name: index % 2 === 0 ? `26-430064 Cars-${index}.csv` : `notes-${index}.txt`, size: 10 },
    }));
    const options = { filePickMode: "folder", pickRoot: "Flowed" };
    const asyncRows = await allCsvUploadRowsAsync(items, options);
    const syncRows = allCsvUploadRows(items, options);
    expect(asyncRows.map((row) => row.generatedPath)).toEqual(syncRows.map((row) => row.generatedPath));
    const counted = await countFolderCsvPreflightRowsAsync(items, options);
    expect(counted.length).toBe(countFolderCsvPreflightRows(items, options).length);
    expect(counted.length).toBeGreaterThan(0);
  });
});

describe("countFolderCsvPreflightRows", () => {
  it("includes Flowed/CSV csvs but not archive siblings in a mixed folder", () => {
    const rows = countFolderCsvPreflightRows(
      [
        {
          relativePath: "26-430064/Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv",
          file: { name: "26-430064 Cars-001.csv" },
        },
        { relativePath: "26-430064/26-430064-Corrupted.csv", file: { name: "26-430064-Corrupted.csv" } },
      ],
      { filePickMode: "folder", pickRoot: "26-430064" },
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].relativePath).toMatch(/Flowed\/CSV/i);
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

  it("plots only Data Archive BT/Flowed/CSV for a project folder pick", () => {
    const rows = plottableCsvUploadRows(
      [
        {
          relativePath: "26-430064/Data Archive BT/Flowed/CSV/26-430064 Cars-001.csv",
          file: { name: "26-430064 Cars-001.csv" },
        },
        {
          relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-002.csv",
          file: { name: "26-430064 Cars-002.csv" },
        },
      ],
      { filePickMode: "folder", pickRoot: "26-430064" },
    );
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.relativePath)).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Data Archive BT/Flowed/CSV/"),
        expect.stringContaining("Flowed/csv/"),
      ]),
    );
  });
});

describe("preUploadCheckCsvRows", () => {
  const csv = (relativePath) => ({
    relativePath,
    file: { name: relativePath.split("/").pop() },
  });

  it("checks only Flowed/CSV when that folder is in the upload, and skips direct children", () => {
    const rows = preUploadCheckCsvRows([
      csv("Project/Flowed/CSV/26-430064 Cars-001.csv"),
      csv("Project/26-430064 Bikes-002.csv"),
      csv("Project/Day 1 CSV/26-430064 Cars-003.csv"),
      csv("Project/Bikes/26-430064 Bikes-004.csv"),
      csv("Project/Export/26-430064 Cars-005.csv"),
      csv("Project/readme.txt"),
    ]);
    expect(rows.map((row) => row.relativePath)).toEqual([
      "Project/Flowed/CSV/26-430064 Cars-001.csv",
    ]);
  });

  it("checks a count CSV that is a direct child when the folder has no Flowed/CSV", () => {
    const rows = preUploadCheckCsvRows([
      csv("Project/26-430064 Cars-001.csv"),
      csv("Project/Bikes/26-430064 Bikes-002.csv"),
      csv("Project/Day 1/Cars/26-430064 Cars-003.csv"),
    ]);
    expect(rows.map((row) => row.relativePath)).toEqual(["Project/26-430064 Cars-001.csv"]);
  });

  it("checks CSVs dropped directly in a day folder the user uploaded", () => {
    const rows = preUploadCheckCsvRows(
      [csv("Day 1 CSV/26-020098 Cars-001.csv")],
      { filePickMode: "folder", pickRoot: "Day 1 CSV" },
    );
    expect(rows).toHaveLength(1);
  });

  it("still reviews a non-plottable csv that sits in Flowed/CSV", () => {
    const rows = preUploadReviewCsvRows([
      csv("Project/Flowed/CSV/notes.csv"),
      csv("Project/Bikes/26-430064 Bikes-004.csv"),
    ]);
    expect(rows.map((row) => row.relativePath)).toEqual(["Project/Flowed/CSV/notes.csv"]);
  });
});

describe("btCsvLocalPreflightFileItems", () => {
  it("uses the selected-project scope when items are provided", () => {
    const allItems = [{ relativePath: "a.csv" }];
    const items = [{ relativePath: "b.csv" }];
    expect(btCsvLocalPreflightFileItems(allItems, items)).toBe(items);
    expect(btCsvLocalPreflightFileItems([], items)).toEqual(items);
    expect(btCsvLocalPreflightFileItems(null, items)).toEqual(items);
  });

  it("falls back to the full folder when no scoped list was passed", () => {
    const allItems = [{ relativePath: "a.csv" }];
    expect(btCsvLocalPreflightFileItems(allItems, [])).toBe(allItems);
    expect(btCsvLocalPreflightFileItems(allItems, null)).toBe(allItems);
  });
});

describe("btPreUploadEmptyCsvItems", () => {
  const empty = (relativePath) => ({ relativePath, file: { name: relativePath.split("/").pop(), size: 0 } });
  const filled = (relativePath) => ({ relativePath, file: { name: relativePath.split("/").pop(), size: 12 } });

  it("returns only empty CSVs in the pre-upload scope", () => {
    const items = [
      empty("Project/Flowed/CSV/26-430064 Cars-001.csv"),
      filled("Project/Flowed/CSV/26-430064 Cars-002.csv"),
      empty("Project/notes.txt"),
      empty("Project/Bikes/26-430064 Bikes-004.csv"),
    ];
    expect(btPreUploadEmptyCsvItems(items, { filePickMode: "folder" }).map((item) => item.relativePath)).toEqual([
      "Project/Flowed/CSV/26-430064 Cars-001.csv",
    ]);
  });

  it("returns an empty list when nothing was picked", () => {
    expect(btPreUploadEmptyCsvItems(null)).toEqual([]);
    expect(btPreUploadEmptyCsvItems([])).toEqual([]);
  });
});

describe("validatePlottableCsvPathNames", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("flags a project id mismatch against the typed project", () => {
    const items = [
      {
        relativePath: "Flowed/CSV/26-430064 Cars-001.csv",
        file: { name: "26-430064 Cars-001.csv" },
      },
    ];
    const { results } = validatePlottableCsvPathNames(items, {
      filePickMode: "folder",
      projectCode: "26-999999",
    });
    expect(results).toHaveLength(1);
    expect(results[0].ok).toBe(false);
    expect(results[0].errors[0]).toMatch(/does not match 26-999999/);
  });

  it("accepts plottable paths that match the typed project", () => {
    const items = [
      {
        relativePath: "Flowed/CSV/26-430064 Cars-001.csv",
        file: { name: "26-430064 Cars-001.csv" },
      },
    ];
    const { results } = validatePlottableCsvPathNames(items, {
      filePickMode: "folder",
      projectCode: "26-430064",
    });
    expect(results).toHaveLength(1);
    expect(results[0].ok).toBe(true);
  });

  it("flags malformed project ids in plottable paths", () => {
    const items = [
      {
        relativePath: "26-430064/Flowed/csv/26-30014/26-430064 Cars-001.csv",
        file: { name: "26-430064 Cars-001.csv" },
      },
    ];
    const { results } = validatePlottableCsvPathNames(items, { filePickMode: "folder" });
    expect(results[0].ok).toBe(false);
    expect(results[0].errors[0]).toMatch(/Invalid Project ID/i);
  });

  it("flags plottable CSV paths with no detectable project id", () => {
    vi.spyOn(uploadClassification, "extractProjectCodeFromPath").mockReturnValue(null);
    const items = [
      {
        relativePath: "Flowed/CSV/26-430064 Cars-001.csv",
        file: { name: "26-430064 Cars-001.csv" },
      },
    ];
    const { results } = validatePlottableCsvPathNames(items, { filePickMode: "folder" });
    expect(results[0].ok).toBe(false);
    expect(results[0].errors[0]).toMatch(/No project ID/i);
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

describe("validatePlottableCsvsLocally", () => {
  it("aborts when the signal is already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      validatePlottableCsvsLocally(
        [{
          relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-001.csv",
          file: new File(["TIME,a\n1,2"], "26-430064 Cars-001.csv", { type: "text/csv" }),
        }],
        { signal: controller.signal },
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("validateAllPlottableCsvs", () => {
  it("accepts plottable paths whose project ID matches the typed project", async () => {
    const { results } = await validateAllPlottableCsvs(
      [
        {
          relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-001.csv",
          file: new File(["ignored"], "26-430064 Cars-001.csv", { type: "text/csv" }),
        },
      ],
      "req-1",
      { typedProjectId: "26-430064" },
    );
    expect(results).toHaveLength(1);
    expect(results[0].ok).toBe(true);
  });

  it("does not pre-check nested CSVs that are outside Flowed/CSV", async () => {
    validateUploadCsvs.mockClear();
    const { results } = await validateAllPlottableCsvs([
      {
        relativePath: "Project/Bikes/26-430064 Bikes-001.csv",
        file: new File(["TIME,a\n1,2"], "26-430064 Bikes-001.csv", { type: "text/csv" }),
      },
      {
        relativePath: "Project/26-430064 Cars-002.csv",
        file: new File(["TIME,a\n1,2"], "26-430064 Cars-002.csv", { type: "text/csv" }),
      },
    ]);
    expect(results).toHaveLength(1);
    expect(results[0].object_name).toBe("Project/26-430064 Cars-002.csv");
    expect(validateUploadCsvs).toHaveBeenCalledTimes(1);
    const sent = validateUploadCsvs.mock.calls[0][0].map((item) => item.object_name);
    expect(sent).toEqual(["Project/26-430064 Cars-002.csv"]);
  });

  it("returns empty results when nothing is plottable", async () => {
    const { results } = await validateAllPlottableCsvs([
      { relativePath: "readme.txt", file: new File(["x"], "readme.txt") },
    ]);
    expect(results).toEqual([]);
  });

  it("flags project ID mismatch against typed project", async () => {
    const { results } = await validateAllPlottableCsvs(
      [
        {
          relativePath: "26-430064/Flowed/csv/Cars/26-999999 Cars-001.csv",
          file: new File(["x"], "26-999999 Cars-001.csv", { type: "text/csv" }),
        },
      ],
      "req-mismatch",
      { typedProjectId: "26-430064" },
    );
    expect(results).toHaveLength(1);
    expect(results[0].ok).toBe(false);
    expect(results[0].errors[0]).toMatch(/does not match/i);
  });

  it("aborts when the signal is already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      validateAllPlottableCsvs(
        [
          {
            relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-001.csv",
            file: new File(["TIME,a\n1,2"], "26-430064 Cars-001.csv", { type: "text/csv" }),
          },
        ],
        "req-abort",
        { signal: controller.signal },
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("flags malformed project IDs in plottable paths", async () => {
    const { results } = await validateAllPlottableCsvs([
      {
        relativePath: "26-430064/Flowed/csv/26-30014/26-430064 Cars-001.csv",
        file: new File(["x"], "26-430064 Cars-001.csv", { type: "text/csv" }),
      },
    ]);
    expect(results[0].ok).toBe(false);
    expect(results[0].errors[0]).toMatch(/Invalid Project ID/i);
  });

  it("does not treat non-count CSVs outside the strict folders as plottable", async () => {
    const { results } = await validateAllPlottableCsvs([
      {
        relativePath: "Manual-counts/Cars/counts.csv",
        file: new File(["x"], "counts.csv", { type: "text/csv" }),
      },
    ]);
    expect(results).toEqual([]);
  });

  it("batches API validation calls for path-valid plottable CSVs", async () => {
    await validateAllPlottableCsvs(
      [
        {
          relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-001.csv",
          file: new File(["TIME,a\n1,2"], "26-430064 Cars-001.csv", { type: "text/csv" }),
        },
      ],
      "req-batch",
      { projectCode: "26-430064", typedProjectId: "26-999999" },
    );
    expect(validateUploadCsvs).toHaveBeenCalledWith(
      expect.any(Array),
      "req-batch",
      undefined,
      { project_code: "26-430064" },
    );
  });

  it("reports API validation progress while building payloads", async () => {
    const onProgress = vi.fn();
    await validateAllPlottableCsvs(
      [
        {
          relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-001.csv",
          file: new File(["TIME,a\n1,2"], "26-430064 Cars-001.csv", { type: "text/csv" }),
        },
      ],
      "req-progress",
      { projectCode: "26-430064", onProgress },
    );
    expect(onProgress.mock.calls.some(([p]) => p.label === "Checking CSV data quality…")).toBe(true);
  });

  it("uses a default incomplete message when the API error has no text", async () => {
    validateUploadCsvs.mockRejectedValueOnce(new Error(""));
    try {
      const { results } = await validateAllPlottableCsvs(
        [{
          relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-001.csv",
          file: new File(["TIME,a\n1,2"], "26-430064 Cars-001.csv", { type: "text/csv" }),
        }],
        "req-fail-empty",
      );
      expect(results[0].issues.validation_incomplete[0].detail).toMatch(/Validation request failed/i);
    } finally {
      validateUploadCsvs.mockImplementation(async (items) => ({
        results: (items || []).map((item) => ({
          object_name: item.object_name,
          ok: true,
          errors: [],
          issues: {},
          issue_counts: {},
        })),
      }));
    }
  });

  it("marks batch rows validation_incomplete when the API request fails", async () => {
    validateUploadCsvs.mockRejectedValueOnce(new Error("timeout"));
    try {
      const { results } = await validateAllPlottableCsvs(
        [{
          relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-001.csv",
          file: new File(["TIME,a\n1,2"], "26-430064 Cars-001.csv", { type: "text/csv" }),
        }],
        "req-fail",
      );
      expect(results).toHaveLength(1);
      expect(results[0].issue_counts?.validation_incomplete).toBe(1);
    } finally {
      validateUploadCsvs.mockImplementation(async (items) => ({
        results: (items || []).map((item) => ({
          object_name: item.object_name,
          ok: true,
          errors: [],
          issues: {},
          issue_counts: {},
        })),
      }));
    }
  });

  it("validates plottable CSVs in multiple API batches when the selection exceeds 30 files", async () => {
    validateUploadCsvs.mockClear();
    const items = Array.from({ length: 31 }, (_, index) => {
      const loc = String(index + 1).padStart(3, "0");
      const name = `26-430064 Cars-${loc}.csv`;
      return {
        relativePath: `26-430064/Flowed/csv/Cars/${name}`,
        file: new File(["TIME,a\n1,2"], name, { type: "text/csv" }),
      };
    });
    const { results } = await validateAllPlottableCsvs(items, "req-multi");
    expect(results).toHaveLength(31);
    expect(validateUploadCsvs.mock.calls.length).toBe(2);
  });

  it("rethrows cancelled API requests as AbortError", async () => {
    validateUploadCsvs.mockRejectedValueOnce(Object.assign(new Error("cancelled"), { code: "ERR_CANCELED" }));
    try {
      await expect(
        validateAllPlottableCsvs(
          [{
            relativePath: "26-430064/Flowed/csv/Cars/26-430064 Cars-001.csv",
            file: new File(["TIME,a\n1,2"], "26-430064 Cars-001.csv", { type: "text/csv" }),
          }],
          "req-cancel",
        ),
      ).rejects.toMatchObject({ name: "AbortError" });
    } finally {
      validateUploadCsvs.mockImplementation(async (items) => ({
        results: (items || []).map((item) => ({
          object_name: item.object_name,
          ok: true,
          errors: [],
          issues: {},
          issue_counts: {},
        })),
      }));
    }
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
    expect(mapped.results[0].file_name).toBe("Cars/26-430064 Cars-001.csv");
  });

  it("keeps day-folder origin in the pre-upload data quality alert", () => {
    const payload = {
      results: [
        {
          object_name: "day2/26-020098 Cars-020.csv",
          ok: true,
          issues: {
            invalid_time_rows: [
              { line: 8, time: "not-a-date", detail: 'Invalid TIME / date format "not-a-date" (row not plotted)' },
            ],
          },
          issue_counts: { invalid_time_rows: 1 },
        },
      ],
    };
    const alert = formatBtPreUploadDataQualityAlert(payload);
    expect(alert.technical).toContain("day2/26-020098 Cars-020.csv");
    expect(alert.technical).toMatch(/row 8/i);
    expect(alert.technical).toMatch(/col A/i);
    expect(alert.technical).toMatch(/row not plotted/i);
    expect(alert.technical).not.toMatch(/: Not plotted$/m);
  });

  it("lists every nested folder that has issues", () => {
    const payload = {
      results: ["Day 1 CSV", "Day 2 CSV", "Day 3 CSV"].map((folder) => ({
        object_name: `${folder}/26-020098 Cars-020.csv`,
        ok: true,
        issues: {
          invalid_time_rows: [
            { line: 40, time: "(blank)", column: "TIME", detail: "Row 40, col A: Missing required TIME value (row not plotted)" },
          ],
        },
        issue_counts: { invalid_time_rows: 1 },
      })),
    };
    const alert = formatBtPreUploadDataQualityAlert(payload);
    expect(alert.summary).toMatch(/3 folders/i);
    expect(alert.technical).toContain("Day 1 CSV");
    expect(alert.technical).toContain("Day 2 CSV");
    expect(alert.technical).toContain("Day 3 CSV");
    expect(alert.findings?.some((line) => /Day 3 CSV/.test(line))).toBe(true);
  });

  it("shows distinct TIME samples instead of repeating the same technical line", () => {
    const payload = {
      results: [
        {
          object_name: "26-020098 Cars-028.csv",
          ok: true,
          issues: {
            nonstandard_time_format: [
              { line: 12, time: "03-18-2026 06:00", detail: "Non-standard TIME format (day-first date); plotted to database" },
              { line: 13, time: "03-18-2026 06:15", detail: "Non-standard TIME format (day-first date); plotted to database" },
            ],
          },
          issue_counts: { nonstandard_time_format: 2 },
        },
      ],
    };
    const alert = formatBtPreUploadDataQualityAlert(payload);
    expect(alert.technical).toContain("03-18-2026 06:00");
    expect(alert.technical).toContain("03-18-2026 06:15");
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

  it("scopes pre-upload validation rows to uploaded object names", () => {
    const payload = {
      results: [
        {
          object_name: "Cars/26-430064 Cars-001.csv",
          ok: true,
          issues: {},
          issue_counts: {},
        },
        {
          object_name: "Bikes/26-430064 Bikes-001.csv",
          ok: true,
          issues: { empty_cells: [{ time: "01/01/2024 08:00", column: "NL", line: 4 }] },
          issue_counts: { empty_cells: 1 },
        },
      ],
    };
    expect(csvValidationFileResultsForObjectNames(payload, ["Cars/26-430064 Cars-001.csv"])).toEqual([
      expect.objectContaining({ object_name: "Cars/26-430064 Cars-001.csv", ok: true }),
    ]);
    expect(csvValidationFileResultsForObjectNames(payload, [])).toEqual([]);
    expect(csvValidationFileResultsForObjectNames(payload, null)).toEqual([]);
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
    expect(alert?.findings).toHaveLength(6);
    expect(alert?.technical).toMatch(/\+2 more categories/i);
    expect(alert?.technical).toMatch(/26-430064 Cars-001\.csv:/);
  });

  it("dedupes identical structured rows in pre-upload categories", () => {
    const issue = { time: "2/3/2026 7:00", column: "EU", line: 11 };
    const alert = formatBtPreUploadDataQualityAlert({
      results: [{
        object_name: "Cars/26-430064 Cars-001.csv",
        ok: true,
        issues: { empty_cells: [issue, { ...issue }] },
        issue_counts: { empty_cells: 2 },
      }],
    });
    expect(alert?.categories?.[0]?.items).toHaveLength(1);
  });

  it("lists every structured issue in categories for the pre-upload panel", () => {
    const emptyIssues = Array.from({ length: 12 }, (_, index) => ({
      time: `2/3/2026 7:${index}`,
      column: "EU",
      line: index + 11,
    }));
    const alert = formatBtPreUploadDataQualityAlert({
      results: [{
        object_name: "26-120066 - Issues/Data Archive BT/Flowed/CSV/26-120066 Bikes-001.csv",
        ok: true,
        issues: { empty_cells: emptyIssues },
        issue_counts: { empty_cells: 12 },
      }],
    });
    expect(alert?.categories?.[0]?.items).toHaveLength(12);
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
    expect(alert?.categories?.[0]?.name).toMatch(/Empty or missing count values/i);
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

  it("detects missing classes for Data Archive BT folder pick (Flowed/CSV queue)", () => {
    const flowed = (loc, types, project = "25-010051") => types.map((type) => ({
      relativePath: `Data Archive BT/Flowed/CSV/${project} ${type}-${loc}.csv`,
      ...csvFile(`${project} ${type}-${loc}.csv`),
    }));
    const items = [
      ...flowed("001", ["Bikes", "Cars", "Buses"]),
      ...flowed("002", ["Bikes", "Cars"]),
    ];
    const gaps = findMissingClassificationsAcrossLocations(items, { pickRoot: "Data Archive BT" });
    expect(gaps).toEqual([
      expect.objectContaining({
        loc: "002",
        type: "Buses",
        exampleFileName: "25-010051 Buses-002.csv",
        exampleGeneratedPath: "Flowed/CSV/25-010051 Buses-002.csv",
      }),
    ]);
  });

  it("detects missing classes for Flowed folder pick (CSV/ queue)", () => {
    const csv = (loc, types, project = "25-010051") => types.map((type) => ({
      relativePath: `Flowed/CSV/${project} ${type}-${loc}.csv`,
      ...csvFile(`${project} ${type}-${loc}.csv`),
    }));
    const items = [
      ...csv("001", ["Bikes", "Cars", "Buses"]),
      ...csv("002", ["Bikes", "Cars"]),
    ];
    const gaps = findMissingClassificationsAcrossLocations(items, { pickRoot: "Flowed" });
    expect(gaps).toEqual([expect.objectContaining({ loc: "002", type: "Buses" })]);
  });

  it("detects missing classes when location is only in the folder path", () => {
    const folderLoc = (folder, types, project = "25-010051") => types.map((type) => ({
      relativePath: `Data Archive BT/Flowed/CSV/${folder}/${project} ${type}.csv`,
      ...csvFile(`${project} ${type}.csv`),
    }));
    const items = [
      ...folderLoc("001", ["Bikes", "Cars", "Buses"]),
      ...folderLoc("002", ["Bikes", "Cars"]),
      ...folderLoc("003", ["Bikes", "Cars", "Buses"]),
    ];
    const gaps = findMissingClassificationsAcrossLocations(items);
    expect(gaps).toEqual([
      expect.objectContaining({
        loc: "002",
        type: "Buses",
        exampleFileName: "25-010051 Buses-002.csv",
      }),
    ]);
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
    expect(gaps[0].exampleGeneratedPath).toBe("002/26-340108 Buses-002.csv");
  });

  it("formats a user-facing warning", () => {
    const alert = formatMissingClassificationAlert([
      {
        loc: "002",
        type: "Buses",
        exampleFileName: "26-340108 Buses-002.csv",
        exampleGeneratedPath: "002/26-340108 Buses-002.csv",
      },
    ]);
    expect(alert?.severity).toBe("warning");
    expect(alert?.summary).toMatch(/missing across/i);
    expect(alert?.categories?.[0]?.name).toBe("Missing Class File");
    expect(alert?.technical).toMatch(
      /Missing Class File: 002\/26-340108 Buses-002\.csv/,
    );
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
    expect(gaps[0]).toMatchObject({ loc: "003", type: "Bike" });
  });

  it("checks Data Archive BT/Flowed/CSV when day folders exist elsewhere in the pick", () => {
    const flowed = (loc, types, project = "25-010051") => types.map((type) => ({
      relativePath: `25-010051/Data Archive BT/Flowed/CSV/${project} ${type}-${loc}.csv`,
      ...csvFile(`${project} ${type}-${loc}.csv`),
    }));
    const dayNote = (folder) => ({
      relativePath: `${folder}/field-notes.csv`,
      ...csvFile("field-notes.csv"),
    });
    const items = [
      ...flowed("001", ["Bikes", "Cars", "Buses"]),
      ...flowed("002", ["Bikes", "Cars"]),
      ...flowed("003", ["Bikes", "Cars", "Buses"]),
      dayNote("Day 1 CSV"),
      dayNote("Day 2 CSV"),
    ];
    const gaps = findMissingClassificationsAcrossLocations(items);
    expect(gaps).toEqual([
      expect.objectContaining({
        loc: "002",
        type: "Buses",
        sourceFolder: "Data Archive BT",
        exampleFileName: "25-010051 Buses-002.csv",
      }),
    ]);
  });

  it("checks flat Flowed/CSV picks when day-folder manual counts are in the same selection", () => {
    const flowed = (loc, types, project = "25-010051") => types.map((type) => ({
      relativePath: `${project} ${type}-${loc}.csv`,
      ...csvFile(`${project} ${type}-${loc}.csv`),
    }));
    const dayFiles = (folder, loc, types, project = "25-010051") => types.map((type) => ({
      relativePath: `${folder}/${project} ${type}-${loc}.csv`,
      ...csvFile(`${project} ${type}-${loc}.csv`),
    }));
    const items = [
      ...flowed("001", ["Bikes", "Cars", "Buses"]),
      ...flowed("002", ["Bikes", "Cars"]),
      ...dayFiles("Day 1 CSV", "001", ["Peds_Peds"]),
      ...dayFiles("Day 2 CSV", "002", ["Peds_Peds"]),
    ];
    const gaps = findMissingClassificationsAcrossLocations(items);
    expect(gaps).toEqual([
      expect.objectContaining({
        loc: "002",
        type: "Buses",
        exampleFileName: "25-010051 Buses-002.csv",
      }),
    ]);
  });

  it("evaluates missing classes separately for each day folder", () => {
    const dayFiles = (folder, loc, types, project = "26-020098") => types.map((type) => ({
      relativePath: `${folder}/${project} ${type}-${loc}.csv`,
      ...csvFile(`${project} ${type}-${loc}.csv`),
    }));
    const items = [
      ...dayFiles("Day 1 CSV", "001", ["Bikes", "Cars"]),
      ...dayFiles("Day 1 CSV", "002", ["Bikes"]),
      ...dayFiles("Day 2 CSV", "001", ["Bikes"]),
      ...dayFiles("Day 2 CSV", "002", ["Bikes", "Cars"]),
    ];
    const gaps = findMissingClassificationsAcrossLocations(items);
    expect(gaps).toEqual(expect.arrayContaining([
      expect.objectContaining({
        loc: "002",
        type: "Cars",
        sourceFolder: "Day 1 CSV",
        exampleFileName: "26-020098 Cars-002.csv",
      }),
      expect.objectContaining({
        loc: "001",
        type: "Cars",
        sourceFolder: "Day 2 CSV",
        exampleFileName: "26-020098 Cars-001.csv",
      }),
    ]));
    expect(gaps).toHaveLength(2);
  });

  it("still flags missing classes when the same locations also have misspelled files", () => {
    const items = [
      ...locFiles("001", ["Biks", "cas", "HT", "Peds_Pids"], "26-450017"),
      ...locFiles("002", ["Crs", "Pids_Peds"], "26-450017"),
      ...locFiles("003", ["Bies", "Cars", "HT"], "26-450017"),
    ];
    const gaps = findMissingClassificationsAcrossLocations(items);
    expect(gaps).toEqual(expect.arrayContaining([
      expect.objectContaining({ loc: "002", type: "Bikes", exampleFileName: "26-450017 Bikes-002.csv" }),
      expect.objectContaining({ loc: "002", type: "HT", exampleFileName: "26-450017 HT-002.csv" }),
      expect.objectContaining({ loc: "003", type: "Peds_Peds", exampleFileName: "26-450017 Peds_Peds-003.csv" }),
    ]));
    expect(gaps.some((g) => g.loc === "002" && /car/i.test(g.type))).toBe(false);
    expect(gaps.some((g) => g.loc === "001" && /bike/i.test(g.type))).toBe(false);
    expect(gaps.some((g) => g.loc === "003" && /bike/i.test(g.type))).toBe(false);
  });

  it("does not emit a missing-file gap for a class that is only misspelled at that location", () => {
    const items = [
      ...locFiles("001", ["Biks", "Cars"]),
      ...locFiles("002", ["Bikes", "Cars"]),
    ];
    expect(findMissingClassificationsAcrossLocations(items)).toEqual([]);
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

  it("hides a misspelling from All Flow when the corrected class is the one to read", () => {
    const files = [
      flowFile("002", "Crs"),
      flowFile("002", "Cars"),
      flowFile("003", "Biks"),
    ];
    const rows = findMisspelledClassificationsInAllFlowFiles(files);
    expect(rows).toEqual([
      expect.objectContaining({ loc: "003", token: "Biks", expected: "Bikes" }),
    ]);
  });

  it("leaves misspelled names out of the Flow Type list after a corrected re-upload", () => {
    const files = [
      { ...flowFile("001", "cas"), file_name: "26-450017 cas-001(4).csv", created_at: "2026-07-13T02:00:00+08:00" },
      { ...flowFile("001", "Biks"), file_name: "26-450017 Biks-001(4).csv", created_at: "2026-07-13T02:00:01+08:00" },
      { ...flowFile("001", "Cars"), created_at: "2026-07-14T03:28:00+08:00" },
      { ...flowFile("001", "Bikes"), created_at: "2026-07-14T03:28:01+08:00" },
      { ...flowFile("002", "Crs"), file_name: "26-450017 Crs-002(4).csv", created_at: "2026-07-13T02:00:02+08:00" },
      { ...flowFile("002", "Cars"), created_at: "2026-07-14T03:28:02+08:00" },
      { ...flowFile("003", "Bies"), file_name: "26-450017 Bies-003(4).csv", created_at: "2026-07-13T02:00:03+08:00" },
      { ...flowFile("003", "Bikes"), created_at: "2026-07-14T03:28:03+08:00" },
    ];
    const kept = latestAllFlowClassFiles(files);
    expect(collectFlowCompareTypes(kept)).toEqual(["Bikes", "Cars"]);
    expect(findMisspelledClassificationsInAllFlowFiles(files)).toEqual([]);
  });

  it("does not warn about an older Peds misspelling while the corrected Peds counts load", () => {
    // 26-450017: Pids_Peds-002(7) at 06:20:26, Peds_Peds-002(11) at 06:20:47.
    // The corrected file's movements load first, so it reads as Peds while the
    // older misspelling is still a stub.
    const pidsStub = {
      object_name: "Data Archive BT/Flowed/CSV/26-450017 Pids_Peds-002(7).csv",
      file_name: "26-450017 Pids_Peds-002(7).csv",
      created_at: "2026-10-23T06:20:26.877793+08:00",
      movements: [],
      _stub: true,
    };
    const pedsLoaded = {
      object_name: "Data Archive BT/Flowed/CSV/26-450017 Peds_Peds-002(11).csv",
      file_name: "26-450017 Peds_Peds-002(11).csv",
      created_at: "2026-10-23T06:20:47.998768+08:00",
      movements: ["ENB", "ESB", "NEB", "NWB"],
    };
    expect(findMisspelledClassificationsInAllFlowFiles([pedsLoaded, pidsStub])).toEqual([]);
    expect(findMisspelledClassificationsInAllFlowFiles([
      { ...pedsLoaded, movements: [], _stub: true },
      { ...pidsStub, movements: ["ENB", "ESB"], _stub: false },
    ])).toEqual([]);
    expect(isFlowCompareFile(pidsStub)).toBe(false);
  });

  it("drops an older misspelling when a later append corrected that class", () => {
    const files = [
      {
        ...flowFile("002", "Crs"),
        created_at: "2026-07-13T02:00:00+08:00",
      },
      {
        ...flowFile("002", "Cars"),
        created_at: "2026-07-14T03:28:00+08:00",
      },
      {
        ...flowFile("003", "Biks"),
        created_at: "2026-07-14T03:28:05+08:00",
      },
    ];
    const rows = findMisspelledClassificationsInAllFlowFiles(files);
    expect(rows).toEqual([
      expect.objectContaining({ loc: "003", token: "Biks", expected: "Bikes" }),
    ]);
  });

  it("keeps loose files and prefers a corrected spelling when neither file has a time", () => {
    expect(latestAllFlowClassFiles(null)).toEqual([]);
    const loose = { file_name: "readme.txt", object_name: "notes/readme.txt" };
    const noLoc = {
      file_name: "26-450017 Cars.csv",
      object_name: "notes/26-450017 Cars.csv",
      movements: ["NL"],
    };
    const noTimeMiss = flowFile("004", "Crs");
    const noTimeFixed = flowFile("004", "Cars");
    const windows = {
      file_name: "26-450017 Cars-006.csv",
      object_name: "Flowed\\csv\\26-450017\\006\\26-450017 Cars-006.csv",
      movements: ["NL"],
    };
    const nameOnly = {
      file_name: "26-450017 Bikes-007.csv",
      movements: ["NL"],
    };
    const kept = latestAllFlowClassFiles([
      null,
      loose,
      noLoc,
      noTimeMiss,
      noTimeFixed,
      windows,
      nameOnly,
    ]);
    expect(kept).toContain(loose);
    expect(kept).toContain(noLoc);
    expect(kept).toContain(noTimeFixed);
    expect(kept).toContain(windows);
    expect(kept).toContain(nameOnly);
    expect(kept).not.toContain(noTimeMiss);
    expect(findMisspelledClassificationsInAllFlowFiles([
      { movements: ["NL"] },
      loose,
    ])).toEqual([]);
  });

  it("keeps a misspelling that is newer than the corrected file", () => {
    const files = [
      {
        ...flowFile("002", "Cars"),
        created_at: "2026-07-13T02:00:00+08:00",
      },
      {
        ...flowFile("002", "Crs"),
        created_at: "2026-07-14T03:28:00+08:00",
      },
    ];
    const rows = findMisspelledClassificationsInAllFlowFiles(files);
    expect(rows).toEqual([
      expect.objectContaining({ loc: "002", token: "Crs", expected: "Cars" }),
    ]);
  });
});

describe("findMisspelledClassificationsInUpload", () => {
  const csvFile = (name) => ({
    file: new File(["TIME\n08:00,1"], name, { type: "text/csv" }),
  });

  it("returns misspelled classification tokens from plottable CSVs", () => {
    const items = [
      {
        relativePath: "26-340108/001/26-340108 Bikesdfgs-001.csv",
        ...csvFile("26-340108 Bikesdfgs-001.csv"),
      },
      {
        relativePath: "26-340108/002/26-340108 Cars-002.csv",
        ...csvFile("26-340108 Cars-002.csv"),
      },
    ];
    const rows = findMisspelledClassificationsInUpload(items);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      loc: "001",
      fileName: "26-340108 Bikesdfgs-001.csv",
      token: "Bikesdfgs",
      expected: "Bikes",
    });
    expect(rows[0].canonicalKey).toBeTruthy();
  });

  it("returns empty when all classification tokens are valid", () => {
    const items = [
      {
        relativePath: "26-340108/001/26-340108 Bikes-001.csv",
        ...csvFile("26-340108 Bikes-001.csv"),
      },
    ];
    expect(findMisspelledClassificationsInUpload(items)).toEqual([]);
  });

  it("flags misspellings in each day folder when uploading Day 1–3 together", () => {
    const items = ["Day 1 CSV", "Day 2 CSV", "Day 3 CSV"].flatMap((folder) => ([
      {
        relativePath: `${folder}/26-020098 S Bik-001.csv`,
        ...csvFile("26-020098 S Bik-001.csv"),
      },
      {
        relativePath: `${folder}/26-020098 Cars-002.csv`,
        ...csvFile("26-020098 Cars-002.csv"),
      },
    ]));
    const rows = findMisspelledClassificationsInUpload(items);
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.displayLabel)).toEqual([
      "Day 1 CSV/26-020098 S Bik-001.csv",
      "Day 2 CSV/26-020098 S Bik-001.csv",
      "Day 3 CSV/26-020098 S Bik-001.csv",
    ]);
    expect(rows.every((row) => row.token === "S Bik" && row.expected === "S Bike")).toBe(true);
  });

  it("checks day-folder CSVs even when Flowed/csv files are also selected", () => {
    const items = [
      {
        relativePath: "Flowed/csv/26-020098 Cars-001.csv",
        ...csvFile("26-020098 Cars-001.csv"),
      },
      {
        relativePath: "Day 1 CSV/26-020098 S Bik-001.csv",
        ...csvFile("26-020098 S Bik-001.csv"),
      },
    ];
    const rows = findMisspelledClassificationsInUpload(items);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      loc: "001",
      token: "S Bik",
      expected: "S Bike",
      displayLabel: "Day 1 CSV/26-020098 S Bik-001.csv",
    });
  });

  it("pre-upload scope skips nested day and class folders", () => {
    const csvFile = (name) => ({
      file: new File(["TIME\n08:00,1"], name, { type: "text/csv" }),
    });
    const items = [
      {
        relativePath: "Project/Flowed/CSV/26-020098 S Bik-001.csv",
        ...csvFile("26-020098 S Bik-001.csv"),
      },
      {
        relativePath: "Project/Day 1 CSV/26-020098 S Bik-002.csv",
        ...csvFile("26-020098 S Bik-002.csv"),
      },
      {
        relativePath: "Project/Bikes/26-020098 S Bik-003.csv",
        ...csvFile("26-020098 S Bik-003.csv"),
      },
    ];
    const rows = findMisspelledClassificationsInUpload(items, { preUploadScope: true });
    expect(rows).toHaveLength(1);
    expect(rows[0].fileName).toBe("26-020098 S Bik-001.csv");
  });

  it("pre-upload scope still checks a misspelled CSV directly in the uploaded folder", () => {
    const items = [
      {
        relativePath: "Project/26-020098 S Bik-001.csv",
        file: new File(["TIME\n08:00,1"], "26-020098 S Bik-001.csv", { type: "text/csv" }),
      },
      {
        relativePath: "Project/Day 1 CSV/26-020098 S Bik-002.csv",
        file: new File(["TIME\n08:00,1"], "26-020098 S Bik-002.csv", { type: "text/csv" }),
      },
    ];
    const rows = findMisspelledClassificationsInUpload(items, { preUploadScope: true });
    expect(rows).toHaveLength(1);
    expect(rows[0].fileName).toBe("26-020098 S Bik-001.csv");
    expect(findMissingClassificationsAcrossLocations(items, { preUploadScope: true })).toEqual([]);
  });

  it("pre-upload scope ignores archive trees even when csvRows lists every CSV", () => {
    const project = "26-130218";
    const csvFile = (name) => ({
      file: new File(["TIME\n08:00,1"], name, { type: "text/csv" }),
    });
    const inFolder = (folder, loc, types) => types.map((type) => ({
      relativePath: `${project}/${folder}/${project} ${type}-${loc}.csv`,
      generatedPath: `${folder}/${project} ${type}-${loc}.csv`,
      ...csvFile(`${project} ${type}-${loc}.csv`),
    }));
    const items = [
      ...inFolder("Delta Archive ST/Processed Original/RTOR", "001", ["RTOR", "Cars"]),
      ...inFolder("Delta Archive ST/Processed Original/RTOR", "002", ["Cars"]),
      ...inFolder("Delta Archive ST/Flowed/CSV", "001", ["RTOR", "Cars"]),
      ...inFolder("Delta Archive ST/Flowed/CSV", "002", ["Cars"]),
      ...inFolder("Delta Archive ST/Processed/CSV", "001", ["RTOR", "Cars"]),
      ...inFolder("Delta Archive ST/Processed/CSV", "002", ["Cars"]),
      ...inFolder("NO WE 6/CSV", "001", ["RTOR", "Cars"]),
      ...inFolder("NO WE 6/CSV", "002", ["Cars"]),
    ];
    const csvRows = items.map((item) => ({
      ...item,
      generatedPath: item.generatedPath,
      relativePath: item.relativePath,
    }));
    const gaps = findMissingClassificationsAcrossLocations(items, {
      preUploadScope: true,
      csvRows,
    });
    expect(gaps).toEqual([
      expect.objectContaining({
        loc: "002",
        type: "RTOR",
        exampleGeneratedPath: expect.stringMatching(/Flowed\/CSV/i),
      }),
    ]);
    expect(gaps.some((gap) => /Processed Original|Processed\/CSV|NO WE 6/i.test(
      String(gap.exampleGeneratedPath || gap.sourceFolder || ""),
    ))).toBe(false);
  });
});

describe("formatMisspelledClassificationAlert", () => {
  it("returns null for empty rows", () => {
    expect(formatMisspelledClassificationAlert([])).toBeNull();
    expect(formatMisspelledClassificationAlert(null)).toBeNull();
  });

  it("formats a user-facing warning for misspelled classifications", () => {
    const alert = formatMisspelledClassificationAlert([
      {
        loc: "001",
        fileName: "26-340108 Bikesdfgs-001.csv",
        token: "Bikesdfgs",
        expected: "Bikes",
      },
    ]);
    expect(alert?.severity).toBe("warning");
    expect(alert?.summary).toMatch(/misspelled classification/i);
    expect(alert?.technical).toMatch(/Bikesdfgs/);
    expect(alert?.technical).toMatch(/Expected Bikes/);
  });
});

describe("buildLocationClassificationMatrix", () => {
  it("builds a location to classification map from plottable CSVs", () => {
    const items = [
      {
        relativePath: "26-340108/001/26-340108 Bikes-001.csv",
        file: new File(["TIME\n08:00,1"], "26-340108 Bikes-001.csv", { type: "text/csv" }),
      },
      {
        relativePath: "26-340108/002/26-340108 Cars-002.csv",
        file: new File(["TIME\n08:00,1"], "26-340108 Cars-002.csv", { type: "text/csv" }),
      },
    ];
    const matrix = buildLocationClassificationMatrix(items);
    expect(matrix.get("001")?.size).toBe(1);
    expect(matrix.get("002")?.size).toBe(1);
    const bikeEntry = [...matrix.get("001").values()][0];
    expect(bikeEntry.fileName).toBe("26-340108 Bikes-001.csv");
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
