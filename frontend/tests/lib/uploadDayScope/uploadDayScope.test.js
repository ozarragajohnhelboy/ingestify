import { describe, expect, it } from "vitest";
import {
  fileUploadDayFolder,
  filterFilesByUploadDays,
  formatUploadDayLabel,
  inspectUploadDayScope,
  logicalCsvBaseName,
  readStoredUploadDays,
  sortUploadDayFolders,
  syncSelectedUploadDays,
  toggleUploadDay,
  writeStoredUploadDays,
} from "../../../src/lib/uploadDayScope.js";

const dayFile = (day, name, extra = {}) => ({
  file_name: name,
  object_name: `${day}/${name}`,
  ...extra,
});

describe("uploadDayScope", () => {
  it("reads the innermost Day folder from the object path", () => {
    expect(fileUploadDayFolder(dayFile("Day 1 CSV", "26-020098 Cars-001.csv"))).toBe("Day 1 CSV");
    expect(fileUploadDayFolder({
      object_name: "26-020098/Day 2/Cars/26-020098 Cars-001.csv",
      file_name: "26-020098 Cars-001.csv",
    })).toBe("Day 2");
    expect(fileUploadDayFolder({
      object_name: "26-020098/Day 1/CSV/counted/26-020098 Cars-001.csv",
      file_name: "26-020098 Cars-001.csv",
    })).toBe("Day 1");
    expect(fileUploadDayFolder({
      object_name: "Flowed/CSV/26-020098 Cars-001.csv",
      file_name: "26-020098 Cars-001.csv",
    })).toBe("");
    expect(formatUploadDayLabel("Day 1 CSV")).toBe("Day 1");
    expect(formatUploadDayLabel("Counted Data Day 3")).toBe("Day 3");
    expect(fileUploadDayFolder({
      object_name: "26-020098/Day-2/001/26-020098 Cars-001.csv",
      file_name: "26-020098 Cars-001.csv",
    })).toBe("Day-2");
    expect(formatUploadDayLabel("Day-2")).toBe("Day 2");
    expect(logicalCsvBaseName(dayFile("Day 1 CSV", "26-020098 Cars-001(8).csv")))
      .toBe("26-020098 cars-001.csv");
  });

  it("shows the picker only when two day folders share a CSV basename", () => {
    const files = [
      dayFile("Day 1 CSV", "26-020098 Cars-001.csv"),
      dayFile("Day 2 CSV", "26-020098 Cars-001.csv"),
      dayFile("Day 1 CSV", "26-020098 Trucks-001.csv"),
      dayFile("Day 2 CSV", "26-020098 Trucks-001.csv"),
    ];
    const scope = inspectUploadDayScope(files);
    expect(scope.showPicker).toBe(true);
    expect(scope.days).toEqual(["Day 1 CSV", "Day 2 CSV"]);

    expect(inspectUploadDayScope([
      dayFile("Day 1 CSV", "26-020098 Cars-001.csv"),
      dayFile("Day 1 CSV", "26-020098 Trucks-001.csv"),
    ]).showPicker).toBe(false);

    expect(inspectUploadDayScope([
      dayFile("Day 1 CSV", "26-020098 Cars-001.csv"),
      dayFile("Day 2 CSV", "26-020098 Trucks-001.csv"),
    ]).showPicker).toBe(false);

    expect(inspectUploadDayScope([
      { file_name: "26-020098 Cars-001.csv", object_name: "Flowed/CSV/26-020098 Cars-001.csv" },
    ]).showPicker).toBe(false);
  });

  it("sorts Day folders numerically and treats GCS append as the same basename", () => {
    expect(sortUploadDayFolders(["Day 10", "Day 2 CSV", "Day 1"])).toEqual([
      "Day 1",
      "Day 2 CSV",
      "Day 10",
    ]);
    expect(inspectUploadDayScope([
      dayFile("Day 1", "26-020098 Cars-001.csv"),
      dayFile("Day 2", "26-020098 Cars-001(3).csv"),
    ]).showPicker).toBe(true);
  });

  it("filters displayed files to the selected days and keeps non-day files", () => {
    const files = [
      dayFile("Day 1 CSV", "26-020098 Cars-001.csv"),
      dayFile("Day 2 CSV", "26-020098 Cars-001.csv"),
      { file_name: "notes.csv", object_name: "Flowed/CSV/notes.csv" },
    ];
    const nested = {
      file_name: "26-020098 Cars-002.csv",
      object_name: "Project/Day 1 CSV/CSV/26-020098 Cars-002.csv",
    };
    expect(filterFilesByUploadDays([...files, nested], ["Day 1 CSV"]).map((f) => f.object_name)).toEqual([
      "Day 1 CSV/26-020098 Cars-001.csv",
      "Flowed/CSV/notes.csv",
      "Project/Day 1 CSV/CSV/26-020098 Cars-002.csv",
    ]);
    expect(filterFilesByUploadDays(files, [])).toEqual([]);
    expect(filterFilesByUploadDays(
      [{ file_name: "26-020098 Cars-001.csv", object_name: "Flowed/CSV/26-020098 Cars-001.csv" }],
      ["Day 1"],
    )).toHaveLength(1);
  });

  it("restores stored selection, defaults to all days, and keeps an explicit empty pick", () => {
    const mem = {
      data: {},
      getItem(key) { return this.data[key] ?? null; },
      setItem(key, value) { this.data[key] = String(value); },
    };
    writeStoredUploadDays("26-020098", ["Day 2"], mem);
    expect(syncSelectedUploadDays(["Day 1", "Day 2"], null, "26-020098", mem)).toEqual(["Day 2"]);
    expect(syncSelectedUploadDays(["Day 1", "Day 2"], null, "other", mem)).toEqual(["Day 1", "Day 2"]);
    expect(syncSelectedUploadDays(["Day 1", "Day 2"], [], "26-020098", mem)).toEqual([]);
    expect(syncSelectedUploadDays(["Day 1", "Day 2"], ["Day 9", "Day 1"], "26-020098", mem)).toEqual(["Day 1"]);
    expect(readStoredUploadDays("26-020098", mem)).toEqual(["Day 2"]);
    expect(toggleUploadDay(["Day 1"], "Day 2")).toEqual(["Day 1", "Day 2"]);
    expect(toggleUploadDay(["Day 1", "Day 2"], "Day 1")).toEqual(["Day 2"]);
  });
});
