import {
  algClass15MinuteBucket,
  algClassDecisionKey,
  algClassSections,
  algClassTrjMovement,
} from "./algClassReportData.js";

/** Formula of an Adjust edit: one class goes up or down by a signed percentage, no other class changes. */
export const ALG_CLASS_ADJUST_FORMULA = "adjust";

/**
 * Percentage of a class count rounded to the nearest whole count, halves rounding away from zero
 * (so removing 50% of 31 takes 16, the same as moving 50% of 31).
 * The backend (alg_class_save._class_edit_amount) rounds the same way so saves match.
 */
function editAmount(basisValue, percentage) {
  const exact = (Number(basisValue) * percentage) / 100;
  return Math.sign(exact) * Math.floor(Math.abs(exact) + 0.5);
}

export function transferClassCounts(classCounts, edit) {
  if (!classCounts) return classCounts;
  const basisValue = Math.max(0, Number(classCounts[edit.basisClass]) || 0);
  if (edit.formula === ALG_CLASS_ADJUST_FORMULA) {
    // A class can lose at most what it has.
    const change = Math.max(editAmount(basisValue, edit.percentage), -basisValue);
    return change ? { ...classCounts, [edit.basisClass]: basisValue + change } : classCounts;
  }
  const targetValue = Math.max(0, Number(classCounts[edit.targetClass]) || 0);
  const amount = editAmount(basisValue, edit.percentage);
  const nextAmount = Math.min(amount, edit.formula === "+" ? basisValue : targetValue);
  if (!nextAmount) return classCounts;

  return {
    ...classCounts,
    [edit.basisClass]: basisValue + (edit.formula === "+" ? -nextAmount : nextAmount),
    [edit.targetClass]: targetValue + (edit.formula === "+" ? nextAmount : -nextAmount),
  };
}

/** Whether an edit (or draft) changes this TRJ movement. A blank direction covers them all. */
export function algClassEditCoversMovement(edit, trjMovement) {
  return !edit?.direction || edit.direction === trjMovement;
}

/**
 * The directions an edit can be limited to, one per TRJ movement: `[{ id, label }]`.
 * `id` is the TRJ movement, which stays the same when the direction picker relabels the sheets;
 * `label` is the name shown.
 */
export function algClassDirectionOptions(sections) {
  const labels = new Map();
  for (const { trjMovement, sheetName } of sections || []) {
    const id = trjMovement || sheetName;
    if (id && !labels.has(id)) labels.set(id, sheetName);
  }
  return [...labels].map(([id, label]) => ({ id, label }));
}

/** Class review decisions without the directions an edit changes, which need a new review. */
export function algClassDecisionsWithoutEdited(decisions, location, edit) {
  const prefixes = algClassSections(location)
    .filter((section) => algClassEditCoversMovement(edit, section.trjMovement))
    .map((section) => algClassDecisionKey(location.location_id, section.sheetName, ""));
  return Object.fromEntries(
    Object.entries(decisions || {}).filter(([key]) => !prefixes.some((prefix) => key.startsWith(prefix))),
  );
}

function percentageWithin(percentage, min, max) {
  return Number.isFinite(percentage) && percentage >= min && percentage <= max;
}

/**
 * Apply one whole-count (nearest) class edit to a location:
 * a Move edit (formula "+" or "-") moves a percentage of one FHWA class into another;
 * an Adjust edit (formula "adjust", no target class) raises or lowers one class by a signed percentage.
 * `edit.direction` limits it to the Class sheets reading that TRJ movement; blank edits every direction.
 */
