import { useEffect, useMemo, useState } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

/** Preferred display order — only codes present in the file are shown. */
const SYNCHRO_MOVEMENT_ORDER = [
  "NBL", "NBT", "NBR",
  "SBL", "SBT", "SBR",
  "EBL", "EBT", "EBR",
  "WBL", "WBT", "WBR",
];

const TMC_MOVEMENT_ORDER = [
  "NL", "NT", "NR", "NU",
  "SL", "ST", "SR", "SU",
  "EL", "ET", "ER", "EU",
  "WL", "WT", "WR", "WU",
];

const SERIES_COLORS_LIGHT = ["#2563eb", "#16a34a", "#ea580c", "#9333ea", "#0891b2", "#ca8a04", "#dc2626", "#4f46e5"];
const SERIES_COLORS_DARK = ["#38bdf8", "#4ade80", "#fb923c", "#c084fc", "#22d3ee", "#facc15", "#f87171", "#818cf8"];

const DAYS = [
  { id: 0, short: "Sun" },
  { id: 1, short: "Mon" },
  { id: 2, short: "Tue" },
  { id: 3, short: "Wed" },
  { id: 4, short: "Thu" },
  { id: 5, short: "Fri" },
  { id: 6, short: "Sat" },
];

const ALL_DAYS = DAYS.map((d) => d.id);

function fmtTs(value) {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString();
}

