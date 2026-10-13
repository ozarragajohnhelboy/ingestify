import { describe, expect, it } from "vitest";
import { computeFolderSelectionSummary } from "../../../src/lib/folderPicker.js";

describe("computeFolderSelectionSummary", () => {
  it("counts nested files in one pass", () => {
    const summary = computeFolderSelectionSummary([
      { relativePath: "Proj/Day 1/a.csv" },
      { relativePath: "Proj/Day 1/sub/b.csv" },
      { relativePath: "Proj/Day 2/c.txt" },
    ]);
    expect(summary).toMatchObject({
      totalFiles: 3,
      rootName: "Proj",
      nestedCount: 3,
    });
    expect(summary.byExtension).toEqual([[".csv", 2], [".txt", 1]]);
    expect(summary.nestedFoldersWithCounts).toEqual([
      { path: "Day 1/", fileCount: 2 },
      { path: "Day 1/sub/", fileCount: 1 },
      { path: "Day 2/", fileCount: 1 },
    ]);
  });
});
