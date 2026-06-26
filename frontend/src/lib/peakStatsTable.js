import { intervalMinutes, PERIOD_DEFAULTS } from "./flowCompareCore.js";

/** Turning-movement layout matching ALG Locations List / Data-Totals sheets. */
export const PEAK_STATS_DIRECTION_GROUPS = [
  {
    id: "NB",
    label: "NORTHBOUND",
    movements: [
      { code: "NL", sub: "L" },
      { code: "NT", sub: "T" },
      { code: "NR", sub: "R" },
      { code: "NU", sub: "U" },
    ],
  },
  {
    id: "SB",
    label: "SOUTHBOUND",
    movements: [
      { code: "SL", sub: "L" },
      { code: "ST", sub: "T" },
      { code: "SR", sub: "R" },
      { code: "SU", sub: "U" },
    ],
  },
  {
    id: "EB",
    label: "EASTBOUND",
    movements: [
      { code: "EL", sub: "L" },
      { code: "ET", sub: "T" },
      { code: "ER", sub: "R" },
      { code: "EU", sub: "U" },
    ],
  },
  {
    id: "WB",
    label: "WESTBOUND",
    movements: [
      { code: "WL", sub: "L" },
      { code: "WT", sub: "T" },
      { code: "WR", sub: "R" },
      { code: "WU", sub: "U" },
    ],
  },
];

export const PEAK_STATS_PERIOD_OPTIONS = [
  { id: "AM", label: "AM" },
  { id: "NOON", label: "Noon" },
  { id: "PM", label: "PM" },
];

export const PEAK_BOUND_IDS = ["NB", "SB", "EB", "WB", "TOTAL"];

export const PEAK_BOUND_LABELS = {
  NB: "Northbound",
  SB: "Southbound",
  EB: "Eastbound",
  WB: "Westbound",
  TOTAL: "Total",
};

export const PEAK_BOUND_COLORS = {
  NB: { dark: "#c4b5fd", light: "#7c3aed" },
  SB: { dark: "#34d399", light: "#059669" },
  EB: { dark: "#fbbf24", light: "#d97706" },
  WB: { dark: "#f472b6", light: "#db2777" },
  TOTAL: { dark: "#60a5fa", light: "#2563eb" },
};

const ALL_MOVEMENT_CODES = PEAK_STATS_DIRECTION_GROUPS.flatMap((g) => g.movements.map((m) => m.code));
const KNOWN_MOVEMENT_CODES = new Set(ALL_MOVEMENT_CODES);

/**
 * Group and order turning movements N → S → E → W for line-graph direction pickers.
 * @param {string[]} movements — movement codes present in the file
 * @returns {{ groups: { id: string, label: string, options: { value: string, label: string }[] }[], ordered: string[] }}
 */
export function groupMovementsNsew(movements) {
  const available = new Set(movements || []);
  const groups = [];
  const ordered = [];

  PEAK_STATS_DIRECTION_GROUPS.forEach((group) => {
    const codes = group.movements
      .map((m) => m.code)
      .filter((code) => available.has(code));
    if (!codes.length) return;
    groups.push({
      id: group.id,
      label: PEAK_BOUND_LABELS[group.id] || group.label,
      options: codes.map((code) => ({ value: code, label: code })),
    });
    ordered.push(...codes);
  });

  const extra = (movements || []).filter((code) => !KNOWN_MOVEMENT_CODES.has(code) && available.has(code));
  if (extra.length) {
    groups.push({
      id: "OTHER",
      label: "Other",
      options: extra.map((code) => ({ value: code, label: code })),
    });
    ordered.push(...extra);
  }

  return { groups, ordered };
}

export function formatIntervalClock12(label) {
  const text = String(label || "").trim();
  const timePart = text.includes(" ") ? text.split(" ").slice(1).join(" ") : text;
  const m = intervalMinutes(text);
  if (m == null) return timePart || text || "—";
  const h24 = Math.floor(m / 60) % 24;
  const mm = m % 60;
  const ampm = h24 >= 12 ? "pm" : "am";
  const h12 = h24 % 12 || 12;
  return `${h12}:${String(mm).padStart(2, "0")} ${ampm}`;
}

export function filterIntervalIndexesByPeriod(intervals, periodId) {
  const preset = PERIOD_DEFAULTS[periodId];
  if (!preset || !Array.isArray(intervals)) return [];
  const { from, to } = preset;
  const start = Math.min(from, to);
  const end = Math.max(from, to);
  return intervals
    .map((label, index) => ({ label, index }))
    .filter(({ label }) => {
      const m = intervalMinutes(label);
      return m != null && m >= start && m <= end;
    });
}

