import { describe, expect, it } from "vitest";
import {
  blobNameForUpload,
  defaultOverwriteSelection,
  filterUploadItemsForReview,
  toggleOne,
  toggleSelectAll,
  uploadDiffNeedsReview,
  uploadDiffRequestSignature,
} from "@/lib/uploadReview.js";

describe("blobNameForUpload", () => {
  it("joins prefix and object path", () => {
    expect(blobNameForUpload("moved-from-storage/26-430064", "Cars/a.csv")).toBe(
      "moved-from-storage/26-430064/Cars/a.csv"
    );
  });

  it("normalizes backslashes", () => {
    expect(blobNameForUpload("prefix", "Cars\\a.csv")).toBe("prefix/Cars/a.csv");
  });

  it("uses object path alone when prefix is blank", () => {
    expect(blobNameForUpload("  ", "/Cars/a.csv")).toBe("Cars/a.csv");
    expect(blobNameForUpload("", "Cars/a.csv")).toBe("Cars/a.csv");
  });
});

describe("uploadDiffRequestSignature", () => {
  it("is stable regardless of path order", () => {
    const a = uploadDiffRequestSignature({
      destination_prefix: "moved/26-430064/",
      planned_paths: ["b.csv", "a.csv"],
    });
    const b = uploadDiffRequestSignature({
      destination_prefix: "moved/26-430064",
      planned_paths: ["a.csv", "b.csv"],
    });
    expect(a).toBe(b);
  });

  it("treats missing payload fields as empty", () => {
    const emptySig = `${String.fromCharCode(0)}0${String.fromCharCode(0)}`;
    expect(uploadDiffRequestSignature(null)).toBe(emptySig);
    expect(uploadDiffRequestSignature({ destination_prefix: null, planned_paths: null })).toBe(emptySig);
    expect(uploadDiffRequestSignature({ destination_prefix: "pfx/", planned_paths: ["", "  ", "a.csv"] })).toBe(
      uploadDiffRequestSignature({ destination_prefix: "pfx", planned_paths: ["a.csv"] }),
    );
  });

  it("changes when planned paths change", () => {
    const base = uploadDiffRequestSignature({
      destination_prefix: "pfx",
      planned_paths: ["a.csv"],
    });
    const other = uploadDiffRequestSignature({
      destination_prefix: "pfx",
      planned_paths: ["a.csv", "b.csv"],
    });
    expect(base).not.toBe(other);
  });
});

describe("uploadDiffNeedsReview", () => {
  it("is false without overwrites", () => {
    expect(uploadDiffNeedsReview({ new_files: ["a.csv"] })).toBe(false);
  });

  it("is true when overwrites exist", () => {
    expect(uploadDiffNeedsReview({ overwrites: [{ object_name: "a.csv" }] })).toBe(true);
  });

  it("is false for nullish diff", () => {
    expect(uploadDiffNeedsReview(null)).toBe(false);
    expect(uploadDiffNeedsReview(undefined)).toBe(false);
  });
});

describe("defaultOverwriteSelection", () => {
  it("selects all overwrite paths", () => {
    const diff = { overwrites: [{ object_name: "a.csv" }, { object_name: "b.csv" }] };
    expect([...defaultOverwriteSelection(diff)]).toEqual(["a.csv", "b.csv"]);
  });

  it("returns empty set when overwrites missing", () => {
    expect([...defaultOverwriteSelection(null)]).toEqual([]);
    expect([...defaultOverwriteSelection({})]).toEqual([]);
    expect([...defaultOverwriteSelection({ overwrites: [] })]).toEqual([]);
  });
});

describe("filterUploadItemsForReview", () => {
  const rows = [{ generatedPath: "a.csv" }, { generatedPath: "b.csv" }];

  it("passes all rows when no diff", () => {
    const { tasks, skipped } = filterUploadItemsForReview(rows, null, new Set());
    expect(tasks).toHaveLength(2);
    expect(skipped).toHaveLength(0);
  });

  it("skips unselected overwrite unless append mode", () => {
    const diff = { new_files: [], overwrites: [{ object_name: "a.csv" }] };
    const { tasks, skipped } = filterUploadItemsForReview(rows, diff, new Set(), { appendMode: false });
    expect(tasks.map((r) => r.generatedPath)).toEqual(["b.csv"]);
    expect(skipped[0]).toMatch(/a.csv/);
  });

  it("includes overwrite when explicitly selected", () => {
    const diff = { new_files: [], overwrites: [{ object_name: "a.csv" }] };
    const { tasks } = filterUploadItemsForReview(rows, diff, new Set(["a.csv"]), { appendMode: false });
    expect(tasks.map((r) => r.generatedPath)).toEqual(["a.csv", "b.csv"]);
  });

  it("includes new files from diff", () => {
    const diff = { new_files: ["a.csv"], overwrites: [] };
    const { tasks, skipped } = filterUploadItemsForReview(rows, diff, new Set());
    expect(tasks.map((r) => r.generatedPath)).toEqual(["a.csv", "b.csv"]);
    expect(skipped).toHaveLength(0);
  });

  it("includes overwrite in append mode", () => {
    const diff = { new_files: [], overwrites: [{ object_name: "a.csv" }] };
    const { tasks } = filterUploadItemsForReview(rows, diff, new Set(), { appendMode: true });
    expect(tasks.map((r) => r.generatedPath)).toEqual(["a.csv", "b.csv"]);
  });

  it("treats missing new_files/overwrites as empty lists", () => {
    const { tasks, skipped } = filterUploadItemsForReview(rows, {}, new Set());
    expect(tasks.map((r) => r.generatedPath)).toEqual(["a.csv", "b.csv"]);
    expect(skipped).toHaveLength(0);
  });
});

describe("toggle helpers", () => {
  it("toggleSelectAll checks every name", () => {
    expect([...toggleSelectAll(new Set(), ["a", "b"], true)]).toEqual(["a", "b"]);
    expect([...toggleSelectAll(new Set(["a", "b"]), ["a", "b"], false)]).toEqual([]);
  });

  it("toggleOne flips membership", () => {
    expect([...toggleOne(new Set(["a"]), "a")]).toEqual([]);
    expect([...toggleOne(new Set(), "a")]).toEqual(["a"]);
  });
});
