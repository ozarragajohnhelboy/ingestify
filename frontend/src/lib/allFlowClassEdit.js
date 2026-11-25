/**
 * Editing Panel of the All Flow class sheets. The same two edits as the Ingestify
 * ALG Editing Panel, applied to the counts of one direction sheet:
 *   Move    takes a percentage (0-100) of one FHWA class and adds it to another.
 *   Adjust  raises or lowers one class by a signed percentage; no other class changes.
 * The result is a list of edit-cache changes, the same shape a typed cell produces.
 */

import {
  ALG_CLASS_ADJUST_FORMULA,
  algClassDraftIsAdjust,
  algClassDraftPercentage,
  transferClassCounts,
} from "./algClassPercentageEdit.js";
import { volumeMirrorChanges } from "./allFlowSheets.js";

function isClassSheet(sheet) {
  return sheet?.kind === "atr-class-direction";
}

/** FHWA classes of the sheet that can be edited, in column order. */
export function classEditOptions(sheet) {
  return isClassSheet(sheet) ? sheet.columns.filter((column) => column.editable).map((column) => column.label) : [];
}

function rowIndexOf(value, fallback) {
  return value === "" || value == null ? fallback : Number(value);
}

function editIsComplete(edit, options) {
  if (!options.includes(edit?.basisClass) || algClassDraftPercentage(edit) === null) return false;
  if (algClassDraftIsAdjust(edit)) return true;
  return options.includes(edit.targetClass) && edit.targetClass !== edit.basisClass;
}

function percentBadge(edit, adjust, percentage) {
  if (percentage === null) return "—%";
  if (!adjust) return `${percentage}%`;
  if (percentage > 0) return `+${percentage}%`;
  if (percentage < 0) return `−${-percentage}%`;
  return "0%";
}

/**
 * Live preview of an unapplied Editing Panel draft. Null until a class is picked.
 * Each row is `{ basis, target, change, basisBefore, targetBefore }` inside the
 * time range, or null outside it. `change` is "" until the edit is complete.
 */
export function classPanelPreview(sheet, edit) {
  if (!isClassSheet(sheet) || (!edit?.basisClass && !edit?.targetClass)) return null;
  const adjust = algClassDraftIsAdjust(edit);
  const percentage = algClassDraftPercentage(edit);
  const complete = editIsComplete(edit, classEditOptions(sheet));
  const first = rowIndexOf(edit.startIndex, 0);
  const last = rowIndexOf(edit.endIndex, sheet.rows.length - 1);
  const rows = sheet.rows.map((row, index) => {
    if (!row.editable || index < first || index > last) return null;
    const before = countsOfRow(sheet, row);
    const after = complete
      ? transferClassCounts(before, {
        basisClass: edit.basisClass,
        targetClass: adjust ? "" : edit.targetClass,
        percentage,
        formula: adjust ? ALG_CLASS_ADJUST_FORMULA : "+",
      })
      : before;
    return {
      basisBefore: before[edit.basisClass],
      targetBefore: before[edit.targetClass],
      basis: after[edit.basisClass],
      target: adjust ? "" : after[edit.targetClass],
      change: complete
        ? (Number(after[edit.basisClass]) || 0) - (Number(before[edit.basisClass]) || 0)
        : "",
    };
  });
  return {
    adjust,
    basisClass: edit.basisClass || "",
    targetClass: adjust ? "" : (edit.targetClass || ""),
    percentLabel: percentBadge(edit, adjust, percentage),
    rows,
  };
}

function countsOfRow(sheet, row) {
  return Object.fromEntries(sheet.columns.map((column, index) => [column.label, row.values[index]]));
}

function changesForRow(sheet, row, edit) {
  const adjust = algClassDraftIsAdjust(edit);
  const before = countsOfRow(sheet, row);
  const after = transferClassCounts(before, {
    basisClass: edit.basisClass,
    targetClass: adjust ? "" : edit.targetClass,
    percentage: algClassDraftPercentage(edit),
    formula: adjust ? ALG_CLASS_ADJUST_FORMULA : "+",
  });
  return sheet.columns
    .map((column, index) => ({ column, from: row.values[index], to: after[column.label] }))
    .filter(({ column, from, to }) => column.editable && Number.isFinite(to) && to !== from)
    .map(({ column, from, to }) => ({ ...column.ref, interval: row.interval, from, to }));
}

/**
 * Edit-cache changes of one panel edit over the chosen rows of a class direction sheet.
 * `edit` is { mode, basisClass, targetClass, startIndex, endIndex, percentage }; blank
 * indexes mean the first and last row. Empty when the edit is incomplete or changes nothing.
 */
export function planClassPanelEdit({ sheet, edit }) {
  if (!isClassSheet(sheet) || !editIsComplete(edit, classEditOptions(sheet))) return [];
  const first = rowIndexOf(edit.startIndex, 0);
  const last = rowIndexOf(edit.endIndex, sheet.rows.length - 1);
  const changes = sheet.rows.flatMap((row, index) => (
    row.editable && index >= first && index <= last ? changesForRow(sheet, row, edit) : []
  ));
  return [...changes, ...volumeMirrorChanges(changes, [sheet.file])];
}

/** "Applies …" phrase for the time range, same wording as the Ingestify Editing Panel. */
export function classEditRangeText(startLabel, endLabel) {
  if (!startLabel && !endLabel) return "Applies to all times.";
  if (!endLabel) return `Applies from ${startLabel} onward.`;
  if (!startLabel) return `Applies up to ${endLabel}.`;
  if (startLabel === endLabel) return `Applies at ${startLabel} only.`;
  return `Applies from ${startLabel} to ${endLabel}.`;
}

/** Plain-language note under the panel: what Apply will do, or what is still missing. */
export function classEditNote(edit, rangeText = "") {
  const adjust = algClassDraftIsAdjust(edit);
  const percentage = algClassDraftPercentage(edit);
  const range = rangeText || classEditRangeText("", "");
  if (adjust) {
    if (!edit.basisClass) return "Pick the class to raise or lower.";
    if (edit.percentage === "") {
      return `Enter a percentage: a negative number lowers ${edit.basisClass}, a positive number raises it.`;
    }
    if (percentage === null) return "Enter a number for the percentage.";
    if (percentage === 0) return `0% leaves ${edit.basisClass} unchanged.`;
    const verb = percentage < 0 ? "Lowers" : "Raises";
    return `${verb} ${edit.basisClass} by ${Math.abs(percentage)}%, rounded to the nearest whole count. No other class changes. ${range}`;
  }
  if (!edit.basisClass || !edit.targetClass) {
    return "Pick the class to take counts from (−) and the class to add them to (+).";
  }
  if (edit.basisClass === edit.targetClass) return "Pick two different FHWA classes.";
  if (edit.percentage === "") {
    return `Enter a percentage from 0 to 100 to move part of ${edit.basisClass} into ${edit.targetClass}.`;
  }
  if (percentage === null) return "The percentage must be from 0 to 100.";
  return `Moves ${percentage}% of ${edit.basisClass} into ${edit.targetClass}, rounded to the nearest whole count: ${edit.basisClass} goes down and ${edit.targetClass} goes up by the same number. ${range}`;
}
