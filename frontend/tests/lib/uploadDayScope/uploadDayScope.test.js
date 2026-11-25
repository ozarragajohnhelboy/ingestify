import { describe, expect, it } from "vitest";
import {
  attachCountDates,
  fileUploadDayFolder,
  filterFilesByCountDays,
  filterFilesByUploadDays,
  formatUploadDayLabel,
  inspectCountDayScope,
  inspectUploadDayScope,
  intervalCountDayKey,
  logicalCsvBaseName,
  preferLatestFilePerLocClassCountDay,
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

const counted = (folder, loc, dates) => ({
  file_name: `26-020098 Cars-${loc}.csv`,
  object_name: `26-020098/${folder}/26-020098 Cars-${loc}.csv`,
  intervals: dates.map((date) => `${date} 7:00`),
  movements: ["ET"],
  series: { ET: { values: dates.map((_, index) => (index + 1) * 10) } },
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

  it("numbers All Flow days from the count dates, ignoring duplicate day folders", () => {
    const files = [
      counted("Day 1", "001", ["3/17/2026"]),
      counted("Day 2", "001", ["3/18/2026"]),
      counted("Day 3", "001", ["3/19/2026"]),
      counted("Day 3", "001", ["4/9/2026"]),
    ];
    const scope = inspectCountDayScope(files);
    expect(scope.showPicker).toBe(true);
    expect(scope.days).toEqual(["3/17/2026", "3/18/2026", "3/19/2026", "4/9/2026"]);
    expect(scope.dateByDay).toEqual({
      "3/17/2026": "3/17/2026",
      "3/18/2026": "3/18/2026",
      "3/19/2026": "3/19/2026",
      "4/9/2026": "4/9/2026",
    });

    const last = filterFilesByCountDays(files, ["4/9/2026"], scope);
    expect(last).toHaveLength(1);
    expect(last[0].intervals).toEqual(["4/9/2026 7:00"]);
    expect(last[0].object_name).toContain("/Day 3/");

    const two = filterFilesByCountDays(files, ["3/17/2026", "4/9/2026"], scope);
    expect(two.map((file) => file.intervals[0])).toEqual(["3/17/2026 7:00", "4/9/2026 7:00"]);
    expect(sortUploadDayFolders(["4/9/2026", "3/9/2026", "3/17/2026"])).toEqual([
      "3/9/2026",
      "3/17/2026",
      "4/9/2026",
    ]);
    expect(inspectCountDayScope([counted("Day 1", "001", ["3/17/2026"])]).showPicker).toBe(false);
    expect(filterFilesByCountDays(files, [], scope)).toEqual([]);
  });

  it("shows catalog count dates before each file's intervals arrive", () => {
    const files = [
      { object_name: "Flowed/CSV/26-010051 Cars-001.csv", intervals: ["5/13/2026 7:00"] },
    ];
    files.countDates = ["5/13/2026 12:00", "5/14/2026 12:00"];
    const scope = inspectCountDayScope(files);
    expect(scope.days).toEqual(["5/13/2026", "5/14/2026"]);
    expect(scope.showPicker).toBe(true);
  });

  it("reads catalog count dates even when file intervals are still empty", () => {
    const stubs = attachCountDates(
      [counted("Day 1", "001", [])],
      ["3/17/2026 12:00", "3/18/2026 12:00"],
    );
    stubs[0].intervals = [];
    const scope = inspectCountDayScope(stubs);
    expect(scope.days).toEqual(["3/17/2026", "3/18/2026"]);
    expect(scope.showPicker).toBe(true);
    expect(intervalCountDayKey("3/17/2026")).toBe("2026-03-17");
  });

  it("keeps the latest file when two uploads share a loc, class, and count date", () => {
    const older = {
      ...counted("Day 1", "002", ["3/17/2026"]),
      created_at: "2026-03-01T00:00:00Z",
      series: { ET: { values: [10] } },
    };
    const newer = {
      ...counted("Day 2", "002", ["3/17/2026"]),
      created_at: "2026-03-10T00:00:00Z",
      series: { ET: { values: [99] } },
    };
    const kept = filterFilesByCountDays([older, newer], ["3/17/2026"], inspectCountDayScope([older, newer]));
    expect(kept).toHaveLength(1);
    expect(kept[0].series.ET.values).toEqual([99]);
    expect(preferLatestFilePerLocClassCountDay([older, newer])[0]).toBe(newer);
  });

  it("still adds different count dates for the same loc and class", () => {
    const dayOne = {
      ...counted("Day 1", "002", ["3/17/2026"]),
      created_at: "2026-03-01T00:00:00Z",
    };
    const dayTwo = {
      ...counted("Day 2", "002", ["3/18/2026"]),
      created_at: "2026-03-10T00:00:00Z",
    };
    const scope = inspectCountDayScope([dayOne, dayTwo]);
    const both = filterFilesByCountDays([dayOne, dayTwo], ["3/17/2026", "3/18/2026"], scope);
    expect(both).toHaveLength(2);
  });

  it("slices the class and manual class series with the same days as the intervals", () => {
    const classFile = (loc) => ({
      file_name: `26-770145 Class-${loc}`,
      object_name: `Day 1/26-770145 Class-${loc}`,
      intervals: ["3/17/2026 7:00", "3/18/2026 7:00"],
      movements: ["NT"],
      series: { NT: { values: [10, 20] } },
      class_series: { NT: { FHWA2: { values: [1, 2] } } },
      manual_class_series: { NT: { FHWA2: { values: [null, 5] } } },
    });
    for (const loc of ["a001", "a014"]) {
      const file = classFile(loc);
      const other = counted("Day 2", "001", ["3/17/2026", "3/18/2026"]);
      const scope = inspectCountDayScope([file, other]);
      const [sliced] = filterFilesByCountDays([file, other], ["3/18/2026"], scope);
      expect(sliced.class_series.NT.FHWA2.values).toEqual([2]);
      expect(sliced.manual_class_series.NT.FHWA2.values).toEqual([5]);
    }
  });

  it("drops unparseable intervals when a file already has dated rows", () => {
    const mixed = {
      file_name: "26-020098 Cars-001.csv",
      object_name: "Day 1/26-020098 Cars-001.csv",
      intervals: ["3/17/2026 7:00", "7:15"],
      movements: ["ET"],
      series: { ET: { values: [10, 99] } },
    };
    const other = counted("Day 2", "001", ["3/18/2026"]);
    const scope = inspectCountDayScope([mixed, other]);
    const one = filterFilesByCountDays([mixed, other], ["3/17/2026"], scope);
    expect(one).toHaveLength(1);
    expect(one[0].intervals).toEqual(["3/17/2026 7:00"]);
    expect(one[0].series.ET.values).toEqual([10]);
  });
});
