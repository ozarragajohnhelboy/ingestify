import { describe, expect, it } from "vitest";
import { classPanelPreview } from "../../../src/lib/allFlowClassEdit.js";
import {
  applyClassColumnView,
  classPreviewHeaders,
  classPreviewRow,
  classSheetKeys,
  CLASS_COLUMN_GROUPS,
  manualClassCount,
} from "../../../src/lib/allFlowClassView.js";
import { applyAllFlowEdits } from "../../../src/lib/allFlowEditApply.js";
import { mergeEdits } from "../../../src/lib/allFlowEditCache.js";
import { planCellEdit, sheetsForLocation } from "../../../src/lib/allFlowSheets.js";

const INTERVALS = ["5/5/2026 7:00", "5/5/2026 7:15"];

function classFile(loc, keys, manual) {
  const byClass = Object.fromEntries(keys.map((key, index) => [key, { values: [index + 1, index + 2] }]));
  return {
    loc_index: loc,
    location_id: "001",
    file_name: `26-770145 Class-${loc}`,
    class_keys: keys,
    intervals: INTERVALS,
    movements: ["NT"],
    series: { NT: { values: [10, 12] } },
    class_series: { NT: byClass },
    ...(manual ? { manual_class_series: manual } : {}),
  };
}

function directionSheet(loc, keys, manual) {
  return sheetsForLocation({
    atrStudy: true, atrFiles: [classFile(loc, keys, manual)], projectId: "26-770145", locKey: loc,
  })[0];
}

const KEYS = ["FHWA1", "FHWA2", "FHWA3"];
const MANUAL = { NT: { FHWA2: { values: [4, null] }, FHWA3: { values: [3, null] } } };

function labelsOf(view, group) {
  return view.columns.filter((column) => column.group === group).map((column) => column.label);
}