function cellValue(series, movement, intervalIndex) {
  const raw = series?.[movement]?.values?.[intervalIndex];
  if (raw == null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function sumNumbers(values) {
  return values.reduce((acc, v) => acc + (v ?? 0), 0);
}

/** Four consecutive 15-min intervals with highest row total. */
export function computePeakHourWindow(intervalRows) {
  if (!intervalRows?.length) {
    return { startIndex: -1, endIndex: -1, volume: 0, label: "—" };
  }
  if (intervalRows.length < 4) {
    const volume = sumNumbers(intervalRows.map((r) => r.rowTotal));
    const start = intervalRows[0];
    const startMin = intervalMinutes(start?.label);
    const label = startMin != null
      ? `${formatIntervalClock12(start.label)} – ${formatEndClock(startMin + 60)}`
      : "—";
    return { startIndex: 0, endIndex: intervalRows.length - 1, volume, label };
  }
  let bestStart = 0;
  let bestSum = -1;
  for (let i = 0; i <= intervalRows.length - 4; i += 1) {
    const windowSum = intervalRows.slice(i, i + 4).reduce((s, row) => s + row.rowTotal, 0);
    if (windowSum > bestSum) {
      bestSum = windowSum;
      bestStart = i;
    }
  }
  const startLabel = intervalRows[bestStart]?.label;
  const startMin = intervalMinutes(startLabel);
  const label = startMin != null
    ? `${formatIntervalClock12(startLabel)} – ${formatEndClock(startMin + 60)}`
    : "—";
  return {
    startIndex: bestStart,
    endIndex: bestStart + 3,
    volume: bestSum,
    label,
  };
}

function formatEndClock(totalMinutes) {
  const h24 = Math.floor(totalMinutes / 60) % 24;
  const mm = totalMinutes % 60;
  const ampm = h24 >= 12 ? "pm" : "am";
  const h12 = h24 % 12 || 12;
  return `${h12}:${String(mm).padStart(2, "0")} ${ampm}`;
}

/**
 * Build Data-Totals table model for one file and period (AM / NOON / PM).
 * @param {object} file — data-visual file payload
 * @param {"AM"|"NOON"|"PM"} periodId
 */
export function buildPeakStatsTable(file, periodId) {
  const intervals = file?.intervals || [];
  const series = file?.series || {};
  const filtered = filterIntervalIndexesByPeriod(intervals, periodId);

  const activeMovements = ALL_MOVEMENT_CODES.filter((code) => series[code]?.values?.length);

  const groups = PEAK_STATS_DIRECTION_GROUPS.map((group) => {
    const movements = group.movements.filter((m) => activeMovements.includes(m.code));
    return { ...group, movements };
  }).filter((g) => g.movements.length > 0);

  const intervalRows = filtered.map(({ label, index }) => {
    const cells = {};
    let rowTotal = 0;
    activeMovements.forEach((code) => {
      const v = cellValue(series, code, index);
      cells[code] = v;
      if (v != null) rowTotal += v;
    });
    return { label, index, cells, rowTotal };
  });

  const columnTotals = {};
  activeMovements.forEach((code) => {
    columnTotals[code] = sumNumbers(intervalRows.map((row) => row.cells[code]));
  });

  const groupTotals = {};
  groups.forEach((group) => {
    groupTotals[group.id] = sumNumbers(group.movements.map((m) => columnTotals[m.code]));
  });

  const approachPcts = {};
  groups.forEach((group) => {
    const dirTotal = groupTotals[group.id] || 0;
    group.movements.forEach((m) => {
      const col = columnTotals[m.code] ?? 0;
      approachPcts[m.code] = dirTotal > 0 ? (col / dirTotal) * 100 : null;
    });
  });

  const grandTotal = sumNumbers(intervalRows.map((r) => r.rowTotal));
  const peakHour = computePeakHourWindow(intervalRows);

  return {
    periodId,
    groups,
    activeMovements,
    intervalRows,
    columnTotals,
    groupTotals,
    approachPcts,
    grandTotal,
    peakHour,
  };
}

function sumRowCells(row, movementCodes) {
  let sum = 0;
  let hasAny = false;
  movementCodes.forEach((code) => {
    const v = row.cells[code];
    if (v != null) {
      sum += v;
      hasAny = true;
    }
  });
  return hasAny ? sum : null;
}

/** Per-bound interval totals for peak-stats line graph (NB, SB, EB, WB, TOTAL). */
export function buildPeakBoundSeries(table) {
  if (!table?.intervalRows?.length) {
    return { intervals: [], bounds: [] };
  }

  const intervals = table.intervalRows.map((row) => row.label);
  const bounds = table.groups.map((group) => {
    const codes = group.movements.map((m) => m.code);
    return {
      id: group.id,
      label: group.label,
      values: table.intervalRows.map((row) => sumRowCells(row, codes)),
    };
  });

  bounds.push({
    id: "TOTAL",
    label: "TOTAL",
    values: table.intervalRows.map((row) => row.rowTotal),
  });

  return { intervals, bounds };
}
