/**
 * Load an All Flow version CSV or ALG xlsx into edit-cache changes.
 * Matching cells only: loc, interval, movement, and class that exist on the
 * open files. Values that already match the raw count are skipped.
 */

import * as XLSX from "xlsx";
import { ALG_CLASS_KEYS } from "./algClassReportData.js";
import { atrEditLoc, tmcEditClassKey } from "./allFlowEditApply.js";
import { parseEditedCount } from "./allFlowEditPin.js";
import { atrExportLocationId } from "./allFlowExport.js";
import { volumeMirrorChanges } from "./allFlowSheets.js";
import {
  flowFileLocIndexes,
  intervalMinutes,
  normalizeClassificationTypeKey,
  normalizeLocIndex,
} from "./flowCompareCore.js";

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  const source = String(text || "").replace(/^\uFEFF/, "");
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
      continue;
    }
    if (char === ",") {
      row.push(cell);
      cell = "";
      continue;
    }
    if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      continue;
    }
    if (char !== "\r") cell += char;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function headerLabel(cell) {
  return String(cell || "").replace(/:$/, "").trim().toLowerCase();
}

function isTimeHeader(row) {
  return headerLabel(row?.[0]) === "time";
}

function isTotalRow(row) {
  return headerLabel(row?.[0]) === "total";
}

function locFromCombinedId(value) {
  const text = String(value || "").trim();
  const match = text.match(/-([Aa]?\d+)$/);
  if (!match) return "";
  return /^a/i.test(match[1]) ? match[1].toLowerCase() : normalizeLocIndex(match[1]);
}

