import { describe, expect, it, vi } from "vitest";
import {
  collectFilesFromDirectoryHandle,
  collectFilesFromDropDirectory,
  computeFolderSelectionSummary,
  fileItemsFromFileList,
  prepareFolderUploadItems,
} from "@/lib/folderPicker.js";
import { isBtPreUploadCheckCsvPath } from "@/lib/uploadClassification.js";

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

function missingFileError() {
  const err = new Error(
    "A requested file or directory could not be found at the time an operation was processed.",
  );
  err.name = "NotFoundError";
  return err;
}

describe("collectFilesFromDirectoryHandle", () => {
  it("reads files only after the directory listing has finished", async () => {
    const events = [];
    const handle = {
      kind: "file",
      getFile: async () => {
        events.push("getFile");
        return new File(["a"], "a.csv");
      },
    };
    const dir = {
      async *entries() {
        events.push("list-start");
        yield ["a.csv", handle];
        events.push("list-end");
      },
    };

    const { items } = await collectFilesFromDirectoryHandle(dir, "Proj/");

    expect(items.map((item) => item.relativePath)).toEqual(["Proj/a.csv"]);
    expect(events.indexOf("getFile")).toBeGreaterThan(events.indexOf("list-end"));
  });

  it("retries a missing file and still keeps the other files", async () => {
    let calls = 0;
    const flaky = {
      kind: "file",
      getFile: async () => {
        calls += 1;
        if (calls === 1) throw missingFileError();
        return new File(["ok"], "a.csv");
      },
    };
    const sibling = {
      kind: "file",
      getFile: async () => new File(["b"], "b.csv"),
    };
    const nested = {
      kind: "directory",
      async *entries() {
        yield ["b.csv", sibling];
      },
    };
    const dir = {
      async *entries() {
        yield ["a.csv", flaky];
        yield ["Day 1", nested];
      },
    };
    const unreadable = [];

    const { items } = await collectFilesFromDirectoryHandle(dir, "Proj/", {
      onUnreadable: (entry) => unreadable.push(entry),
    });

    expect(items.map((item) => item.relativePath).sort()).toEqual([
      "Proj/Day 1/b.csv",
      "Proj/a.csv",
    ]);
    expect(unreadable).toEqual([]);
    expect(calls).toBe(2);
  });

  it("skips a file the browser cannot read and continues the folder", async () => {
    const broken = {
      kind: "file",
      getFile: async () => {
        throw missingFileError();
      },
    };
    const sibling = {
      kind: "file",
      getFile: async () => new File(["b"], "b.csv"),
    };
    const dir = {
      async *entries() {
        yield ["missing.csv", broken];
        yield ["b.csv", sibling];
      },
    };
    const unreadable = [];

    const { items } = await collectFilesFromDirectoryHandle(dir, "Proj/", {
      onUnreadable: (entry) => unreadable.push(entry),
    });

    expect(items.map((item) => item.relativePath)).toEqual(["Proj/b.csv"]);
    expect(unreadable).toHaveLength(1);
    expect(unreadable[0].relativePath).toBe("Proj/missing.csv");
  });
});

describe("collectFilesFromDropDirectory", () => {
  it("starts file reads before walking into a nested folder", async () => {
    const events = [];
    const laterFile = {
      isFile: true,
      isDirectory: false,
      name: "later.csv",
      file: (success) => {
        events.push("later-file");
        success(new File(["x"], "later.csv"));
      },
    };
    const childFile = {
      isFile: true,
      isDirectory: false,
      name: "child.csv",
      file: (success) => {
        events.push("child-file");
        success(new File(["y"], "child.csv"));
      },
    };
    let childListed = false;
    const childDir = {
      isFile: false,
      isDirectory: true,
      name: "Sub",
      createReader: () => ({
        readEntries: (success) => {
          events.push("child-read");
          if (!childListed) {
            childListed = true;
            success([childFile]);
            return;
          }
          success([]);
        },
      }),
    };
    let listed = false;
    const dirEntry = {
      createReader: () => ({
        readEntries: (success) => {
          if (!listed) {
            listed = true;
            success([childDir, laterFile]);
            return;
          }
          success([]);
        },
      }),
    };

    const items = await collectFilesFromDropDirectory(dirEntry, "Proj/");

    expect(events[0]).toBe("later-file");
    expect(events.indexOf("later-file")).toBeLessThan(events.indexOf("child-read"));
    expect(items.map((item) => item.relativePath)).toEqual([
      "Proj/later.csv",
      "Proj/Sub/child.csv",
    ]);
  });
});

describe("prepareFolderUploadItems", () => {
  it("drops empty notes and OS junk when the folder still has real files", () => {
    const csv = new File(["a"], "26-020098 Cars-001.csv");
    const empty = new File([], "notes.txt");
    const ini = new File(["x"], "desktop.ini");
    const prepared = prepareFolderUploadItems([
      { file: ini, relativePath: "Proj/Spotcheck/desktop.ini" },
      { file: empty, relativePath: "Proj/CS Notes/notes.txt" },
      { file: csv, relativePath: "Proj/Day 1/26-020098 Cars-001.csv" },
    ]);

    expect(prepared.keptRealFiles).toBe(true);
    expect(prepared.items).toHaveLength(1);
    expect(prepared.items[0].relativePath).toContain("Cars-001.csv");
    expect(prepared.skippedEmpty).toHaveLength(1);
    expect(prepared.skippedJunk).toHaveLength(1);
  });

  it("keeps empty Flowed/CSV and direct-child CSVs so they can still be flagged", () => {
    const keepEmpty = (item) => isBtPreUploadCheckCsvPath(item.relativePath);
    const prepared = prepareFolderUploadItems([
      { file: new File([], "empty.csv"), relativePath: "Proj/Flowed/CSV/empty.csv" },
      { file: new File([], "root.csv"), relativePath: "Proj/root.csv" },
      { file: new File([], "nested.csv"), relativePath: "Proj/Day 1/nested.csv" },
      { file: new File([], "notes.txt"), relativePath: "Proj/notes.txt" },
      { file: new File(["TIME,NL\n"], "good.csv"), relativePath: "Proj/Flowed/CSV/good.csv" },
    ], { keepEmpty });

    expect(prepared.keptRealFiles).toBe(true);
    expect(prepared.items.map((item) => item.relativePath).sort()).toEqual([
      "Proj/Flowed/CSV/empty.csv",
      "Proj/Flowed/CSV/good.csv",
      "Proj/root.csv",
    ]);
    expect(prepared.skippedEmpty.map((item) => item.relativePath).sort()).toEqual([
      "Proj/Day 1/nested.csv",
      "Proj/notes.txt",
    ]);
  });

  it("keeps an empty selection blocked when nothing real remains", () => {
    const prepared = prepareFolderUploadItems([
      { file: new File([], "notes.txt"), relativePath: "Proj/notes.txt" },
    ]);
    expect(prepared.keptRealFiles).toBe(false);
    expect(prepared.items).toEqual([]);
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
