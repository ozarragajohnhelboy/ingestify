import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MANUAL_COUNT_FOLDERS } from "../lib/uploadConstants.js";

/**
 * Validation Part 3 — Flow Comparison (drag-and-drop grid).
 *
 * Nodes are freely draggable and snap to a virtual grid.
 * Comparison badges appear ONLY when two nodes sit in adjacent grid cells.
 * Formula mirrors the "All Flow" Excel macro:
 *   %diff(a→b) | |a−b| | %diff(b→a)
 */

/* ─── constants ─────────────────────────────────────────────────────── */
const DIRECTIONS = ["N", "E", "S", "W"];

const PERIOD_DEFAULTS = {
  AM:   { from: 6  * 60, to: 9  * 60 },
  NOON: { from: 11 * 60, to: 13 * 60 },
  PM:   { from: 16 * 60, to: 18 * 60 },
};

const TYPE_TOKENS = [...MANUAL_COUNT_FOLDERS].sort((a, b) => b.length - a.length);

// Node pixel dimensions
const NODE_W = 170;
const NODE_H = 150;
// Gap between adjacent grid cells — badge lives here
const H_GAP = 82;
const V_GAP = 54;
const CELL_W = NODE_W + H_GAP;   // 252 px
const CELL_H = NODE_H + V_GAP;   // 204 px
const PAD    = 32;                // canvas padding

/* ─── helpers ───────────────────────────────────────────────────────── */
function detectType(fileName) {
  const name = String(fileName || "").toLowerCase();
  for (const token of TYPE_TOKENS) {
    if (name.includes(token.toLowerCase())) return token;
  }
  return "Other";
}

function locationLabel(fileName) {
  return String(fileName || "").replace(/\.[^.]+$/, "").trim() || "—";
}

