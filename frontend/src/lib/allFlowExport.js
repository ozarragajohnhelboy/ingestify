/**
 * All Flow Export templates. TMC matches the uploaded count CSV.
 * ATR Volume is an xlsx Totals sheet; ATR Class is one sheet per direction
 * plus Totals. Named with the Location ID the user saved.
 */

import * as XLSX from "xlsx";
import { ALG_CLASS_KEYS } from "./algClassReportData.js";
import { atrClassKeysForFiles } from "./atrClassGroups.js";
import {
  detectFlowType,
  flowFileLocIndexes,
} from "./flowCompareCore.js";

const MOVEMENT_ORDER = [
  "NL", "NT", "NR", "NU",
  "SL", "ST", "SR", "SU",
  "EL", "ET", "ER", "EU",
  "WL", "WT", "WR", "WU",
];

export const ATR_EXPORT_LABELS = { volume: "Volume", class: "Class" };

/** ALG report kinds this ATR study can export. */
export function atrExportKinds(atrFiles) {
  const classStudy = atrClassKeysForFiles(atrFiles).length > 0;
  return classStudy ? ["volume", "class"] : ["volume"];
}

function hasFiles(files) {
  return Array.isArray(files) && files.length > 0;
}

/**
 * Sources the Export menu can offer. ATR study lists ATR first; TMC study lists TMC first.
 * Overlay of the other study adds the second choice.
 */
export function allFlowExportSources({ atrStudy = false, tmcFiles, atrFiles } = {}) {
  const atr = hasFiles(atrFiles);
  const tmc = hasFiles(tmcFiles);
  if (atrStudy) {
    return [...(atr ? ["atr"] : []), ...(tmc ? ["tmc"] : [])];
  }
  return [...(tmc ? ["tmc"] : []), ...(atr ? ["atr"] : [])];
}

/** Location ID written on the ALG report (001), not only the ATR pin code (a001). */
export function atrExportLocationId(file) {
  const stored = String(file?.location_id || "").trim();
  if (stored) return stored;
  const loc = String(file?.loc_index || "").trim();
  const prefixed = loc.match(/^a0*(\d+)$/i);
  if (prefixed) return prefixed[1].padStart(3, "0");
  return loc;
}

/** One export target per location, on any loc set. */
export function atrExportTargets(files, projectId) {
  const pid = String(projectId || "").trim();
  const seen = new Set();
  const out = [];
  for (const file of Array.isArray(files) ? files : []) {
    const locationId = atrExportLocationId(file);
    if (!locationId || seen.has(locationId.toLowerCase())) continue;
    seen.add(locationId.toLowerCase());
    out.push({
      projectId: pid,
      locationId,
      runTransId: file?.trans_id || null,
    });
  }
  return out;
}

