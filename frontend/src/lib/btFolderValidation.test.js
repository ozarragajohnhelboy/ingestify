import { describe, expect, it } from "vitest";
import {
  blockedMediaKind,
  findBlockedMediaInSelection,
  formatCsvValidationAlert,
  formatLocalCsvValidationAlert,
  validateBtFolderStructure,
  validatePlottableCsvsLocally,
} from "./btFolderValidation.js";

describe("blockedMediaKind", () => {
  it("flags video extension", () => {
    expect(blockedMediaKind({ relativePath: "clip.mp4" })).toBe("video");
  });

  it("flags audio mime", () => {
    expect(blockedMediaKind({ relativePath: "song", file: { type: "audio/mpeg" } })).toBe("audio");
  });

  it("allows csv", () => {
    expect(blockedMediaKind({ relativePath: "26-430064 Cars-001.csv" })).toBeNull();
  });
});

describe("findBlockedMediaInSelection", () => {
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
});
