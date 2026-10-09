import { describe, expect, it } from "vitest";
import {
  buildTrjDateRangeOptions,
  trjDateEndFromIndex,
  trjDateFromOptions,
  trjDateRangeAfterFromChange,
  trjDateRangeAfterToChange,
  trjDateStartFromIndex,
  trjDateToOptions,
} from "@/lib/trjVolumeTimeRange.js";

const dates = ["2025-01-01", "2025-01-02", "2025-01-03", "2025-01-04", "2025-01-05"];

describe("buildTrjDateRangeOptions", () => {
  it("returns one labeled option per available date", () => {
    const options = buildTrjDateRangeOptions(dates);
    expect(options).toHaveLength(5);
    expect(options[0]).toMatchObject({ value: 0, dateKey: "2025-01-01" });
    expect(options[0].label).toMatch(/Jan/);
  });

  it("returns an empty list for invalid input", () => {
    expect(buildTrjDateRangeOptions(null)).toEqual([]);
    expect(buildTrjDateRangeOptions([])).toEqual([]);
  });
});

describe("trjDate range helpers", () => {
  const options = buildTrjDateRangeOptions(dates);

  it("builds dependent From/To option lists", () => {
    const fromOptions = trjDateFromOptions(options);
    const toOptions = trjDateToOptions(options, 1);
    expect(fromOptions.length).toBe(options.length - 1);
    expect(toOptions.every((opt) => Number(opt.value) > 1)).toBe(true);
  });

  it("maps indices to start/end dates with open extremes", () => {
    expect(trjDateStartFromIndex(dates, 0)).toBe("");
    expect(trjDateEndFromIndex(dates, dates.length - 1)).toBe("");
    expect(trjDateStartFromIndex(dates, 2)).toBe("2025-01-03");
    expect(trjDateEndFromIndex(dates, 3)).toBe("2025-01-04");
  });

  it("handles empty date lists and out-of-range indices", () => {
    expect(trjDateStartFromIndex([], 0)).toBe("");
    expect(trjDateEndFromIndex(null, 0)).toBe("");
    expect(trjDateStartFromIndex(dates, Number.NaN)).toBe("");
    expect(trjDateEndFromIndex(dates, 999)).toBe("");
    expect(trjDateFromOptions([])).toEqual([]);
    expect(trjDateRangeAfterFromChange(0, 0, [])).toEqual({
      startIndex: 0,
      endIndex: 0,
      startDate: "",
      endDate: "",
    });
    expect(trjDateStartFromIndex(["2025-01-01", undefined, "2025-01-03"], 1)).toBe("");
    expect(trjDateEndFromIndex(["2025-01-01", undefined, "2025-01-03"], 1)).toBe("");
    expect(trjDateRangeAfterFromChange(0, 0, null)).toEqual({
      startIndex: 0,
      endIndex: 0,
      startDate: "",
      endDate: "",
    });
    expect(trjDateRangeAfterToChange(0, 0, null)).toEqual({
      startIndex: 0,
      endIndex: 0,
      startDate: "",
      endDate: "",
    });
  });

  it("keeps From/To ranges valid after changes", () => {
    const fromChange = trjDateRangeAfterFromChange(2, 4, dates);
    expect(fromChange.startIndex).toBe(2);
    expect(fromChange.endIndex).toBeGreaterThan(fromChange.startIndex);
    expect(fromChange.startDate).toBe("2025-01-03");

    const toChange = trjDateRangeAfterToChange(1, 3, dates);
    expect(toChange.endIndex).toBe(1);
    expect(toChange.startIndex).toBeLessThan(toChange.endIndex);
  });
});