/** Location cell may be 001 or the combined project-loc id from the original CSV. */
function tmcLocFromMeta(meta) {
  return locFromCombinedId(meta.location) || locFromCombinedId(meta.combined) || normalizeLocIndex(meta.location);
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

function dateToIntervalLabel(date) {
  return `${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear()} ${date.getHours()}:${pad2(date.getMinutes())}`;
}

function excelSerialToLabel(serial) {
  const parsed = XLSX.SSF.parse_date_code(serial);
  if (!parsed) return String(serial);
  if (parsed.y && parsed.y > 1900) {
    return `${parsed.m}/${parsed.d}/${parsed.y} ${parsed.H}:${pad2(parsed.M)}`;
  }
  return `${parsed.H}:${pad2(parsed.M)}`;
}

export function importTimeCell(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return dateToIntervalLabel(value);
  if (typeof value === "number" && Number.isFinite(value) && !Number.isInteger(value)) {
    return excelSerialToLabel(value);
  }
  if (typeof value === "number" && Number.isFinite(value) && value > 20000 && value < 80000) {
    return excelSerialToLabel(value);
  }
  return String(value ?? "").trim();
}

function clockMinutes(text) {
  // Excel re-saves 7:00 as 7:00:00, sometimes with AM/PM.
  const normalized = String(text || "").replace(/(\d{1,2}:\d{2}):\d{2}\b/g, "$1");
  const direct = intervalMinutes(normalized);
  if (direct != null) return direct;
  const match = normalized.trim().match(/(\d{1,2}):(\d{2})\s*(AM|PM)\b/i);
  if (!match) return null;
  let hours = Number(match[1]) % 12;
  if (/pm/i.test(match[3])) hours += 12;
  return hours * 60 + Number(match[2]);
}

function datePart(text) {
  const match = String(text || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (!match) return "";
  const year = match[3].length === 2 ? `20${match[3]}` : match[3];
  return `${Number(match[1])}/${Number(match[2])}/${Number(year)}`;
}

function matchInterval(labels, csvTime) {
  const text = String(csvTime || "").trim();
  if (!text) return "";
  if (labels.includes(text)) return text;
  const minutes = clockMinutes(text);
  if (minutes == null) return text;
  const sameClock = labels.filter((label) => clockMinutes(label) === minutes);
  if (sameClock.length === 1) return sameClock[0];
  const dateKey = datePart(text);
  if (dateKey) {
    const sameDate = sameClock.filter((label) => datePart(label) === dateKey);
    if (sameDate.length) return sameDate[0];
  }
  return sameClock[0] || text;
}

function seriesValue(file, movement, interval, classKey) {
  const labels = Array.isArray(file?.intervals) ? file.intervals : [];
  const index = labels.indexOf(interval);
  if (index < 0) return null;
  if (classKey && ALG_CLASS_KEYS.includes(classKey)) {
    const value = file?.class_series?.[movement]?.[classKey]?.values?.[index];
    return Number.isFinite(Number(value)) ? Number(value) : null;
  }
  const value = file?.series?.[movement]?.values?.[index];
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

function tmcFileFor(files, loc, unitType) {
  const key = normalizeClassificationTypeKey(unitType);
  const matches = (Array.isArray(files) ? files : []).filter((file) => (
    flowFileLocIndexes(file?.file_name).includes(loc)
  ));
  if (!matches.length) return null;
  if (!key) return matches[0];
  return matches.find((file) => tmcEditClassKey(file) === key) || null;
}

function atrFileFor(files, locationId) {
  const loc = String(locationId || "").trim().toLowerCase();
  const padded = normalizeLocIndex(locationId);
  return (Array.isArray(files) ? files : []).find((file) => {
    const exportId = String(atrExportLocationId(file) || "").trim().toLowerCase();
    const pin = atrEditLoc(file);
    return exportId === loc || exportId === padded.toLowerCase() || pin === loc || pin === `a${padded}`.toLowerCase();
  }) || null;
}

function pushChange(changes, entry) {
  if (!entry.file || !entry.interval || !entry.movement) return;
  const from = seriesValue(entry.file, entry.movement, entry.interval, entry.classKey);
  const to = parseEditedCount(entry.value);
  if (from == null || to == null) return;
  changes.push({
    study: entry.study,
    loc: entry.loc,
    interval: entry.interval,
    movement: entry.movement,
    classKey: entry.classKey || "",
    from,
    to,
  });
}

function readBlockMeta(rows, start) {
  const meta = { unitType: "", location: "", sheet: "", combined: "" };
  let index = start;
  while (index < rows.length && !isTimeHeader(rows[index])) {
    const row = rows[index];
    const label = headerLabel(row?.[0]);
    const value = String(row?.[1] ?? "").trim();
    if (label === "unit type") meta.unitType = value;
    else if (label === "location") meta.location = value;
    else if (label === "sheet") meta.sheet = value;
    else if (label === "project id & loc") meta.combined = value;
    else if (label === "file") meta.fileName = value;
    index += 1;
  }
  return { meta, headerIndex: index };
}

function parseCountBlock(rows, start, files, study) {
  const { meta, headerIndex } = readBlockMeta(rows, start);
  if (headerIndex >= rows.length || !isTimeHeader(rows[headerIndex])) {
    return { changes: [], next: start + 1 };
  }
  const header = rows[headerIndex];
  const columns = header.slice(1).map((cell) => String(cell || "").trim().toUpperCase());
  const changes = [];
  let index = headerIndex + 1;
  const tmcLoc = tmcLocFromMeta(meta);
  const atrLocation = locFromCombinedId(meta.combined) || meta.location;
  const tmcFile = study === "tmc" ? tmcFileFor(files.tmcFiles, tmcLoc, meta.unitType) : null;
  const atrFile = study === "atr" ? atrFileFor(files.atrFiles, atrLocation) : null;
  const file = tmcFile || atrFile;
  const loc = tmcFile
    ? (flowFileLocIndexes(tmcFile.file_name)[0] || tmcLoc)
    : (atrFile ? atrEditLoc(atrFile) : "");
  const labels = Array.isArray(file?.intervals) ? file.intervals : [];
  const sheet = String(meta.sheet || "").trim().toUpperCase();
  const classSheet = study === "atr" && sheet && sheet !== "TOTALS";
  // A class study computes Totals from the classes. The class sheets carry the edit.
  const computedTotals = study === "atr" && sheet === "TOTALS" && Boolean(file?.class_series && Object.keys(file.class_series).length);

  while (index < rows.length) {
    const row = rows[index];
    if (!row.length || row.every((cell) => String(cell || "").trim() === "")) break;
    if (isTimeHeader(row) || headerLabel(row[0]) === "unit type" || headerLabel(row[0]) === "sheet"
      || headerLabel(row[0]) === "project id & loc") break;
    if (isTotalRow(row) || computedTotals) {
      index += 1;
      continue;
    }
    const interval = matchInterval(labels, importTimeCell(row[0]));
    columns.forEach((column, position) => {
      if (!column || column === "TOTAL") return;
      const raw = row[position + 1];
      if (raw == null || String(raw).trim() === "") return;
      if (classSheet) {
        if (!ALG_CLASS_KEYS.includes(column)) return;
        pushChange(changes, {
          study: "atr",
          loc,
          file,
          interval,
          movement: sheet,
          classKey: column,
          value: raw,
        });
        return;
      }
      const movement = column;
      pushChange(changes, {
        study,
        loc,
        file,
        interval,
        movement,
        classKey: study === "tmc" ? tmcEditClassKey(file) : "",
        value: raw,
      });
    });
    index += 1;
  }
  return { changes, next: index };
}

function blockStudy(rows, start) {
  for (let index = start; index < rows.length; index += 1) {
    const label = headerLabel(rows[index]?.[0]);
    if (label === "unit type" || label === "location") return "tmc";
    if (label === "project id & loc" || label === "sheet") return "atr";
    if (isTimeHeader(rows[index])) break;
  }
  return "";
}

export function editsFromAllFlowRows(rows, files = {}, options = {}) {
  const matches = [];
  let index = 0;
  const table = Array.isArray(rows) ? rows : [];
  while (index < table.length) {
    const row = table[index];
    if (!row?.length || row.every((cell) => String(cell || "").trim() === "")) {
      index += 1;
      continue;
    }
    const study = blockStudy(table, index);
    if (!study) {
      index += 1;
      continue;
    }
    const parsed = parseCountBlock(table, index, files, study);
    matches.push(...parsed.changes);
    index = Math.max(parsed.next, index + 1);
  }
  const all = [...matches, ...volumeMirrorChanges(matches, files.atrFiles, options.includeUnchanged)];
  if (options.includeUnchanged) return all;
  return all.filter((change) => change.to !== change.from);
}

/**
 * @param {string} text Version CSV (TMC template, ATR Volume, or ATR Class).
 * @param {{ tmcFiles?: object[], atrFiles?: object[] }} files Open All Flow files (raw, before session edits).
 * @returns {{study:string, loc:string, interval:string, movement:string, classKey?:string, from:number, to:number}[]}
 */
export function editsFromAllFlowCsv(text, files = {}, options = {}) {
  return editsFromAllFlowRows(parseCsvRows(text), files, options);
}

function rowsForWorkbookSheet(rows, name) {
  const first = headerLabel(rows?.[0]?.[0]);
  // TMC already names the block with Unit Type. Prefixing Sheet would make it look like ATR.
  if (first === "sheet" || first === "unit type" || first === "location") return rows;
  return [["Sheet", name], ...rows];
}

export function editsFromAllFlowWorkbook(workbook, files = {}, options = {}) {
  const changes = [];
  const names = workbook?.SheetNames || [];
  for (const name of names) {
    const sheet = workbook.Sheets?.[name];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: "" });
    if (!rows.length) continue;
    changes.push(...editsFromAllFlowRows(rowsForWorkbookSheet(rows, name), files, options));
  }
  return changes;
}

async function readUploadText(file) {
  if (typeof file?.text === "function") return file.text();
  const buffer = await file.arrayBuffer();
  return new TextDecoder().decode(buffer);
}

export async function editsFromAllFlowUpload(file, files = {}, options = {}) {
  const name = String(file?.name || "");
  if (/\.xlsx?$/i.test(name)) {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: "array", cellDates: true });
    return editsFromAllFlowWorkbook(workbook, files, options);
  }
  const text = await readUploadText(file);
  return editsFromAllFlowCsv(text, files, options);
}

