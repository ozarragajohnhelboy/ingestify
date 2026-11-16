import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AllFlowEditExportModal } from "./AllFlowEditExportModal.jsx";
import { AllFlowImportNotice, IMPORTING_MESSAGE } from "./AllFlowEditActions.jsx";
import { AllFlowSheetGrid } from "./AllFlowSheetGrid.jsx";
import { AllFlowSheetLegend } from "./AllFlowSheetLegend.jsx";
import { applyAllFlowEdits } from "../lib/allFlowEditApply.js";
import { editCount, mergeEdits, omitEditKeys } from "../lib/allFlowEditCache.js";
import {
  canRedoDraft,
  canUndoDraft,
  createDraftHistory,
  pushDraft,
  redoDraft,
  undoDraft,
} from "../lib/allFlowDraftHistory.js";
import {
  bumpExportVersion,
  defaultVersionFilename,
  downloadCsv,
  hasExportedVersion,
  peekExportVersion,
} from "../lib/allFlowEditExport.js";
import { importResultFromFile } from "../lib/allFlowEditImport.js";
import { allFlowExportSources } from "../lib/allFlowExport.js";
import {
  allSheets,
  planCellEdit,
  sheetLocations,
  sheetsForLocation,
  sheetsToCsv,
} from "../lib/allFlowSheets.js";

const HINTS = {
  tmc: "Edit the counts of each vehicle type. Each sheet is one vehicle type.",
  "atr-volume": "Edit the volume counts on the Totals sheet.",
  "atr-class-direction": "Edit the class counts of this direction. Totals will automatically adjust based on the class value.",
  "atr-class-totals": "Totals are the sum of the FHWA classes and cannot be edited. Edit a direction sheet.",
};

function sameEdits(a, b) {
  const left = Object.keys(a || {});
  const right = Object.keys(b || {});
  return left.length === right.length && left.every((key) => b?.[key] && b[key].value === a[key].value);
}

function ghostBtn(d) {
  return `inline-flex items-center justify-center rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
    d ? "border-[#1e3052] text-slate-200 hover:bg-[#1e3052]/60" : "border-slate-300 text-slate-700 hover:bg-slate-100"
  }`;
}

function ExpandIcon({ expanded }) {
  return expanded ? (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <polyline points="4 14 10 14 10 20" />
      <polyline points="20 10 14 10 14 4" />
      <line x1="14" y1="10" x2="21" y2="3" />
      <line x1="3" y1="21" x2="10" y2="14" />
    </svg>
  ) : (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <polyline points="15 3 21 3 21 9" />
      <polyline points="9 21 3 21 3 15" />
      <line x1="21" y1="3" x2="14" y2="10" />
      <line x1="3" y1="21" x2="10" y2="14" />
    </svg>
  );
}

