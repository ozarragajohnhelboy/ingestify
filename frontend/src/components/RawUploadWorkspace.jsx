import { Component, Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BtDataVisualPanel } from "./BtDataVisual.jsx";
import { TrjDbValidationPanel } from "./TrjDbValidation.jsx";
import { UploadedFilesByType } from "./UploadedFilesByType.jsx";
import { Spinner } from "./icons.jsx";
import McAnalytics from "./McAnalytics.jsx";
import { buildMcFileDataQuality } from "./mcAnalytics/useMcAnalyticsData.js";
import { formatMcQualityRowLabel } from "./mcAnalytics/utils.js";
import TrjAnalytics from "./TrjAnalytics.jsx";
import AlgReportModal from "./AlgReportModal.jsx";
import AlgClassReport, { ChangedCount, ClassEditingPanel, editedTone, previewTone, signedCount } from "./AlgClassReport.jsx";
import AlgColumnsPanel from "./AlgColumnsPanel.jsx";
import { ALG_REPORT_COLUMN_GROUPS, algEditingColumnFilters, algVisibleColumnKeys } from "../lib/algReportColumns.js";
import AlgVolumeEditPanel from "./AlgVolumeEditPanel.jsx";
import { algGroupStart, algGroupStyle, algPreviewStart } from "../lib/algReportGroupStyles.js";
import {
  volumeAlgorithmIntervals,
  volumeEditCoversInterval,
  volumeEditedMovements,
  volumeEditRowPreview,
  volumeIntervalsForSave,
  volumeRowHasCounts,
} from "../lib/algVolumeEdit.js";
import AlgManualCountsCheckbox from "./AlgManualCountsCheckbox.jsx";
import {
  ALG_CLASS_KEYS,
  algClassDecisionKey,
  algClassSections,
  applyAlgClassToVolume,
  classDecisionsForAll,
  savedAlgClassState,
  withSavedAlgClassSheets,
} from "../lib/algClassReportData.js";
import {
  algClassDecisionsWithoutEdited,
  algClassDraftPreviews,
  applyAlgClassPercentageEdits,
  applyAlgClassPercentageEdit,
} from "../lib/algClassPercentageEdit.js";
import { trjSearchStatusMessage } from "../lib/trjSearchStatus.js";
import AlgReviewAllButtons from "./AlgReviewAllButtons.jsx";
import { classIntervalsForAlgSave } from "../lib/algClassSave.js";
import { AlgAllFlowButton, ModifiedReportButton } from "./AlgAllFlowButton.jsx";
import {
  ALG_DIRECTION_PAIRS,
  algAlgorithmMovements,
  algDifference,
  algDirectionMismatchMessage,
  algLocationList,
  algPercentage,
  algManualMovements,
  formatAlgIntervalStart,
  intervalsForAlgSave,
  nextAlgLocationId,
  volumeDecisionsForAll,
  remapAlgLocation,
  remapAlgManualCounts,
  reviewProgress,
  reviewProgressMessage,
  reviewStorageKey,
  rowsForAlgLocation,
  typedAlgLocationIds,
} from "../lib/algReportBatch.js";
import UnifiedAnalyticsDashboard from "./UnifiedAnalyticsDashboard.jsx";
import SegmentedTabs from "./SegmentedTabs.jsx";
import {
  DATA_ANALYTICS_EXPLORER_ENABLED,
  METROCOUNT_ANALYTICS_ENABLED,
  SIDEBAR_NAV_RETAIN_PAGE_ENABLED,
  TRJ_INGEST_TIMINGS_ENABLED,
} from "../lib/featureFlags.js";
import { isMetrocountLocationOnlyGroup } from "../lib/uploadConstants.js";
import {
  parseProjectInput,
  isTrjIdInput,
  sanitizeProjectIdInput,
  sanitizeTrjIdInput,
  getBaseName,
} from "../lib/uploadClassification.js";
import { TRJ_ALG_LOCATION_MATCH_NOTE } from "../lib/trjLocationIds.js";
import {
  DELIVERABLE_PRN_MOVEMENT_OPTIONS,
  groupDeliverableParseErrors,
  UNKNOWN_DELIVERABLE_TEMPLATE_MESSAGE,
} from "../lib/deliverableUploadHelpers.js";
import { DELIVERABLE_FILE_ACCEPT } from "../lib/deliverableExtensions.js";
import { DeliverableStudyTypeSelect } from "./DeliverableStudyTypeSelect.jsx";
import SourceChoiceModal from "./SourceChoiceModal.jsx";
import { computeMetrocountPlan } from "../hooks/metrocountUpload.js";
import { PICK_AREA_CLASS, formatDurationMs } from "../lib/appShell.js";
import { FILE_LIST_REVEAL_CHUNK, formatFilesRenderedLabel } from "../lib/pickProgress.js";
import { normalizeMetrocountKind } from "../lib/metrocountResultRows.js";
import { buildBtResultTabs } from "../lib/btAnalyticsTabs.js";
import { uploadAlertFindingLines } from "../lib/btFolderValidation.js";
import {
  rawUploadNetworkPanelActive,
  shouldShowBtPreUploadValidationLoading,
  shouldShowBtPreUploadValidationReport,
  shouldShowRawUploadBannerAlert,
} from "../lib/networkRetry.js";
import { BtPreUploadValidationLoading, BtPreUploadValidationPanel } from "./BtPreUploadValidationPanel.jsx";
import { trjInvalidFileKindLabel, trjInvalidReasonLabel } from "../lib/trjInvalidFiles.js";

const BT_FILE_LIST_PREVIEW = 100;
const ALG_DIRECTION_SESSION_KEY = "ingestify:alg-report-directions:v1";
const ALG_DIRECTION_OPTIONS = [...ALG_DIRECTION_PAIRS].sort((left, right) => (
  left.join("/").localeCompare(right.join("/"))
));

function readAlgDirectionPairs() {
  try {
    const saved = sessionStorage.getItem(ALG_DIRECTION_SESSION_KEY);
    const parsed = saved ? JSON.parse(saved) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const restored = { ...parsed };
    let migrated = false;
    for (const [key, pair] of Object.entries(parsed)) {
      try {
        const previousKey = JSON.parse(key);
        if (!Array.isArray(previousKey) || previousKey.length < 5) continue;
        const stableKey = JSON.stringify([previousKey[0], previousKey[2], previousKey[4]]);
        if (!(stableKey in restored)) restored[stableKey] = pair;
        migrated = true;
      } catch {
        // Ignore entries that are not keys from a previous version.
      }
    }
    if (migrated) {
      try {
        sessionStorage.setItem(ALG_DIRECTION_SESSION_KEY, JSON.stringify(restored));
      } catch {
        // The migrated in-memory values still work for this page load.
      }
    }
    return restored;
  } catch {
    return {};
  }
}

function algDirectionSelectionKey(projectId, location) {
  return JSON.stringify([
    String(projectId || "").trim().toUpperCase(),
    String(location?.location_id || ""),
    String(location?.direction_report_signature || ""),
  ]);
}

function algReportDateTimeKey(value) {
  const match = String(value || "").match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/);
  return match?.[1] || "";
}

function hasAlgManualCount(manual) {
  return Boolean(manual)
    && Object.values(manual).some((value) => value !== null && value !== undefined && value !== "");
}

function AlgReportActionModal({
  d,
  theme,
  onClose,
  onUpload,
  onView,
  viewDisabled,
  viewLoading,
  viewError,
}) {
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto p-4"
      style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(3px)" }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="alg-report-action-title"
        className={`w-full max-w-lg rounded-2xl border p-5 shadow-2xl sm:p-6 ${theme.card}`}
      >
        <div className="mb-5 flex items-start justify-between gap-4">
          <div>
            <h2 id="alg-report-action-title" className={`text-lg font-bold ${theme.text}`}>
              ALG Report
            </h2>
            <p className={`mt-1 text-sm ${theme.textSub}`}>Choose an action.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close ALG Report options"
            className={`rounded-lg border px-2.5 py-1.5 text-lg leading-none transition-colors ${
              d
                ? "border-[#1e3052] text-slate-300 hover:border-blue-500/60 hover:text-white"
                : "border-slate-300 text-slate-600 hover:border-slate-400 hover:text-slate-900"
            }`}
          >
            {"\u00d7"}
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={onUpload}
            className={`rounded-xl border px-4 py-5 text-left text-sm font-semibold transition-colors ${
              d
                ? "border-blue-500/50 bg-blue-500/10 text-blue-200 hover:bg-blue-500/20"
                : "border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100"
            }`}
          >
            Upload ALG Report
          </button>
          <button
            type="button"
            onClick={onView}
            disabled={viewDisabled}
            aria-disabled={viewDisabled}
            className={`rounded-xl border px-4 py-5 text-left text-sm font-semibold transition-colors ${
              viewDisabled
                ? `cursor-not-allowed opacity-55 ${d ? "border-slate-700 text-slate-400" : "border-slate-300 text-slate-500"}`
                : d
                  ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                  : "border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
            }`}
          >
            {viewLoading ? "Checking…" : "View ALG Report"}
          </button>
        </div>
        {viewError ? (
          <p role="alert" className={`mt-3 text-sm ${d ? "text-rose-300" : "text-rose-700"}`}>
            {viewError}
          </p>
        ) : null}
      </section>
    </div>
  );
}