/** Browser download name that always ends in .csv. */
export function csvDownloadName(raw) {
  const base = String(raw || "all-flow.csv").replace(/\\/g, "/").split("/").pop();
  const stem = base
    .replace(/\.[^.]+$/i, "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim() || "all-flow";
  return `${stem}.csv`;
}

export function xlsxDownloadName(raw) {
  return csvDownloadName(raw).replace(/\.csv$/i, ".xlsx");
}

export function csvEscape(value) {
  const text = String(value ?? "");
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function csvFromRows(rows) {
  return rows.map((row) => row.map(csvEscape).join(",")).join("\n");
}

export function orderedMovements(present) {
  const set = new Set(
    [...(present || [])].map((movement) => String(movement || "").trim().toUpperCase()).filter(Boolean),
  );
  const extras = [...set].filter((movement) => !MOVEMENT_ORDER.includes(movement)).sort();
  return [...MOVEMENT_ORDER.filter((movement) => set.has(movement)), ...extras];
}

export function fileMovements(file) {
  if (Array.isArray(file?.movements) && file.movements.length) return orderedMovements(file.movements);
  return orderedMovements(Object.keys(file?.series || {}));
}

export function cellCount(values, index) {
  const value = values?.[index];
  if (value == null || value === "") return 0;
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function hasSeries(file) {
  return Boolean(file?.series && Object.keys(file.series).length);
}

export function combinedProjectLoc(projectId, file) {
  const pid = String(projectId || "").trim();
  const locationId = atrExportLocationId(file);
  if (pid && locationId) return `${pid}-${locationId}`;
  return pid || locationId || "ATR";
}

function tmcUnitType(file) {
  return detectFlowType(file?.file_name) || "";
}

function tmcLocation(file) {
  return flowFileLocIndexes(file?.file_name)[0] || "";
}

/** One TMC count CSV: Unit Type, Location, TIME, movements. */
export function tmcFileCsv(file) {
  if (!hasSeries(file)) return "";
  const movements = fileMovements(file);
  const intervals = Array.isArray(file.intervals) ? file.intervals : [];
  const rows = [
    ["Unit Type:", tmcUnitType(file)],
    ["Location:", tmcLocation(file)],
    ["TIME", ...movements],
  ];
  for (let index = 0; index < intervals.length; index += 1) {
    rows.push([
      intervals[index],
      ...movements.map((movement) => cellCount(file.series?.[movement]?.values, index)),
    ]);
  }
  return csvFromRows(rows);
}

export function tmcCsvBasename(file) {
  const name = String(file?.file_name || file?.object_name || "tmc.csv").replace(/\\/g, "/").split("/").pop();
  return csvDownloadName(name || "tmc.csv");
}

/** Stack every TMC file as its own template block, blank line between files. */
export function tmcFilesCsv(files) {
  return (Array.isArray(files) ? files : []).map(tmcFileCsv).filter(Boolean).join("\n\n");
}

export function tmcExportGroups(files) {
  const byType = new Map();
  for (const file of Array.isArray(files) ? files : []) {
    if (!hasSeries(file)) continue;
    const label = tmcUnitType(file) || "Other";
    if (!byType.has(label)) byType.set(label, []);
    byType.get(label).push(file);
  }
  return [...byType.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([label, grouped]) => ({ label, file_count: grouped.length, files: grouped }));
}

export function selectedTmcExportFiles(groups, selectedLabels, allSelected) {
  if (allSelected) return groups.flatMap((group) => group.files);
  const want = new Set(selectedLabels || []);
  return groups.filter((group) => want.has(group.label)).flatMap((group) => group.files);
}

export function tmcExportDownloadName(projectId, groups, selectedLabels, allSelected) {
  const project = String(projectId || "").trim() || "BT";
  if (allSelected) return csvDownloadName(`${project} All Export`);
  const labels = groups.filter((group) => selectedLabels?.has(group.label)).map((group) => group.label);
  if (labels.length === 1) return csvDownloadName(`${project} ${labels[0]} Export`);
  if (labels.length && labels.length <= 3) return csvDownloadName(`${project} ${labels.join(" + ")} Export`);
  if (labels.length) return csvDownloadName(`${project} ${labels.length} types Export`);
  return csvDownloadName(`${project} TMC Export`);
}

export function atrVolumeRows(file, projectId) {
  if (!hasSeries(file)) return [];
  const movements = fileMovements(file);
  const intervals = Array.isArray(file.intervals) ? file.intervals : [];
  const totals = Object.fromEntries(movements.map((movement) => [movement, 0]));
  const rows = [
    ["Project ID & Loc", combinedProjectLoc(projectId, file)],
    ["TIME", ...movements],
  ];
  for (let index = 0; index < intervals.length; index += 1) {
    const values = movements.map((movement) => cellCount(file.series?.[movement]?.values, index));
    values.forEach((value, position) => {
      totals[movements[position]] += value;
    });
    rows.push([intervals[index], ...values]);
  }
  rows.push(["Total", ...movements.map((movement) => totals[movement])]);
  return rows;
}

/** ALG Volume Totals sheet as CSV. */
export function atrVolumeCsv(file, projectId) {
  const rows = atrVolumeRows(file, projectId);
  return rows.length ? csvFromRows(rows) : "";
}

function classMovements(file) {
  const fromClass = Object.keys(file?.class_series || {});
  if (fromClass.length) return orderedMovements(fromClass);
  return fileMovements(file);
}

function classCount(file, movement, classKey, index) {
  return cellCount(file?.class_series?.[movement]?.[classKey]?.values, index);
}

function classRowTotal(file, movement, index) {
  return ALG_CLASS_KEYS.reduce((sum, classKey) => sum + classCount(file, movement, classKey, index), 0);
}

function volumeOrClassTotal(file, movement, index) {
  if (file?.series?.[movement]) return cellCount(file.series[movement].values, index);
  return classRowTotal(file, movement, index);
}

function atrClassMovementRows(file, projectId, movement) {
  const intervals = Array.isArray(file.intervals) ? file.intervals : [];
  const rows = [
    ["Project ID & Loc", combinedProjectLoc(projectId, file)],
    ["TIME", ...ALG_CLASS_KEYS, "Total"],
  ];
  for (let index = 0; index < intervals.length; index += 1) {
    const values = ALG_CLASS_KEYS.map((classKey) => classCount(file, movement, classKey, index));
    rows.push([intervals[index], ...values, classRowTotal(file, movement, index)]);
  }
  return rows;
}

function atrClassTotalsRows(file, projectId) {
  const movements = classMovements(file);
  const intervals = Array.isArray(file.intervals) ? file.intervals : [];
  const totals = Object.fromEntries(movements.map((movement) => [movement, 0]));
  const rows = [
    ["Project ID & Loc", combinedProjectLoc(projectId, file)],
    ["TIME", ...movements],
  ];
  for (let index = 0; index < intervals.length; index += 1) {
    const values = movements.map((movement) => volumeOrClassTotal(file, movement, index));
    values.forEach((value, position) => {
      totals[movements[position]] += value;
    });
    rows.push([intervals[index], ...values]);
  }
  rows.push(["Total", ...movements.map((movement) => totals[movement])]);
  return rows;
}

/** ALG Class movement sheets plus Totals, stacked in one CSV. */
export function atrClassCsv(file, projectId) {
  if (!file?.class_series || !Object.keys(file.class_series).length) return "";
  const movements = classMovements(file);
  const blocks = movements.map((movement) => (
    csvFromRows([["Sheet", movement], ...atrClassMovementRows(file, projectId, movement)])
  ));
  blocks.push(csvFromRows([["Sheet", "Totals"], ...atrClassTotalsRows(file, projectId)]));
  return blocks.join("\n\n");
}

function sheetFromRows(rows) {
  return XLSX.utils.aoa_to_sheet(rows);
}

/** ALG Volume workbook: one Totals sheet. */
export function atrVolumeWorkbook(file, projectId) {
  const rows = atrVolumeRows(file, projectId);
  if (!rows.length) return null;
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheetFromRows(rows), "Totals");
  return wb;
}

/** ALG Class workbook: one sheet per direction plus Totals. */
export function atrClassWorkbook(file, projectId) {
  if (!file?.class_series || !Object.keys(file.class_series).length) return null;
  const wb = XLSX.utils.book_new();
  for (const movement of classMovements(file)) {
    XLSX.utils.book_append_sheet(
      wb,
      sheetFromRows(atrClassMovementRows(file, projectId, movement)),
      movement.slice(0, 31),
    );
  }
  XLSX.utils.book_append_sheet(wb, sheetFromRows(atrClassTotalsRows(file, projectId)), "Totals");
  return wb;
}

export function downloadWorkbook(filename, workbook) {
  if (!workbook) return "";
  const name = xlsxDownloadName(filename);
  XLSX.writeFile(workbook, name);
  return name;
}

export function atrVolumeFilename(projectId, file) {
  return xlsxDownloadName(`${combinedProjectLoc(projectId, file)} Volume`);
}

export function atrClassFilename(projectId, file) {
  return xlsxDownloadName(`${combinedProjectLoc(projectId, file)} Class`);
}
