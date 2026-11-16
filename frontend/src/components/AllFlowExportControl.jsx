import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { exportTrjReport, formatApiError } from "../api/upload.js";
import { BT_CSV_EXPORT_ENABLED } from "../lib/featureFlags.js";
import {
  ATR_EXPORT_LABELS,
  allFlowExportSources,
  atrExportKinds,
  atrExportTargets,
} from "../lib/allFlowExport.js";
import { BtCsvExportControl } from "./BtCsvExportControl.jsx";

function clampExportPercent(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, n));
}

/** ALG export payload. Volume and class keep the finished template; only edited cells change. */
function atrExportPayload(target, kind, editsByLocation) {
  const edits = editsByLocation?.[target.locationId];
  return {
    kind,
    source: "alg_report",
    project_id: target.projectId,
    location_id: target.locationId,
    run_trans_id: target.runTransId,
    ...(edits?.length ? { edits } : {}),
  };
}

/**
 * All Flow Export. TMC is the uploaded CSV ZIP. ATR is the finished ALG volume
 * template (matched movements, combined counts), plus the class template when
 * the ATR study is class. Overlay of the other study lets the user pick ATR or
 * TMC first.
 */
export function AllFlowExportControl({
  files,
  atrFiles,
  atrProjectId,
  atrStudy = false,
  destinationPrefix,
  projectCode,
  theme,
  d,
  menuPlacement = "down",
  /** All Flow hand-edited TMC counts per uploaded file, for the raw CSV export. */
  tmcEdits = null,
  /** All Flow hand-edited ATR volume and class counts per Location ID, for the ALG export. */
  atrEdits = null,
}) {
  const sources = useMemo(
    () => allFlowExportSources({ atrStudy, tmcFiles: files, atrFiles }),
    [atrStudy, files, atrFiles],
  );
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState(sources[0] || "");
  const [selectedKinds, setSelectedKinds] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [exportError, setExportError] = useState("");
  const [progress, setProgress] = useState(null);
  const rootRef = useRef(null);
  const atrKinds = useMemo(() => atrExportKinds(atrFiles), [atrFiles]);
  const targets = useMemo(
    () => atrExportTargets(atrFiles, atrProjectId || projectCode),
    [atrFiles, atrProjectId, projectCode],
  );
  const sourceKey = sources.join("|");

  useEffect(() => {
    if (!sources.includes(source)) setSource(sources[0] || "");
  }, [sources, source]);

  useEffect(() => {
    setOpen(false);
    setSelectedKinds(new Set());
    setExportError("");
    setProgress(null);
  }, [sourceKey]);

  useEffect(() => {
    setSelectedKinds((prev) => new Set([...prev].filter((kind) => atrKinds.includes(kind))));
  }, [atrKinds]);

  useEffect(() => {
    if (!open) return undefined;
    const onDocClick = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  const toggleKind = (kind) => {
    setSelectedKinds((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  };

  const handleAtrExport = useCallback(async () => {
    const kinds = atrKinds.filter((kind) => selectedKinds.has(kind));
    if (busy || !kinds.length || !targets.length) return;
    setBusy(true);
    setExportError("");
    setProgress({ percent: 0, label: "Preparing export…" });
    try {
      const total = kinds.length * targets.length;
      let done = 0;
      for (const target of targets) {
        for (const kind of kinds) {
          await exportTrjReport(
            atrExportPayload(target, kind, atrEdits),
            undefined,
            {
              onProgress: (p) => {
                const local = clampExportPercent(p?.percent ?? (p?.phase === "saving" ? 100 : 0));
                const percent = ((done + local / 100) / total) * 100;
                setProgress({
                  percent,
                  label: p?.phase === "saving"
                    ? `Saving ${target.locationId} ${ATR_EXPORT_LABELS[kind]}`
                    : `Downloading ${target.locationId} ${ATR_EXPORT_LABELS[kind]}`,
                });
              },
            },
          );
          done += 1;
        }
      }
      setOpen(false);
    } catch (err) {
      setExportError(formatApiError(err));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }, [atrEdits, atrKinds, busy, selectedKinds, targets]);

  if (!sources.length) return null;
  if (!BT_CSV_EXPORT_ENABLED && !sources.includes("atr")) return null;

  const menuUp = menuPlacement === "up";
  const showSourcePick = sources.length > 1;
  const atrReady = source === "atr";
  const canAtrExport = atrReady && selectedKinds.size > 0 && targets.length > 0 && !busy;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className={`inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border transition-colors ${
          d
            ? "border-[#1e3052] text-emerald-300 hover:bg-[#1e3052]/60"
            : "border-slate-300 text-emerald-700 hover:bg-slate-100"
        }`}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 5 17 10" />
          <line x1="12" y1="5" x2="12" y2="15" />
        </svg>
        Export
      </button>

      {open ? (
        <div
          className={`absolute right-0 z-20 w-56 rounded-xl border shadow-lg p-2 ${
            menuUp ? "bottom-full mb-1.5" : "top-full mt-1.5"
          } ${d ? "bg-[#0a1525] border-[#1e3052]" : "bg-[#f4f7fb] border-[#c5d0de]"}`}
        >
          {showSourcePick ? (
            <>
              <p className={`text-[10px] font-bold uppercase tracking-wider px-1.5 pb-1 ${d ? "text-slate-500" : "text-slate-400"}`}>
                Export
              </p>
              {sources.map((choice) => (
                <label
                  key={choice}
                  className={`flex items-center gap-2 px-1.5 py-1.5 rounded-lg text-xs ${
                    busy ? "cursor-not-allowed opacity-60" : "cursor-pointer"
                  } ${d ? "text-slate-200 hover:bg-[#1e3052]/60" : "text-slate-700 hover:bg-slate-50"}`}
                >
                  <input
                    type="radio"
                    name="all-flow-export-source"
                    checked={source === choice}
                    disabled={busy}
                    onChange={() => {
                      setSource(choice);
                      setExportError("");
                    }}
                    className="accent-emerald-500"
                  />
                  <span>{choice === "atr" ? "ATR" : "TMC"}</span>
                </label>
              ))}
              <div className={`my-1 border-t ${d ? "border-[#1e3052]" : "border-slate-200"}`} />
            </>
          ) : null}

          {source === "tmc" ? (
            <BtCsvExportControl
              files={files}
              destinationPrefix={destinationPrefix}
              projectCode={projectCode}
              theme={theme}
              d={d}
              embedded
              editsByObject={tmcEdits}
            />
          ) : null}

          {atrReady ? (
            <>
              <p className={`text-[10px] font-bold uppercase tracking-wider px-1.5 pb-1 ${d ? "text-slate-500" : "text-slate-400"}`}>
                ALG report
              </p>
              {!targets.length ? (
                <p className={`text-xs px-1.5 py-2 ${theme.textSub}`}>
                  Finish an ALG report first, then export.
                </p>
              ) : (
                atrKinds.map((kind) => (
                  <label
                    key={kind}
                    className={`flex items-center gap-2 px-1.5 py-1.5 rounded-lg text-xs ${
                      busy ? "cursor-not-allowed opacity-60" : "cursor-pointer"
                    } ${d ? "text-slate-200 hover:bg-[#1e3052]/60" : "text-slate-700 hover:bg-slate-50"}`}
                  >
                    <input
                      type="checkbox"
                      checked={selectedKinds.has(kind)}
                      disabled={busy}
                      onChange={() => toggleKind(kind)}
                      className="accent-emerald-500"
                    />
                    <span className="flex-1 truncate">{ATR_EXPORT_LABELS[kind]}</span>
                    <span className={`text-[10px] tabular-nums ${theme.textMuted}`}>{targets.length}</span>
                  </label>
                ))
              )}
              {exportError ? (
                <p className={`px-1.5 py-1 text-[11px] ${d ? "text-red-300" : "text-red-600"}`}>{exportError}</p>
              ) : null}
              {busy && progress ? (
                <div className="mt-2 mx-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-[10px] font-semibold ${theme.textSub}`}>{progress.label}</span>
                    <span className={`text-[10px] font-semibold tabular-nums ${theme.textSub}`}>
                      {Math.round(progress.percent)}%
                    </span>
                  </div>
                  <div className={`mt-1 h-1.5 w-full rounded-full overflow-hidden ${d ? "bg-[#1e3052]" : "bg-slate-200"}`}>
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-all"
                      style={{ width: `${progress.percent}%` }}
                    />
                  </div>
                </div>
              ) : null}
              <button
                type="button"
                disabled={!canAtrExport}
                onClick={() => { void handleAtrExport(); }}
                className={`mt-1.5 w-full inline-flex items-center justify-center gap-1.5 text-[11px] font-semibold px-3 py-1.5 rounded-lg border transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                  d
                    ? "bg-emerald-600 border-emerald-500 text-white hover:bg-emerald-500"
                    : "bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700"
                }`}
              >
                {busy ? "Exporting…" : "Export Selected"}
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
