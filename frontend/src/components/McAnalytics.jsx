import { useMemo, useState } from "react";
import {
  AreaChart, Area,
  BarChart, Bar,
  LineChart, Line,
  XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer,
  PieChart, Pie, Cell, Legend,
} from "recharts";

const FHWA_NAMES = [
  "Motorcycles", "Passenger Cars", "Pickups & Vans", "Buses",
  "2-Axle Trucks", "3-Axle Trucks", "4-Axle Trucks",
  "5-Axle Single", "5-Axle Multi", "6-Axle Multi",
  "7-Axle", "8-Axle", "9+ Axle",
];
const ALL_FHWA_CLASSES = Array.from({ length: 13 }, (_, i) => `FHWA${i + 1}`);
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAYS_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function fmtTs(ts) {
  if (!ts) return "—";
  // Normalize both "2025-11-18T02:00:00+00:00" and "2025-11-18 23:00:00+00:00"
  // to "2025-11-18 23:00:00"
  return String(ts)
    .replace("T", " ")           // replace T separator with space
    .replace(/\+\d{2}:\d{2}$/, "") // strip +00:00 timezone
    .replace(/Z$/, "")           // strip trailing Z
    .trim();
}

function fmtHour(h) {
  if (h === 0) return "12am";
  if (h === 12) return "12pm";
  return h < 12 ? `${h}am` : `${h - 12}pm`;
}


function inferMovementConfigFromFileName(fileName) {
  const safe = String(fileName || "").trim();
  if (!safe) return { hasBound: false, movementOptions: [] };
  const stem = safe.replace(/\.[^/.]+$/, "");
  const parts = stem.split(/[\s_-]+/).filter(Boolean);
  const token = (parts[1] || "").toUpperCase();
  const match = token.match(/^([NSEW])B?\d*$/);
  if (!match) return { hasBound: false, movementOptions: [] };
  const bound = match[1];
  if (bound === "N" || bound === "S") return { hasBound: true, movementOptions: ["NT", "ST"] };
  if (bound === "E" || bound === "W") return { hasBound: true, movementOptions: ["ET", "WT"] };
  return { hasBound: false, movementOptions: [] };
}

function detectSuddenShifts(series) {
  if (!Array.isArray(series) || series.length < 3) {
    return {
      rises: [],
      drops: [],
      anomalies: [],
      data: Array.isArray(series) ? series : [],
      thresholds: {},
    };
  }

  const counts = series.map((d) => Number(d.count) || 0);

  // ── Median + MAD baseline (robust against outliers) ──────────────────
  // Sort a copy to find the middle value (median). Unlike the mean, one big
  // spike won't drag the baseline up and hide other anomalies.
  const sorted = [...counts].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];

  // MAD = median of |each value − median|. It's the "spread" equivalent of
  // stdDev but is not thrown off by extreme outliers.
  const deviations = counts.map((v) => Math.abs(v - median)).sort((a, b) => a - b);
  const mad = deviations.length % 2 === 0
    ? (deviations[mid - 1] + deviations[mid]) / 2
    : deviations[mid];

  // Scale MAD to be comparable to stdDev (1.4826 is the standard constant).
  const madScaled = mad * 1.4826;

  // ── Dynamic thresholds ────────────────────────────────────────────────
  // Require a value to be 3.5 scaled-MADs above/below the median to be flagged.
  // Minimum floor of 10 prevents flagging noise when the whole dataset is tiny.
  const spikeThreshold = Math.max(median + 3.5 * madScaled, 10);
  const dropThreshold  = Math.max(0, median - 3.5 * madScaled);

  // ── Minimum sample size guard ─────────────────────────────────────────
  // If fewer than 6 hours have any traffic at all, the dataset is too sparse
  // for the sigma-based check to be meaningful — skip it entirely.
  const nonZeroCount = counts.filter((v) => v > 0).length;
  const sigmaCheckEnabled = nonZeroCount >= 6;

  const anomalies = [];
  const rises = [];
  const drops = [];

  for (let i = 1; i < series.length; i++) {
    const curr = Number(series[i].count) || 0;
    const prev = Number(series[i - 1].count) || 0;
    const rawDiff = curr - prev; // kept only for display in the anomaly item

    // ── Centered neighbor baseline ────────────────────────────────────────
    // Use the average of the hour before AND the hour after as the reference
    // point instead of just the previous hour. This prevents a distorted
    // prev (already elevated or already low) from skewing the % calculation.
    // Falls back to prev alone when curr is the last point in the series.
    const next = i + 1 < series.length ? (Number(series[i + 1].count) || 0) : null;
    const neighborAvg = next !== null ? (prev + next) / 2 : prev;

    // contextDiff measures how far curr sits from its surrounding neighborhood.
    const contextDiff = curr - neighborAvg;

    // ── FIX 1: Minimum absolute change ───────────────────────────────────
    // A change of fewer than 5 vehicles vs the neighborhood is noise.
    if (Math.abs(contextDiff) < 5) continue;

    // ── FIX 2: Near-zero context guard ───────────────────────────────────
    // If the neighborhood average and current value are both below 10, we are
    // in a dead period (e.g. 2am–4am). 0→2 or 1→3 is not a traffic event.
    if (neighborAvg < 10 && curr < 10) continue;

    // ── FIX 3: Safe percentage calculation ───────────────────────────────
    // Compute % change relative to the neighbor average, not just prev.
    // Only when neighborAvg is large enough to be meaningful (> 5).
    const pctChange = neighborAvg > 5 ? (contextDiff / neighborAvg) * 100 : 0;

    // ── Rise detection ────────────────────────────────────────────────────
    // Flag if the centered jump is >200% OR the value blows past the spike
    // threshold, AND curr is at least double the dataset median.
    const isRise = (pctChange > 200 || (sigmaCheckEnabled && curr > spikeThreshold))
      && curr > median * 2;

    // ── Drop detection ────────────────────────────────────────────────────
    // Flag if the centered fall is >80% OR collapses below the drop threshold,
    // AND the neighborhood was meaningfully above the median baseline.
    const isDrop = (pctChange < -80 || (sigmaCheckEnabled && curr < dropThreshold))
      && neighborAvg > median * 1.2;

    if (isRise) {
      const item = {
        index: i,
        label: series[i].label,
        type: "spike",
        value: curr,
        change: rawDiff,
        pctChange: Math.round(pctChange),
      };
      rises.push(item);
      anomalies.push(item);
    } else if (isDrop) {
      const item = {
        index: i,
        label: series[i].label,
        type: "drop",
        value: curr,
        change: rawDiff,
        pctChange: Math.round(pctChange),
      };
      drops.push(item);
      anomalies.push(item);
    }
  }

  return {
    rises,
    drops,
    anomalies,
    data: series.map((d, i) => ({
      ...d,
      isAnomaly: anomalies.some((a) => a.index === i),
    })),
    thresholds: {
      median,
      mad,
      madScaled,
      spikeThreshold,
      dropThreshold,
      sigmaCheckEnabled,
      nonZeroCount,
    },
  };
}

function StatCard({ label, value, sub, d }) {
  return (
    <div className={`rounded-xl border px-4 py-3 ${d ? "bg-slate-800/50 border-slate-700/50" : "bg-white border-slate-200"}`}>
      <p className={`text-[10px] font-bold uppercase tracking-wider mb-1.5 ${d ? "text-slate-500" : "text-slate-400"}`}>{label}</p>
      <p className={`text-sm font-bold leading-tight truncate ${d ? "text-slate-100" : "text-slate-900"}`}>{value}</p>
      {sub && <p className={`text-[11px] mt-0.5 truncate ${d ? "text-slate-400" : "text-slate-500"}`}>{sub}</p>}
    </div>
  );
}

function ChartTip({ active, payload, label, d }) {
  if (!active || !payload?.length) return null;
  return (
    <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
      <p className={`font-semibold mb-0.5 max-w-[200px] truncate ${d ? "text-slate-300" : "text-slate-600"}`}>{label}</p>
      {payload.map((p, i) => (
        <p key={i} style={{ color: p.color }}>
          <strong>{Number(p.value).toLocaleString()}</strong> {p.name}
        </p>
      ))}
    </div>
  );
}

function ClassTip({ active, payload, label, d, totalCount = 0 }) {
  if (!active || !payload?.length) return null;
  const num = parseInt((label ?? "").replace("C", ""), 10);
  const value = Number(payload[0].value) || 0;
  const pct = totalCount > 0 ? (value / totalCount) * 100 : 0;
  return (
    <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
      <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>
        FHWA {num} — {FHWA_NAMES[num - 1] ?? label}
      </p>
      <p style={{ color: payload[0].color }}>
        <strong>{value.toLocaleString()}</strong> vehicles
      </p>
      <p className={`text-[10px] mt-0.5 ${d ? "text-slate-400" : "text-slate-500"}`}>
        {pct.toFixed(1)}% of all class counts
      </p>
    </div>
  );
}

