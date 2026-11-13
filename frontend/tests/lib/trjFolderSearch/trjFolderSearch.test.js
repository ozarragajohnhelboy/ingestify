import { describe, expect, it } from "vitest";
import {
  buildTrjFolderSearchIndex,
  filterTrjFolderSearchIndex,
} from "@/lib/trjFolderSearch.js";

describe("TRJ folder search", () => {
  const folders = [
    "moved-from-storage/26-120066/",
    "moved-from-storage/26-130192/",
    "moved-from-storage/26-Ab1200/",
    "moved-from-storage/25-150018/",
  ];

  it("matches loaded child folder names case-insensitively", () => {
    const index = buildTrjFolderSearchIndex(folders, "moved-from-storage/");

    expect(filterTrjFolderSearchIndex(index, "26-12")).toEqual([
      "moved-from-storage/26-120066/",
    ]);
    expect(filterTrjFolderSearchIndex(index, "26-130192")).toEqual([
      "moved-from-storage/26-130192/",
    ]);
    expect(filterTrjFolderSearchIndex(index, "ab1200")).toEqual([
      "moved-from-storage/26-Ab1200/",
    ]);
  });

  it("does not match text that appears only in the parent path", () => {
    const index = buildTrjFolderSearchIndex(folders, "moved-from-storage/");

    expect(filterTrjFolderSearchIndex(index, "moved-from")).toEqual([]);
  });

  it("returns all loaded folders for an empty query", () => {
    const index = buildTrjFolderSearchIndex(folders, "moved-from-storage/");

    expect(filterTrjFolderSearchIndex(index, "  ")).toEqual(folders);
  });
});
