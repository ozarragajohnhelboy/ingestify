import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  collectFilesFromDirectoryHandle,
  collectFilesFromDropDirectory,
  collectItemsFromDataTransfer,
  computeFolderSelectionSummary,
  fileItemsFromFileList,
} from "../../../src/lib/folderPicker.js";

const { yieldState } = vi.hoisted(() => ({ yieldState: { ticks: 0 } }));

vi.mock("../../../src/lib/yieldToMain.js", () => ({
  yieldToMain: async () => {
    yieldState.ticks += 1;
  },
}));

function notFound() {
  const err = new Error(
    "A requested file or directory could not be found at the time an operation was processed.",
  );
  err.name = "NotFoundError";
  return err;
}

/** Chrome's drag-drop reader: 100 entries per call, and a macrotask yield kills the next call. */
function chromeDirectory(name, children) {
  return {
    name,
    isDirectory: true,
    isFile: false,
    createReader() {
      let offset = 0;
      const ticksAtOpen = yieldState.ticks;
      return {
        readEntries(success, error) {
          // A yield while this reader is still paging breaks the next call.
          // A new reader opened after a yield is fine.
          if (offset > 0 && yieldState.ticks !== ticksAtOpen) {
            error(notFound());
            return;
          }
          const batch = children.slice(offset, offset + 100);
          offset += batch.length;
          success(batch);
        },
      };
    },
  };
}

function chromeFile(name, { missing = false } = {}) {
  return {
    name,
    isFile: true,
    isDirectory: false,
    file(success, error) {
      if (missing) error(notFound());
      else success(new File(["ok"], name, { type: "text/plain" }));
    },
  };
}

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
  beforeEach(() => {
    yieldState.ticks = 0;
  });

  it("reads past Chrome's 100-entry page, then yields while files load", async () => {
    const children = Array.from({ length: 101 }, (_, i) => chromeFile(`f${i}.csv`));
    children.push(chromeDirectory("Day 2", [chromeFile("nested.csv")]));
    const progress = [];
    const items = await collectFilesFromDropDirectory(chromeDirectory("Proj", children), "Proj/", {
      onProgress: (update) => progress.push(update.done),
    });
    expect(items).toHaveLength(102);
    expect(items[0].relativePath).toBe("Proj/f0.csv");
    expect(items.at(-1).relativePath).toBe("Proj/Day 2/nested.csv");
    expect(progress[0]).toBeLessThanOrEqual(100);
    expect(progress.at(-1)).toBe(102);
    expect(yieldState.ticks).toBeGreaterThan(0);
  });

  it("skips one missing dropped file and keeps the rest", async () => {
    const items = await collectFilesFromDropDirectory(
      chromeDirectory("Proj", [chromeFile("gone.csv", { missing: true }), chromeFile("ok.csv")]),
      "Proj/",
    );
    expect(items.map((item) => item.relativePath)).toEqual(["Proj/ok.csv"]);
  });

  it("does not surface the raw browser message when every dropped file is missing", async () => {
    await expect(
      collectFilesFromDropDirectory(chromeDirectory("Proj", [chromeFile("gone.csv", { missing: true })]), "Proj/"),
    ).rejects.toThrow(/Could not read that folder/);
  });
});

describe("collectFilesFromDirectoryHandle", () => {
  beforeEach(() => {
    yieldState.ticks = 0;
  });

  it("yields while reading so the folder-loading progress can paint", async () => {
    const files = Array.from({ length: 100 }, (_, i) => [`f${i}.csv`, {
      kind: "file",
      getFile: async () => new File(["a"], `f${i}.csv`),
    }]);
    const root = {
      name: "Project",
      kind: "directory",
      async *entries() {
        for (const entry of files) yield entry;
      },
    };
    const progress = [];
    const { items } = await collectFilesFromDirectoryHandle(root, "Project/", {
      onProgress: (update) => progress.push(update.done),
    });
    expect(items).toHaveLength(100);
    expect(progress).toEqual([100]);
    expect(yieldState.ticks).toBeGreaterThan(0);
  });

  it("retries a long-path getFile() from the picked root and skips files that stay missing", async () => {
    const day = {
      kind: "directory",
      async *entries() {
        yield ["deep.csv", { kind: "file", getFile: async () => { throw notFound(); } }];
        yield ["gone.csv", { kind: "file", getFile: async () => { throw notFound(); } }];
      },
    };
    const root = {
      name: "Project",
      kind: "directory",
      async *entries() {
        yield ["Day 1", day];
      },
      async getDirectoryHandle(name) {
        if (name !== "Day 1") throw notFound();
        return {
          async getFileHandle(fileName) {
            if (fileName === "deep.csv") {
              return { getFile: async () => new File(["a"], "deep.csv") };
            }
            throw notFound();
          },
        };
      },
    };

    const { items, skipped } = await collectFilesFromDirectoryHandle(root, "Project/");
    expect(items.map((item) => item.relativePath)).toEqual(["Project/Day 1/deep.csv"]);
    expect(skipped).toEqual(["Project/Day 1/gone.csv"]);
  });
});

describe("collectItemsFromDataTransfer", () => {
  beforeEach(() => {
    yieldState.ticks = 0;
  });

  it("snapshots every dropped item before the first directory read", async () => {
    let late = false;
    const folder = {
      name: "A",
      isDirectory: true,
      isFile: false,
      createReader() {
        let done = false;
        return {
          readEntries(success, error) {
            if (yieldState.ticks > 0) {
              error(notFound());
              return;
            }
            late = true;
            if (done) success([]);
            else {
              done = true;
              success([chromeFile("a.txt")]);
            }
          },
        };
      },
    };
    const items = await collectItemsFromDataTransfer({
      items: [
        { webkitGetAsEntry: () => folder },
        {
          webkitGetAsEntry() {
            if (late) throw new Error("webkitGetAsEntry called after await");
            return null;
          },
          getAsFile() {
            if (late) return null;
            return new File(["b"], "b.txt");
          },
        },
      ],
    });
    expect(items.map((item) => item.relativePath)).toEqual(["A/a.txt", "b.txt"]);
  });
});

describe("collectFilesFromDropDirectory onFile", () => {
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
