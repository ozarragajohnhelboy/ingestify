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

/** Canonical TMC movement column group / order for volume tables. */
const TMC_MOVEMENT_ORDER = [
  "NL", "NT", "NR", "NU",
  "SL", "ST", "SR", "SU",
  "EL", "ET", "ER", "EU",
  "WL", "WT", "WR", "WU",
];

const TMC_ORDER_INDEX = Object.fromEntries(TMC_MOVEMENT_ORDER.map((code, i) => [code, i]));

const SYNCHRO_TO_TMC = {
  NBL: "NL", NBT: "NT", NBR: "NR", NBU: "NU",
  SBL: "SL", SBT: "ST", SBR: "SR", SBU: "SU",
  EBL: "EL", EBT: "ET", EBR: "ER", EBU: "EU",
  WBL: "WL", WBT: "WT", WBR: "WR", WBU: "WU",
};

const SERIES_COLORS_LIGHT = ["#2563eb", "#16a34a", "#ea580c", "#9333ea", "#0891b2", "#ca8a04", "#dc2626", "#4f46e5"];
const SERIES_COLORS_DARK = ["#38bdf8", "#4ade80", "#fb923c", "#c084fc", "#22d3ee", "#facc15", "#f87171", "#818cf8"];

function fmtTs(value) {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString();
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

/** Map Synchro-style NBL → NL for ordering within the TMC group. */
function tmcFamilyCode(movement) {
  const key = normalizeMovementKey(movement);
  if (!key) return null;
  if (Object.prototype.hasOwnProperty.call(TMC_ORDER_INDEX, key)) return key;
  if (Object.prototype.hasOwnProperty.call(SYNCHRO_TO_TMC, key)) return SYNCHRO_TO_TMC[key];
  if (key.length === 3 && "NSEW".includes(key[0]) && "LTRU".includes(key[2])) {
    const compact = `${key[0]}${key[2]}`;
    if (Object.prototype.hasOwnProperty.call(TMC_ORDER_INDEX, compact)) return compact;
  }
  return null;
}

/**
 * Order movement columns: full NL…WU group first (when any TMC code is present),
 * then remaining movements alphabetically.
 */
function orderMovementColumns(dims) {
  const present = [...new Set((dims || []).map(normalizeMovementKey).filter(Boolean))];
  const tmcPresent = new Set();
  const extras = [];
  for (const dim of present) {
    const family = tmcFamilyCode(dim);
    if (family) tmcPresent.add(family);
    else extras.push(dim);
  }
  extras.sort((a, b) => a.localeCompare(b));
  if (tmcPresent.size > 0) {
    // Always emit the full TMC group in fixed order when any TMC movement appears.
    return [...TMC_MOVEMENT_ORDER, ...extras];
  }
  return extras.length ? extras : present;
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
    const rawDim = normalizeMovementKey(row[dimKey]) || "COUNT";
    const family = tmcFamilyCode(rawDim);
    const dim = family || rawDim;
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

  const wsKey = worksheet === "(default)" ? "" : worksheet;
  const selectionKey = `${activeFile?.trans_id || ""}::${worksheet}`;

  const rows = useMemo(() => {
    const all = Array.isArray(activeFile?.rows) ? activeFile.rows : [];
    if (!wsKey) return all;
    return all.filter((row) => String(row.worksheet || "") === wsKey);
  }, [activeFile, wsKey]);

  const volRows = useMemo(() => rows.filter(isVolumeRow), [rows]);
  const classRows = useMemo(() => rows.filter(isClassRow), [rows]);
  const speedRows = useMemo(() => rows.filter(isSpeedRow), [rows]);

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

  return (
    <div className={`rounded-2xl border p-3 sm:p-4 space-y-4 ${card}`}>
      <div className="flex flex-wrap gap-2 items-center">
        <label className={`text-xs font-semibold uppercase tracking-wider ${theme?.textMuted || (d ? "text-slate-400" : "text-slate-500")}`}>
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
        <label className={`text-xs font-semibold uppercase tracking-wider ${theme?.textMuted || (d ? "text-slate-400" : "text-slate-500")}`}>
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
        <span className={`text-[10px] ${theme?.textMuted || (d ? "text-slate-500" : "text-slate-400")}`}>
          {rows.length} fact row{rows.length === 1 ? "" : "s"}
        </span>
      </div>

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
          <span className={`text-xs font-semibold uppercase tracking-wider ${theme?.textMuted || (d ? "text-slate-400" : "text-slate-500")}`}>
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
