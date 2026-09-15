/** Extract YYYY-MM-DD from BT manual-count interval label (MM/DD/YYYY HH:mm). */
export function btIntervalDateKey(label) {
  const text = String(label || "").trim();
  if (!text.includes(" ")) return null;
  const datePart = text.split(" ")[0];
  const match = datePart.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return null;
  const [, month, day, year] = match;
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

/** Sorted unique calendar days from BT interval labels. */
export function availableDatesFromBtIntervals(intervals) {
  const dates = new Set();
  for (const label of intervals || []) {
    const key = btIntervalDateKey(label);
    if (key) dates.add(key);
  }
  return [...dates].sort();
}

/** Extract YYYY-MM-DD from an ISO interval_start or similar timestamp. */
export function intervalDateKey(iso) {
  if (!iso) return null;
  const key = String(iso).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(key) ? key : null;
}

/** Sorted unique calendar days from row objects with interval_start. */
export function availableDatesFromRows(rows) {
  const dates = new Set();
  for (const row of rows || []) {
    const key = intervalDateKey(row.interval_start);
    if (key) dates.add(key);
  }
  return [...dates].sort();
}

/** Filter BT interval index entries by global date filter. */
export function filterBtIntervalsByDate(intervals, dateFilter) {
  const entries = (intervals || []).map((label, index) => ({ label, index }));
  if (!dateFilter || dateFilter === "all") return entries;
  return entries.filter(({ label }) => btIntervalDateKey(label) === dateFilter);
}

/** Clamp From/To indices to a date-scoped interval list. */
export function clampBtDateScopedRange(fromIdx, toIdx, dateEntries = []) {
  if (!dateEntries.length) return { start: 0, end: -1 };
  const first = dateEntries[0].index;
  const last = dateEntries[dateEntries.length - 1].index;
  if (fromIdx == null && toIdx == null) return { start: first, end: last };
  const start = Math.max(fromIdx ?? first, first);
  const end = Math.min(toIdx ?? last, last);
  if (start >= end) return { start: first, end: last };
  return { start, end };
}

export function filterRowsByDateFilter(rows, dateFilter) {
  if (!dateFilter || dateFilter === "all") return rows || [];
  return (rows || []).filter((row) => intervalDateKey(row.interval_start) === dateFilter);
}

/** Switch to searchable date picker when this many unique dates are available. */
export const ANALYTICS_DATE_SEARCH_THRESHOLD = 10;
/** Initial / incremental batch size for searchable date lists. */
export const ANALYTICS_DATE_PAGE_SIZE = 50;

/** Pre-format date options for filter dropdowns (memoize in components). */
export function buildAnalyticsDateOptions(availableDates) {
  return (availableDates || []).map((dayKey) => ({
    dayKey,
    label: formatAnalyticsDateLabel(dayKey),
  }));
}

/**
 * Filter pre-built date options by query.
 * `visibleCount` controls how many matching rows are returned (grows on scroll).
 */
export function filterAnalyticsDateOptions(
  options,
  query,
  { visibleCount = ANALYTICS_DATE_PAGE_SIZE } = {},
) {
  const list = options || [];
  const q = String(query || "").trim().toLowerCase();
  const matches = !q
    ? list
    : list.filter((opt) => opt.label.toLowerCase().includes(q) || opt.dayKey.includes(q));
  const total = matches.length;
  const limit = Math.max(1, Number(visibleCount) || ANALYTICS_DATE_PAGE_SIZE);
  const items = matches.slice(0, limit);
  const loadedCount = items.length;
  return {
    items,
    total,
    shown: loadedCount,
    loadedCount,
    truncated: total > loadedCount,
    hasMore: total > loadedCount,
    hasQuery: Boolean(q),
  };
}

/**
 * How many date rows to load so the current selection is in the list
 * (plus one extra page of later dates for nearby context).
 */
export function visibleCountForSelectedAnalyticsDate(
  options,
  value,
  { pageSize = ANALYTICS_DATE_PAGE_SIZE } = {},
) {
  const size = Math.max(1, Number(pageSize) || ANALYTICS_DATE_PAGE_SIZE);
  if (!value || value === "all") return size;
  const index = (options || []).findIndex((opt) => opt.dayKey === value);
  if (index < 0) return size;
  const needed = index + 1;
  if (needed <= size) return size;
  return needed + size;
}

/** Summary for date-filter UI copy (total count + span). */
export function summarizeAnalyticsDates(availableDates) {
  const dates = availableDates || [];
  const total = dates.length;
  if (!total) {
    return { total: 0, first: null, last: null, rangeLabel: null };
  }
  const first = dates[0];
  const last = dates[dates.length - 1];
  const rangeLabel = total === 1
    ? formatAnalyticsDateLabel(first)
    : `${formatAnalyticsDateLabel(first)} – ${formatAnalyticsDateLabel(last)}`;
  return { total, first, last, rangeLabel };
}

/** Toolbar button label for the shared analytics filter popover (BT / TRJ / MetroCount). */
export const ANALYTICS_FILTERS_BUTTON_LABEL = "Date Filters";

/** Label for the global "all dates" filter value. */
export function formatAnalyticsAllDatesLabel(totalDates) {
  const total = Number(totalDates) || 0;
  if (total <= 1) return "All dates";
  return `All dates (${total})`;
}

/** Format YYYY-MM-DD for select labels. */
export function formatAnalyticsDateLabel(dayKey) {
  if (!dayKey || dayKey === "all") return "All dates";
  const [y, m, d] = dayKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  return dt.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
}

/** True when a TRJ row carries a speed reading (null/empty = no data; 0 and negatives count). */
export function hasTrjSpeedValue(speedValue) {
  return speedValue != null && speedValue !== "";
}

/**
 * Weighted speed percentiles from TRJ-style rows (speed_value × count_value).
 * `valueAt(pct)` accepts an integer percentile rank from 0–100.
 * @returns {{ avg: number|null, p15: number|null, p50: number|null, p85: number|null, p95: number|null, sampleSize: number, valueAt: (pct: number) => number|null }}
 */
export function computeSpeedPercentilesFromRows(rows) {
  const buckets = new Map();
  let total = 0;
  let weightedSum = 0;

  for (const row of rows || []) {
    const speed = Number(row.speed_value);
    const count = Number(row.count_value) || 0;
    if (!Number.isFinite(speed) || count <= 0) continue;
    buckets.set(speed, (buckets.get(speed) || 0) + count);
    total += count;
    weightedSum += speed * count;
  }

  const round2 = (v) => (v == null ? null : Number(Number(v).toFixed(2)));
  const empty = {
    avg: null,
    p15: null,
    p50: null,
    p85: null,
    p95: null,
    sampleSize: 0,
    valueAt: () => null,
  };

  if (total <= 0) return empty;

  const sorted = [...buckets.entries()].sort((a, b) => a[0] - b[0]);
  const percentile = (pct) => {
    const target = total * pct;
    let cum = 0;
    for (const [speed, count] of sorted) {
      cum += count;
      if (cum >= target) return speed;
    }
    return sorted.at(-1)?.[0] ?? null;
  };

  const valueAt = (pct) => {
    const n = Math.round(Number(pct));
    if (!Number.isFinite(n) || n < 0 || n > 100) return null;
    return round2(percentile(n / 100));
  };

  return {
    avg: round2(weightedSum / total),
    p15: round2(percentile(0.15)),
    p50: round2(percentile(0.5)),
    p85: round2(percentile(0.85)),
    p95: round2(percentile(0.95)),
    sampleSize: total,
    valueAt,
  };
}

/** Format speed stats for display (max 2 decimal places). Null/NaN → em dash; 0 and negatives shown as stored. */
export function formatSpeedStat(value) {
  if (value == null || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  const display = Object.is(n, -0) ? 0 : n;
  return display.toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

/** Common speed-percentile ranks shown on the TRJ analytics card. */
export const SPEED_PERCENTILE_PRESETS = [15, 50, 85, 95];
export const DEFAULT_SPEED_PERCENTILE_RANK = 85;

/**
 * Dropdown value for the TRJ percentile card.
 * Preset ranks map to themselves; anything else (including an empty custom field) is `"custom"`.
 */
export function speedPercentileSelectValue(rank, customMode = false) {
  if (customMode) return "custom";
  const n = Number(rank);
  if (SPEED_PERCENTILE_PRESETS.includes(n)) return String(n);
  return "custom";
}

/** Card title for the selected percentile rank. */
export function formatPercentileCardLabel(rank) {
  if (rank === "" || rank == null) return "Percentile";
  return `${rank}th Percentile`;
}

/** Monday → Sunday (JS getUTCDay: 0=Sun … 6=Sat). */
export const ANALYTICS_DAYS_OF_WEEK = [
  { label: "M", value: 1, full: "Monday" },
  { label: "T", value: 2, full: "Tuesday" },
  { label: "W", value: 3, full: "Wednesday" },
  { label: "Th", value: 4, full: "Thursday" },
  { label: "F", value: 5, full: "Friday" },
  { label: "Sa", value: 6, full: "Saturday" },
  { label: "Su", value: 0, full: "Sunday" },
];

export const ALL_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

export function isAllWeekdays(selectedDays) {
  if (!Array.isArray(selectedDays) || selectedDays.length !== 7) return false;
  const set = new Set(selectedDays);
  return ALL_WEEKDAYS.every((d) => set.has(d));
}

/** True when the day-of-week multi-select is intentionally empty (show no data). */
export function hasNoWeekdaysSelected(selectedDays) {
  return Array.isArray(selectedDays) && selectedDays.length === 0;
}

export function weekdayFromDateKey(dayKey) {
  if (!dayKey || !/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return null;
  const [y, m, d] = dayKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay();
}

/** True when a single calendar day is selected (not "all"). */
export function isAnalyticsDateFilterScoped(dateFilter) {
  return Boolean(dateFilter && dateFilter !== "all");
}

/** Weekday locked by a scoped date filter, or null when date is "all". */
export function weekdayForAnalyticsDateFilter(dateFilter) {
  if (!isAnalyticsDateFilterScoped(dateFilter)) return null;
  return weekdayFromDateKey(dateFilter);
}

/** True when leaving a scoped date filter should restore all weekdays. */
export function shouldResetWeekdaysWhenDateFilterOpens(prevDateFilter, nextDateFilter) {
  return isAnalyticsDateFilterScoped(prevDateFilter) && !isAnalyticsDateFilterScoped(nextDateFilter);
}

/** Day-of-week selection implied by date + weekday filters (date wins when scoped). */
export function selectedDaysForAnalyticsDateFilter(dateFilter, selectedDays = ALL_WEEKDAYS) {
  const locked = weekdayForAnalyticsDateFilter(dateFilter);
  return locked == null ? selectedDays : [locked];
}

export function weekdayFromIso(iso) {
  return weekdayFromDateKey(intervalDateKey(iso));
}

export function weekdayFromBtLabel(label) {
  return weekdayFromDateKey(btIntervalDateKey(label));
}

/** Weekday values (0=Sun … 6=Sat) that appear in the given ISO date keys. */
export function availableWeekdaysFromDateKeys(dateKeys) {
  const set = new Set();
  for (const key of dateKeys || []) {
    const dow = weekdayFromDateKey(key);
    if (dow != null) set.add(dow);
  }
  return set;
}

/** Weekdays present in the file, or null when availability is not yet known. */
export function resolvedAvailableWeekdays(dateKeys) {
  const set = availableWeekdaysFromDateKeys(dateKeys);
  return set.size > 0 ? set : null;
}

/** Treat an empty weekday set as unknown availability (all days enabled in UI). */
export function coalesceAvailableWeekdays(availableWeekdays) {
  if (availableWeekdays == null) return null;
  const available = availableWeekdays instanceof Set
    ? availableWeekdays
    : new Set(availableWeekdays);
  return available.size > 0 ? available : null;
}

export function weekdaysSelectionEqual(a, b) {
  const left = Array.isArray(a) ? [...a].sort((x, y) => x - y) : [];
  const right = Array.isArray(b) ? [...b].sort((x, y) => x - y) : [];
  if (left.length !== right.length) return false;
  return left.every((day, index) => day === right[index]);
}

/** Sorted weekday values enabled by known file availability. */
export function enabledWeekdaysFromAvailable(availableWeekdays) {
  const available = coalesceAvailableWeekdays(availableWeekdays);
  if (available == null) return [...ALL_WEEKDAYS];
  return ALL_WEEKDAYS.filter((day) => available.has(day));
}

/** Filter BT intervals by date + day-of-week multi-select. */
export function filterBtIntervalsByAnalyticsFilters(intervals, dateFilter, selectedDays = ALL_WEEKDAYS) {
  if (hasNoWeekdaysSelected(selectedDays)) return [];
  const allDays = isAllWeekdays(selectedDays);
  return (intervals || [])
    .map((label, index) => ({ label, index }))
    .filter(({ label }) => {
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

/** Filter TRJ/MC-style rows by date + day-of-week multi-select. */
export function filterRowsByAnalyticsFilters(rows, dateFilter, selectedDays = ALL_WEEKDAYS) {
  if (hasNoWeekdaysSelected(selectedDays)) return [];
  const allDays = isAllWeekdays(selectedDays);
  return (rows || []).filter((row) => {
    const key = intervalDateKey(row.interval_start);
    if (!key) return false;
    if (dateFilter && dateFilter !== "all" && key !== dateFilter) return false;
    if (!allDays) {
      const dow = weekdayFromDateKey(key);
      if (dow == null || !selectedDays.includes(dow)) return false;
    }
    return true;
  });
}

export function toggleAnalyticsWeekday(selectedDays, dayValue) {
  const current = Array.isArray(selectedDays) ? selectedDays : ALL_WEEKDAYS;
  if (current.includes(dayValue)) {
    return current.filter((v) => v !== dayValue);
  }
  return [...current, dayValue];
}

/**
 * Drop selected weekdays that are not in the file. If no dates are known yet,
 * keep the current selection so opening Filters cannot wipe class/volume data.
 */
export function pruneSelectedWeekdays(selectedDays, availableWeekdays) {
  const available = coalesceAvailableWeekdays(availableWeekdays);
  if (available == null) {
    return Array.isArray(selectedDays) ? selectedDays : ALL_WEEKDAYS;
  }
  const current = Array.isArray(selectedDays) ? selectedDays : ALL_WEEKDAYS;
  if (hasNoWeekdaysSelected(current)) return current;
  const next = current.filter((day) => available.has(day));
  if (next.length === 0) return enabledWeekdaysFromAvailable(available);
  return next.length === current.length ? current : next;
}
