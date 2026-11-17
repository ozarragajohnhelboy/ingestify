import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

function editDataCls(d, compact) {
  return `inline-flex items-center gap-2 rounded-lg border font-semibold shadow-sm transition-all hover:shadow ${
    compact ? "px-2.5 py-1 text-[11px]" : "px-3 py-1.5 text-xs"
  } ${
    d
      ? "border-blue-500/50 bg-blue-600 text-white hover:bg-blue-500"
      : "border-blue-600 bg-blue-600 text-white hover:bg-blue-700"
  }`;
}

function saveCls(d, compact) {
  return `inline-flex items-center rounded-lg border font-semibold shadow-sm transition-all hover:shadow ${
    compact ? "px-2.5 py-1 text-[11px]" : "px-3 py-1.5 text-xs"
  } ${
    d
      ? "border-emerald-500/50 bg-emerald-600 text-white hover:bg-emerald-500"
      : "border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700"
  }`;
}

/**
 * "Edit data" opens the spreadsheet. After "Save changes", "Save" appears next to it.
 */
export function AllFlowEditDataButton({ count = 0, onClick, d, compact = false }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Open the spreadsheet to edit the counts"
      className={editDataCls(d, compact)}
    >
      Edit data
      {count > 0 ? (
        <span
          data-testid="edit-data-count"
          className="rounded-full bg-white/25 px-1.5 text-[10px] font-bold leading-4"
        >
          {count}
        </span>
      ) : null}
    </button>
  );
}

export function AllFlowSaveButton({ onClick, d, compact = false }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Overwrite deliverable counts with the edited numbers on screen"
      className={saveCls(d, compact)}
    >
      Save
    </button>
  );
}

/** Edit data, plus Save once the spreadsheet has written changes to All Flow. */
export function AllFlowEditBar({ count = 0, onEdit, onSave, d, compact = false }) {
  return (
    <div className="flex items-center gap-2">
      <AllFlowEditDataButton count={count} onClick={onEdit} d={d} compact={compact} />
      {count > 0 ? <AllFlowSaveButton onClick={onSave} d={d} compact={compact} /> : null}
    </div>
  );
}

export const IMPORTING_MESSAGE = "Importing…";
export const SAVING_MESSAGE = "Saving…";
export const SAVED_MESSAGE = "Saved to All Flow.";
export const SAVE_FAILED_MESSAGE = "Could not save. All Flow is not open.";
export const RESET_MESSAGE = "Reset. Typed counts were cleared.";
export const DELIVERABLE_SAVED_MESSAGE = "Saved. Deliverable counts were updated.";
export const IMPORT_OK_NOTICE_MS = 5000;
export const IMPORT_ERR_NOTICE_MS = 8000;

function importNoticeMs(kind) {
  if (kind === "ok") return IMPORT_OK_NOTICE_MS;
  if (kind === "err") return IMPORT_ERR_NOTICE_MS;
  return 0;
}

function importNoticeCls(kind, d) {
  if (kind === "ok") {
    return d
      ? "border-emerald-700/50 bg-emerald-950/90 text-emerald-200"
      : "border-emerald-300 bg-emerald-50 text-emerald-800";
  }
  if (kind === "busy") {
    return d
      ? "border-sky-400/60 bg-sky-950/90 text-sky-100"
      : "border-sky-300 bg-sky-50 text-sky-800";
  }
  return d
    ? "border-red-700/50 bg-red-950/90 text-red-200"
    : "border-red-300 bg-red-50 text-red-800";
}

/**
 * Import on the main map header, next to Export. Always active: it loads an edited
 * CSV or Excel file straight into All Flow, no spreadsheet needed.
 */
export function AllFlowImportButton({ onFile, d, busy = false }) {
  const inputRef = useRef(null);
  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() => inputRef.current?.click()}
        title={busy ? IMPORTING_MESSAGE : "Load counts from an exported CSV or Excel file"}
        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
          d
            ? "border-[#1e3052] text-emerald-300 hover:bg-[#1e3052]/60"
            : "border-slate-300 text-emerald-700 hover:bg-slate-100"
        }`}
      >
        {busy ? IMPORTING_MESSAGE : "Import"}
      </button>
      <input
        ref={inputRef}
        type="file"
        data-testid="main-import-input"
        accept=".csv,text/csv"
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onFile?.(file);
        }}
      />
    </>
  );
}

/** Success / failure / in-progress toast for Import. Sits above the spreadsheet window. */
export function AllFlowImportNotice({ notice, onDismiss, d }) {
  useEffect(() => {
    const ms = importNoticeMs(notice?.kind);
    if (!ms) return undefined;
    const id = window.setTimeout(() => onDismiss?.(), ms);
    return () => window.clearTimeout(id);
  }, [notice, onDismiss]);

  if (!notice?.text || typeof document === "undefined") return null;
  const busy = notice.kind === "busy";
  const ok = notice.kind === "ok";
  return createPortal(
    <div
      className="pointer-events-none fixed inset-x-0 top-4 z-[1600] flex justify-center px-4"
      role={ok || busy ? "status" : "alert"}
    >
      <div
        className={`pointer-events-auto max-w-md rounded-xl border px-3 py-2 text-sm font-medium shadow-lg ${importNoticeCls(notice.kind, d)}`}
      >
        <span>{notice.text}</span>
        {busy ? null : (
          <button
            type="button"
            onClick={onDismiss}
            className="ml-3 text-xs font-semibold underline-offset-2 hover:underline"
          >
            Dismiss
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}

export default AllFlowEditDataButton;
