import {
  buildDailyPeakLegendPeaks,
  DAILY_PEAK_NO_DATA_NOTE,
  dailyPeakBlocksForMode,
  dailyPeakLegendItemsForPeriod,
  dailyPeakWinsForMinute,
  filterPeakBlocksByPeriod,
  focusPeakBlockKeyForPeriod,
  formatDailyBlockNote,
  peakWindowSlots,
} from "./dailyPeakBlocks.js";
import { btIntervalDateKey, hasNoWeekdaysSelected, isAllWeekdays, weekdayFromDateKey } from "./analyticsDateFilter.js";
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
  { id: "ALL", label: "All" },
  { id: "AM", label: "AM" },
  { id: "NOON", label: "Noon" },
  { id: "PM", label: "PM" },
];

/** Peak-hours interval filters for Data-Totals tables and bar charts. */
export const PEAK_PERIOD_DEFAULTS = {
  AM: { from: 0, to: 9 * 60 + 45 }, // 12:00 am – 9:45 am (last interval starts 9:45)
  NOON: { from: 10 * 60, to: 13 * 60 + 45 }, // 10:00 am – 1:45 pm
  PM: { from: 14 * 60, to: 23 * 60 + 45 }, // 2:00 pm – 11:45 pm
};

/** @deprecated Use PEAK_PERIOD_DEFAULTS */
export const PEAK_CHART_PERIOD_DEFAULTS = PEAK_PERIOD_DEFAULTS;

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
const TMC_DIRECTION_GROUP_IDS = new Set(PEAK_STATS_DIRECTION_GROUPS.map((g) => g.id));

/** Synchro / Traffix 3-letter turn codes → compact TMC base (NBL → NL). */
const SYNCHRO_TO_BASE_TMC = {
  NBL: "NL", NBT: "NT", NBR: "NR", NBU: "NU",
  SBL: "SL", SBT: "ST", SBR: "SR", SBU: "SU",
  EBL: "EL", EBT: "ET", EBR: "ER", EBU: "EU",
  WBL: "WL", WBT: "WT", WBR: "WR", WBU: "WU",
};

const EXTRA_LEG_TMC_PATTERN = /^([NSEW]\d*)([LTRU])(\d*)$/;

/** First letter of movement code → cardinal direction group (e.g. ENB → EB). */
const CARDINAL_FIRST_LETTER_TO_GROUP = {
  N: "NB",
  S: "SB",
  E: "EB",
  W: "WB",
};

function directionGroupIdFromFirstLetter(code) {
  const letter = String(code || "").trim().toUpperCase()[0];
  return CARDINAL_FIRST_LETTER_TO_GROUP[letter] ?? null;
}

function baseTmcForMovement(code) {
  if (KNOWN_MOVEMENT_CODES.has(code)) return code;
  const synchroBase = SYNCHRO_TO_BASE_TMC[code];
  if (synchroBase) return synchroBase;
  const match = EXTRA_LEG_TMC_PATTERN.exec(code);
  if (match) return `${match[1][0]}${match[2]}`;
  return null;
}

function directionGroupIdForMovement(code) {
  const base = baseTmcForMovement(code);
  if (base) {
    const group = PEAK_STATS_DIRECTION_GROUPS.find((g) => g.movements.some((m) => m.code === base));
    if (group) return group.id;
  }
  return directionGroupIdFromFirstLetter(code);
}

function movementSubLabel(code) {
  const base = baseTmcForMovement(code);
  if (!base) return "";
  const group = PEAK_STATS_DIRECTION_GROUPS.find((g) => g.movements.some((m) => m.code === base));
  return group?.movements.find((m) => m.code === base)?.sub || code.slice(-1);
}

/** Movements with series data, preserving file.movements order (matches heat map). */
export function resolveActiveMovements(file) {
  const series = file?.series || {};
  const ordered = file?.movements?.length
    ? file.movements.map((m) => String(m).trim().toUpperCase())
    : Object.keys(series).map((m) => String(m).trim().toUpperCase());
  const seen = new Set();
  const active = [];
  for (const code of ordered) {
    if (!code || seen.has(code)) continue;
    if (series[code]?.values?.length) {
      seen.add(code);
      active.push(code);
    }
  }
  for (const code of Object.keys(series)) {
    const upper = String(code).trim().toUpperCase();
    if (!seen.has(upper) && series[code]?.values?.length) {
      seen.add(upper);
      active.push(upper);
    }
  }
  return active;
}

