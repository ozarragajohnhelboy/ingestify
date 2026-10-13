import { describe, expect, it, vi } from "vitest";
import {
  collectFilesFromDropDirectory,
  computeFolderSelectionSummary,
  fileItemsFromFileList,
} from "@/lib/folderPicker.js";

describe("computeFolderSelectionSummary", () => {
  it("summarizes nested folder picks", () => {
    const items = [
      { relativePath: "Project/Flowed/CSV/26-430064 Cars-001.csv", file: {} },
      { relativePath: "Project/notes.txt", file: {} },
    ];
    const summary = computeFolderSelectionSummary(items);
    expect(summary?.totalFiles).toBe(2);
    expect(summary?.rootName).toBe("Project");
    expect(summary?.byExtension).toEqual(expect.arrayContaining([[".csv", 1], [".txt", 1]]));
  });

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

describe("collectFilesFromDropDirectory", () => {
  it("invokes onFile for each collected file", async () => {
    const file = new File(["a"], "26-430064 Cars-001.csv", { type: "text/csv" });
    const fileEntry = {
      isFile: true,
      isDirectory: false,
      name: "26-430064 Cars-001.csv",
      file: (success) => success(file),
    };
    let listed = false;
    const dirEntry = {
      createReader: () => ({
        readEntries: (success) => {
          if (!listed) {
            listed = true;
            success([fileEntry]);
            return;
          }
          success([]);
        },
      }),
    };

    const onFile = vi.fn(async () => {});

    const items = await collectFilesFromDropDirectory(dirEntry, "Project/", { onFile });

    expect(items).toHaveLength(1);
    expect(items[0].relativePath).toBe("Project/26-430064 Cars-001.csv");
    expect(onFile).toHaveBeenCalledTimes(1);
  });
});

describe("fileItemsFromFileList", () => {
  it("copies a folder input list in order and reports progress", async () => {
    const first = new File(["a"], "a.csv", { type: "text/csv" });
    const second = new File(["b"], "b.csv", { type: "text/csv" });
    Object.defineProperty(first, "webkitRelativePath", { value: "Proj/a.csv" });
    const onProgress = vi.fn();

    const items = await fileItemsFromFileList([first, second], onProgress);

    expect(items.map((item) => item.relativePath)).toEqual(["Proj/a.csv", "b.csv"]);
    expect(onProgress).toHaveBeenCalledWith({ done: 2, total: 2, unit: "files" });
  });
});