function AlgDirectionMismatchModal({ location, d, theme, onChoose, onCancel }) {
  const [selectedPair, setSelectedPair] = useState(null);
  const algorithmMovements = algAlgorithmMovements(location);
  const manualMovements = algManualMovements(location);
  const directionPairs = location?.direction_pairs || ALG_DIRECTION_PAIRS;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center overflow-y-auto p-4"
      style={{ background: "rgba(0,0,0,0.65)", backdropFilter: "blur(3px)" }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="alg-direction-mismatch-title"
        className={`w-full max-w-lg rounded-2xl border p-5 shadow-2xl sm:p-6 ${theme.card}`}
      >
        <h2
          id="alg-direction-mismatch-title"
          className={`flex items-center gap-2 text-lg font-bold ${d ? "text-rose-300" : "text-rose-700"}`}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 20 20"
            fill="none"
            className="h-5 w-5 shrink-0"
          >
            <circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="1.8" />
            <path d="M10 5.5v5.2M10 13.8v.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
          Direction mismatch
        </h2>
        <p className={`mt-2 text-sm ${theme.textSub}`}>
          Algorithm Counts and Manual Counts use different movements. Choose which movement to use for this report.
        </p>

        <dl className="mt-4 grid grid-cols-[9rem_auto] items-center gap-x-3 gap-y-1 text-sm leading-5">
          <dt className={theme.textMuted}>Location ID</dt>
          <dd className={`font-semibold ${theme.text}`}>{location?.location_id || "—"}</dd>
          <dt className={theme.textMuted}>Algorithm Counts</dt>
          <dd className={`font-semibold ${theme.text}`}>{algorithmMovements.join(" / ") || "—"}</dd>
          <dt className={theme.textMuted}>Manual Counts</dt>
          <dd className={`font-semibold ${theme.text}`}>{manualMovements.join(" / ") || "—"}</dd>
        </dl>

        <fieldset className="mt-5">
          <legend className={`mb-3 text-sm font-semibold ${theme.text}`}>
            Select the direction to use
          </legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {directionPairs.map((pair) => (
              <label
                key={pair.join("/")}
                className={`flex cursor-pointer items-center gap-3 rounded-xl border p-4 transition-colors ${
                  d
                    ? "border-slate-700 hover:border-blue-500/60 hover:bg-blue-500/10"
                    : "border-slate-300 hover:border-blue-400 hover:bg-blue-50"
                }`}
              >
                <input
                  type="radio"
                  name={`alg-direction-${location?.location_id || "report"}`}
                  value={pair.join("/")}
                  checked={selectedPair?.join("/") === pair.join("/")}
                  onChange={() => setSelectedPair(pair)}
                  className="h-4 w-4 accent-blue-600"
                />
                <span className={`font-semibold ${theme.text}`}>{pair.join(" / ")}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className={`rounded-lg border px-5 py-2 text-sm font-semibold transition-colors ${
              d
                ? "border-slate-600 text-slate-200 hover:bg-slate-800"
                : "border-slate-300 text-slate-700 hover:bg-slate-100"
            }`}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!selectedPair}
            onClick={() => selectedPair && onChoose(selectedPair)}
            className={`rounded-lg border px-5 py-2 text-sm font-semibold text-white transition-colors ${
              d
                ? "border-blue-500/60 bg-blue-600 hover:bg-blue-500"
                : "border-blue-600 bg-blue-600 hover:bg-blue-700"
            } disabled:cursor-not-allowed disabled:opacity-50`}
          >
            Save
          </button>
        </div>
      </section>
    </div>
  );
}

function TrjInvalidFilesPanel({ files, validCount, d, theme }) {
  if (!files?.length) return null;
  const allInvalid = !validCount;
  return (
    <div
      className={`sm:col-span-2 rounded-xl border px-4 py-3 text-sm ${
        allInvalid ? theme.errBox : theme.warning
      }`}
    >
      <p className="font-semibold">
        {files.length} invalid or corrupted TRJ file{files.length === 1 ? "" : "s"} flagged
        {allInvalid ? "." : " and will be excluded from processing."}
      </p>
      <p className={`mt-1 text-xs ${theme.textSub}`}>
        {allInvalid
          ? "Process stays disabled until at least one valid TRJ file is available."
          : "These files will be skipped. Enter Project ID and Location / Custom ID, then Process the remaining valid files. Analytics will show missing files or timestamps for the skipped intervals."}
      </p>
      <ul className="mt-3 max-h-56 space-y-2 overflow-y-auto">
        {files.map((file) => (
          <li
            key={file.object_name || file.file_name}
            className={`rounded-lg border px-3 py-2 ${
              d ? "border-red-700/50 bg-red-950/30" : "border-red-300 bg-red-50"
            }`}
          >
            <p className={`font-mono text-xs break-all ${theme.text}`}>{file.file_name}</p>
            {file.object_name && file.object_name !== file.file_name ? (
              <p className={`mt-0.5 font-mono text-[11px] break-all ${theme.textMuted}`}>
                {file.object_name}
              </p>
            ) : null}
            <p className={`mt-1 text-xs leading-snug ${d ? "text-red-100/95" : "text-red-900"}`}>
              {trjInvalidReasonLabel(file.reason)}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function formatBtProjectExtensionSegments(byExtension) {
  return (byExtension || []).map(([ext, n]) => `${ext} (${n})`);
}

/** Show as many complete file-type segments as fit in the row; full list stays in title. */
function BtProjectQueueExtensionSummary({ byExtension, className }) {
  const containerRef = useRef(null);
  const measureRef = useRef(null);
  const segments = useMemo(() => formatBtProjectExtensionSegments(byExtension), [byExtension]);
  const fullText = useMemo(() => segments.join(" · "), [segments]);
  const [displayText, setDisplayText] = useState(fullText);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const measure = measureRef.current;
    if (!container || !measure) return;

    const fit = () => {
      if (!segments.length) {
        setDisplayText("");
        return;
      }

      const width = container.clientWidth;
      if (width <= 0) {
        setDisplayText(fullText);
        return;
      }

      const overflowSuffix = (remaining) =>
        remaining > 0 ? ` · +${remaining} type${remaining === 1 ? "" : "s"}` : "";

      measure.textContent = fullText;
      if (measure.scrollWidth <= width) {
        setDisplayText(fullText);
        return;
      }

      let best = 0;
      for (let count = segments.length; count >= 1; count -= 1) {
        const remaining = segments.length - count;
        measure.textContent = `${segments.slice(0, count).join(" · ")}${overflowSuffix(remaining)}`;
        if (measure.scrollWidth <= width) {
          best = count;
          break;
        }
      }

      if (best === 0) {
        setDisplayText(segments[0]);
        return;
      }

      const remaining = segments.length - best;
      setDisplayText(`${segments.slice(0, best).join(" · ")}${overflowSuffix(remaining)}`);
    };

    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(container);
    return () => observer.disconnect();
  }, [segments, fullText]);

  if (!segments.length) return null;

  return (
    <span className="relative min-w-0 flex-1">
      <span ref={containerRef} className={`block truncate font-mono ${className}`} title={fullText}>
        {displayText}
      </span>
      <span
        ref={measureRef}
        aria-hidden
        className={`pointer-events-none invisible absolute left-0 top-0 whitespace-nowrap font-mono ${className}`}
      />
    </span>
  );
}

function BackToUploadButton({ onClick, label = "Back to Upload" }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-500"
    >
      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" aria-hidden>
        <path strokeLinecap="round" strokeLinejoin="round" d="M15 6l-6 6 6 6" />
      </svg>
      {label}
    </button>
  );
}

class McFileResultsErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    const d = this.props.d;
    return (
      <div className={`rounded-xl border px-4 py-8 text-center ${d ? "bg-slate-800/50 border-slate-700/50" : "bg-white border-slate-200"}`}>
        <p className={`text-sm font-semibold ${d ? "text-slate-200" : "text-slate-800"}`}>
          File results could not be displayed.
        </p>
        <p className={`mt-1 text-xs ${d ? "text-slate-400" : "text-slate-500"}`}>
          The upload finished, but this results panel hit a display error. Use Back to Upload and try again.
        </p>
      </div>
    );
  }
}

function qualityIssueLines(dataQuality, key) {
  const laneText = (row) => {
    if (row?.lane != null) return `Lane ${row.lane}`;
    if (row?.missingTimestamp) return "All lanes";
    return "";
  };
  const line = (row, extra) => [formatMcQualityRowLabel(row), laneText(row), extra].filter(Boolean).join(" · ");
  if (key === "missing_data") return (dataQuality.missingDataRows || []).map((row) => line(row));
  if (key === "negative_values") {
    return (dataQuality.negativeValueRows || []).map((row) => line(row, Number.isFinite(row.value) ? String(row.value) : ""));
  }
  if (key === "sudden_rise") return (dataQuality.suddenRiseRows || []).map((row) => line(row));
  if (key === "sudden_drop") return (dataQuality.suddenDropRows || []).map((row) => line(row));
  if (key === "flatlines") return (dataQuality.flatlineRows || []).map((row) => line(row));
  if (key === "duplicate_timestamps") return (dataQuality.duplicateTimestamps || []).map((row) => line(row));
  return [];
}

function metrocountQualitySections(dataQuality) {
  if (!dataQuality?.issueBreakdown) return [];
  return dataQuality.issueBreakdown
    .filter((item) => item.count > 0)
    .map((item) => ({
      key: item.key,
      title: item.label,
      count: item.count,
      items: qualityIssueLines(dataQuality, item.key),
    }));
}

function listRevealKey(items) {
  const total = items?.length || 0;
  if (!total) return "0";
  const nameOf = (item) => item?.relativePath || item?.file?.name || "";
  return `${total}:${nameOf(items[0])}:${nameOf(items[total - 1])}`;
}

function useRevealedItemCount(items, enabled) {
  const total = items?.length || 0;
  const revealAll = !enabled || total <= FILE_LIST_REVEAL_CHUNK;
  const listKey = listRevealKey(items);
  const [shown, setShown] = useState(revealAll ? total : 0);
  useEffect(() => {
    setShown(revealAll ? total : 0);
  }, [listKey, revealAll, total]);
  useEffect(() => {
    if (revealAll) return undefined;
    let current = 0;
    let frame = 0;
    const step = () => {
      current = Math.min(total, current + FILE_LIST_REVEAL_CHUNK);
      setShown(current);
      if (current < total) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [listKey, revealAll, total]);
  return Math.min(shown, total);
}

/** The EDIT PANEL badge, like the class table: "—%" until valid, Adjust signed (+20% / −10%). */
function volumePercentLabel(draft) {
  const raw = draft?.percentage;
  const percentage = Number(raw);
  if (raw === "" || raw == null || !Number.isFinite(percentage)) return "—%";
  if (draft.mode !== "adjust") return percentage >= 0 && percentage <= 100 ? `${percentage}%` : "—%";
  if (percentage > 0) return `+${percentage}%`;
  if (percentage < 0) return `−${-percentage}%`;
  return "0%";
}

export default function RawUploadWorkspace({
  u,
  fromHomeUpload,
  onReturnHome,
  onReturnToTrjCloud,
  isUnifiedAnalyticsTab,
  mcResultTab,
  setMcResultTab,
  trjResultTab,
  setTrjResultTab,
  onRequestTrjProcess,
  onRequestTrjCancel,
  metrocountResultRows,
  trjAnalyticsRows,
  showTrjAnalytics,
  uploadProgressPanel,
}) {
  const [algReportActionOpen, setAlgReportActionOpen] = useState(false);
  const [algReportModalOpen, setAlgReportModalOpen] = useState(false);
  const [algReportPageOpen, setAlgReportPageOpen] = useState(false);
  const [algReportViewingSaved, setAlgReportViewingSaved] = useState(false);
  const [algManualByLocation, setAlgManualByLocation] = useState({});
  const [selectedAlgLocationId, setSelectedAlgLocationId] = useState("");
  const [algReviewDecisions, setAlgReviewDecisions] = useState({});
  const [algClassEditsByLocation, setAlgClassEditsByLocation] = useState({});
  // The Editing Panel's unapplied edit, previewed in the class table's EDIT PANEL columns.
  const [algClassDraftEdit, setAlgClassDraftEdit] = useState(null);
  const [algReviewMessage, setAlgReviewMessage] = useState("");
  const [algDirectionPairs, setAlgDirectionPairs] = useState(readAlgDirectionPairs);
  const [algReportTab, setAlgReportTab] = useState("volume");
  const [algVolumeManualCountsOnly, setAlgVolumeManualCountsOnly] = useState(false);
  const [algVolumeColumnFilters, setAlgVolumeColumnFilters] = useState({});
  const [algClassColumnFilters, setAlgClassColumnFilters] = useState({});
  const [algVolumeNonZeroOnly, setAlgVolumeNonZeroOnly] = useState(false);
  const [algVolumeEdits, setAlgVolumeEdits] = useState({});
  const [algVolumeDraftEdit, setAlgVolumeDraftEdit] = useState(null);
  const [algClassMaximized, setAlgClassMaximized] = useState(false);
  const algFinishButtonRef = useRef(null);
  const algFinishScrollPendingRef = useRef(false);
  const lastAutoAlgSavedCheckKeyRef = useRef("");
  const algSavedCheckLocationKey = (u.locationIds || [])
    .map((id) => String(id || "").trim())
    .filter(Boolean)
    .join(",");
  useEffect(() => {
    const projectId = String(u.projectId || "").trim();
    if (!u.isTrjUpload || !u.result || !projectId || !algSavedCheckLocationKey) return;
    const key = `${projectId}|${algSavedCheckLocationKey}|${u.result?.ingest_summary?.run_trans_id || ""}`;
    if (lastAutoAlgSavedCheckKeyRef.current === key) return;
    lastAutoAlgSavedCheckKeyRef.current = key;
    void u.onCheckSavedAlgReport?.();
  }, [u.isTrjUpload, u.result, u.projectId, u.onCheckSavedAlgReport, algSavedCheckLocationKey]);
  const activeAlgReportResult = algReportViewingSaved
    ? u.algReportSavedResult
    : u.algReportResult;
  const algLocations = useMemo(
    () => algLocationList(activeAlgReportResult).map((location) => {
      const directionKey = algDirectionSelectionKey(u.projectId, location);
      const shown = remapAlgLocation(location, algDirectionPairs[directionKey]);
      const edited = algReportViewingSaved
        ? withSavedAlgClassSheets(shown)
        : applyAlgClassPercentageEdits(shown, algClassEditsByLocation[location.location_id] || []);
      return algReportViewingSaved ? edited : applyAlgClassToVolume(edited, algReviewDecisions);
    }),
    [activeAlgReportResult, algClassEditsByLocation, algDirectionPairs, algReportViewingSaved, algReviewDecisions, u.projectId],
  );
  const selectedAlgLocation = algLocations.find((location) => location.location_id === selectedAlgLocationId)
    || algLocations[0]
    || null;
  const algorithmMovements = algAlgorithmMovements(selectedAlgLocation);
  const manualMovements = algManualMovements(selectedAlgLocation);
  const algKeysByGroup = Object.fromEntries(ALG_REPORT_COLUMN_GROUPS.map(({ id }) => [
    id, id === "algorithm" ? algorithmMovements : manualMovements,
  ]));
  // While the volume Editing Panel has a direction picked, the table shows an EDIT PANEL preview
  // (and, like the class table, only Algorithm Counts unless the Columns panel turns others on).
  const algVolumePreview = !algReportViewingSaved && (algVolumeDraftEdit?.direction || algVolumeDraftEdit?.target)
    ? {
      draft: algVolumeDraftEdit,
      adjust: algVolumeDraftEdit.mode === "adjust",
      direction: algVolumeDraftEdit.direction,
      target: algVolumeDraftEdit.mode === "adjust" ? "" : algVolumeDraftEdit.target,
      percentLabel: volumePercentLabel(algVolumeDraftEdit),
    }
    : null;
  const algVolumeShownFilters = algVolumePreview ? algEditingColumnFilters(algVolumeColumnFilters) : algVolumeColumnFilters;
  // Columns after the four groups: the EDIT PANEL preview while drafting, else the review Action column.
  const algVolumeTrailingColumns = algVolumePreview
    ? (algVolumePreview.adjust ? 2 : 3)
    : (selectedAlgLocation?.class_sheets?.length ? 0 : 1);
  const algVisibleMovements = Object.fromEntries(ALG_REPORT_COLUMN_GROUPS.map(({ id }) => {
    const visible = algVisibleColumnKeys(algVolumeShownFilters, id, algKeysByGroup[id]);
    return [id, algKeysByGroup[id].map((movement, index) => ({ movement, index })).filter(({ movement }) => visible.includes(movement))];
  }));
  const selectedDirectionKey = selectedAlgLocation
    ? algDirectionSelectionKey(u.projectId, selectedAlgLocation)
    : "";
  const algDirectionLocked = Boolean(
    !algReportViewingSaved && algDirectionMismatchMessage(selectedAlgLocation),
  );
  const selectedDirectionValue = algDirectionPairs[selectedDirectionKey]?.join("/")
    || (algDirectionLocked ? "" : algorithmMovements.join("/"));
  const algDirectionsLocked = Boolean(
    !algReportViewingSaved && algLocations.some((location) => algDirectionMismatchMessage(location)),
  );
  const algManualCounts = selectedAlgLocation
    ? remapAlgManualCounts(
      algManualByLocation[selectedAlgLocation.location_id] || {},
      selectedAlgLocation,
    )
    : {};
  const algHasClassSheets = Boolean(selectedAlgLocation?.class_sheets?.length);
  const algClassTabActive = algHasClassSheets && algReportTab === "class";
  const selectedVolumeEdits = useMemo(
    () => algVolumeEdits[selectedAlgLocation?.location_id] || [],
    [algVolumeEdits, selectedAlgLocation?.location_id],
  );
  // Volume intervals while reviewing:
  // - algorithm: TRJ (or class-review) volume with the volume edits applied — what the Editing Panel edits and previews;
  // - shown: the same, except rows whose manual counts were accepted show (and save) the manual counts.
  // A finished (saved) report already holds its final counts.
  const { algVolumeAlgorithmIntervals, algReportIntervals } = useMemo(() => {
    const saved = selectedAlgLocation?.intervals || [];
    if (!selectedAlgLocation || algReportViewingSaved) {
      return { algVolumeAlgorithmIntervals: saved, algReportIntervals: saved };
    }
    const built = intervalsForAlgSave(selectedAlgLocation, algManualCounts, algReviewDecisions).intervals;
    if (!built) return { algVolumeAlgorithmIntervals: saved, algReportIntervals: saved };
    try {
      return {
        algVolumeAlgorithmIntervals: volumeAlgorithmIntervals(built, selectedVolumeEdits, algHasClassSheets),
        algReportIntervals: volumeIntervalsForSave(built, selectedVolumeEdits, algHasClassSheets),
      };
    } catch {
      const unedited = volumeIntervalsForSave(built, [], algHasClassSheets);
      return { algVolumeAlgorithmIntervals: volumeAlgorithmIntervals(built, [], algHasClassSheets), algReportIntervals: unedited };
    }
  }, [selectedAlgLocation, algReportViewingSaved, algManualCounts, algReviewDecisions, selectedVolumeEdits, algHasClassSheets]);
  // While previewing, rows show the Algorithm Counts being edited (review decisions are hidden, like the class table).
  const algTableIntervals = algVolumePreview ? algVolumeAlgorithmIntervals : algReportIntervals;
  const algReportRows = useMemo(
    () => rowsForAlgLocation(algTableIntervals, algManualCounts),
    [algTableIntervals, algManualCounts],
  );
  const algVisibleReportRows = useMemo(
    () => algReportRows.filter((row) => (
      (algReportViewingSaved || algHasClassSheets || !algVolumeManualCountsOnly || hasAlgManualCount(row.manual))
      && (!algVolumeNonZeroOnly || volumeRowHasCounts(row))
      // Only the rows the edit will touch are shown while a time range is chosen.
      && (!algVolumePreview || !(algVolumePreview.draft.startTime || algVolumePreview.draft.endTime)
        || volumeEditCoversInterval(row.interval || { interval_start: row.key }, algVolumePreview.draft))
    )),
    [algHasClassSheets, algReportRows, algReportViewingSaved, algVolumeManualCountsOnly, algVolumeNonZeroOnly, algVolumePreview],
  );
  const algReviewState = useMemo(
    () => reviewProgress(algLocations, algManualByLocation, algReviewDecisions),
    [algLocations, algManualByLocation, algReviewDecisions],
  );
  useEffect(() => {
    if (!algReviewState.complete || !algFinishScrollPendingRef.current) return undefined;
    algFinishScrollPendingRef.current = false;
    const frame = requestAnimationFrame(() => {
      algFinishButtonRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [algReviewState.complete]);
  const isAlgReportLoading = Boolean(algReportViewingSaved ? u.algReportSavedLoading : u.algReportLoading);
  const activeAlgReportError = algReportViewingSaved ? u.algReportSavedError : u.algReportError;
  const algReportErrorSummary = typeof activeAlgReportError === "string"
    ? activeAlgReportError
    : activeAlgReportError?.summary || "Could not fetch ALG report data.";
  const algReportErrorTechnical = typeof activeAlgReportError === "object"
    ? activeAlgReportError?.technical
    : null;
  const algReportSavedErrorMessage = typeof u.algReportSavedError === "string"
    ? u.algReportSavedError
    : u.algReportSavedError?.summary || null;
  const algTableBorder = u.d ? "border-slate-700" : "border-slate-300";
  const previewStart = algPreviewStart(u.d);
  const metrocountQualityById = useMemo(() => {
    const map = new Map();
    for (const row of metrocountResultRows || []) {
      if (row.isFailed || !Array.isArray(row.rows) || row.rows.length === 0) continue;
      try {
        map.set(row.id, buildMcFileDataQuality(row));
      } catch {
        map.set(row.id, null);
      }
    }
    return map;
  }, [metrocountResultRows]);
  const btResultTab = u.dataVisualOpen ? "analytics" : "results";
  const trjAnalyticsSource = useMemo(() => ({
    ...(u.dbValidationResult || {}),
    ...(u.dbAnalyticsResult || {}),
    project_code: u.dbAnalyticsResult?.project_code
      || u.dbValidationResult?.project_code
      || u.projectId,
    zone_results: u.dbAnalyticsResult?.zone_results,
    zone_validations: u.dbValidationResult?.zone_validations
      || u.dbAnalyticsResult?.zone_validations,
    location_ids: u.dbAnalyticsResult?.location_ids
      || u.dbValidationResult?.location_ids
      || u.locationIds,
  }), [u.dbAnalyticsResult, u.dbValidationResult, u.locationIds, u.projectId]);
  const btListedFiles = u.isBtUpload
    ? (u.mixedProjectCodes ? u.btActiveFileItems : u.fileItems) || []
    : [];
  const btRevealTarget = Math.min(btListedFiles.length, BT_FILE_LIST_PREVIEW);
  const btFilesRevealed = useRevealedItemCount(btListedFiles, u.isBtUpload);
  const btFilesShown = Math.min(btFilesRevealed, btRevealTarget);
  const hideUploadFormAfterSuccess =
    (u.isMetrocountUpload || u.isBtUpload || u.isTrjUpload) && Boolean(u.postUploadMinimalUi);
  const showRawPostUploadHeader = u.isMetrocountUpload || u.isBtUpload || u.isTrjUpload;
  const trjPendingFolderCount = u.trjPendingFolderPrefixes?.length ?? 0;
  const trjSelectedFolderCount = u.trjSourcePrefixes?.length ?? 0;
  const canConfirmTrjFolderSelection = Boolean(u.canConfirmTrjFolderSelection);
  const onBtResultTabChange = (id) => {
    if (id === btResultTab) return;
    if (id === "analytics") u.onToggleDataVisual?.();
    else {
      u.onCloseDbValidation?.();
      u.onCloseDataVisual?.();
    }
  };

  const showPostUploadRetryProgress =
    hideUploadFormAfterSuccess && u.loading && Boolean(uploadProgressPanel);

  const openAlgReportUpload = () => {
    setAlgReportActionOpen(false);
    setAlgReportModalOpen(true);
  };

  const openAlgReportActions = () => {
    setAlgReportActionOpen(true);
    void u.onCheckSavedAlgReport?.();
  };

  const openSavedAlgReport = () => {
    setAlgVolumeEdits({});
    setAlgVolumeNonZeroOnly(false);
    const saved = u.algReportSavedResult;
    const locations = algLocationList(saved);
    if (!saved?.found || !locations.length) return;
    const manuals = {};
    const decisions = {};
    for (const location of locations) {
      manuals[location.location_id] = {};
      for (const interval of location.intervals || []) {
        const key = algReportDateTimeKey(interval.interval_start);
        if (!key) continue;
        manuals[location.location_id][key] = interval.manual_counts || {};
        if (interval.review_decision) {
          decisions[reviewStorageKey(location.location_id, key)] = interval.review_decision;
        }
      }
      Object.assign(decisions, savedAlgClassState(location).decisions);
    }
    setAlgReportActionOpen(false);
    setAlgReportViewingSaved(true);
    setAlgVolumeManualCountsOnly(false);
    setAlgReportTab("volume");
    setAlgReportPageOpen(true);
    setAlgManualByLocation(manuals);
    setAlgReviewDecisions(decisions);
    setAlgClassEditsByLocation({});
    setSelectedAlgLocationId(locations[0].location_id);
    setAlgReviewMessage("");
  };

  const handleAlgReportFilesSelected = (reports) => {
    setAlgVolumeEdits({});
    setAlgVolumeNonZeroOnly(false);
    const manuals = {};
    for (const report of reports || []) {
      manuals[report.locationId] = report.manualCounts || {};
    }
    // A newly selected upload must confirm its direction, even if the same workbook was used before.
    setAlgDirectionPairs({});
    try {
      sessionStorage.removeItem(ALG_DIRECTION_SESSION_KEY);
    } catch {
      // The dropdown still starts unselected when session storage is unavailable.
    }
    setAlgReportModalOpen(false);
    setAlgReportViewingSaved(false);
    setAlgReportPageOpen(true);
    setAlgManualByLocation(manuals);
    setAlgReviewDecisions({});
    setAlgClassEditsByLocation({});
    setAlgReportTab("volume");
    setAlgVolumeManualCountsOnly(false);
    setSelectedAlgLocationId(reports?.[0]?.locationId || "");
    setAlgReviewMessage("");
    u.onLoadAlgReports?.(reports);
  };

  const handleAlgDirectionChange = (pair) => {
    const locationId = selectedAlgLocation?.location_id;
    if (!locationId) return;
    setAlgVolumeEdits((current) => ({ ...current, [locationId]: [] }));
    const directionKey = algDirectionSelectionKey(u.projectId, selectedAlgLocation);
    const nextDirections = { ...algDirectionPairs, [directionKey]: pair };
    setAlgDirectionPairs(nextDirections);
    try {
      sessionStorage.setItem(ALG_DIRECTION_SESSION_KEY, JSON.stringify(nextDirections));
    } catch {
      // Keep the current selection for this render if storage is unavailable.
    }
    setAlgReviewDecisions((current) => Object.fromEntries(
      Object.entries(current).filter(([key]) => !key.startsWith(`${locationId}::`) && !key.startsWith(`${locationId}|`)),
    ));
    setAlgReviewMessage("");
  };

  const handleAlgDirectionCancel = () => {
    const currentIndex = algLocations.findIndex(
      (location) => location.location_id === selectedAlgLocation?.location_id,
    );
    if (currentIndex <= 0) {
      setAlgReportPageOpen(false);
      return;
    }
    setSelectedAlgLocationId(algLocations[currentIndex - 1].location_id);
    setAlgReviewMessage("");
  };

  const applyAlgReviewPatch = (patch) => {
    if (algReportViewingSaved || algDirectionLocked || !selectedAlgLocation) return;
    const keys = Object.keys(patch || {});
    if (!keys.length) return;
    const nextDecisions = { ...algReviewDecisions, ...patch };
    setAlgReviewDecisions(nextDecisions);
    const progress = reviewProgress(algLocations, algManualByLocation, nextDecisions);
    if (!algReviewState.complete && progress.complete) {
      algFinishScrollPendingRef.current = true;
    }
    setAlgReviewMessage(reviewProgressMessage(progress));
    const nextLocationId = nextAlgLocationId(
      algLocations,
      selectedAlgLocation.location_id,
      algManualByLocation,
      nextDecisions,
    );
    if (nextLocationId && nextLocationId !== selectedAlgLocation.location_id) {
      setSelectedAlgLocationId(nextLocationId);
      const nextLocation = algLocations.find((location) => location.location_id === nextLocationId);
      if (!nextLocation?.class_sheets?.length) setAlgReportTab("volume");
    }
  };

  const handleAlgReviewDecision = (rowKey, decision) => {
    if (!selectedAlgLocation) return;
    applyAlgReviewPatch({ [reviewStorageKey(selectedAlgLocation.location_id, rowKey)]: decision });
  };

  /** A class decision sets that movement's volume, and Finish waits until every class row is decided. */
  const handleAlgClassDecision = (sheetName, row, decision) => {
    if (!selectedAlgLocation) return;
    applyAlgReviewPatch({
      [algClassDecisionKey(selectedAlgLocation.location_id, sheetName, row.key)]: decision,
    });
  };

  const handleAlgVolumeDecideAll = (decision) => {
    applyAlgReviewPatch(volumeDecisionsForAll(
      selectedAlgLocation,
      algManualByLocation[selectedAlgLocation?.location_id],
      decision,
    ));
  };

  const handleAlgClassDecideAll = (decision) => {
    applyAlgReviewPatch(classDecisionsForAll(selectedAlgLocation, decision));
  };

  const handleAlgClassPercentageEdit = (edit) => {
    if (!selectedAlgLocation || algReportViewingSaved || algDirectionLocked) return;
    applyAlgClassPercentageEdit(selectedAlgLocation, edit);
    setAlgClassEditsByLocation((current) => ({
      ...current,
      [selectedAlgLocation.location_id]: [...(current[selectedAlgLocation.location_id] || []), edit],
    }));
    setAlgReviewDecisions((current) => algClassDecisionsWithoutEdited(current, selectedAlgLocation, edit));
    setAlgReviewMessage("");
  };

  const handleUndoAlgClassPercentageEdit = () => {
    const locationId = selectedAlgLocation?.location_id;
    const lastEdit = algClassEditsByLocation[locationId]?.at(-1);
    if (!lastEdit) return;
    setAlgClassEditsByLocation((current) => ({
      ...current,
      [locationId]: (current[locationId] || []).slice(0, -1),
    }));
    setAlgReviewDecisions((current) => algClassDecisionsWithoutEdited(current, selectedAlgLocation, lastEdit));
    setAlgReviewMessage("");
  };

  /**
   * Like a class edit, a volume edit changes Algorithm Counts, so the review decisions of the rows it
   * touches are cleared and those rows need a decision again (only files without Class sheets have them).
   */
  const volumeDecisionsWithoutEdited = (current, edit) => {
    if (!selectedAlgLocation || algHasClassSheets) return current;
    const next = { ...current };
    for (const row of rowsForAlgLocation(selectedAlgLocation.intervals, algManualCounts)) {
      if (volumeEditCoversInterval(row.interval || { interval_start: row.key }, edit)) {
        delete next[reviewStorageKey(selectedAlgLocation.location_id, row.key)];
      }
    }
    return next;
  };

  const handleAlgVolumeEdit = (edit) => {
    if (!selectedAlgLocation || algReportViewingSaved || algDirectionLocked) return;
    const locationId = selectedAlgLocation.location_id;
    setAlgVolumeEdits((current) => ({ ...current, [locationId]: [...(current[locationId] || []), edit] }));
    setAlgReviewDecisions((current) => volumeDecisionsWithoutEdited(current, edit));
    setAlgReviewMessage("");
  };

  const handleUndoAlgVolumeEdit = () => {
    const locationId = selectedAlgLocation?.location_id;
    const lastEdit = algVolumeEdits[locationId]?.at(-1);
    if (!lastEdit) return;
    setAlgVolumeEdits((current) => ({ ...current, [locationId]: (current[locationId] || []).slice(0, -1) }));
    setAlgReviewDecisions((current) => volumeDecisionsWithoutEdited(current, lastEdit));
    setAlgReviewMessage("");
  };

  const handleAlgReportFinish = async () => {
    if (algReportViewingSaved) {
      setAlgReportPageOpen(false);
      return;
    }
    if (algDirectionsLocked) {
      setAlgReviewMessage("TRJ and ALG Report directions do not match. Choose the direction to use before reviewing.");
      return;
    }
    if (!algReviewState.complete) {
      setAlgReviewMessage(reviewProgressMessage(algReviewState));
      return;
    }
    setAlgReviewMessage("");

    for (const location of algLocations) {
      const built = intervalsForAlgSave(
        location,
        remapAlgManualCounts(algManualByLocation[location.location_id], location),
        algReviewDecisions,
      );
      const classBuilt = location.class_sheets?.length
        ? classIntervalsForAlgSave(location, algReviewDecisions)
        : {};
      if (built.error || classBuilt.error) {
        setAlgReviewMessage(built.error || classBuilt.error);
        return;
      }
      let intervals;
      try {
        intervals = volumeIntervalsForSave(built.intervals, algVolumeEdits[location.location_id], Boolean(location.class_sheets?.length));
      } catch (error) {
        setAlgReviewMessage(`Location ${location.location_id}: ${error.message}`);
        return;
      }
      const saved = await u.onSaveAlgReport?.({
        locationId: location.location_id,
        runTransId: u.algReportResult?.run_trans_id,
        intervals,
        classIntervals: classBuilt.classIntervals,
      });
      if (!saved) return;
    }
    await u.onCheckSavedAlgReport?.();
    setAlgReportPageOpen(false);
  };

  const typedAlgIds = typedAlgLocationIds(u.locationIds);
  const selectedReviewKey = (rowKey) => reviewStorageKey(selectedAlgLocation?.location_id || "", rowKey);
  // Shown beside the Columns panel, or inside the class report's full-screen view while maximized.
  const classEditingPanel = selectedAlgLocation ? (
    <ClassEditingPanel
      key={selectedAlgLocation.location_id}
      sections={algClassSections(selectedAlgLocation)}
      onApply={handleAlgClassPercentageEdit}
      onUndo={handleUndoAlgClassPercentageEdit}
      onDraftChange={setAlgClassDraftEdit}
      appliedEdits={algClassEditsByLocation[selectedAlgLocation.location_id] || []}
      readOnly={algDirectionLocked}
      d={u.d}
      theme={u.theme}
    />
  ) : null;

  if (u.isTrjUpload && algReportPageOpen) {
    return (
      <section className={`rounded-2xl border p-6 ${u.theme.card}`}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <div className="h-2 w-2 shrink-0 rounded-full bg-blue-500" />
            <h2 className={`truncate text-lg font-bold ${u.theme.text}`}>ALG Report</h2>
            <button
              type="button"
              onClick={openAlgReportUpload}
              className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors sm:text-sm ${
                u.d
                  ? "border-blue-500/50 bg-blue-500/10 text-blue-300 hover:bg-blue-500/20"
                  : "border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100"
              }`}
            >
              +ALG Report
            </button>
            {u.algReportSavedResult?.found ? (
              <>
                <AlgAllFlowButton projectId={u.projectId} ready d={u.d} />
                <ModifiedReportButton
                  d={u.d}
                  projectId={u.projectId}
                  locationIds={u.locationIds}
                  analyticsRows={trjAnalyticsRows}
                  validationResult={u.dbValidationResult}
                  analyticsLoading={u.dbAnalyticsLoading}
                  analyticsSource={trjAnalyticsSource}
                  savedAlgLocations={u.algReportSavedResult?.locations || []}
                />
              </>
            ) : null}
          </div>
          <BackToUploadButton
            label="Back to TRJ"
            onClick={() => setAlgReportPageOpen(false)}
          />
        </div>
        {algReportActionOpen ? (
          <AlgReportActionModal
            d={u.d}
            theme={u.theme}
            onClose={() => setAlgReportActionOpen(false)}
            onUpload={openAlgReportUpload}
            onView={openSavedAlgReport}
            viewDisabled={u.algReportSavedLoading || !u.algReportSavedResult?.found}
            viewLoading={u.algReportSavedLoading}
            viewError={algReportSavedErrorMessage}
          />
        ) : null}
        {algReportModalOpen ? (
          <AlgReportModal
            d={u.d}
            theme={u.theme}
            projectId={u.projectId}
            locationIds={typedAlgIds}
            locationIdsEdited={u.locationIdsEdited}
            onClose={() => setAlgReportModalOpen(false)}
            onFilesSelected={handleAlgReportFilesSelected}
          />
        ) : null}
        {!algReportViewingSaved && !isAlgReportLoading && algDirectionLocked ? (
          <AlgDirectionMismatchModal
            location={selectedAlgLocation}
            d={u.d}
            theme={u.theme}
            onChoose={handleAlgDirectionChange}
            onCancel={handleAlgDirectionCancel}
          />
        ) : null}
        <div className={`mt-5 rounded-xl border p-4 ${u.theme.cardInner}`} aria-live="polite">
          {isAlgReportLoading ? null : activeAlgReportError ? (
            <div className="mt-3 space-y-1" role="alert">
              <p className={`text-sm ${u.theme.textSub}`}>{algReportErrorSummary}</p>
              {algReportErrorTechnical ? (
                <p className={`break-all text-xs ${u.theme.textMuted}`}>{algReportErrorTechnical}</p>
              ) : null}
            </div>
          ) : algLocations.length ? (
            <>
              <div className="mb-4 grid items-start gap-5 lg:grid-cols-[20rem_minmax(0,1fr)]">
              <div>
              <label className={`mb-4 flex max-w-xs flex-col gap-1 text-sm ${u.theme.text}`}>
                <span className={`text-xs font-semibold uppercase tracking-wider ${u.theme.textMuted}`}>Location</span>
                <select
                  aria-label="ALG report location"
                  value={selectedAlgLocation?.location_id || ""}
                  onChange={(event) => setSelectedAlgLocationId(event.target.value)}
                  className={u.inputCls}
                >
                  {algLocations.map((location) => (
                    <option key={location.location_id} value={location.location_id}>
                      {location.location_id}
                    </option>
                  ))}
                </select>
              </label>
              {!algReportViewingSaved ? (
                <label className={`mb-4 flex max-w-xs flex-col gap-1 text-sm ${u.theme.text}`}>
                  <span className={`text-xs font-semibold uppercase tracking-wider ${u.theme.textMuted}`}>Direction</span>
                  <select
                    aria-label="ALG report direction"
                    value={selectedDirectionValue}
                    onChange={(event) => {
                      const pair = ALG_DIRECTION_OPTIONS.find((candidate) => candidate.join("/") === event.target.value);
                      if (pair) handleAlgDirectionChange(pair);
                    }}
                    disabled={!selectedAlgLocation}
                    className={u.inputCls}
                  >
                    {!selectedDirectionValue ? <option value="" disabled>Select direction</option> : null}
                    {ALG_DIRECTION_OPTIONS.map((pair) => (
                      <option key={pair.join("/")} value={pair.join("/")}>{pair.join(" / ")}</option>
                    ))}
                  </select>
                </label>
              ) : null}
              {algHasClassSheets ? (
                <SegmentedTabs
                  d={u.d}
                  className="mb-4 max-w-xs"
                  activeId={algClassTabActive ? "class" : "volume"}
                  onChange={setAlgReportTab}
                  tabs={[
                    { id: "volume", label: "Volume" },
                    { id: "class", label: "Class" },
                  ]}
                />
              ) : null}
              </div>
              <div className={!algReportViewingSaved
                ? "grid min-w-0 items-stretch gap-3 xl:grid-cols-[repeat(2,minmax(0,29rem))]"
                : ""}>
                <AlgColumnsPanel
                  filters={algClassTabActive ? algClassColumnFilters : algVolumeColumnFilters}
                  onChange={algClassTabActive ? setAlgClassColumnFilters : setAlgVolumeColumnFilters}
                  keysByGroup={algClassTabActive ? Object.fromEntries(ALG_REPORT_COLUMN_GROUPS.map(({ id }) => [id, ALG_CLASS_KEYS])) : algKeysByGroup}
                  kind={algClassTabActive ? "Class" : "Volume"}
                  editing={algClassTabActive
                    ? !algReportViewingSaved && algClassDraftPreviews(algClassDraftEdit)
                    : Boolean(algVolumePreview)}
                  d={u.d}
                  theme={u.theme}
                />
                {!algClassTabActive && !algReportViewingSaved ? (
                  <AlgVolumeEditPanel
                    key={`${selectedAlgLocation.location_id}-${selectedDirectionValue}`}
                    intervals={algVolumeAlgorithmIntervals}
                    movements={algorithmMovements}
                    d={u.d}
                    theme={u.theme}
                    disabled={algDirectionLocked || u.algReportSaving}
                    appliedEdits={selectedVolumeEdits}
                    onDraftChange={setAlgVolumeDraftEdit}
                    onApply={handleAlgVolumeEdit}
                    onUndo={handleUndoAlgVolumeEdit}
                  />
                ) : null}
                {algClassTabActive && !algReportViewingSaved ? (
                  algClassMaximized ? null : classEditingPanel
                ) : null}
              </div>
              </div>
              {algClassTabActive ? (
                <div className={algDirectionLocked ? "opacity-60" : ""}>
                <AlgClassReport
                  location={selectedAlgLocation}
                  decisions={algReviewDecisions}
                  onDecide={handleAlgClassDecision}
                  onDecideAll={handleAlgClassDecideAll}
                  readOnly={algReportViewingSaved || algDirectionLocked}
                  showManualCountsFilter={!algReportViewingSaved}
                  columnFilters={algClassColumnFilters}
                  onColumnFiltersChange={setAlgClassColumnFilters}
                  showColumnsPanel={false}
                  previewEdit={algReportViewingSaved ? null : algClassDraftEdit}
                  editingPanel={algClassMaximized && !algReportViewingSaved ? classEditingPanel : null}
                  onMaximizedChange={setAlgClassMaximized}
                  d={u.d}
                  theme={u.theme}
                  border={algTableBorder}
                />
                </div>
              ) : algReportRows.length ? (
            <div>
              <div className="mb-2 flex items-center justify-between gap-3">
                <span className={`text-[11px] ${u.theme.textSub}`}>
                  {algVolumePreview
                    ? "Preview: EDIT PANEL shows the counts after the edit. Apply edits updates Algorithm Counts."
                    : "Difference = Manual − Algorithm. Percentage = Difference / Manual."}
                </span>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <AlgManualCountsCheckbox
                    label="Show non-zero counts only"
                    checked={algVolumeNonZeroOnly}
                    onChange={setAlgVolumeNonZeroOnly}
                    d={u.d}
                  />
                  {!algHasClassSheets && !algReportViewingSaved ? (
                    <>
                      <AlgManualCountsCheckbox
                        checked={algVolumeManualCountsOnly}
                        onChange={setAlgVolumeManualCountsOnly}
                        d={u.d}
                      />
                      {/* Review decisions are hidden while previewing an edit, like the class table. */}
                      {!algVolumePreview ? (
                        <AlgReviewAllButtons
                          disabled={algDirectionLocked}
                          onAcceptAll={() => handleAlgVolumeDecideAll("accepted")}
                          onRejectAll={() => handleAlgVolumeDecideAll("rejected")}
                          d={u.d}
                        />
                      ) : null}
                    </>
                  ) : null}
                </div>
              </div>
            <div className={`max-h-[700px] overflow-auto rounded-lg border ${algTableBorder} ${algDirectionLocked ? "opacity-60" : ""}`}>
              {/* border-separate keeps the header rules (and each category's colors) on the sticky header while scrolling. */}
              <table className={`w-max min-w-full border-separate border-spacing-0 text-sm ${u.theme.text}`}>
                <thead className={`sticky top-0 z-10 ${u.theme.cardInner}`}>
                  <tr>
                    <th rowSpan={2} className={`min-w-[8rem] border-b border-r ${algTableBorder} px-2 py-2 text-center text-xs font-semibold uppercase tracking-wider ${u.theme.textMuted}`}>
                      TIME
                    </th>
                    {ALG_REPORT_COLUMN_GROUPS.filter(({ id }) => algVisibleMovements[id].length).map(({ id, label }) => (
                      <th
                        key={id}
                        colSpan={algVisibleMovements[id].length}
                        className={`border-r ${algTableBorder} px-2 py-2 text-center text-xs font-bold uppercase tracking-wider ${algGroupStyle(id, u.d).band} ${algGroupStyle(id, u.d).start}`}
                      >
                        {label}
                      </th>
                    ))}
                    {algVolumePreview ? (
                      <th colSpan={algVolumeTrailingColumns} aria-label="Edit panel" className={`border-b border-r ${algTableBorder} px-2 py-2 text-center text-xs font-semibold uppercase tracking-wider ${u.theme.textMuted} ${previewTone(u.d)} ${previewStart}`}>
                        <span className="inline-flex items-center gap-1.5">
                          Edit panel
                          <span
                            title={algVolumePreview.adjust ? "Percentage the direction changes by" : "Percentage being moved"}
                            className={`rounded px-1 text-[10px] font-bold normal-case tracking-normal ${u.d ? "bg-amber-400/25 text-amber-100" : "bg-yellow-200 text-yellow-950"}`}
                          >
                            {algVolumePreview.percentLabel}
                          </span>
                        </span>
                      </th>
                    ) : !algHasClassSheets ? (
                      <th rowSpan={2} className={`min-w-[8.5rem] border-b border-l ${algTableBorder} px-2 py-2 text-center text-xs font-semibold uppercase tracking-wider ${u.theme.textMuted}`}>
                        Action
                      </th>
                    ) : null}
                  </tr>
                  <tr>
                    {ALG_REPORT_COLUMN_GROUPS.flatMap(({ id }) => algVisibleMovements[id].map(({ movement, index }, position) => {
                      const edited = id === "algorithm"
                        && algTableIntervals.some((interval) => volumeEditedMovements(interval).has(movement));
                      return (
                        <th
                          key={`${id}-${movement}-${index}`}
                          className={`min-w-[3.5rem] border-b border-r ${algTableBorder} px-2 py-2 text-center text-xs font-semibold uppercase tracking-wider ${
                            edited ? editedTone(u.d) : algGroupStyle(id, u.d).sub
                          } ${algGroupStart(id, position, u.d)}`}
                        >
                          {movement}
                        </th>
                      );
                    }))}
                    {algVolumePreview ? [
                      {
                        key: "basis",
                        label: algVolumePreview.adjust ? (algVolumePreview.direction || "---") : `${algVolumePreview.direction || "---"} −`,
                        tone: algVolumePreview.adjust ? u.theme.textMuted : (u.d ? "text-rose-300" : "text-rose-700"),
                      },
                      ...(algVolumePreview.adjust ? [] : [{
                        key: "target",
                        label: `${algVolumePreview.target || "---"} +`,
                        tone: u.d ? "text-emerald-300" : "text-emerald-700",
                      }]),
                      { key: "total", label: algVolumePreview.adjust ? "Counts changed" : "Counts moved", tone: u.theme.textMuted },
                    ].map(({ key, label, tone }, position) => (
                      <th key={`preview-${key}`} className={`min-w-[5.5rem] border-b border-r ${algTableBorder} px-2 py-2 text-center text-xs font-semibold ${previewTone(u.d)} ${tone} ${position === 0 ? previewStart : ""}`}>
                        {label}
                      </th>
                    )) : null}
                  </tr>
                </thead>
                <tbody>
                  {algVisibleReportRows.length ? algVisibleReportRows.map((row) => (
                    <tr
                      key={row.key}
                      className={`transition-colors ${
                        algHasClassSheets
                          || algVolumePreview
                          || !hasAlgManualCount(row.manual)
                          || algReviewDecisions[selectedReviewKey(row.key)]
                          ? ""
                          : u.d
                            ? "bg-amber-300/15"
                            : "bg-yellow-100"
                      }`}
                    >
                      <td className={`border-b border-r ${algTableBorder} px-2 py-1.5 text-center font-mono text-xs`}>
                        {formatAlgIntervalStart(row.key)}
                      </td>
                      {algVisibleMovements.algorithm.map(({ movement, index }, position) => {
                        const manualValue = row.manual?.[manualMovements[index]];
                        const hasAcceptedManualValue = algReviewDecisions[selectedReviewKey(row.key)] === "accepted"
                          && manualValue !== null
                          && manualValue !== undefined
                          && manualValue !== "";
                        const algorithmValue = row.interval?.movement_counts?.[movement] ?? 0;
                        // Amber like the class table; an accepted manual count replaces the edited count, so it is not marked.
                        const edited = volumeEditedMovements(row.interval).has(movement)
                          && (Boolean(algVolumePreview) || !hasAcceptedManualValue);
                        return (
                          <td
                            key={`algorithm-${movement}-${index}`}
                            className={`border-b border-r ${algTableBorder} px-2 py-1.5 text-center tabular-nums ${
                              edited ? editedTone(u.d) : algGroupStyle("algorithm", u.d).cell
                            } ${algGroupStart("algorithm", position, u.d)}`}
                          >
                            {algReportViewingSaved && hasAcceptedManualValue ? (
                              <div className="flex flex-col items-center">
                                <span>{algorithmValue}</span>
                                <span className={`mt-0.5 text-[10px] ${u.d ? "text-slate-400" : "text-slate-500"}`}>
                                  Original: {row.interval?.original_algorithm_counts?.[movement] ?? 0}
                                </span>
                              </div>
                            ) : algorithmValue}
                          </td>
                        );
                      })}
                      {algVisibleMovements.manual.map(({ movement, index }, position) => (
                        <td
                          key={`manual-${movement}-${index}`}
                          className={`border-b border-r ${algTableBorder} px-2 py-1.5 text-center tabular-nums ${algGroupStyle("manual", u.d).cell} ${algGroupStart("manual", position, u.d)}`}
                        >
                          {row.manual?.[movement] ?? ""}
                        </td>
                      ))}
                      {algVisibleMovements.difference.map(({ movement, index }, position) => {
                        const algorithmValue = (row.interval?.movement_counts?.[algorithmMovements[index]] ?? 0);
                        const difference = algDifference(row.manual?.[movement], algorithmValue);
                        return (
                          <td
                            key={`difference-${movement}-${index}`}
                            className={`border-b border-r ${algTableBorder} px-2 py-1.5 text-center tabular-nums ${
                              difference !== "" && difference !== 0 ? (u.d ? "font-semibold text-rose-300" : "font-semibold text-rose-700") : ""
                            } ${algGroupStyle("difference", u.d).cell} ${algGroupStart("difference", position, u.d)}`}
                          >
                            {difference}
                          </td>
                        );
                      })}
                      {algVisibleMovements.percentage.map(({ movement, index }, position) => {
                        const percent = algPercentage(
                          row.manual?.[movement],
                          (row.interval?.movement_counts?.[algorithmMovements[index]] ?? 0),
                        );
                        return (
                          <td
                            key={`percentage-${movement}-${index}`}
                            className={`border-b border-r ${algTableBorder} px-2 py-1.5 text-center tabular-nums ${
                              percent !== "" && percent !== "0%" ? (u.d ? "font-semibold text-rose-300" : "font-semibold text-rose-700") : ""
                            } ${algGroupStyle("percentage", u.d).cell} ${algGroupStart("percentage", position, u.d)}`}
                          >
                            {percent}
                          </td>
                        );
                      })}
                      {algVolumePreview ? (() => {
                        const cell = `border-b border-r ${algTableBorder} px-2 py-1.5 text-center tabular-nums ${previewTone(u.d)}`;
                        const result = volumeEditRowPreview(row.interval, algVolumePreview.draft, algorithmMovements);
                        if (!result) {
                          return Array.from({ length: algVolumeTrailingColumns }, (_, index) => (
                            <td key={`preview-${index}`} className={`${cell} ${index === 0 ? previewStart : ""}`} />
                          ));
                        }
                        const change = typeof result.change === "number" ? result.change : 0;
                        const counts = row.interval?.movement_counts || {};
                        const changes = [{ before: counts[algVolumePreview.direction] ?? 0, after: result.basis, delta: change }];
                        if (!algVolumePreview.adjust) {
                          changes.push({ before: counts[algVolumePreview.target] ?? 0, after: algVolumePreview.target ? result.target : "", delta: -change });
                        }
                        let total = "";
                        if (result.change !== "") total = !change ? "0" : algVolumePreview.adjust ? signedCount(change) : String(-change);
                        return (
                          <>
                            {changes.map(({ before, after, delta }, index) => (
                              <td key={`preview-${index}`} className={`${cell} ${index === 0 ? previewStart : ""}`}>
                                <ChangedCount before={before} after={after} delta={delta} d={u.d} />
                              </td>
                            ))}
                            <td className={`${cell} font-semibold`}>{total}</td>
                          </>
                        );
                      })() : !algHasClassSheets ? (
                      <td className={`border-b border-l ${algTableBorder} px-2 py-1.5`}>
                        {hasAlgManualCount(row.manual) ? (
                          <div className="flex items-center justify-center gap-2">
                            <button
                              type="button"
                              aria-pressed={algReviewDecisions[selectedReviewKey(row.key)] === "accepted"}
                              disabled={algReportViewingSaved || algDirectionLocked}
                              onClick={() => handleAlgReviewDecision(row.key, "accepted")}
                              className={`rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                                algReviewDecisions[selectedReviewKey(row.key)] === "accepted"
                                  ? "border-emerald-600 bg-emerald-600 text-white"
                                  : u.d
                                    ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                                    : "border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                              }`}
                            >
                              {algReviewDecisions[selectedReviewKey(row.key)] === "accepted" ? "Manual counts used" : "Use manual counts"}
                            </button>
                            <button
                              type="button"
                              aria-pressed={algReviewDecisions[selectedReviewKey(row.key)] === "rejected"}
                              disabled={algReportViewingSaved || algDirectionLocked}
                              onClick={() => handleAlgReviewDecision(row.key, "rejected")}
                              className={`rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                                algReviewDecisions[selectedReviewKey(row.key)] === "rejected"
                                  ? "border-rose-600 bg-rose-600 text-white"
                                  : u.d
                                    ? "border-rose-500/50 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25"
                                    : "border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100"
                              }`}
                            >
                              {algReviewDecisions[selectedReviewKey(row.key)] === "rejected" ? "Left as is" : "Leave as is"}
                            </button>
                          </div>
                        ) : null}
                      </td>
                      ) : null}
                    </tr>
                  )) : (
                    <tr>
                      <td
                        colSpan={1 + algVisibleMovements.algorithm.length + algVisibleMovements.manual.length
                          + algVisibleMovements.difference.length + algVisibleMovements.percentage.length
                          + algVolumeTrailingColumns}
                        className={`px-3 py-6 text-center text-sm ${u.theme.textSub}`}
                      >
                        No volume rows match the selected filters.
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot className={`sticky bottom-0 ${u.theme.cardInner}`}>
                  <tr>
                    <th className={`border-t border-r ${algTableBorder} px-2 py-1.5 text-center text-xs font-semibold uppercase tracking-wider ${u.theme.textMuted}`}>Total</th>
                    {algVisibleMovements.algorithm.map(({ movement, index }, position) => (
                      <td
                        key={`total-${movement}-${index}`}
                        className={`border-t border-r ${algTableBorder} px-2 py-1.5 text-center font-semibold tabular-nums ${algGroupStyle("algorithm", u.d).sub} ${algGroupStart("algorithm", position, u.d)}`}
                      >
                        {algTableIntervals.reduce((sum, row) => sum + (row.movement_counts?.[movement] || 0), 0)}
                      </td>
                    ))}
                    {algVisibleMovements.manual.length + algVisibleMovements.difference.length + algVisibleMovements.percentage.length + algVolumeTrailingColumns > 0 ? (
                      <td
                        colSpan={algVisibleMovements.manual.length + algVisibleMovements.difference.length + algVisibleMovements.percentage.length + algVolumeTrailingColumns}
                        className={`border-t ${algTableBorder}`}
                      />
                    ) : null}
                  </tr>
                </tfoot>
              </table>
            </div>
            </div>
              ) : (
                <p className={`text-sm ${u.theme.textSub}`}>No ALG report time rows are available for this location.</p>
              )}
            </>
          ) : (
            <p className={`mt-3 text-sm ${u.theme.textSub}`}>
              {activeAlgReportResult?.ok
                ? "No ALG report time rows are available."
                : "No saved ALG report was found for this project and location ID."}
            </p>
          )}
          {algReviewMessage ? (
            <p
              role="alert"
              className={`mt-4 rounded-lg border px-4 py-3 text-sm font-medium ${
                u.d
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
                  : "border-amber-300 bg-amber-50 text-amber-800"
              }`}
            >
              {algReviewMessage}
            </p>
          ) : null}
          {u.algReportSaveError ? (
            <p
              role="alert"
              className={`mt-4 rounded-lg border px-4 py-3 text-sm font-medium ${
                u.d
                  ? "border-rose-500/40 bg-rose-500/10 text-rose-200"
                  : "border-rose-300 bg-rose-50 text-rose-800"
              }`}
            >
              {typeof u.algReportSaveError === "string"
                ? u.algReportSaveError
                : u.algReportSaveError?.summary || "Could not save ALG report data."}
            </p>
          ) : null}
          {!isAlgReportLoading && algLocations.length ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              {!algReportViewingSaved ? (
                <p className={`text-sm ${u.theme.textSub}`}>
                  {reviewProgressMessage(algReviewState) || `Reviewed ${algReviewState.reviewed} of ${algReviewState.total} locations.`}
                </p>
              ) : <span />}
              <button
                type="button"
                ref={algFinishButtonRef}
                onClick={handleAlgReportFinish}
                disabled={u.algReportSaving || (!algReportViewingSaved && (!algReviewState.complete || algDirectionsLocked))}
                className={`rounded-lg border px-5 py-2 text-sm font-semibold transition-colors ${
                  u.d
                    ? "border-blue-500/60 bg-blue-600 text-white hover:bg-blue-500"
                    : "border-blue-600 bg-blue-600 text-white hover:bg-blue-700"
                } disabled:cursor-not-allowed disabled:opacity-60`}
              >
                {u.algReportSaving ? "Saving…" : algReportViewingSaved ? "Close" : "Finish"}
              </button>
            </div>
          ) : null}
        </div>
        {isAlgReportLoading ? (
          <div className={`mc-upload-progress ${u.d ? "mc-upload-progress--dark" : "mc-upload-progress--light"} mt-5 space-y-2 border-t pt-4 ${u.theme.divider}`}>
            <div className={`flex items-center justify-between gap-3 text-xs font-semibold ${u.theme.textSub}`}>
              <span className="inline-flex items-center gap-2">
                <Spinner size={14} />
                Fetching ALG report data…
              </span>
              <span className="mc-upload-progress__value">Loading</span>
            </div>
            <div
              className="mc-upload-progress__track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuetext="Fetching ALG report data"
              aria-label="Fetching ALG report data"
            >
              <div className="mc-upload-progress__fill" style={{ width: "38%" }} />
            </div>
          </div>
        ) : null}
      </section>
    );
  }

  return (
    <>
        {showPostUploadRetryProgress ? (
          <section
            className={`rounded-2xl border p-6 ${u.theme.card}`}
            aria-live="polite"
            aria-busy="true"
          >
            {uploadProgressPanel}
          </section>
        ) : null}
        <section
          className={`relative overflow-visible rounded-2xl border p-6 transition-all duration-200 ${u.theme.card} ${
            hideUploadFormAfterSuccess ? "hidden" : ""
          } ${
            SIDEBAR_NAV_RETAIN_PAGE_ENABLED && isUnifiedAnalyticsTab ? "hidden" : ""
          }`}
        >
          {!SIDEBAR_NAV_RETAIN_PAGE_ENABLED && isUnifiedAnalyticsTab ? (
            <UnifiedAnalyticsDashboard d={u.d} theme={u.theme} />
          ) : null}
          {!isUnifiedAnalyticsTab ? (
            <>
          <div className={`flex items-start justify-between gap-4 ${u.isTrjUpload ? "mb-3" : "mb-6"}`}>
            <div className="min-w-0">
              <div className={`flex items-center gap-2 ${u.isMetrocountUpload ? "" : "mb-1"}`}>
                {!u.isDeliverableUpload ? (
                  <div className="h-2 w-2 rounded-full bg-blue-500" />
                ) : null}
                <h2 className={`text-lg font-bold ${u.theme.text}`}>{u.selectedUploadType.label}</h2>
              </div>
              {!u.isMetrocountUpload ? (
                <p className={`text-sm ${u.theme.textSub}`}>
                  {u.isTrjUpload ? (
                    u.trjLocalMode ? (
                      <>Review the selected local TRJ files, then enter Project ID and Location / Custom ID.</>
                    ) : (
                      <>Select the GCS folder that contains the TRJ files.</>
                    )
                  ) : u.isDeliverableUpload ? (
                    <>
                    </>
                  ) : (
                    <>
                      Enter the target <strong className={u.theme.text}>Project ID</strong>. Files will be uploaded in GCS.
                    </>
                  )}
                </p>
              ) : null}
            </div>
            {fromHomeUpload ? <BackToUploadButton onClick={onReturnHome} /> : null}
          </div>

          {!hideUploadFormAfterSuccess ? <div className="space-y-5">
            {u.isTrjUpload && !u.trjLocalMode && (
              <div className={`rounded-xl border px-4 py-3 ${u.theme.cardInner}`}>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <span className={`text-xs font-semibold uppercase tracking-wider ${u.theme.textMuted}`}>
                    GCS folder
                  </span>
                  {u.trjBrowseCrumbs.map((crumb, index) => (
                    <Fragment key={crumb.prefix}>
                      <button
                        type="button"
                        onClick={() => u.onOpenTrjFolder(crumb.prefix)}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                          u.d
                            ? "border-[#1e3052] text-slate-300 hover:border-blue-500/60"
                            : "border-slate-300 text-slate-600 hover:border-slate-400"
                        }`}
                      >
                        {crumb.label}
                      </button>
                      {index < u.trjBrowseCrumbs.length - 1 ? (
                        <span className={`text-xs ${u.theme.textMuted}`}>/</span>
                      ) : null}
                    </Fragment>
                  ))}
                </div>
                <div className="mb-3">
                  <input
                    type="search"
                    value={u.trjSearchTerm}
                    onChange={(event) => u.onTrjSearchTermChange(event.target.value)}
                    placeholder="Search folders or project IDs"
                    autoComplete="off"
                    className={`${u.inputCls} text-sm`}
                  />
                </div>
                {u.trjSourcePrefixes?.length > 0 ? (
                  <div className={`mb-3 rounded-lg border px-3 py-2 text-xs ${u.theme.success}`}>
                    Selected:{" "}
                    <span className="font-mono break-all">
                      {u.trjSourcePrefixes.length === 1
                        ? u.trjSearchSelectionActive
                          ? u.trjFolderLabel(u.trjSourcePrefixes[0])
                          : u.trjSourcePrefixes[0]
                        : `${u.trjSourcePrefixes.length} folders`}
                    </span>
                    {u.trjSourcePrefixes.length > 1 ? (
                      <ul className="mt-1 max-h-24 space-y-0.5 overflow-y-auto font-mono">
                        {u.trjSourcePrefixes.map((prefix) => (
                          <li key={prefix} className="break-all">
                            {prefix}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}
                <div className={`max-h-52 overflow-y-auto rounded-lg border border-slate-500/20 themed-scroll ${u.d ? "themed-scroll--dark" : "themed-scroll--light"}`}>
                  {u.trjSearchTerm.trim() ? (
                    <>
                      {u.trjSearchResults.length > 0 ? (
                        <ul className="divide-y divide-slate-500/20">
                          {u.trjSearchResults.map((match) => {
                            const selected = u.trjFolderSelected(match.path) || u.trjFolderPending(match.path);
                            return (
                              <li key={`${match.kind}:${match.path}`} className="flex items-center justify-between gap-3 px-3 py-2">
                                <div className="min-w-0 flex-1">
                                  <div className={`flex items-center gap-2 text-sm font-semibold ${u.theme.text}`}>
                                    <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide text-blue-400">Folder</span>
                                    <span className="truncate">{match.name}</span>
                                  </div>
                                  <p className={`mt-0.5 break-all text-xs ${u.theme.textMuted}`} title={match.path}>
                                    {match.path}
                                  </p>
                                </div>
                                <label className={`shrink-0 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border ${
                                  selected
                                    ? u.d
                                      ? "border-emerald-500/70 bg-emerald-950/50"
                                      : "border-emerald-400 bg-emerald-50"
                                    : u.d
                                      ? "border-[#1e3052] hover:border-blue-500/60"
                                      : "border-slate-300 hover:border-slate-400"
                                }`} title={selected ? "Selected source" : "Select this result"}>
                                  <input
                                    type="checkbox"
                                    checked={selected}
                                    onChange={() => u.onToggleTrjFolderPending(match.path)}
                                    className="h-4 w-4 cursor-pointer accent-blue-500"
                                    aria-label={`Select ${match.kind} ${match.path}`}
                                  />
                                </label>
                              </li>
                            );
                          })}
                        </ul>
                      ) : null}
                      {(() => {
                        const message = trjSearchStatusMessage({
                          loading: u.trjSearchLoading,
                          started: u.trjSearchStarted,
                          stopped: u.trjSearchStopped,
                          resultCount: u.trjSearchResults.length,
                        });
                        return message ? (
                          <p className={`px-3 py-2 text-sm ${u.theme.textMuted}`}>{message}</p>
                        ) : null;
                      })()}
                    </>
                  ) : u.trjBrowse.status === "loading" ? (
                    <p className={`px-3 py-2 text-sm ${u.theme.textMuted}`}>Loading folders...</p>
                  ) : u.trjBrowseFolders.length > 0 ? (
                    <ul className="divide-y divide-slate-500/20">
                      {u.trjBrowseFolders.map((folder) => {
                        const folderSelected = u.trjFolderSelected(folder);
                        const folderPending = u.trjFolderPending(folder);
                        const folderSummary = u.trjFolderSummary(folder);
                        const folderSummaryLoading = u.trjFolderSummaryLoading(folder);
                        const folderSummaryError = u.trjFolderSummaryError(folder);
                        return (
                          <li key={folder} className="flex items-center justify-between gap-3 px-3 py-2">
                            <button
                              type="button"
                              onClick={() => u.onOpenTrjFolder(folder)}
                              className={`min-w-0 flex-1 text-left text-sm font-semibold hover:underline ${u.theme.text}`}
                              title={folder}
                            >
                              {u.trjFolderLabel(folder)}
                              {folderSummary ? (
                                <span className="ml-3 text-xs font-bold">
                                  <span className={u.d ? "text-lime-300" : "text-lime-700"}>
                                    {folderSummary.valid_trj_count} valid trj
                                  </span>
                                  {folderSummary.invalid_trj_count > 0 ? (
                                    <>
                                      <span className={u.theme.textMuted}> / </span>
                                      <span className={u.d ? "text-red-300" : "text-red-600"}>
                                        {folderSummary.invalid_trj_count} invalid trj
                                      </span>
                                    </>
                                  ) : null}
                                </span>
                              ) : folderSummaryLoading ? (
                                <span className={`ml-3 text-xs font-semibold ${u.theme.textMuted}`}>
                                  counting trj...
                                </span>
                              ) : folderSummaryError ? (
                                <span className={u.d ? "ml-3 text-xs font-semibold text-amber-300" : "ml-3 text-xs font-semibold text-amber-700"}>
                                  count timed out
                                </span>
                              ) : null}
                            </button>
                            <label
                              className={`shrink-0 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border ${
                                folderSelected
                                  ? u.d
                                    ? "border-emerald-500/70 bg-emerald-950/50"
                                    : "border-emerald-400 bg-emerald-50"
                                  : folderPending
                                    ? u.d
                                      ? "border-blue-500/70 bg-blue-950/40"
                                      : "border-blue-400 bg-blue-50"
                                    : u.d
                                      ? "border-[#1e3052] hover:border-blue-500/60"
                                      : "border-slate-300 hover:border-slate-400"
                              }`}
                              title={folderSelected ? "Selected folder" : "Mark this folder"}
                            >
                              <input
                                type="checkbox"
                                checked={folderSelected || folderPending}
                                onChange={() => u.onToggleTrjFolderPending(folder)}
                                className="h-4 w-4 cursor-pointer accent-blue-500"
                                aria-label={`Mark ${u.trjFolderLabel(folder)} folder`}
                              />
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className={`px-3 py-2 text-sm ${u.theme.textMuted}`}>
                      {u.trjBrowseMessage || "No folders found."}
                    </p>
                  )}
                </div>
                <div className="mt-3 flex justify-end">
                  <button
                    type="button"
                    key={`trj-select-${trjPendingFolderCount}-${trjSelectedFolderCount > 0 ? "done" : "pick"}`}
                    onClick={() => u.onConfirmTrjFolderSelection?.(u.trjPendingFolderPrefixes || [])}
                    disabled={!canConfirmTrjFolderSelection && trjSelectedFolderCount === 0}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      trjSelectedFolderCount > 0
                        ? u.d
                          ? "cursor-pointer border-emerald-500/70 bg-emerald-950/50 text-emerald-200"
                          : "cursor-pointer border-emerald-400 bg-emerald-50 text-emerald-700"
                        : canConfirmTrjFolderSelection
                          ? u.d
                            ? "trj-select-attention cursor-pointer border-blue-400 bg-blue-600 text-white shadow-md shadow-blue-500/30 hover:bg-blue-500"
                            : "trj-select-attention cursor-pointer border-blue-500 bg-blue-600 text-white shadow-md shadow-blue-500/25 hover:bg-blue-500"
                          : u.d
                            ? "cursor-not-allowed border-[#1e3052] text-slate-500"
                            : "cursor-not-allowed border-slate-200 text-slate-400"
                    }`}
                  >
                    {trjSelectedFolderCount > 0 ? "Selected" : "Select"}
                    {trjSelectedFolderCount === 0 && trjPendingFolderCount > 0
                      ? ` (${trjPendingFolderCount})`
                      : null}
                  </button>
                </div>
              </div>
            )}
            {u.isTrjUpload && u.trjLocalMode && u.trjLocalItems?.length > 0 && (
              <div className={`rounded-xl border px-4 py-3 ${u.theme.cardInner}`}>
                <p className={`text-xs font-semibold uppercase tracking-wider ${u.theme.textMuted}`}>
                  Local TRJ files
                </p>
                <p className={`mt-1 text-sm ${u.theme.textSub}`}>
                  {u.folderLabel ? (
                    <>
                      From <span className="font-mono">{u.folderLabel}</span> · {u.trjLocalItems.length} file
                      {u.trjLocalItems.length === 1 ? "" : "s"}
                    </>
                  ) : (
                    <>{u.trjLocalItems.length} file{u.trjLocalItems.length === 1 ? "" : "s"} selected</>
                  )}
                </p>
                {u.trjDetection.status === "checking" ? (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Checking files for empty or corrupted TRJ payloads…
                  </p>
                ) : null}
                <ul className={`mt-3 max-h-40 space-y-1 overflow-y-auto text-xs font-mono ${u.theme.text}`}>
                  {u.trjLocalItems.map((item) => {
                    const invalid = (u.trjInvalidFiles || []).some(
                      (file) =>
                        file.object_name === item.relativePath || file.file_name === item.relativePath,
                    );
                    return (
                      <li
                        key={item.relativePath}
                        className={`break-all ${invalid ? (u.d ? "text-red-300" : "text-red-700") : ""}`}
                      >
                        {item.relativePath}
                        {invalid ? ` — ${trjInvalidFileKindLabel(
                          (u.trjInvalidFiles || []).find(
                            (file) =>
                              file.object_name === item.relativePath || file.file_name === item.relativePath,
                          )?.reason,
                        )}` : ""}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {u.isTrjUpload && (
              <p className={`text-sm ${u.theme.textSub}`}>
                Enter <strong className={u.theme.text}>Project ID</strong> and{" "}
                <strong className={u.theme.text}>Location / Custom ID</strong> for the records.
              </p>
            )}
            {!u.isDeliverableUpload ? (
            <div className={u.isTrjUpload ? "flex flex-col gap-4" : "grid items-start gap-4 sm:grid-cols-2"}>
              {!u.isMetrocountUpload && (
              <div className={u.isTrjUpload ? "w-full max-w-sm" : ""}>
                <label className={u.labelCls}>
                  Project ID <span className="text-red-400">*</span>
                </label>
                <input
                  type="text"
                  value={u.projectId}
                  onChange={(e) => u.setProjectId(
                    u.isTrjUpload
                      ? sanitizeTrjIdInput(e.target.value)
                      : sanitizeProjectIdInput(e.target.value)
                  )}
                  placeholder={u.isTrjUpload ? "e.g. 26-360050 or 26-NYS72" : "e.g. 26-360050 or 26-NYS720"}
                  className={`${u.inputCls} ${
                    u.isTrjUpload && u.loading ? "cursor-not-allowed opacity-60" : ""
                  }`}
                  autoComplete="off"
                  disabled={u.isTrjUpload && u.loading}
                />
                {u.projectPathSegments?.length > 1 && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Extension <span className="font-mono">{u.projectPathSegments[1]}</span> will be created under{" "}
                    <span className="font-mono">{u.projectPathSegments[0]}</span>.
                  </p>
                )}
                {u.projectId.trim() && !u.projectIdValid && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    {u.isTrjUpload ? (
                      <>
                        Use letters, numbers, and hyphens only.
                      </>
                    ) : (
                      <>
                        Use <span className="font-mono">YY-</span> plus at least 6 letters/digits (e.g.{" "}
                        <span className="font-mono">26-360050</span> or{" "}
                        <span className="font-mono">26-380034NYS</span>) or{" "}
                        <span className="font-mono">26-360050-001</span> with an extension.
                      </>
                    )}
                  </p>
                )}
              </div>
              )}
              {u.isTrjUpload && (
                <div className="w-full">
                  <label className={u.labelCls}>
                    Location / Custom ID <span className="text-red-400">*</span>
                  </label>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {u.locationIds.map((value, zoneIndex) => {
                      const isMultiZone = u.locationIds.length > 1;
                      const valid = isTrjIdInput(value);
                      return (
                        <div key={`trj-zone-${zoneIndex}`}>
                          {isMultiZone ? (
                            <label className={`mb-1 block text-xs font-semibold ${u.theme.textMuted}`}>
                              Location ID {zoneIndex + 1}
                            </label>
                          ) : null}
                          <input
                            type="text"
                            value={value}
                            onChange={(e) => u.setTrjZoneLocationId(zoneIndex, sanitizeTrjIdInput(e.target.value))}
                            placeholder="e.g. 001"
                            className={`min-w-0 w-full ${u.inputCls} ${
                              u.loading || u.locationIdsNotFound ? "cursor-not-allowed opacity-60" : ""
                            }`}
                            autoComplete="off"
                            disabled={u.loading || u.locationIdsNotFound}
                          />
                          {value.trim() && !valid ? (
                            <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                              Use letters, numbers, and hyphens only.
                            </p>
                          ) : !value.trim() && u.trjSourceReady && u.trjFilesReady ? (
                            <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                              Required to enable Process. Invalid TRJ files will be skipped automatically.
                            </p>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                  {u.duplicateLocationIds?.length ? (
                    <p role="alert" className={`mt-2 text-xs ${u.d ? "text-red-300" : "text-red-700"}`}>
                      Duplicate Location / Custom ID found: {u.duplicateLocationIds.join(", ")}. Each location must have a unique ID before processing.
                    </p>
                  ) : u.locationIdsNotFound ? (
                    <p role="alert" className={`mt-2 text-xs ${u.d ? "text-amber-300" : "text-amber-700"}`}>
                      No Location ID was found for this project. Please check if the Project ID contains folders with assigned Location IDs.
                    </p>
                  ) : u.detectedLocationIds.length ? (
                    <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                      {TRJ_ALG_LOCATION_MATCH_NOTE}
                    </p>
                  ) : null}
                </div>
              )}
              {u.isBtUpload && u.destinationPrefix && u.destinationReady && (
                <div className={`sm:col-span-2 rounded-xl border px-4 py-3 text-sm ${u.theme.success}`}>
                  Cloud Destination ready:{" "}
                  <span className="font-mono">{u.destinationPrefix}/</span>
                </div>
              )}
              {u.isTrjUpload && !u.trjLocalMode && u.trjSourcePrefix && u.trjDetection.status !== "idle" && (
                <div
                  className={`sm:col-span-2 rounded-xl border px-4 py-3 text-sm ${
                    u.trjDetection.status === "ready" && !(u.trjInvalidFiles?.length > 0)
                      ? u.theme.success
                      : u.trjDetection.status === "empty" ||
                          u.trjDetection.status === "error" ||
                          u.trjDetection.status === "invalid" ||
                          (u.trjDetection.count === 0 && u.trjInvalidFiles?.length > 0)
                        ? u.theme.errBox
                        : u.theme.warning
                  }`}
                >
                  {u.trjDetection.status === "ready" && u.trjDetection.folderCounts?.length > 0 ? (
                    <div className="space-y-1">
                      {u.trjDetection.folderCounts.map((row) => (
                        <p key={row.folder}>
                          {row.folder} folder: {row.trj_file_count} valid TRJ file
                          {row.trj_file_count === 1 ? "" : "s"}
                        </p>
                      ))}
                      <p className="font-semibold">
                        {u.trjDetection.count} valid TRJ file{u.trjDetection.count === 1 ? "" : "s"} will be processed.
                        {u.trjInvalidFiles?.length > 0 ? (
                          <>
                            {" "}
                            <span className={u.d ? "text-red-300" : "text-red-600"}>
                              {u.trjInvalidFiles.length} invalid TRJ file
                              {u.trjInvalidFiles.length === 1 ? "" : "s"} listed below will be skipped.
                            </span>
                          </>
                        ) : null}
                      </p>
                    </div>
                  ) : u.trjDetection.status === "ready" && u.trjDetection.count > 0 ? (
                    <span className="font-semibold">
                      {u.trjDetection.count} valid TRJ file{u.trjDetection.count === 1 ? "" : "s"} will be processed.
                      {u.trjInvalidFiles?.length > 0 ? (
                        <>
                          {" "}
                          <span className={u.d ? "text-red-300" : "text-red-600"}>
                            {u.trjInvalidFiles.length} invalid TRJ file
                            {u.trjInvalidFiles.length === 1 ? "" : "s"} listed below will be skipped.
                          </span>
                        </>
                      ) : null}
                    </span>
                  ) : u.trjDetection.status === "invalid" || (u.trjDetection.count === 0 && u.trjInvalidFiles?.length > 0) ? (
                    <span className="font-semibold">
                      No valid TRJ files detected. {u.trjInvalidFiles.length} invalid TRJ file
                      {u.trjInvalidFiles.length === 1 ? "" : "s"} listed below.
                    </span>
                  ) : (
                    u.trjDetection.message ||
                    (u.trjDetection.status === "checking"
                      ? "Checking GCS for TRJ files..."
                      : "Enter Project ID and Location / Custom ID to check GCS.")
                  )}
                </div>
              )}
              {u.isTrjUpload && (u.trjInvalidFiles?.length > 0) ? (
                <TrjInvalidFilesPanel
                  files={u.trjInvalidFiles}
                  validCount={u.trjDetection.count}
                  d={u.d}
                  theme={u.theme}
                />
              ) : null}
            </div>
            ) : null}

            {u.isDeliverableUpload && (
            <div>
              <label className={u.labelCls}>Upload Final Deliverable file(s)</label>
              <input
                ref={u.fileInputRef}
                type="file"
                multiple
                accept={DELIVERABLE_FILE_ACCEPT}
                className="sr-only"
                onChange={u.onPickFilesLegacy}
              />
              <input
                ref={u.folderInputRef}
                type="file"
                multiple
                className="hidden"
                webkitdirectory=""
                directory=""
                onChange={u.onPickFolderLegacy}
              />
              <button
                type="button"
                onClick={u.onSelectUploadBox}
                aria-label="Choose deliverable files or folder"
                className={`${PICK_AREA_CLASS} ${
                  u.folderDragActive
                    ? u.d
                      ? "border-blue-500 bg-blue-950/35 ring-2 ring-blue-500/40"
                      : "border-blue-500 bg-blue-50 ring-2 ring-blue-400/50"
                    : u.d
                      ? "border-[#1e3052] hover:border-blue-500/50 hover:bg-[#0a1525]/40"
                      : "border-slate-300 hover:border-slate-400 hover:bg-slate-50/80"
                }`}
                onDragEnter={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  u.setFolderDragActive(true);
                }}
                onDragOver={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  u.setFolderDragActive(true);
                }}
                onDragLeave={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  const next = ev.relatedTarget;
                  if (next instanceof Node && ev.currentTarget.contains(next)) return;
                  u.setFolderDragActive(false);
                }}
                onDrop={u.onFilesDrop}
              >
                <p className={`text-base font-bold ${u.theme.text}`}>Choose files or folder</p>
                <p className={`text-sm max-w-sm ${u.theme.textSub}`}>
                  Click to choose file(s) or a folder, or drag them here.
                </p>
              </button>

              {u.sourceModalOpen ? (
                <SourceChoiceModal
                  d={u.d}
                  theme={u.theme}
                  showCloud={false}
                  description="Upload individual deliverable files or an entire folder from this PC."
                  onLocalFiles={u.onPickLocalFiles}
                  onLocalFolder={u.onPickLocalFolder}
                  onCancel={() => u.setSourceModalOpen(false)}
                />
              ) : null}

              {u.hasMissingStudyType && u.fileItems.length > 0 && !u.autoDetectStudyType ? (
                <div className={`mt-3 rounded-xl border px-4 py-3 text-sm ${u.theme.warning}`}>
                  <p className="font-semibold">Study type required for each file</p>
                  <p className={`mt-1 text-xs ${u.theme.textSub}`}>
                    Choose a study type on every queued file before uploading.
                  </p>
                </div>
              ) : null}

              {u.autoDetectStudyType && u.hasDetectError && u.fileItems.length > 0 ? (
                <div className={`mt-3 rounded-xl border px-4 py-3 text-sm ${u.theme.warning}`}>
                  <p className="font-semibold">Some files could not be prepared for upload</p>
                  <p className={`mt-1 text-xs ${u.theme.textSub}`}>
                    Remove failed files or fix the issues shown below, then try again.
                  </p>
                </div>
              ) : null}

              {u.hasStudyTypeMismatch && !u.autoDetectStudyType ? (
                <div className={`mt-3 rounded-xl border px-4 py-3 text-sm ${u.theme.warning}`}>
                  <p className="font-semibold">Study type mismatch — upload will not proceed</p>
                  <p className={`mt-1 text-xs ${u.theme.textSub}`}>
                    One or more files do not match their selected study type. Remove them or choose a different study type.
                  </p>
                </div>
              ) : null}

              {u.fileItems.length > 0 && (
                <div className={`mt-4 rounded-xl border px-4 py-4 ${u.theme.cardInner}`}>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className={`text-xs font-semibold uppercase tracking-wider ${u.theme.textMuted}`}>
                        Upload queue
                      </p>
                      <p className={`text-sm ${u.theme.textSub}`}>
                        {u.fileItems.length} file{u.fileItems.length === 1 ? "" : "s"}
                        {u.queueReadingFiles
                          ? " · reading files…"
                          : u.queueDetecting || u.detecting
                          ? u.autoDetectStudyType
                            ? " · identifying file types…"
                            : " · validating study type…"
                          : ""}
                        {u.checkingDuplicates ? " · checking…" : ""}
                        {u.loading ? " · uploading…" : ""}
                        {u.isDeliverableUpload
                          ? u.folderLabel && u.fileItems.length > 1
                            ? ` · ${u.folderLabel}`
                            : ""
                          : u.folderLabel
                            ? ` · ${u.folderLabel}`
                            : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={u.onClearSelection}
                      className={`text-xs font-semibold transition-colors ${
                        u.d ? "text-red-400 hover:text-red-300" : "text-red-600 hover:text-red-700"
                      }`}
                    >
                      Clear queue
                    </button>
                  </div>

                  <ul className="space-y-3 max-h-[32rem] overflow-y-auto">
                    {u.fileItems.map((item, index) => {
                      const showMovementFields =
                        item.requiresMovementChoice ||
                        (!u.autoDetectStudyType && (item.requiresMovementChoice || item.movementFromFilename));

                      return (
                      <li
                        key={item.itemKey}
                        className={`rounded-lg border px-3 py-3 ${u.theme.cardInner}`}
                      >
                        <div className="flex items-start gap-2">
                          <span className={`text-xs tabular-nums w-6 pt-0.5 ${u.theme.textMuted}`}>
                            {index + 1}.
                          </span>
                          <div className="min-w-0 flex-1 space-y-3">
                            <div>
                              <p className={`text-xs font-mono break-all ${u.theme.text}`}>{item.relativePath}</p>
                              {item.fileReadStatus === "loading" ? (
                                <p className={`mt-1 text-[11px] ${u.theme.textMuted}`}>
                                  Reading file into memory…
                                </p>
                              ) : item.fileReadStatus === "error" ? (
                                <p className={`mt-1 text-[11px] ${u.d ? "text-red-300" : "text-red-600"}`}>
                                  {item.fileReadError || "Could not read this file from disk."}
                                </p>
                              ) : item.detectStatus === "pending" ? (
                                <p className={`mt-1 text-[11px] ${u.theme.textMuted}`}>
                                  {u.autoDetectStudyType
                                    ? "Ready for upload"
                                    : item.studyTypeId
                                      ? "Ready — study type verified on upload"
                                      : "Waiting for study type…"}
                                </p>
                              ) : item.detectStatus === "loading" ? (
                                <p className={`mt-1 text-[11px] ${u.theme.textMuted}`}>
                                  {u.autoDetectStudyType ? "Identifying file type…" : "Validating study type…"}
                                </p>
                              ) : item.detectStatus === "error" ? (
                                <>
                                  <p className={`mt-1 text-[11px] ${u.d ? "text-red-300" : "text-red-600"}`}>
                                    {item.detectError || UNKNOWN_DELIVERABLE_TEMPLATE_MESSAGE}
                                  </p>
                                  {!u.autoDetectStudyType && item.suggestedStudyTypeId ? (
                                    <div className="mt-1 flex flex-wrap items-center gap-2">
                                      <p className={`text-[11px] ${u.theme.textMuted}`}>
                                        Suggested: {u.deliverableStudyTypeCascaderLabel(item.suggestedStudyTypeId)}
                                      </p>
                                      <button
                                        type="button"
                                        className={`text-[11px] font-semibold underline-offset-2 hover:underline ${
                                          u.d ? "text-blue-300" : "text-blue-600"
                                        }`}
                                        onClick={() => u.onApplySuggestedStudyType(item.itemKey)}
                                      >
                                        Use suggestion
                                      </button>
                                    </div>
                                  ) : null}
                                </>
                              ) : (
                                <>
                                  {!u.autoDetectStudyType ? (
                                    <>
                                      <p className={`mt-1 text-[11px] ${u.theme.textMuted}`}>
                                        Detected: {item.detectedTypeName || item.detectedSummary || "None"}
                                      </p>
                                      {item.studyTypeMismatch ? (
                                        <div className="mt-1 space-y-1">
                                          <p className={`text-[11px] font-semibold ${u.d ? "text-amber-300" : "text-amber-700"}`}>
                                            Does not match selected study type. Upload blocked for this file.
                                          </p>
                                          {item.suggestedStudyTypeId ? (
                                            <div className="flex flex-wrap items-center gap-2">
                                              <p className={`text-[11px] ${u.theme.textMuted}`}>
                                                Suggested: {u.deliverableStudyTypeCascaderLabel(item.suggestedStudyTypeId)}
                                              </p>
                                              <button
                                                type="button"
                                                className={`text-[11px] font-semibold underline-offset-2 hover:underline ${
                                                  u.d ? "text-blue-300" : "text-blue-600"
                                                }`}
                                                onClick={() => u.onApplySuggestedStudyType(item.itemKey)}
                                              >
                                                Use suggestion
                                              </button>
                                            </div>
                                          ) : null}
                                        </div>
                                      ) : null}
                                    </>
                                  ) : null}
                                  {item.isPreviouslyUploaded ? (
                                    <p className={`mt-1 text-[11px] font-semibold ${u.d ? "text-amber-300" : "text-amber-700"}`}>
                                      Already uploaded.
                                    </p>
                                  ) : null}
                                </>
                              )}
                            </div>
                            <div className="space-y-2">
                              <div className="grid gap-2 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
                                {!u.autoDetectStudyType ? (
                                  <DeliverableStudyTypeSelect
                                    layout="inline"
                                    studyTypeId={item.studyTypeId}
                                    onStudyTypeChange={(value) => u.onItemStudyTypeChange(item.itemKey, value)}
                                    inputCls={u.inputCls}
                                    labelMutedCls={u.theme.textMuted}
                                    disabled={u.loading || u.detecting}
                                  />
                                ) : null}
                                <div className="min-w-0">
                                  <label className={`mb-1 block text-[10px] font-semibold uppercase tracking-wider ${u.theme.textMuted}`}>
                                    Project ID{" "}
                                    {item.projectIdNotApplicable ? (
                                      <span className={`font-normal normal-case ${u.theme.textMuted}`}>(not applicable)</span>
                                    ) : (
                                      <span className="text-red-400">*</span>
                                    )}
                                  </label>
                                  <input
                                    type="text"
                                    value={item.projectIdNotApplicable ? "" : item.projectId || ""}
                                    onChange={(e) =>
                                      u.updateQueueItem(item.itemKey, {
                                        projectId: sanitizeProjectIdInput(e.target.value),
                                        projectIdNotApplicable: false,
                                      })
                                    }
                                    placeholder={
                                      item.projectIdNotApplicable ? "Not required" : "e.g. 26-360050"
                                    }
                                    className={u.inputCls}
                                    autoComplete="off"
                                    disabled={u.loading || Boolean(item.projectIdNotApplicable)}
                                  />
                                </div>
                                <div className="min-w-0">
                                  <label className={`mb-1 block text-[10px] font-semibold uppercase tracking-wider ${u.theme.textMuted}`}>
                                    Location ID <span className="text-red-400">*</span>
                                  </label>
                                  <input
                                    type="text"
                                    value={item.locationId || ""}
                                    onChange={(e) =>
                                      u.updateQueueItem(item.itemKey, {
                                        locationId: sanitizeTrjIdInput(e.target.value),
                                      })
                                    }
                                    placeholder="e.g. 001"
                                    className={u.inputCls}
                                    autoComplete="off"
                                    disabled={u.loading}
                                  />
                                </div>
                              </div>
                              {item.projectIdNotApplicable ? (
                                <p className={`text-[10px] ${u.theme.textMuted}`}>
                                  Maps to <span className="font-mono">NO_PROJ_ID</span> in the database.
                                </p>
                              ) : item.projectId?.trim() && !parseProjectInput(item.projectId) ? (
                                <p className={`text-[10px] ${u.theme.textMuted}`}>
                                  Use <span className="font-mono">YY-</span> plus at least 6 letters/digits
                                </p>
                              ) : null}
                              {item.locationId?.trim() && !isTrjIdInput(item.locationId) ? (
                                <p className={`text-[10px] ${u.theme.textMuted}`}>
                                  Location ID: letters, numbers, and hyphens only
                                </p>
                              ) : null}
                              <label
                                className={`flex items-center gap-2 text-[11px] cursor-pointer ${u.theme.textSub}`}
                              >
                                <input
                                  type="checkbox"
                                  checked={Boolean(item.projectIdNotApplicable)}
                                  onChange={(e) =>
                                    u.updateQueueItem(item.itemKey, {
                                      projectIdNotApplicable: e.target.checked,
                                      ...(e.target.checked ? { projectId: "" } : {}),
                                    })
                                  }
                                  className="accent-blue-500"
                                  disabled={u.loading}
                                />
                                Project ID not applicable
                              </label>
                              {showMovementFields ? (
                                <div>
                                  <label className={`mb-1 block text-[10px] font-semibold uppercase tracking-wider ${u.theme.textMuted}`}>
                                    Direction bound{" "}
                                    {item.requiresMovementChoice ? <span className="text-red-400">*</span> : null}
                                  </label>
                                  {item.requiresMovementChoice ? (
                                    <>
                                      <select
                                        value={item.movementOverride || ""}
                                        onChange={(e) =>
                                          u.updateQueueItem(item.itemKey, {
                                            movementOverride: e.target.value,
                                          })
                                        }
                                        className={`${u.inputCls} !w-auto max-w-max min-w-[12.5rem]`}
                                        disabled={u.loading}
                                      >
                                        <option value="">Select movement</option>
                                        {DELIVERABLE_PRN_MOVEMENT_OPTIONS.map((opt) => (
                                          <option key={opt.value} value={opt.value}>
                                            {opt.label}
                                          </option>
                                        ))}
                                      </select>
                                      {!u.autoDetectStudyType ? (
                                      <p className={`mt-1 text-[10px] ${u.theme.textMuted}`}>
                                        No direction in the PRN filename — choose the through movement for the
                                        primary tube (the opposite bound is plotted automatically).
                                      </p>
                                      ) : null}
                                    </>
                                  ) : (
                                    <p className={`inline-flex w-max max-w-full items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-mono ${u.theme.cardInner} ${u.theme.text}`}>
                                      {item.movementFromFilename}{" "}
                                      <span className={`font-sans text-[11px] ${u.theme.textMuted}`}>
                                        (from filename)
                                      </span>
                                    </p>
                                  )}
                                </div>
                              ) : null}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => u.removeQueueItem(item.itemKey)}
                            className="text-[11px] font-semibold text-red-400 hover:text-red-300"
                          >
                            Remove
                          </button>
                        </div>
                      </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
            )}

            {u.isBtUpload && u.fileItems.length > 0 && (
              <div className={`rounded-xl border px-4 py-3 ${u.theme.cardInner}`}>
                <p className={`text-xs font-semibold uppercase tracking-wider ${u.theme.textMuted}`}>
                  {u.filePickMode === "files" ? "Selected" : "Selected folder"}
                </p>
                <p className={`mt-1 text-sm font-semibold ${u.theme.text}`}>
                  {u.folderLabel || u.folderSummary?.rootName || "Files"}
                </p>
                <p className={`text-xs ${u.theme.textSub}`}>
                  {u.mixedProjectCodes && u.btSelectedProjectCode ? (
                    <>
                      <span className="font-mono">{u.btSelectedProjectCode}</span>:{" "}
                      {(u.btActiveFileItems?.length ?? 0)} of {u.fileItems.length} file
                      {u.fileItems.length === 1 ? "" : "s"} ready to upload
                    </>
                  ) : (
                    <>
                      {u.fileItems.length} file{u.fileItems.length === 1 ? "" : "s"} queued for configuration
                    </>
                  )}
                </p>
                <div className="mt-3">
                  <p className={`mb-2 text-[10px] font-semibold uppercase tracking-wider ${u.theme.textMuted}`}>
                    Files ({(u.mixedProjectCodes ? u.btActiveFileItems?.length : u.fileItems.length) ?? 0})
                  </p>
                  {btFilesShown < btRevealTarget ? (
                    <p
                      className={`mb-2 flex items-center gap-2 text-xs ${u.theme.textSub}`}
                      role="status"
                      aria-live="polite"
                      aria-busy="true"
                    >
                      <Spinner size={14} />
                      {formatFilesRenderedLabel(btFilesShown, btRevealTarget)}
                    </p>
                  ) : null}
                  <ul className="space-y-1.5 max-h-56 overflow-y-auto">
                    {btListedFiles.slice(0, btFilesShown).map((item, index) => {
                      const fileName = getBaseName(item.relativePath || item.file?.name || "");
                      const relativePath = String(item.relativePath || "").replace(/\\/g, "/");
                      const showPath = relativePath && relativePath !== fileName;
                      return (
                        <li
                          key={relativePath || `${fileName}-${index}`}
                          className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 ${u.theme.cardInner}`}
                        >
                          <span className={`text-xs tabular-nums w-6 ${u.theme.textMuted}`}>{index + 1}.</span>
                          <div className="min-w-0 flex-1">
                            <p className={`text-xs font-mono break-all ${u.theme.text}`}>{fileName}</p>
                            {showPath ? (
                              <p className={`mt-0.5 text-[10px] font-mono break-all ${u.theme.textMuted}`}>
                                {relativePath}
                              </p>
                            ) : null}
                          </div>
                        </li>
                      );
                    })}
                    {btListedFiles.length > BT_FILE_LIST_PREVIEW ? (
                      <li className={`px-2.5 py-2 text-[11px] leading-relaxed ${u.theme.textMuted}`}>
                        Showing {BT_FILE_LIST_PREVIEW.toLocaleString()} of {btListedFiles.length.toLocaleString()} files.
                        Every file is still included in validation and upload.
                      </li>
                    ) : null}
                  </ul>
                </div>
              </div>
            )}

            {/* Multi-project BT folder pick — choose which project to validate and upload */}
            {u.isBtUpload && u.mixedProjectCodes && (
              <div className="space-y-2">
                <div className={`rounded-lg border px-3 py-2 text-xs ${u.theme.warning}`}>
                  <p className="font-semibold leading-snug">Multiple project IDs in selection</p>
                  <p className={`mt-0.5 leading-relaxed ${u.theme.textSub}`}>
                    {u.fileItems.length} file{u.fileItems.length === 1 ? "" : "s"} across{" "}
                    {u.mixedProjectCodes.codes.length} projects — pick one to upload. Switch anytime without
                    re-selecting the folder.
                  </p>
                </div>
                <div>
                  <p className={`mb-1.5 text-[10px] font-semibold uppercase tracking-wider ${u.theme.textMuted}`}>
                    Projects in queue ({u.btProjectCodeGroups.length})
                  </p>
                  <div
                    className={`max-h-40 overflow-y-auto rounded-lg border divide-y ${
                      u.d ? "border-[#1e3052] divide-[#1e3052]" : "border-slate-200 divide-slate-200"
                    }`}
                    role="listbox"
                    aria-label="Projects in queue"
                  >
                    {u.btProjectCodeGroups.map((group) => {
                      const isActive = group.code != null && group.code === u.btSelectedProjectCode;
                      const canSelect = group.code != null;
                      return (
                        <button
                          key={group.code ?? "unassigned"}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          disabled={!canSelect}
                          onClick={() => {
                            if (canSelect) u.selectBtProjectCode(group.code);
                          }}
                          className={`flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11px] transition-colors sm:gap-2.5 sm:px-3 sm:py-2 sm:text-xs ${
                            isActive
                              ? u.d
                                ? "bg-blue-950/30 text-blue-100"
                                : "bg-blue-50 text-blue-950"
                              : canSelect
                                ? `${u.theme.cardInner} hover:bg-blue-500/5`
                                : `${u.theme.cardInner} cursor-not-allowed opacity-60`
                          }`}
                        >
                          {canSelect ? (
                            <span
                              className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border sm:h-4 sm:w-4 ${
                                isActive
                                  ? u.d
                                    ? "border-blue-400 bg-blue-500"
                                    : "border-blue-500 bg-blue-500"
                                  : u.d
                                    ? "border-slate-500"
                                    : "border-slate-300"
                              }`}
                              aria-hidden
                            >
                              {isActive ? <span className="h-1 w-1 rounded-full bg-white sm:h-1.5 sm:w-1.5" /> : null}
                            </span>
                          ) : (
                            <span className="inline-block h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" aria-hidden />
                          )}
                          <span className={`shrink-0 font-mono font-semibold tabular-nums ${u.theme.text}`}>
                            {group.label}
                          </span>
                          <span className={`shrink-0 tabular-nums ${u.theme.textSub}`}>
                            {group.count} file{group.count === 1 ? "" : "s"}
                          </span>
                          {canSelect && group.byExtension?.length ? (
                            <BtProjectQueueExtensionSummary
                              byExtension={group.byExtension}
                              className={`text-[11px] sm:text-xs ${u.theme.textMuted}`}
                            />
                          ) : !canSelect ? (
                            <span className={`min-w-0 flex-1 truncate ${u.theme.textMuted}`}>
                              No project ID in path
                            </span>
                          ) : null}
                          {isActive ? (
                            <span
                              className={`shrink-0 text-[9px] font-semibold uppercase tracking-wide sm:text-[10px] ${
                                u.d ? "text-blue-300" : "text-blue-600"
                              }`}
                            >
                              Active
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
            {u.isBtUpload && !u.mixedProjectCodes && u.filesProjectCodeMismatch?.length > 0 && (
              <div className={`rounded-xl border px-4 py-3 text-sm ${u.theme.warning}`}>
                <div className="flex gap-2">
                  <span className="font-bold flex-shrink-0">⚠</span>
                  <div className="space-y-2 min-w-0">
                    <p className="font-semibold leading-snug">Project ID mismatch detected</p>
                    <p className={`text-xs leading-relaxed ${u.theme.textSub}`}>
                      The Project ID you entered (<span className="font-mono">{u.projectId.trim()}</span>) does not
                      match {u.filesProjectCodeMismatch.length} selected file
                      {u.filesProjectCodeMismatch.length === 1 ? "" : "s"}. Remove mismatched files or correct the
                      Project ID before uploading.
                    </p>
                    <ul className={`text-xs space-y-1 ${u.theme.text}`}>
                      {u.filesProjectCodeMismatch.slice(0, 8).map((row) => (
                        <li key={row.relativePath} className="font-mono break-all">
                          {row.fileName}{" "}
                          <span className={u.theme.textMuted}>
                            (found {row.fileProjectCode}, expected {row.expectedProjectCode})
                          </span>
                        </li>
                      ))}
                    </ul>
                    {u.filesProjectCodeMismatch.length > 8 ? (
                      <p className={`text-xs ${u.theme.textMuted}`}>
                        +{u.filesProjectCodeMismatch.length - 8} more mismatched file(s)
                      </p>
                    ) : null}
                  </div>
                </div>
              </div>
            )}
            {u.isBtUpload &&
              !u.mixedProjectCodes &&
              u.filesProjectCodeMismatch?.length === 0 &&
              u.projectIdMajorityMismatch?.hasMismatch && (
              <div className={`rounded-xl border px-4 py-3 text-sm ${u.theme.warning}`}>
                <div className="flex gap-2">
                  <span className="font-bold flex-shrink-0">⚠</span>
                  <div className="space-y-1">
                    <p className="font-semibold leading-snug">Project ID mismatch detected</p>
                    <p className={`text-xs leading-relaxed ${u.theme.textSub}`}>
                      The Project ID you entered (<span className="font-mono">{u.projectId.trim()}</span>) does not
                      match the majority project code in your selected files:{" "}
                      <span className="font-mono font-semibold">{u.projectIdMajorityMismatch.dominantCode}</span>
                      {" "}({u.projectIdMajorityMismatch.dominantCount} of{" "}
                      {u.projectIdMajorityMismatch.totalWithCode} files with a project code).
                      Please verify that you are uploading to the correct project before continuing.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {u.isMetrocountUpload && u.metrocountCrossGroupDuplicates?.length > 0 && !u.metrocountSingleGroupMode && (
              <div className={`rounded-xl border px-4 py-3 text-sm ${u.theme.warning}`}>
                <div className="flex gap-2">
                  <span className="font-bold flex-shrink-0">⚠</span>
                  <div className="space-y-2 min-w-0">
                    <p className="font-semibold leading-snug">Duplicate file across upload groups</p>
                    <p className={`text-xs leading-relaxed ${u.theme.textSub}`}>
                      The same file is queued in multiple groups under the same project scope. Remove it
                      from all but one group before uploading. Different project scopes (e.g. location-only
                      vs a real Project ID) may reuse the same file.
                    </p>
                    <ul className={`text-xs space-y-1 ${u.theme.text}`}>
                      {u.metrocountCrossGroupDuplicates.slice(0, 8).map((row) => (
                        <li key={`${row.fileName}-${row.projectRef}`} className="font-mono break-all">
                          {row.fileName}{" "}
                          <span className={u.theme.textMuted}>
                            ({row.projectLabel}) — groups{" "}
                            {row.buckets.map((bucket) => bucket.bucketIndex + 1).join(", ")}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            )}

            {u.isMetrocountUpload && (
              <div className="space-y-3">
                {!u.metrocountSingleGroupMode ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className={`text-xs font-semibold uppercase tracking-wider ${u.theme.textMuted}`}>
                      Upload groups
                    </p>
                    <button
                      type="button"
                      onClick={u.addMetrocountProjectBucket}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        u.d
                          ? "border-blue-500/50 text-blue-200 hover:bg-blue-950/40"
                          : "border-blue-300 text-blue-700 hover:bg-blue-50"
                      }`}
                    >
                      + Add group
                    </button>
                  </div>
                ) : (
                  <p className={`text-xs font-semibold uppercase tracking-wider ${u.theme.textMuted}`}>
                    Project configuration
                  </p>
                )}
                {(u.metrocountSingleGroupMode
                  ? (() => {
                      const withItems = u.metrocountBuckets.filter((bucket) => bucket.items.length > 0);
                      return withItems.length ? withItems.slice(0, 1) : u.metrocountBuckets.slice(0, 1);
                    })()
                  : u.metrocountBuckets
                ).map((bucket, bucketIndex) => {
                  const bucketPlan = computeMetrocountPlan(
                    bucket.items,
                    u.metrocountPrevalidationByBucket?.[bucket.id]?.files || []
                  );
                  const isActive = bucket.id === u.activeMetrocountBucketId;
                  const locationOnly = isMetrocountLocationOnlyGroup(bucket.projectId, bucket.projectIdNotApplicable);
                  const bucketProjectValid = locationOnly || Boolean(parseProjectInput(bucket.projectId));
                  const projectIdRequired = !bucket.projectIdNotApplicable;
                  return (
                    <div
                      key={bucket.id}
                      className={`rounded-xl border p-4 transition-colors ${
                        isActive || u.metrocountSingleGroupMode
                          ? u.d
                            ? "border-blue-500/60 bg-blue-950/20 shadow-[0_0_0_1px_rgba(59,130,246,0.25)]"
                            : "border-blue-400 bg-blue-50/60 shadow-sm"
                          : u.theme.cardInner
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                        {u.metrocountSingleGroupMode ? (
                          <div>
                            <p className={`text-sm font-bold ${u.theme.text}`}>Upload List</p>
                            <p className={`mt-0.5 text-xs ${u.theme.textSub}`}>
                              {bucketPlan.tasks.length
                                ? `${bucketPlan.tasks.length} file${bucketPlan.tasks.length === 1 ? "" : "s"} queued`
                                : "Configure project details below"}
                            </p>
                          </div>
                        ) : (
                        <>
                        <button
                          type="button"
                          onClick={() => u.setActiveMetrocountBucketId(bucket.id)}
                          className={`text-left rounded-lg px-1 py-0.5 -mx-1 ${
                            isActive ? "" : "opacity-90 hover:opacity-100"
                          }`}
                        >
                          <p className={`text-sm font-bold ${u.theme.text}`}>
                            {locationOnly ? "Project Group" : "Project group"} {bucketIndex + 1}
                            {isActive ? (
                              <span className={`ml-2 text-[10px] font-semibold uppercase ${u.d ? "text-blue-300" : "text-blue-600"}`}>
                                Active
                              </span>
                            ) : null}
                          </p>
                          <p className={`mt-0.5 text-xs ${u.theme.textSub}`}>
                            {locationOnly ? (
                              <>
                                {bucketPlan.tasks.length
                                  ? ` · ${bucketPlan.tasks.length} file${bucketPlan.tasks.length === 1 ? "" : "s"} queued`
                                  : ""}
                              </>
                            ) : bucket.projectId.trim() ? (
                              <>
                                Project: <span className="font-mono">{bucket.projectId.trim()}</span>
                                {bucketPlan.tasks.length
                                  ? ` · ${bucketPlan.tasks.length} file${bucketPlan.tasks.length === 1 ? "" : "s"} queued`
                                  : ""}
                              </>
                            ) : bucketPlan.tasks.length ? (
                              `${bucketPlan.tasks.length} file${bucketPlan.tasks.length === 1 ? "" : "s"} queued`
                            ) : (
                              fromHomeUpload
                                ? "No files in this group"
                                : "No files yet — select this group, then add .txt/.prn files below"
                            )}
                          </p>
                        </button>
                        {u.metrocountBuckets.length > 1 ? (
                          <button
                            type="button"
                            onClick={() => u.removeMetrocountProjectBucket(bucket.id)}
                            className="text-xs font-semibold text-red-400 hover:text-red-300"
                          >
                            Remove group
                          </button>
                        ) : null}
                        </>
                        )}
                      </div>
                      <label className={u.labelCls}>
                        Project ID{" "}
                        {projectIdRequired ? (
                          <span className="text-red-500">*</span>
                        ) : (
                          <span className={`font-normal normal-case ${u.theme.textMuted}`}>(not applicable)</span>
                        )}
                      </label>
                      <input
                        type="text"
                        value={bucket.projectId}
                        onChange={(e) => {
                          if (!u.metrocountSingleGroupMode && !isActive) u.setActiveMetrocountBucketId(bucket.id);
                          u.setMetrocountBucketProjectId(
                            bucket.id,
                            sanitizeProjectIdInput(e.target.value)
                          );
                        }}
                        onFocus={() => {
                          if (!u.metrocountSingleGroupMode) u.setActiveMetrocountBucketId(bucket.id);
                        }}
                        placeholder={projectIdRequired ? "e.g. 26-360050 or 26-NYS720" : "Not required for this group"}
                        className={u.inputCls}
                        autoComplete="off"
                        disabled={!projectIdRequired}
                        required={projectIdRequired}
                      />
                      {projectIdRequired && !bucket.projectId.trim() ? (
                        <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                          Project ID is required. Use <span className="font-mono">YY-XXXXXX</span> (e.g.{" "}
                          <span className="font-mono">26-360050</span> or{" "}
                          <span className="font-mono">26-NYS720</span>), or check Project ID not applicable below.
                        </p>
                      ) : projectIdRequired && bucket.projectId.trim() && !bucketProjectValid ? (
                        <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                          Use <span className="font-mono">YY-XXXXXX</span> (e.g.{" "}
                          <span className="font-mono">26-360050</span> or{" "}
                          <span className="font-mono">26-NYS720</span>).
                        </p>
                      ) : locationOnly ? (
                        <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                          <span className="font-mono">NO_PROJ_ID</span>.
                        </p>
                      ) : null}
                      <label className={`mt-3 flex items-center gap-2 text-xs cursor-pointer ${u.theme.textSub}`}>
                        <input
                          type="checkbox"
                          checked={Boolean(bucket.projectIdNotApplicable)}
                          onChange={(e) => {
                            if (!u.metrocountSingleGroupMode && !isActive) u.setActiveMetrocountBucketId(bucket.id);
                            u.setMetrocountBucketProjectIdNotApplicable(bucket.id, e.target.checked);
                          }}
                          className="accent-blue-500"
                        />
                        Project ID not applicable
                      </label>
                      {bucketPlan.tasks.length > 0 ? (
                        <div className="mt-3">
                          <div className="flex items-center justify-between mb-2">
                            <p className={`text-[10px] font-semibold uppercase tracking-wider ${u.theme.textMuted}`}>
                              Files ({bucketPlan.tasks.length})
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                if (fromHomeUpload) {
                                  onReturnHome();
                                  return;
                                }
                                u.clearMetrocountQueue(bucket.id);
                              }}
                              className={`text-xs font-semibold ${u.theme.textSub} hover:text-blue-400`}
                            >
                              {fromHomeUpload ? "Start over" : "Clear files"}
                            </button>
                          </div>
                          <ul className="space-y-1.5 max-h-40 overflow-y-auto">
                            {bucketPlan.tasks.map((item, index) => {
                              const itemKey = u.metrocountFileKey(item.file);
                              return (
                                <li
                                  key={itemKey}
                                  className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 ${u.theme.cardInner}`}
                                >
                                  <span className={`text-xs tabular-nums w-6 ${u.theme.textMuted}`}>{index + 1}.</span>
                                  <div className="flex-1 min-w-0">
                                    <span className={`text-xs font-mono break-all ${u.theme.text}`}>{item.fileName}</span>
                                    {item.requiresMovementChoice ? (
                                      <div className="mt-1 flex items-center gap-2">
                                        <label className={`text-[10px] uppercase tracking-wide ${u.theme.textMuted}`}>
                                          {item.predictedKind === "volume" ? "Direction bound" : "Direction map"}
                                        </label>
                                        <select
                                          value={item.classMovementPair || ""}
                                          onChange={(e) =>
                                            u.setMetrocountQueueMovement(
                                              itemKey,
                                              e.target.value,
                                              bucket.id,
                                              item.predictedKind
                                            )
                                          }
                                          className={`rounded border px-1.5 py-0.5 text-[11px] ${
                                            u.d
                                              ? "bg-[#0a1525] border-[#2a3a57] text-slate-100"
                                              : "bg-white border-slate-300 text-slate-900"
                                          }`}
                                        >
                                          <option value="">Select</option>
                                          {item.predictedKind === "volume" ? (
                                            <>
                                              <option value="NT">Northbound (NT)</option>
                                              <option value="ST">Southbound (ST)</option>
                                              <option value="ET">Eastbound (ET)</option>
                                              <option value="WT">Westbound (WT)</option>
                                            </>
                                          ) : (
                                            <>
                                              <option value="NT/ST">1=NT, 2=ST</option>
                                              <option value="ST/NT">1=ST, 2=NT</option>
                                              <option value="ET/WT">1=ET, 2=WT</option>
                                              <option value="WT/ET">1=WT, 2=ET</option>
                                            </>
                                          )}
                                        </select>
                                      </div>
                                    ) : null}
                                  </div>
                                  <span
                                    className={`text-[10px] px-1.5 py-0.5 rounded border ${
                                      item.predictedKind === "unknown"
                                        ? u.d
                                          ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                                          : "border-amber-300 bg-amber-50 text-amber-700"
                                        : u.theme.textSub
                                    }`}
                                  >
                                    {u.kindBadgeLabel(item.predictedKind)}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (fromHomeUpload && bucketPlan.tasks.length <= 1) {
                                        onReturnHome();
                                        return;
                                      }
                                      u.removeMetrocountQueueItem(itemKey, bucket.id);
                                    }}
                                    className="text-[11px] font-semibold text-red-400 hover:text-red-300"
                                  >
                                    Remove
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}

            {u.isMetrocountUpload && u.metrocountPlan.tasks.length > 0 && (
              <div
                className={`rounded-xl border p-3 text-sm ${
                  u.metrocountPrevalidation.status === "checking"
                    ? u.theme.warning
                    : u.metrocountPrevalidation.failedFiles > 0
                      ? u.theme.errBox
                      : u.theme.success
                }`}
              >
                <p className="text-xs font-semibold uppercase tracking-wider mb-2">
                  Pre-upload validation
                  {(() => {
                    const idx = u.metrocountBuckets.findIndex((b) => b.id === u.activeMetrocountBucketId);
                    const bucket = u.metrocountBuckets[idx];
                    const label = bucket
                      ? isMetrocountLocationOnlyGroup(bucket.projectId)
                        ? " — Location only"
                        : bucket.projectId?.trim()
                          ? ` — ${bucket.projectId.trim()}`
                          : idx >= 0
                            ? ` — group ${idx + 1}`
                            : ""
                      : "";
                    return <span className={`font-normal normal-case ${u.theme.textSub}`}>{label}</span>;
                  })()}
                </p>
                <div className="flex flex-wrap gap-2 text-[11px] mb-2">
                  <span className={`rounded-full border px-2 py-0.5 ${u.theme.textSub}`}>
                    Status: {u.metrocountPrevalidation.status === "checking" ? "Checking" : u.metrocountPrevalidation.status === "ready" ? "Ready" : u.metrocountPrevalidation.status === "error" ? "Error" : "Idle"}
                  </span>
                  <span className={`rounded-full border px-2 py-0.5 ${u.theme.textSub}`}>
                    Passed: {u.metrocountPrevalidation.okFiles}
                  </span>
                  <span className={`rounded-full border px-2 py-0.5 ${u.theme.textSub}`}>
                    Failed: {u.metrocountPrevalidation.failedFiles}
                  </span>
                </div>
                {u.metrocountPrevalidation.status === "checking" ? (
                  <p className={u.theme.textSub}>Checking MetroCount file acceptability (type, format, and empty counts) before upload.</p>
                ) : u.metrocountPrevalidation.status === "ready" ? (
                  <div className="space-y-2">
                    {u.metrocountPrevalidation.failedFiles > 0 ? (
                      <p className={u.theme.textSub}>
                        Upload is disabled until {u.metrocountPrevalidation.failedFiles} file
                        {u.metrocountPrevalidation.failedFiles === 1 ? "" : "s"} pass pre-upload validation.
                      </p>
                    ) : (
                      <p>
                      </p>
                    )}
                    <ul className="space-y-2 max-h-64 overflow-y-auto">
                      {u.metrocountPrevalidation.files.map((row) => (
                        <li
                          key={row.file_name}
                          className={`rounded-lg border px-3 py-2 ${
                            row.ok
                              ? u.d
                                ? "border-emerald-700/50 bg-emerald-950/30"
                                : "border-emerald-300 bg-emerald-50"
                              : u.d
                                ? "border-red-700/50 bg-red-950/30"
                                : "border-red-300 bg-red-50"
                          }`}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <p className={`font-mono text-xs break-all min-w-0 flex-1 ${u.theme.text}`}>{row.file_name}</p>
                            <span className={`text-[10px] px-1.5 py-0.5 rounded border ${u.theme.textSub}`}>
                              {normalizeMetrocountKind(row.kind)}
                            </span>
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded border font-semibold ${
                                row.ok
                                  ? u.d
                                    ? "border-emerald-500/70 bg-emerald-900/40 text-emerald-100"
                                    : "border-emerald-400 bg-emerald-100 text-emerald-800"
                                  : u.d
                                    ? "border-red-500/70 bg-red-900/40 text-red-100"
                                    : "border-red-400 bg-red-100 text-red-800"
                              }`}
                            >
                              {row.ok ? "Passed" : "Failed"}
                            </span>
                          </div>
                          {!row.ok && Array.isArray(row.errors) && row.errors.length > 0 ? (
                            <ul className="mt-2 space-y-1">
                              {row.errors.map((error, index) => (
                                <li key={`${row.file_name}-${index}`} className={`text-xs leading-snug ${u.d ? "text-red-100/95" : "text-red-900"}`}>
                                  {error}
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : u.metrocountPrevalidation.status === "error" ? (
                  <div className="space-y-2">
                    <p className={u.theme.textSub}>Pre-upload validation could not complete for one or more files.</p>
                    <ul className="space-y-2 max-h-56 overflow-y-auto">
                      {u.metrocountPrevalidation.files.map((row) => (
                        <li key={row.file_name} className="rounded-lg border border-red-400/40 px-3 py-2">
                          <p className={`font-mono text-xs break-all ${u.theme.text}`}>{row.file_name}</p>
                          {(row.errors || []).map((error, index) => (
                            <p key={`${row.file_name}-error-${index}`} className={`mt-1 text-xs ${u.d ? "text-red-100/95" : "text-red-900"}`}>
                              {error}
                            </p>
                          ))}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            )}

            {u.clientHint && (
              <div
                className={`rounded-xl border px-4 py-3 text-sm ${
                  u.fileItems.length ? u.theme.warning : u.theme.errBox
                }`}
              >
                <p className="whitespace-pre-wrap break-all">{u.clientHint}</p>
              </div>
            )}

            {!u.isTrjUpload && !u.isMetrocountUpload && u.folderSummary && !u.postUploadMinimalUi && (
              <div className={`rounded-xl border p-4 space-y-3 ${u.theme.cardInner}`}>
                <div className="flex items-center gap-2">
                  <div className="h-1.5 w-1.5 rounded-full bg-emerald-500 flex-shrink-0" />
                  <h3 className={`text-xs font-bold uppercase tracking-wider ${u.theme.text}`}>Upload validation</h3>
                </div>
                <p className={`text-sm leading-relaxed ${u.theme.text}`}>
                  {u.isBtUpload && u.filePickMode === "files" ? (
                    <>
                      Your selection (<strong>{u.generatedPlan.totalClassified}</strong> file
                      {u.generatedPlan.totalClassified === 1 ? "" : "s"}) is ready to upload. Paths are kept as
                      selected (no automatic folder layout).
                    </>
                  ) : u.isBtUpload && u.mixedProjectCodes && u.btSelectedProjectCode ? (
                    <>
                      Project <span className="font-mono text-blue-400">{u.btSelectedProjectCode}</span> from folder{" "}
                      <span className="font-mono text-blue-400">{u.folderLabel || u.folderSummary.rootName}</span>{" "}
                      contains <strong>{u.generatedPlan.totalClassified}</strong> file
                      {u.generatedPlan.totalClassified === 1 ? "" : "s"}
                      {u.csvValidationOk ? " ready to upload." : " selected."}
                    </>
                  ) : (
                    <>
                      Selected folder{" "}
                      <span className="font-mono text-blue-400">{u.folderLabel || u.folderSummary.rootName}</span>{" "}
                      contains <strong>{u.generatedPlan.totalClassified}</strong> file
                      {u.generatedPlan.totalClassified === 1 ? "" : "s"}
                      {!u.isBtUpload || u.csvValidationOk ? " ready to upload." : " selected."}
                    </>
                  )}
                </p>
                <div className={`mt-3 rounded-xl border px-3 py-3 sm:px-4 sm:py-3.5 ${u.theme.cardInner}`}>
                  <p className={`text-xs font-bold uppercase tracking-wider mb-2 ${u.theme.textMuted}`}>File types</p>
                  <p
                    className={`text-sm font-medium font-mono leading-snug flex flex-wrap items-baseline justify-center sm:justify-start gap-x-0.5 gap-y-1.5 ${u.theme.text}`}
                  >
                    {u.folderSummary.byExtension.map(([ext, n], i) => (
                      <Fragment key={ext}>
                        {i > 0 ? (
                          <span className={`mx-1.5 select-none text-sm font-normal ${u.theme.textMuted}`} aria-hidden>
                            ·
                          </span>
                        ) : null}
                        <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
                          <span>{ext}</span>
                          <span className="text-blue-400 tabular-nums font-semibold">({n})</span>
                        </span>
                      </Fragment>
                    ))}
                  </p>
                </div>
                <p className={`text-sm leading-relaxed border-t pt-3 ${u.theme.divider} ${u.theme.textSub}`}>
                  <strong className={u.theme.text}>Please review</strong> the file count and file types above before you
                  upload.
                </p>
              </div>
            )}

            {shouldShowBtPreUploadValidationLoading(u) ? (
              <BtPreUploadValidationLoading isDark={u.d} progress={u.btPrecheckProgress} />
            ) : null}

            {shouldShowRawUploadBannerAlert(u) && !shouldShowBtPreUploadValidationLoading(u) && (
              <div className="space-y-3">
              {u.bannerAlert.blockingNotice ? (
                <div className={`rounded-xl border px-3 py-3 text-sm sm:px-4 ${u.theme.errBox}`}>
                  <div className="flex gap-2 sm:gap-3">
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                        u.d ? "bg-red-500/20 text-red-300" : "bg-red-100 text-red-800"
                      }`}
                    >
                      !
                    </span>
                    <div className="min-w-0 flex-1 space-y-2">
                      <p className="leading-relaxed">{u.bannerAlert.blockingNotice.summary}</p>
                      {u.bannerAlert.blockingNotice.technical ? (
                        <details className={`text-xs ${u.theme.textMuted}`}>
                          <summary className="cursor-pointer font-semibold text-blue-400 hover:underline">
                            Details
                          </summary>
                          <pre
                            className={`mt-2 whitespace-pre-wrap break-all rounded-lg border p-2 font-mono ${
                              u.d ? "border-[#1e3052] bg-[#070d1a]" : "border-slate-200 bg-slate-100"
                            }`}
                          >
                            {u.bannerAlert.blockingNotice.technical}
                          </pre>
                        </details>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}
              {u.bannerAlert.blockingNotice && shouldShowBtPreUploadValidationReport(u) ? (
                <div className={`rounded-xl border px-3 py-3 text-sm sm:px-4 ${u.theme.warning}`}>
                  <BtPreUploadValidationPanel
                    report={u.bannerAlert.locationReport}
                    isDark={u.d}
                  />
                </div>
              ) : null}
              {!u.bannerAlert.blockingNotice ? (
              <div
                className={`rounded-xl border px-3 py-3 text-sm sm:px-4 ${
                  u.bannerAlert.locationReport || u.bannerAlert.severity === "warning"
                    ? u.theme.warning
                    : u.theme.errBox
                }`}
              >
                <div className="flex gap-2 sm:gap-3">
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                      u.bannerAlert.locationReport || u.bannerAlert.severity === "warning"
                        ? u.d
                          ? "bg-amber-500/20 text-amber-200"
                          : "bg-amber-200 text-amber-900"
                        : u.d
                          ? "bg-red-500/20 text-red-300"
                          : "bg-red-100 text-red-800"
                    }`}
                  >
                    !
                  </span>
                  <div className="min-w-0 flex-1 space-y-2">
                    {shouldShowBtPreUploadValidationReport(u) ? (
                      <BtPreUploadValidationPanel
                        report={u.bannerAlert.locationReport}
                        isDark={u.d}
                      />
                    ) : (
                      <>
                        {Array.isArray(u.bannerAlert.categories) && u.bannerAlert.categories.length ? (
                          <div className="space-y-3">
                            {u.bannerAlert.categories.map((category) => (
                              <div key={category.name}>
                                <p className="font-semibold">{category.name}</p>
                                <ul className="mt-1 list-disc space-y-1 pl-4 leading-relaxed">
                                  {category.items.map((item, idx) => (
                                    <li key={`${category.name}-${idx}`}>{item}</li>
                                  ))}
                                </ul>
                              </div>
                            ))}
                          </div>
                        ) : (
                          (() => {
                            const findings = uploadAlertFindingLines(u.bannerAlert);
                            if (findings.length <= 1) {
                              return findings[0] ? (
                                <p className="leading-relaxed">{findings[0]}</p>
                              ) : null;
                            }
                            return (
                              <ul className="list-disc space-y-1.5 pl-4 leading-relaxed">
                                {findings.map((line, idx) => (
                                  <li key={idx}>{line}</li>
                                ))}
                              </ul>
                            );
                          })()
                        )}
                        {u.bannerAlert.technical ? (
                          <details className={`text-xs ${u.theme.textMuted}`}>
                            <summary className="cursor-pointer font-semibold text-blue-400 hover:underline">
                              Details
                            </summary>
                            <pre
                              className={`mt-2 whitespace-pre-wrap break-all rounded-lg border p-2 font-mono ${
                                u.d ? "border-[#1e3052] bg-[#070d1a]" : "border-slate-200 bg-slate-100"
                              }`}
                            >
                              {u.bannerAlert.technical}
                            </pre>
                          </details>
                        ) : null}
                      </>
                    )}
                  </div>
                </div>
              </div>
              ) : null}
              </div>
            )}

            {!u.postUploadMinimalUi && (
              <div className={`border-t pt-5 ${u.theme.divider}`}>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={
                      !u.canUpload
                      || u.uploadWaitingForReconnect
                      || u.uploadReviewChecking
                    }
                    onClick={
                      u.isTrjUpload
                        ? onRequestTrjProcess
                        : () => void u.onUpload()
                    }
                    className={`flex items-center justify-center gap-2 rounded-xl px-6 py-3 text-sm font-semibold shadow-sm transition-all duration-200 ${
                      u.canUpload && !u.uploadReviewChecking ? u.theme.btn : u.theme.btnDisabled
                    }`}
                  >
                    {u.loading || u.checkingDuplicates || u.uploadReviewChecking ? (
                      <>
                        <Spinner size={15} />
                        {u.checkingDuplicates || u.uploadReviewChecking
                          ? "Checking…"
                          : u.isTrjUpload
                            ? "Processing…"
                            : "Uploading…"}
                      </>
                    ) : (
                      u.isTrjUpload ? "Process" : "Upload"
                    )}
                  </button>
                  {u.uploadWaitingForReconnect && !rawUploadNetworkPanelActive(u) ? (
                    <p className={`text-xs ${u.theme.textMuted}`}>
                      {u.isTrjUpload
                        ? "Process is disabled until your internet connection is restored."
                        : "Upload is disabled until your internet connection is restored."}
                    </p>
                  ) : null}
                  {u.isTrjUpload && u.loading && (
                    <button
                      type="button"
                      disabled={u.canceling}
                      onClick={onRequestTrjCancel}
                      className={`flex items-center justify-center gap-2 rounded-xl border px-5 py-3 text-sm font-semibold transition-all duration-200 ${
                        u.canceling
                          ? "cursor-not-allowed border-slate-500/40 text-slate-400 opacity-70"
                          : u.d
                            ? "border-red-400/50 bg-red-950/30 text-red-100 hover:bg-red-900/40"
                            : "border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                      }`}
                    >
                      {u.canceling ? (
                        <>
                          <Spinner size={15} />
                          Canceling…
                        </>
                      ) : (
                        "Cancel"
                      )}
                    </button>
                  )}
                </div>
                {u.isTrjUpload && !u.destinationReady && (u.projectId.trim() || u.locationIds.some((value) => String(value || "").trim())) && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    {!u.locationIdsValid && u.locationIds.some((value) => !String(value || "").trim())
                      ? "Process stays disabled until Location / Custom ID is entered. Invalid TRJ files are skipped and do not block Process."
                      : !u.projectIdValid && !u.projectId.trim()
                        ? "Process stays disabled until Project ID is entered. Invalid TRJ files are skipped and do not block Process."
                        : "Process stays disabled until Project ID and Location / Custom ID use only letters, numbers, and hyphens."}
                  </p>
                )}
                {u.isTrjUpload && u.destinationReady && !u.trjSourceReady && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Process stays disabled until a GCS folder is selected.
                  </p>
                )}
                {u.isTrjUpload && u.destinationReady && u.trjSourceReady && u.trjDetection.status === "checking" && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    {u.trjLocalMode ? "Checking TRJ files before processing." : "Checking GCS before processing."}
                  </p>
                )}
                {u.isTrjUpload && u.destinationReady && u.trjSourceReady && u.trjDetection.status === "empty" && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Process stays disabled because no TRJ files were found in the selected GCS folder.
                  </p>
                )}
                {u.isTrjUpload && u.destinationReady && u.trjSourceReady && u.trjInvalidFiles?.length > 0 && u.trjDetection.count > 0 && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Invalid TRJ files listed above will be skipped. Process continues with the remaining valid files.
                  </p>
                )}
                {u.isTrjUpload && u.destinationReady && u.trjSourceReady && u.trjInvalidFiles?.length > 0 && !(u.trjDetection.count > 0) && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Process stays disabled because every TRJ file in the selected folder is invalid.
                  </p>
                )}
                {!u.isTrjUpload && !u.isBtUpload && !u.isMetrocountUpload && !u.isDeliverableUpload && !u.destinationReady && (u.projectId.trim() || u.locationId?.trim()) && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled until both Project ID and Location / Custom ID are valid folder names.
                  </p>
                )}
                {u.isDeliverableUpload && u.hasMissingStudyType && u.fileItems.length > 0 && !u.autoDetectStudyType && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled until every queued file has a study type selected.
                  </p>
                )}
                {u.isDeliverableUpload && !u.destinationReady && u.fileItems.length > 0 && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    {u.autoDetectStudyType
                      ? "Add a Location ID and Project ID (or mark Project ID not applicable) for every file."
                      : "Upload stays disabled until every queued file has a Location ID, a valid Project ID (or Project ID not applicable), and a movement for PRN files without a direction/TMC code in the filename."}
                  </p>
                )}
                {u.isDeliverableUpload && !u.fileItems.length && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>Add one or more files to the upload queue.</p>
                )}
                {u.isDeliverableUpload && u.destinationReady && u.fileItems.length > 0 && !u.loading && (u.queueReadingFiles || !u.allFilesRead) && !u.hasFileReadError && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled until every queued file has finished reading.
                  </p>
                )}
                {u.isDeliverableUpload && u.destinationReady && u.fileItems.length > 0 && u.loading && (u.queueReadingFiles || u.queueDetecting || u.detecting) && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    {u.queueReadingFiles
                      ? "Reading files…"
                      : u.autoDetectStudyType
                        ? "Identifying file types…"
                        : "Validating study types…"}
                  </p>
                )}
                {u.isDeliverableUpload && u.hasStudyTypeMismatch && !u.autoDetectStudyType && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload blocked: fix study type mismatches (or remove those files), then click Upload again.
                  </p>
                )}
                {u.isDeliverableUpload && u.hasDetectError && !u.hasStudyTypeMismatch && !u.autoDetectStudyType && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload blocked: study type validation failed for one or more files.
                  </p>
                )}
                {u.isDeliverableUpload && u.hasFileReadError && (
                  <div className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    <p>Some files could not be read. Remove them from the queue and add them again.</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 break-all">
                      {u.fileItems.filter((item) => item.fileReadStatus === "error").map((item) => (
                        <li key={item.itemKey || item.relativePath}>
                          {item.relativePath}{item.fileReadError ? ` — ${item.fileReadError}` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {u.isBtUpload && !u.destinationReady && u.projectId.trim() && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled until Project ID is valid (e.g. 26-360050 or 26-NYS720).
                  </p>
                )}
                {u.isBtUpload && u.mixedProjectCodes && !u.btSelectedProjectCode && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Choose a project above before uploading.
                  </p>
                )}
                {u.isBtUpload && !u.mixedProjectCodes && u.filesProjectCodeMismatch?.length > 0 && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled until every selected file matches the Project ID (
                    {u.filesProjectCodeMismatch.length} mismatched file
                    {u.filesProjectCodeMismatch.length === 1 ? "" : "s"}).
                  </p>
                )}
                {u.isBtUpload &&
                  !u.mixedProjectCodes &&
                  u.filesProjectCodeMismatch?.length === 0 &&
                  u.projectIdMajorityMismatch?.hasMismatch && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled until the Project ID matches the majority project code in your selected files.
                  </p>
                )}
                {u.isBtUpload && u.filesMissingProjectCode?.length > 0 && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled until every selected file includes a project ID (NN-NNNNNN) in the filename (
                    {u.filesMissingProjectCode.length} file{u.filesMissingProjectCode.length === 1 ? "" : "s"} missing).
                  </p>
                )}
                {!u.isMetrocountUpload && !u.isTrjUpload && !u.isDeliverableUpload && u.destinationReady && u.fileItems.length > 0 && !u.generatedPlanReady && u.btFolderValid && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled until at least one file is ready to upload.
                  </p>
                )}
                {!u.isMetrocountUpload && !u.isTrjUpload && !u.isDeliverableUpload && (u.fileItems.length > 0 || u.btPrecheckProgress) && u.csvValidating && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    {u.btPrecheckProgress?.label || "Checking manual-count CSV files for corruption and data quality issues…"}
                    {u.btPrecheckProgress?.total > 0
                      ? ` (${Math.min(100, Math.round((u.btPrecheckProgress.done / u.btPrecheckProgress.total) * 100))}%)`
                      : ""}
                  </p>
                )}
                {!u.isMetrocountUpload &&
                  !u.isTrjUpload &&
                  !u.isDeliverableUpload &&
                  u.fileItems.length > 0 &&
                  !u.csvValidating &&
                  !u.csvValidationOk && (
                    <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                      Upload stays disabled until all manual-count CSV files are readable and not corrupted (empty file, binary content, or missing TIME header).
                    </p>
                  )}
                {!u.isMetrocountUpload && !u.isTrjUpload && !u.isDeliverableUpload && u.destinationReady && !u.fileItems.length && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>Select a folder to upload first.</p>
                )}
                {u.isMetrocountUpload && !u.metrocountAllPlan.tasks.length && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    {fromHomeUpload
                      ? "Enter a Project ID (or mark not applicable) for the selected files."
                      : "Select an upload group, enter a Project ID (or mark not applicable), then add .txt or .prn files."}
                  </p>
                )}
                {u.isMetrocountUpload && u.metrocountCrossGroupChecking && !u.metrocountSingleGroupMode && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Checking for duplicate files across upload groups…
                  </p>
                )}
                {u.isMetrocountUpload && u.metrocountCrossGroupDuplicates?.length > 0 && !u.metrocountSingleGroupMode && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled until duplicate files are removed from overlapping groups with the
                    same project scope.
                  </p>
                )}
                {u.isMetrocountUpload && u.metrocountBucketsMissingProjectId > 0 && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    {u.metrocountSingleGroupMode
                      ? "Enter a valid Project ID for this upload, or check Project ID not applicable."
                      : "Enter a valid Project ID for each group with files, or check Project ID not applicable."}
                  </p>
                )}
                {u.isMetrocountUpload && u.metrocountBucketsInvalidProjectId > 0 && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Fix invalid Project IDs (use <span className="font-mono">YY-XXXXXX</span> format).
                  </p>
                )}
                {u.isMetrocountUpload && u.metrocountAnyPrevalidationChecking && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled while pre-upload validation checks MetroCount file type, format, and expected compatibility.
                  </p>
                )}
                {u.isMetrocountUpload && !u.metrocountAllBucketsPrevalidationReady && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled until every upload group with files passes pre-upload validation.
                  </p>
                )}
                {u.isMetrocountUpload && u.metrocountMissingMovementCount > 0 && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled until movement is selected for all class files without bounds in the filename
                    ({u.metrocountMissingMovementCount} remaining).
                  </p>
                )}
                {u.isTrjUpload && u.loading && (
                  <div className="mt-4 space-y-1.5">
                    <div className={`flex justify-between text-xs font-medium ${u.theme.textSub}`}>
                      <span>{u.trjStatusLabel || "Uploading TRJ to Database"}</span>
                      <span className="tabular-nums text-blue-400">{Math.min(100, Math.round(u.trjProgress))}%</span>
                    </div>
                    <div
                      className={`h-2.5 rounded-full overflow-hidden ${u.d ? "bg-[#1e3052]" : "bg-slate-200"}`}
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.min(100, Math.round(u.trjProgress))}
                    >
                      <div
                        className="h-full bg-blue-500 transition-[width] duration-300 ease-out"
                        style={{ width: `${Math.min(100, u.trjProgress)}%` }}
                      />
                    </div>
                  </div>
                )}
                {uploadProgressPanel ? <div className="mt-4">{uploadProgressPanel}</div> : null}
              </div>
            )}

          </div> : null}
            </>
          ) : null}
        </section>

        {!isUnifiedAnalyticsTab && !u.loading && u.result && !u.networkInterruptionActive && (
          <section className={`rounded-2xl border p-6 space-y-4 ${u.theme.card}`}>
            <div className="flex items-center justify-between gap-3">
              {showRawPostUploadHeader ? (
                <>
                  <div className="flex min-w-0 flex-col items-start gap-1">
                    {u.isTrjUpload && String(u.projectId || "").trim() ? (
                      <span className={`text-xs font-medium ${u.theme.textMuted}`}>
                        Project ID: <span className="font-mono">{String(u.projectId).trim()}</span>
                      </span>
                    ) : null}
                    <div className="flex min-w-0 items-center gap-2">
                      <div className="h-2 w-2 shrink-0 rounded-full bg-blue-500" />
                      <h2 className={`truncate text-lg font-bold ${u.theme.text}`}>
                        {u.selectedUploadType.label}
                      </h2>
                      {u.isTrjUpload ? (
                        <button
                          type="button"
                          onClick={openAlgReportActions}
                          className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors sm:text-sm ${
                            u.d
                              ? "border-blue-500/50 bg-blue-500/10 text-blue-300 hover:bg-blue-500/20"
                              : "border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100"
                          }`}
                        >
                          ALG Report
                        </button>
                      ) : null}
                      {u.isTrjUpload && u.algReportSavedResult?.found ? (
                        <>
                          <AlgAllFlowButton projectId={u.projectId} ready d={u.d} />
                          <ModifiedReportButton
                            d={u.d}
                            projectId={u.projectId}
                            locationIds={u.locationIds}
                            analyticsRows={trjAnalyticsRows}
                            validationResult={u.dbValidationResult}
                            analyticsLoading={u.dbAnalyticsLoading}
                            analyticsSource={trjAnalyticsSource}
                            savedAlgLocations={u.algReportSavedResult?.locations || []}
                          />
                        </>
                      ) : null}
                    </div>
                  </div>
                  <BackToUploadButton
                    onClick={u.isTrjUpload ? (onReturnToTrjCloud || onReturnHome) : onReturnHome}
                    label={u.isTrjUpload ? "Back to TRJ cloud upload" : "Back to Upload"}
                  />
                </>
              ) : (
                <h3 className={`text-sm font-bold uppercase tracking-wider ${u.theme.text}`}>Result</h3>
              )}
            </div>
            {!u.isBtUpload && !u.isTrjUpload && !u.isMetrocountUpload && u.folderSummary && !u.postUploadMinimalUi && (
              <p className={`text-xs leading-relaxed ${u.theme.textMuted}`}>
                Your selection was <strong className={u.theme.text}>{u.folderSummary.totalFiles}</strong> file
                {u.folderSummary.totalFiles === 1 ? "" : "s"}
                {u.folderSummary.nestedCount > 0
                  ? ` across ${u.folderSummary.nestedCount} subfolder path(s).`
                  : " with no nested subfolders."}
              </p>
            )}

            {u.isDeliverableUpload && u.result?.registered?.length > 0 && (
              <div className={`rounded-xl border p-4 ${u.theme.success}`}>
                <p className="text-xs font-semibold uppercase tracking-wider mb-3">
                  {u.result.registered.length === 1
                    ? "Uploaded successfully"
                    : `${u.result.registered.length} file(s) uploaded`}
                </p>
                <ul className="space-y-2 text-sm">
                  {u.result.registered.map((row) => (
                    <li
                      key={row.ingest_id || row.uploaded_filename}
                      className={`rounded-lg border px-3 py-2 ${u.theme.cardInner}`}
                    >
                      <p className={`font-mono text-xs break-all ${u.theme.text}`}>{row.uploaded_filename}</p>
                      {(row.project_code || row.location_index) ? (
                        <p className={`mt-1 text-xs ${u.theme.textSub}`}>
                          {row.project_code ? `Project ID ${row.project_code}` : null}
                          {row.project_code && row.location_index ? " · " : null}
                          {row.location_index ? `Location ID ${row.location_index}` : null}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {u.isDeliverableUpload && u.result?.duplicateSkipped?.length > 0 && (
              <div className={`rounded-xl border p-4 ${u.theme.warning}`}>
                <p className="text-xs font-semibold uppercase tracking-wider mb-3">
                  Skipped — already in database
                </p>
                <ul className="space-y-2 text-sm max-h-64 overflow-y-auto">
                  {u.result.duplicateSkipped.map((row) => (
                    <li
                      key={row.uploaded_filename}
                      className={`rounded-lg border px-3 py-2 ${u.theme.cardInner}`}
                    >
                      <p className={`font-mono text-xs break-all ${u.theme.text}`}>{row.uploaded_filename}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {u.isDeliverableUpload && u.result?.parseErrors?.length > 0 && (
              <div className={`rounded-xl border p-4 ${u.theme.errBox}`}>
                <p className="text-xs font-semibold uppercase tracking-wider mb-3">
                  {u.result.parseErrors.every((row) =>
                    String(row.error || "").toLowerCase().includes("no parser")
                  )
                    ? (u.result.parseErrors.length === 1 ? "Unknown template" : "Unknown templates")
                    : (u.result.parseErrors.length === 1 ? "File not saved" : "Files not saved")}
                </p>
                <ul className="space-y-3 text-sm">
                  {groupDeliverableParseErrors(u.result.parseErrors).map((group) => (
                    <li key={group.message}>
                      {group.files.length > 1 ? (
                        <>
                          <p className="leading-relaxed">{group.message}</p>
                          <ul className="mt-2 space-y-1">
                            {group.files.map((name, index) => (
                              <li key={`${name}-${index}`} className="font-mono text-xs break-all">
                                {name}
                              </li>
                            ))}
                          </ul>
                        </>
                      ) : (
                        <>
                          {group.files[0] ? (
                            <>
                              <span className="font-mono break-all">{group.files[0]}</span>
                              {": "}
                            </>
                          ) : null}
                          {group.message}
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {u.isBtUpload ? (
              <div className="space-y-3">
                <SegmentedTabs
                  tabs={buildBtResultTabs({ showAnalytics: u.showBtAnalyticsTab })}
                  activeId={btResultTab}
                  onChange={onBtResultTabChange}
                  d={u.d}
                />
                {u.showBtAnalyticsTab ? (
                  <div className={btResultTab === "analytics" ? "" : "hidden"} aria-hidden={btResultTab !== "analytics"}>
                    <BtDataVisualPanel
                      projectId={u.projectId}
                      destinationPrefix={u.destinationPrefix}
                      result={u.dataVisualResult}
                      loading={u.dataVisualLoading}
                      loadingPercent={u.dataVisualLoadingPercent}
                      error={u.dataVisualError}
                      onRecheck={u.onRefreshDataVisual}
                      dbValidationLoading={u.dbValidationLoading}
                      dbValidationResult={u.dbValidationResult}
                      dbValidationError={u.dbValidationError}
                      dbValidationIssueCount={u.dbValidationIssueCount}
                      onRecheckDbValidation={u.onRecheckDbValidation}
                      onEnsureDbValidation={u.ensureDbValidation}
                      theme={u.theme}
                      d={u.d}
                      active={btResultTab === "analytics"}
                    />
                  </div>
                ) : null}
                {btResultTab === "results" || !u.showBtAnalyticsTab ? (
                  <div className="space-y-4">
                    {u.result?.uploaded?.length > 0 ? (
                      <div className={`rounded-xl border p-4 ${u.theme.success}`}>
                        <p className="text-xs font-semibold uppercase tracking-wider mb-3">
                          Uploaded file types
                        </p>
                        <UploadedFilesByType
                          groups={u.uploadedByExtension}
                          pickedFolderLabel={u.folderLabel}
                          theme={u.theme}
                          d={u.d}
                        />
                      </div>
                    ) : null}
                    {(u.result?.errorItems?.length ?? 0) > 0 ? (
                      <div className={`rounded-xl border p-4 ${u.theme.errBox}`}>
                        <p className="text-xs font-semibold uppercase tracking-wider mb-1">Could not upload</p>
                        <p className={`text-xs mb-3 leading-relaxed ${u.theme.textSub}`}>
                          These files did not finish. You can try again without re-selecting the folder.
                        </p>
                        <ul className="space-y-3 max-h-64 overflow-y-auto">
                          {u.result.errorItems.map((item, i) => (
                            <li
                              key={`${item.path}-${i}`}
                              className={`rounded-lg border px-3 py-2.5 ${
                                u.d ? "border-red-900/40 bg-[#0a1525]/40" : "border-red-200/80 bg-white/50"
                              }`}
                            >
                              <p className={`font-mono text-[11px] break-all mb-1 ${u.theme.textMuted}`}>{item.path}</p>
                              <p className={`text-sm leading-snug ${u.theme.text}`}>{item.summary}</p>
                              {item.technical ? (
                                <details className={`mt-2 text-xs ${u.theme.textMuted}`}>
                                  <summary className="cursor-pointer font-semibold text-blue-400 hover:underline">
                                    Details
                                  </summary>
                                  <pre
                                    className={`mt-1.5 whitespace-pre-wrap break-all rounded border p-2 font-mono text-[11px] ${
                                      u.d ? "border-[#1e3052] bg-[#070d1a]" : "border-slate-200 bg-slate-100"
                                    }`}
                                  >
                                    {item.technical}
                                  </pre>
                                </details>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                        {u.retryQueue.length > 0 ? (
                          <button
                            type="button"
                            disabled={!u.canRetryFailed}
                            onClick={u.onRetryFailed}
                            className={`mt-4 inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold shadow-sm transition-all duration-200 ${
                              u.canRetryFailed ? u.theme.btn : u.theme.btnDisabled
                            }`}
                          >
                            {u.loading ? (
                              <>
                                <Spinner size={15} />
                                Retrying…
                              </>
                            ) : (
                              `Retry failed files (${u.retryQueue.length})`
                            )}
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}

            {u.isTrjUpload ? (
              <div className="space-y-3">
                <SegmentedTabs
                  tabs={[
                    { id: "results", label: "File Results" },
                    {
                      id: "analytics",
                      label: "Analytics",
                      disabled: !showTrjAnalytics,
                    },
                  ]}
                  activeId={trjResultTab}
                  onChange={setTrjResultTab}
                  d={u.d}
                />

                {trjResultTab === "results" || !showTrjAnalytics ? (
                  <div className="space-y-4">
                    {u.result?.ingest_summary ? (
                      <div className={`rounded-xl border p-4 ${u.theme.success}`}>
                        <p className="text-xs font-semibold uppercase tracking-wider mb-3">TRJ DATABASE STATUS</p>
                        <p className={`text-sm ${u.theme.text}`}>{u.result.ingest_summary.message}</p>
                        <p className={`mt-2 text-sm ${u.theme.textSub}`}>
                          {u.result.ingest_summary.trj_file_count || 0} TRJ file(s) uploaded,{" "}
                          {u.result.ingest_summary.trajectory_count || 0} trajectory row(s).
                          {(u.result.ingest_summary.skipped_file_count || 0) > 0
                            ? ` ${u.result.ingest_summary.skipped_file_count} file(s) skipped.`
                            : null}
                        </p>
                        {TRJ_INGEST_TIMINGS_ENABLED && u.result.ingest_summary.timings ? (
                          <div className={`mt-3 grid gap-2 text-xs sm:grid-cols-4 ${u.theme.textSub}`}>
                            <div>
                              <span className="font-semibold uppercase tracking-wider">Elapsed</span>{" "}
                              {formatDurationMs(u.result.ingest_summary.timings.wall_ms)}
                            </div>
                            <div>
                              <span className="font-semibold uppercase tracking-wider">Read Work</span>{" "}
                              {formatDurationMs(u.result.ingest_summary.timings.read_ms)}
                            </div>
                            <div>
                              <span className="font-semibold uppercase tracking-wider">Parse Work</span>{" "}
                              {formatDurationMs(u.result.ingest_summary.timings.parse_ms)}
                            </div>
                            <div>
                              <span className="font-semibold uppercase tracking-wider">DB Work</span>{" "}
                              {formatDurationMs(u.result.ingest_summary.timings.write_db_ms)}
                            </div>
                          </div>
                        ) : null}
                        {(u.result.ingest_summary.skipped_objects || []).length > 0 ? (
                          <details className={`mt-3 text-xs ${u.theme.textSub}`}>
                            <summary className="cursor-pointer font-semibold hover:underline">
                              Skipped / corrupted TRJ files ({u.result.ingest_summary.skipped_objects.length})
                            </summary>
                            <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto font-mono">
                              {u.result.ingest_summary.skipped_objects.map((item, index) => (
                                <li key={`${item}-${index}`} className="break-all">
                                  {item}
                                </li>
                              ))}
                            </ul>
                          </details>
                        ) : null}
                      </div>
                    ) : null}
                    {u.showDbValidationTab ? (
                      <TrjDbValidationPanel
                        result={u.dbValidationResult}
                        loading={u.dbValidationLoading}
                        error={u.dbValidationError}
                        onRecheck={u.onRecheckDbValidation}
                        theme={u.theme}
                        d={u.d}
                      />
                    ) : null}
                  </div>
                ) : u.dbAnalyticsError ? (
                  <div className={`rounded-xl border p-4 text-sm ${u.theme.error}`}>
                    {u.dbAnalyticsError}
                  </div>
                ) : (
                  <TrjAnalytics
                    analyticsRows={trjAnalyticsRows}
                    d={u.d}
                    validationResult={u.dbValidationResult}
                    analyticsLoading={u.dbAnalyticsLoading}
                    showLocationFilter
                    locationIds={u.locationIds}
                    analyticsSource={trjAnalyticsSource}
                  />
                )}
              </div>
            ) : null}

            {u.isTrjUpload && algReportActionOpen ? (
              <AlgReportActionModal
                d={u.d}
                theme={u.theme}
                onClose={() => setAlgReportActionOpen(false)}
                onUpload={openAlgReportUpload}
                onView={openSavedAlgReport}
                viewDisabled={u.algReportSavedLoading || !u.algReportSavedResult?.found}
                viewLoading={u.algReportSavedLoading}
                viewError={algReportSavedErrorMessage}
              />
            ) : null}

            {u.isTrjUpload && algReportModalOpen ? (
              <AlgReportModal
                d={u.d}
                theme={u.theme}
                projectId={u.projectId}
                locationIds={typedAlgIds}
                locationIdsEdited={u.locationIdsEdited}
                onClose={() => setAlgReportModalOpen(false)}
                onFilesSelected={handleAlgReportFilesSelected}
              />
            ) : null}

            {u.isMetrocountUpload && metrocountResultRows.length > 0 && (
              <McFileResultsErrorBoundary d={u.d}>
                {(() => {
              const analyticsRows = metrocountResultRows.filter(
                (r) => !r.isFailed && Array.isArray(r.rows) && r.rows.length > 0
              );
              const showAnalytics = METROCOUNT_ANALYTICS_ENABLED && analyticsRows.length > 0;
              return (
                <div className="space-y-3">
                  {uploadProgressPanel ? (
                    <div className={`rounded-xl border px-4 py-3 ${u.theme.cardInner}`}>
                      {uploadProgressPanel}
                    </div>
                  ) : null}
                  {/* Results / Analytics tab selector */}
                  <SegmentedTabs
                        tabs={[
                          { id: "results", label: "File Results" },
                          {
                            id: "analytics",
                            label: "Analytics",
                            disabled: !showAnalytics,
                          },
                        ]}
                        activeId={mcResultTab}
                        onChange={setMcResultTab}
                        d={u.d}
                      />
                      {/* ── Results tab ─────────────────────────────────────── */}
                      {mcResultTab === "results" && (
                        <div className="space-y-3">
                          {/* Summary bar */}
                          <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 ${u.theme.cardInner}`}>
                            <div className="flex items-center gap-2">
                              <span className={`text-xs font-bold uppercase tracking-wider ${u.theme.text}`}>
                                File Results
                              </span>
                              <span className={`text-[11px] rounded-full border px-2 py-0.5 ${u.theme.textMuted}`}>
                                {metrocountResultRows.length} file{metrocountResultRows.length === 1 ? "" : "s"}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              {u.retryQueue.length > 0 ? (
                                <button
                                  type="button"
                                  disabled={!u.canRetryFailed}
                                  onClick={u.onRetryFailed}
                                  className={`inline-flex items-center justify-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold shadow-sm transition-all duration-200 ${
                                    u.canRetryFailed ? u.theme.btn : u.theme.btnDisabled
                                  }`}
                                >
                                  {u.loading ? (
                                    <>
                                      <Spinner size={14} />
                                      Re-uploading…
                                    </>
                                  ) : (
                                    `Re-upload failed (${u.retryQueue.length})`
                                  )}
                                </button>
                              ) : null}
                              {(() => {
                                const hasQualityIssues = (resultRow) => (metrocountQualityById.get(resultRow.id)?.totalIssues || 0) > 0;
                                const failed = metrocountResultRows.filter((r) => r.isFailed).length;
                                const withWarnings = metrocountResultRows.filter(
                                  (r) => !r.isFailed && (
                                    r.validation?.status === "warning"
                                    || r.validation?.status === "error"
                                    || hasQualityIssues(r)
                                  ),
                                ).length;
                                const passed = metrocountResultRows.filter(
                                  (r) => !r.isFailed && r.validation?.status === "pass" && !hasQualityIssues(r),
                                ).length;
                                return (
                                  <>
                                    {passed > 0 && (
                                      <span className={`text-[11px] font-semibold rounded-full border px-2.5 py-0.5 ${u.d ? "border-emerald-600/50 text-emerald-300 bg-emerald-950/30" : "border-emerald-300 text-emerald-700 bg-emerald-50"}`}>
                                        {passed} passed
                                      </span>
                                    )}
                                    {withWarnings > 0 && (
                                      <span className={`text-[11px] font-semibold rounded-full border px-2.5 py-0.5 ${u.d ? "border-amber-600/50 text-amber-300 bg-amber-950/30" : "border-amber-300 text-amber-700 bg-amber-50"}`}>
                                        {withWarnings} warning{withWarnings === 1 ? "" : "s"}
                                      </span>
                                    )}
                                    {failed > 0 && (
                                      <span className={`text-[11px] font-semibold rounded-full border px-2.5 py-0.5 ${u.d ? "border-red-600/50 text-red-300 bg-red-950/30" : "border-red-300 text-red-700 bg-red-50"}`}>
                                        {failed} error{failed === 1 ? "" : "s"}
                                      </span>
                                    )}
                                  </>
                                );
                              })()}
                            </div>
                          </div>

                          {/* Per-file cards — scrollable panel */}
                      <div className={`space-y-4 mc-results-scroll ${u.d ? "mc-results-scroll--dark" : "mc-results-scroll--light"}`}>
                        {metrocountResultRows.map((row) => {
                          const qualitySections = metrocountQualitySections(metrocountQualityById.get(row.id));
                          const qualityIssueCount = metrocountQualityById.get(row.id)?.totalIssues
                            || qualitySections.reduce((sum, section) => sum + section.count, 0);
                          const hasQualityIssues = qualityIssueCount > 0;
                          const hasValidationIssue = row.validation?.status === "warning"
                            || row.validation?.status === "error"
                            || hasQualityIssues;
                          const validationBadge = hasQualityIssues
                            ? `${qualityIssueCount.toLocaleString()} issue${qualityIssueCount === 1 ? "" : "s"}`
                            : row.validation?.label;
                          return (
                          <div
                            key={row.id}
                            className={`rounded-2xl border overflow-hidden ${
                              row.isFailed
                                ? u.d ? "border-red-800/50" : "border-red-200"
                                : row.isDuplicateSkipped
                                  ? u.d ? "border-amber-700/40" : "border-amber-300"
                                  : hasValidationIssue
                                    ? u.d ? "border-amber-700/40" : "border-amber-200"
                                    : u.d ? "border-emerald-800/40" : "border-emerald-200"
                            }`}
                          >
                            {/* Card header strip */}
                            <div
                              className={`flex flex-wrap items-center gap-2 px-4 py-3 ${
                                row.isFailed
                                  ? u.d ? "bg-red-950/40" : "bg-red-50"
                                  : row.isDuplicateSkipped
                                    ? u.d ? "bg-amber-950/30" : "bg-amber-50"
                                    : hasValidationIssue
                                      ? u.d ? "bg-amber-950/30" : "bg-amber-50"
                                      : u.d ? "bg-emerald-950/30" : "bg-emerald-50"
                              }`}
                            >
                              <div
                                className={`flex-shrink-0 h-2 w-2 rounded-full mt-0.5 ${
                                  row.isFailed
                                    ? "bg-red-500"
                                    : row.isDuplicateSkipped || hasValidationIssue
                                      ? "bg-amber-500"
                                      : "bg-emerald-500"
                                }`}
                              />
                              <div className="min-w-0 flex-1">
                                <p className={`font-mono text-xs font-semibold break-all ${u.theme.text}`}>
                                  {row.fileName}
                                </p>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 flex-shrink-0">
                                <span className={`text-[10px] px-2 py-0.5 rounded-full border ${u.theme.textMuted} ${u.d ? "border-white/10 bg-white/5" : "border-slate-200 bg-white/70"}`}>
                                  {row.sourceFormat}
                                </span>
                                <span className={`text-[10px] px-2 py-0.5 rounded-full border ${u.theme.textMuted} ${u.d ? "border-white/10 bg-white/5" : "border-slate-200 bg-white/70"}`}>
                                  {row.kind}
                                </span>
                                <span
                                  className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${
                                    row.isFailed
                                      ? u.d ? "border-red-500/60 bg-red-900/30 text-red-200" : "border-red-300 bg-red-100 text-red-800"
                                      : row.isDuplicateSkipped
                                        ? u.d ? "border-amber-500/60 bg-amber-900/30 text-amber-200" : "border-amber-300 bg-amber-100 text-amber-800"
                                        : row.isNotSaved
                                          ? hasValidationIssue
                                            ? u.d ? "border-amber-500/60 bg-amber-900/30 text-amber-200" : "border-amber-300 bg-amber-100 text-amber-800"
                                            : u.d ? "border-orange-500/60 bg-orange-900/30 text-orange-200" : "border-orange-300 bg-orange-100 text-orange-800"
                                          : u.d ? "border-emerald-600/50 bg-emerald-900/30 text-emerald-200" : "border-emerald-300 bg-emerald-100 text-emerald-800"
                                  }`}
                                >
                                  {row.status}
                                </span>
                                {!row.isFailed && validationBadge ? (
                                  <span
                                    className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${
                                      hasQualityIssues
                                        ? u.d ? "border-red-700/40 bg-red-500/15 text-red-300" : "border-red-200 bg-red-50 text-red-700"
                                        : hasValidationIssue
                                          ? u.d ? "border-amber-500/60 bg-amber-900/30 text-amber-200" : "border-amber-300 bg-amber-100 text-amber-800"
                                          : u.d ? "border-emerald-600/50 bg-emerald-900/30 text-emerald-200" : "border-emerald-300 bg-emerald-100 text-emerald-800"
                                    }`}
                                  >
                                    {validationBadge}
                                  </span>
                                ) : null}
                              </div>
                            </div>

                            {row.isFailed ? (
                              <div className={`px-4 py-4 space-y-3 ${u.d ? "bg-[#070d1a]/60" : "bg-white/80"}`}>
                                <p className={`text-sm leading-relaxed ${u.d ? "text-red-200" : "text-red-800"}`}>
                                  {row.error}
                                </p>
                                {u.canRetryFailed && u.retryQueue.some((item) => String(item.fileName || item.file?.name || "").toLowerCase() === String(row.fileName || "").toLowerCase()) ? (
                                  <p className={`text-xs ${u.d ? "text-amber-200" : "text-amber-700"}`}>
                                    This file can be retried using the button below.
                                  </p>
                                ) : null}
                                {row.technical ? (
                                  <details className={`text-xs ${u.theme.textMuted}`}>
                                    <summary className="cursor-pointer select-none font-semibold text-blue-400 hover:underline">
                                      Technical details
                                    </summary>
                                    <pre
                                      className={`mt-2 whitespace-pre-wrap break-all rounded-lg border p-3 font-mono text-[11px] leading-relaxed ${
                                        u.d ? "border-[#1e3052] bg-[#04080f]" : "border-slate-200 bg-slate-50"
                                      }`}
                                    >
                                      {row.technical}
                                    </pre>
                                  </details>
                                ) : null}
                              </div>
                            ) : row.isDuplicateSkipped ? (
                              <div className={`px-4 py-3 ${u.d ? "bg-amber-950/25" : "bg-amber-50/70"}`}>
                                <p className={`text-xs leading-relaxed ${u.d ? "text-amber-200" : "text-amber-800"}`}>
                                  This file has already been uploaded and its data is already present in the system. No new rows were inserted.
                                  {row.existing_trans_id && (
                                    <span className={`ml-1 font-mono ${u.d ? "text-amber-300" : "text-amber-700"}`}>
                                      (Existing transaction: {row.existing_trans_id})
                                    </span>
                                  )}
                                </p>
                              </div>
                            ) : row.validation ? (
                              <div className={`px-4 py-4 space-y-4 ${u.d ? "bg-[#070d1a]/40" : "bg-white/70"}`}>
                                {row.validation.displaySections?.length > 0 || qualitySections.length > 0 ? (
                                  <div className="space-y-3">
                                      {row.validation.displaySections?.map((section) => (
                                        <div
                                          key={`${row.id}-${section.key}`}
                                          className={`rounded-lg border px-3 py-2 ${u.d ? "bg-slate-800/30 border-slate-700/50" : "bg-slate-50 border-slate-200"}`}
                                        >
                                          <div className="flex items-center justify-between gap-2 mb-1.5">
                                            <span className={`text-xs font-semibold ${u.theme.text}`}>
                                              {section.title}
                                            </span>
                                            {section.count > 0 ? (
                                              <span className={`shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded border ${u.d ? "bg-red-500/15 text-red-300 border-red-700/40" : "bg-red-50 text-red-700 border-red-200"}`}>
                                                {section.count.toLocaleString()} issue{section.count === 1 ? "" : "s"}
                                              </span>
                                            ) : null}
                                          </div>
                                          {(section.items || []).length > 0 ? (
                                            <ul className="space-y-0.5">
                                              {(section.items || []).map((item, idx) => (
                                                <li key={idx} className={`text-xs font-mono break-all ${u.d ? "text-slate-300" : "text-slate-700"}`}>
                                                  {item}
                                                </li>
                                              ))}
                                            </ul>
                                          ) : section.summary ? (
                                            <p className={`text-xs leading-relaxed ${u.d ? "text-slate-300" : "text-slate-700"}`}>
                                              {section.summary}
                                            </p>
                                          ) : null}
                                        </div>
                                      ))}
                                      {qualitySections.map((section) => (
                                        <div
                                          key={`${row.id}-quality-${section.key}`}
                                          className={`rounded-lg border px-3 py-2 ${u.d ? "bg-slate-800/30 border-slate-700/50" : "bg-slate-50 border-slate-200"}`}
                                        >
                                          <div className="flex items-center justify-between gap-2 mb-1.5">
                                            <span className={`text-xs font-semibold ${u.theme.text}`}>
                                              {section.title}
                                            </span>
                                            <span className={`shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded border ${u.d ? "bg-red-500/15 text-red-300 border-red-700/40" : "bg-red-50 text-red-700 border-red-200"}`}>
                                              {section.count.toLocaleString()} issue{section.count === 1 ? "" : "s"}
                                            </span>
                                          </div>
                                          {section.items.length > 0 ? (
                                            <ul className="space-y-0.5">
                                              {section.items.map((item, idx) => (
                                                <li key={idx} className={`text-xs font-mono break-all ${u.d ? "text-slate-300" : "text-slate-700"}`}>
                                                  {item}
                                                </li>
                                              ))}
                                            </ul>
                                          ) : null}
                                        </div>
                                      ))}
                                    </div>
                                ) : (
                                  <div className={`flex items-center gap-2 rounded-xl border px-4 py-3 ${u.d ? "border-emerald-800/30 bg-emerald-950/20" : "border-emerald-200 bg-emerald-50"}`}>
                                    <span className="text-emerald-500 text-sm">✓</span>
                                    <p className={`text-xs ${u.d ? "text-emerald-300" : "text-emerald-700"}`}>
                                      No issues detected — all checks passed.
                                    </p>
                                  </div>
                                )}
                              </div>
                            ) : null}
                          </div>
                          );
                        })}
                      </div>

                    </div>
                  )}

                      {/* ── Analytics tab ──────────────────────────────────── */}
                      {showAnalytics && mcResultTab === "analytics" && (
                        <McAnalytics analyticsRows={analyticsRows} d={u.d} />
                      )}
                </div>
              );
                })()}
              </McFileResultsErrorBoundary>
            )}

            {!u.isBtUpload && !u.isTrjUpload && !u.isMetrocountUpload && u.result?.skipped?.length > 0 && (
              <div className={`rounded-xl border p-4 ${u.theme.warning}`}>
                <p className="text-xs font-semibold uppercase tracking-wider mb-2">Skipped (validation)</p>
                <ul className="text-xs space-y-1 max-h-40 overflow-y-auto">
                  {u.result.skipped.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </div>
            )}

            {(u.result?.errorItems?.length ?? 0) > 0 && !u.isBtUpload && !u.isMetrocountUpload && (
              <div className={`rounded-xl border p-4 ${u.theme.errBox}`}>
                <p className="text-xs font-semibold uppercase tracking-wider mb-1">Could not upload</p>
                <p className={`text-xs mb-3 leading-relaxed ${u.theme.textSub}`}>
                  These files did not finish. You can try again without re-selecting the folder.
                </p>
                <ul className="space-y-3 max-h-64 overflow-y-auto">
                  {u.result.errorItems.map((item, i) => (
                    <li
                      key={`${item.path}-${i}`}
                      className={`rounded-lg border px-3 py-2.5 ${
                        u.d ? "border-red-900/40 bg-[#0a1525]/40" : "border-red-200/80 bg-white/50"
                      }`}
                    >
                      <p className={`font-mono text-[11px] break-all mb-1 ${u.theme.textMuted}`}>{item.path}</p>
                      <p className={`text-sm leading-snug ${u.theme.text}`}>{item.summary}</p>
                      {item.technical ? (
                        <details className={`mt-2 text-xs ${u.theme.textMuted}`}>
                          <summary className="cursor-pointer font-semibold text-blue-400 hover:underline">
                            Details
                          </summary>
                          <pre
                            className={`mt-1.5 whitespace-pre-wrap break-all rounded border p-2 font-mono text-[11px] ${
                              u.d ? "border-[#1e3052] bg-[#070d1a]" : "border-slate-200 bg-slate-100"
                            }`}
                          >
                            {item.technical}
                          </pre>
                        </details>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {u.retryQueue.length > 0 ? (
                  <button
                    type="button"
                    disabled={!u.canRetryFailed}
                    onClick={u.onRetryFailed}
                    className={`mt-4 inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold shadow-sm transition-all duration-200 ${
                      u.canRetryFailed ? u.theme.btn : u.theme.btnDisabled
                    }`}
                  >
                    {u.loading ? (
                      <>
                        <Spinner size={15} />
                        Retrying…
                      </>
                    ) : (
                      `Retry failed files (${u.retryQueue.length})`
                    )}
                  </button>
                ) : null}
              </div>
            )}
          </section>
        )}
    </>
  );
}
