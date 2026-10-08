/** Matches backend EMPTY_UNIVERSAL_MANUAL_TEMPLATE_MESSAGE intent for pre-upload checks. */
export const EMPTY_UNIVERSAL_MANUAL_TEMPLATE_MESSAGE =
  "Universal count template has no plottable count data. Add at least one row with date, time, direction, and count below the header (or keep the sample row from the downloaded template).";

function parseCsvLine(line) {
  const cells = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === "," && !inQuotes) {
      cells.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function headerFieldMap(headerRow) {
  const map = {};
  headerRow.forEach((cell, index) => {
    const key = String(cell || "").trim().toLowerCase();
    if (key) map[key] = index;
  });
  return map;
}

function locateManualTemplateHeader(matrix) {
  for (let idx = 0; idx < matrix.length; idx += 1) {
    const map = headerFieldMap(matrix[idx]);
    if (map.date != null && (map.count != null || map.speed != null)) {
      return { headerIdx: idx, map };
    }
  }
  return null;
}

function looksPlottableValue(text) {
  const raw = String(text || "").trim();
  if (!raw) return false;
  const n = Number(raw);
  return Number.isFinite(n);
}

function looksPlottableDate(text) {
  const raw = String(text || "").trim();
  if (!raw) return false;
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return true;
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}/.test(raw)) return true;
  return false;
}

function countPlottableRows(matrix, headerIdx, map) {
  let total = 0;
  for (let r = headerIdx + 1; r < matrix.length; r += 1) {
    const row = matrix[r];
    if (!row?.some((cell) => String(cell || "").trim())) continue;
    const notes = map.notes != null ? String(row[map.notes] || "").trim() : "";
    if (notes.toUpperCase().startsWith("EXAMPLE")) continue;
    const date = map.date != null ? row[map.date] : "";
    const time = map.time != null ? row[map.time] : "";
    const count = map.count != null ? row[map.count] : "";
    const speed = map.speed != null ? row[map.speed] : "";
    const hasValue = looksPlottableValue(count) || looksPlottableValue(speed);
    if (!looksPlottableDate(date) || !hasValue) continue;
    if (map.time != null && String(time || "").trim() && !/^\d{1,2}:\d{2}/.test(String(time).trim())) {
      continue;
    }
    total += 1;
  }
  return total;
}

/**
 * @param {string} text
 * @returns {string | null}
 */
export function emptyUniversalManualTemplateMessageFromText(text) {
  const lines = String(text || "")
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);
  if (!lines.length) return null;
  const matrix = lines.map(parseCsvLine);
  const located = locateManualTemplateHeader(matrix);
  if (!located) return null;
  const plottable = countPlottableRows(matrix, located.headerIdx, located.map);
  return plottable < 1 ? EMPTY_UNIVERSAL_MANUAL_TEMPLATE_MESSAGE : null;
}

/**
 * @param {File} file
 * @returns {Promise<string | null>}
 */
export async function emptyUniversalManualTemplateMessageFromFile(file) {
  const name = String(file?.name || "").toLowerCase();
  if (!name.endsWith(".csv")) return null;
  const slice = file.slice(0, Math.min(file.size || 0, 256_000));
  const text = await slice.text();
  return emptyUniversalManualTemplateMessageFromText(text);
}