function ChartTypeToggle({ options, selected, onToggle, d }) {
  return (
    <div className="flex gap-0.5 shrink-0">
      {options.map((opt) => {
        const isOn = selected.includes(opt.value);
        return (
          <button
            key={opt.value}
            onClick={() => onToggle(opt.value)}
            title={opt.label}
            className={`px-2 py-0.5 rounded text-[10px] font-semibold transition-all border ${
              isOn
                ? d ? "bg-sky-500/20 border-sky-500/50 text-sky-300" : "bg-blue-100 border-blue-300 text-blue-700"
                : d ? "border-slate-700 text-slate-500 hover:text-slate-300 hover:border-slate-600" : "border-slate-200 text-slate-400 hover:text-slate-600 hover:border-slate-300"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * McAnalytics — data visualization panel for MetroCount upload results.
 *
 * @param {Array} analyticsRows  Array of { id, fileName, kind, rows, run_trans_id, source_trans_id } from successful uploads.
 * @param {boolean} d            Dark mode flag.
 */
export default function McAnalytics({ analyticsRows, d }) {
  const [fileId, setFileId] = useState(() => analyticsRows[0]?.id ?? null);
  const [movement, setMovement] = useState("all");
  const [lane, setLane] = useState("all");
  const [classType, setClassType] = useState("all");
  const [direction, setDirection] = useState("all");
  const [dateFilter, setDateFilter] = useState("all");
  const [chartTab, setChartTab] = useState("overview");
  const [chartTypes, setChartTypes] = useState({
    volumeOverTime:      ["area"],
    hourlyDistribution:  ["bar"],
    classDistribution:   ["bar"],
    dayOfWeek:           ["bar"],
    classInterval:       ["stackedBar"],
    dirComparison:       ["area"],
  });
  function toggleChartType(key, type) {
    setChartTypes((prev) => {
      const cur = prev[key];
      const isOn = cur.includes(type);
      if (isOn && cur.length === 1) return prev; // keep at least one
      return { ...prev, [key]: isOn ? cur.filter((t) => t !== type) : [...cur, type] };
    });
  }

  const activeFile = useMemo(
    () => analyticsRows.find((f) => f.id === fileId) ?? analyticsRows[0],
    [analyticsRows, fileId],
  );
  const kind = (activeFile?.kind ?? "VOLUME").toLowerCase();
  const rawRows = useMemo(() => activeFile?.rows ?? [], [activeFile]);
  const fileMovementConfig = useMemo(
    () => inferMovementConfigFromFileName(activeFile?.fileName),
    [activeFile?.fileName],
  );
  const movements = useMemo(() => {
    const fromData = [...new Set(rawRows.map((r) => r.movement).filter(Boolean))].sort();
    // Filename-inferred direction is authoritative for labels (EB → ET/WT, NB → NT/ST)
    if (fileMovementConfig.hasBound && fileMovementConfig.movementOptions.length > 0) {
      return fileMovementConfig.movementOptions;
    }
    return fromData;
  }, [rawRows, fileMovementConfig]);
  const lanes = useMemo(
    () => [...new Set(rawRows.map((r) => r.lane).filter((v) => v != null))].sort((a, b) => a - b),
    [rawRows],
  );
  const classTypes = useMemo(
    () => kind === "class" ? [...new Set(rawRows.flatMap((r) => r.types || []))].sort() : [],
    [rawRows, kind],
  );
  const directions = useMemo(
    () => kind === "class" ? [...new Set(rawRows.map((r) => r.payload?.direction).filter((v) => v != null))].sort((a, b) => a - b) : [],
    [rawRows, kind],
  );
  // Available dates (for volume date filter)
  const availableDates = useMemo(() => {
    if (kind !== "volume") return [];
    const dates = new Set();
    for (const r of rawRows) {
      if (!r.interval_start) continue;
      dates.add(r.interval_start.slice(0, 10));
    }
    return [...dates].sort();
  }, [rawRows, kind]);

  const rows = useMemo(
    () =>
      rawRows.filter((r) => {
        if (movement !== "all" && r.movement !== movement) return false;
        if (lane !== "all" && String(r.lane) !== lane) return false;
        if (classType !== "all" && (!r.types || !r.types.includes(classType))) return false;
        if (direction !== "all" && String(r.payload?.direction) !== direction) return false;
        if (dateFilter !== "all" && r.interval_start?.slice(0, 10) !== dateFilter) return false;
        return true;
      }),
    [rawRows, movement, lane, classType, direction, dateFilter],
  );

  // ── Stats ──────────────────────────────────────────────────────────
  const stats = useMemo(() => {
    const total = rows.reduce((s, r) => s + (r.count_value ?? 0), 0);
    const perTs = new Map();
    for (const r of rows) {
      if (!r.interval_start) continue;
      perTs.set(r.interval_start, (perTs.get(r.interval_start) ?? 0) + (r.count_value ?? 0));
    }
    const entries = [...perTs.entries()].sort(([a], [b]) => a.localeCompare(b));
    const avg = entries.length ? Math.round(total / entries.length) : 0;
    const first = entries[0]?.[0];
    const last = entries.at(-1)?.[0];
    const fmt = (ts, opts) => (ts ? new Date(ts).toLocaleDateString("en-US", opts) : "—");
    const dateRange =
      first && last
        ? first.slice(0, 10) === last.slice(0, 10)
          ? fmt(first, { month: "short", day: "numeric", year: "numeric" })
          : `${fmt(first, { month: "short", day: "numeric" })} – ${fmt(last, { month: "short", day: "numeric", year: "numeric" })}`
        : "—";
    
    // Peak hour should match the hourly aggregation in charts (not raw timestamps)
    // Calculate from hourly buckets to match Volume Over Time chart
    const byHour = new Array(24).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      const hour = dt.getUTCHours();
      byHour[hour] += r.count_value ?? 0;
    }
    const peakHourIdx = byHour.indexOf(Math.max(...byHour));
    const peakCount = byHour[peakHourIdx];
    const peakLabel = peakCount > 0 ? fmtHour(peakHourIdx) : "—";
    
    return { total, avg, peakLabel, peakCount, dateRange };
  }, [rows, kind]);

  // ── Time Series ────────────────────────────────────────────────────
  const timeData = useMemo(() => {
    const byTs = new Map();
    for (const r of rows) {
      if (!r.interval_start) continue;
      byTs.set(r.interval_start, (byTs.get(r.interval_start) ?? 0) + (r.count_value ?? 0));
    }
    const sorted = [...byTs.entries()].sort(([a], [b]) => a.localeCompare(b));
    if (!sorted.length) return [];
    
    const spanMs = +new Date(sorted.at(-1)[0]) - +new Date(sorted[0][0]);
    
    // For spans > 7 days, group by day
    if (spanMs > 7 * 86_400_000) {
      const byDay = new Map();
      for (const [ts, v] of sorted) {
        const k = ts.slice(0, 10);
        byDay.set(k, (byDay.get(k) ?? 0) + v);
      }
      return [...byDay.entries()].map(([day, count]) => ({
        label: new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric" }),
        count,
      }));
    }
    
    // For hourly data, show all 24 hours (12am-11pm) with 0 for missing hours
    const byHour = new Array(24).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      // Use UTC methods to avoid browser timezone conversion
      // Backend stores UTC timestamps that represent local traffic counter time
      const hour = dt.getUTCHours();
      byHour[hour] += r.count_value ?? 0;
    }
    return byHour.map((count, h) => ({
      label: fmtHour(h),
      hourNum: h,
      count,
    }));
  }, [rows, kind]);

  // ── Class Distribution ─────────────────────────────────────────────
  const classData = useMemo(() => {
    if (kind !== "class") return [];
    const totals = new Array(13).fill(0);
    for (const r of rows) {
      const n = parseInt((r.types?.[0] ?? "").replace("FHWA", ""), 10);
      if (n >= 1 && n <= 13) totals[n - 1] += r.count_value ?? 0;
    }
    return totals.map((count, i) => ({ label: `C${i + 1}`, count }));
  }, [rows, kind]);

  const classTotalCount = useMemo(
    () => classData.reduce((sum, item) => sum + (item.count || 0), 0),
    [classData]
  );

  // ── Class Distribution by Time Interval (FHWA1-FHWA13) ───────────
  const classIntervalSeries = useMemo(() => {
    if (kind !== "class") return { data: [], keys: [] };

    const byHour = Array.from({ length: 24 }, () => new Array(13).fill(0));
    for (const r of rows) {
      const n = parseInt((r.types?.[0] ?? "").replace("FHWA", ""), 10);
      if (!(n >= 1 && n <= 13)) continue;
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      const hour = dt.getUTCHours();
      const value = r.count_value ?? 0;
      byHour[hour][n - 1] += value;
    }

    const keys = Array.from({ length: 13 }, (_, idx) => `FHWA${idx + 1}`);

    const data = byHour.map((arr, hour) => {
      const row = { label: fmtHour(hour), hourNum: hour };
      for (let i = 0; i < 13; i++) {
        row[`FHWA${i + 1}`] = arr[i];
      }
      return row;
    });

    return { data, keys };
  }, [rows, kind]);

  // ── Heatmap: grid[hour][dayOfWeek] ────────────────────────────────
  const heatmap = useMemo(() => {
    const grid = Array.from({ length: 24 }, () => new Array(7).fill(0));
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      const hour = dt.getUTCHours();
      const day = dt.getUTCDay();
      grid[hour][day] += r.count_value ?? 0;
    }
    const max = Math.max(...grid.flat(), 1);
    // Only show days that actually have data
    const activeDays = Array.from({ length: 7 }, (_, dow) =>
      grid.some((hourRow) => hourRow[dow] > 0)
    );
    return { grid, max, activeDays };
  }, [rows]);

  // ── Direction Comparison (for class files) ─────────────────────────
  const directionComparisonData = useMemo(() => {
    if (kind !== "class" || direction !== "all") return [];
    const byTs = new Map();
    for (const r of rawRows.filter(row => {
      if (movement !== "all" && row.movement !== movement) return false;
      if (lane !== "all" && String(row.lane) !== lane) return false;
      if (classType !== "all" && (!row.types || !row.types.includes(classType))) return false;
      return true;
    })) {
      if (!r.interval_start) continue;
      const dir = r.payload?.direction;
      if (!dir) continue;
      const key = r.interval_start;
      if (!byTs.has(key)) byTs.set(key, { ts: key, dir1: 0, dir2: 0 });
      const entry = byTs.get(key);
      if (dir === 1) entry.dir1 += r.count_value ?? 0;
      else if (dir === 2) entry.dir2 += r.count_value ?? 0;
    }
    const sorted = [...byTs.values()].sort((a, b) => a.ts.localeCompare(b.ts));
    if (!sorted.length) return [];
    
    const spanMs = +new Date(sorted.at(-1).ts) - +new Date(sorted[0].ts);
    
    // For spans > 7 days, group by day
    if (spanMs > 7 * 86_400_000) {
      const byDay = new Map();
      for (const item of sorted) {
        const k = item.ts.slice(0, 10);
        if (!byDay.has(k)) byDay.set(k, { day: k, dir1: 0, dir2: 0 });
        const entry = byDay.get(k);
        entry.dir1 += item.dir1;
        entry.dir2 += item.dir2;
      }
      return [...byDay.values()].map(({ day, dir1, dir2 }) => ({
        label: new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric" }),
        dir1,
        dir2,
      }));
    }
    
    // For hourly data, show all 24 hours (12am-11pm) with 0 for missing hours
    const byHour = Array.from({ length: 24 }, () => ({ dir1: 0, dir2: 0 }));
    const filteredRows = rawRows.filter(row => {
      if (movement !== "all" && row.movement !== movement) return false;
      if (lane !== "all" && String(row.lane) !== lane) return false;
      if (classType !== "all" && (!row.types || !row.types.includes(classType))) return false;
      return true;
    });
    for (const r of filteredRows) {
      if (!r.interval_start) continue;
      const dir = r.payload?.direction;
      if (!dir) continue;
      const dt = new Date(r.interval_start);
      // Use UTC methods to avoid browser timezone conversion
      const hour = dt.getUTCHours();
      if (dir === 1) byHour[hour].dir1 += r.count_value ?? 0;
      else if (dir === 2) byHour[hour].dir2 += r.count_value ?? 0;
    }
    return byHour.map(({ dir1, dir2 }, h) => ({
      label: fmtHour(h),
      hourNum: h,
      dir1,
      dir2,
    }));
  }, [rawRows, kind, movement, lane, classType, direction]);

  // ── Day of Week Comparison ─────────────────────────────────────────
  const dayOfWeekData = useMemo(() => {
    const byDay = new Array(7).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      // Use UTC methods to avoid browser timezone conversion
      const dow = dt.getUTCDay();
      byDay[dow] += r.count_value ?? 0;
    }
    return byDay.map((count, i) => ({ day: DAYS_FULL[i], short: DAYS[i], count }));
  }, [rows]);

  // ── Peak Hours Analysis ────────────────────────────────────────────
  const peakHoursData = useMemo(() => {
    const byHour = new Array(24).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      // Use UTC methods to avoid browser timezone conversion
      const hour = dt.getUTCHours();
      byHour[hour] += r.count_value ?? 0;
    }
    return byHour.map((count, h) => ({ hour: fmtHour(h), hourNum: h, count })).sort((a, b) => b.count - a.count);
  }, [rows]);

  // ── Hourly Volume Data (all 24 hours, 12am-11pm) ───────────────────
  const hourlyVolumeData = useMemo(() => {
    const byHour = new Array(24).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      // Use UTC methods to avoid browser timezone conversion
      const hour = dt.getUTCHours();
      byHour[hour] += r.count_value ?? 0;
    }
    return byHour.map((count, h) => ({ hour: fmtHour(h), hourNum: h, count }));
  }, [rows]);

  // ── Detail Insights (non-duplicative summary analytics) ───────────
  const detailInsights = useMemo(() => {
    if (!hourlyVolumeData.length) {
      return {
        busiest3h: null,
        quietest3h: null,
        largestRise: null,
        largestDrop: null,
        activeHours: 0,
      };
    }

    let busiest3h = { start: 0, end: 2, count: -1 };
    let quietest3h = { start: 0, end: 2, count: Number.POSITIVE_INFINITY };
    for (let i = 0; i <= 21; i++) {
      const sum3 = (hourlyVolumeData[i].count || 0) + (hourlyVolumeData[i + 1].count || 0) + (hourlyVolumeData[i + 2].count || 0);
      if (sum3 > busiest3h.count) busiest3h = { start: i, end: i + 2, count: sum3 };
      if (sum3 < quietest3h.count) quietest3h = { start: i, end: i + 2, count: sum3 };
    }

    let largestRise = null;
    let largestDrop = null;
    for (let i = 1; i < hourlyVolumeData.length; i++) {
      const prev = hourlyVolumeData[i - 1].count || 0;
      const curr = hourlyVolumeData[i].count || 0;
      const delta = curr - prev;
      if (!largestRise || delta > largestRise.delta) {
        largestRise = { from: hourlyVolumeData[i - 1].hour, to: hourlyVolumeData[i].hour, delta };
      }
      if (!largestDrop || delta < largestDrop.delta) {
        largestDrop = { from: hourlyVolumeData[i - 1].hour, to: hourlyVolumeData[i].hour, delta };
      }
    }

    const activeHours = hourlyVolumeData.filter((h) => (h.count || 0) > 0).length;

    return { busiest3h, quietest3h, largestRise, largestDrop, activeHours };
  }, [hourlyVolumeData]);

  // ── Sudden Shift Metrics (used in charts + data quality) ──────────
  const suddenShiftMetrics = useMemo(() => detectSuddenShifts(timeData), [timeData]);

  // ── Data Quality Analysis ──────────────────────────────────────────
  const dataQuality = useMemo(() => {
    const issues = {
      missingTimestamps: 0,
      missingIntervalTimestamps: [],
      nullValues: 0,
      nullValueRows: [],
      negativeValues: 0,
      negativeValueRows: [],
      nonNumericalValues: 0,
      nonNumericalValueRows: [],
      duplicateTimestamps: [],
      zeroValues: 0,
      suddenRiseCount: suddenShiftMetrics.rises.length,
      suddenDropCount: suddenShiftMetrics.drops.length,
    };
    const seenTimestamps = new Map();
    const hourlyKeys = new Set();
    const observedDates = new Set();

    for (const r of rawRows) {
      // Missing or null timestamps
      if (!r.interval_start) {
        issues.missingTimestamps++;
        continue;
      }

      const dtForKey = new Date(r.interval_start);
      if (!Number.isNaN(dtForKey.getTime())) {
        const y = dtForKey.getUTCFullYear();
        const m = String(dtForKey.getUTCMonth() + 1).padStart(2, "0");
        const d = String(dtForKey.getUTCDate()).padStart(2, "0");
        const h = String(dtForKey.getUTCHours()).padStart(2, "0");
        const dateKey = `${y}-${m}-${d}`;
        const hourKey = `${dateKey}T${h}:00:00+00:00`;
        observedDates.add(dateKey);
        hourlyKeys.add(hourKey);
      }
      
      // Duplicate timestamps (must have same timestamp, movement, lane, AND direction)
      // For class files: direction is in payload.direction (1 or 2)
      // For volume files: direction is typically not present, use lane
      const direction = r.payload?.direction || null;
      // For CLASS files include FHWA class in duplicate detection
      const classKey =
        kind === "class"
          ? (r.types || []).sort().join(",")
          : "";

      const tsKey = [
        r.interval_start,
        r.movement,
        r.lane,
        direction,
        classKey,
      ].join("|");
      if (seenTimestamps.has(tsKey)) {
        issues.duplicateTimestamps.push({
          timestamp: r.interval_start,
          movement: r.movement,
          lane: r.lane,
          direction: direction,
        });
      }
      seenTimestamps.set(tsKey, true);
      
      const val = r.count_value;
      
      // Null/undefined values
      if (val == null) {
        issues.nullValues++;
        issues.nullValueRows.push({ timestamp: r.interval_start, movement: r.movement, lane: r.lane });
        continue;
      }
      
      // Non-numerical values
      if (typeof val !== 'number' || isNaN(val)) {
        issues.nonNumericalValues++;
        issues.nonNumericalValueRows.push({ timestamp: r.interval_start, movement: r.movement, lane: r.lane, value: String(val) });
        continue;
      }
      
      // Negative values
      if (val < 0) {
        issues.negativeValues++;
        issues.negativeValueRows.push({ timestamp: r.interval_start, movement: r.movement, lane: r.lane, value: val });
      }
      
      // Zero values
      if (val === 0) {
        issues.zeroValues++;
      }
    }

    // Missing timestamp intervals: verify each observed date has full 00:00..23:00 coverage.
    for (const dateKey of observedDates) {
      for (let h = 0; h < 24; h++) {
        const hh = String(h).padStart(2, "0");
        const expectedKey = `${dateKey}T${hh}:00:00+00:00`;
        if (!hourlyKeys.has(expectedKey)) {
          issues.missingIntervalTimestamps.push(expectedKey);
        }
      }
    }

    issues.missingTimestamps += issues.missingIntervalTimestamps.length;

    const totalIssues = 
      issues.missingTimestamps + 
      issues.nullValues + 
      issues.negativeValues + 
      issues.nonNumericalValues + 
      issues.duplicateTimestamps.length + 
      issues.suddenRiseCount +
      issues.suddenDropCount;

    return { 
      ...issues, 
      totalIssues,
      totalRows: rawRows.length,
      qualityScore: rawRows.length > 0 
        ? Math.max(0, Math.round(((rawRows.length - totalIssues) / rawRows.length) * 100))
        : 100,
    };
  }, [rawRows, suddenShiftMetrics]);

  // ── Anomaly Detection (Volume Over Time) ───────────────────────────
  const volumeAnomalies = suddenShiftMetrics;

  // ── Styles ─────────────────────────────────────────────────────────
  const card = d ? "rounded-xl border bg-slate-800/50 border-slate-700/50" : "rounded-xl border bg-white border-slate-200";
  const accentColor = d ? "#38bdf8" : "#3b82f6";
  const accentStroke = d ? "#0ea5e9" : "#2563eb";
  const barColor = d ? "#818cf8" : "#6366f1";
  const axisColor = d ? "#64748b" : "#94a3b8";
  const gridColor = d ? "rgba(71,85,105,0.2)" : "rgba(148,163,184,0.15)";
  const secTitle = `text-[10px] font-bold uppercase tracking-wider mb-3 ${d ? "text-slate-500" : "text-slate-400"}`;
  const chipBase = "text-[11px] px-2.5 py-0.5 rounded-full border font-medium cursor-pointer select-none transition-all duration-150";
  const chipOn = d ? "bg-sky-500/20 border-sky-400/60 text-sky-300" : "bg-blue-100 border-blue-300 text-blue-700";
  const chipOff = d ? "border-slate-600/50 text-slate-400 hover:border-slate-500 hover:text-slate-300" : "border-slate-200 text-slate-500 hover:border-slate-300";
  const heatLow = d ? "rgba(30,41,59,0.4)" : "rgba(241,245,249,0.8)";
  const heatHigh = d ? [56, 189, 248] : [37, 99, 235];

  function heatBg(val) {
    if (!val) return heatLow;
    const alpha = Math.min(1, 0.1 + (val / heatmap.max) * 0.9);
    return `rgba(${heatHigh[0]},${heatHigh[1]},${heatHigh[2]},${alpha.toFixed(2)})`;
  }

  const noData = rows.length === 0;

  if (!analyticsRows.length) {
    return (
      <div className={`${card} px-4 py-10 text-center`}>
        <p className={`text-sm ${d ? "text-slate-400" : "text-slate-500"}`}>
          No analytics data available — only successfully processed files with count data appear here.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* ── Filter Bar ──────────────────────────────────────────────── */}
      <div className={`${card} px-4 py-3 flex flex-wrap gap-x-4 gap-y-2 items-center`}>
        {/* File selector */}
        {analyticsRows.length === 1 ? (
          <div className="flex items-center gap-2 min-w-0">
            <span className={`text-[10px] font-bold uppercase tracking-wider shrink-0 ${d ? "text-slate-500" : "text-slate-400"}`}>
              File
            </span>
            <span className={`text-xs font-medium truncate max-w-[200px] ${d ? "text-slate-300" : "text-slate-700"}`}>
              {activeFile?.fileName ?? "—"}
            </span>
          </div>
        ) : analyticsRows.length > 1 ? (
          <div className="flex items-center gap-2 min-w-0">
            <span className={`text-[10px] font-bold uppercase tracking-wider shrink-0 ${d ? "text-slate-500" : "text-slate-400"}`}>
              File
            </span>
            <select
              value={activeFile?.id ?? ""}
              onChange={(e) => { setFileId(e.target.value); setMovement("all"); setLane("all"); setClassType("all"); setDirection("all"); setDateFilter("all"); }}
              className={`text-xs rounded-lg border px-2 py-1 min-w-0 max-w-[180px] truncate outline-none ${d ? "bg-slate-700 border-slate-600 text-slate-100" : "bg-white border-slate-300 text-slate-800"}`}
            >
              {analyticsRows.map((f) => (
                <option key={f.id} value={f.id}>{f.fileName}</option>
              ))}
            </select>
          </div>
        ) : null}

        {/* Direction filter */}
        {movements.length > 1 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>Dir</span>
            {["all", ...movements].map((m) => (
              <button key={m} onClick={() => setMovement(m)} className={`${chipBase} ${movement === m ? chipOn : chipOff}`}>
                {m === "all" ? "All" : m}
              </button>
            ))}
          </div>
        )}

        {/* Lane filter */}
        {lanes.length > 1 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>Lane</span>
            {["all", ...lanes.map(String)].map((l) => (
              <button key={l} onClick={() => setLane(l)} className={`${chipBase} ${lane === l ? chipOn : chipOff}`}>
                {l === "all" ? "All" : `L${l}`}
              </button>
            ))}
          </div>
        )}

        {/* Date filter (for volume files with multi-day data) */}
        {kind === "volume" && availableDates.length > 1 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>Date</span>
            <select
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className={`text-xs rounded-lg border px-2 py-1 outline-none ${d ? "bg-slate-700 border-slate-600 text-slate-100" : "bg-white border-slate-300 text-slate-800"}`}
            >
              <option value="all">All Dates</option>
              {availableDates.map((dt) => (
                <option key={dt} value={dt}>
                  {new Date(dt + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                </option>
              ))}
            </select>
          </div>
        )}
        {kind === "class" && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>Class</span>
            <select
              value={classType}
              onChange={(e) => setClassType(e.target.value)}
              className={`text-xs rounded-lg border px-2 py-1 outline-none ${d ? "bg-slate-700 border-slate-600 text-slate-100" : "bg-white border-slate-300 text-slate-800"}`}
            >
              <option value="all">All Classes</option>
              {ALL_FHWA_CLASSES.map((ct) => (
                <option key={ct} value={ct}>{ct}</option>
              ))}
            </select>
          </div>
        )}

        {/* Kind badge */}
        <span className={`ml-auto text-[10px] px-2.5 py-0.5 rounded-full border font-semibold shrink-0 ${
          kind === "class"
            ? d ? "bg-violet-900/30 border-violet-600/50 text-violet-300" : "bg-violet-50 border-violet-200 text-violet-700"
            : d ? "bg-sky-900/30 border-sky-600/50 text-sky-300" : "bg-sky-50 border-sky-200 text-sky-700"
        }`}>
          {kind.toUpperCase()}
        </span>
      </div>

      {noData ? (
        <div className={`${card} px-4 py-10 text-center`}>
          <p className={`text-sm ${d ? "text-slate-400" : "text-slate-500"}`}>No data matches the current filters.</p>
        </div>
      ) : (
        <>
          {/* ── Stats Row ─────────────────────────────────────────────── */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <StatCard label="Total Count" value={stats.total.toLocaleString()} d={d} />
            <StatCard label="Avg Count/Hour" value={stats.avg.toLocaleString()} d={d} />
            <StatCard
              label="Peak Hour"
              value={stats.peakLabel}
              sub={stats.peakCount ? `${stats.peakCount.toLocaleString()} vehicles` : undefined}
              d={d}
            />
            <StatCard label="Date Range" value={stats.dateRange} d={d} />
          </div>

          {/* ── Chart View Tabs ────────────────────────────────────────── */}
          <div className={`flex gap-1 rounded-xl border overflow-hidden ${d ? "bg-slate-800/30 border-slate-700/50" : "bg-slate-50 border-slate-200"}`}>
            {[
              { id: "overview", label: "Overview" },
              { id: "distribution", label: "Distribution" },
              ...(kind === "class" && direction === "all" ? [{ id: "comparison", label: "Dir Comparison" }] : []),
              { id: "details", label: "Details" },
              { id: "quality", label: "Data Quality", badge: dataQuality.totalIssues > 0 ? dataQuality.totalIssues : null },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setChartTab(tab.id)}
                className={`flex-1 px-4 py-2 text-xs font-semibold transition-all duration-150 relative ${
                  chartTab === tab.id
                    ? d
                      ? "bg-slate-700 text-slate-100"
                      : "bg-white text-slate-900 shadow-sm"
                    : d
                    ? "text-slate-400 hover:text-slate-200"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {tab.label}
                {tab.badge != null && (
                  <span className={`ml-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-bold ${
                    d ? "bg-red-500/20 text-red-300" : "bg-red-100 text-red-700"
                  }`}>
                    {tab.badge}
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* ── Overview Tab ──────────────────────────────────────────── */}
          {chartTab === "overview" && (
            <div className="space-y-4">
              {/* Volume Over Time */}
              <div className={`${card} p-4`}>
                <div className="flex items-center justify-between mb-3">
                  <p className={secTitle}>Volume Over Time</p>
                  <div className="flex items-center gap-2 flex-wrap justify-end">
                    {volumeAnomalies.anomalies.length > 0 && (
                      <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${
                        d ? "bg-amber-900/30 border-amber-600/50 text-amber-300" : "bg-amber-50 border-amber-200 text-amber-700"
                      }`}>
                        {volumeAnomalies.anomalies.length} anomal{volumeAnomalies.anomalies.length === 1 ? "y" : "ies"} detected
                      </span>
                    )}
                    <ChartTypeToggle
                      options={[{value:"area",label:"Area"},{value:"line",label:"Line"},{value:"bar",label:"Bar"}]}
                      selected={chartTypes.volumeOverTime}
                      onToggle={(t) => toggleChartType("volumeOverTime", t)}
                      d={d}
                    />
                  </div>
                </div>
                {chartTypes.volumeOverTime.map((type, ci) => {
                  const anomalyTooltip = (props) => {
                    if (!props.active || !props.payload?.length) return null;
                    const pd = props.payload[0].payload;
                    const anomaly = volumeAnomalies.anomalies.find((a) => a.label === pd.label);
                    return (
                      <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
                        <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>{pd.label}</p>
                        <p style={{ color: props.payload[0].color }}><strong>{Number(pd.count).toLocaleString()}</strong> vehicles</p>
                        {anomaly && <p className={`mt-1 text-[10px] font-semibold ${anomaly.type === "spike" ? "text-red-500" : "text-orange-500"}`}>⚠ {anomaly.type === "spike" ? "Spike" : "Drop"}: {anomaly.pctChange > 0 ? "+" : ""}{anomaly.pctChange}%</p>}
                      </div>
                    );
                  };
                  const anomalyDot = (props) => {
                    const { cx, cy, payload } = props;
                    if (!payload.isAnomaly) return null;
                    const anomaly = volumeAnomalies.anomalies.find((a) => a.label === payload.label);
                    return <circle cx={cx} cy={cy} r={5} fill={anomaly?.type === "spike" ? "#ef4444" : "#f97316"} stroke={d ? "#1e293b" : "#ffffff"} strokeWidth={2} />;
                  };
                  const sharedAxis = (
                    <>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={type === "bar" ? false : undefined} />
                      <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} interval={0} angle={-45} textAnchor="end" height={60} />
                      <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
                      <Tooltip content={anomalyTooltip} />
                    </>
                  );
                  return (
                    <div key={type} className={ci > 0 ? `mt-4 pt-4 border-t ${d ? "border-slate-700/50" : "border-slate-200"}` : ""}>
                      <ResponsiveContainer width="100%" height={240}>
                        {type === "area" ? (
                          <AreaChart data={volumeAnomalies.data} margin={{ top: 4, right: 4, bottom: 0, left: -10 }}>
                            <defs>
                              <linearGradient id="mcAreaGrad" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="5%" stopColor={accentColor} stopOpacity={0.3} />
                                <stop offset="95%" stopColor={accentColor} stopOpacity={0} />
                              </linearGradient>
                            </defs>
                            {sharedAxis}
                            <Area type="monotone" dataKey="count" name="vehicles" stroke={accentStroke} strokeWidth={2} fill="url(#mcAreaGrad)" dot={anomalyDot} activeDot={{ r: 4, fill: accentStroke }} />
                          </AreaChart>
                        ) : type === "line" ? (
                          <LineChart data={volumeAnomalies.data} margin={{ top: 4, right: 4, bottom: 0, left: -10 }}>
                            {sharedAxis}
                            <Line type="monotone" dataKey="count" name="vehicles" stroke={accentStroke} strokeWidth={2} dot={anomalyDot} activeDot={{ r: 4, fill: accentStroke }} />
                          </LineChart>
                        ) : (
                          <BarChart data={volumeAnomalies.data} margin={{ top: 4, right: 4, bottom: 0, left: -10 }}>
                            {sharedAxis}
                            <Bar dataKey="count" name="vehicles" fill={accentColor} radius={[2, 2, 0, 0]} />
                          </BarChart>
                        )}
                      </ResponsiveContainer>
                    </div>
                  );
                })}
                {volumeAnomalies.anomalies.length > 0 && (
                  <div className={`mt-3 pt-3 border-t ${d ? "border-slate-700/50" : "border-slate-200"}`}>
                    <p className={`text-[10px] font-bold uppercase tracking-wider mb-2 ${d ? "text-slate-500" : "text-slate-400"}`}>
                      Detected Anomalies ({volumeAnomalies.anomalies.length})
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-32 overflow-y-auto">
                      {volumeAnomalies.anomalies.map((anomaly, idx) => (
                        <div key={idx} className={`rounded-lg border px-2.5 py-2 flex items-center gap-2 ${d ? "bg-slate-700/30 border-slate-600/50" : "bg-slate-50 border-slate-200"}`}>
                          <div className="flex items-center gap-1.5 flex-1 min-w-0">
                            <span className={`w-2 h-2 rounded-full shrink-0 ${anomaly.type === "spike" ? "bg-red-500" : "bg-orange-500"}`} />
                            <span className={`text-xs font-semibold ${d ? "text-slate-200" : "text-slate-800"}`}>{anomaly.label}</span>
                            <span className={`text-[10px] px-1 py-0.5 rounded ${anomaly.type === "spike" ? (d ? "bg-red-500/20 text-red-300" : "bg-red-100 text-red-700") : (d ? "bg-orange-500/20 text-orange-300" : "bg-orange-100 text-orange-700")}`}>
                              {anomaly.type === "spike" ? "↑" : "↓"}{Math.abs(anomaly.pctChange)}%
                            </span>
                          </div>
                          <span className={`text-xs font-bold shrink-0 ${d ? "text-slate-100" : "text-slate-900"}`}>{anomaly.value.toLocaleString()}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Heatmap — only rows with data are shown */}
              <div className={`${card} p-4`}>
                <p className={secTitle}>Traffic Pattern — Hour × Day of Week</p>
                <div className="overflow-x-auto">
                  <div className="inline-flex flex-col gap-[3px] min-w-max">
                    <div className="flex gap-[3px]">
                      <div className="w-9" />
                      {Array.from({ length: 24 }, (_, h) => (
                        <div key={h} className={`w-7 text-center text-[9px] leading-none ${d ? "text-slate-500" : "text-slate-400"}`}>
                          {h % 3 === 0 ? fmtHour(h) : ""}
                        </div>
                      ))}
                    </div>
                    {DAYS.map((day, dow) => {
                      if (!heatmap.activeDays[dow]) return null;
                      return (
                        <div key={day} className="flex gap-[3px] items-center">
                          <div className={`w-9 text-[10px] font-medium text-right pr-1.5 ${d ? "text-slate-400" : "text-slate-500"}`}>{day}</div>
                          {Array.from({ length: 24 }, (_, h) => {
                            const val = heatmap.grid[h][dow];
                            return (
                              <div key={h} title={`${day} ${fmtHour(h)} → ${val.toLocaleString()}`} className="w-7 h-6 rounded-[3px] transition-opacity" style={{ backgroundColor: heatBg(val) }} />
                            );
                          })}
                        </div>
                      );
                    })}
                    <div className="flex items-center gap-2 mt-2 pl-9">
                      <span className={`text-[9px] ${d ? "text-slate-500" : "text-slate-400"}`}>Low</span>
                      <div className="w-20 h-2 rounded-full" style={{ background: d ? `linear-gradient(to right, rgba(30,41,59,0.4), rgba(${heatHigh.join(",")},0.5), rgba(${heatHigh.join(",")},1))` : `linear-gradient(to right, rgba(241,245,249,0.8), rgba(${heatHigh.join(",")},0.4), rgba(${heatHigh.join(",")},1))` }} />
                      <span className={`text-[9px] ${d ? "text-slate-500" : "text-slate-400"}`}>High ({heatmap.max.toLocaleString()})</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Class Type by Time Interval (class files only) */}
              {kind === "class" && classIntervalSeries.keys.length > 0 && (
                <div className={`${card} p-4`}>
                  <div className="flex items-center justify-between mb-3">
                    <p className={secTitle}>Class Type by Time Interval</p>
                    <ChartTypeToggle
                      options={[{value:"stackedBar",label:"Stacked"},{value:"line",label:"Line"}]}
                      selected={chartTypes.classInterval}
                      onToggle={(t) => toggleChartType("classInterval", t)}
                      d={d}
                    />
                  </div>
                  {chartTypes.classInterval.map((type, ci) => (
                    <div key={type} className={ci > 0 ? `mt-4 pt-4 border-t ${d ? "border-slate-700/50" : "border-slate-200"}` : ""}>
                      <ResponsiveContainer width="100%" height={260}>
                        {type === "stackedBar" ? (
                          <BarChart data={classIntervalSeries.data} margin={{ top: 4, right: 4, bottom: 0, left: -10 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                            <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 9 }} tickLine={false} axisLine={false} interval={0} angle={-45} textAnchor="end" height={60} />
                            <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
                            <Tooltip content={(props) => <ChartTip {...props} d={d} />} />
                            <Legend wrapperStyle={{ fontSize: 10 }} />
                            {classIntervalSeries.keys.map((key, idx) => (
                              <Bar key={key} dataKey={key} stackId="class" name={key} fill={[d?"#60a5fa":"#2563eb",d?"#34d399":"#059669",d?"#f59e0b":"#d97706",d?"#a78bfa":"#7c3aed",d?"#fb7185":"#e11d48",d?"#94a3b8":"#475569",d?"#22d3ee":"#0891b2",d?"#f472b6":"#be185d",d?"#facc15":"#ca8a04",d?"#4ade80":"#16a34a",d?"#c084fc":"#9333ea",d?"#f87171":"#dc2626",d?"#2dd4bf":"#0f766e"][idx%13]} />
                            ))}
                          </BarChart>
                        ) : (
                          <LineChart data={classIntervalSeries.data} margin={{ top: 4, right: 4, bottom: 0, left: -10 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                            <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 9 }} tickLine={false} axisLine={false} interval={0} angle={-45} textAnchor="end" height={60} />
                            <YAxis tick={{ fill: axisColor, fontSize: 10 }} tickLine={false} axisLine={false} />
                            <Tooltip content={(props) => <ChartTip {...props} d={d} />} />
                            <Legend wrapperStyle={{ fontSize: 10 }} />
                            {classIntervalSeries.keys.map((key, idx) => (
                              <Line key={key} type="monotone" dataKey={key} name={key} stroke={[d?"#60a5fa":"#2563eb",d?"#34d399":"#059669",d?"#f59e0b":"#d97706",d?"#a78bfa":"#7c3aed",d?"#fb7185":"#e11d48",d?"#94a3b8":"#475569",d?"#22d3ee":"#0891b2",d?"#f472b6":"#be185d",d?"#facc15":"#ca8a04",d?"#4ade80":"#16a34a",d?"#c084fc":"#9333ea",d?"#f87171":"#dc2626",d?"#2dd4bf":"#0f766e"][idx%13]} strokeWidth={1.5} dot={false} />
                            ))}
                          </LineChart>
                        )}
                      </ResponsiveContainer>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ── Distribution Tab ─────────────────────────────────────── */}
          {chartTab === "distribution" && (
            <div
              className={`grid gap-4 grid-cols-1 ${
                kind === "class" ? "lg:grid-cols-2" : ""
              }`}
            >
              {/* Class Distribution */}
              {kind === "class" && (
                <div className={`${card} p-4`}>
                  <p className={secTitle}>Class Distribution</p>
                  <ResponsiveContainer width="100%" height={240}>
                    <BarChart data={classData} margin={{ top: 4, right: 4, bottom: 0, left: -10 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: axisColor, fontSize: 10 }}
                        tickLine={false}
                        axisLine={false}
                        interval={0}
                      />
                      <YAxis
                        tick={{ fill: axisColor, fontSize: 10 }}
                        tickLine={false}
                        axisLine={false}
                      />
                      <Tooltip content={(props) => <ClassTip {...props} d={d} totalCount={classTotalCount} />} />
                      <Bar dataKey="count" name="vehicles" fill={barColor} radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}

              
              {/* Hourly Distribution — volume files, shown first */}
              {kind === "volume" && (
              <div className={`${card} p-4 lg:col-span-2`}>
                <p className={secTitle}>Hourly Distribution (24-Hour)</p>
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={hourlyVolumeData} margin={{ top: 4, right: 4, bottom: 0, left: -10 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    <XAxis
                      dataKey="hour"
                      tick={{ fill: axisColor, fontSize: 9 }}
                      tickLine={false}
                      axisLine={false}
                      interval={0}
                      angle={-45}
                      textAnchor="end"
                      height={60}
                    />
                    <YAxis
                      tick={{ fill: axisColor, fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip content={(props) => <ChartTip {...props} d={d} />} />
                    <Bar dataKey="count" name="vehicles" fill={d ? "#ec4899" : "#db2777"} radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              )}

              {/* Day of Week Distribution */}
              <div className={`${card} p-4`}>
                <p className={secTitle}>Day of Week Distribution</p>
                <ResponsiveContainer width="100%" height={240}>
                  <BarChart data={dayOfWeekData} margin={{ top: 4, right: 4, bottom: 0, left: -10 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    <XAxis
                      dataKey="short"
                      tick={{ fill: axisColor, fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      interval={0}
                    />
                    <YAxis
                      tick={{ fill: axisColor, fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip content={(props) => <ChartTip {...props} d={d} />} />
                    <Bar dataKey="count" name="vehicles" fill={d ? "#10b981" : "#059669"} radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              {/* Class Mix by Time Interval */}
              {kind === "class" && classIntervalSeries.keys.length > 0 && (
                <div className={`${card} p-4 lg:col-span-2`}>
                  <p className={secTitle}>Class Type by Time Interval</p>
                  <ResponsiveContainer width="100%" height={260}>
                    <BarChart data={classIntervalSeries.data} margin={{ top: 4, right: 4, bottom: 0, left: -10 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: axisColor, fontSize: 9 }}
                        tickLine={false}
                        axisLine={false}
                        interval={0}
                        angle={-45}
                        textAnchor="end"
                        height={60}
                      />
                      <YAxis
                        tick={{ fill: axisColor, fontSize: 10 }}
                        tickLine={false}
                        axisLine={false}
                      />
                      <Tooltip content={(props) => <ChartTip {...props} d={d} />} />
                      <Legend wrapperStyle={{ fontSize: 10 }} />
                      {classIntervalSeries.keys.map((key, idx) => (
                        <Bar
                          key={key}
                          dataKey={key}
                          stackId="class"
                          name={key}
                          fill={[
                            d ? "#60a5fa" : "#2563eb",
                            d ? "#34d399" : "#059669",
                            d ? "#f59e0b" : "#d97706",
                            d ? "#a78bfa" : "#7c3aed",
                            d ? "#fb7185" : "#e11d48",
                            d ? "#94a3b8" : "#475569",
                            d ? "#22d3ee" : "#0891b2",
                            d ? "#f472b6" : "#be185d",
                            d ? "#facc15" : "#ca8a04",
                            d ? "#4ade80" : "#16a34a",
                            d ? "#c084fc" : "#9333ea",
                            d ? "#f87171" : "#dc2626",
                            d ? "#2dd4bf" : "#0f766e",
                          ][idx % 13]}
                        />
                      ))}
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          )}
          {chartTab === "comparison" && kind === "class" && direction === "all" && (
            <div className="space-y-4">
              {/* Direction Comparison */}
              <div className={`${card} p-4`}>
                <p className={secTitle}>Direction 1 vs Direction 2</p>
                <ResponsiveContainer width="100%" height={260}>
                  <AreaChart data={directionComparisonData} margin={{ top: 4, right: 4, bottom: 0, left: -10 }}>
                    <defs>
                      <linearGradient id="dir1Grad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="#f59e0b" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="dir2Grad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#8b5cf6" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="#8b5cf6" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: axisColor, fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      interval={0}
                      angle={-45}
                      textAnchor="end"
                      height={60}
                    />
                    <YAxis
                      tick={{ fill: axisColor, fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip content={(props) => <ChartTip {...props} d={d} />} />
                    <Area
                      type="monotone"
                      dataKey="dir1"
                      name="Direction 1"
                      stroke="#f59e0b"
                      strokeWidth={2}
                      fill="url(#dir1Grad)"
                      dot={false}
                    />
                    <Area
                      type="monotone"
                      dataKey="dir2"
                      name="Direction 2"
                      stroke="#8b5cf6"
                      strokeWidth={2}
                      fill="url(#dir2Grad)"
                      dot={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>

              {/* Direction Stats Comparison */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className={`${card} px-4 py-3`}>
                  <p className={`text-[10px] font-bold uppercase tracking-wider mb-2 ${d ? "text-amber-500" : "text-amber-600"}`}>
                    Direction 1
                  </p>
                  <p className={`text-2xl font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>
                    {directionComparisonData.reduce((sum, item) => sum + item.dir1, 0).toLocaleString()}
                  </p>
                  <p className={`text-xs mt-1 ${d ? "text-slate-400" : "text-slate-500"}`}>Total vehicles</p>
                </div>
                <div className={`${card} px-4 py-3`}>
                  <p className={`text-[10px] font-bold uppercase tracking-wider mb-2 ${d ? "text-purple-500" : "text-purple-600"}`}>
                    Direction 2
                  </p>
                  <p className={`text-2xl font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>
                    {directionComparisonData.reduce((sum, item) => sum + item.dir2, 0).toLocaleString()}
                  </p>
                  <p className={`text-xs mt-1 ${d ? "text-slate-400" : "text-slate-500"}`}>Total vehicles</p>
                </div>
              </div>
            </div>
          )}

          {/* ── Details Tab ──────────────────────────────────────────── */}
          {chartTab === "details" && (
            <div className="space-y-4">
              {/* Peak Hours Analysis */}
              <div className={`${card} p-4`}>
                <p className={secTitle}>Top 10 Peak Hours</p>
                <div className="space-y-2">
                  {peakHoursData.slice(0, 10).map((item, idx) => {
                    const maxCount = peakHoursData[0]?.count || 1;
                    const pct = (item.count / maxCount) * 100;
                    return (
                      <div key={idx} className="flex items-center gap-3">
                        <div className={`text-[11px] font-semibold w-7 text-right ${d ? "text-slate-400" : "text-slate-500"}`}>
                          #{idx + 1}
                        </div>
                        <div className={`text-xs font-medium w-12 ${d ? "text-slate-300" : "text-slate-700"}`}>
                          {item.hour}
                        </div>
                        <div className="flex-1 relative h-6 rounded-md overflow-hidden" style={{ backgroundColor: d ? "rgba(71,85,105,0.3)" : "rgba(226,232,240,0.8)" }}>
                          <div
                            className="absolute inset-y-0 left-0 transition-all duration-300"
                            style={{
                              width: `${pct}%`,
                              backgroundColor: d ? "#3b82f6" : "#2563eb",
                            }}
                          />
                          <div className={`absolute inset-0 flex items-center px-2 text-xs font-semibold ${d ? "text-slate-200" : "text-slate-800"}`}>
                            {item.count.toLocaleString()} vehicles
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Operational Insights */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className={`${card} px-4 py-3`}>
                  <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${d ? "text-slate-500" : "text-slate-400"}`}>Busiest 3-Hour Window</p>
                  <p className={`text-sm font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>
                    {detailInsights.busiest3h ? `${fmtHour(detailInsights.busiest3h.start)} - ${fmtHour(detailInsights.busiest3h.end)}` : "—"}
                  </p>
                  <p className={`text-xs ${d ? "text-slate-400" : "text-slate-500"}`}>
                    {detailInsights.busiest3h ? `${detailInsights.busiest3h.count.toLocaleString()} vehicles` : "No data"}
                  </p>
                </div>
                <div className={`${card} px-4 py-3`}>
                  <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${d ? "text-slate-500" : "text-slate-400"}`}>Quietest 3-Hour Window</p>
                  <p className={`text-sm font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>
                    {detailInsights.quietest3h ? `${fmtHour(detailInsights.quietest3h.start)} - ${fmtHour(detailInsights.quietest3h.end)}` : "—"}
                  </p>
                  <p className={`text-xs ${d ? "text-slate-400" : "text-slate-500"}`}>
                    {detailInsights.quietest3h ? `${detailInsights.quietest3h.count.toLocaleString()} vehicles` : "No data"}
                  </p>
                </div>
                <div className={`${card} px-4 py-3`}>
                  <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${d ? "text-slate-500" : "text-slate-400"}`}>Largest Hourly Rise</p>
                  <p className={`text-sm font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>
                    {detailInsights.largestRise ? `${detailInsights.largestRise.from} -> ${detailInsights.largestRise.to}` : "—"}
                  </p>
                  <p className={`text-xs ${d ? "text-emerald-400" : "text-emerald-600"}`}>
                    {detailInsights.largestRise ? `+${detailInsights.largestRise.delta.toLocaleString()} vehicles` : "No data"}
                  </p>
                </div>
                <div className={`${card} px-4 py-3`}>
                  <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${d ? "text-slate-500" : "text-slate-400"}`}>Largest Hourly Drop</p>
                  <p className={`text-sm font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>
                    {detailInsights.largestDrop ? `${detailInsights.largestDrop.from} -> ${detailInsights.largestDrop.to}` : "—"}
                  </p>
                  <p className={`text-xs ${d ? "text-rose-400" : "text-rose-600"}`}>
                    {detailInsights.largestDrop ? `${detailInsights.largestDrop.delta.toLocaleString()} vehicles` : "No data"}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* ── Data Quality Tab ──────────────────────────────────────── */}
          {chartTab === "quality" && (
            <div className="space-y-4">
              {/* Quality Score Overview */}
              <div className={`${card} p-4`}>
                <div className="flex items-center justify-between mb-4">
                  <p className={secTitle}>Data Quality Score</p>
                  <span className={`text-3xl font-bold ${
                    dataQuality.qualityScore >= 95 ? (d ? "text-green-400" : "text-green-600") :
                    dataQuality.qualityScore >= 85 ? (d ? "text-yellow-400" : "text-yellow-600") :
                    (d ? "text-red-400" : "text-red-600")
                  }`}>
                    {dataQuality.qualityScore}%
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className={`rounded-lg border px-3 py-2 ${d ? "bg-slate-700/30 border-slate-600/50" : "bg-slate-50 border-slate-200"}`}>
                    <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${d ? "text-slate-400" : "text-slate-500"}`}>Total Rows</p>
                    <p className={`text-lg font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>{dataQuality.totalRows.toLocaleString()}</p>
                  </div>
                  <div className={`rounded-lg border px-3 py-2 ${d ? "bg-slate-700/30 border-slate-600/50" : "bg-slate-50 border-slate-200"}`}>
                    <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${d ? "text-slate-400" : "text-slate-500"}`}>Total Issues</p>
                    <p className={`text-lg font-bold ${dataQuality.totalIssues > 0 ? (d ? "text-red-400" : "text-red-600") : (d ? "text-green-400" : "text-green-600")}`}>
                      {dataQuality.totalIssues.toLocaleString()}
                    </p>
                  </div>
                  <div className={`rounded-lg border px-3 py-2 ${d ? "bg-slate-700/30 border-slate-600/50" : "bg-slate-50 border-slate-200"}`}>
                    <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${d ? "text-slate-400" : "text-slate-500"}`}>Clean Rows</p>
                    <p className={`text-lg font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>
                      {(dataQuality.totalRows - dataQuality.totalIssues).toLocaleString()}
                    </p>
                  </div>
                  <div className={`rounded-lg border px-3 py-2 ${d ? "bg-slate-700/30 border-slate-600/50" : "bg-slate-50 border-slate-200"}`}>
                    <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${d ? "text-slate-400" : "text-slate-500"}`}>Zero Values</p>
                    <p className={`text-lg font-bold ${d ? "text-slate-100" : "text-slate-900"}`}>{dataQuality.zeroValues.toLocaleString()}</p>
                  </div>
                </div>
              </div>

              {/* Issue Breakdown */}
              <div className={`${card} p-4`}>
                <p className={secTitle}>Issue Breakdown</p>
                <div className="space-y-2">
                  {[
                    { label: "Missing Timestamps", count: dataQuality.missingTimestamps, color: d ? "#ef4444" : "#dc2626" },
                    { label: "Null Values", count: dataQuality.nullValues, color: d ? "#f59e0b" : "#d97706" },
                    { label: "Non-Numerical Values", count: dataQuality.nonNumericalValues, color: d ? "#f97316" : "#ea580c" },
                    { label: "Negative Values", count: dataQuality.negativeValues, color: d ? "#ec4899" : "#db2777" },
                    { label: "Duplicate Timestamps", count: dataQuality.duplicateTimestamps.length, color: d ? "#8b5cf6" : "#7c3aed" },
                    { label: "Sudden Rise", count: dataQuality.suddenRiseCount, color: d ? "#ef4444" : "#dc2626" },
                    { label: "Sudden Drop", count: dataQuality.suddenDropCount, color: d ? "#f97316" : "#ea580c" },
                  ].map((issue, idx) => {
                    const maxCount = Math.max(dataQuality.totalRows, 1);
                    const pct = (issue.count / maxCount) * 100;
                    return (
                      <div key={idx} className="flex items-center gap-3">
                        <div className={`text-[11px] font-medium w-40 ${d ? "text-slate-300" : "text-slate-700"}`}>
                          {issue.label}
                        </div>
                        <div className="flex-1 relative h-6 rounded-md overflow-hidden" style={{ backgroundColor: d ? "rgba(71,85,105,0.3)" : "rgba(226,232,240,0.8)" }}>
                          <div
                            className="absolute inset-y-0 left-0 transition-all duration-300"
                            style={{ width: `${pct}%`, backgroundColor: issue.color }}
                          />
                          <div className={`absolute inset-0 flex items-center px-2 text-xs font-semibold ${d ? "text-slate-200" : "text-slate-800"}`}>
                            {issue.count > 0 ? `${issue.count.toLocaleString()} issue${issue.count === 1 ? '' : 's'}` : 'None'}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* ── Per-issue detail breakdowns ── */}

              {/* Missing Timestamps Detail */}
              {dataQuality.missingIntervalTimestamps.length > 0 && (
                <div className={`${card} p-4`}>
                  <p className={secTitle}>Missing Timestamps ({dataQuality.missingIntervalTimestamps.length})</p>
                  <div className={`space-y-1 overflow-y-auto ${d ? "text-slate-300" : "text-slate-700"}`} style={{ maxHeight: "calc(5 * 2.25rem)" }}>
                    {dataQuality.missingIntervalTimestamps.map((ts, idx) => (
                      <div key={idx} className={`text-xs flex items-center justify-between py-1.5 px-2 rounded ${d ? "bg-slate-700/30" : "bg-slate-50"}`}>
                        <span className="font-medium">{fmtTs(ts)}</span>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded ${d ? "bg-red-500/20 text-red-300" : "bg-red-100 text-red-600"}`}>
                          Missing interval
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Null Values Detail */}
              {dataQuality.nullValueRows.length > 0 && (
                <div className={`${card} p-4`}>
                  <p className={secTitle}>Null Values ({dataQuality.nullValueRows.length})</p>
                  <div className={`space-y-1 overflow-y-auto ${d ? "text-slate-300" : "text-slate-700"}`} style={{ maxHeight: "calc(5 * 2.25rem)" }}>
                    {dataQuality.nullValueRows.map((row, idx) => (
                      <div key={idx} className={`text-xs flex items-center justify-between py-1.5 px-2 rounded ${d ? "bg-slate-700/30" : "bg-slate-50"}`}>
                        <span className="font-medium">{fmtTs(row.timestamp)}</span>
                        <span className={`${d ? "text-slate-400" : "text-slate-500"}`}>
                          {row.movement ?? "—"} / Lane {row.lane ?? "—"}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Non-Numerical Values Detail */}
              {dataQuality.nonNumericalValueRows.length > 0 && (
                <div className={`${card} p-4`}>
                  <p className={secTitle}>Non-Numerical Values ({dataQuality.nonNumericalValueRows.length})</p>
                  <div className={`space-y-1 overflow-y-auto ${d ? "text-slate-300" : "text-slate-700"}`} style={{ maxHeight: "calc(5 * 2.25rem)" }}>
                    {dataQuality.nonNumericalValueRows.map((row, idx) => (
                      <div key={idx} className={`text-xs flex items-center justify-between py-1.5 px-2 rounded ${d ? "bg-slate-700/30" : "bg-slate-50"}`}>
                        <span className="font-medium">{fmtTs(row.timestamp)}</span>
                        <div className="flex items-center gap-2">
                          <span className={`${d ? "text-slate-400" : "text-slate-500"}`}>
                            {row.movement ?? "—"} / Lane {row.lane ?? "—"}
                          </span>
                          <span className={`font-semibold ${d ? "text-orange-400" : "text-orange-600"}`}>
                            "{row.value}"
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Negative Values Detail */}
              {dataQuality.negativeValueRows.length > 0 && (
                <div className={`${card} p-4`}>
                  <p className={secTitle}>Negative Values ({dataQuality.negativeValueRows.length})</p>
                  <div className={`space-y-1 overflow-y-auto ${d ? "text-slate-300" : "text-slate-700"}`} style={{ maxHeight: "calc(5 * 2.25rem)" }}>
                    {dataQuality.negativeValueRows.map((row, idx) => (
                      <div key={idx} className={`text-xs flex items-center justify-between py-1.5 px-2 rounded ${d ? "bg-slate-700/30" : "bg-slate-50"}`}>
                        <span className="font-medium">{fmtTs(row.timestamp)}</span>
                        <div className="flex items-center gap-2">
                          <span className={`${d ? "text-slate-400" : "text-slate-500"}`}>
                            {row.movement ?? "—"} / Lane {row.lane ?? "—"}
                          </span>
                          <span className={`font-semibold ${d ? "text-pink-400" : "text-pink-600"}`}>
                            {row.value.toLocaleString()}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Sudden Shift Details */}
              {(suddenShiftMetrics.rises.length > 0 || suddenShiftMetrics.drops.length > 0) && (
                <div className={`${card} p-4`}>
                  <p className={secTitle}>
                    Sudden Rise / Drop Detected ({suddenShiftMetrics.rises.length + suddenShiftMetrics.drops.length})
                  </p>
                  <div className={`space-y-1 overflow-y-auto ${d ? "text-slate-300" : "text-slate-700"}`} style={{ maxHeight: "calc(5 * 2.25rem)" }}>
                    {[...suddenShiftMetrics.rises, ...suddenShiftMetrics.drops]
                      .sort((a, b) => Math.abs(b.pctChange) - Math.abs(a.pctChange))
                      .map((item, idx) => (
                        <div key={idx} className={`text-xs flex items-center justify-between py-1.5 px-2 rounded ${d ? "bg-slate-700/30" : "bg-slate-50"}`}>
                          <span className="font-medium">{item.label}</span>
                          <div className="flex items-center gap-2">
                            <span className={`font-semibold ${item.type === "spike" ? (d ? "text-rose-400" : "text-rose-600") : (d ? "text-orange-400" : "text-orange-600")}`}>
                              {item.type === "spike" ? "↑ Rise" : "↓ Drop"}
                            </span>
                            <span className={`font-semibold ${d ? "text-cyan-400" : "text-cyan-600"}`}>
                              {item.value.toLocaleString()}
                            </span>
                            <span className={`text-[10px] ${d ? "text-slate-400" : "text-slate-500"}`}>
                              ({item.pctChange > 0 ? "+" : ""}{item.pctChange}%)
                            </span>
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {/* Duplicate Timestamps Details */}
              {dataQuality.duplicateTimestamps.length > 0 && (
                <div className={`${card} p-4`}>
                  <p className={secTitle}>Duplicate Timestamps ({dataQuality.duplicateTimestamps.length})</p>
                  <div className={`space-y-1 overflow-y-auto ${d ? "text-slate-300" : "text-slate-700"}`} style={{ maxHeight: "calc(5 * 2.25rem)" }}>
                    {dataQuality.duplicateTimestamps.map((item, idx) => (
                      <div key={idx} className={`text-xs flex items-center justify-between py-1.5 px-2 rounded ${d ? "bg-slate-700/30" : "bg-slate-50"}`}>
                        <span className="font-medium">{fmtTs(item.timestamp)}</span>
                        <span className={d ? "text-slate-400" : "text-slate-600"}>
                          {item.movement} / Lane {item.lane}{item.direction ? ` / Dir ${item.direction}` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* No Issues Message */}
              {dataQuality.totalIssues === 0 && (
                <div className={`${card} px-4 py-10 text-center`}>
                  <div className={`inline-flex items-center justify-center w-16 h-16 rounded-full mb-3 ${d ? "bg-green-500/20" : "bg-green-100"}`}>
                    <svg className={`w-8 h-8 ${d ? "text-green-400" : "text-green-600"}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                  </div>
                  <p className={`text-base font-semibold mb-1 ${d ? "text-slate-100" : "text-slate-900"}`}>
                    Excellent Data Quality!
                  </p>
                  <p className={`text-sm ${d ? "text-slate-400" : "text-slate-500"}`}>
                    No data quality issues detected in this file.
                  </p>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
