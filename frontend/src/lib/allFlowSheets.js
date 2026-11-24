/**
 * Spreadsheet model for the All Flow "Edit data" window.
 *
 * Every sheet looks like the template of its study:
 *   TMC        one sheet per vehicle type (Unit Type, Location, TIME, movements).
 *   ATR Volume one Totals sheet (editable).
 *   ATR Class  one sheet per direction (FHWA classes, editable) plus Totals (computed).
 * Sheets are plain data. The window renders them, turns a typed cell into edit-cache
 * changes with planCellEdit, and writes them out as CSV with sheetsToCsv.
 */

import { ALG_CLASS_KEYS } from "./algClassReportData.js";
import { atrEditLoc, tmcEditClassKey } from "./allFlowEditApply.js";
import { parseEditedCount } from "./allFlowEditPin.js";
import {
  cellCount,
  combinedProjectLoc,
  csvFromRows,
  fileMovements,
  orderedMovements,
} from "./allFlowExport.js";
import {
  detectFlowType,
  flowFileLocIndexes,
  isFlowCompareFile,
  isFlowCompareSkipType,
  normalizeClassificationTypeKey,
  toAtrLocIndex,
} from "./flowCompareCore.js";

function hasSeries(file) {
  return Boolean(file?.series && Object.keys(file.series).length);
}

function hasClassSeries(file) {
  return Boolean(file?.class_series && Object.keys(file.class_series).length);
}

/** Same types as the TMC Flow Type sidebar. Peds, Others, and skip types stay out. */
function isTmcSidebarTypeFile(file) {
  if (!hasSeries(file) || !isFlowCompareFile(file)) return false;
  const type = detectFlowType(file.file_name);
  return Boolean(type) && !isFlowCompareSkipType(type);
}

/**
 * Flow Type filter for the sheets: { tmcTypes, pedsOn, atrVolumeOn, atrClasses }.
 * With a filter only what is checked in the sidebar gets a sheet. Without one,
 * every sheet of the study stays (the export keeps the full deliverable).
 */
function tmcTypeChecked(file, filter) {
  if (!filter) return true;
  const key = tmcEditClassKey(file);
  return (filter.tmcTypes || []).some((type) => normalizeClassificationTypeKey(type) === key);
}

function isTmcSheetFile(file, filter) {
  if (!hasSeries(file)) return false;
  if (!isFlowCompareFile(file)) return Boolean(filter?.pedsOn);
  return isTmcSidebarTypeFile(file) && tmcTypeChecked(file, filter);
}

function atrClassChecked(filter, classKey) {
  return !filter || (filter.atrClasses || []).includes(classKey);
}

function atrFileHasSheets(file, filter) {
  if (!filter) return true;
  if (filter.atrVolumeOn) return true;
  if (!hasClassSeries(file)) return false;
  return presentClassKeys(file).some((classKey) => atrClassChecked(filter, classKey));
}

function upper(value) {
  return String(value || "").trim().toUpperCase();
}

function seriesKey(file, movement) {
  return Object.keys(file?.series || {}).find((key) => upper(key) === upper(movement)) || "";
}

/**
 * A class edit moves the volume series of the same interval by the same delta, so
 * Totals and the All Flow volume stay equal to the sum of the classes.
 */
export function volumeMirrorChanges(changes, atrFiles, includeZero = false) {
  const groups = new Map();
  for (const change of changes || []) {
    if (change.study !== "atr" || !change.classKey) continue;
    const key = `${change.loc}|${upper(change.movement)}|${change.interval}`;
    const group = groups.get(key) || { change, delta: 0 };
    group.delta += change.to - change.from;
    groups.set(key, group);
  }
  const out = [];
  for (const { change, delta } of groups.values()) {
    if (!delta && !includeZero) continue;
    const file = (atrFiles || []).find((item) => atrEditLoc(item) === change.loc && hasSeries(item));
    const name = seriesKey(file, change.movement);
    const position = file ? (file.intervals || []).indexOf(change.interval) : -1;
    const current = Number(file?.series?.[name]?.values?.[position]);
    if (!name || position < 0 || !Number.isFinite(current)) continue;
    out.push({
      study: "atr",
      loc: change.loc,
      interval: change.interval,
      movement: upper(change.movement),
      classKey: "",
      from: current,
      to: Math.max(0, current + delta),
    });
  }
  return out;
}

