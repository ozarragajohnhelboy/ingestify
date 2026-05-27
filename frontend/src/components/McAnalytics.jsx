import { useMemo, useState } from "react";
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend,
} from "recharts";

const FHWA_NAMES = [
  "Motorcycles", "Passenger Cars", "Pickups & Vans", "Buses",
  "2-Axle Trucks", "3-Axle Trucks", "4-Axle Trucks",
  "5-Axle Single", "5-Axle Multi", "6-Axle Multi",
  "7-Axle", "8-Axle", "9+ Axle",
];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAYS_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function fmtHour(h) {
  if (h === 0) return "12a";
  if (h === 12) return "12p";
  return h < 12 ? `${h}a` : `${h - 12}p`;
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

function ClassTip({ active, payload, label, d }) {
  if (!active || !payload?.length) return null;
  const num = parseInt((label ?? "").replace("C", ""), 10);
  return (
    <div className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${d ? "bg-slate-900 border-slate-600/60 text-slate-100" : "bg-white border-slate-200 text-slate-800"}`}>
      <p className={`font-semibold mb-0.5 ${d ? "text-slate-300" : "text-slate-600"}`}>
        FHWA {num} — {FHWA_NAMES[num - 1] ?? label}
      </p>
      <p style={{ color: payload[0].color }}>
        <strong>{Number(payload[0].value).toLocaleString()}</strong> vehicles
      </p>
    </div>
  );
}

/**
 * McAnalytics — data visualization panel for MetroCount upload results.
 *
 * @param {Array} analyticsRows  Array of { id, fileName, kind, rows } from successful uploads.
 * @param {boolean} d            Dark mode flag.
 */
export default function McAnalytics({ analyticsRows, d }) {
  const [fileId, setFileId] = useState(() => analyticsRows[0]?.id ?? null);
  const [movement, setMovement] = useState("all");
  const [lane, setLane] = useState("all");
  const [classType, setClassType] = useState("all");
  const [direction, setDirection] = useState("all");
  const [chartTab, setChartTab] = useState("overview");

  const activeFile = useMemo(
    () => analyticsRows.find((f) => f.id === fileId) ?? analyticsRows[0],
    [analyticsRows, fileId],
  );
  const kind = (activeFile?.kind ?? "VOLUME").toLowerCase();
  const rawRows = useMemo(() => activeFile?.rows ?? [], [activeFile]);

  const movements = useMemo(
    () => [...new Set(rawRows.map((r) => r.movement).filter(Boolean))].sort(),
    [rawRows],
  );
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

  const rows = useMemo(
    () =>
      rawRows.filter((r) => {
        if (movement !== "all" && r.movement !== movement) return false;
        if (lane !== "all" && String(r.lane) !== lane) return false;
        if (classType !== "all" && (!r.types || !r.types.includes(classType))) return false;
        if (direction !== "all" && String(r.payload?.direction) !== direction) return false;
        return true;
      }),
    [rawRows, movement, lane, classType, direction],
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
    const peak = entries.length ? entries.reduce((m, e) => (e[1] > m[1] ? e : m), entries[0]) : null;
    const first = entries[0]?.[0];
    const last = entries.at(-1)?.[0];
    const fmt = (ts, opts) => (ts ? new Date(ts).toLocaleDateString("en-US", opts) : "—");
    const dateRange =
      first && last
        ? first.slice(0, 10) === last.slice(0, 10)
          ? fmt(first, { month: "short", day: "numeric", year: "numeric" })
          : `${fmt(first, { month: "short", day: "numeric" })} – ${fmt(last, { month: "short", day: "numeric", year: "numeric" })}`
        : "—";
    const peakLabel = peak
      ? new Date(peak[0]).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", hour12: true })
      : "—";
    return { total, avg, peakLabel, peakCount: peak?.[1] ?? 0, dateRange };
  }, [rows]);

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
      const hour = new Date(r.interval_start).getHours();
      byHour[hour] += r.count_value ?? 0;
    }
    return byHour.map((count, h) => ({
      label: fmtHour(h),
      hourNum: h,
      count,
    }));
  }, [rows]);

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

  // ── Heatmap: grid[hour][dayOfWeek] ────────────────────────────────
  const heatmap = useMemo(() => {
    const grid = Array.from({ length: 24 }, () => new Array(7).fill(0));
    for (const r of rows) {
      if (!r.interval_start) continue;
      const dt = new Date(r.interval_start);
      grid[dt.getHours()][dt.getDay()] += r.count_value ?? 0;
    }
    const max = Math.max(...grid.flat(), 1);
    return { grid, max };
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
      const hour = new Date(r.interval_start).getHours();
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
      const dow = new Date(r.interval_start).getDay();
      byDay[dow] += r.count_value ?? 0;
    }
    return byDay.map((count, i) => ({ day: DAYS_FULL[i], short: DAYS[i], count }));
  }, [rows]);

  // ── Peak Hours Analysis ────────────────────────────────────────────
  const peakHoursData = useMemo(() => {
    const byHour = new Array(24).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      const hour = new Date(r.interval_start).getHours();
      byHour[hour] += r.count_value ?? 0;
    }
    return byHour.map((count, h) => ({ hour: fmtHour(h), hourNum: h, count })).sort((a, b) => b.count - a.count);
  }, [rows]);

  // ── Hourly Volume Data (all 24 hours, 12am-11pm) ───────────────────
  const hourlyVolumeData = useMemo(() => {
    const byHour = new Array(24).fill(0);
    for (const r of rows) {
      if (!r.interval_start) continue;
      const hour = new Date(r.interval_start).getHours();
      byHour[hour] += r.count_value ?? 0;
    }
    return byHour.map((count, h) => ({ hour: fmtHour(h), hourNum: h, count }));
  }, [rows]);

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
        {analyticsRows.length > 1 && (
          <div className="flex items-center gap-2 min-w-0">
            <span className={`text-[10px] font-bold uppercase tracking-wider shrink-0 ${d ? "text-slate-500" : "text-slate-400"}`}>
              File
            </span>
            <select
              value={activeFile?.id ?? ""}
              onChange={(e) => { setFileId(e.target.value); setMovement("all"); setLane("all"); setClassType("all"); setDirection("all"); }}
              className={`text-xs rounded-lg border px-2 py-1 min-w-0 max-w-[180px] truncate outline-none ${d ? "bg-slate-700 border-slate-600 text-slate-100" : "bg-white border-slate-300 text-slate-800"}`}
            >
              {analyticsRows.map((f) => (
                <option key={f.id} value={f.id}>{f.fileName}</option>
              ))}
            </select>
          </div>
        )}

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

        {/* Class Type filter (for class files only) */}
        {kind === "class" && classTypes.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>Class</span>
            <select
              value={classType}
              onChange={(e) => setClassType(e.target.value)}
              className={`text-xs rounded-lg border px-2 py-1 outline-none ${d ? "bg-slate-700 border-slate-600 text-slate-100" : "bg-white border-slate-300 text-slate-800"}`}
            >
              <option value="all">All Classes</option>
              {classTypes.map((ct) => {
                const num = parseInt(ct.replace("FHWA", ""), 10);
                return <option key={ct} value={ct}>C{num} - {FHWA_NAMES[num - 1]}</option>;
              })}
            </select>
          </div>
        )}

        {/* Direction Type filter (1 or 2 for class files) */}
        {kind === "class" && directions.length > 1 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${d ? "text-slate-500" : "text-slate-400"}`}>Traffic Dir</span>
            {["all", ...directions.map(String)].map((dir) => (
              <button key={dir} onClick={() => setDirection(dir)} className={`${chipBase} ${direction === dir ? chipOn : chipOff}`}>
                {dir === "all" ? "Both" : `Dir ${dir}`}
              </button>
            ))}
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
            <StatCard label="Avg / Hour" value={stats.avg.toLocaleString()} d={d} />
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
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setChartTab(tab.id)}
                className={`flex-1 px-4 py-2 text-xs font-semibold transition-all duration-150 ${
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
              </button>
            ))}
          </div>

          {/* ── Overview Tab ──────────────────────────────────────────── */}
          {chartTab === "overview" && (
            <div className="space-y-4">
              {/* Time Series */}
              <div className={`${card} p-4`}>
                <p className={secTitle}>Volume Over Time</p>
                <ResponsiveContainer width="100%" height={240}>
                  <AreaChart data={timeData} margin={{ top: 4, right: 4, bottom: 0, left: -10 }}>
                    <defs>
                      <linearGradient id="mcAreaGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={accentColor} stopOpacity={0.3} />
                        <stop offset="95%" stopColor={accentColor} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: axisColor, fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      interval="preserveStartEnd"
                    />
                    <YAxis
                      tick={{ fill: axisColor, fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip content={(props) => <ChartTip {...props} d={d} />} />
                    <Area
                      type="monotone"
                      dataKey="count"
                      name="vehicles"
                      stroke={accentStroke}
                      strokeWidth={2}
                      fill="url(#mcAreaGrad)"
                      dot={false}
                      activeDot={{ r: 4, fill: accentStroke }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>

              {/* Heatmap */}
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
                    {DAYS.map((day, dow) => (
                      <div key={day} className="flex gap-[3px] items-center">
                        <div className={`w-9 text-[10px] font-medium text-right pr-1.5 ${d ? "text-slate-400" : "text-slate-500"}`}>
                          {day}
                        </div>
                        {Array.from({ length: 24 }, (_, h) => {
                          const val = heatmap.grid[h][dow];
                          return (
                            <div
                              key={h}
                              title={`${day} ${fmtHour(h)} → ${val.toLocaleString()}`}
                              className="w-7 h-6 rounded-[3px] transition-opacity"
                              style={{ backgroundColor: heatBg(val) }}
                            />
                          );
                        })}
                      </div>
                    ))}
                    <div className="flex items-center gap-2 mt-2 pl-9">
                      <span className={`text-[9px] ${d ? "text-slate-500" : "text-slate-400"}`}>Low</span>
                      <div
                        className="w-20 h-2 rounded-full"
                        style={{
                          background: d
                            ? `linear-gradient(to right, rgba(30,41,59,0.4), rgba(${heatHigh.join(",")},0.5), rgba(${heatHigh.join(",")},1))`
                            : `linear-gradient(to right, rgba(241,245,249,0.8), rgba(${heatHigh.join(",")},0.4), rgba(${heatHigh.join(",")},1))`,
                        }}
                      />
                      <span className={`text-[9px] ${d ? "text-slate-500" : "text-slate-400"}`}>High ({heatmap.max.toLocaleString()})</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ── Distribution Tab ─────────────────────────────────────── */}
          {chartTab === "distribution" && (
            <div className="grid gap-4 grid-cols-1 lg:grid-cols-2">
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
                      />
                      <YAxis
                        tick={{ fill: axisColor, fontSize: 10 }}
                        tickLine={false}
                        axisLine={false}
                      />
                      <Tooltip content={(props) => <ClassTip {...props} d={d} />} />
                      <Bar dataKey="count" name="vehicles" fill={barColor} radius={[3, 3, 0, 0]} />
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
            </div>
          )}

          {/* ── Comparison Tab (class files with both directions) ─────── */}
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
                      interval="preserveStartEnd"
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

              {/* Hourly Distribution */}
              <div className={`${card} p-4`}>
                <p className={secTitle}>Hourly Distribution (24-Hour)</p>
                <ResponsiveContainer width="100%" height={200}>
                  <BarChart data={hourlyVolumeData} margin={{ top: 4, right: 4, bottom: 0, left: -10 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    <XAxis
                      dataKey="hour"
                      tick={{ fill: axisColor, fontSize: 9 }}
                      tickLine={false}
                      axisLine={false}
                      interval={2}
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
            </div>
          )}
        </>
      )}
    </div>
  );
}
