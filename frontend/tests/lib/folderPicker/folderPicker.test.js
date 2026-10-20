import { beforeEach, describe, expect, it, vi } from "vitest";
import { isBtPreUploadCheckCsvPath } from "@/lib/uploadClassification.js";
import {
  collectFilesFromDirectoryHandle,
  collectFilesFromDropDirectory,
  collectItemsFromDataTransfer,
  computeFolderSelectionSummary,
  fileItemsFromFileList,
  pickMultipleLocalFiles,
  prepareFolderUploadItems,
} from "../../../src/lib/folderPicker.js";

const { yieldState } = vi.hoisted(() => ({ yieldState: { ticks: 0 } }));

vi.mock("../../../src/lib/yieldToMain.js", () => ({
  frameBudget: () => ({ until: 0, ms: 12 }),
  yieldIfNeeded: async () => {},
  yieldForInput: async () => {},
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

function directoryEntry(name, files) {
  let listed = false;
  return {
    isDirectory: true,
    isFile: false,
    name,
    createReader: () => ({
      readEntries: (success) => {
        if (!listed) {
          listed = true;
          success(
            files.map((file) => ({
              isFile: true,
              isDirectory: false,
              name: file.name,
              file: (ok) => ok(file),
            })),
          );
          return;
        }
        success([]);
      },
    }),
  };
}

describe("collectItemsFromDataTransfer", () => {
  it("keeps every loose csv when the drop list is cleared after the first file", async () => {
    const files = [
      new File(["a"], "25-150018 Cars-001.csv", { type: "text/csv" }),
      new File(["b"], "25-150018 Cars-002.csv", { type: "text/csv" }),
      new File(["c"], "25-150018 Cars-003.csv", { type: "text/csv" }),
    ];
    let cleared = false;
    const dataTransfer = {
      items: files.map((file, index) => ({
        getAsFile: () => (cleared || index > 0 ? null : file),
        webkitGetAsEntry: () =>
          cleared
            ? null
            : {
                isFile: true,
                isDirectory: false,
                name: file.name,
              },
      })),
      get files() {
        return cleared ? [] : files;
      },
    };

    const collected = await collectItemsFromDataTransfer(dataTransfer, {
      onFile: async () => {
        cleared = true;
      },
    });

    expect(collected.map((item) => item.relativePath)).toEqual([
      "25-150018 Cars-001.csv",
      "25-150018 Cars-002.csv",
      "25-150018 Cars-003.csv",
    ]);
  });

  it("walks a dropped folder without also queueing the flat file list", async () => {
    const first = new File(["a"], "25-150018 Cars-001.csv", { type: "text/csv" });
    const second = new File(["b"], "25-150018 Cars-002.csv", { type: "text/csv" });
    const entry = directoryEntry("Project", [first, second]);
    const dataTransfer = {
      items: [
        {
          webkitGetAsEntry: () => entry,
          getAsFile: () => null,
        },
      ],
      files: [first, second],
    };

    const collected = await collectItemsFromDataTransfer(dataTransfer);

    expect(collected.map((item) => item.relativePath)).toEqual([
      "Project/25-150018 Cars-001.csv",
      "Project/25-150018 Cars-002.csv",
    ]);
  });

  it("reads every dropped folder even when the first folder yields", async () => {
    const firstFile = new File(["a"], "25-150018 Cars-001.csv", { type: "text/csv" });
    const secondFile = new File(["b"], "25-150018 Cars-002.csv", { type: "text/csv" });
    const first = directoryEntry("Day1", [firstFile]);
    const second = directoryEntry("Day2", [secondFile]);
    let yielded = false;
    const dataTransfer = {
      files: [],
      items: [
        { webkitGetAsEntry: () => first, getAsFile: () => null },
        {
          webkitGetAsEntry: () => (yielded ? null : second),
          getAsFile: () => null,
        },
      ],
    };

    const collected = await collectItemsFromDataTransfer(dataTransfer, {
      onFile: async () => {
        yielded = true;
      },
    });

    expect(collected.map((item) => item.relativePath)).toEqual([
      "Day1/25-150018 Cars-001.csv",
      "Day2/25-150018 Cars-002.csv",
    ]);
  });
});

describe("pickMultipleLocalFiles", () => {
  it("returns every file from the multi-file picker", async () => {
    const first = new File(["a"], "25-150018 Cars-001.csv", { type: "text/csv" });
    const second = new File(["b"], "25-150018 Cars-002.csv", { type: "text/csv" });
    const showOpenFilePicker = vi.fn(async () => [
      { getFile: async () => first },
      { getFile: async () => second },
    ]);
    vi.stubGlobal("showOpenFilePicker", showOpenFilePicker);
    try {
      const files = await pickMultipleLocalFiles();
      expect(showOpenFilePicker).toHaveBeenCalledWith({ multiple: true });
      expect(files?.map((file) => file.name)).toEqual([
        "25-150018 Cars-001.csv",
        "25-150018 Cars-002.csv",
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("returns null when the picker is cancelled", async () => {
    vi.stubGlobal("showOpenFilePicker", async () => {
      const err = new Error("cancelled");
      err.name = "AbortError";
      throw err;
    });
    try {
      await expect(pickMultipleLocalFiles()).resolves.toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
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
