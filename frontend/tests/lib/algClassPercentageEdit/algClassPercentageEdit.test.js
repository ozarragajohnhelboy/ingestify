import { describe, expect, it } from "vitest";
import {
  ALG_CLASS_ADJUST_FORMULA,
  algClassDecisionsWithoutEdited,
  algClassDirectionOptions,
  algClassDraftPercentage,
  algClassEditPreview,
  algClassRowInRange,
  applyAlgClassPercentageEdit,
  applyAlgClassPercentageEdits,
} from "../../../src/lib/algClassPercentageEdit.js";
import { algClassSections } from "../../../src/lib/algClassReportData.js";

const firstTime = "2026-10-15T06:30:00";
const secondTime = "2026-10-15T06:45:00";

function location() {
  return {
    location_id: "006",
    source_pair: ["NT"],
    algorithm_movements: ["NT"],
    class_sheets: [{
      sheetName: "NT",
      intervals: [firstTime, secondTime],
      manualCounts: {},
    }],
    source_intervals: [
      { interval_start: firstTime, class_counts: { NT: { FHWA2: 4, FHWA3: 31 } } },
      { interval_start: secondTime, class_counts: { NT: { FHWA2: 7, FHWA3: 20 } } },
    ],
  };
}

const plusEdit = {
  basisClass: "FHWA3",
  targetClass: "FHWA2",
  percentage: 5,
  formula: "+",
};

describe("ALG class percentage edits", () => {
  it("transfers a whole count, rounded to the nearest, from the basis class to the target", () => {
    const original = location();
    const edited = applyAlgClassPercentageEdit(original, plusEdit);

    expect(edited.source_intervals[0].class_counts.NT).toMatchObject({ FHWA2: 6, FHWA3: 29 });
    expect(edited.source_intervals[0].class_counts.NT.FHWA2 + edited.source_intervals[0].class_counts.NT.FHWA3).toBe(35);
    expect(edited.source_intervals[0].original_class_counts_by_movement.NT).toEqual({ FHWA2: 4, FHWA3: 31 });
    expect(edited.source_intervals[0].applied_class_edits_by_movement.NT).toEqual([{
      basis_class: "FHWA3",
      target_class: "FHWA2",
      percentage: 5,
      formula: "+",
    }]);
    expect(original.source_intervals[0].class_counts.NT).toEqual({ FHWA2: 4, FHWA3: 31 });
  });

  it("limits the selected time range and updates the class report rows", () => {
    const edited = applyAlgClassPercentageEdit(location(), {
      ...plusEdit,
      startTime: firstTime,
      endTime: firstTime,
    });

    const rows = algClassSections(edited)[0].rows;
    expect(rows[0].counts).toMatchObject({ FHWA2: 6, FHWA3: 29 });
    expect(rows[0].originalCounts).toMatchObject({ FHWA2: 4, FHWA3: 31 });
    expect(rows[0].appliedClassEdits).toHaveLength(1);
    expect(rows[1].counts).toMatchObject({ FHWA2: 7, FHWA3: 20 });
    expect(rows[1].appliedClassEdits).toEqual([]);
  });

  it("subtracts from the target and adds the transferred whole count to the basis", () => {
    const edited = applyAlgClassPercentageEdit(location(), { ...plusEdit, formula: "-" });

    expect(edited.source_intervals[0].class_counts.NT).toMatchObject({ FHWA2: 2, FHWA3: 33 });
    expect(edited.source_intervals[0].class_counts.NT.FHWA2 + edited.source_intervals[0].class_counts.NT.FHWA3).toBe(35);
  });

  it("does not transfer more vehicles than the class losing them contains", () => {
    const edited = applyAlgClassPercentageEdit(location(), { ...plusEdit, percentage: 100 });
    expect(edited.source_intervals[0].class_counts.NT).toMatchObject({ FHWA2: 35, FHWA3: 0 });
  });

  it.each([
    [31, 5, 2], // 1.55 rounds up
    [29, 5, 1], // 1.45 rounds down (rounding up would move 2)
    [10, 25, 3], // 2.5: halves round up
    [31, 1, 0], // 0.31 rounds to nothing moved
  ])("rounds %i × %i%% to the nearest whole count (%i moved)", (basis, percentage, moved) => {
    const current = { ...location(), source_intervals: [{ interval_start: firstTime, class_counts: { NT: { FHWA2: 0, FHWA3: basis } } }] };
    const edited = applyAlgClassPercentageEdit(current, { ...plusEdit, percentage });
    expect(edited.source_intervals[0].class_counts.NT).toMatchObject({ FHWA2: moved, FHWA3: basis - moved });
  });

  it("applies edits sequentially", () => {
    const edited = applyAlgClassPercentageEdits(location(), [
      plusEdit,
      { ...plusEdit, percentage: 5 },
    ]);
    // 31 → 29 (1.55 rounds to 2), then 29 → 28 (1.45 rounds to 1).
    expect(edited.source_intervals[0].class_counts.NT).toMatchObject({ FHWA2: 7, FHWA3: 28 });
    expect(edited.source_intervals[0].applied_class_edits_by_movement.NT).toHaveLength(2);
  });

  it("rejects invalid class pairs and percentages", () => {
    expect(() => applyAlgClassPercentageEdit(location(), { ...plusEdit, targetClass: "FHWA3" })).toThrow(/two different FHWA classes/);
    expect(() => applyAlgClassPercentageEdit(location(), { ...plusEdit, percentage: 101 })).toThrow(/percentage from 0 to 100/);
    expect(() => applyAlgClassPercentageEdit(location(), { ...plusEdit, percentage: -5 })).toThrow(/percentage from 0 to 100/);
  });
});