describe("allFlowClassView", () => {
  it("uses the four Ingestify column groups", () => {
    expect(CLASS_COLUMN_GROUPS.map((group) => group.label)).toEqual([
      "Algorithm Counts", "Manual Counts", "Difference", "Percentage",
    ]);
  });

  it("lists the sheet's FHWA keys on any loc and any class set", () => {
    expect(classSheetKeys(directionSheet("a001", KEYS))).toEqual(KEYS);
    expect(classSheetKeys(directionSheet("a014", ["FHWA8", "FHWA9", "FHWA10"]))).toEqual(["FHWA8", "FHWA9", "FHWA10"]);
    expect(classSheetKeys({ kind: "atr-volume", columns: [] })).toEqual([]);
  });

  it("Algorithm Counts keep the All Flow data, Manual Counts are blank without a manual count", () => {
    const sheet = directionSheet("a001", KEYS);
    const view = applyClassColumnView(sheet);
    expect(labelsOf(view, "algorithm")).toEqual(KEYS);
    expect(view.rows[0].values.slice(0, 3)).toEqual(sheet.rows[0].values);
    expect(view.rows[1].values.slice(0, 3)).toEqual(sheet.rows[1].values);
    expect(view.rows[0].values.slice(3)).toEqual(Array(9).fill(""));
    expect(view.rows[0].rowTotal).toBe(6);
  });

  it("pulls the manual counts only at the intervals that have one", () => {
    const view = applyClassColumnView(directionSheet("a001", KEYS, MANUAL));
    const manualAt = (row) => view.rows[row].values.slice(3, 6);
    expect(manualAt(0)).toEqual(["", 4, 3]);
    expect(manualAt(1)).toEqual(["", "", ""]);
    expect(manualClassCount({ manual_class_series: MANUAL }, "NT", "FHWA2", 0)).toBe(4);
    expect(manualClassCount({ manual_class_series: MANUAL }, "NT", "FHWA2", 1)).toBe("");
    expect(manualClassCount({}, "NT", "FHWA2", 0)).toBe("");
  });

  it("Difference and Percentage compare manual to algorithm, blank where there is no manual count", () => {
    const view = applyClassColumnView(directionSheet("a001", KEYS, MANUAL));
    expect(view.rows[0].values.slice(6, 9)).toEqual(["", 2, 0]);
    expect(view.rows[0].values.slice(9, 12)).toEqual(["", "50%", "0%"]);
    expect(view.rows[1].values.slice(6, 12)).toEqual(Array(6).fill(""));
  });

  it("keeps the same rule on another loc and class set", () => {
    const manual = { NT: { FHWA9: { values: [10, 5] } } };
    const view = applyClassColumnView(directionSheet("a014", ["FHWA8", "FHWA9"], manual));
    expect(labelsOf(view, "manual")).toEqual(["FHWA8", "FHWA9"]);
    expect(view.rows[0].values.slice(2, 4)).toEqual(["", 10]);
    expect(view.rows[1].values.slice(2, 4)).toEqual(["", 5]);
  });

  it("filters each group by its own FHWA range and hides a group with its eye", () => {
    const sheet = directionSheet("a001", KEYS, MANUAL);
    const view = applyClassColumnView(sheet, {
      algorithm: { from: "FHWA2", to: "FHWA3" },
      manual: { visible: false },
      percentage: { visible: false },
    });
    expect(labelsOf(view, "algorithm")).toEqual(["FHWA2", "FHWA3"]);
    expect(labelsOf(view, "manual")).toEqual([]);
    expect(labelsOf(view, "difference")).toEqual(KEYS);
    expect(labelsOf(view, "percentage")).toEqual([]);
    expect(view.rows[0].rowTotal).toBe(5);
  });

  it("only Algorithm Counts are editable, and a typed edit targets the right class", () => {
    const view = applyClassColumnView(
      directionSheet("a014", ["FHWA8", "FHWA9", "FHWA10"], MANUAL),
      { algorithm: { from: "FHWA9", to: "FHWA9" } },
    );
    expect(view.columns.filter((column) => column.editable).map((column) => column.group)).toEqual(["algorithm"]);
    const [change] = planCellEdit({ sheet: view, rowIndex: 0, colIndex: 0, raw: "50" });
    expect(change).toMatchObject({ loc: "a014", classKey: "FHWA9", movement: "NT", to: 50 });
  });

  it("keeps an algorithm edit at a time that has a manual count, on more than one loc", () => {
    for (const loc of ["a001", "a014"]) {
      const file = classFile(loc, KEYS, MANUAL);
      const view = applyClassColumnView(directionSheet(loc, KEYS, MANUAL));
      const algoFhwa2 = view.columns.findIndex((column) => column.group === "algorithm" && column.label === "FHWA2");
      const changes = planCellEdit({ sheet: view, rowIndex: 0, colIndex: algoFhwa2, raw: "40" });
      const edited = applyAllFlowEdits([file], mergeEdits({}, changes))[0];
      const rebuilt = applyClassColumnView(sheetsForLocation({
        atrStudy: true, atrFiles: [edited], projectId: "26-770145", locKey: loc,
      })[0]);
      expect(edited.class_series.NT.FHWA2.values[0]).toBe(40);
      expect(rebuilt.rows[0].values[algoFhwa2]).toBe(40);
      expect(rebuilt.rows[0].values[view.columns.findIndex((column) => column.group === "manual" && column.label === "FHWA2")]).toBe(4);
      expect(rebuilt.rows[0].values[view.columns.findIndex((column) => column.group === "difference" && column.label === "FHWA2")]).toBe(-36);
      expect(rebuilt.rows[0].values[view.columns.findIndex((column) => column.group === "percentage" && column.label === "FHWA2")]).toBe("-900%");
    }
  });

  it("Percentage follows the edited algorithm when the matching manual count is 0", () => {
    const manual = { NT: { FHWA1: { values: [0, null] } } };
    for (const loc of ["a001", "a014"]) {
      const file = classFile(loc, KEYS, manual);
      const view = applyClassColumnView(directionSheet(loc, KEYS, manual));
      const algoFhwa1 = view.columns.findIndex((column) => column.group === "algorithm" && column.label === "FHWA1");
      const changes = planCellEdit({ sheet: view, rowIndex: 0, colIndex: algoFhwa1, raw: "1000" });
      const edited = applyAllFlowEdits([file], mergeEdits({}, changes))[0];
      const rebuilt = applyClassColumnView(sheetsForLocation({
        atrStudy: true, atrFiles: [edited], projectId: "26-770145", locKey: loc,
      })[0]);
      expect(rebuilt.rows[0].values[algoFhwa1]).toBe(1000);
      expect(rebuilt.rows[0].values[view.columns.findIndex((column) => column.group === "difference" && column.label === "FHWA1")]).toBe(-1000);
      expect(rebuilt.rows[0].values[view.columns.findIndex((column) => column.group === "percentage" && column.label === "FHWA1")]).toBe("-100%");
    }
  });

  it("keeps the four groups on the sheet and builds Edit panel preview cells for the side drawer", () => {
    const sheet = directionSheet("a001", KEYS, MANUAL);
    const other = directionSheet("a014", ["FHWA8", "FHWA9"], MANUAL);
    for (const target of [sheet, other]) {
      const preview = classPanelPreview(target, {
        mode: "move",
        basisClass: target.columns[0].label,
        targetClass: target.columns[1].label,
        startIndex: "",
        endIndex: "0",
        percentage: "50",
      });
      const view = applyClassColumnView(target, {});
      expect(labelsOf(view, "manual")).toEqual(target.columns.map((column) => column.label));
      expect(view.columns.some((column) => column.group === "preview")).toBe(false);
      expect(classPreviewHeaders(preview)).toEqual([
        `${target.columns[0].label} −`,
        `${target.columns[1].label} +`,
        "Counts moved",
      ]);
      expect(classPreviewRow(preview, 0)[2]).toBeTruthy();
      expect(classPreviewRow(preview, 1)).toEqual(["", "", ""]);
    }
  });

  it("leaves volume sheets unchanged", () => {
    const sheet = { kind: "atr-volume", columns: [{ label: "NT", editable: true }], rows: [] };
    expect(applyClassColumnView(sheet, {})).toBe(sheet);
  });
});
