/**
 * Day-folder scope for a project-folder upload (Day 1, Day 2 CSV, …).
 *
 * The Days picker is shown only when the upload has two or more day folders
 * and at least one CSV basename appears in more than one of those folders.
 * Selected days then decide which files All Flow / BT analytics display.
 */

import { isDayFolderSegment } from "./uploadClassification.js";
import { logicalUploadFileName, uploadedAtEpoch } from "./uploadHistory.js";
import { parseBtIntervalMs } from "./analyticsIntervalFilter.js";
import {
  detectFlowType,
  flowFileLocIndexes,
  normalizeClassificationTypeKey,
} from "./flowCompareCore.js";

const STORAGE_PREFIX = "ingestify.uploadDayScope:";
/** All Flow days are count dates, so they do not reuse a saved folder selection. */
export const COUNT_DAY_STORAGE_PREFIX = "ingestify.countDayScope:";
/** ATR count dates stay on their own key so a TMC KMZ overlay cannot overwrite them. */
export const ATR_COUNT_DAY_STORAGE_PREFIX = "ingestify.countDayScope:atr:";

function pathParts(file) {
  const raw = String(file?.object_name || file?.file_name || "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
  return raw.split("/").filter(Boolean);
}

function fileBaseName(file) {
  const parts = pathParts(file);
  return parts[parts.length - 1] || String(file?.file_name || "");
}

/** Logical CSV basename (path + GCS append stripped) for same-name collision. */
export function logicalCsvBaseName(file) {
  return logicalUploadFileName(fileBaseName(file)).toLowerCase();
}

/** Innermost Day N folder on the object path, or "" if the file is not under one. */
export function fileUploadDayFolder(file) {
  const parts = pathParts(file);
  let found = "";
  for (const part of parts.slice(0, -1)) {
    if (isDayFolderSegment(part)) found = part;
  }
  return found;
}

/** "Day 1 CSV" → "Day 1" for the picker label; unknown folders stay as-is. */
export function formatUploadDayLabel(folder) {
  const text = String(folder || "").trim();
  const match =
    text.match(/day\s*(\d+)/i)
    || text.match(/^day(\d+)/i)
    || text.match(/^day[-_\s]+(\d+)/i);
  return match ? `Day ${match[1]}` : text;
}

function dayNumber(folder) {
  const text = String(folder || "");
  const match =
    text.match(/day\s*(\d+)/i)
    || text.match(/^day(\d+)/i)
    || text.match(/^day[-_\s]+(\d+)/i);
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
}

function displayDateUtc(value) {
  const match = String(value || "").trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return null;
  return Date.UTC(Number(match[3]), Number(match[1]) - 1, Number(match[2]));
}

export function sortUploadDayFolders(days) {
  return [...new Set((days || []).filter(Boolean))].sort((a, b) => {
    const da = displayDateUtc(a);
    const db = displayDateUtc(b);
    if (da != null && db != null && da !== db) return da - db;
    const na = dayNumber(a);
    const nb = dayNumber(b);
    if (na !== nb) return na - nb;
    return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
  });
}

function daysByLogicalName(files) {
  const byName = new Map();
  for (const file of files || []) {
    const day = fileUploadDayFolder(file);
    if (!day) continue;
    const name = logicalCsvBaseName(file);
    if (!name) continue;
    if (!byName.has(name)) byName.set(name, new Set());
    byName.get(name).add(day);
  }
  return byName;
}

/**
 * @returns {{ days: string[], showPicker: boolean }}
 * `showPicker` is true only for a multi-day project folder whose CSVs share
 * filenames across those day folders.
 */
export function inspectUploadDayScope(files) {
  const byName = daysByLogicalName(files);
  const days = sortUploadDayFolders([...new Set([...byName.values()].flatMap((set) => [...set]))]);
  const showPicker = days.length >= 2 && [...byName.values()].some((set) => set.size >= 2);
  return { days, showPicker };
}

/**
 * Keep files that belong to a selected day folder. Files with no day folder
 * (classic Cars/Flowed layouts) stay visible so mixed uploads are not emptied.
 * When the picker is not shown, returns the original list.
 */
export function filterFilesByUploadDays(files, selectedDays, { showPicker } = {}) {
  const list = Array.isArray(files) ? files : [];
  const scope = showPicker == null ? inspectUploadDayScope(list).showPicker : Boolean(showPicker);
  if (!scope) return list;
  const allow = new Set(selectedDays || []);
  if (!allow.size) return [];
  return list.filter((file) => {
    const day = fileUploadDayFolder(file);
    return !day || allow.has(day);
  });
}

function getStorage(storage) {
  if (storage) return storage;
  try {
    if (typeof sessionStorage !== "undefined") return sessionStorage;
  } catch {
    return null;
  }
  return null;
}

export function readStoredUploadDays(projectId, storage, prefix = STORAGE_PREFIX) {
  const pid = String(projectId || "").trim();
  const store = getStorage(storage);
  if (!pid || !store) return null;
  try {
    const raw = store.getItem(`${prefix}${pid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : null;
  } catch {
    return null;
  }
}

export function writeStoredUploadDays(projectId, days, storage, prefix = STORAGE_PREFIX) {
  const pid = String(projectId || "").trim();
  const store = getStorage(storage);
  if (!pid || !store) return;
  try {
    store.setItem(`${prefix}${pid}`, JSON.stringify(days || []));
  } catch {
    /* quota / private mode */
  }
}

/**
 * Align a selection with the available day folders.
 * `selected == null` means uninitialized → restore storage or select all.
 */
export function syncSelectedUploadDays(available, selected, projectId, storage, prefix = STORAGE_PREFIX) {
  const days = sortUploadDayFolders(available);
  if (!days.length) return [];
  const allow = new Set(days);
  if (selected == null) {
    const stored = readStoredUploadDays(projectId, storage, prefix);
    if (Array.isArray(stored)) {
      const kept = sortUploadDayFolders(stored.filter((day) => allow.has(day)));
      if (kept.length || stored.length === 0) return kept;
    }
    return days;
  }
  return sortUploadDayFolders(selected.filter((day) => allow.has(day)));
}

export function toggleUploadDay(selected, day) {
  const list = Array.isArray(selected) ? selected : [];
  const key = String(day || "");
  if (!key) return list;
  return list.includes(key) ? list.filter((item) => item !== key) : sortUploadDayFolders([...list, key]);
}

/** "YYYY-MM-DD" for the calendar day of a count interval, or "". */
export function intervalCountDayKey(label) {
  const text = String(label || "").trim();
  const dateOnly = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dateOnly) {
    const [, month, day, year] = dateOnly;
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }
  const ms = parseBtIntervalMs(label);
  if (!Number.isFinite(ms)) return "";
  const dt = new Date(ms);
  const month = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const day = String(dt.getUTCDate()).padStart(2, "0");
  return `${dt.getUTCFullYear()}-${month}-${day}`;
}

function countDayDisplayDate(key) {
  const [year, month, day] = String(key || "").split("-");
  if (!year || !month || !day) return "";
  return `${Number(month)}/${Number(day)}/${year}`;
}

/** Keep project count dates on a rebuilt file list (filter/map drops extra array props). */
export function attachCountDates(files, dates) {
  if (!Array.isArray(files)) return files;
  const list = Array.isArray(dates) && dates.length ? dates : files.countDates;
  if (Array.isArray(list) && list.length) files.countDates = list;
  return files;
}

function fileLocClassKey(file) {
  const loc = flowFileLocIndexes(file?.file_name)?.[0] || "";
  const classKey = normalizeClassificationTypeKey(detectFlowType(file?.file_name));
  if (!loc || !classKey) return "";
  return `${loc}|${classKey}`;
}

/**
 * All Flow day choices are the count dates themselves, earliest first.
 * Two folders both named Day 3 stay apart when their counts fall on
 * different dates, and those dates are what the picker shows.
 * @returns {{ days: string[], showPicker: boolean, dateByDay: Record<string, string>, keyByDay: Record<string, string> }}
 */
export function inspectCountDayScope(files, extraLabels) {
  const keys = new Set();
  const addLabel = (label) => {
    const key = intervalCountDayKey(label);
    if (key) keys.add(key);
  };
  // Catalog dates arrive with the file list. Interval labels fill in later,
  // and a date the sample missed still shows up once that file's counts load.
  for (const label of files?.countDates || []) addLabel(label);
  for (const file of files || []) {
    for (const label of file?.intervals || []) addLabel(label);
  }
  const extras = extraLabels ?? files?.countDates;
  for (const label of extras || []) addLabel(label);
  const sorted = [...keys].sort();
  const days = sorted.map((key) => countDayDisplayDate(key));
  const dateByDay = {};
  const keyByDay = {};
  sorted.forEach((key, index) => {
    dateByDay[days[index]] = days[index];
    keyByDay[days[index]] = key;
  });
  return { days, showPicker: days.length >= 2, dateByDay, keyByDay };
}

/** class_series is { movement: { class: { values } } }, so it slices one level deeper than series. */
function sliceClassSeries(classSeries, keep) {
  const next = {};
  for (const [movement, byClass] of Object.entries(classSeries)) {
    next[movement] = {};
    for (const [key, spec] of Object.entries(byClass || {})) {
      const values = Array.isArray(spec?.values) ? spec.values : [];
      next[movement][key] = { ...spec, values: keep.map((index) => values[index]) };
    }
  }
  return next;
}

function sliceFileToCountDays(file, allowKeys) {
  const intervals = Array.isArray(file?.intervals) ? file.intervals : [];
  const keys = intervals.map((label) => intervalCountDayKey(label));
  const dated = keys.some(Boolean);
  if (!dated) return file;
  const keep = [];
  keys.forEach((key, index) => {
    if (key && allowKeys.has(key)) keep.push(index);
  });
  if (!keep.length) return null;
  if (keep.length === intervals.length) return file;
  const next = { ...file, intervals: keep.map((index) => intervals[index]) };
  if (file.series && typeof file.series === "object") {
    const series = {};
    for (const [movement, spec] of Object.entries(file.series)) {
      const values = Array.isArray(spec?.values) ? spec.values : [];
      series[movement] = { ...spec, values: keep.map((index) => values[index]) };
    }
    next.series = series;
  }
  if (file.class_series && typeof file.class_series === "object") {
    next.class_series = sliceClassSeries(file.class_series, keep);
  }
  if (file.manual_class_series && typeof file.manual_class_series === "object") {
    next.manual_class_series = sliceClassSeries(file.manual_class_series, keep);
  }
  if (Array.isArray(file.nonstandard_time)) {
    next.nonstandard_time = keep.map((index) => file.nonstandard_time[index]);
  }
  return next;
}

/**
 * One file per location + vehicle class + count date.
 * A later upload wins, so two Day folders of Cars-002 on 3/17/2026 do not add.
 */
export function preferLatestFilePerLocClassCountDay(files) {
  const list = Array.isArray(files) ? files.filter(Boolean) : [];
  if (list.length < 2) return list;

  /** @type {Map<string, { index: number, epoch: number }>} */
  const best = new Map();
  const meta = list.map((file) => {
    const locClass = fileLocClassKey(file);
    const days = new Set();
    for (const label of file?.intervals || []) {
      const day = intervalCountDayKey(label);
      if (day) days.add(day);
    }
    return { locClass, days };
  });

  meta.forEach((row, index) => {
    if (!row.locClass || !row.days.size) return;
    const epoch = uploadedAtEpoch(list[index].created_at);
    for (const day of row.days) {
      const slot = `${row.locClass}|${day}`;
      const prev = best.get(slot);
      if (!prev || epoch > prev.epoch || (epoch === prev.epoch && index > prev.index)) {
        best.set(slot, { index, epoch });
      }
    }
  });

  /** @type {Map<number, Set<string>>} */
  const wonDays = new Map();
  for (const [slot, winner] of best) {
    const day = slot.slice(slot.lastIndexOf("|") + 1);
    if (!wonDays.has(winner.index)) wonDays.set(winner.index, new Set());
    wonDays.get(winner.index).add(day);
  }

  const out = [];
  list.forEach((file, index) => {
    const row = meta[index];
    if (!row.locClass || !row.days.size) {
      out.push(file);
      return;
    }
    const keepKeys = wonDays.get(index);
    if (!keepKeys?.size) return;
    const sliced = sliceFileToCountDays(file, keepKeys);
    if (sliced) out.push(sliced);
  });
  return attachCountDates(out, files?.countDates);
}

/**
 * Keep count rows whose calendar date is one of the selected All Flow days.
 * A file with no dated intervals stays, so the map is not blank before counts load.
 * Same loc + class + date keeps the latest file only — duplicates are not summed.
 */
export function filterFilesByCountDays(files, selectedDays, scope) {
  const list = Array.isArray(files) ? files : [];
  if (!scope?.showPicker) return preferLatestFilePerLocClassCountDay(list);
  const picked = selectedDays == null ? scope.days : selectedDays;
  const pickedAll = picked.length === scope.days.length
    && scope.days.every((day) => picked.includes(day));
  let scoped = list;
  if (!pickedAll) {
    const allowKeys = new Set(picked.map((day) => scope.keyByDay?.[day]).filter(Boolean));
    if (!allowKeys.size) return [];
    scoped = [];
    for (const file of list) {
      const sliced = sliceFileToCountDays(file, allowKeys);
      if (sliced) scoped.push(sliced);
    }
  }
  return preferLatestFilePerLocClassCountDay(scoped);
}
