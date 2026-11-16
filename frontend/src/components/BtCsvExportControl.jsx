import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { exportBtCsvBundle, fetchCsvExportGroups, formatApiError } from "../api/upload.js";
import { BT_CSV_EXPORT_ENABLED } from "../lib/featureFlags.js";

function clampExportPercent(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, n));
}

/**
 * Export button + dropdown: groups the currently uploaded valid CSVs by their
 * derived BT-* vehicle type and downloads a ZIP:
 *   Structured (Flowed / Manual-counts) → {project}/{loc}/{Type}/file.csv
 *   Unstructured (Day / freeform trees) → mirrors the uploaded folder paths
 * GCS append suffixes like (16) are stripped on ZIP filenames only.
 * Includes an "All" choice to export every type at once.
 */
export function BtCsvExportControl({
  files,
  destinationPrefix,
  projectCode,
  theme,
  d,
  menuPlacement = "down",
  /** Nested inside All Flow's ATR/TMC export menu. */
  embedded = false,
  /** All Flow hand-edited counts per uploaded file. The export changes only those cells. */
  editsByObject = null,
}) {
  const [open, setOpen] = useState(false);
  const [groups, setGroups] = useState([]);
  const [groupsLoading, setGroupsLoading] = useState(false);
  const [groupsError, setGroupsError] = useState("");
  const [selected, setSelected] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [exportError, setExportError] = useState("");
  const [progress, setProgress] = useState(null);
  const rootRef = useRef(null);
  const loadedForRef = useRef("");

  const ALL_TYPE = "ALL";

  const objectNames = useMemo(
    () => (files || []).map((f) => f.object_name).filter(Boolean),
    [files],
  );
  const objectNamesKey = objectNames.join("|");
  const totalExportable = useMemo(
    () => groups.reduce((sum, g) => sum + (g.file_count || 0), 0),
    [groups],
  );
  const allSelected = groups.length > 0 && selected.has(ALL_TYPE);

  useEffect(() => {
    setOpen(false);
    setGroups([]);
    setGroupsError("");
    setSelected(new Set());
    setExportError("");
    setProgress(null);
    loadedForRef.current = "";
  }, [objectNamesKey]);

  useEffect(() => {
    if (!open || embedded) return;
    const onDocClick = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open, embedded]);

  useEffect(() => {
    if ((!open && !embedded) || !objectNames.length) return undefined;

    if (loadedForRef.current === objectNamesKey) {
      setGroupsLoading(false);
      return undefined;
    }

    let cancelled = false;
    setGroupsLoading(true);
    setGroupsError("");
    fetchCsvExportGroups({ object_names: objectNames })
      .then((data) => {
        if (cancelled) return;
        loadedForRef.current = objectNamesKey;
        setGroups(data?.groups || []);
      })
      .catch((err) => {
        if (cancelled) return;
        setGroupsError(formatApiError(err));
      })
      .finally(() => {
        setGroupsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, embedded, objectNames, objectNamesKey]);

  const toggleType = (typeCode) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (typeCode === ALL_TYPE) {
        if (next.has(ALL_TYPE)) next.clear();
        else {
          next.clear();
          next.add(ALL_TYPE);
        }
        return next;
      }
      next.delete(ALL_TYPE);
      if (next.has(typeCode)) next.delete(typeCode);
      else next.add(typeCode);
      return next;
    });
  };

  const handleExport = useCallback(async () => {
    if (busy || !selected.size || !destinationPrefix || groupsLoading) return;
    setBusy(true);
    setExportError("");
    setProgress({ percent: 0, label: "Preparing export…" });
    try {
      const result = await exportBtCsvBundle(
        {
          destination_prefix: destinationPrefix,
          object_names: objectNames,
          type_codes: [...selected],
          project_code: projectCode || "",
          ...(editsByObject && Object.keys(editsByObject).length ? { edits_by_object: editsByObject } : {}),
        },
        undefined,
        {
          onProgress: (p) => {
            const percent = clampExportPercent(p?.percent ?? (p?.phase === "saving" ? 100 : 0));
            setProgress({
              percent,
              label: p?.phase === "saving" ? "Saving…" : "Downloading…",
            });
          },
        },
      );
      if (result?.skippedCount) {
        setExportError(
          `${result.skippedCount} file${result.skippedCount === 1 ? "" : "s"} could not be retrieved and were skipped.`,
        );
      } else {
        setOpen(false);
      }
    } catch (err) {
      setExportError(formatApiError(err));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }, [busy, selected, destinationPrefix, objectNames, projectCode, groupsLoading, editsByObject]);

  if (!embedded && (!BT_CSV_EXPORT_ENABLED || !files?.length)) return null;

  const canExport = selected.size > 0 && Boolean(destinationPrefix) && !busy && !groupsLoading;
  const menuUp = menuPlacement === "up";
  const showMenu = open || embedded;
  const menuBody = (
          <>
          <p className={`text-[10px] font-bold uppercase tracking-wider px-1.5 pb-1 ${d ? "text-slate-500" : "text-slate-400"}`}>
            Export by vehicle type
          </p>

          {groupsLoading ? (
            <p className={`text-xs px-1.5 py-2 ${theme.textSub}`}>Checking uploaded files…</p>
          ) : groupsError ? (
            <p className={`text-[11px] px-1.5 py-1 ${d ? "text-red-300" : "text-red-600"}`}>{groupsError}</p>
          ) : groups.length === 0 ? (
            <p className={`text-xs px-1.5 py-2 ${theme.textSub}`}>No exportable CSV types found.</p>
          ) : (
            <>
              <label
                className={`flex items-center gap-2 px-1.5 py-1.5 rounded-lg text-xs font-semibold ${
                  busy ? "cursor-not-allowed opacity-60" : "cursor-pointer"
                } ${d ? "text-slate-100 hover:bg-[#1e3052]/60" : "text-slate-800 hover:bg-slate-50"}`}
              >
                <input
                  type="checkbox"
                  checked={allSelected}
                  disabled={busy}
                  onChange={() => toggleType(ALL_TYPE)}
                  className="accent-emerald-500"
                />
                <span className="flex-1 truncate">All</span>
                <span className={`text-[10px] tabular-nums font-normal ${theme.textMuted}`}>{totalExportable}</span>
              </label>
              <div className={`my-1 border-t ${d ? "border-[#1e3052]" : "border-slate-200"}`} />
              {groups.map((g) => (
                <label
                  key={g.type_code}
                  className={`flex items-center gap-2 px-1.5 py-1.5 rounded-lg text-xs ${
                    busy || allSelected ? "cursor-not-allowed opacity-60" : "cursor-pointer"
                  } ${d ? "text-slate-200 hover:bg-[#1e3052]/60" : "text-slate-700 hover:bg-slate-50"}`}
                >
                  <input
                    type="checkbox"
                    checked={allSelected || selected.has(g.type_code)}
                    disabled={busy || allSelected}
                    onChange={() => toggleType(g.type_code)}
                    className="accent-emerald-500"
                  />
                  <span className="flex-1 truncate">{g.label}</span>
                  <span className={`text-[10px] tabular-nums ${theme.textMuted}`}>{g.file_count}</span>
                </label>
              ))}
            </>
          )}

          {exportError ? (
            <p className={`px-1.5 py-1 text-[11px] ${d ? "text-red-300" : "text-red-600"}`}>{exportError}</p>
          ) : null}

          {!destinationPrefix ? (
            <p className={`px-1.5 py-1 text-[11px] ${d ? "text-amber-300" : "text-amber-700"}`}>
              Project destination is not ready — enter a Project ID first.
            </p>
          ) : null}

          {busy && progress ? (
            <div className="mt-2 mx-0.5">
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[10px] font-semibold ${theme.textSub}`}>{progress.label}</span>
                <span className={`text-[10px] font-semibold tabular-nums ${theme.textSub}`}>
                  {Math.round(progress.percent)}%
                </span>
              </div>
              <div
                className={`mt-1 h-1.5 w-full rounded-full overflow-hidden ${d ? "bg-[#1e3052]" : "bg-slate-200"}`}
              >
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
            </div>
          ) : null}

          <button
            type="button"
            disabled={!canExport}
            onClick={handleExport}
            className={`mt-1.5 w-full inline-flex items-center justify-center gap-1.5 text-[11px] font-semibold px-3 py-1.5 rounded-lg border transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
              d
                ? "bg-emerald-600 border-emerald-500 text-white hover:bg-emerald-500"
                : "bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700"
            }`}
          >
            {busy ? "Exporting…" : "Export Selected"}
          </button>
          </>
  );

  if (embedded) return menuBody;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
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

      {showMenu ? (
        <div
          className={`absolute right-0 z-20 w-56 rounded-xl border shadow-lg p-2 ${
            menuUp ? "bottom-full mb-1.5" : "top-full mt-1.5"
          } ${d ? "bg-[#0a1525] border-[#1e3052]" : "bg-[#f4f7fb] border-[#c5d0de]"}`}
        >
          {menuBody}
        </div>
      ) : null}
    </div>
  );
}
