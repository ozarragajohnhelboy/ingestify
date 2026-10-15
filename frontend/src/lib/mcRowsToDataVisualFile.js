import { formatBtIntervalLabel } from "./analyticsIntervalFilter.js";
import {
  intervalStartDbGmt8ToUtc,
  stripIntervalTimezone,
} from "../components/mcAnalytics/utils.js";

function volumeSeriesKey(row) {
  const mov = String(row?.movement || "").trim().toUpperCase();
  if (mov) return mov;
  const lane = String(row?.lane ?? "").trim();
  if (/^\d+$/.test(lane) && Number(lane) >= 1) return `CH_${Number(lane)}`;
  if (row?.count_value != null && row.count_value !== "") return "VOLUME";
  return "";
}

function isoToIntervalLabel(iso) {
  const dt = intervalStartDbGmt8ToUtc(iso);
  if (dt && !Number.isNaN(dt.getTime())) {
    return formatBtIntervalLabel(dt.getTime());
  }
  const wall = stripIntervalTimezone(iso).replace("T", " ");
  const match = wall.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})/);
  if (match) {
    const [, year, month, day, hour, minute] = match;
    const ms = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
    return formatBtIntervalLabel(ms);
  }
  return wall;
}

/**
 * Pivot Mc/deliverable fact rows into BT data-visual file shape for PeakStatsTable.
 * @param {Array<{ interval_start?: string, movement?: string, count_value?: number | string }>} rows
 */
export function mcRowsToDataVisualFile(rows) {
  const sortedKeys = [];
  const keyToIndex = new Map();
  const movements = new Set();

  for (const row of rows || []) {
    const label = isoToIntervalLabel(row?.interval_start);
    if (!label) continue;
    if (!keyToIndex.has(label)) {
      keyToIndex.set(label, sortedKeys.length);
      sortedKeys.push(label);
    }
    const mov = volumeSeriesKey(row);
    if (mov) movements.add(mov);
  }

  const movementList = [...movements];
  const series = Object.fromEntries(
    movementList.map((code) => [code, { values: new Array(sortedKeys.length).fill(null) }]),
  );

  for (const row of rows || []) {
    const label = isoToIntervalLabel(row?.interval_start);
    const idx = keyToIndex.get(label);
    const mov = volumeSeriesKey(row);
    if (idx == null || !mov || !series[mov]) continue;
    const n = Number(row.count_value);
    if (!Number.isFinite(n)) continue;
    const prev = series[mov].values[idx];
    series[mov].values[idx] = (prev ?? 0) + n;
  }

  return {
    intervals: sortedKeys,
    series,
    movements: movementList,
  };
}
