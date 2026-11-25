/**
 * View-only column groups for the All Flow "Edit data" class sheets, the same four
 * groups as the Ingestify ALG class table:
 *   Algorithm Counts  the counts All Flow shows (edits included). Editable.
 *   Manual Counts     the manual counts saved with the ALG report. Blank where none was counted.
 *   Difference        Manual minus Algorithm, only where a manual count exists.
 *   Percentage        Difference / Manual. When manual is 0, Difference / Algorithm
 *                     so an algorithm edit still changes the cell.
 * The filters only change the grid. Save and Export still use the full sheet.
 */

import { algDifference, algPercentage } from "./algReportBatch.js";
import { ALG_REPORT_COLUMN_GROUPS, algVisibleColumnKeys } from "./algReportColumns.js";

export const CLASS_COLUMN_GROUPS = ALG_REPORT_COLUMN_GROUPS;

/** Shared row box of the class sheet and the Edit panel preview so interval rows line up. */
export const CLASS_SHEET_ROW_BOX = "h-7 py-0 leading-7";

function isClassDirectionSheet(sheet) {
  return sheet?.kind === "atr-class-direction";
}

/** FHWA keys of a class direction sheet, in column order. */
export function classSheetKeys(sheet) {
  return isClassDirectionSheet(sheet) ? sheet.columns.map((column) => column.label) : [];
}

/** Manual count of one class at one interval, or "" when the analyst counted nothing. */
export function manualClassCount(file, movement, classKey, index) {
  const raw = file?.manual_class_series?.[movement]?.[classKey]?.values?.[index];
  return raw == null || raw === "" ? "" : raw;
}

function percentText(numerator, denominator) {
  if (!denominator) return "";
  const percent = (numerator / denominator) * 100;
  if (!Number.isFinite(percent)) return "";
  const rounded = Math.round(percent * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

/** Difference / Manual, like Ingestify. A recorded 0 cannot divide, so that cell uses Algorithm. */
function classSheetPercentage(manual, algorithm) {
  const difference = algDifference(manual, algorithm);
  if (difference === "") return "";
  const fromManual = algPercentage(manual, algorithm);
  if (fromManual !== "") return fromManual;
  return percentText(difference, Number(algorithm));
}

function groupValue(groupId, algorithm, manual) {
  if (groupId === "manual") return manual;
  if (groupId === "difference") return algDifference(manual, algorithm);
  if (groupId === "percentage") return classSheetPercentage(manual, algorithm);
  return algorithm;
}

function groupColumns(sheet, filters, group) {
  const keys = classSheetKeys(sheet);
  const byKey = new Map(sheet.columns.map((column) => [column.label, column]));
  return algVisibleColumnKeys(filters, group.id, keys).map((label) => ({
    ...(group.id === "algorithm" ? byKey.get(label) : { label, editable: false }),
    group: group.id,
    groupLabel: group.label,
  }));
}

function signedMoved(change) {
  if (change > 0) return `+${change}`;
  if (change < 0) return `−${-change}`;
  return "0";
}

function previewRowValues(result, preview) {
  const empty = preview.adjust ? ["", ""] : ["", "", ""];
  if (!result) return empty;
  const incomplete = result.change === "";
  const change = typeof result.change === "number" ? result.change : 0;
  const basis = { before: result.basisBefore, after: result.basis, delta: incomplete ? 0 : change };
  if (preview.adjust) {
    return [basis, incomplete ? "" : signedMoved(change)];
  }
  const target = { before: result.targetBefore, after: result.target, delta: incomplete ? 0 : -change };
  const moved = incomplete ? "" : (change ? String(Math.abs(change)) : "0");
  return [basis, target, moved];
}

/** Header labels of the side-panel Edit preview. */
export function classPreviewHeaders(preview) {
  if (!preview) return [];
  if (preview.adjust) return [preview.basisClass || "---", "Counts changed"];
  return [
    `${preview.basisClass || "---"} −`,
    `${preview.targetClass || "---"} +`,
    "Counts moved",
  ];
}

/** Cell values of one preview row, aligned with classPreviewHeaders. */
export function classPreviewRow(preview, rowIndex) {
  if (!preview) return [];
  return previewRowValues(preview.rows[rowIndex], preview);
}

function sumOf(values) {
  return values.reduce((acc, value) => acc + (Number(value) || 0), 0);
}

/**
 * The sheet as the grid shows it: the four column groups, filtered by the Columns panel.
 * Algorithm Counts keep their edit refs. The other groups are calculated and locked.
 */
export function applyClassColumnView(sheet, filters = {}) {
  if (!isClassDirectionSheet(sheet)) return sheet;
  const columns = CLASS_COLUMN_GROUPS.flatMap((group) => groupColumns(sheet, filters, group));
  const indexByKey = new Map(sheet.columns.map((column, index) => [column.label, index]));
  const rows = sheet.rows.map((row, rowIndex) => {
    const values = columns.map((column) => {
      const algorithm = row.values[indexByKey.get(column.label)];
      const manual = manualClassCount(sheet.file, sheet.label, column.label, rowIndex);
      return groupValue(column.group, algorithm, manual);
    });
    const shown = values.filter((_, index) => columns[index].group === "algorithm");
    return { ...row, values, rowTotal: sumOf(shown) };
  });
  return { ...sheet, columns, rows };
}
