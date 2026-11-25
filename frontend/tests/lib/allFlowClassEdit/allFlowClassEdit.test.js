import { describe, expect, it } from "vitest";
import { classEditNote, classEditOptions, classEditRangeText, classPanelPreview, planClassPanelEdit } from "../../../src/lib/allFlowClassEdit.js";
import { sheetsForLocation } from "../../../src/lib/allFlowSheets.js";

const INTERVALS = ["5/5/2026 7:00", "5/5/2026 7:15", "5/5/2026 7:30"];

function classFile(loc, keys, volume) {
  const byClass = Object.fromEntries(keys.map((key, index) => [key, { values: [index + 1, index + 2, index + 3] }]));
  return {
    loc_index: loc,
    location_id: "001",
    file_name: `26-770145 Class-${loc}`,
    class_keys: keys,
    intervals: INTERVALS,
    movements: ["NT"],
    series: { NT: { values: volume } },
    class_series: { NT: byClass },
  };
}

function directionSheet(loc, keys) {
  return sheetsForLocation({
    atrStudy: true, atrFiles: [classFile(loc, keys, [10, 12, 14])], projectId: "26-770145", locKey: loc,
  })[0];
}

const move = (patch) => ({ mode: "move", basisClass: "FHWA3", targetClass: "FHWA1", startIndex: "", endIndex: "", percentage: "50", ...patch });
const adjust = (patch) => ({ mode: "adjust", basisClass: "FHWA2", targetClass: "", startIndex: "", endIndex: "", percentage: "-50", ...patch });

describe("planClassPanelEdit", () => {
  it("Move shifts a percentage of one class into another and keeps the total", () => {
    const sheet = directionSheet("a001", ["FHWA1", "FHWA2", "FHWA3"]);
    const changes = planClassPanelEdit({ sheet, edit: move() });
    expect(changes.filter((change) => change.interval === INTERVALS[0])).toEqual([
      expect.objectContaining({ classKey: "FHWA1", from: 1, to: 3 }),
      expect.objectContaining({ classKey: "FHWA3", from: 3, to: 1 }),
    ]);
    expect(changes.every((change) => change.classKey)).toBe(true);
    expect(changes).toHaveLength(6);
  });

  it("Adjust changes one class and mirrors the delta into the volume", () => {
    const sheet = directionSheet("a014", ["FHWA1", "FHWA2", "FHWA3"]);
    const changes = planClassPanelEdit({ sheet, edit: adjust({ endIndex: "0" }) });
    expect(changes).toEqual([
      expect.objectContaining({ loc: "a014", classKey: "FHWA2", interval: INTERVALS[0], from: 2, to: 1 }),
      expect.objectContaining({ loc: "a014", classKey: "", interval: INTERVALS[0], from: 10, to: 9 }),
    ]);
  });

  it("limits the edit to the chosen time range", () => {
    const sheet = directionSheet("a001", ["FHWA1", "FHWA2", "FHWA3"]);
    const changes = planClassPanelEdit({ sheet, edit: adjust({ startIndex: "1", endIndex: "1" }) });
    expect(new Set(changes.map((change) => change.interval))).toEqual(new Set([INTERVALS[1]]));
  });

  it("a class never goes below zero and a raise rounds to a whole count", () => {
    const sheet = directionSheet("a001", ["FHWA1", "FHWA2", "FHWA3"]);
    const lowered = planClassPanelEdit({ sheet, edit: adjust({ percentage: "-500", endIndex: "0" }) });
    expect(lowered[0]).toMatchObject({ classKey: "FHWA2", from: 2, to: 0 });
    const raised = planClassPanelEdit({ sheet, edit: adjust({ basisClass: "FHWA3", percentage: "50", endIndex: "0" }) });
    expect(raised[0]).toMatchObject({ classKey: "FHWA3", from: 3, to: 5 });
  });

  it("returns nothing for an incomplete, invalid, or no-op edit", () => {
    const sheet = directionSheet("a001", ["FHWA1", "FHWA2", "FHWA3"]);
    expect(planClassPanelEdit({ sheet, edit: move({ targetClass: "" }) })).toEqual([]);
    expect(planClassPanelEdit({ sheet, edit: move({ targetClass: "FHWA3" }) })).toEqual([]);
    expect(planClassPanelEdit({ sheet, edit: move({ percentage: "150" }) })).toEqual([]);
    expect(planClassPanelEdit({ sheet, edit: move({ basisClass: "FHWA9" }) })).toEqual([]);
    expect(planClassPanelEdit({ sheet, edit: move({ percentage: "0" }) })).toEqual([]);
    expect(planClassPanelEdit({ sheet: { kind: "atr-volume" }, edit: move() })).toEqual([]);
  });

  it("lists the editable classes of the sheet on any class set", () => {
    expect(classEditOptions(directionSheet("a001", ["FHWA1", "FHWA2"]))).toEqual(["FHWA1", "FHWA2"]);
    expect(classEditOptions(directionSheet("a014", ["FHWA8", "FHWA9", "FHWA10"]))).toEqual(["FHWA8", "FHWA9", "FHWA10"]);
    expect(classEditOptions(null)).toEqual([]);
  });

  it("previews a Move on every loc before Apply, and stays blank until the edit is complete", () => {
    for (const loc of ["a001", "a014"]) {
      const sheet = directionSheet(loc, ["FHWA1", "FHWA2", "FHWA3"]);
      const incomplete = classPanelPreview(sheet, move({ percentage: "" }));
      expect(incomplete.percentLabel).toBe("—%");
      expect(incomplete.rows[0].change).toBe("");
      expect(incomplete.rows[0].basis).toBe(3);
      const preview = classPanelPreview(sheet, move({ endIndex: "0" }));
      expect(preview.percentLabel).toBe("50%");
      expect(preview.rows[0]).toMatchObject({ basisBefore: 3, basis: 1, targetBefore: 1, target: 3, change: -2 });
      expect(preview.rows[1]).toBeNull();
      expect(classPanelPreview(sheet, move({ basisClass: "", targetClass: "" }))).toBeNull();
    }
  });

  it("previews an Adjust on its class alone", () => {
    const sheet = directionSheet("a001", ["FHWA1", "FHWA2", "FHWA3"]);
    const preview = classPanelPreview(sheet, adjust({ endIndex: "0" }));
    expect(preview.adjust).toBe(true);
    expect(preview.percentLabel).toBe("−50%");
    expect(preview.rows[0]).toMatchObject({ basisBefore: 2, basis: 1, change: -1 });
  });

  it("explains what Apply does or what is missing, with the Ingestify wording", () => {
    expect(classEditNote(move({ basisClass: "" }))).toBe(
      "Pick the class to take counts from (−) and the class to add them to (+).",
    );
    expect(classEditNote(move({ targetClass: "FHWA3" }))).toBe("Pick two different FHWA classes.");
    expect(classEditNote(move(), "Applies to all times.")).toBe(
      "Moves 50% of FHWA3 into FHWA1, rounded to the nearest whole count: FHWA3 goes down and FHWA1 goes up by the same number. Applies to all times.",
    );
    expect(classEditNote(adjust(), "Applies at 5/5/2026 7:00 only.")).toMatch(/^Lowers FHWA2 by 50%/);
    expect(classEditNote(move({ percentage: "101" }))).toBe("The percentage must be from 0 to 100.");
    expect(classEditRangeText("5/5/2026 7:00", "5/5/2026 7:15")).toBe("Applies from 5/5/2026 7:00 to 5/5/2026 7:15.");
    expect(classEditRangeText("5/5/2026 7:00", "")).toBe("Applies from 5/5/2026 7:00 onward.");
  });
});
