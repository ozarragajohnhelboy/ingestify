import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AllFlowEditExportModal } from "./AllFlowEditExportModal.jsx";
import {
  AllFlowImportNotice,
  IMPORTING_MESSAGE,
  RESET_MESSAGE,
  SAVE_FAILED_MESSAGE,
  SAVED_MESSAGE,
  SAVING_MESSAGE,
} from "./AllFlowEditActions.jsx";
import { AllFlowClassEditPanel } from "./AllFlowClassEditPanel.jsx";
import { AllFlowClassGroupPanel } from "./AllFlowClassGroupPanel.jsx";
import { AllFlowSheetGrid } from "./AllFlowSheetGrid.jsx";
import { AllFlowSheetLegend } from "./AllFlowSheetLegend.jsx";
import { classPanelPreview, planClassPanelEdit } from "../lib/allFlowClassEdit.js";
import { applyClassColumnView, classSheetKeys } from "../lib/allFlowClassView.js";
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

function matchScrollTop(from, to) {
  if (from && to && to.scrollTop !== from.scrollTop) to.scrollTop = from.scrollTop;
}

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

function OpenInNewTabIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M14 3h7v7" />
      <path d="M10 14L21 3" />
      <path d="M21 14v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h6" />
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
  initialLocKey = "",
  initialSheetId = "",
  initialStudyIsAtr,
  initialImportMatches,
  projectId,
  versionStudy,
  flowFilter: _flowFilter = null,
  mode = "modal",
  onSaveChanges,
  onLiveChanges,
  onClose,
  onNotice,
  onOpenInNewTab,
  d,
  theme,
}) {
  const standalone = mode === "tab";
  const [history, setHistory] = useState(() => createDraftHistory(initialEdits));
  const draft = history.present;
  const [baseline, setBaseline] = useState(initialEdits);
  const [locKey, setLocKey] = useState(initialLocKey);
  const [sheetId, setSheetId] = useState(initialSheetId);
  const [studyIsAtr, setStudyIsAtr] = useState(
    initialStudyIsAtr == null ? Boolean(atrStudy) : Boolean(initialStudyIsAtr),
  );
  const [exportOpen, setExportOpen] = useState(false);
  const [exportError, setExportError] = useState("");
  const [notice, setNotice] = useState(null);
  const [saveBusy, setSaveBusy] = useState(false);
  const [discardAsk, setDiscardAsk] = useState(false);
  const [canImport, setCanImport] = useState(() => hasExportedVersion(projectId, versionStudy));
  const [importMatches, setImportMatches] = useState(() => (
    Array.isArray(initialImportMatches) ? initialImportMatches : []
  ));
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
  // Flow Type filters the map only. Edit data always lists every sheet of the study.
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
  const [columnFilters, setColumnFilters] = useState({});
  const [classDraft, setClassDraft] = useState(null);
  const classPreview = useMemo(() => classPanelPreview(sheet, classDraft), [sheet, classDraft]);
  const viewSheet = useMemo(() => applyClassColumnView(sheet, columnFilters), [sheet, columnFilters]);
  const sheetScrollRef = useRef(null);
  const previewScrollRef = useRef(null);
  const syncPreviewScroll = useCallback((event) => {
    matchScrollTop(event.currentTarget, previewScrollRef.current);
  }, []);
  useEffect(() => {
    const preview = previewScrollRef.current;
    const sheetBox = sheetScrollRef.current;
    if (!preview || !sheetBox) return undefined;
    preview.scrollTop = sheetBox.scrollTop;
    const onWheel = (event) => {
      event.preventDefault();
      sheetBox.scrollTop += event.deltaY;
      preview.scrollTop = sheetBox.scrollTop;
    };
    preview.addEventListener("wheel", onWheel, { passive: false });
    return () => preview.removeEventListener("wheel", onWheel);
  }, [classPreview]);
  const dirty = !sameEdits(draft, baseline);
  const liveDraftRef = useRef(draft);
  const skipLiveRef = useRef(false);
  useEffect(() => {
    if (!onLiveChanges || skipLiveRef.current) return;
    if (liveDraftRef.current === draft) return;
    liveDraftRef.current = draft;
    onLiveChanges(draft, importMatches);
  }, [draft, importMatches, onLiveChanges]);
  const clearNotice = useCallback(() => setNotice(null), []);
  useEffect(() => {
    if (!standalone || !dirty) return undefined;
    const onBeforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [standalone, dirty]);
  const handleSaveChangesClick = useCallback(async () => {
    if (saveBusy) return;
    setSaveBusy(true);
    setNotice({ kind: "busy", text: SAVING_MESSAGE });
    try {
      await Promise.resolve(onSaveChanges(draft, importMatches));
      if (standalone) {
        setBaseline(draft);
        setImportMatches([]);
        setNotice({ kind: "ok", text: SAVED_MESSAGE });
        return;
      }
      onNotice?.({ kind: "ok", text: SAVED_MESSAGE });
      onClose();
    } catch {
      setNotice({ kind: "err", text: SAVE_FAILED_MESSAGE });
    } finally {
      setSaveBusy(false);
    }
  }, [draft, importMatches, onClose, onNotice, onSaveChanges, saveBusy, standalone]);
  const handleDiscard = useCallback(() => {
    skipLiveRef.current = true;
    onLiveChanges?.(baseline, []);
    setDiscardAsk(false);
    onClose();
  }, [baseline, onClose, onLiveChanges]);
  const handleOpenInNewTab = useCallback(() => {
    onOpenInNewTab?.({
      draft,
      importMatches,
      locKey: activeLoc,
      sheetId: sheet?.id || "",
      studyIsAtr: activeAtr,
    });
  }, [activeAtr, activeLoc, draft, importMatches, onOpenInNewTab, sheet]);
  useEffect(() => {
    setCanImport(hasExportedVersion(projectId, studyVersion));
  }, [projectId, studyVersion]);
  const pickStudy = useCallback((atr) => {
    setStudyIsAtr(atr);
    setLocKey("");
    setSheetId("");
  }, []);

  const handleCommit = useCallback((target, rowIndex, colIndex, raw) => {
    const viewCol = target?.columns?.[colIndex];
    let source = target;
    let sourceIndex = colIndex;
    if (viewCol?.group) {
      if (viewCol.group !== "algorithm" || !sheet) return false;
      source = sheet;
      sourceIndex = sheet.columns.findIndex((column) => column.label === viewCol.label);
      if (sourceIndex < 0) return false;
    }
    const changes = planCellEdit({ sheet: source, rowIndex, colIndex: sourceIndex, raw });
    if (!changes.length) return false;
    setHistory((prev) => pushDraft(prev, mergeEdits(prev.present, changes)));
    return true;
  }, [sheet]);
  /** Editing Panel: Move or Adjust a class over a time range of the full (unfiltered) sheet. */
  const handleClassPanelEdit = useCallback((edit) => {
    const changes = planClassPanelEdit({ sheet, edit });
    if (!changes.length) return false;
    setHistory((prev) => pushDraft(prev, mergeEdits(prev.present, changes)));
    return true;
  }, [sheet]);
  const handleUndo = useCallback(() => setHistory(undoDraft), []);
  const handleRedo = useCallback(() => setHistory(redoDraft), []);
  const handleReset = useCallback(async () => {
    if (saveBusy) return;
    setSaveBusy(true);
    try {
      await Promise.resolve(onSaveChanges({}, []));
      setHistory((prev) => pushDraft(prev, {}));
      setImportMatches([]);
      setBaseline({});
      setNotice({ kind: "ok", text: RESET_MESSAGE });
    } catch {
      setNotice({ kind: "err", text: SAVE_FAILED_MESSAGE });
    } finally {
      setSaveBusy(false);
    }
  }, [onSaveChanges, saveBusy]);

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
    const text = sheetsToCsv(allSheets({ ...args, flowFilter: null, atrStudy: exportAtr }));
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
      className={`fixed inset-0 z-[1350] flex ${standalone ? "" : "items-center justify-center p-3"}`}
      style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="all-flow-sheet-title"
        data-expanded={standalone ? "true" : "false"}
        className={`flex flex-col overflow-hidden border shadow-2xl ${
          standalone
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
            <button type="button" className={ghostBtn(d)} onClick={() => { void handleReset(); }} disabled={editCount(draft) === 0 || saveBusy} title="Clear every edit">
              Reset
            </button>
            <button
              type="button"
              className="rounded-lg border border-blue-600 bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!canSave || saveBusy}
              onClick={() => { void handleSaveChangesClick(); }}
            >
              {saveBusy ? SAVING_MESSAGE : "Save changes"}
            </button>
            {standalone || !onOpenInNewTab ? null : (
              <button
                type="button"
                aria-label="Open in new tab"
                title="Open in new tab"
                className={ghostBtn(d)}
                onClick={handleOpenInNewTab}
              >
                <OpenInNewTabIcon />
              </button>
            )}
            <button
              type="button"
              aria-label={standalone ? "Close tab" : "Close"}
              title={standalone ? "Close tab" : "Close"}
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
            onDiscard={handleDiscard}
            d={d}
            theme={theme}
          />
        ) : null}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 px-4 py-2">
          <p className={`text-xs ${theme.textSub}`}>
            {classPreview
              ? "Preview: Edit panel shows the counts after the edit. Apply edits updates Algorithm Counts."
              : sheet ? HINTS[sheet.kind] : "No counts to edit."}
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
        <div className="flex min-h-0 min-w-0 flex-1">
          <AllFlowSheetGrid
            sheet={viewSheet}
            draft={draft}
            onCommit={handleCommit}
            scrollRef={sheetScrollRef}
            onScroll={syncPreviewScroll}
            d={d}
          />
          <AllFlowClassGroupPanel
            keys={classSheetKeys(sheet)}
            filters={columnFilters}
            onFiltersChange={setColumnFilters}
            preview={classPreview}
            sheet={sheet}
            previewScrollRef={previewScrollRef}
            d={d}
            theme={theme}
          >
            <AllFlowClassEditPanel
              key={sheet?.id}
              sheet={sheet}
              onApply={handleClassPanelEdit}
              onUndo={handleUndo}
              onDraftChange={setClassDraft}
              canUndo={canUndoDraft(history)}
              d={d}
              theme={theme}
            />
          </AllFlowClassGroupPanel>
        </div>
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
