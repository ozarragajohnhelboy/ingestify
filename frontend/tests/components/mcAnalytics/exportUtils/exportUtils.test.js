import { describe, expect, it } from "vitest";
import { buildStructuredExport } from "@/components/mcAnalytics/exportUtils.js";

const INTERVAL = "2025-11-17T10:00:00Z";

/** 10:00 direction 1 from 00032333 WB.txt: bins 01–13. */
const SAMPLE_1000_COUNTS = [1, 229, 55, 2, 11, 2, 1, 1, 3, 1, 0, 0, 1];

function classRows(counts, typesFor = (n) => [`FHWA${n}`]) {
  return counts.map((count, index) => ({
    interval_start: INTERVAL,
    count_value: count,
    types: typesFor(index + 1),
    movement: "WB",
  }));
}

function classDataRow(rows, report = {}) {
  const structured = buildStructuredExport(rows, {
    kind: "class",
    projectId: "66",
    locId: "32333",
    ...report,
  });
  const sheet = structured.sheets[0];
  const header = sheet.aoa.find((row) => row[0] === "TIME");
  const data = sheet.aoa.find((row) => String(row[0]).includes("11/17/2025"));
  return { header, data, sheet };
}

describe("class CSV export FHWA columns", () => {
  it("keeps sample FHWA10 and FHWA13 counts in their own columns", () => {
    const { header, data } = classDataRow(classRows(SAMPLE_1000_COUNTS));
    expect(header.slice(1, 14)).toEqual(
      Array.from({ length: 13 }, (_, i) => `FHWA${i + 1}`),
    );
    expect(data.slice(1, 14)).toEqual(SAMPLE_1000_COUNTS);
    expect(data[1]).toBe(1);
    expect(data[10]).toBe(1);
    expect(data[13]).toBe(1);
  });

  it("reads FHWA10 and FHWA13 from JSON type strings and class_type", () => {
    const { data } = classDataRow([
      { interval_start: INTERVAL, count_value: 4, types: '["FHWA10"]', movement: "WB" },
      { interval_start: INTERVAL, count_value: 7, class_type: "FHWA13", movement: "WB" },
      { interval_start: INTERVAL, count_value: 2, types: ["FHWA1"], movement: "WB" },
    ]);
    expect(data[1]).toBe(2);
    expect(data[10]).toBe(4);
    expect(data[13]).toBe(7);
  });
});