describe("ALG class edits limited to one direction", () => {
  // Four directions, with the first pair relabeled from TRJ NT/ST to ET/WT by the direction picker.
  function multiLocation() {
    const movements = ["NT", "ST", "NL", "SR"];
    return {
      location_id: "006",
      source_pair: ["NT", "ST"],
      algorithm_movements: ["ET", "WT"],
      class_sheets: ["ET", "WT", "NL", "SR"].map((sheetName) => ({ sheetName, intervals: [firstTime], manualCounts: {} })),
      source_intervals: [{
        interval_start: firstTime,
        class_counts: Object.fromEntries(movements.map((movement) => [movement, { FHWA2: 4, FHWA3: 20 }])),
      }],
    };
  }

  it("offers each direction by the name shown, keyed by its TRJ movement", () => {
    expect(algClassDirectionOptions(algClassSections(multiLocation()))).toEqual([
      { id: "NT", label: "ET" }, { id: "ST", label: "WT" }, { id: "NL", label: "NL" }, { id: "SR", label: "SR" },
    ]);
  });

  it.each([["ST", "WT"], ["SR", "SR"]])("changes only %s", (direction, sheetName) => {
    const edited = applyAlgClassPercentageEdit(multiLocation(), { ...plusEdit, percentage: 50, direction });
    for (const section of algClassSections(edited)) {
      const expected = section.sheetName === sheetName ? { FHWA2: 14, FHWA3: 10 } : { FHWA2: 4, FHWA3: 20 };
      expect(section.rows[0].counts).toMatchObject(expected);
      expect(section.rows[0].appliedClassEdits).toHaveLength(section.sheetName === sheetName ? 1 : 0);
    }
  });

  it("adjusts only the chosen direction, and every direction when it is blank", () => {
    const adjust = { basisClass: "FHWA3", targetClass: "", percentage: -50, formula: ALG_CLASS_ADJUST_FORMULA };
    const counts = (edits) => algClassSections(applyAlgClassPercentageEdits(multiLocation(), edits)).map((section) => section.rows[0].counts.FHWA3);
    expect(counts([{ ...adjust, direction: "NT" }])).toEqual([10, 20, 20, 20]);
    expect(counts([{ ...adjust, direction: "" }])).toEqual([10, 10, 10, 10]);
    expect(counts([{ ...adjust, direction: "NT" }, { ...adjust, direction: "" }])).toEqual([5, 10, 10, 10]);
  });

  it("previews only the chosen direction", () => {
    const current = multiLocation();
    const preview = algClassEditPreview(current, { ...plusEdit, percentage: "50", direction: "ST" });
    const results = algClassSections(current).map((section) => preview(section.sheetName, section.rows[0]));
    expect(results).toEqual([null, { basis: 10, target: 14, change: -10 }, null, null]);
  });

  it("drops the review decisions of the edited direction only", () => {
    const decisions = { "006|ET|a": "accepted", "006|WT|a": "accepted", "007|WT|a": "accepted", "006::a": "accepted" };
    expect(algClassDecisionsWithoutEdited(decisions, multiLocation(), { ...plusEdit, direction: "ST" }))
      .toEqual({ "006|ET|a": "accepted", "007|WT|a": "accepted", "006::a": "accepted" });
    expect(algClassDecisionsWithoutEdited(decisions, multiLocation(), plusEdit))
      .toEqual({ "007|WT|a": "accepted", "006::a": "accepted" });
  });
});