/** Table/chart groups: TMC directions + synchro/extra-leg mapping, else OTHER. */
export function buildPeakStatsGroups(activeMovements) {
  const byGroupId = Object.fromEntries(
    PEAK_STATS_DIRECTION_GROUPS.map((group) => [group.id, { ...group, movements: [] }]),
  );
  const extras = [];

  (activeMovements || []).forEach((code) => {
    const groupId = directionGroupIdForMovement(code);
    if (groupId && byGroupId[groupId]) {
      byGroupId[groupId].movements.push({ code, sub: movementSubLabel(code) });
      return;
    }
    extras.push(code);
  });

  const groups = PEAK_STATS_DIRECTION_GROUPS
    .map((group) => byGroupId[group.id])
    .filter((group) => group.movements.length > 0);

  if (extras.length) {
    groups.push({
      id: "OTHER",
      label: "OTHER",
      movements: extras.map((code) => ({ code, sub: "" })),
    });
  }

  return groups;
}

/** Peak-hours side table columns: direction totals when TMC-like, else one column per movement. */
function buildPeakHoursColumnGroups(groups) {
  const tmcGroups = groups.filter((group) => TMC_DIRECTION_GROUP_IDS.has(group.id));
  if (tmcGroups.length) {
    const other = groups.find((group) => group.id === "OTHER");
    const columnGroups = other ? [...tmcGroups, other] : tmcGroups;
    return {
      columnGroups,
      colIds: [...columnGroups.map((group) => group.id), "TOTAL"],
    };
  }

  const columnGroups = groups.flatMap((group) => (
    group.movements.map((movement) => ({
      id: movement.code,
      label: movement.code,
      movements: [{ code: movement.code, sub: "" }],
    }))
  ));
  return {
    columnGroups,
    colIds: [...columnGroups.map((group) => group.id), "TOTAL"],
  };
}

/**
 * Group and order turning movements N → S → E → W for line-graph direction pickers.
 * @param {string[]} movements — movement codes present in the file
 * @returns {{ groups: { id: string, label: string, options: { value: string, label: string }[] }[], ordered: string[] }}
 */
export function groupMovementsNsew(movements) {
  const available = new Set(movements || []);
  const assigned = new Set();
  const groups = [];
  const ordered = [];

  PEAK_STATS_DIRECTION_GROUPS.forEach((group) => {
    const standardCodes = group.movements
      .map((m) => m.code)
      .filter((code) => available.has(code));
    standardCodes.forEach((code) => assigned.add(code));

    const extraCodes = (movements || []).filter((code) => {
      if (!available.has(code) || assigned.has(code)) return false;
      return directionGroupIdForMovement(code) === group.id;
    });
    extraCodes.forEach((code) => assigned.add(code));

    const codes = [...standardCodes, ...extraCodes];
    if (!codes.length) return;
    groups.push({
      id: group.id,
      label: PEAK_BOUND_LABELS[group.id] || group.label,
      options: codes.map((code) => ({ value: code, label: code })),
    });
    ordered.push(...codes);
  });

  const other = (movements || []).filter((code) => available.has(code) && !assigned.has(code));
  if (other.length) {
    groups.push({
      id: "OTHER",
      label: "Other",
      options: other.map((code) => ({ value: code, label: code })),
    });
    ordered.push(...other);
  }

  return { groups, ordered };
}

export function formatIntervalClock12(label) {
  const text = String(label || "").trim();
  const timePart = text.includes(" ") ? text.split(" ").slice(1).join(" ") : text;
  const m = intervalMinutes(text);
  if (m == null) return timePart || text || "—";
  return formatMinutesClock12(m);
}

export function formatMinutesClock12(minutes) {
  const m = ((Number(minutes) % (24 * 60)) + (24 * 60)) % (24 * 60);
  const h24 = Math.floor(m / 60);
  const mm = m % 60;
  const ampm = h24 >= 12 ? "pm" : "am";
  const h12 = h24 % 12 || 12;
  return `${h12}:${String(mm).padStart(2, "0")} ${ampm}`;
}

