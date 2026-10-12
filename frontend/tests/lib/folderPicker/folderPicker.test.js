import { afterEach, describe, expect, it, vi } from "vitest";
import {
  collectFilesFromDropDirectory,
  computeFolderSelectionSummary,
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