describe("ALG class adjust edits", () => {
  const adjustEdit = { basisClass: "FHWA3", targetClass: "", percentage: -50, formula: ALG_CLASS_ADJUST_FORMULA };

  it("lowers one class by a percentage and changes no other class", () => {
    const edited = applyAlgClassPercentageEdit(location(), adjustEdit);
    // 50% of 31 is 15.5, which rounds to 16 removed (the same 16 a Move of 50% would take).
    expect(edited.source_intervals[0].class_counts.NT).toEqual({ FHWA2: 4, FHWA3: 15 });
    expect(edited.source_intervals[1].class_counts.NT).toEqual({ FHWA2: 7, FHWA3: 10 });
    expect(edited.source_intervals[0].original_class_counts_by_movement.NT).toEqual({ FHWA2: 4, FHWA3: 31 });
    expect(edited.source_intervals[0].applied_class_edits_by_movement.NT).toEqual([{
      basis_class: "FHWA3",
      target_class: null,
      percentage: -50,
      formula: "adjust",
    }]);
  });

  it.each([
    [31, 20, 37], // +6.2 rounds to +6
    [29, -5, 28], // -1.45 rounds to -1
    [10, -25, 7], // -2.5: halves round away from zero, so -3
    [31, -100, 0],
    [31, -250, 0], // lowering past 100% empties the class
    [4, 500, 24],
    [4, 1000, 44],
  ])("adjusts %i by %i%% to %i", (basis, percentage, expected) => {
    const current = { ...location(), source_intervals: [{ interval_start: firstTime, class_counts: { NT: { FHWA3: basis } } }] };
    const edited = applyAlgClassPercentageEdit(current, { ...adjustEdit, percentage });
    expect(edited.source_intervals[0].class_counts.NT.FHWA3).toBe(expected);
  });

  it("follows a Move edit when applied in order", () => {
    const edited = applyAlgClassPercentageEdits(location(), [plusEdit, { ...adjustEdit, basisClass: "FHWA2", percentage: 50 }]);
    // Move: 31 → 29 and 4 → 6. Adjust: 6 + 3 = 9.
    expect(edited.source_intervals[0].class_counts.NT).toEqual({ FHWA2: 9, FHWA3: 29 });
    expect(edited.source_intervals[0].applied_class_edits_by_movement.NT.map((edit) => edit.formula)).toEqual(["+", "adjust"]);
  });

  it("rejects a target class or a percentage that is not a number", () => {
    expect(() => applyAlgClassPercentageEdit(location(), { ...adjustEdit, targetClass: "FHWA2" })).toThrow(/one FHWA class/);
    expect(() => applyAlgClassPercentageEdit(location(), { ...adjustEdit, percentage: "abc" })).toThrow(/one FHWA class/);
  });
});