function StudyTabs({ atrOn, onPick, d }) {
  return (
    <div role="tablist" aria-label="Study" className="flex items-center gap-1">
      {["TMC", "ATR"].map((label) => {
        const on = (label === "ATR") === atrOn;
        return (
          <button
            key={label}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onPick(label === "ATR")}
            className={`rounded-md border px-2.5 py-1 text-xs font-semibold ${
              on
                ? (d ? "border-blue-400/60 bg-blue-500/25 text-blue-100" : "border-blue-300 bg-blue-50 text-blue-700")
                : (d ? "border-[#1e3052] text-slate-300 hover:bg-[#1e3052]/60" : "border-slate-300 text-slate-600 hover:bg-slate-100")
            }`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

function DiscardAskDialog({ onCancel, onDiscard, d, theme }) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[1400] flex items-center justify-center px-4"
      style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }}
      onClick={onCancel}
      role="presentation"
    >
      <div
        className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl space-y-4 ${theme.card}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="all-flow-discard-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="space-y-2">
          <h2 id="all-flow-discard-title" className={`text-base font-bold ${theme.text}`}>
            Discard unsaved changes?
          </h2>
          <p className={`text-sm leading-relaxed ${theme.textSub}`}>
            Closing discards the counts you typed. Cancel and click Save changes
            if you want to keep them.
          </p>
        </div>
        <div className="flex gap-3 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all duration-150 ${
              d
                ? "border-[#1e3052] text-slate-200 hover:border-blue-500/60"
                : "border-slate-300 text-slate-700 hover:border-slate-400"
            }`}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onDiscard}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 ${
              d
                ? "bg-blue-600 hover:bg-blue-500 text-white"
                : "bg-blue-600 hover:bg-blue-700 text-white"
            }`}
          >
            Discard
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function SheetTabs({ sheets, activeId, onPick, d }) {
  return (
    <div role="tablist" aria-label="Sheets" className="flex shrink-0 items-center gap-1 overflow-x-auto border-t px-3 py-2">
      {sheets.map((sheet) => {
        const on = sheet.id === activeId;
        return (
          <button
            key={sheet.id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onPick(sheet.id)}
            className={`whitespace-nowrap rounded-md border px-3 py-1 text-xs font-semibold ${
              on
                ? (d ? "border-blue-400/60 bg-blue-500/25 text-blue-100" : "border-blue-300 bg-blue-50 text-blue-700")
                : (d ? "border-[#1e3052] text-slate-300 hover:bg-[#1e3052]/60" : "border-slate-300 text-slate-600 hover:bg-slate-100")
            }`}
          >
            {sheet.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Spreadsheet window for hand edits. "Save changes" writes them to All Flow.
 * Export writes the sheets as CSV.
 */
export function AllFlowSheetModal({
  atrStudy = false,
  tmcFilesBase,
  atrFilesBase,
  savedEdits,
  initialEdits,
  projectId,
  versionStudy,
  onSaveChanges,
  onClose,
  d,
  theme,
}) {
  const [history, setHistory] = useState(() => createDraftHistory(initialEdits));
  const draft = history.present;
  const [locKey, setLocKey] = useState("");
  const [sheetId, setSheetId] = useState("");
  const [studyIsAtr, setStudyIsAtr] = useState(Boolean(atrStudy));
  const [expanded, setExpanded] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportError, setExportError] = useState("");
  const [notice, setNotice] = useState(null);
  const [discardAsk, setDiscardAsk] = useState(false);
  const [canImport, setCanImport] = useState(() => hasExportedVersion(projectId, versionStudy));
  const [importMatches, setImportMatches] = useState([]);
  const importRef = useRef(null);

  const overlay = useMemo(
    () => ({ ...omitEditKeys(savedEdits || {}, importMatches), ...draft }),
    [savedEdits, importMatches, draft],
  );
  const tmcFiles = useMemo(() => applyAllFlowEdits(tmcFilesBase, overlay), [tmcFilesBase, overlay]);
  const atrFiles = useMemo(() => applyAllFlowEdits(atrFilesBase, overlay), [atrFilesBase, overlay]);
  const hasTmc = Array.isArray(tmcFiles) && tmcFiles.length > 0;
  const hasAtr = Array.isArray(atrFiles) && atrFiles.length > 0;
  const showStudyTabs = hasTmc && hasAtr;
  const activeAtr = hasAtr && (!hasTmc || studyIsAtr);
  const studyVersion = activeAtr ? "ATR" : "TMC";
  const args = useMemo(
    () => ({ atrStudy: activeAtr, tmcFiles, atrFiles, projectId }),
    [activeAtr, tmcFiles, atrFiles, projectId],
  );
  const locations = useMemo(() => sheetLocations(args), [args]);
  const activeLoc = locations.find((item) => item.key === locKey)?.key || locations[0]?.key || "";
  const sheets = useMemo(
    () => (activeLoc ? sheetsForLocation({ ...args, locKey: activeLoc }) : []),
    [args, activeLoc],
  );
  const sheet = sheets.find((item) => item.id === sheetId) || sheets[0] || null;
  const dirty = !sameEdits(draft, initialEdits);
  const clearNotice = useCallback(() => setNotice(null), []);
  useEffect(() => {
    setCanImport(hasExportedVersion(projectId, studyVersion));
  }, [projectId, studyVersion]);
  const pickStudy = useCallback((atr) => {
    setStudyIsAtr(atr);
    setLocKey("");
    setSheetId("");
  }, []);

  const handleCommit = useCallback((target, rowIndex, colIndex, raw) => {
    const changes = planCellEdit({ sheet: target, rowIndex, colIndex, raw });
    if (!changes.length) return false;
    setHistory((prev) => pushDraft(prev, mergeEdits(prev.present, changes)));
    return true;
  }, []);
  const handleUndo = useCallback(() => setHistory(undoDraft), []);
  const handleRedo = useCallback(() => setHistory(redoDraft), []);
  const handleReset = useCallback(() => {
    setHistory((prev) => pushDraft(prev, {}));
    setImportMatches([]);
  }, []);

  const handleImport = useCallback(async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setNotice({ kind: "busy", text: IMPORTING_MESSAGE });
    const result = await importResultFromFile(file, { tmcFiles: tmcFilesBase, atrFiles: atrFilesBase || [] });
    if (result.ok) {
      setHistory((prev) => pushDraft(prev, mergeEdits(prev.present, result.changes)));
      setImportMatches((prev) => [...prev, ...result.changes]);
    }
    setNotice({ kind: result.ok ? "ok" : "err", text: result.text });
  }, [atrFilesBase, tmcFilesBase]);

  const exportSources = useMemo(
    () => allFlowExportSources({ atrStudy: activeAtr, tmcFiles, atrFiles }),
    [activeAtr, tmcFiles, atrFiles],
  );
  const exportDefaults = useMemo(() => {
    const names = {};
    for (const src of exportSources) {
      const study = src === "atr" ? "ATR" : "TMC";
      names[src] = defaultVersionFilename(projectId, study, peekExportVersion(projectId, study));
    }
    return names;
  }, [exportOpen, exportSources, projectId]);

  const handleExport = useCallback((filename, source) => {
    const exportAtr = (source || exportSources[0]) === "atr";
    const study = exportAtr ? "ATR" : "TMC";
    const text = sheetsToCsv(allSheets({ ...args, atrStudy: exportAtr }));
    if (!text) {
      setExportError("No counts to export.");
      return;
    }
    downloadCsv(filename, text);
    bumpExportVersion(projectId, study);
    setCanImport(hasExportedVersion(projectId, studyVersion));
    setExportOpen(false);
    setExportError("");
  }, [args, exportSources, projectId, studyVersion]);

  if (typeof document === "undefined") return null;
  const divider = d ? "border-[#1e3052]" : "border-slate-200";
  const canSave = dirty || editCount(draft) > 0 || importMatches.length > 0;

  return createPortal(
    <div
      className={`fixed inset-0 z-[1350] flex ${expanded ? "" : "items-center justify-center p-3"}`}
      style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="all-flow-sheet-title"
        data-expanded={expanded ? "true" : "false"}
        className={`flex flex-col overflow-hidden border shadow-2xl ${
          expanded
            ? "h-full w-full rounded-none"
            : "h-[94vh] w-[96vw] max-w-[1680px] rounded-2xl"
        } ${theme.card}`}
      >
        <div className={`flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-4 py-3 ${divider}`}>
          <div className="flex min-w-0 items-center gap-3">
            <h2 id="all-flow-sheet-title" className={`text-sm font-bold ${theme.text}`}>Edit data</h2>
            {showStudyTabs ? <StudyTabs atrOn={activeAtr} onPick={pickStudy} d={d} /> : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={ghostBtn(d)} onClick={() => { setExportError(""); setExportOpen(true); }} disabled={!exportSources.length}>
              Export
            </button>
            <button
              type="button"
              className={ghostBtn(d)}
              onClick={() => importRef.current?.click()}
              disabled={!canImport || notice?.kind === "busy"}
              title={canImport ? "Load counts from an exported CSV or Excel file" : "Export once first, then import the edited file"}
            >
              {notice?.kind === "busy" ? IMPORTING_MESSAGE : "Import"}
            </button>
            <button type="button" className={ghostBtn(d)} onClick={handleUndo} disabled={!canUndoDraft(history)} title="Undo the last change">
              Undo
            </button>
            <button type="button" className={ghostBtn(d)} onClick={handleRedo} disabled={!canRedoDraft(history)} title="Redo the change you undid">
              Redo
            </button>
            <button type="button" className={ghostBtn(d)} onClick={handleReset} disabled={editCount(draft) === 0} title="Clear every edit">
              Reset
            </button>
            <button
              type="button"
              className="rounded-lg border border-blue-600 bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!canSave}
              onClick={() => { onSaveChanges(draft, importMatches); onClose(); }}
            >
              Save changes
            </button>
            <button
              type="button"
              aria-label={expanded ? "Exit full view" : "Expand"}
              title={expanded ? "Exit full view" : "Expand"}
              className={ghostBtn(d)}
              onClick={() => setExpanded((prev) => !prev)}
            >
              <ExpandIcon expanded={expanded} />
            </button>
            <button
              type="button"
              aria-label="Close"
              className={ghostBtn(d)}
              onClick={() => { if (dirty) setDiscardAsk(true); else onClose(); }}
            >
              ✕
            </button>
          </div>
        </div>
        {discardAsk ? (
          <DiscardAskDialog
            onCancel={() => setDiscardAsk(false)}
            onDiscard={onClose}
            d={d}
            theme={theme}
          />
        ) : null}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 px-4 py-2">
          <p className={`text-xs ${theme.textSub}`}>
            {sheet ? HINTS[sheet.kind] : "No counts to edit."}
          </p>
          {locations.length ? (
            <div className="ml-auto flex items-center gap-2">
              <label htmlFor="all-flow-sheet-location" className={`text-xs font-semibold ${theme.textSub}`}>
                Location
              </label>
              <select
                id="all-flow-sheet-location"
                value={activeLoc}
                onChange={(event) => { setLocKey(event.target.value); setSheetId(""); }}
                className={`rounded-lg border px-2.5 py-1 text-xs font-semibold outline-none ${
                  d ? "border-[#1e3052] bg-[#0b1730] text-slate-100" : "border-slate-300 bg-white text-slate-800"
                }`}
              >
                {locations.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
              </select>
            </div>
          ) : null}
        </div>
        <AllFlowSheetLegend d={d} theme={theme} />
        <AllFlowSheetGrid sheet={sheet} draft={draft} onCommit={handleCommit} d={d} />
        {sheets.length ? (
          <div className={divider}>
            <SheetTabs sheets={sheets} activeId={sheet?.id} onPick={setSheetId} d={d} />
          </div>
        ) : null}
      </div>
      <input
        ref={importRef}
        type="file"
        accept=".csv,text/csv"
        className="sr-only"
        onChange={(event) => { void handleImport(event); }}
      />
      <AllFlowImportNotice notice={notice} onDismiss={clearNotice} d={d} />
      {exportOpen ? (
        <AllFlowEditExportModal
          defaultName={exportDefaults[exportSources[0]]}
          defaultNames={exportDefaults}
          sources={exportSources}
          initialSource={exportSources[0]}
          error={exportError}
          onConfirm={handleExport}
          onCancel={() => { setExportOpen(false); setExportError(""); }}
          d={d}
          theme={theme}
        />
      ) : null}
    </div>,
    document.body,
  );
}

export default AllFlowSheetModal;