const IMPORT_MESSAGES = {
  notCsv: "Import failed. That is not a CSV file. Choose a CSV exported from Edit data.",
  empty: "Import failed. That CSV file is empty.",
  corrupted: "Import failed. That CSV file is corrupted and could not be read.",
  template: "Import failed. That CSV does not match the Edit data export template. Export from Edit data, change the counts, then import it.",
  invalidCounts: "Import failed. Counts must be whole numbers, the same as Edit data. Remove decimals, letters, and other characters, then import again.",
};

function isBlankTable(rows) {
  return rows.every((row) => row.every((cell) => String(cell || "").trim() === ""));
}

/** Binary bytes, a broken character, or a quote that never closes. */
function csvIsCorrupted(text) {
  if (/[\u0000\uFFFD]/.test(text)) return true;
  return (text.match(/"/g) || []).length % 2 === 1;
}

/** A count block names its location or sheet, then reaches a Time header row. */
function hasCountBlock(rows) {
  for (let index = 0; index < rows.length; index += 1) {
    if (!blockStudy(rows, index)) continue;
    if (readBlockMeta(rows, index).headerIndex < rows.length) return true;
  }
  return false;
}

function isBlankRow(row) {
  return !row?.length || row.every((cell) => String(cell || "").trim() === "");
}

function isNewCountBlockRow(row) {
  const label = headerLabel(row?.[0]);
  return isTimeHeader(row) || label === "unit type" || label === "sheet" || label === "project id & loc";
}

/** True when a count cell is not a whole number (decimals, letters, signs, …). Empty is skip, not invalid. */
function countCellIsInvalid(raw) {
  const text = String(raw ?? "").trim();
  return Boolean(text) && parseEditedCount(text) == null;
}

/** Same whole-number rule as Edit data, on every count cell under a Time header. */
function csvHasInvalidCounts(rows) {
  const table = Array.isArray(rows) ? rows : [];
  let index = 0;
  while (index < table.length) {
    if (isBlankRow(table[index]) || !blockStudy(table, index)) {
      index += 1;
      continue;
    }
    const { headerIndex } = readBlockMeta(table, index);
    if (headerIndex >= table.length || !isTimeHeader(table[headerIndex])) {
      index += 1;
      continue;
    }
    const columns = table[headerIndex].slice(1);
    index = headerIndex + 1;
    while (index < table.length) {
      const row = table[index];
      if (isBlankRow(row) || isNewCountBlockRow(row)) break;
      for (let position = 0; position < columns.length; position += 1) {
        if (countCellIsInvalid(row[position + 1])) return true;
      }
      index += 1;
    }
  }
  return false;
}

/** Message for a CSV that cannot be imported, or "" when it can be read. */
export function csvImportProblem(text) {
  const source = String(text ?? "");
  if (csvIsCorrupted(source)) return IMPORT_MESSAGES.corrupted;
  const rows = parseCsvRows(source);
  if (isBlankTable(rows)) return IMPORT_MESSAGES.empty;
  if (!hasCountBlock(rows)) return IMPORT_MESSAGES.template;
  if (csvHasInvalidCounts(rows)) return IMPORT_MESSAGES.invalidCounts;
  return "";
}

/**
 * Read an upload for the UI. Returns the changes plus the message to show, so the
 * spreadsheet and the main map Import report the same way.
 * @returns {Promise<{ ok: boolean, text: string, changes?: object[] }>}
 */
export async function importResultFromFile(file, files = {}) {
  const name = String(file?.name || "");
  if (!/\.csv$/i.test(name)) {
    return { ok: false, text: IMPORT_MESSAGES.notCsv };
  }
  try {
    const text = await readUploadText(file);
    const problem = csvImportProblem(text);
    if (problem) return { ok: false, text: problem };
    const changes = editsFromAllFlowCsv(text, files, { includeUnchanged: true });
    if (!changes.length) {
      return { ok: false, text: "Import failed. No matching counts in that file for this study." };
    }
    return {
      ok: true,
      changes,
      text: `Import succeeded. ${changes.length} matching count${changes.length === 1 ? "" : "s"} applied.`,
    };
  } catch {
    return { ok: false, text: "Import failed. Could not read that file." };
  }
}
