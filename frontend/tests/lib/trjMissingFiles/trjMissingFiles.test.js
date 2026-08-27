import { describe, expect, it } from "vitest";
import {
  countTrjMissingFileWindows,
  trjMissingFileCoveredLabels,
  trjMissingFileIsoKeys,
} from "@/lib/trjMissingFiles.js";

describe("trjMissingFileCoveredLabels", () => {
  it("uses covered 15-minute slots from one missing file window", () => {
    expect(
      trjMissingFileCoveredLabels({
        interval: "06/16/2026 06:30",
        covered_intervals: ["06/16/2026 06:30", "06/16/2026 06:45"],
      }),
    ).toEqual(["06/16/2026 06:30", "06/16/2026 06:45"]);
  });

  it("falls back to the single interval label", () => {
    expect(trjMissingFileCoveredLabels({ interval: "06/16/2026 06:30" })).toEqual([
      "06/16/2026 06:30",
    ]);
  });
});

describe("trjMissingFileIsoKeys", () => {
  it("maps one skipped file onto both 15-minute chart slots", () => {
    const keys = trjMissingFileIsoKeys([
      {
        interval: "06/16/2026 06:30",
        covered_intervals: ["06/16/2026 06:30", "06/16/2026 06:45"],
      },
    ]);
    expect([...keys]).toEqual(["2026-06-16T06:30:00", "2026-06-16T06:45:00"]);
  });
});

describe("countTrjMissingFileWindows", () => {
  it("counts one file even when two 15-minute slots are missing", () => {
    const issues = [
      {
        interval: "06/16/2026 06:30",
        covered_intervals: ["06/16/2026 06:30", "06/16/2026 06:45"],
      },
    ];
    expect(
      countTrjMissingFileWindows(
        issues,
        new Set(["2026-06-16T06:30:00", "2026-06-16T06:45:00"]),
      ),
    ).toBe(1);
  });

  it("does not count a file whose slots are outside the visible missing set", () => {
    expect(
      countTrjMissingFileWindows(
        [{ interval: "06/16/2026 06:30", covered_intervals: ["06/16/2026 06:30", "06/16/2026 06:45"] }],
        new Set(["2026-06-17T08:00:00"]),
      ),
    ).toBe(0);
  });
});