/** Label for peak hour: interval start through +60 minutes (full hour for users). */
export function formatPeakHourWindowLabel(startRow, _endRow, windowSlots, slotMinutes = 15) {
  if (!startRow?.label) {
    return "—";
  }
  const startMin = intervalMinutes(startRow.label);
  if (startMin == null) {
    return "—";
  }
  const endMin = startMin + windowSlots * slotMinutes;
  return `${formatMinutesClock12(startMin)} – ${formatMinutesClock12(endMin)}`;
}

export function filterIntervalIndexesByPeriod(intervals, periodId) {
  if (periodId === "ALL") {
    return (intervals || []).map((label, index) => ({ label, index }));
  }
  const preset = PEAK_PERIOD_DEFAULTS[periodId];
  if (!preset || !Array.isArray(intervals)) return [];
  const start = Math.min(preset.from, preset.to);
  const end = Math.max(preset.from, preset.to);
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

export { peakWindowSlots } from "./dailyPeakBlocks.js";

export function formatIntervalGranularityLabel(intervalMinutes = 15) {
  const mins = Number(intervalMinutes) || 15;
  if (mins === 1) return "1-min";
  if (mins === 5) return "5-min";
  if (mins === 15) return "15-min";
  return `${mins}-min`;
}

/** Consecutive intervals with highest row total over a 60-minute window. */
export function computePeakHourWindow(intervalRows, intervalMinutes = 15) {
  const windowSlots = peakWindowSlots(intervalMinutes);
  if (!intervalRows?.length) {
    return { startIndex: -1, endIndex: -1, volume: 0, label: "—" };
  }
  if (intervalRows.length < windowSlots) {
    const volume = sumNumbers(intervalRows.map((r) => r.rowTotal));
    const label = formatPeakHourWindowLabel(
      intervalRows[0],
      null,
      intervalRows.length,
      intervalMinutes,
    );
    return { startIndex: 0, endIndex: intervalRows.length - 1, volume, label };
  }
  let bestStart = 0;
  let bestSum = -1;
  for (let i = 0; i <= intervalRows.length - windowSlots; i += 1) {
    const windowSum = intervalRows.slice(i, i + windowSlots).reduce((s, row) => s + row.rowTotal, 0);
    if (windowSum > bestSum || (windowSum === bestSum && i > bestStart)) {
      bestSum = windowSum;
      bestStart = i;
    }
  }
  const label = formatPeakHourWindowLabel(
    intervalRows[bestStart],
    null,
    windowSlots,
    intervalMinutes,
  );
  return {
    startIndex: bestStart,
    endIndex: bestStart + windowSlots - 1,
    volume: bestSum,
    label,
  };
}

/**
 * Build Data-Totals table model for one file and period (AM / NOON / PM).
 * @param {object} file — data-visual file payload
 * @param {"ALL"|"AM"|"NOON"|"PM"} periodId
 * @param {string} [dateFilter] — "all" or YYYY-MM-DD
 * @param {number[]} [selectedDays] — JS weekday multi-select (0=Sun … 6=Sat)
 */
export function buildPeakStatsTable(file, periodId, dateFilter = "all", selectedDays = [0, 1, 2, 3, 4, 5, 6]) {
  const intervals = file?.intervals || [];
  const series = file?.series || {};
  let filtered = filterIntervalIndexesByPeriod(intervals, periodId);
  if (hasNoWeekdaysSelected(selectedDays)) {
    filtered = [];
  } else {
    const allDays = isAllWeekdays(selectedDays);
    filtered = filtered.filter(({ label }) => {
      const key = btIntervalDateKey(label);
      if (!key) return false;
      if (dateFilter && dateFilter !== "all" && key !== dateFilter) return false;
      if (!allDays) {
        const dow = weekdayFromDateKey(key);
        if (dow == null || !selectedDays.includes(dow)) return false;
      }
      return true;
    });
  }

  const activeMovements = resolveActiveMovements(file);
  const groups = buildPeakStatsGroups(activeMovements);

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
  const peakHour = computePeakHourWindow(intervalRows, Number(file?.interval_minutes) || 15);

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


function filterRowsByPeriod(intervalRows, periodId) {
  if (periodId === "ALL") return intervalRows || [];
  const preset = PEAK_PERIOD_DEFAULTS[periodId];
  if (!preset || !intervalRows?.length) return [];
  const start = Math.min(preset.from, preset.to);
  const end = Math.max(preset.from, preset.to);
  return intervalRows.filter(
    (row) => row.minutes != null && row.minutes >= start && row.minutes <= end,
  );
}

/** @deprecated Use filterRowsByPeriod */
export function filterRowsByPeakChartPeriod(intervalRows, periodId) {
  return filterRowsByPeriod(intervalRows, periodId);
}

function boundTotalAtRow(row, group) {
  return sumRowCells(row, group.movements.map((m) => m.code));
}

function columnValueAtRow(row, colId, groups) {
  if (colId === "TOTAL") return row.rowTotal;
  const group = groups.find((g) => g.id === colId);
  return group ? boundTotalAtRow(row, group) : null;
}

function bestPeakFifteenMin(inRange, colId, groups) {
  let bestVal = -1;
  let bestLabel = null;
  inRange.forEach((row) => {
    const v = columnValueAtRow(row, colId, groups);
    if (v != null && v > bestVal) {
      bestVal = v;
      bestLabel = row.label;
    }
  });
  if (bestLabel == null) return { peakFifteenMin: null, peakFifteenVol: null };
  return {
    peakFifteenMin: formatIntervalClock12(bestLabel),
    peakFifteenVol: bestVal,
  };
}

/** Higher sum wins; on ties prefer a start aligned to a row, then the latest start. */
function isBetterPeakWindowCandidate(sum, startMinute, startRow, bestSum, bestStartMinute, bestStartRow) {
  if (sum > bestSum) return true;
  if (sum < bestSum) return false;
  const hasStartRow = startRow != null;
  const bestHasStartRow = bestStartRow != null;
  if (hasStartRow && !bestHasStartRow) return true;
  if (!hasStartRow && bestHasStartRow) return false;
  if (bestStartMinute < 0) return true;
  return startMinute > bestStartMinute;
}

function sumPeakWindowAtMinute(rowsByMinute, colId, groups, startMinute, windowSlots, intervalMinutes) {
  let sum = 0;
  let peakSubHour = 0;
  for (let i = 0; i < windowSlots; i += 1) {
    const minute = startMinute + i * intervalMinutes;
    const row = rowsByMinute.get(minute);
    if (!row) {
      return { sum: 0, peakSubHour: 0, complete: false };
    }
    const v = columnValueAtRow(row, colId, groups);
    sum += v ?? 0;
    if (v != null && v > peakSubHour) peakSubHour = v;
  }
  return { sum, peakSubHour, complete: true };
}

export function computeBtPeakBlockCols(intervalRows, groups, colIds, blockDef, intervalMinutes = 15) {
  const { start: startMin, end: endMin, kind } = blockDef;
  const windowSlots = peakWindowSlots(intervalMinutes);
  const windowMinutes = windowSlots * intervalMinutes;
  const inRange = intervalRows.filter(
    (row) => row.minutes != null && row.minutes >= startMin && row.minutes < endMin,
  );
  const covered = inRange.length > 0;
  if (!covered) {
    return { covered: false, cols: {}, note: DAILY_PEAK_NO_DATA_NOTE, peakStartMinutes: null };
  }

  const rowsByMinute = new Map(
    inRange.filter((row) => row.minutes != null).map((row) => [row.minutes, row]),
  );
  const subHourFactor = intervalMinutes < 60 && 60 % intervalMinutes === 0
    ? 60 / intervalMinutes
    : null;

  const cols = {};
  if (kind === "period") {
    colIds.forEach((colId) => {
      const volume = sumNumbers(inRange.map((row) => columnValueAtRow(row, colId, groups)));
      const peakFifteen = bestPeakFifteenMin(inRange, colId, groups);
      cols[colId] = {
        volume,
        peakHour: null,
        peakVolume: null,
        peakStart: null,
        peakStartMinutes: null,
        phf: null,
        ...peakFifteen,
      };
    });
    return { covered: true, cols, note: blockDef.note, peakStartMinutes: null };
  }

  let bestSum = -1;
  let bestStartMinute = -1;
  let bestStartRow = null;
  for (
    let startMinute = startMin;
    startMinute + windowMinutes <= endMin;
    startMinute += intervalMinutes
  ) {
    const { sum, complete } = sumPeakWindowAtMinute(
      rowsByMinute,
      "TOTAL",
      groups,
      startMinute,
      windowSlots,
      intervalMinutes,
    );
    if (!complete) continue;
    const startRow = rowsByMinute.get(startMinute);
    if (isBetterPeakWindowCandidate(sum, startMinute, startRow, bestSum, bestStartMinute, bestStartRow)) {
      bestSum = sum;
      bestStartMinute = startMinute;
      bestStartRow = startRow;
    }
  }

  const hasPeakHour = bestStartRow != null && bestSum > 0;

  // ATR fixed peaks: volume = full static window; note stays static.
  // TMC peaks: volume = sliding peak-hour volume; note = that hour's range.
  if (blockDef.fixedWindow) {
    colIds.forEach((colId) => {
      const volume = sumNumbers(inRange.map((row) => columnValueAtRow(row, colId, groups)));
      const peakFifteen = bestPeakFifteenMin(inRange, colId, groups);
      if (!hasPeakHour) {
        cols[colId] = {
          volume,
          peakHour: null,
          peakVolume: null,
          peakStart: null,
          peakStartMinutes: null,
          phf: null,
          ...peakFifteen,
        };
        return;
      }
      const { sum, peakSubHour } = sumPeakWindowAtMinute(
        rowsByMinute,
        colId,
        groups,
        bestStartMinute,
        windowSlots,
        intervalMinutes,
      );
      const phf = subHourFactor && peakSubHour > 0
        ? Number((sum / (subHourFactor * peakSubHour)).toFixed(3))
        : null;
      cols[colId] = {
        volume,
        peakHour: colId === "TOTAL"
          ? formatPeakHourWindowLabel(bestStartRow, null, windowSlots, intervalMinutes)
          : null,
        peakVolume: sum,
        peakStart: bestStartRow.index,
        peakStartMinutes: bestStartMinute,
        phf,
        ...peakFifteen,
      };
    });
    return {
      covered: true,
      cols,
      note: blockDef.note,
      peakStartMinutes: hasPeakHour ? bestStartMinute : null,
    };
  }

  const note = hasPeakHour
    ? formatDailyBlockNote(bestStartMinute, bestStartMinute + windowMinutes)
    : "—";

  colIds.forEach((colId) => {
    const peakFifteen = bestPeakFifteenMin(inRange, colId, groups);
    if (!hasPeakHour) {
      cols[colId] = {
        volume: null,
        peakHour: null,
        peakVolume: null,
        peakStart: null,
        peakStartMinutes: null,
        phf: null,
        ...peakFifteen,
      };
      return;
    }

    const { sum, peakSubHour } = sumPeakWindowAtMinute(
      rowsByMinute,
      colId,
      groups,
      bestStartMinute,
      windowSlots,
      intervalMinutes,
    );
    const phf = subHourFactor && peakSubHour > 0
      ? Number((sum / (subHourFactor * peakSubHour)).toFixed(3))
      : null;
    cols[colId] = {
      volume: sum,
      peakHour: colId === "TOTAL"
        ? formatPeakHourWindowLabel(bestStartRow, null, windowSlots, intervalMinutes)
        : null,
      peakVolume: sum,
      peakStart: bestStartRow.index,
      peakStartMinutes: bestStartMinute,
      phf,
      ...peakFifteen,
    };
  });

  return {
    covered: true,
    cols,
    note,
    peakStartMinutes: hasPeakHour ? bestStartMinute : null,
  };
}

function fmtHour12(hour24) {
  const h = ((Number(hour24) % 24) + 24) % 24;
  const ampm = h >= 12 ? "pm" : "am";
  const h12 = h % 12 || 12;
  return `${h12}${ampm}`;
}

/** Busiest / quietest 3h + largest hourly rise/drop from present BT intervals only. */
export function buildBtPeakInsights(intervalRows) {
  const hourly = Array.from({ length: 24 }, () => ({ count: 0, present: false }));
  (intervalRows || []).forEach((row) => {
    if (row.minutes == null || row.rowTotal == null) return;
    const hour = Math.floor(row.minutes / 60) % 24;
    hourly[hour].count += row.rowTotal;
    hourly[hour].present = true;
  });

  let busiest3h = null;
  let quietest3h = null;
  for (let start = 0; start <= 21; start += 1) {
    const slice = [hourly[start], hourly[start + 1], hourly[start + 2]];
    if (!slice.every((h) => h.present)) continue;
    const count = slice.reduce((sum, h) => sum + h.count, 0);
    const window = { start, end: start + 2, count };
    if (!busiest3h || count > busiest3h.count) busiest3h = window;
    if (!quietest3h || count < quietest3h.count) quietest3h = window;
  }

  let largestRise = null;
  let largestDrop = null;
  for (let hour = 1; hour < 24; hour += 1) {
    if (!hourly[hour].present || !hourly[hour - 1].present) continue;
    const delta = hourly[hour].count - hourly[hour - 1].count;
    const from = fmtHour12(hour - 1);
    const to = fmtHour12(hour);
    if (delta > 0 && (!largestRise || delta > largestRise.delta)) {
      largestRise = { from, to, delta };
    }
    if (delta < 0 && (!largestDrop || delta < largestDrop.delta)) {
      largestDrop = { from, to, delta: Math.abs(delta) };
    }
  }

  const activeHours = hourly.filter((h) => h.present).length;
  return { busiest3h, quietest3h, largestRise, largestDrop, activeHours };
}

/**
 * Peak-hours model for BT Data Visual — full-day Statistics-per-Day layout
 * (AM/PM period + AM/PM peak), same peak-window math as before.
 * @param {object} file — data-visual file payload
 * @param {"ALL"|"AM"|"NOON"|"PM"} periodId — used to prefer which block is focused
 * @param {string} [dateFilter] — "all" or YYYY-MM-DD
 * @param {number[]} [selectedDays] — JS weekday multi-select (0=Sun … 6=Sat)
 */
export function buildBtPeakHoursModel(file, periodId = "AM", dateFilter = "all", selectedDays = [0, 1, 2, 3, 4, 5, 6], peakMode = "tmc") {
  const intervals = file?.intervals || [];
  const series = file?.series || {};
  const fileIntervalMinutes = Number(file?.interval_minutes) || 15;
  const windowSlots = peakWindowSlots(fileIntervalMinutes);
  const windowMinutes = windowSlots * fileIntervalMinutes;
  const blockDefs = dailyPeakBlocksForMode(peakMode);
  const activeMovements = resolveActiveMovements(file);
  const groups = buildPeakStatsGroups(activeMovements);
  const { columnGroups, colIds } = buildPeakHoursColumnGroups(groups);

  const intervalRows = intervals
    .map((label, index) => {
      const cells = {};
      let rowTotal = 0;
      let hasAny = false;
      activeMovements.forEach((code) => {
        const v = cellValue(series, code, index);
        cells[code] = v;
        if (v != null) {
          rowTotal += v;
          hasAny = true;
        }
      });
      const minutes = intervalMinutes(label);
      if (minutes == null) return null;
      return {
        label,
        index,
        minutes,
        cells,
        rowTotal: hasAny ? rowTotal : null,
      };
    })
    .filter(Boolean)
    .filter((row) => {
      const key = btIntervalDateKey(row.label);
      if (!key) return false;
      if (dateFilter && dateFilter !== "all" && key !== dateFilter) return false;
      if (!isAllWeekdays(selectedDays)) {
        const dow = weekdayFromDateKey(key);
        if (dow == null || !selectedDays.includes(dow)) return false;
      }
      return true;
    });

  const blocks = blockDefs.map((blockDef) => {
    const { covered, cols, note, peakStartMinutes } = computeBtPeakBlockCols(
      intervalRows,
      columnGroups,
      colIds,
      blockDef,
      fileIntervalMinutes,
    );
    const totalCol = cols.TOTAL;
    const peakStart = Number.isInteger(totalCol?.peakStart) ? totalCol.peakStart : null;
    return {
      ...blockDef,
      note,
      covered,
      cols,
      peakStart,
      peakEnd: peakStart != null ? peakStart + windowSlots : null,
      peakStartMinutes: peakStartMinutes ?? totalCol?.peakStartMinutes ?? null,
    };
  });

  const periodRows = filterRowsByPeriod(intervalRows, periodId);
  const visibleBlocks = filterPeakBlocksByPeriod(blocks, periodId, peakMode);
  const visibleBlockByKey = Object.fromEntries(visibleBlocks.map((b) => [b.key, b]));
  const chartSourceRows = periodId === "ALL" ? intervalRows : periodRows;
  const chartIntervals = chartSourceRows.map((row) => ({
    label: formatIntervalClock12(row.label),
    fullLabel: row.label,
    total: row.rowTotal ?? 0,
    missing: row.rowTotal == null,
    minutes: row.minutes,
    index: row.index,
    wins: dailyPeakWinsForMinute(row.minutes, visibleBlockByKey, windowMinutes),
  }));

  const peaks = buildDailyPeakLegendPeaks(blocks, blockDefs);

  const peakWindow = computePeakHourWindow(
    periodRows.map((row) => ({
      label: row.label,
      index: row.index,
      rowTotal: row.rowTotal,
      cells: row.cells,
    })),
    fileIntervalMinutes,
  );
  let peakFifteenIdx = -1;
  let peakFifteenVal = -1;
  periodRows.forEach((row, chartIdx) => {
    const v = row.rowTotal;
    if (v != null && v > peakFifteenVal) {
      peakFifteenVal = v;
      peakFifteenIdx = chartIdx;
    }
  });
  const peakSummary = peakWindow.startIndex >= 0
    ? { hour: peakWindow.label, vol: peakWindow.volume }
    : null;
  const peakFifteenSummary = peakFifteenIdx >= 0
    ? {
        hour: formatIntervalClock12(periodRows[peakFifteenIdx]?.label),
        vol: peakFifteenVal,
      }
    : null;

  const periodLabel = PEAK_STATS_PERIOD_OPTIONS.find((o) => o.id === periodId)?.label || periodId;
  const dailyTotal = sumNumbers(intervalRows.map((row) => row.rowTotal));
  const periodTotal = sumNumbers(periodRows.map((row) => row.rowTotal));
  const presentIntervals = intervalRows.filter((row) => row.rowTotal != null).length;
  const missingIntervalCount = intervalRows.length - presentIntervals;
  const avgPerInterval = presentIntervals > 0
    ? Math.round(dailyTotal / presentIntervals)
    : null;
  const directionShares = groups
    .map((group) => {
      const vol = sumNumbers(intervalRows.map((row) => boundTotalAtRow(row, group)));
      return {
        id: group.id,
        volume: vol,
        pct: dailyTotal > 0 && vol > 0 ? (vol / dailyTotal) * 100 : null,
      };
    })
    .filter((share) => share.volume > 0)
    .sort((a, b) => b.volume - a.volume);

  const insights = buildBtPeakInsights(periodId === "ALL" ? intervalRows : periodRows);
  const focusBlockKey = focusPeakBlockKeyForPeriod(periodId, peakMode);
  const legendItems = dailyPeakLegendItemsForPeriod(periodId, peakMode);
  const displayTotal = periodId === "ALL" ? dailyTotal : periodTotal;

  return {
    fileName: file?.file_name || "Survey",
    periodId,
    periodLabel,
    peakMode,
    focusBlockKey,
    intervalMinutes: fileIntervalMinutes,
    intervalGranularityLabel: formatIntervalGranularityLabel(fileIntervalMinutes),
    windowSlots,
    cols: colIds,
    colLabels: Object.fromEntries(
      colIds.map((id) => {
        if (id === "TOTAL") return [id, "Total"];
        if (id === "OTHER") return [id, "Other"];
        return [id, PEAK_BOUND_LABELS[id] || id];
      }),
    ),
    groups,
    blocks,
    visibleBlocks,
    legendItems,
    peaks,
    peakSummary,
    peakFifteenSummary,
    chartIntervals,
    dailyTotal,
    displayTotal,
    periodTotal,
    periodIntervalCount: periodRows.length,
    presentIntervals,
    missingIntervalCount,
    avgPerInterval,
    directionShares,
    insights,
    hasIntervals: chartIntervals.length > 0,
  };
}