function parseIntervalDate(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function intervalDateKey(value) {
  const d = parseIntervalDate(value);
  if (!d) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function isVolumeRow(row) {
  return row.count_value != null && row.speed == null && !row.type_code;
}

function isClassRow(row) {
  return row.count_value != null && row.speed == null && Boolean(row.type_code);
}

function isSpeedRow(row) {
  return row.speed != null;
}

function normalizeMovementKey(value) {
  return String(value || "").trim().toUpperCase();
}

/**
 * Order movement columns dynamically: only codes present in the file.
 * Synchro (NBL…) first when present, then compact TMC (NL…), then any extras A–Z.
 */
function orderMovementColumns(dims) {
  const present = [...new Set((dims || []).map(normalizeMovementKey).filter(Boolean))];
  const presentSet = new Set(present);
  const ordered = [];
  const used = new Set();
  for (const code of [...SYNCHRO_MOVEMENT_ORDER, ...TMC_MOVEMENT_ORDER]) {
    if (presentSet.has(code) && !used.has(code)) {
      ordered.push(code);
      used.add(code);
    }
  }
  const extras = present.filter((code) => !used.has(code)).sort((a, b) => a.localeCompare(b));
  return [...ordered, ...extras];
}

function chartSeriesKeys(dims, data) {
  const ordered = orderMovementColumns(dims);
  // Only draw series that have at least one non-zero value (keeps chart readable).
  return ordered.filter((key) => data.some((row) => Number(row[key]) > 0));
}

/** Pivot long fact rows into one object per interval with named movement columns. */
function pivotByInterval(rows, { dimKey, valueKey }) {
  const rawDims = [...new Set(rows.map((r) => normalizeMovementKey(r[dimKey])).filter(Boolean))];
  const dims = orderMovementColumns(rawDims);
  const byTs = new Map();
  for (const row of rows) {
    const ts = row.interval_start || "";
    if (!byTs.has(ts)) {
      const base = { ts, label: fmtTs(ts), total: 0 };
      for (const dim of dims) base[dim] = 0;
      byTs.set(ts, base);
    }
    const item = byTs.get(ts);
    const dim = normalizeMovementKey(row[dimKey]) || "COUNT";
    const value = Number(row[valueKey]) || 0;
    item[dim] = (item[dim] || 0) + value;
    item.total += value;
  }
  const data = [...byTs.values()].sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  return { dims, data };
}

function chartTheme(d) {
  return {
    grid: d ? "#2b4b76" : "#c5d0de",
    tick: d ? "#94a3b8" : "#64748b",
    tooltipBg: d ? "#0e1829" : "#f4f7fb",
    tooltipBorder: d ? "#1e3052" : "#c5d0de",
    tooltipText: d ? "#e2e8f0" : "#1e293b",
    colors: d ? SERIES_COLORS_DARK : SERIES_COLORS_LIGHT,
    stickyBg: d ? "#081423" : "#ffffff",
    headerBg: d ? "#0e1829" : "#eef2f8",
  };
}

function chipCls(active, d) {
  return `text-[10px] font-semibold px-2 py-0.5 rounded border transition-all ${
    active
      ? "bg-blue-600 border-blue-500 text-white"
      : d
        ? "bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-100"
        : "bg-white border-slate-200 text-slate-500 hover:text-slate-800"
  }`;
}

function StatCard({ label, value, sub, d, theme }) {
  const cardInner = theme?.cardInner || (d ? "border-[#2b4b76]/60 bg-[#081423]" : "border-slate-200 bg-white");
  const muted = theme?.textMuted || (d ? "text-slate-500" : "text-slate-400");
  const text = theme?.text || (d ? "text-slate-100" : "text-slate-900");
  const subText = theme?.textSub || (d ? "text-slate-400" : "text-slate-500");
  return (
    <div className={`rounded-xl border px-4 py-3 ${cardInner}`}>
      <p className={`text-[10px] font-bold uppercase tracking-wider mb-1.5 ${muted}`}>{label}</p>
      <p className={`text-sm font-bold leading-tight truncate ${text}`}>{value}</p>
      {sub ? <p className={`text-[11px] mt-0.5 truncate ${subText}`}>{sub}</p> : null}
    </div>
  );
}

function summarizeRows(rows) {
  const total = rows.reduce((sum, row) => sum + (Number(row.count_value) || 0), 0);
  const perHour = new Map();
  const dates = new Set();
  for (const row of rows) {
    const dt = parseIntervalDate(row.interval_start);
    if (!dt) continue;
    const hourKey = `${intervalDateKey(row.interval_start)}T${String(dt.getHours()).padStart(2, "0")}:00`;
    perHour.set(hourKey, (perHour.get(hourKey) || 0) + (Number(row.count_value) || 0));
    const dateKey = intervalDateKey(row.interval_start);
    if (dateKey) dates.add(dateKey);
  }
  const hourEntries = [...perHour.entries()].sort((a, b) => b[1] - a[1]);
  const peak = hourEntries[0];
  const peakCount = peak?.[1] || 0;
  const peakLabel = peak
    ? new Date(peak[0]).toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : "—";
  const avg = hourEntries.length ? Math.round(total / hourEntries.length) : 0;
  const sortedDates = [...dates].sort();
  const fmt = (key) =>
    key
      ? new Date(`${key}T12:00:00`).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : "—";
  const dateRange =
    sortedDates.length === 0
      ? "—"
      : sortedDates[0] === sortedDates.at(-1)
        ? fmt(sortedDates[0])
        : `${fmt(sortedDates[0])} – ${fmt(sortedDates.at(-1))}`;
  const intervals = new Set(rows.map((r) => r.interval_start).filter(Boolean)).size;
  const classes = new Set(rows.filter(isClassRow).map((r) => r.type_code).filter(Boolean)).size;
  return { total, avg, peakLabel, peakCount, dateRange, intervals, classes };
}

function IntervalPivotTable({ title, dims, data, d, theme, valueLabel = "count" }) {
  if (!data.length) return null;
  const columns = dims.length ? dims : ["COUNT"];
  const ct = chartTheme(d);
  return (
    <div className="space-y-2">
      {title ? (
        <span className={`text-xs font-semibold uppercase tracking-wider ${theme?.textMuted || (d ? "text-slate-400" : "text-slate-500")}`}>
          {title}
        </span>
      ) : null}
      <div className={`overflow-auto max-h-[360px] rounded-lg border ${theme?.divider || (d ? "border-[#2b4b76]/60" : "border-slate-200")}`}>
        <table className={`min-w-full text-xs ${theme?.text || (d ? "text-slate-100" : "text-slate-800")}`}>
          <thead className={theme?.textMuted || (d ? "text-slate-300" : "text-slate-600")}>
            <tr style={{ background: ct.headerBg }}>
              <th className="px-2 py-1.5 text-left sticky left-0 z-[1]" style={{ background: ct.headerBg }}>
                Interval
              </th>
              {columns.map((col) => (
                <th key={col} className="px-2 py-1.5 text-right whitespace-nowrap">{col}</th>
              ))}
              <th className="px-2 py-1.5 text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {data.map((row) => (
              <tr key={row.ts} className={d ? "border-t border-[#2b4b76]/40" : "border-t border-slate-200"}>
                <td
                  className="px-2 py-1 whitespace-nowrap sticky left-0 z-[1]"
                  style={{ background: ct.stickyBg }}
                >
                  {row.label}
                </td>
                {columns.map((col) => (
                  <td key={col} className="px-2 py-1 text-right tabular-nums">
                    {row[col] != null && row[col] !== 0 ? row[col] : (row[col] === 0 ? 0 : "—")}
                  </td>
                ))}
                <td className="px-2 py-1 text-right font-medium tabular-nums">{row.total || 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={`text-[10px] ${theme?.textMuted || (d ? "text-slate-500" : "text-slate-400")}`}>
        {data.length} interval{data.length === 1 ? "" : "s"} · {columns.length} {valueLabel}
        {columns.length === 1 ? "" : "s"}
      </p>
    </div>
  );
}

function SeriesChart({ title, dims, data, d, theme, yLabel, chartKey }) {
  if (!data.length) return null;
  const ct = chartTheme(d);
  const series = chartSeriesKeys(dims, data);
  const keys = series.length ? series : ["total"];
  return (
    <div className={`rounded-xl border p-3 space-y-2 ${theme?.cardInner || (d ? "border-[#2b4b76]/60 bg-[#081423]" : "border-slate-200 bg-white")}`}>
      <span className={`text-xs font-semibold uppercase tracking-wider ${theme?.textMuted || (d ? "text-slate-400" : "text-slate-500")}`}>
        {title}
      </span>
      <div className="h-56 w-full min-w-0">
        <ResponsiveContainer width="100%" height="100%" key={chartKey}>
          <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={ct.grid} />
            <XAxis dataKey="label" tick={{ fontSize: 10, fill: ct.tick }} interval="preserveStartEnd" stroke={ct.grid} />
            <YAxis
              tick={{ fontSize: 10, fill: ct.tick }}
              width={40}
              stroke={ct.grid}
              label={
                yLabel
                  ? { value: yLabel, angle: -90, position: "insideLeft", style: { fontSize: 10, fill: ct.tick } }
                  : undefined
              }
            />
            <Tooltip
              contentStyle={{
                fontSize: 11,
                background: ct.tooltipBg,
                border: `1px solid ${ct.tooltipBorder}`,
                color: ct.tooltipText,
                borderRadius: 8,
              }}
              labelStyle={{ color: ct.tooltipText }}
              itemStyle={{ color: ct.tooltipText }}
            />
            {keys.map((key, idx) => (
              <Line
                key={key}
                type="monotone"
                dataKey={key}
                name={key}
                stroke={ct.colors[idx % ct.colors.length]}
                dot={false}
                strokeWidth={key === "total" ? 2 : 1.5}
                isAnimationActive={false}
              />
            ))}
            {keys.length > 1 && (
              <Legend wrapperStyle={{ fontSize: 10, color: ct.tick }} />
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export default function DelivAnalytics({ files, d, theme }) {
  const [fileId, setFileId] = useState(() => files[0]?.trans_id ?? "");
  const [movement, setMovement] = useState("all");
  const [dateFilter, setDateFilter] = useState("all");
  const [hourStart, setHourStart] = useState(0);
  const [hourEnd, setHourEnd] = useState(23);
  const [selectedDays, setSelectedDays] = useState(ALL_DAYS);
  const [classType, setClassType] = useState("all");
  const [dataKind, setDataKind] = useState("all");

  const activeFile = useMemo(
    () => files.find((f) => f.trans_id === fileId) ?? files[0] ?? null,
    [files, fileId],
  );

  const worksheets = useMemo(() => {
    if (activeFile?.worksheets?.length) return activeFile.worksheets;
    return ["(default)"];
  }, [activeFile]);

  const [worksheet, setWorksheet] = useState(() => worksheets[0] ?? "(default)");

  // Keep file + worksheet selection in sync when the file list or active file changes.
  useEffect(() => {
    if (!files.length) {
      setFileId("");
      setWorksheet("(default)");
      return;
    }
    const stillThere = files.some((f) => f.trans_id === fileId);
    if (!stillThere) {
      setFileId(files[0].trans_id);
    }
  }, [files, fileId]);

  useEffect(() => {
    if (!worksheets.includes(worksheet)) {
      setWorksheet(worksheets[0] ?? "(default)");
    }
  }, [worksheets, worksheet]);

  // Reset responsive filters when file/worksheet changes.
  useEffect(() => {
    setMovement("all");
    setDateFilter("all");
    setHourStart(0);
    setHourEnd(23);
    setSelectedDays(ALL_DAYS);
    setClassType("all");
    setDataKind("all");
  }, [activeFile?.trans_id, worksheet]);

  const wsKey = worksheet === "(default)" ? "" : worksheet;

  const sheetRows = useMemo(() => {
    const all = Array.isArray(activeFile?.rows) ? activeFile.rows : [];
    if (!wsKey) return all;
    return all.filter((row) => String(row.worksheet || "") === wsKey);
  }, [activeFile, wsKey]);

  const availableMovements = useMemo(() => {
    const present = new Set();
    for (const row of sheetRows) {
      const raw = normalizeMovementKey(row.movement);
      if (raw) present.add(raw);
    }
    return orderMovementColumns([...present]);
  }, [sheetRows]);

  const availableDates = useMemo(() => {
    const keys = [...new Set(sheetRows.map((r) => intervalDateKey(r.interval_start)).filter(Boolean))];
    return keys.sort();
  }, [sheetRows]);

  const availableClassTypes = useMemo(
    () => [...new Set(sheetRows.filter(isClassRow).map((r) => r.type_code).filter(Boolean))].sort(),
    [sheetRows],
  );

  const availableKinds = useMemo(() => {
    const kinds = [];
    if (sheetRows.some(isVolumeRow)) kinds.push("volume");
    if (sheetRows.some(isClassRow)) kinds.push("class");
    if (sheetRows.some(isSpeedRow)) kinds.push("speed");
    return kinds;
  }, [sheetRows]);

  useEffect(() => {
    if (movement !== "all" && !availableMovements.includes(movement)) {
      setMovement("all");
    }
  }, [availableMovements, movement]);

  useEffect(() => {
    if (dateFilter !== "all" && !availableDates.includes(dateFilter)) {
      setDateFilter("all");
    }
  }, [availableDates, dateFilter]);

  useEffect(() => {
    if (classType !== "all" && !availableClassTypes.includes(classType)) {
      setClassType("all");
    }
  }, [availableClassTypes, classType]);

  useEffect(() => {
    if (dataKind !== "all" && !availableKinds.includes(dataKind)) {
      setDataKind("all");
    }
  }, [availableKinds, dataKind]);

  const filteredRows = useMemo(() => {
    const daySet = new Set(selectedDays);
    return sheetRows.filter((row) => {
      if (movement !== "all") {
        const raw = normalizeMovementKey(row.movement);
        if (raw !== movement) return false;
      }
      if (dateFilter !== "all" && intervalDateKey(row.interval_start) !== dateFilter) {
        return false;
      }
      const dt = parseIntervalDate(row.interval_start);
      if (dt) {
        const hour = dt.getHours();
        if (hour < hourStart || hour > hourEnd) return false;
        if (!daySet.has(dt.getDay())) return false;
      }
      if (classType !== "all" && isClassRow(row) && row.type_code !== classType) {
        return false;
      }
      if (dataKind === "volume" && !isVolumeRow(row)) return false;
      if (dataKind === "class" && !isClassRow(row)) return false;
      if (dataKind === "speed" && !isSpeedRow(row)) return false;
      return true;
    });
  }, [sheetRows, movement, dateFilter, hourStart, hourEnd, selectedDays, classType, dataKind]);

  const selectionKey = [
    activeFile?.trans_id || "",
    worksheet,
    movement,
    dateFilter,
    hourStart,
    hourEnd,
    selectedDays.join(""),
    classType,
    dataKind,
  ].join("::");

  const volRows = useMemo(() => filteredRows.filter(isVolumeRow), [filteredRows]);
  const classRows = useMemo(() => filteredRows.filter(isClassRow), [filteredRows]);
  const speedRows = useMemo(() => filteredRows.filter(isSpeedRow), [filteredRows]);

  const volumePivot = useMemo(
    () => pivotByInterval(volRows, { dimKey: "movement", valueKey: "count_value" }),
    [volRows],
  );

  const classTypes = useMemo(
    () => [...new Set(classRows.map((r) => r.type_code).filter(Boolean))].sort(),
    [classRows],
  );

  const classTables = useMemo(() => {
    return classTypes.map((typeCode) => {
      const subset = classRows.filter((r) => r.type_code === typeCode);
      const pivot = pivotByInterval(subset, { dimKey: "movement", valueKey: "count_value" });
      return { typeCode, ...pivot };
    });
  }, [classRows, classTypes]);

  const speedByMovement = useMemo(() => {
    const withMv = speedRows.filter((r) => r.movement);
    if (withMv.length) {
      return pivotByInterval(withMv, { dimKey: "movement", valueKey: "speed" });
    }
    const byTs = new Map();
    for (const row of speedRows) {
      const ts = row.interval_start || "";
      if (!byTs.has(ts)) byTs.set(ts, { ts, label: fmtTs(ts), speed: null, n: 0, sum: 0 });
      const item = byTs.get(ts);
      item.sum += Number(row.speed) || 0;
      item.n += 1;
      item.speed = item.n ? item.sum / item.n : null;
    }
    return {
      dims: ["speed"],
      data: [...byTs.values()].sort((a, b) => String(a.ts).localeCompare(String(b.ts))),
    };
  }, [speedRows]);

  const hourFilterActive = hourStart !== 0 || hourEnd !== 23;
  const dayFilterActive = selectedDays.length !== 7;
  const activeFilterCount = [
    movement !== "all",
    dateFilter !== "all",
    hourFilterActive,
    dayFilterActive,
    classType !== "all",
    dataKind !== "all",
  ].filter(Boolean).length;

  const summary = useMemo(() => summarizeRows(filteredRows), [filteredRows]);

  function toggleDay(dayId) {
    setSelectedDays((prev) => {
      if (prev.includes(dayId)) {
        const next = prev.filter((id) => id !== dayId);
        return next.length ? next : prev;
      }
      return [...prev, dayId].sort((a, b) => a - b);
    });
  }

  function resetFilters() {
    setMovement("all");
    setDateFilter("all");
    setHourStart(0);
    setHourEnd(23);
    setSelectedDays(ALL_DAYS);
    setClassType("all");
    setDataKind("all");
  }

  if (!files.length) {
    return (
      <p className={`text-sm ${theme?.textSub || (d ? "text-slate-400" : "text-slate-600")}`}>
        No deliverable DB rows found for this project/location.
      </p>
    );
  }

  const card = theme?.card || (d ? "border-[#2b4b76] bg-[#081423]" : "border-slate-200 bg-white");
  const selectCls = theme?.input
    ? `rounded-lg border px-2 py-1.5 text-xs ${theme.input} ${theme.inputFocus || ""}`
    : `rounded-lg border px-2 py-1.5 text-xs ${d ? "bg-[#081423] border-[#2b4b76] text-slate-100" : "bg-white border-slate-300 text-slate-900"}`;
  const muted = theme?.textMuted || (d ? "text-slate-400" : "text-slate-500");

  return (
    <div className={`rounded-2xl border p-3 sm:p-4 space-y-4 ${card}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className={`text-sm font-semibold tracking-wide ${theme?.text || (d ? "text-slate-100" : "text-slate-900")}`}>
          Deliverable
        </h2>
        <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
          d ? "border-emerald-700/50 bg-emerald-900/30 text-emerald-300" : "border-emerald-200 bg-emerald-50 text-emerald-700"
        }`}>
          DLV
        </span>
        {activeFile?.deliv_type_name ? (
          <span className={`text-xs ${theme?.textSub || (d ? "text-slate-400" : "text-slate-600")}`}>
            {activeFile.deliv_type_name}
          </span>
        ) : null}
        {activeFilterCount > 0 ? (
          <span className="text-[9px] min-w-[18px] h-[18px] inline-flex items-center justify-center px-1.5 rounded-full bg-blue-600 text-white font-bold">
            {activeFilterCount}
          </span>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2 items-center">
        <label className={`text-xs font-semibold uppercase tracking-wider ${muted}`}>
          File
        </label>
        <select
          value={activeFile?.trans_id || ""}
          onChange={(e) => {
            const nextId = e.target.value;
            setFileId(nextId);
            const next = files.find((f) => f.trans_id === nextId);
            const nextWs = next?.worksheets?.[0] || "(default)";
            setWorksheet(nextWs);
          }}
          className={selectCls}
        >
          {files.map((f) => (
            <option key={f.trans_id} value={f.trans_id}>
              {f.file_name}{f.deliv_type_name ? ` · ${f.deliv_type_name}` : ""}
            </option>
          ))}
        </select>
        <label className={`text-xs font-semibold uppercase tracking-wider ${muted}`}>
          Worksheet
        </label>
        <select
          value={worksheet}
          onChange={(e) => setWorksheet(e.target.value)}
          className={selectCls}
        >
          {worksheets.map((ws) => (
            <option key={ws} value={ws}>{ws}</option>
          ))}
        </select>
        <span className={`text-[10px] ${muted}`}>
          {filteredRows.length} of {sheetRows.length} fact row{sheetRows.length === 1 ? "" : "s"}
        </span>
      </div>

      <div className={`rounded-xl border p-3 space-y-3 ${theme?.cardInner || (d ? "border-[#2b4b76]/60" : "border-slate-200")}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className={`text-[10px] font-bold uppercase tracking-widest ${muted}`}>
            Filters
          </span>
          {activeFilterCount > 0 ? (
            <button
              type="button"
              onClick={resetFilters}
              className={`text-[10px] px-2 py-0.5 rounded border font-semibold ${
                d ? "border-slate-700 text-slate-400 hover:text-red-400" : "border-slate-300 text-slate-500 hover:text-red-600"
              }`}
            >
              Reset
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap gap-3 items-end">
          {availableKinds.length > 1 ? (
            <div className="flex flex-col gap-0.5">
              <span className={`text-[9px] font-bold uppercase tracking-widest ${muted}`}>Kind</span>
              <div className="flex flex-wrap items-center gap-0.5">
                {["all", ...availableKinds].map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => setDataKind(kind)}
                    className={chipCls(dataKind === kind, d)}
                  >
                    {kind === "all" ? "All" : kind}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {availableMovements.length > 1 ? (
            <div className="flex flex-col gap-0.5">
              <span className={`text-[9px] font-bold uppercase tracking-widest ${muted}`}>Movement</span>
              <select
                value={movement}
                onChange={(e) => setMovement(e.target.value)}
                className={`${selectCls} min-w-[7rem]`}
              >
                <option value="all">All movements</option>
                {availableMovements.map((mv) => (
                  <option key={mv} value={mv}>{mv}</option>
                ))}
              </select>
            </div>
          ) : null}

          {availableDates.length > 1 ? (
            <div className="flex flex-col gap-0.5">
              <span className={`text-[9px] font-bold uppercase tracking-widest ${muted}`}>Date</span>
              <select
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                className={`${selectCls} min-w-[9rem]`}
              >
                <option value="all">All dates</option>
                {availableDates.map((dt) => (
                  <option key={dt} value={dt}>
                    {new Date(`${dt}T12:00:00`).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {(dataKind === "class" || availableKinds.includes("class")) && availableClassTypes.length > 1 ? (
            <div className="flex flex-col gap-0.5">
              <span className={`text-[9px] font-bold uppercase tracking-widest ${muted}`}>Class</span>
              <select
                value={classType}
                onChange={(e) => setClassType(e.target.value)}
                className={`${selectCls} min-w-[8rem]`}
              >
                <option value="all">All classes</option>
                {availableClassTypes.map((ct) => (
                  <option key={ct} value={ct}>{ct}</option>
                ))}
              </select>
            </div>
          ) : null}

          <div className="flex flex-col gap-0.5">
            <span className={`text-[9px] font-bold uppercase tracking-widest ${muted}`}>Hour range</span>
            <div className="flex items-center gap-1">
              <select
                value={hourStart}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setHourStart(next);
                  if (next > hourEnd) setHourEnd(next);
                }}
                className={selectCls}
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={`start-${h}`} value={h}>{`${String(h).padStart(2, "0")}:00`}</option>
                ))}
              </select>
              <span className={`text-[10px] ${muted}`}>–</span>
              <select
                value={hourEnd}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setHourEnd(next);
                  if (next < hourStart) setHourStart(next);
                }}
                className={selectCls}
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={`end-${h}`} value={h}>{`${String(h).padStart(2, "0")}:00`}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className={`text-[9px] font-bold uppercase tracking-widest ${muted}`}>Day of week</span>
            <div className="flex flex-wrap items-center gap-0.5">
              {DAYS.map((day) => (
                <button
                  key={day.id}
                  type="button"
                  onClick={() => toggleDay(day.id)}
                  className={chipCls(selectedDays.includes(day.id), d)}
                >
                  {day.short}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {filteredRows.length > 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <StatCard
            label="Total Count"
            value={summary.total.toLocaleString()}
            sub={`${summary.intervals.toLocaleString()} interval${summary.intervals === 1 ? "" : "s"}`}
            d={d}
            theme={theme}
          />
          <StatCard
            label="Avg / Hour"
            value={summary.avg.toLocaleString()}
            d={d}
            theme={theme}
          />
          <StatCard
            label="Peak Hour"
            value={summary.peakLabel}
            sub={summary.peakCount ? `${summary.peakCount.toLocaleString()} vehicles` : undefined}
            d={d}
            theme={theme}
          />
          <StatCard
            label="Date Range"
            value={summary.dateRange}
            sub={summary.classes ? `${summary.classes} class type${summary.classes === 1 ? "" : "s"}` : undefined}
            d={d}
            theme={theme}
          />
        </div>
      ) : null}

      {volRows.length > 0 ? (
        <div className="space-y-3" key={`vol-${selectionKey}`}>
          <SeriesChart
            title="Volume"
            dims={volumePivot.dims}
            data={volumePivot.data}
            d={d}
            theme={theme}
            yLabel="Count"
            chartKey={`vol-chart-${selectionKey}`}
          />
          <IntervalPivotTable
            title="Volume by interval"
            dims={volumePivot.dims}
            data={volumePivot.data}
            d={d}
            theme={theme}
            valueLabel="movement"
          />
        </div>
      ) : (
        !classRows.length && !speedRows.length && (
          <p className={`text-xs ${theme?.textSub || (d ? "text-slate-400" : "text-slate-500")}`}>
            No volume counts in this selection.
          </p>
        )
      )}

      {classTables.length > 0 && (
        <div className="space-y-4" key={`class-${selectionKey}`}>
          <span className={`text-xs font-semibold uppercase tracking-wider ${muted}`}>
            Class
          </span>
          {classTables.map(({ typeCode, dims, data }) => (
            <div
              key={typeCode}
              className={`rounded-xl border p-3 space-y-2 ${theme?.cardInner || (d ? "border-[#2b4b76]/60" : "border-slate-100")}`}
            >
              <IntervalPivotTable
                title={typeCode}
                dims={dims}
                data={data}
                d={d}
                theme={theme}
                valueLabel="movement"
              />
            </div>
          ))}
        </div>
      )}

      {speedRows.length > 0 && (
        <div className="space-y-3" key={`speed-${selectionKey}`}>
          <SeriesChart
            title="Speed"
            dims={speedByMovement.dims}
            data={speedByMovement.data}
            d={d}
            theme={theme}
            yLabel="mph"
            chartKey={`speed-chart-${selectionKey}`}
          />
          <div className={`rounded-xl border p-3 ${theme?.cardInner || (d ? "border-[#2b4b76]/60" : "border-slate-100")}`}>
            <IntervalPivotTable
              title="Speed by interval"
              dims={speedByMovement.dims}
              data={speedByMovement.data}
              d={d}
              theme={theme}
              valueLabel="series"
            />
          </div>
        </div>
      )}
    </div>
  );
}
