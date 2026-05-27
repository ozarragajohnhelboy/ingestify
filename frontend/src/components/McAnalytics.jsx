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
} from "recharts";

const FHWA_NAMES = [
  "Motorcycles", "Passenger Cars", "Pickups & Vans", "Buses",
  "2-Axle Trucks", "3-Axle Trucks", "4-Axle Trucks",
  "5-Axle Single", "5-Axle Multi", "6-Axle Multi",
  "7-Axle", "8-Axle", "9+ Axle",
];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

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

  const rows = useMemo(
    () =>
      rawRows.filter((r) => {
        if (movement !== "all" && r.movement !== movement) return false;
        if (lane !== "all" && String(r.lane) !== lane) return false;
        return true;
      }),
    [rawRows, movement, lane],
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
    return sorted.map(([ts, count]) => ({
      label: new Date(ts).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", hour12: true }),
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
      grid[dt.getUTCHours()][dt.getUTCDay()] += r.count_value ?? 0;
    }
    const max = Math.max(...grid.flat(), 1);
    return { grid, max };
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
              onChange={(e) => { setFileId(e.target.value); setMovement("all"); setLane("all"); }}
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

          {/* ── Charts ────────────────────────────────────────────────── */}
          <div className={`grid gap-4 ${kind === "class" ? "grid-cols-1 lg:grid-cols-2" : "grid-cols-1"}`}>
            {/* Time Series */}
            <div className={`${card} p-4`}>
              <p className={secTitle}>Volume Over Time</p>
              <ResponsiveContainer width="100%" height={210}>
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

            {/* Class Distribution */}
            {kind === "class" && (
              <div className={`${card} p-4`}>
                <p className={secTitle}>Class Distribution</p>
                <ResponsiveContainer width="100%" height={210}>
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
          </div>

          {/* ── Heatmap: Hour × Day of Week ──────────────────────────── */}
          <div className={`${card} p-4`}>
            <p className={secTitle}>Traffic Pattern — Hour × Day of Week</p>
            <div className="overflow-x-auto">
              <div className="inline-flex flex-col gap-[3px] min-w-max">
                {/* Hour header row */}
                <div className="flex gap-[3px]">
                  <div className="w-9" />
                  {Array.from({ length: 24 }, (_, h) => (
                    <div
                      key={h}
                      className={`w-7 text-center text-[9px] leading-none ${d ? "text-slate-500" : "text-slate-400"}`}
                    >
                      {h % 3 === 0 ? fmtHour(h) : ""}
                    </div>
                  ))}
                </div>

                {/* Day rows */}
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

                {/* Legend */}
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
                  <span className={`text-[9px] ${d ? "text-slate-500" : "text-slate-400"}`}>
                    High ({heatmap.max.toLocaleString()})
                  </span>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