/** Interval labels that appear once. A repeated label cannot be addressed by the edit cache. */
function uniqueLabels(intervals) {
  const seen = new Map();
  for (const label of intervals) seen.set(label, (seen.get(label) || 0) + 1);
  return new Set([...seen].filter(([, count]) => count === 1).map(([label]) => label));
}

function sumOf(values) {
  return values.reduce((acc, value) => acc + value, 0);
}

function buildRows(file, valueAt, columnCount, withRowTotal) {
  const intervals = Array.isArray(file.intervals) ? file.intervals : [];
  const unique = uniqueLabels(intervals);
  return intervals.map((interval, index) => {
    const values = Array.from({ length: columnCount }, (_, column) => valueAt(column, index));
    return {
      interval,
      editable: unique.has(interval),
      values,
      ...(withRowTotal ? { rowTotal: sumOf(values) } : {}),
    };
  });
}

function columnSums(rows, columnCount) {
  return Array.from({ length: columnCount }, (_, column) => sumOf(rows.map((row) => row.values[column])));
}

function tmcSheet(file) {
  const loc = flowFileLocIndexes(file.file_name)[0];
  const unitType = detectFlowType(file.file_name) || "Other";
  const movements = fileMovements(file);
  const classKey = tmcEditClassKey(file);
  return {
    id: `tmc|${loc}|${file.file_name}`,
    kind: "tmc",
    label: unitType,
    loc,
    file,
    meta: [["Unit Type:", unitType], ["Location:", loc]],
    csvPrefix: [],
    timeHeader: "TIME",
    columns: movements.map((movement) => ({
      label: movement,
      editable: true,
      ref: { study: "tmc", loc, movement: upper(movement), classKey },
    })),
    rows: buildRows(file, (column, index) => (
      cellCount(file.series?.[movements[column]]?.values, index)
    ), movements.length, false),
    summary: null,
    rowTotalHeader: "",
  };
}

function atrBase(file, projectId) {
  const loc = atrEditLoc(file);
  return {
    loc,
    file,
    meta: [["Project ID & Loc", combinedProjectLoc(projectId, file)]],
    timeHeader: "TIME",
  };
}

/** ATR Totals sheet. Editable only for a volume study. A class study computes it. */
function atrTotalsSheet(file, projectId, classStudy) {
  const base = atrBase(file, projectId);
  const movements = classStudy ? orderedMovements(Object.keys(file.class_series)) : fileMovements(file);
  const classTotal = (movement, index) => sumOf(ALG_CLASS_KEYS.map((key) => (
    cellCount(file.class_series?.[movement]?.[key]?.values, index)
  )));
  const rows = buildRows(file, (column, index) => {
    const movement = movements[column];
    return file.series?.[movement] ? cellCount(file.series[movement].values, index) : classTotal(movement, index);
  }, movements.length, false);
  return {
    ...base,
    id: `atr|${base.loc}|totals`,
    kind: classStudy ? "atr-class-totals" : "atr-volume",
    label: "Totals",
    csvPrefix: classStudy ? [["Sheet", "Totals"]] : [],
    columns: movements.map((movement) => ({
      label: movement,
      editable: !classStudy,
      ref: { study: "atr", loc: base.loc, movement: upper(movement), classKey: "" },
    })),
    rows,
    summary: columnSums(rows, movements.length),
    rowTotalHeader: "",
  };
}

function presentClassKeys(file) {
  const present = new Set();
  for (const byClass of Object.values(file.class_series || {})) {
    for (const key of Object.keys(byClass || {})) present.add(key);
  }
  const ordered = ALG_CLASS_KEYS.filter((key) => present.has(key));
  return ordered.length ? ordered : ALG_CLASS_KEYS;
}

function atrDirectionSheet(file, projectId, movement, classKeys) {
  const base = atrBase(file, projectId);
  return {
    ...base,
    id: `atr|${base.loc}|${movement}`,
    kind: "atr-class-direction",
    label: movement,
    csvPrefix: [["Sheet", movement]],
    columns: classKeys.map((classKey) => ({
      label: classKey,
      editable: Boolean(file.class_series?.[movement]?.[classKey]),
      ref: { study: "atr", loc: base.loc, movement: upper(movement), classKey },
    })),
    rows: buildRows(file, (column, index) => (
      cellCount(file.class_series?.[movement]?.[classKeys[column]]?.values, index)
    ), classKeys.length, true),
    summary: null,
    rowTotalHeader: "Total",
  };
}

