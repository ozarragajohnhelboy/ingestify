import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { csvDownloadName } from "../lib/allFlowExport.js";

/**
 * Name the spreadsheet export CSV. Combined TMC+ATR studies pick which study
 * to download.
 */
export function AllFlowEditExportModal({
  defaultName,
  defaultNames = {},
  sources = [],
  initialSource = "",
  busy = false,
  error = "",
  onConfirm,
  onCancel,
  d,
  theme,
}) {
  const [source, setSource] = useState(initialSource || sources[0] || "");
  const [filename, setFilename] = useState(
    defaultNames[initialSource || sources[0]] || defaultName || "",
  );

  useEffect(() => {
    setSource(initialSource || sources[0] || "");
  }, [initialSource, sources]);

  useEffect(() => {
    setFilename(defaultNames[source] || defaultName || "");
  }, [source, defaultNames, defaultName]);

  if (typeof document === "undefined") return null;

  const ready = Boolean(csvDownloadName(filename)) && !busy;
  const showSourcePick = sources.length > 1;

  return createPortal(
    <div
      className="fixed inset-0 z-[1400] flex items-center justify-center px-4"
      style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }}
      onClick={busy ? undefined : onCancel}
      role="presentation"
    >
      <div
        className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl space-y-4 ${theme.card}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="all-flow-export-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="space-y-2">
          <h2 id="all-flow-export-title" className={`text-base font-bold ${theme.text}`}>
            Export
          </h2>
          <p className={`text-sm leading-relaxed ${theme.textSub}`}>
            Downloads a CSV of every sheet in the spreadsheet, with the numbers
            you see now. You can change the file name. It stays a CSV.
          </p>
          {showSourcePick ? (
            <fieldset className="space-y-2">
              <legend className={`text-xs font-semibold ${theme.textSub}`}>Study</legend>
              {sources.map((choice) => (
                <label
                  key={choice}
                  className={`flex items-center gap-2 text-sm ${
                    busy ? "cursor-not-allowed opacity-60" : "cursor-pointer"
                  } ${theme.text}`}
                >
                  <input
                    type="radio"
                    name="all-flow-sheet-export-source"
                    value={choice}
                    checked={source === choice}
                    disabled={busy}
                    onChange={() => setSource(choice)}
                    className="accent-emerald-500"
                  />
                  {choice === "atr" ? "ATR" : "TMC"}
                </label>
              ))}
            </fieldset>
          ) : null}
          <label className={`block text-xs font-semibold ${theme.textSub}`} htmlFor="all-flow-export-filename">
            File name
          </label>
          <input
            id="all-flow-export-filename"
            type="text"
            value={filename}
            onChange={(event) => setFilename(event.target.value)}
            disabled={busy}
            className={`w-full rounded-xl border px-3 py-2 text-sm ${
              d
                ? "border-[#1e3052] bg-[#0a1525] text-slate-100"
                : "border-slate-300 bg-white text-slate-800"
            }`}
          />
          {error ? (
            <p className="text-sm font-medium text-red-500" role="alert">{error}</p>
          ) : null}
        </div>
        <div className="flex gap-3 pt-1">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all duration-150 ${
              d
                ? "border-[#1e3052] text-slate-200 hover:border-blue-500/60"
                : "border-slate-300 text-slate-700 hover:border-slate-400"
            } disabled:opacity-60`}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onConfirm(csvDownloadName(filename), source || sources[0])}
            disabled={!ready}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 ${
              d
                ? "bg-emerald-600 hover:bg-emerald-500 text-white"
                : "bg-emerald-600 hover:bg-emerald-700 text-white"
            } disabled:opacity-60`}
          >
            {busy ? "Exporting…" : "Export"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default AllFlowEditExportModal;