export function applyAlgClassPercentageEdit(location, edit) {
  const percentage = Number(edit?.percentage);
  if (!location || !Array.isArray(location.source_intervals)) {
    throw new Error("Class percentage edits require a location with source intervals.");
  }
  const adjust = edit?.formula === ALG_CLASS_ADJUST_FORMULA;
  if (adjust) {
    // Any percentage is allowed; lowering by more than 100% just empties the class.
    if (!edit.basisClass || edit.targetClass || !Number.isFinite(percentage)) {
      throw new Error("Choose one FHWA class and a percentage.");
    }
  } else if (
    !edit?.basisClass
    || !edit?.targetClass
    || edit.basisClass === edit.targetClass
    || !percentageWithin(percentage, 0, 100)
    || !["+", "-"].includes(edit.formula)
  ) {
    throw new Error("Choose two different FHWA classes, a percentage from 0 to 100, and a + or - formula.");
  }

  const classMovements = new Set(
    (location.class_sheets || []).map((sheet) => algClassTrjMovement(location, sheet.sheetName)).filter(Boolean),
  );
  if (!classMovements.size) {
    throw new Error("No Class sheets are available for this location.");
  }
  const editedMovements = [...classMovements].filter((movement) => algClassEditCoversMovement(edit, movement));

  const intervals = location.source_intervals.map((interval) => {
    const bucket = algClass15MinuteBucket(interval?.interval_start);
    if (!bucket || (edit.startTime && bucket < edit.startTime) || (edit.endTime && bucket > edit.endTime)) {
      return interval;
    }

    let changed = false;
    const classCounts = { ...(interval.class_counts || {}) };
    const originalCountsByMovement = { ...(interval.original_class_counts_by_movement || {}) };
    const editsByMovementForInterval = { ...(interval.applied_class_edits_by_movement || {}) };
    for (const movement of editedMovements) {
      const current = classCounts[movement];
      if (!current) continue;
      originalCountsByMovement[movement] ||= { ...current };
      const updated = transferClassCounts(current, { ...edit, percentage });
      classCounts[movement] = updated;
      editsByMovementForInterval[movement] = [
        ...(editsByMovementForInterval[movement] || []),
        {
          basis_class: edit.basisClass,
          target_class: adjust ? null : edit.targetClass,
          percentage,
          formula: edit.formula,
        },
      ];
      changed = true;
    }
    return changed
      ? {
        ...interval,
        class_counts: classCounts,
        original_class_counts_by_movement: originalCountsByMovement,
        applied_class_edits_by_movement: editsByMovementForInterval,
      }
      : interval;
  });

  return { ...location, source_intervals: intervals };
}

/** Whether a Class row falls inside an edit's time range (blank ends are open). */
export function algClassRowInRange(row, startTime, endTime) {
  return !(startTime && row.key < startTime) && !(endTime && row.key > endTime);
}

/** Whether a draft has a class picked, so the class table previews it. */
export function algClassDraftPreviews(draft) {
  return Boolean(draft?.basisClass || draft?.targetClass);
}

/** Whether an Editing Panel draft (or applied edit) is in Adjust mode rather than Move mode. */
export function algClassDraftIsAdjust(draft) {
  return draft?.mode === "adjust" || draft?.formula === ALG_CLASS_ADJUST_FORMULA;
}

/** The draft's percentage as a number, or null while it is blank or invalid (Move 0–100, Adjust any number). */
export function algClassDraftPercentage(draft) {
  const raw = draft?.percentage;
  if (raw === "" || raw == null) return null;
  const percentage = Number(raw);
  const [min, max] = algClassDraftIsAdjust(draft) ? [-Infinity, Infinity] : [0, 100];
  return percentageWithin(percentage, min, max) ? percentage : null;
}

/**
 * What a draft edit would do to each Class row, without changing the report.
 * Returns `(sheetName, row) => { basis, target, change } | null` — null for rows outside the
 * time range or the draft's direction. `change` is the signed change of the basis class (a Move edit's target gains -change).
 * Counts come from running the real edit, so the preview matches Apply edits.
 * Until the edit is complete, `change` is "" and the counts are unchanged.
 */
export function algClassEditPreview(location, draft) {
  const adjust = algClassDraftIsAdjust(draft);
  const basisClass = draft?.basisClass || "";
  const targetClass = adjust ? "" : draft?.targetClass || "";
  const startTime = draft?.startTime || "";
  const endTime = draft?.endTime || "";
  const percentage = algClassDraftPercentage(draft);
  const editedBySheet = new Map();
  const complete = basisClass && percentage !== null && (adjust || (targetClass && targetClass !== basisClass));
  if (complete) {
    try {
      const edited = applyAlgClassPercentageEdit(location, {
        basisClass,
        targetClass,
        direction: draft.direction || "",
        startTime,
        endTime,
        percentage,
        formula: adjust ? ALG_CLASS_ADJUST_FORMULA : "+",
      });
      for (const section of algClassSections(edited)) {
        editedBySheet.set(section.sheetName, new Map(section.rows.map((row) => [row.key, row.counts])));
      }
    } catch {
      // A location without TRJ intervals has nothing to preview; counts stay unchanged.
    }
  }

  return (sheetName, row) => {
    if (!algClassEditCoversMovement(draft, algClassTrjMovement(location, sheetName))) return null;
    if (!algClassRowInRange(row, startTime, endTime)) return null;
    const after = editedBySheet.get(sheetName)?.get(row.key);
    const counts = after || row.counts;
    return {
      basis: basisClass ? counts[basisClass] : "",
      target: targetClass ? counts[targetClass] : "",
      change: after ? after[basisClass] - row.counts[basisClass] : "",
    };
  };
}

/** Apply a sequence of edits in order, always starting from the report's source data. */
export function applyAlgClassPercentageEdits(location, edits) {
  return (Array.isArray(edits) ? edits : []).reduce(
    (current, edit) => applyAlgClassPercentageEdit(current, edit),
    location,
  );
}
