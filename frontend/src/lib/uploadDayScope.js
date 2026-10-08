/**
 * Day-folder scope for a project-folder upload (Day 1, Day 2 CSV, …).
 *
 * The Days picker is shown only when the upload has two or more day folders
 * and at least one CSV basename appears in more than one of those folders.
 * Selected days then decide which files All Flow / BT analytics display.
 */

import { isDayFolderSegment } from "./uploadClassification.js";
import { logicalUploadFileName } from "./uploadHistory.js";

const STORAGE_PREFIX = "ingestify.uploadDayScope:";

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

export function sortUploadDayFolders(days) {
  return [...new Set((days || []).filter(Boolean))].sort((a, b) => {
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

export function readStoredUploadDays(projectId, storage) {
  const pid = String(projectId || "").trim();
  const store = getStorage(storage);
  if (!pid || !store) return null;
  try {
    const raw = store.getItem(`${STORAGE_PREFIX}${pid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : null;
  } catch {
    return null;
  }
}

export function writeStoredUploadDays(projectId, days, storage) {
  const pid = String(projectId || "").trim();
  const store = getStorage(storage);
  if (!pid || !store) return;
  try {
    store.setItem(`${STORAGE_PREFIX}${pid}`, JSON.stringify(days || []));
  } catch {
    /* quota / private mode */
  }
}

/**
 * Align a selection with the available day folders.
 * `selected == null` means uninitialized → restore storage or select all.
 */
export function syncSelectedUploadDays(available, selected, projectId, storage) {
  const days = sortUploadDayFolders(available);
  if (!days.length) return [];
  const allow = new Set(days);
  if (selected == null) {
    const stored = readStoredUploadDays(projectId, storage);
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