describe("ALG class edit preview", () => {
  const draft = { basisClass: "FHWA3", targetClass: "FHWA2", startTime: "", endTime: "", percentage: "5" };

  function previewRows(draftEdit) {
    const current = location();
    const preview = algClassEditPreview(current, draftEdit);
    return algClassSections(current)[0].rows.map((row) => preview("NT", row));
  }

  it("previews the same counts Apply edits produces, without changing the report", () => {
    const current = location();
    expect(previewRows(draft)).toEqual([
      { basis: 29, target: 6, change: -2 },
      { basis: 19, target: 8, change: -1 },
    ]);
    const applied = algClassSections(applyAlgClassPercentageEdit(current, { ...draft, percentage: 5, formula: "+" }))[0].rows;
    expect(applied.map((row) => [row.counts.FHWA3, row.counts.FHWA2])).toEqual([[29, 6], [19, 8]]);
    expect(current.source_intervals[0].class_counts.NT).toEqual({ FHWA2: 4, FHWA3: 31 });
  });

  it("leaves rows outside the time range out of the preview", () => {
    expect(previewRows({ ...draft, startTime: secondTime })).toEqual([
      null,
      { basis: 19, target: 8, change: -1 },
    ]);
    expect(previewRows({ ...draft, endTime: firstTime })[1]).toBeNull();
  });

  it("shows the current counts with nothing moved until the edit is complete", () => {
    expect(previewRows({ ...draft, percentage: "" })[0]).toEqual({ basis: 31, target: 4, change: "" });
    expect(previewRows({ ...draft, percentage: "150" })[0]).toEqual({ basis: 31, target: 4, change: "" });
    expect(previewRows({ ...draft, targetClass: "" })[0]).toEqual({ basis: 31, target: "", change: "" });
  });

  it("previews an Adjust draft on its class alone, ignoring any Apply edits to class", () => {
    const adjustDraft = { ...draft, mode: "adjust", percentage: "-50" };
    expect(previewRows(adjustDraft)).toEqual([
      { basis: 15, target: "", change: -16 },
      { basis: 10, target: "", change: -10 },
    ]);
    expect(previewRows({ ...adjustDraft, percentage: "20" })[0]).toEqual({ basis: 37, target: "", change: 6 });
    expect(previewRows({ ...adjustDraft, percentage: "-150" })[0]).toEqual({ basis: 0, target: "", change: -31 });
    expect(previewRows({ ...adjustDraft, percentage: "-" })[0]).toEqual({ basis: 31, target: "", change: "" });
  });

  it("treats blank range ends as open", () => {
    const row = { key: secondTime };
    expect(algClassRowInRange(row, "", "")).toBe(true);
    expect(algClassRowInRange(row, firstTime, secondTime)).toBe(true);
    expect(algClassRowInRange(row, "", firstTime)).toBe(false);
    expect(algClassRowInRange(row, secondTime, "")).toBe(true);
  });

  it("reads a draft percentage only when it is from 0 to 100", () => {
    expect(algClassDraftPercentage({ percentage: "12.5" })).toBe(12.5);
    expect(algClassDraftPercentage({ percentage: "0" })).toBe(0);
    expect(algClassDraftPercentage({ percentage: "" })).toBeNull();
    expect(algClassDraftPercentage({ percentage: "-1" })).toBeNull();
    expect(algClassDraftPercentage(null)).toBeNull();
  });

  it("reads any Adjust draft percentage that is a number", () => {
    expect(algClassDraftPercentage({ mode: "adjust", percentage: "-50" })).toBe(-50);
    expect(algClassDraftPercentage({ mode: "adjust", percentage: "-250" })).toBe(-250);
    expect(algClassDraftPercentage({ mode: "adjust", percentage: "1000" })).toBe(1000);
    expect(algClassDraftPercentage({ mode: "adjust", percentage: "-" })).toBeNull();
  });
});
