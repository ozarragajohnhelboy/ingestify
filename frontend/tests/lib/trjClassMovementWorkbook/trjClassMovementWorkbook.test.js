import { describe, expect, it } from "vitest";
import { trjClassMovementSheetRows } from "@/lib/trjClassMovementWorkbook.js";

describe("trjClassMovementSheetRows", () => {
  it("only writes intervals present for that movement and keeps explicit zero-count intervals", () => {
    const intervalsByMovement = new Map([
      [
        "EL",
        new Map([
          ["2026-10-14T23:00:00", { FHWA1: 0, FHWA2: 0 }],
          ["2026-10-14T23:15:00", { FHWA1: 1, FHWA2: 2 }],
        ]),
      ],
      [
        "ER",
        new Map([
          ["2026-10-14T22:30:00", { FHWA1: 3, FHWA2: 0 }],
          ["2026-10-14T22:45:00", { FHWA1: 0, FHWA2: 4 }],
        ]),
      ],
    ]);
    const labels = new Map([
      ["2026-10-14T22:30:00", "10/14 10:30 PM"],
      ["2026-10-14T22:45:00", "10/14 10:45 PM"],
      ["2026-10-14T23:00:00", "10/14 11:00 PM"],
      ["2026-10-14T23:15:00", "10/14 11:15 PM"],
    ]);

    const rows = trjClassMovementSheetRows({
      movementName: "EL",
      intervalsByMovement,
      classKeys: ["FHWA1", "FHWA2"],
      timeLabel: (interval) => labels.get(interval) || interval,
    });

    expect(rows).toEqual([
      ["10/14 11:00 PM", 0, 0, 0],
      ["10/14 11:15 PM", 1, 2, 3],
    ]);
  });
});