function atrSheets(file, projectId, filter) {
  if (!hasClassSeries(file)) return [atrTotalsSheet(file, projectId, false)];
  if (filter?.atrVolumeOn) return [atrTotalsSheet(file, projectId, true)];
  const classKeys = presentClassKeys(file).filter((classKey) => atrClassChecked(filter, classKey));
  const directions = orderedMovements(Object.keys(file.class_series))
    .map((movement) => atrDirectionSheet(file, projectId, movement, classKeys));
  // Totals sums every class, so a class pick shows only its own direction sheets.
  return filter ? directions : [...directions, atrTotalsSheet(file, projectId, true)];
}

function withDistinctLabels(sheets) {
  const seen = new Map();
  return sheets.map((sheet) => {
    const count = (seen.get(sheet.label) || 0) + 1;
    seen.set(sheet.label, count);
    return count > 1 ? { ...sheet, label: `${sheet.label} (${count})` } : sheet;
  });
}

function byLocKey(a, b) {
  return a.key.localeCompare(b.key, undefined, { numeric: true });
}

/** One entry per location of this study, on any loc set. */
export function sheetLocations({ atrStudy = false, tmcFiles, atrFiles, flowFilter = null } = {}) {
  const seen = new Map();
  if (atrStudy) {
    for (const file of Array.isArray(atrFiles) ? atrFiles : []) {
      const key = atrEditLoc(file);
      if (!hasSeries(file) || !key || seen.has(key) || !atrFileHasSheets(file, flowFilter)) continue;
      // UI shows a001 so an ATR overlay is not confused with TMC 001. The ALG
      // location_id in the sheet header (and the DB) stays 001.
      seen.set(key, { key, label: toAtrLocIndex(key) || key });
    }
  } else {
    for (const file of Array.isArray(tmcFiles) ? tmcFiles : []) {
      const key = flowFileLocIndexes(file?.file_name)[0];
      if (!isTmcSheetFile(file, flowFilter) || !key || seen.has(key)) continue;
      seen.set(key, { key, label: key });
    }
  }
  return [...seen.values()].sort(byLocKey);
}

/** The sheets of one location, in tab order. */
export function sheetsForLocation({
  atrStudy = false,
  tmcFiles,
  atrFiles,
  projectId,
  locKey,
  flowFilter = null,
} = {}) {
  if (atrStudy) {
    const files = (Array.isArray(atrFiles) ? atrFiles : [])
      .filter((file) => hasSeries(file) && atrEditLoc(file) === locKey && atrFileHasSheets(file, flowFilter));
    return files.flatMap((file) => atrSheets(file, projectId, flowFilter));
  }
  const files = (Array.isArray(tmcFiles) ? tmcFiles : [])
    .filter((file) => isTmcSheetFile(file, flowFilter) && flowFileLocIndexes(file.file_name)[0] === locKey);
  return withDistinctLabels(files.map(tmcSheet).sort((a, b) => a.label.localeCompare(b.label)));
}

export function allSheets(args = {}) {
  return sheetLocations(args).flatMap((location) => sheetsForLocation({ ...args, locKey: location.key }));
}

/** Edit-cache changes for one typed cell. Empty when the text is not a whole count or nothing changed. */
export function planCellEdit({ sheet, rowIndex, colIndex, raw }) {
  const column = sheet?.columns?.[colIndex];
  const row = sheet?.rows?.[rowIndex];
  if (!column?.editable || !row?.editable) return [];
  const to = parseEditedCount(raw);
  const from = row.values[colIndex];
  if (to == null || to === from) return [];
  const change = { ...column.ref, interval: row.interval, from, to };
  return [change, ...volumeMirrorChanges([change], [sheet.file])];
}

function sheetCsvRows(sheet) {
  const header = [sheet.timeHeader, ...sheet.columns.map((column) => column.label)];
  if (sheet.rowTotalHeader) header.push(sheet.rowTotalHeader);
  const rows = sheet.rows.map((row) => [
    row.interval,
    ...row.values,
    ...(sheet.rowTotalHeader ? [row.rowTotal] : []),
  ]);
  if (sheet.summary) rows.push(["Total", ...sheet.summary]);
  return [...sheet.csvPrefix, ...sheet.meta, header, ...rows];
}

export function sheetCsv(sheet) {
  return csvFromRows(sheetCsvRows(sheet));
}

/** Every sheet as its own template block, blank line between blocks. */
export function sheetsToCsv(sheets) {
  return (sheets || []).map(sheetCsv).join("\n\n");
}