function intervalMinutes(label) {
  const m = String(label || "").match(/(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function minutesToHHMM(mins) {
  const h  = Math.floor(mins / 60);
  const mm = mins % 60;
  const ampm = h >= 12 ? "pm" : "am";
  const h12  = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(mm).padStart(2, "0")} ${ampm}`;
}

/** Exact port of the macro IFERROR formula. */
function flowCompare(aRaw, bRaw) {
  const a = Number(aRaw);
  const b = Number(bRaw);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a === 0 || b === 0)
    return { text: "", tone: "none" };
  const pct1    = Math.round((100 * (b - a)) / a);
  const absDiff = Math.abs(a - b);
  const pct2    = Math.round((100 * (a - b)) / b);
  const tone    = absDiff === 0 ? "match" : Math.abs(pct1) <= 5 ? "near" : "off";
  return { text: `${pct1}% | ${absDiff} | ${pct2}%`, tone };
}

function directionTotals(file, fromMin, toMin) {
  const dir = { N: 0, E: 0, S: 0, W: 0 };
  for (const mv of file?.movements || []) {
    const head = String(mv || "")[0];
    if (!DIRECTIONS.includes(head)) continue;
    const values    = file?.series?.[mv]?.values || [];
    const intervals = file?.intervals || [];
    intervals.forEach((iv, i) => {
      const mins = intervalMinutes(iv);
      if (mins != null && mins >= fromMin && mins <= toMin)
        dir[head] += Number(values[i]) || 0;
    });
  }
  return dir;
}

function onlyDigits(v) {
  return String(v ?? "").replace(/[^\d]/g, "");
}

function badgeCls(tone, d) {
  if (tone === "match")
    return d ? "bg-emerald-950/80 border-emerald-700/60 text-emerald-300"
             : "bg-emerald-50 border-emerald-300 text-emerald-700";
  if (tone === "near")
    return d ? "bg-amber-950/80 border-amber-700/60 text-amber-300"
             : "bg-amber-50 border-amber-300 text-amber-700";
  return d ? "bg-red-950/80 border-red-700/60 text-red-300"
           : "bg-red-50 border-red-300 text-red-700";
}

/* ─── FlowNode ──────────────────────────────────────────────────────── */
function FlowNode({ nodeKey, label, values, onLabelChange, onChange, theme, d, isDragging, onMouseDown }) {
  const inputCls = `w-14 rounded-md border text-center text-xs font-mono tabular-nums py-1 focus:outline-none focus:ring-2 ${theme.input} ${theme.inputFocus}`;

  const numInput = (dir) => (
    <input
      key={dir}
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      value={values?.[dir] ?? ""}
      onChange={(e) => onChange(dir, onlyDigits(e.target.value))}
      onMouseDown={(e) => e.stopPropagation()}
      className={inputCls}
      aria-label={`${label} ${dir}`}
    />
  );

  return (
    <div
      onMouseDown={onMouseDown}
      style={{
        width: NODE_W,
        height: NODE_H,
        cursor: isDragging ? "grabbing" : "grab",
        userSelect: "none",
        opacity: isDragging ? 0.35 : 1,
      }}
      className={`rounded-xl border p-2.5 shadow-sm ${
        d ? "border-[#1e3052] bg-[#0a1525]" : "border-slate-200 bg-white"
      }`}
    >
      <div className="grid grid-cols-3 items-center justify-items-center gap-1">
        {/* row 1 */}
        <span />
        {numInput("N")}
        <span />

        {/* row 2 */}
        {numInput("W")}
        <input
          type="text"
          value={label}
          onChange={(e) => onLabelChange(e.target.value)}
          onMouseDown={(e) => e.stopPropagation()}
          title="Click to edit location name"
          className={`h-10 w-full rounded-md border px-0.5 text-center text-[10px] font-bold focus:outline-none focus:ring-2 ${theme.inputFocus} ${
            d
              ? "bg-[#1d1733] border-violet-900/50 text-violet-200 placeholder:text-violet-700"
              : "bg-violet-100 border-violet-200 text-violet-800 placeholder:text-violet-400"
          }`}
        />
        {numInput("E")}

        {/* row 3 */}
        <span />
        {numInput("S")}
        <span />
      </div>
    </div>
  );
}

/* ─── Modal ─────────────────────────────────────────────────────────── */
export function BtFlowCompareModal({ open, onClose, result, projectId, theme, d }) {
  const files = useMemo(() => result?.files || [], [result]);

  const availableTimes = useMemo(() => {
    const set = new Set();
    for (const f of files)
      for (const iv of f.intervals || []) {
        const m = intervalMinutes(iv);
        if (m != null) set.add(m);
      }
    return [...set].sort((a, b) => a - b);
  }, [files]);

  const types = useMemo(() => {
    const set = new Set();
    for (const f of files) set.add(detectType(f.file_name));
    return [...set].sort();
  }, [files]);

  /* controls */
  const [selectedType, setSelectedType] = useState(null);
  const [period,  setPeriod]  = useState("AM");
  const [fromMin, setFromMin] = useState(null);
  const [toMin,   setToMin]   = useState(null);
  const [columns, setColumns] = useState(4);

  /* data */
  const [cells,     setCells]     = useState({});  // { [key]: {N,E,S,W} }
  const [labels,    setLabels]    = useState({});  // { [key]: string }
  const [positions, setPositions] = useState({});  // { [key]: {col,row} }
  const [nodeKeys,  setNodeKeys]  = useState([]);
  const [populated, setPopulated] = useState(false);

  /* drag */
  const dragRef  = useRef(null);   // mutable drag state (avoid stale closures)
  const [dragState, setDragState] = useState(null);
  // dragState = { key, startCol, startRow, dx, dy, snapCol, snapRow } | null

  /* reset on open */
  useEffect(() => {
    if (!open) return;
    setSelectedType((p) => (p && types.includes(p) ? p : types[0] ?? null));
    setCells({}); setLabels({}); setPositions({});
    setNodeKeys([]); setPopulated(false);
    dragRef.current = null; setDragState(null);
  }, [open, types]);

  /* snap period → From/To */
  useEffect(() => {
    if (!availableTimes.length) return;
    const want    = PERIOD_DEFAULTS[period] || PERIOD_DEFAULTS.AM;
    const nearest = (t) => availableTimes.reduce((b, x) => Math.abs(x - t) < Math.abs(b - t) ? x : b, availableTimes[0]);
    setFromMin(nearest(want.from));
    setToMin(nearest(want.to));
  }, [period, availableTimes]);

  const nodes = useMemo(() => {
    if (!selectedType) return [];
    return files
      .filter((f) => detectType(f.file_name) === selectedType)
      .map((f) => ({ key: f.file_name, label: locationLabel(f.file_name), ref: f }));
  }, [files, selectedType]);

  /* ── actions ─────────────────────────────── */
  const fillFromCsv = () => {
    if (fromMin == null || toMin == null) return;
    const cols = Math.max(1, Number(columns) || 1);
    const nc = {}, nl = {}, np = {};
    nodes.forEach((node, i) => {
      const dir = directionTotals(node.ref, fromMin, toMin);
      nc[node.key] = { N: String(dir.N), E: String(dir.E), S: String(dir.S), W: String(dir.W) };
      nl[node.key] = labels[node.key] ?? node.label;
      np[node.key] = { col: i % cols, row: Math.floor(i / cols) };
    });
    setCells(nc); setLabels(nl); setPositions(np);
    setNodeKeys(nodes.map((n) => n.key));
    setPopulated(true);
  };

  const clearAll = () => {
    setCells((prev) => {
      const next = {};
      nodeKeys.forEach((k) => { next[k] = { N: "", E: "", S: "", W: "" }; });
      return next;
    });
  };

  const updateCell  = (k, dir, val) => setCells((p)  => ({ ...p, [k]: { ...(p[k] || {}), [dir]: val } }));
  const updateLabel = (k, val)      => setLabels((p) => ({ ...p, [k]: val }));

  /* ── drag handlers ───────────────────────── */
  const handleMouseDown = useCallback((key, e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const { col, row } = positions[key] || { col: 0, row: 0 };
    dragRef.current = { key, startMX: e.clientX, startMY: e.clientY, startCol: col, startRow: row, snapCol: col, snapRow: row };
    setDragState({ key, startCol: col, startRow: row, dx: 0, dy: 0, snapCol: col, snapRow: row });
  }, [positions]);

  useEffect(() => {
    if (!open) return;
    const onMove = (e) => {
      if (!dragRef.current) return;
      const { startMX, startMY, startCol, startRow } = dragRef.current;
      const dx = e.clientX - startMX;
      const dy = e.clientY - startMY;
      const snapCol = Math.max(0, startCol + Math.round(dx / CELL_W));
      const snapRow = Math.max(0, startRow + Math.round(dy / CELL_H));
      dragRef.current.snapCol = snapCol;
      dragRef.current.snapRow = snapRow;
      setDragState({ key: dragRef.current.key, startCol, startRow, dx, dy, snapCol, snapRow });
    };
    const onUp = () => {
      if (!dragRef.current) { setDragState(null); return; }
      const { key, snapCol, snapRow } = dragRef.current;
      dragRef.current = null;
      setDragState(null);
      setPositions((prev) => {
        const swapKey = Object.keys(prev).find((k) => k !== key && prev[k].col === snapCol && prev[k].row === snapRow);
        const next = { ...prev, [key]: { col: snapCol, row: snapRow } };
        if (swapKey) next[swapKey] = { col: prev[key].col, row: prev[key].row };
        return next;
      });
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup",   onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup",   onUp);
    };
  }, [open]);

  /* ── comparison badges ───────────────────── */
  const comparisons = useMemo(() => {
    const draggingKey = dragState?.key;
    const posMap = {};
    nodeKeys.forEach((k) => {
      const p = positions[k];
      if (p) posMap[`${p.col}_${p.row}`] = k;
    });
    const badges = [];
    nodeKeys.forEach((k) => {
      if (k === draggingKey) return;
      const p = positions[k];
      if (!p) return;
      const rightKey = posMap[`${p.col + 1}_${p.row}`];
      if (rightKey && rightKey !== draggingKey) {
        const cmp = flowCompare(cells[k]?.E, cells[rightKey]?.W);
        if (cmp.text)
          badges.push({ id: `h_${k}`, x: p.col * CELL_W + NODE_W + H_GAP / 2, y: p.row * CELL_H + NODE_H / 2, result: cmp });
      }
      const belowKey = posMap[`${p.col}_${p.row + 1}`];
      if (belowKey && belowKey !== draggingKey) {
        const cmp = flowCompare(cells[k]?.S, cells[belowKey]?.N);
        if (cmp.text)
          badges.push({ id: `v_${k}`, x: p.col * CELL_W + NODE_W / 2, y: p.row * CELL_H + NODE_H + V_GAP / 2, result: cmp });
      }
    });
    return badges;
  }, [nodeKeys, positions, cells, dragState?.key]);

  /* ── canvas size ─────────────────────────── */
  const canvasSize = useMemo(() => {
    let mc = 0, mr = 0;
    nodeKeys.forEach((k) => {
      const p = positions[k];
      if (p) { mc = Math.max(mc, p.col); mr = Math.max(mr, p.row); }
    });
    return { w: (mc + 1) * CELL_W + PAD * 2, h: (mr + 1) * CELL_H + PAD * 2 };
  }, [nodeKeys, positions]);

  if (!open) return null;

  const selectCls = `rounded-lg border px-2.5 py-1.5 text-sm ${theme.input} ${theme.inputFocus} focus:outline-none focus:ring-2`;
  const btnGhost  = d
    ? "border-[#1e3052] text-slate-300 hover:bg-[#1e3052]/60"
    : "border-slate-300 text-slate-600 hover:bg-slate-100";

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto p-4 sm:p-6"
      style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(3px)" }}
      onClick={onClose}
    >
      <div
        className={`my-2 flex w-full max-w-[1600px] flex-col rounded-2xl border shadow-2xl ${theme.card}`}
        style={{ maxHeight: "92vh" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* ── Header ── */}
        <div className={`flex flex-wrap items-start justify-between gap-3 border-b px-5 py-4 ${theme.divider}`}>
          <div>
            <h2 className={`text-base font-bold ${theme.text}`}>Flow Comparison</h2>
            <p className={`mt-0.5 text-xs ${theme.textSub}`}>
              Project: <span className={`font-semibold ${theme.text}`}>{projectId || "—"}</span>
              {" · "}drag boxes side-by-side to compare flows
            </p>
          </div>
          <button type="button" onClick={onClose}
            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${btnGhost}`}>
            Close
          </button>
        </div>

        {/* ── Controls ── */}
        <div className={`flex flex-wrap items-end gap-3 border-b px-5 py-3 ${theme.divider}`}>
          {/* Period */}
          <div className="flex flex-col gap-1">
            <span className={`text-[11px] font-semibold ${theme.textSub}`}>Period</span>
            <div className={`flex overflow-hidden rounded-lg border ${d ? "border-[#1e3052]" : "border-slate-300"}`}>
              {["AM", "NOON", "PM"].map((p) => (
                <button key={p} type="button" onClick={() => setPeriod(p)}
                  className={`px-3 py-1.5 text-xs font-semibold transition-colors ${
                    period === p ? "bg-blue-600 text-white"
                      : d ? "text-slate-300 hover:bg-[#1e3052]/60" : "text-slate-600 hover:bg-slate-100"
                  }`}>
                  {p}
                </button>
              ))}
            </div>
          </div>

          {/* From */}
          <label className="flex flex-col gap-1">
            <span className={`text-[11px] font-semibold ${theme.textSub}`}>From</span>
            <select className={selectCls} value={fromMin ?? ""} onChange={(e) => setFromMin(Number(e.target.value))}>
              {availableTimes.map((t) => <option key={t} value={t}>{minutesToHHMM(t)}</option>)}
            </select>
          </label>

          {/* To */}
          <label className="flex flex-col gap-1">
            <span className={`text-[11px] font-semibold ${theme.textSub}`}>To</span>
            <select className={selectCls} value={toMin ?? ""} onChange={(e) => setToMin(Number(e.target.value))}>
              {availableTimes.map((t) => <option key={t} value={t}>{minutesToHHMM(t)}</option>)}
            </select>
          </label>

          {/* Type */}
          <label className="flex flex-col gap-1">
            <span className={`text-[11px] font-semibold ${theme.textSub}`}>Type</span>
            <select className={selectCls} value={selectedType ?? ""}
              onChange={(e) => { setSelectedType(e.target.value); setPopulated(false); setCells({}); }}>
              {types.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>

          {/* Columns */}
          <label className="flex flex-col gap-1">
            <span className={`text-[11px] font-semibold ${theme.textSub}`}>Columns</span>
            <input type="text" inputMode="numeric" value={columns}
              onChange={(e) => setColumns(onlyDigits(e.target.value) || "1")}
              className={`w-16 ${selectCls}`} />
          </label>

          <div className="ml-auto flex items-end gap-2">
            <button type="button" onClick={fillFromCsv}
              disabled={!nodes.length || fromMin == null}
              className={`rounded-lg px-4 py-2 text-sm font-semibold shadow-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${theme.btn}`}>
              Start
            </button>
            <button type="button" onClick={fillFromCsv}
              disabled={!nodes.length || fromMin == null}
              className={`rounded-lg border px-4 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${btnGhost}`}>
              Iterate
            </button>
            <button type="button" onClick={clearAll}
              disabled={!nodeKeys.length}
              className={`rounded-lg border px-4 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${btnGhost}`}>
              Clear
            </button>
          </div>
        </div>

        {/* ── Legend (no badge format text) ── */}
        <div className={`flex flex-wrap items-center gap-4 px-5 py-2 text-[11px] ${theme.textSub}`}>
          <span className={theme.textMuted}>Drag boxes side-by-side — comparison appears when adjacent</span>
          <span className="flex items-center gap-1.5">
            <span className={`inline-block h-2.5 w-2.5 rounded-sm ${d ? "bg-emerald-700" : "bg-emerald-300"}`} />
            match
          </span>
          <span className="flex items-center gap-1.5">
            <span className={`inline-block h-2.5 w-2.5 rounded-sm ${d ? "bg-amber-700" : "bg-amber-300"}`} />
            ≤5% off
          </span>
          <span className="flex items-center gap-1.5">
            <span className={`inline-block h-2.5 w-2.5 rounded-sm ${d ? "bg-red-700" : "bg-red-300"}`} />
            mismatch
          </span>
        </div>

        {/* ── Canvas ── */}
        <div className="min-h-0 flex-1 overflow-auto px-5 py-5">
          {!nodes.length ? (
            <p className={`text-sm ${theme.textSub}`}>
              No locations found for the selected type. Upload manual-count CSVs and run DB Check first.
            </p>
          ) : !populated ? (
            <p className={`text-sm ${theme.textSub}`}>
              Press <span className={`font-semibold ${theme.text}`}>Start</span> to load{" "}
              {nodes.length} location{nodes.length !== 1 ? "s" : ""} for{" "}
              <span className={`font-semibold ${theme.text}`}>{selectedType}</span>{" "}
              between {fromMin != null ? minutesToHHMM(fromMin) : "—"} and{" "}
              {toMin != null ? minutesToHHMM(toMin) : "—"}.
            </p>
          ) : (
            <div
              style={{ position: "relative", width: canvasSize.w, height: canvasSize.h, minWidth: "100%" }}
            >
              {/* Drop-target ghost (dashed outline at snap position) */}
              {dragState && (
                <div
                  style={{
                    position: "absolute",
                    left: PAD + dragState.snapCol * CELL_W,
                    top:  PAD + dragState.snapRow * CELL_H,
                    width: NODE_W,
                    height: NODE_H,
                    border: `2px dashed ${d ? "#6366f1" : "#818cf8"}`,
                    borderRadius: 12,
                    opacity: 0.55,
                    pointerEvents: "none",
                    transition: "left 0.08s, top 0.08s",
                  }}
                />
              )}

              {/* Nodes */}
              {nodeKeys.map((key) => {
                const pos   = positions[key] || { col: 0, row: 0 };
                const isDragging = dragState?.key === key;
                const left = isDragging
                  ? PAD + dragState.startCol * CELL_W + dragState.dx
                  : PAD + pos.col * CELL_W;
                const top = isDragging
                  ? PAD + dragState.startRow * CELL_H + dragState.dy
                  : PAD + pos.row * CELL_H;
                return (
                  <div
                    key={key}
                    style={{
                      position: "absolute",
                      left,
                      top,
                      zIndex: isDragging ? 50 : 1,
                      transition: isDragging ? "none" : "left 0.12s, top 0.12s",
                    }}
                  >
                    <FlowNode
                      nodeKey={key}
                      label={labels[key] ?? key}
                      values={cells[key] || { N: "", E: "", S: "", W: "" }}
                      onLabelChange={(v) => updateLabel(key, v)}
                      onChange={(dir, val) => updateCell(key, dir, val)}
                      theme={theme}
                      d={d}
                      isDragging={isDragging}
                      onMouseDown={(e) => handleMouseDown(key, e)}
                    />
                  </div>
                );
              })}

              {/* Comparison badges — only between committed adjacent nodes */}
              {comparisons.map((badge) => (
                <div
                  key={badge.id}
                  style={{
                    position: "absolute",
                    left: PAD + badge.x,
                    top:  PAD + badge.y,
                    transform: "translate(-50%, -50%)",
                    zIndex: 10,
                    pointerEvents: "none",
                  }}
                >
                  <span className={`whitespace-nowrap rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold shadow-sm ${badgeCls(badge.result.tone, d)}`}>
                    {badge.result.text}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
