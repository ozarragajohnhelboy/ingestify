import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const files = [
  "../../../src/components/BtPeakHoursPanel.jsx",
  "../../../src/components/TrjAnalytics.jsx",
  "../../../src/components/mcAnalytics/McDailyStatisticsPanel.jsx",
];

function source(relPath) {
  return readFileSync(fileURLToPath(new URL(relPath, import.meta.url)), "utf8");
}

describe("Peak Hour Summary section time range", () => {
  it.each(files)("keeps the time range beside the Period/Peak label, not under bound columns (%s)", (relPath) => {
    const src = source(relPath);
    const note = "{blk.covered ? blk.note : DAILY_PEAK_NO_DATA_NOTE}";
    expect(src).toContain(note);
    expect(src).toMatch(/flex items-baseline gap-x-1\.5 flex-nowrap[\s\S]*?\{blk\.covered \? blk\.note : DAILY_PEAK_NO_DATA_NOTE\}/);
    expect(src).toMatch(/colSpan=\{(?:day|model)\.cols\.length \+ 1\}[\s\S]*?\{blk\.label\}/);
    expect(src).not.toMatch(/flex flex-col gap-0\.5[\s\S]*?\{blk\.covered \? blk\.note : DAILY_PEAK_NO_DATA_NOTE\}/);
    expect(src).not.toMatch(/colSpan=\{Math\.max\([\s\S]{0,240}\{blk\.covered \? blk\.note : DAILY_PEAK_NO_DATA_NOTE\}/);
  });
});
