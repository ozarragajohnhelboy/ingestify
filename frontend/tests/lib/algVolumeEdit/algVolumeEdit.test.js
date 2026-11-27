import { describe, expect, it } from "vitest";
import {
  applyVolumeEdit,
  applyVolumeEdits,
  validateVolumeEdit,
  volumeEditRowPreview,
  volumeEditedMovements,
  volumeIntervalsForSave,
  volumeRowHasCounts,
} from "../../../src/lib/algVolumeEdit.js";

const rows = [0, 15].map((minute) => ({ interval_start: `2026-10-14T07:${String(minute).padStart(2, "0")}:00`, movement_counts: { NT: 31, ST: 9 } }));
const move = { mode: "move", direction: "NT", target: "ST", percentage: 50 };

describe("ATR volume direction edits", () => {
  it("moves rounded counts only within the inclusive range and preserves total and source data", () => {
    const result = applyVolumeEdit(rows, { ...move, startTime: "2026-10-14T07:15", endTime: "2026-10-14T07:15" });
    expect(result[0]).toBe(rows[0]);
    expect(result[1].movement_counts).toEqual({ NT: 15, ST: 25 });
    expect(rows[1].movement_counts).toEqual({ NT: 31, ST: 9 });
    expect(result[1].applied_volume_edits).toHaveLength(1);
  });
  it("composes edits, rounds negative halves away from zero, and clamps at zero", () => {
    const adjust = { mode: "adjust", direction: "NT", percentage: -50 };
    expect(applyVolumeEdit(rows, adjust)[0].movement_counts).toEqual({ NT: 15, ST: 9 });
    const result = applyVolumeEdits(rows, [move, { ...adjust, percentage: -200 }]);
    expect(result[0].movement_counts).toEqual({ NT: 0, ST: 25 });
    expect(result[0].applied_volume_edits).toHaveLength(2);
  });
  it.each(["", " ", NaN, Infinity, -1, 101])("rejects invalid move percentage %s", (percentage) => {
    expect(() => applyVolumeEdit(rows, { ...move, percentage })).toThrow();
  });
  it("rejects same/missing direction, reversed time ranges and overflow", () => {
    expect(validateVolumeEdit({ ...move, target: "NT" }, ["NT", "ST"])).toMatch(/different/);
    expect(() => applyVolumeEdit(rows, { ...move, direction: "ET" })).toThrow();
    expect(() => applyVolumeEdit(rows, { ...move, startTime: "2026-10-15", endTime: "2026-10-14" })).toThrow();
    expect(() => applyVolumeEdit(rows, { mode: "adjust", direction: "NT", percentage: 1e20 })).toThrow(/whole numbers/);
  });
  it("filters final edited counts and manual counts without changing data", () => {
    expect(volumeRowHasCounts({ interval: { movement_counts: { NT: 0, ST: 0 } }, manual: { NT: "" } })).toBe(false);
    expect(volumeRowHasCounts({ interval: { movement_counts: { NT: 0 } }, manual: { NT: 2 } })).toBe(true);
    expect(volumeRowHasCounts({ interval: rows[0] })).toBe(true);
  });
  it("accepted manual counts replace the edited Algorithm Counts; other rows keep the edit", () => {
    const built = [
      { interval_start: "2026-10-14T07:00:00", movement_counts: { NT: 31, ST: 9 }, original_algorithm_counts: { NT: 20, ST: 9 }, manual_counts: { NT: 31, ST: null }, review_decision: "accepted" },
      { interval_start: "2026-10-14T07:15:00", movement_counts: { NT: 20, ST: 9 }, original_algorithm_counts: { NT: 20, ST: 9 }, manual_counts: { NT: 31, ST: null }, review_decision: "rejected" },
    ];
    const saved = volumeIntervalsForSave(built, [move]);
    expect(saved[0].movement_counts).toEqual({ NT: 31, ST: 19 });
    expect(saved[1].movement_counts).toEqual({ NT: 10, ST: 19 });
    expect(saved[1].applied_volume_edits).toHaveLength(1);
    // With Class sheets the class-review volume is the Algorithm Count being edited.
    expect(volumeIntervalsForSave(built, [move], true)[0].movement_counts).toEqual({ NT: 15, ST: 25 });
  });
  it("previews a draft per row, only inside its time range", () => {
    const draft = { ...move, startTime: "2026-10-14T07:15" };
    expect(volumeEditRowPreview(rows[0], draft, ["NT", "ST"])).toBeNull();
    expect(volumeEditRowPreview(rows[1], draft, ["NT", "ST"])).toEqual({ basis: 15, target: 25, change: -16 });
    expect(volumeEditRowPreview(rows[1], { ...draft, percentage: "" }, ["NT", "ST"])).toEqual({ basis: 31, target: 9, change: "" });
    expect([...volumeEditedMovements(applyVolumeEdit(rows, move)[0])]).toEqual(["NT", "ST"]);
  });
});
