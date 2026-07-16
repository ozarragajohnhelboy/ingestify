import { Fragment, useEffect, useMemo, useState } from "react";
import { BtDbValidationPanel, BtDbValidationTab } from "./components/BtDbValidation.jsx";
import { BtDataVisualPanel, BtDataVisualTab } from "./components/BtDataVisual.jsx";
import { BtUploadReviewModal } from "./components/BtUploadReviewModal.jsx";
import { BT_GCS_APPEND_ON_REUPLOAD } from "./lib/featureFlags.js";
import McUploadProgressPanel from "./components/McUploadProgressPanel.jsx";
import { ReloadConfirmModal } from "./components/ReloadConfirmModal.jsx";
import { AuthCredentialsModal } from "./components/AuthCredentialsModal.jsx";
import { ConfirmUploadModal } from "./components/ConfirmUploadModal.jsx";
import { MetrocountExistingModal } from "./components/MetrocountExistingModal.jsx";
import { Spinner } from "./components/icons.jsx";
import McAnalytics from "./components/McAnalytics.jsx";
import TrjAnalytics from "./components/TrjAnalytics.jsx";
import UnifiedAnalyticsDashboard from "./components/UnifiedAnalyticsDashboard.jsx";
import SegmentedTabs from "./components/SegmentedTabs.jsx";
import HomeUploadPage from "./components/HomeUploadPage.jsx";
import AppToolsSideNav from "./components/AppToolsSideNav.jsx";
import { ReturnHomeConfirmModal } from "./components/ReturnHomeConfirmModal.jsx";
import { BtAppFileSidebarProvider } from "./components/BtAppFileSidebar.jsx";
import { TrjDbValidationPanel } from "./components/TrjDbValidation.jsx";
import { UploadedFilesByType } from "./components/UploadedFilesByType.jsx";
import { useTrjUpload } from "./hooks/TRJupload.js";
import { useDeliverableUpload } from "./hooks/useDeliverableUpload.js";
import { useBtUpload } from "./hooks/useBtUpload.js";
import { useReloadGuard } from "./hooks/useReloadGuard.js";
import {
  DATA_ANALYTICS_EXPLORER_ENABLED,
  DELIVERABLE_UPLOAD_ENABLED,
  METROCOUNT_ANALYTICS_ENABLED,
  SIDEBAR_NAV_RETAIN_PAGE_ENABLED,
  getEnabledSidebarNavTabs,
  isSidebarNavTabEnabled,
  TRJ_ANALYTICS_ENABLED,
  TRJ_INGEST_TIMINGS_ENABLED,
} from "./lib/featureFlags.js";
import {
  UPLOAD_TABS,
  isMetrocountLocationOnlyGroup,
  metrocountProjectDisplayLabel,
} from "./lib/uploadConstants.js";
import { extractMcLocIndexFromFilename } from "./components/mcAnalytics/utils.js";
import {
  parseProjectInput,
  isTrjIdInput,
  sanitizeProjectIdInput,
  sanitizeTrjIdInput,
} from "./lib/uploadClassification.js";
import { buildTrjAnalyticsRows } from "./lib/trjAnalyticsRows.js";
import { computeMetrocountPlan } from "./hooks/metrocountUpload.js";
import { ensureValidAuth, fetchAdUser } from "./api/ad.js";
import { useAuthRefresh } from "./hooks/useAuthRefresh.js";
import { fetchAppInfo } from "./api/ops.js";
import { HOME_UPLOAD_TARGET, inferHomeProjectId } from "./lib/homeUploadRouter.js";
import appPackage from "../package.json";

/** Centered app column — width locked to closed-nav size; mx-auto keeps even side margins beside the current nav. */
const APP_SHELL = "mx-auto max-w-[1500px] min-w-[min(100%,320px)] px-4 sm:px-6";
const APP_SHELL_STYLE = {
  width:
    "min(1500px, calc((100vw - var(--bt-tools-nav-rail, 0px) - var(--bt-file-sidebar-w, 0px)) * 0.75))",
};
/** Drop / pick area — taller min height so the box is not overly flat at wide widths. */
const PICK_AREA_CLASS =
  "w-full rounded-2xl border-2 border-dashed min-h-[260px] sm:min-h-[286px] flex flex-col items-center justify-center gap-2 px-5 py-10 text-center transition-colors cursor-pointer";
const APP_VERSION = appPackage.version || "unknown";
function formatDurationMs(value) {
  const ms = Number(value) || 0;
  if (ms < 1000) return `${ms} ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 2 : 1)} s`;
  const minutes = Math.floor(seconds / 60);
  const remaining = seconds - minutes * 60;
  return `${minutes}m ${remaining.toFixed(1)}s`;
}

function TrjProcessConfirmModal({ projectId, locationId, locationIds = [], onConfirm, onCancel, d, theme }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4"
      style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(3px)" }}
      onClick={onCancel}
    >
      <div
        className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl space-y-4 ${theme.card}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-2">
          <h2 className={`text-base font-bold ${theme.text}`}>Confirm TRJ details</h2>
          <p className={`text-sm leading-relaxed ${theme.textSub}`}>
            Are you sure these are the correct values for these records?
          </p>
        </div>
        <div className={`space-y-3 rounded-xl border p-4 ${theme.cardInner}`}>
          <div>
            <p className={`text-[11px] font-semibold uppercase tracking-wider ${theme.textMuted}`}>Project ID</p>
            <p className={`mt-1 font-mono text-sm font-semibold break-all ${theme.text}`}>{projectId}</p>
          </div>
          <div>
            <p className={`text-[11px] font-semibold uppercase tracking-wider ${theme.textMuted}`}>
              Location / Custom ID
            </p>
            {locationIds.length > 1 ? (
              <div className="mt-1 space-y-1">
                {locationIds.map((value, zoneIndex) => (
                  <p key={`confirm-zone-${zoneIndex}`} className={`font-mono text-sm font-semibold break-all ${theme.text}`}>
                    Zone {zoneIndex}: {value}
                  </p>
                ))}
              </div>
            ) : (
              <p className={`mt-1 font-mono text-sm font-semibold break-all ${theme.text}`}>{locationId}</p>
            )}
          </div>
        </div>
        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={onCancel}
            className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all duration-150 ${
              d
                ? "border-[#1e3052] text-slate-300 hover:border-blue-500/60"
                : "border-slate-300 text-slate-600 hover:border-slate-400"
            }`}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 ${theme.btn}`}
          >
            Process
          </button>
        </div>
      </div>
    </div>
  );
}

function TrjCancelConfirmModal({ onConfirm, onCancel, d, theme }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4"
      style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(3px)" }}
      onClick={onCancel}
    >
      <div
        className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl space-y-4 ${theme.card}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-2">
          <h2 className={`text-base font-bold ${theme.text}`}>Cancel TRJ processing?</h2>
          <p className={`text-sm leading-relaxed ${theme.textSub}`}>
            This will stop the current TRJ processing run.
          </p>
        </div>
        <div className={`rounded-xl border p-4 text-sm leading-relaxed ${theme.cardInner} ${theme.textSub}`}>
          Files already committed in completed batches will stay in the system. The current unfinished batch will stop.
        </div>
        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={onCancel}
            className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all duration-150 ${
              d
                ? "border-[#1e3052] text-slate-300 hover:border-blue-500/60"
                : "border-slate-300 text-slate-600 hover:border-slate-400"
            }`}
          >
            Keep Processing
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 ${
              d ? "bg-red-500 text-white hover:bg-red-400" : "bg-red-600 text-white hover:bg-red-700"
            }`}
          >
            Cancel Processing
          </button>
        </div>
      </div>
    </div>
  );
}

function DeliverableDuplicateConfirmModal({ files, onConfirm, onCancel, d, theme }) {
  const count = Array.isArray(files) ? files.length : 0;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4"
      style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(3px)" }}
      onClick={onCancel}
    >
      <div
        className={`w-full max-w-lg rounded-2xl border p-6 shadow-2xl space-y-4 ${theme.card}`}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className={`text-base font-bold ${theme.text}`}>Previously uploaded files detected</h2>
        <p className={`text-sm leading-relaxed ${theme.textSub}`}>
          The following {count} file{count === 1 ? "" : "s"} in this upload batch match earlier uploads. Confirm to upload them again as new entries.
        </p>
        <ul className={`max-h-52 overflow-y-auto space-y-1 text-xs rounded-lg border p-3 ${theme.cardInner}`}>
          {files.map((item) => (
            <li key={item.itemKey} className={theme.textSub}>
              <span className={`font-mono ${theme.text}`}>{item.relativePath}</span>
              {item.existingCount > 0 ? ` (${item.existingCount} previous match${item.existingCount === 1 ? "" : "es"})` : ""}
            </li>
          ))}
        </ul>
        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={onCancel}
            className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all duration-150 ${
              d
                ? "border-[#1e3052] text-slate-300 hover:border-blue-500/60"
                : "border-slate-300 text-slate-600 hover:border-slate-400"
            }`}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 ${theme.btn}`}
          >
            Confirm upload
          </button>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [isDarkMode, setIsDarkMode] = useState(true);
  const [showHomeUpload, setShowHomeUpload] = useState(true);
  const [fromHomeUpload, setFromHomeUpload] = useState(false);
  const [showReturnHomeConfirm, setShowReturnHomeConfirm] = useState(false);
  const [pendingNavAfterCancel, setPendingNavAfterCancel] = useState(null);
  const [rawWorkspaceSnapshot, setRawWorkspaceSnapshot] = useState({
    showHomeUpload: true,
    fromHomeUpload: false,
    activeUploadTab: "bt",
  });
  const [analyticsWorkspaceMounted, setAnalyticsWorkspaceMounted] = useState(false);
  const [activeUploadTab, setActiveUploadTab] = useState("bt");
  const uploadShell = { isDarkMode, setIsDarkMode, activeUploadTab, setActiveUploadTab };
  const btUpload = useBtUpload(uploadShell);
  const trjUpload = useTrjUpload({
    d: btUpload.d,
    theme: btUpload.theme,
    inputCls: btUpload.inputCls,
    labelCls: btUpload.labelCls,
    isDarkMode: btUpload.isDarkMode,
    setIsDarkMode: btUpload.setIsDarkMode,
    activeUploadTab: btUpload.activeUploadTab,
    onSwitchUploadTab: btUpload.onSwitchUploadTab,
    selectedUploadType: btUpload.selectedUploadType,
  });
  const deliverableUpload = useDeliverableUpload({
    isDarkMode: btUpload.isDarkMode,
    setIsDarkMode: btUpload.setIsDarkMode,
    activeUploadTab: btUpload.activeUploadTab,
    onSwitchUploadTab: btUpload.onSwitchUploadTab,
    selectedUploadType: btUpload.selectedUploadType,
  });
  const u =
    btUpload.activeUploadTab === "trj"
      ? trjUpload
      : btUpload.activeUploadTab === "deliverable"
        ? deliverableUpload
        : btUpload;
  const isUnifiedAnalyticsTab =
    DATA_ANALYTICS_EXPLORER_ENABLED && u.activeUploadTab === "analytics";
  useEffect(() => {
    if (isUnifiedAnalyticsTab) setAnalyticsWorkspaceMounted(true);
  }, [isUnifiedAnalyticsTab]);
  // Keep the page chrome (body) in sync with theme so nav expand gaps never flash dark.
  useEffect(() => {
    const bg = u.d ? "#070d1a" : "#e8eef5";
    document.documentElement.style.setProperty("--bg-base", bg);
    document.body.style.backgroundColor = bg;
  }, [u.d]);
  // Deliverable + Analytics live in the left tools nav (feature-flagged).
  const visibleUploadTabs = UPLOAD_TABS.filter(
    (tab) => tab.id !== "analytics" && tab.id !== "deliverable"
  );
  const { showReloadConfirm, confirmReload, cancelReload } = useReloadGuard(
    btUpload.hasActiveSession || trjUpload.hasActiveSession || deliverableUpload.hasActiveSession,
  );
  useAuthRefresh();
  const [adUser, setAdUser] = useState(null);
  const [showAuthCredentialsPrompt, setShowAuthCredentialsPrompt] = useState(false);
  const [mcResultTab, setMcResultTab] = useState("results");
  const [trjResultTab, setTrjResultTab] = useState("results");
  const [showTrjProcessConfirm, setShowTrjProcessConfirm] = useState(false);
  const [showTrjCancelConfirm, setShowTrjCancelConfirm] = useState(false);
  const [appInfo, setAppInfo] = useState(null);

  const isTransferInProgress = Boolean(
    btUpload.loading || trjUpload.loading || deliverableUpload.loading || deliverableUpload.checkingDuplicates
  );

  const toolsNavActiveId = showHomeUpload
    ? "raw"
    : u.activeUploadTab === "deliverable" || u.activeUploadTab === "analytics"
      ? u.activeUploadTab
      : "raw";

  const isRawWorkspace =
    showHomeUpload ||
    (btUpload.activeUploadTab !== "deliverable" && btUpload.activeUploadTab !== "analytics");

  const navigateAfterClear = (target) => {
    if (target === "raw" || !target) {
      setFromHomeUpload(false);
      setShowHomeUpload(true);
      btUpload.onSwitchUploadTab("bt");
      return;
    }
    setShowHomeUpload(false);
    setFromHomeUpload(false);
    btUpload.onSwitchUploadTab(target);
  };

  const navigateRetain = (target) => {
    let nextSnapshot = rawWorkspaceSnapshot;
    if (isRawWorkspace && target !== "raw") {
      nextSnapshot = {
        showHomeUpload,
        fromHomeUpload,
        activeUploadTab: btUpload.activeUploadTab,
      };
      setRawWorkspaceSnapshot(nextSnapshot);
    }
    if (target === "raw") {
      setShowHomeUpload(nextSnapshot.showHomeUpload);
      setFromHomeUpload(nextSnapshot.fromHomeUpload);
      btUpload.onSwitchUploadTab(nextSnapshot.activeUploadTab);
      return;
    }
    setShowHomeUpload(false);
    btUpload.onSwitchUploadTab(target);
  };

  const performCancelAndNavigate = async (target = "raw") => {
    if (trjUpload.loading && typeof trjUpload.onCancelUpload === "function") {
      try {
        await trjUpload.onCancelUpload();
      } catch {
        // clear below regardless
      }
    }
    btUpload.onClearSelection();
    trjUpload.onClearSelection();
    deliverableUpload.onClearSelection?.();
    setShowReturnHomeConfirm(false);
    setPendingNavAfterCancel(null);
    setRawWorkspaceSnapshot({
      showHomeUpload: true,
      fromHomeUpload: false,
      activeUploadTab: "bt",
    });
    setAnalyticsWorkspaceMounted(false);
    navigateAfterClear(target);
  };

  const requestReturnHome = () => {
    if (isTransferInProgress) {
      setPendingNavAfterCancel("raw");
      setShowReturnHomeConfirm(true);
      return;
    }
    void performCancelAndNavigate("raw");
  };

  const handleReturnHome = requestReturnHome;

  const handleToolsNavSelect = (id) => {
    if (!isSidebarNavTabEnabled(id)) return;
    if (id === toolsNavActiveId) return;
    if (isTransferInProgress) {
      setPendingNavAfterCancel(id);
      setShowReturnHomeConfirm(true);
      return;
    }
    if (SIDEBAR_NAV_RETAIN_PAGE_ENABLED) {
      navigateRetain(id);
      return;
    }
    if (id === "raw") {
      void performCancelAndNavigate("raw");
      return;
    }
    navigateAfterClear(id);
  };

  const showToolsNav = getEnabledSidebarNavTabs().length > 0;
  const handleHomeCloudSelect = () => {
    btUpload.onClearSelection();
    trjUpload.onClearSelection();
    deliverableUpload.onClearSelection?.();
    btUpload.onSwitchUploadTab("trj");
    setFromHomeUpload(true);
    setShowHomeUpload(false);
  };

  const handleHomeLocalRouted = async (routed) => {
    if (routed.target === HOME_UPLOAD_TARGET.TRJ) {
      btUpload.onSwitchUploadTab("trj");
      trjUpload.ingestLocalFromHome(routed.items, routed.rootName);
    } else {
      await btUpload.ingestFromHome({
        targetTab: routed.target,
        items: routed.items,
        pickMode: routed.pickMode,
        rootName: routed.rootName,
        files: routed.files,
        projectId: routed.target === HOME_UPLOAD_TARGET.BT ? inferHomeProjectId(routed.items) : "",
      });
    }
    setFromHomeUpload(true);
    setShowHomeUpload(false);
  };

  // Reset analytics tab whenever a new upload result arrives.
  useEffect(() => { setMcResultTab("results"); }, [u.result]);
  useEffect(() => { setTrjResultTab("results"); }, [u.result]);
  useEffect(() => {
    if (!TRJ_ANALYTICS_ENABLED && trjResultTab === "analytics") setTrjResultTab("results");
  }, [trjResultTab]);
  useEffect(() => {
    if (!u.isTrjUpload) setShowTrjProcessConfirm(false);
    if (!u.isTrjUpload || !u.loading) setShowTrjCancelConfirm(false);
  }, [u.isTrjUpload, u.loading]);

  async function loadAppData(aliveRef) {
    try {
      const userInfo = await fetchAdUser();
      const displayName =
        userInfo?.created_by || userInfo?.display_name || userInfo?.sam_account_name;
      if (aliveRef.current && displayName) setAdUser({ ...userInfo, created_by: displayName });
    } catch {
      if (aliveRef.current) setAdUser(null);
    }
    if (!aliveRef.current) return;
    try {
      const info = await fetchAppInfo();
      if (aliveRef.current) setAppInfo(info);
    } catch {
      if (aliveRef.current) setAppInfo({ database_configured: false, database_label: "Not configured" });
    }
  }

  // 1. NTLM bootstrap → JWT, then load app data.
  useEffect(() => {
    const alive = { current: true };
    (async () => {
      try {
        const auth = await ensureValidAuth();
        if (auth?.invalidCredentials && alive.current) {
          setShowAuthCredentialsPrompt(true);
        }
        if (auth?.user) window.dispatchEvent(new Event("bt-auth-ready"));
      } catch {
        // NTLM failed or browser blocked credentials — app still loads below.
      }
      if (!alive.current) return;
      await loadAppData(alive);
      if (!alive.current) return;
      // limits hook may have skipped before JWT existed — fire again after auth
      window.dispatchEvent(new Event("bt-auth-ready"));
    })();
    return () => { alive.current = false; };
  }, []);
  const uploadPct =
    u.uploadProgress && u.uploadProgress.total > 0
      ? Math.max(0, Math.min(100, (100 * u.uploadProgress.done) / u.uploadProgress.total))
      : 0;
  const useSegmentedUploadProgress = u.isMetrocountUpload || u.isBtUpload;
  const uploadPhaseProgress = u.uploadProgress?.phases || {
    reading: 0,
    parsing: 0,
    writing: 0,
  };
  const footerVersion = `${APP_VERSION}.${appInfo?.database_ip_suffix || "0"}`;
  const uploadProgressLabel = u.uploadProgress?.activeLabel
    || (uploadPct < 8
      ? "Reading data..."
      : uploadPct < 97
        ? "Processing..."
        : "Finalizing results...");
  const showUploadProgressPanel =
    !u.isTrjUpload
    && u.loading
    && (Boolean(u.uploadProgress?.total > 0) || (u.isMetrocountUpload && u.metrocountNetworkIssueActive));
  const uploadProgressPanel = showUploadProgressPanel ? (
    <McUploadProgressPanel
      u={u}
      uploadPct={uploadPct}
      uploadPhaseProgress={uploadPhaseProgress}
      uploadProgressLabel={uploadProgressLabel}
      useSegmentedUploadProgress={useSegmentedUploadProgress}
    />
  ) : null;

  const normalizeMetrocountKind = (kind) => {
    const value = String(kind || "").toLowerCase();
    if (value === "class") return "CLASS";
    if (value === "volume") return "VOLUME";
    return "UNKNOWN";
  };

  const metrocountSourceFormat = (fileName, fallbackFormat) => {
    const raw = String(fallbackFormat || "").replace(/^\./, "").trim();
    if (raw) return raw.toUpperCase();
    const match = String(fileName || "").toLowerCase().match(/\.([a-z0-9]+)$/);
    return match ? match[1].toUpperCase() : "TXT/PRN";
  };

  const metrocountErrorMessage = (summary, technical) => {
    const safeSummary = String(summary || "").trim();
    const safeTechnical = String(technical || "").trim();
    const genericSummary = new Set([
      "metrocount enqueue skipped.",
      "metrocount enqueue failed.",
      "metrocount job failed.",
      "metrocount async bulk response missing file result.",
    ]);

    const techLines = safeTechnical
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const bestTechLine = techLines.find((line) => !/^request id\s*:/i.test(line)) || techLines[0] || "";

    if (bestTechLine) {
      if (safeSummary && !genericSummary.has(safeSummary.toLowerCase())) {
        return `${safeSummary} ${bestTechLine}`;
      }
      return bestTechLine;
    }
    if (safeSummary) return safeSummary;
    return "Upload failed.";
  };

  const metrocountValidationSummary = (report) => {
    const fallback = {
      status: "pass",
      label: "Validation Passed",
      message: "Validation checks passed.",
      checks: [],
      issues: [],
      groupedIssues: [],
      passedCount: 0,
      warningCount: 0,
      errorCount: 0,
    };
    if (!report || typeof report !== "object") return fallback;
    const status = String(report.status || "pass").toLowerCase();
    const summary = String(report.summary || "").trim();
    const messages = Array.isArray(report.messages) ? report.messages : [];
    const firstMessage = String(messages[0]?.message || "").trim();
    const checksObject = report.checks && typeof report.checks === "object" ? report.checks : {};
    const checks = [
      { key: "column_mapping", label: "Mapping", status: String(checksObject.column_mapping || "pass").toLowerCase() },
      { key: "timestamps", label: "Timestamps", status: String(checksObject.timestamps || "pass").toLowerCase() },
      { key: "values", label: "Values", status: String(checksObject.values || "pass").toLowerCase() },
      { key: "source", label: "Source", status: String(checksObject.source || "pass").toLowerCase() },
    ];
    const issuesRaw = messages
      .filter((item) => item && typeof item === "object")
      .map((item, index) => ({
        id: `${item.category || "issue"}-${index}`,
        severity: String(item.severity || "warning").toLowerCase(),
        category: String(item.category || "general"),
        message: String(item.message || "").trim(),
      }))
      .filter((item) => item.message);

    const conceptFromMessage = (message) => {
      const text = String(message || "").toLowerCase();
      if (text.includes("duplicate timestamp")) return "duplicate_timestamp";
      if (text.includes("unexpected timestamp gap") || text.includes("gap of")) return "timestamp_gap";
      if (text.includes("non-numeric") || text.includes("malformed count")) return "non_numeric_value";
      if (text.includes("missing timestamp")) return "missing_timestamp";
      if (text.includes("invalid timestamp")) return "invalid_timestamp";
      if (text.includes("empty count") || text.includes("null count")) return "empty_count";
      return "general";
    };

    const isSummaryLikeIssue = (message) => {
      const text = String(message || "").toLowerCase();
      return (
        text.includes(" key(s) were detected") ||
        text.includes(" unexpected timestamp gap(s) detected") ||
        text.includes("validation found") && text.includes("error(s)") ||
        text.endsWith("were detected.") ||
        (text.endsWith("detected.") && !text.startsWith("gap "))
      );
    };

    const groupedByConcept = new Map();
    for (const issue of issuesRaw) {
      const concept = conceptFromMessage(issue.message);
      if (!groupedByConcept.has(concept)) groupedByConcept.set(concept, []);
      groupedByConcept.get(concept).push(issue);
    }

    const issues = [];
    for (const conceptIssues of groupedByConcept.values()) {
      const detailed = conceptIssues.filter((issue) => !isSummaryLikeIssue(issue.message));
      const selected = detailed.length > 0 ? detailed : conceptIssues;
      const seenMsgs = new Set();
      for (const issue of selected) {
        const key = issue.message.toLowerCase();
        if (seenMsgs.has(key)) continue;
        seenMsgs.add(key);
        issues.push(issue);
      }
    }
    const groupedMap = new Map();
    for (const issue of issues) {
      const key = issue.category || "general";
      if (!groupedMap.has(key)) groupedMap.set(key, []);
      groupedMap.get(key).push(issue);
    }
    const groupedIssues = Array.from(groupedMap.entries()).map(([category, entries]) => ({
      category,
      entries,
      errorCount: entries.filter((entry) => entry.severity === "error").length,
      warningCount: entries.filter((entry) => entry.severity === "warning").length,
    }));
    const errorCount = Number(report.error_count || 0);
    const warningCount = Number(report.warning_count || 0);
    const passedCount = checks.filter((item) => item.status === "pass").length;

    const displayMessage = issues.length > 0
      ? (issues[0]?.message || summary || firstMessage)
      : (summary || firstMessage || "Validation checks passed.");

    if (status === "error") {
      return {
        status: "error",
        label: "Validation error",
        message: displayMessage || "Validation errors were detected.",
        checks,
        issues,
        groupedIssues,
        passedCount,
        warningCount,
        errorCount,
      };
    }
    if (status === "warning") {
      return {
        status: "warning",
        label: "Validation warning",
        message: displayMessage || "Validation warnings were detected.",
        checks,
        issues,
        groupedIssues,
        passedCount,
        warningCount,
        errorCount,
      };
    }
    return {
      status: "pass",
      label: "Validation Passed",
      message: summary || "Validation checks passed.",
      checks,
      issues,
      groupedIssues,
      passedCount,
      warningCount,
      errorCount,
    };
  };

  const metrocountCheckTone = (status) => {
    const value = String(status || "pass").toLowerCase();
    if (value === "error") {
      return u.d
        ? "border-red-500/70 bg-red-900/40 text-red-100"
        : "border-red-400 bg-red-100 text-red-800";
    }
    if (value === "warning") {
      return u.d
        ? "border-amber-500/70 bg-amber-900/40 text-amber-100"
        : "border-amber-400 bg-amber-100 text-amber-800";
    }
    return u.d
      ? "border-emerald-500/70 bg-emerald-900/35 text-emerald-100"
      : "border-emerald-400 bg-emerald-100 text-emerald-800";
  };

  const metrocountResultRows = u.isMetrocountUpload
    ? [
        ...(Array.isArray(u.result?.dbRows)
          ? u.result.dbRows.map((row, i) => {
              const resolvedProjectId = String(row.projectCode || row.projectId || row.project_id || "").trim();
              const resolvedLocationId = String(
                row.locIndex || row.loc_index || extractMcLocIndexFromFilename(row.fileName) || "",
              ).trim();
              return {
              validation: metrocountValidationSummary(row.validation_report),
              id: row.run_trans_id || `ok-${row.fileName}-${i}`,
              fileName: row.fileName,
              projectId: resolvedProjectId,
              projectCode: resolvedProjectId,
              project_id: resolvedProjectId,
              locIndex: resolvedLocationId || null,
              loc_index: resolvedLocationId || null,
              location_id: resolvedLocationId || null,
              status: row.db_saved ? "Saved" : row.duplicate_skipped ? "Duplicate skipped" : "Not saved",
              isDuplicateSkipped: !!row.duplicate_skipped,
              isNotSaved: !row.db_saved && !row.duplicate_skipped,
              kind: normalizeMetrocountKind(row.kind),
              sourceFormat: metrocountSourceFormat(row.fileName),
              isFailed: false,
              error: "",
              rows: Array.isArray(row.rows) ? row.rows : [],
              validation_report: row.validation_report || null,
              raw_text: row.raw_text || null,
              run_trans_id: row.run_trans_id || null,
              source_trans_id: row.source_trans_id || null,
              transId: row.source_trans_id || row.run_trans_id || null,
              existing_trans_id: row.existing_trans_id || null,
            };
            })
          : []),
        ...(Array.isArray(u.result?.errorItems)
          ? u.result.errorItems.map((item, i) => ({
              id: `err-${item.path}-${i}`,
              fileName: item.path,
              projectId: item.projectId || "",
              status: "Failed",
              kind: normalizeMetrocountKind(item.kind),
              sourceFormat: metrocountSourceFormat(item.path, item.source_format),
              isFailed: true,
              validation: null,
              error: metrocountErrorMessage(item.summary, item.technical),
              technical: String(item.technical || "").trim(),
            }))
          : []),
        ...(Array.isArray(u.result?.skipped)
          ? u.result.skipped.map((entry, i) => {
              const raw = String(entry || "").trim();
              const matched = raw.match(/^([^:]+):\s*(.+)$/);
              const fileName = matched?.[1]?.trim() || `validation-${i + 1}`;
              const reason = matched?.[2]?.trim() || raw || "Validation failed.";
              const isExistingSkip = reason.includes("already exists in database");
              return {
                id: `skip-${fileName}-${i}`,
                fileName,
                status: isExistingSkip ? "Skipped" : "Validation failed",
                kind: "UNKNOWN",
                sourceFormat: metrocountSourceFormat(fileName),
                isFailed: !isExistingSkip,
                isSkippedExisting: isExistingSkip,
                validation: null,
                error: reason,
                technical: "",
              };
            })
          : []),
      ].sort((a, b) => String(a.fileName || "").localeCompare(String(b.fileName || "")))
    : [];
  const trjAnalyticsRows = u.isTrjUpload ? buildTrjAnalyticsRows(u.dbValidationResult) : [];
  const showTrjAnalytics = TRJ_ANALYTICS_ENABLED && trjAnalyticsRows.length > 0;

  return (
    <BtAppFileSidebarProvider d={u.d} bgClass={u.theme.bg}>
      <>
      {u.isBtUpload && u.showConfirmModal && u.confirmModalKind === "review" && (
        <BtUploadReviewModal
          diff={u.uploadReviewDiff}
          onConfirm={u.onConfirmUpload}
          onCancel={u.onCancelConfirm}
          d={u.d}
          theme={u.theme}
          appendMode={BT_GCS_APPEND_ON_REUPLOAD}
        />
      )}
      {u.isBtUpload && u.showConfirmModal && u.confirmModalKind === "ready" && (
        <ConfirmUploadModal
          fileCount={u.generatedPlan?.totalClassified ?? u.fileItems.length}
          onConfirm={() => u.onConfirmUpload()}
          onCancel={u.onCancelConfirm}
          d={u.d}
          theme={u.theme}
        />
      )}
      {u.isMetrocountUpload && u.showMetrocountExistingModal && (
        <MetrocountExistingModal
          existingFiles={u.metrocountExistingFiles}
          onConfirm={u.onConfirmMetrocountExisting}
          onSkip={u.onSkipMetrocountExisting}
          onCancel={u.onCancelMetrocountExistingConfirm}
          d={u.d}
          theme={u.theme}
        />
      )}
      {u.isTrjUpload && showTrjProcessConfirm && (
        <TrjProcessConfirmModal
          projectId={u.projectId.trim()}
          locationId={u.locationId.trim()}
          locationIds={u.locationIds}
          onConfirm={() => {
            setShowTrjProcessConfirm(false);
            void u.onUpload();
          }}
          onCancel={() => setShowTrjProcessConfirm(false)}
          d={u.d}
          theme={u.theme}
        />
      )}
      {u.isTrjUpload && showTrjCancelConfirm && (
        <TrjCancelConfirmModal
          onConfirm={() => {
            setShowTrjCancelConfirm(false);
            void u.onCancelUpload();
          }}
          onCancel={() => setShowTrjCancelConfirm(false)}
          d={u.d}
          theme={u.theme}
        />
      )}
      {u.isDeliverableUpload && u.showDuplicateConfirm && (
        <DeliverableDuplicateConfirmModal
          files={u.duplicateFiles}
          onConfirm={u.onConfirmDuplicateUpload}
          onCancel={u.onCancelDuplicateUpload}
          d={u.d}
          theme={u.theme}
        />
      )}
      {showReturnHomeConfirm && (
        <ReturnHomeConfirmModal
          onConfirm={() => void performCancelAndNavigate(pendingNavAfterCancel || "raw")}
          onCancel={() => {
            setShowReturnHomeConfirm(false);
            setPendingNavAfterCancel(null);
          }}
          d={u.d}
          theme={u.theme}
        />
      )}
      {showReloadConfirm && (
        <ReloadConfirmModal
          onConfirm={confirmReload}
          onCancel={cancelReload}
          d={u.d}
          theme={u.theme}
        />
      )}
      {showAuthCredentialsPrompt && (
        <AuthCredentialsModal
          onRetry={() => window.location.reload()}
          onDismiss={() => setShowAuthCredentialsPrompt(false)}
          d={u.d}
          theme={u.theme}
        />
      )}
      {showToolsNav ? (
        <AppToolsSideNav
          d={u.d}
          theme={u.theme}
          activeId={toolsNavActiveId}
          onSelect={handleToolsNavSelect}
          userName={adUser?.created_by || null}
          userTitle={adUser?.sam_account_name || adUser?.remote_user || undefined}
          onToggleTheme={() => u.setIsDarkMode((v) => !v)}
        />
      ) : null}

      <main className={`${APP_SHELL} flex-1 py-8 pb-16 space-y-5`} style={APP_SHELL_STYLE}>
      {SIDEBAR_NAV_RETAIN_PAGE_ENABLED &&
      DATA_ANALYTICS_EXPLORER_ENABLED &&
      (isUnifiedAnalyticsTab || analyticsWorkspaceMounted) ? (
        <section
          className={`relative overflow-visible rounded-2xl border p-6 pl-8 transition-all duration-200 ${u.theme.card} ${
            isUnifiedAnalyticsTab && !showHomeUpload ? "" : "hidden"
          }`}
          aria-hidden={!(isUnifiedAnalyticsTab && !showHomeUpload)}
        >
          <UnifiedAnalyticsDashboard d={u.d} theme={u.theme} />
        </section>
      ) : null}
      {showHomeUpload ? (
        <HomeUploadPage
          d={u.d}
          theme={u.theme}
          onCloudSelect={handleHomeCloudSelect}
          onLocalRouted={handleHomeLocalRouted}
        />
      ) : (
        <>
      {!isUnifiedAnalyticsTab && !u.isDeliverableUpload && !fromHomeUpload ? (
      <section className={`rounded-2xl border p-3 transition-all duration-200 ${u.theme.card}`}>
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <SegmentedTabs
              tabs={visibleUploadTabs.map((tab) => ({
                id: tab.id,
                label: tab.short,
                title: tab.label,
              }))}
              activeId={u.activeUploadTab}
              onChange={u.onSwitchUploadTab}
              d={u.d}
            />
          </div>
        </div>
      </section>
      ) : null}

        <section
          className={`relative overflow-visible rounded-2xl border p-6 pl-8 transition-all duration-200 ${u.theme.card} ${
            u.isMetrocountUpload && u.postUploadMinimalUi ? "hidden" : ""
          } ${
            SIDEBAR_NAV_RETAIN_PAGE_ENABLED && isUnifiedAnalyticsTab ? "hidden" : ""
          }`}
        >
          {!SIDEBAR_NAV_RETAIN_PAGE_ENABLED && isUnifiedAnalyticsTab ? (
            <UnifiedAnalyticsDashboard d={u.d} theme={u.theme} />
          ) : null}
          {!isUnifiedAnalyticsTab ? (
            <>
          {u.showDbValidationTab ? (
            <div className="absolute left-0 top-8 z-20 flex flex-col gap-2 -translate-x-[calc(100%-6px)]">
              <BtDbValidationTab
                open={u.dbValidationOpen}
                onClick={u.onToggleDbValidation}
                loading={u.dbValidationLoading}
                hasIssues={u.dbValidationHasIssues}
                issueCount={u.dbValidationIssueCount}
                theme={u.theme}
                d={u.d}
              />
              {u.showBtDataVisualTab ? (
                <BtDataVisualTab
                  open={u.dataVisualOpen}
                  onClick={u.onToggleDataVisual}
                  loading={u.dataVisualLoading}
                  d={u.d}
                />
              ) : null}
            </div>
          ) : null}
          {u.showBtDataVisualTab && u.dataVisualOpen ? (
            <BtDataVisualPanel
              projectId={u.projectId}
              destinationPrefix={u.destinationPrefix}
              result={u.dataVisualResult}
              loading={u.dataVisualLoading}
              error={u.dataVisualError}
              onClose={u.onCloseDataVisual}
              onRecheck={u.onRefreshDataVisual}
              theme={u.theme}
              d={u.d}
            />
          ) : u.showBtDbValidationTab && u.dbValidationOpen ? (
            <BtDbValidationPanel
              projectId={u.projectId}
              result={u.dbValidationResult}
              loading={u.dbValidationLoading}
              onClose={u.onCloseDbValidation}
              onRecheck={u.onRecheckDbValidation}
              theme={u.theme}
              d={u.d}
            />
          ) : (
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
                      Select the <strong className={u.theme.text}>Project ID</strong>, add deliverable files to the
                      queue, review auto-detected dimensions per file, adjust as needed, then upload.
                    </>
                  ) : (
                    <>
                      Enter the target <strong className={u.theme.text}>Project ID</strong>. Files will be uploaded in GCS.
                    </>
                  )}
                </p>
              ) : null}
            </div>
            {fromHomeUpload ? (
              <button
                type="button"
                onClick={handleReturnHome}
                className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-500"
              >
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" aria-hidden>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 6l-6 6 6 6" />
                </svg>
                Back to Upload
              </button>
            ) : null}
          </div>

          {!u.isMetrocountUpload || !u.postUploadMinimalUi ? <div className="space-y-5">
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
                  <button
                    type="button"
                    onClick={u.onConfirmTrjFolderSelection}
                    disabled={!u.canConfirmTrjFolderSelection && (u.trjSourcePrefixes?.length || 0) === 0}
                    className={`ml-auto rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                      (u.trjSourcePrefixes?.length || 0) > 0
                        ? u.d
                          ? "border-emerald-500/70 bg-emerald-950/50 text-emerald-200"
                          : "border-emerald-400 bg-emerald-50 text-emerald-700"
                        : u.canConfirmTrjFolderSelection
                          ? u.d
                            ? "border-blue-500/60 text-blue-200 hover:border-blue-400"
                            : "border-blue-300 text-blue-700 hover:border-blue-500"
                          : u.d
                            ? "cursor-not-allowed border-[#1e3052] text-slate-500"
                            : "cursor-not-allowed border-slate-200 text-slate-400"
                    }`}
                  >
                    {(u.trjSourcePrefixes?.length || 0) > 0 ? "Selected" : "Select"}
                    {(u.trjSourcePrefixes?.length || 0) === 0 && (u.trjPendingFolderPrefixes?.length || 0) > 0
                      ? ` (${u.trjPendingFolderPrefixes.length})`
                      : null}
                  </button>
                </div>
                <div className="mb-3">
                  <input
                    type="search"
                    value={u.trjSearchTerm}
                    onChange={(event) => u.setTrjSearchTerm(event.target.value)}
                    placeholder="Search project folders"
                    autoComplete="off"
                    className={`${u.inputCls} text-sm`}
                  />
                </div>
                {u.trjSourcePrefixes?.length > 0 ? (
                  <div className={`mb-3 rounded-lg border px-3 py-2 text-xs ${u.theme.success}`}>
                    Selected:{" "}
                    <span className="font-mono break-all">
                      {u.trjSourcePrefixes.length === 1
                        ? u.trjSourcePrefixes[0]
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
                  {u.trjBrowse.status === "loading" ? (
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
                <ul className={`mt-3 max-h-40 space-y-1 overflow-y-auto text-xs font-mono ${u.theme.text}`}>
                  {u.trjLocalItems.map((item) => (
                    <li key={item.relativePath} className="break-all">
                      {item.relativePath}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {u.isTrjUpload && (
              <p className={`text-sm ${u.theme.textSub}`}>
                Enter <strong className={u.theme.text}>Project ID</strong> and{" "}
                <strong className={u.theme.text}>Location / Custom ID</strong> for the records.
              </p>
            )}
            <div className="grid items-start gap-4 sm:grid-cols-2">
              {!u.isMetrocountUpload && (
              <div>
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
                  placeholder={u.isTrjUpload ? "e.g. 26-360050 or 26-NYS72" : "e.g. 26-360050"}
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
                        Use digits only: <span className="font-mono">YY-NNNNNN</span> (e.g.{" "}
                        <span className="font-mono">26-360050</span>) or{" "}
                        <span className="font-mono">26-360050-001</span> with a numeric extension. No letters.
                      </>
                    )}
                  </p>
                )}
              </div>
              )}
              {u.isTrjUpload && (
                <div>
                  <label className={u.labelCls}>
                    Location / Custom ID <span className="text-red-400">*</span>
                  </label>
                  <div className="space-y-3">
                    {u.locationIds.map((value, zoneIndex) => {
                      const isMultiZone = u.locationIds.length > 1;
                      const valid = isTrjIdInput(value);
                      const showZoneControls = zoneIndex === 0;
                      return (
                        <div key={`trj-zone-${zoneIndex}`}>
                          {isMultiZone ? (
                            <label className={`mb-1 block text-xs font-semibold ${u.theme.textMuted}`}>
                              Zone {zoneIndex}
                            </label>
                          ) : null}
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={value}
                              onChange={(e) => u.setTrjZoneLocationId(zoneIndex, sanitizeTrjIdInput(e.target.value))}
                              placeholder="e.g. 001"
                              className={`min-w-0 flex-1 ${u.inputCls} ${
                                u.loading ? "cursor-not-allowed opacity-60" : ""
                              }`}
                              autoComplete="off"
                              disabled={u.loading}
                            />
                            {showZoneControls ? (
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  onClick={u.onAddTrjZone}
                                  disabled={u.loading}
                                  className={`inline-flex h-9 w-9 items-center justify-center rounded-md border text-lg leading-none transition-colors ${
                                    u.loading
                                      ? u.d
                                        ? "cursor-not-allowed border-[#1e3052] text-slate-600"
                                        : "cursor-not-allowed border-slate-200 text-slate-400"
                                      : u.d
                                        ? "border-blue-500/60 text-blue-200 hover:bg-blue-950/50"
                                        : "border-blue-300 text-blue-700 hover:bg-blue-50"
                                  }`}
                                  aria-label="Add TRJ zone"
                                  title="Add zone"
                                >
                                  +
                                </button>
                                <button
                                  type="button"
                                  onClick={u.onRemoveTrjZone}
                                  disabled={u.loading || u.locationIds.length <= 1}
                                  className={`inline-flex h-9 w-9 items-center justify-center rounded-md border text-lg leading-none transition-colors ${
                                    u.loading || u.locationIds.length <= 1
                                      ? u.d
                                        ? "cursor-not-allowed border-[#1e3052] text-slate-600"
                                        : "cursor-not-allowed border-slate-200 text-slate-400"
                                      : u.d
                                        ? "border-red-500/60 text-red-300 hover:bg-red-950/40"
                                        : "border-red-300 text-red-600 hover:bg-red-50"
                                  }`}
                                  aria-label="Remove last TRJ zone"
                                  title="Remove last zone"
                                >
                                  −
                                </button>
                              </div>
                            ) : null}
                          </div>
                          {value.trim() && !valid ? (
                            <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                              Use letters, numbers, and hyphens only.
                            </p>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              {u.isBtUpload && u.destinationPrefix && u.destinationReady && (
                <div className={`sm:col-span-2 rounded-xl border px-4 py-3 text-sm ${u.theme.success}`}>
                  Destination ready:{" "}
                  <span className="font-mono">{u.destinationPrefix}/</span>
                </div>
              )}
              {u.isTrjUpload && !u.trjLocalMode && u.trjSourcePrefix && u.trjDetection.status !== "invalid" && (
                <div
                  className={`sm:col-span-2 rounded-xl border px-4 py-3 text-sm ${
                    u.trjDetection.status === "ready"
                      ? u.theme.success
                      : u.trjDetection.status === "empty" || u.trjDetection.status === "error" || u.trjDetection.status === "invalid"
                        ? u.theme.errBox
                        : u.theme.warning
                  }`}
                >
                  {u.trjDetection.status === "invalid" ? (
                    <div className="space-y-2">
                      <p className="font-semibold">
                        {u.trjDetection.count} valid TRJ file{u.trjDetection.count === 1 ? "" : "s"} detected.
                      </p>
                      <div>
                        <p className="font-semibold">
                          {u.trjDetection.invalidFiles.length} invalid TRJ file
                          {u.trjDetection.invalidFiles.length === 1 ? "" : "s"} found:
                        </p>
                        <ul className="mt-1 max-h-32 space-y-1 overflow-y-auto text-xs">
                          {u.trjDetection.invalidFiles.map((file) => (
                            <li key={file.object_name || file.file_name} className="font-mono break-all">
                              {file.file_name} - {file.reason || "cannot decode TRJ payload"}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  ) : u.trjDetection.status === "ready" && u.trjDetection.folderCounts?.length > 0 ? (
                    <div className="space-y-1">
                      {u.trjDetection.folderCounts.map((row) => (
                        <p key={row.folder}>
                          {row.folder} folder: {row.trj_file_count} TRJ file
                          {row.trj_file_count === 1 ? "" : "s"}
                        </p>
                      ))}
                      <p className="font-semibold">
                        {u.trjDetection.count} total TRJ file{u.trjDetection.count === 1 ? "" : "s"} detected.
                        {u.trjDetection.invalidFiles?.length > 0 ? (
                          <>
                            {" "}
                            <span className={u.d ? "text-red-300" : "text-red-600"}>
                              {u.trjDetection.invalidFiles.length} invalid TRJ file
                              {u.trjDetection.invalidFiles.length === 1 ? "" : "s"} found.
                            </span>
                          </>
                        ) : null}
                      </p>
                    </div>
                  ) : u.trjDetection.status === "ready" && u.trjDetection.invalidFiles?.length > 0 ? (
                    <span className="font-semibold">
                      {u.trjDetection.count} valid TRJ file{u.trjDetection.count === 1 ? "" : "s"} detected.{" "}
                      <span className={u.d ? "text-red-300" : "text-red-600"}>
                        {u.trjDetection.invalidFiles.length} invalid TRJ file
                        {u.trjDetection.invalidFiles.length === 1 ? "" : "s"} found.
                      </span>
                    </span>
                  ) : u.trjDetection.status === "ready" && u.trjDetection.count > 0 ? (
                    <span className="font-semibold">
                      {u.trjDetection.count} TRJ file{u.trjDetection.count === 1 ? "" : "s"} detected.
                    </span>
                  ) : (
                    u.trjDetection.message ||
                    (u.trjDetection.status === "checking"
                      ? "Checking GCS for TRJ files..."
                      : "Enter Project ID and Location / Custom ID to check GCS.")
                  )}
                </div>
              )}
            </div>

            {u.isDeliverableUpload && (
            <div>
              <label className={u.labelCls}>Deliverable file(s)</label>
              <input ref={u.fileInputRef} type="file" multiple className="hidden" onChange={u.onPickFilesLegacy} />
              <button
                type="button"
                onClick={u.onSelectFiles}
                aria-label="Choose deliverable files or drag files here"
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
                <p className={`text-base font-bold ${u.theme.text}`}>Choose file(s)</p>
                <p className={`text-sm max-w-sm ${u.theme.textSub}`}>
                  Click to browse, or drag files here. Each file is added to the queue with auto-detected
                  dimensions you can edit before upload.
                </p>
              </button>

              {u.dimensionsError ? (
                <p className={`mt-3 text-sm ${u.d ? "text-red-300" : "text-red-600"}`}>{u.dimensionsError}</p>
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
                        {u.queueDetecting || u.detecting ? " · detecting dimensions…" : ""}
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
                    {u.fileItems.map((item, index) => (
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
                              {item.detectStatus === "loading" ? (
                                <p className={`mt-1 text-[11px] ${u.theme.textMuted}`}>Detecting dimensions…</p>
                              ) : item.detectStatus === "error" ? (
                                <p className={`mt-1 text-[11px] ${u.d ? "text-red-300" : "text-red-600"}`}>
                                  {item.detectError || "Detection failed."}
                                </p>
                              ) : (
                                <>
                                  <p className={`mt-1 text-[11px] ${u.theme.textMuted}`}>
                                    Detected: {item.detectedSummary || "None"}
                                  </p>
                                  {item.isPreviouslyUploaded ? (
                                    <p className={`mt-1 text-[11px] font-semibold ${u.d ? "text-amber-300" : "text-amber-700"}`}>
                                      Matched previous upload (same file content).
                                    </p>
                                  ) : null}
                                </>
                              )}
                            </div>

                            {!u.dimensionsLoading && !u.dimensionsError ? (
                              <div className="grid gap-2 sm:grid-cols-2">
                                <div>
                                  <label className={`text-[10px] uppercase tracking-wide ${u.theme.textMuted}`}>
                                    Deliverable type
                                  </label>
                                  <select
                                    value={item.delivTypeId}
                                    onChange={(e) =>
                                      u.setQueueDimension(item.itemKey, "delivTypeId", e.target.value)
                                    }
                                    className={u.compactSelectCls}
                                  >
                                    <option value="">Not applicable (auto-detect)</option>
                                    {u.dimensions.deliv_types.map((row) => (
                                      <option key={row.deliv_type_id} value={String(row.deliv_type_id)}>
                                        {row.deliv_type_name}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <label className={`text-[10px] uppercase tracking-wide ${u.theme.textMuted}`}>
                                    Interval type
                                  </label>
                                  <select
                                    value={item.intervalTypeId}
                                    onChange={(e) =>
                                      u.setQueueDimension(item.itemKey, "intervalTypeId", e.target.value)
                                    }
                                    className={u.compactSelectCls}
                                  >
                                    <option value="">Not applicable</option>
                                    {u.dimensions.interval_types.map((row) => (
                                      <option key={row.interval_type_id} value={String(row.interval_type_id)}>
                                        {row.interval_type_name}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <label className={`text-[10px] uppercase tracking-wide ${u.theme.textMuted}`}>
                                    Bin type
                                  </label>
                                  <select
                                    value={item.binTypeId}
                                    onChange={(e) =>
                                      u.setQueueDimension(item.itemKey, "binTypeId", e.target.value)
                                    }
                                    className={u.compactSelectCls}
                                  >
                                    <option value="">Not applicable</option>
                                    {u.dimensions.bin_types.map((row) => (
                                      <option key={row.bin_type_id} value={String(row.bin_type_id)}>
                                        {row.bin_category} / {row.bin_name}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <label className={`text-[10px] uppercase tracking-wide ${u.theme.textMuted}`}>
                                    Direction
                                  </label>
                                  <select
                                    value={item.directionId}
                                    onChange={(e) =>
                                      u.setQueueDimension(item.itemKey, "directionId", e.target.value)
                                    }
                                    className={u.compactSelectCls}
                                  >
                                    <option value="">Not applicable</option>
                                    {u.dimensions.directions.map((row) => (
                                      <option key={row.direction_id} value={String(row.direction_id)}>
                                        {row.direction_name}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              </div>
                            ) : null}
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
                    ))}
                  </ul>
                </div>
              )}
            </div>
            )}

            {u.isMetrocountUpload && !u.postUploadMinimalUi && !fromHomeUpload && (
            <div>
              <label className={u.labelCls}>MetroCount TXT file</label>
              <input ref={u.folderInputRef} type="file" className="hidden" onChange={u.onPickFolderLegacy} />
              <button
                type="button"
                onClick={u.onSelectFolder}
                aria-label="Choose TXT file or drag TXT files here"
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
                onDrop={u.onFolderDrop}
              >
                <p className={`text-base font-bold ${u.theme.text}`}>Choose MetroCount file(s)</p>
                <p className={`text-sm max-w-sm ${u.theme.textSub}`}>
                  Click to browse, or drag MetroCount .txt/.prn files onto this area.
                </p>
                {u.folderLabel ? (
                  <p className={`mt-2 text-sm font-mono ${u.theme.textSub}`}>
                    {u.folderLabel} — {u.fileItems.length} file{u.fileItems.length === 1 ? "" : "s"}
                  </p>
                ) : null}
              </button>
            </div>
            )}

            {u.isBtUpload && !fromHomeUpload && (
            <div>
              <div className="flex items-center gap-1 mb-3">
                <label className={u.labelCls + " mb-0 mr-2"}>Pick mode</label>
                {["folder", "files"].map((mode) => {
                  const active = u.filePickMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        u.setFilePickMode(mode);
                        u.setFolderDragActive(false);
                      }}
                      className={`rounded-lg border px-3 py-1 text-xs font-semibold transition-all duration-150 ${
                        active
                          ? u.d
                            ? "border-blue-500 bg-blue-950/40 text-blue-300"
                            : "border-blue-500 bg-blue-50 text-blue-700"
                          : u.d
                            ? "border-[#1e3052] text-slate-400 hover:border-blue-500/50"
                            : "border-slate-200 text-slate-500 hover:border-blue-300"
                      }`}
                    >
                      {mode === "folder" ? "Folder" : "File(s)"}
                    </button>
                  );
                })}
              </div>

              <input ref={u.folderInputRef} type="file" className="hidden" onChange={u.onPickFolderLegacy} />
              <input ref={u.fileInputRef} type="file" multiple className="hidden" onChange={u.onPickFilesLegacy} />

              <button
                type="button"
                onClick={u.filePickMode === "files" ? u.onSelectFiles : u.onSelectFolder}
                aria-label={
                  u.filePickMode === "files"
                    ? "Choose files or drag files here"
                    : "Choose folder or drag a folder here"
                }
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
                onDrop={u.filePickMode === "files" ? u.onFilesDrop : u.onFolderDrop}
              >
                <p className={`text-base font-bold ${u.theme.text}`}>
                  {u.filePickMode === "files" ? "Choose file(s)" : "Choose folder"}
                </p>
                <p className={`text-sm max-w-sm ${u.theme.textSub}`}>
                  {u.filePickMode === "files"
                    ? "Click to browse, or drag files here. Same-name files are auto-renamed (2), (3)…"
                    : "Click to browse, or drag one or more folders here."}
                </p>
              </button>

              {u.fileItems.length > 0 && (
                <div
                  className={`mt-3 flex items-center gap-2 rounded-lg border px-3 py-2 ${
                    u.d ? "border-[#1e3052] bg-[#0a1525]/50" : "border-slate-200 bg-slate-50"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p className={`text-sm font-semibold truncate ${u.theme.text}`}>
                      {u.folderLabel || u.folderSummary?.rootName || "Selected files"}
                    </p>
                    <p className={`text-xs ${u.theme.textSub}`}>
                      {u.fileItems.length} file{u.fileItems.length === 1 ? "" : "s"} selected
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={u.onClearSelection}
                    aria-label="Remove selected folder or files"
                    className={`flex-shrink-0 text-xs font-semibold transition-colors ${
                      u.d ? "text-red-400 hover:text-red-300" : "text-red-600 hover:text-red-700"
                    }`}
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>
            )}

            {u.isBtUpload && fromHomeUpload && u.fileItems.length > 0 && (
              <div className={`rounded-xl border px-4 py-3 ${u.theme.cardInner}`}>
                <p className={`text-xs font-semibold uppercase tracking-wider ${u.theme.textMuted}`}>Selected</p>
                <p className={`mt-1 text-sm font-semibold ${u.theme.text}`}>
                  {u.folderLabel || u.folderSummary?.rootName || "Files"}
                </p>
                <p className={`text-xs ${u.theme.textSub}`}>
                  {u.fileItems.length} file{u.fileItems.length === 1 ? "" : "s"} queued for configuration
                </p>
              </div>
            )}

            {/* Project ID mismatch alert — BT upload (folder + File(s) modes) */}
            {u.isBtUpload && u.mixedProjectCodes && (
              <div className={`rounded-xl border px-4 py-3 text-sm ${u.theme.warning}`}>
                <div className="flex gap-2">
                  <span className="font-bold flex-shrink-0">⚠</span>
                  <div className="space-y-1">
                    <p className="font-semibold leading-snug">Multiple project IDs in selection</p>
                    <p className={`text-xs leading-relaxed ${u.theme.textSub}`}>
                      Selected files belong to more than one project. Use one project per upload:
                      {" "}
                      {u.mixedProjectCodes.codes
                        .map((row) => `${row.code} (${row.count} file${row.count === 1 ? "" : "s"})`)
                        .join(", ")}
                      .
                    </p>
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
                        placeholder={projectIdRequired ? "e.g. 26-360050" : "Not required for this group"}
                        className={u.inputCls}
                        autoComplete="off"
                        disabled={!projectIdRequired}
                        required={projectIdRequired}
                      />
                      {projectIdRequired && !bucket.projectId.trim() ? (
                        <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                          Project ID is required. Use <span className="font-mono">YY-NNNNNN</span> (e.g.{" "}
                          <span className="font-mono">26-360050</span>), or check Project ID not applicable below.
                        </p>
                      ) : projectIdRequired && bucket.projectId.trim() && !bucketProjectValid ? (
                        <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                          Use <span className="font-mono">YY-NNNNNN</span> (e.g.{" "}
                          <span className="font-mono">26-360050</span>).
                        </p>
                      ) : locationOnly ? (
                        <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                          Location-only group — files map to <span className="font-mono">loc_index</span> under project{" "}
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
                                  handleReturnHome();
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
                                        handleReturnHome();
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
                      <p className={u.theme.textSub}>
                        All {u.metrocountPrevalidation.okFiles} file
                        {u.metrocountPrevalidation.okFiles === 1 ? "" : "s"} in this project group passed
                        pre-upload validation.
                        {!u.metrocountAllBucketsPrevalidationReady && !u.metrocountSingleGroupMode && u.metrocountAllPlan.tasks.length > u.metrocountPlan.tasks.length ? (
                          <span className="block mt-1 text-amber-600/90">
                            Other project groups still need validation before upload.
                          </span>
                        ) : null}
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
                {u.clientHint}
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
                  ) : (
                    <>
                      Selected folder{" "}
                      <span className="font-mono text-blue-400">{u.folderLabel || u.folderSummary.rootName}</span>{" "}
                      contains <strong>{u.generatedPlan.totalClassified}</strong> file
                      {u.generatedPlan.totalClassified === 1 ? "" : "s"} ready to upload.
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

            {u.bannerAlert && (
              <div
                className={`rounded-xl border px-4 py-3 text-sm ${
                  u.bannerAlert.severity === "warning" ? u.theme.warning : u.theme.errBox
                }`}
              >
                <div className="flex gap-2">
                  <span className="font-bold flex-shrink-0">!</span>
                  <div className="min-w-0 flex-1 space-y-2">
                    <p className="leading-relaxed">{u.bannerAlert.summary}</p>
                    {u.bannerAlert.technical ? (
                      <details className={`text-xs ${u.theme.textMuted}`}>
                        <summary className="cursor-pointer font-semibold text-blue-400 hover:underline">
                          Technical details (for support)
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
                  </div>
                </div>
              </div>
            )}

            {!u.postUploadMinimalUi && (
              <div className={`border-t pt-5 ${u.theme.divider}`}>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={!u.canUpload}
                    onClick={
                      u.isTrjUpload
                        ? () => setShowTrjProcessConfirm(true)
                        : () => void u.onUpload()
                    }
                    className={`flex items-center justify-center gap-2 rounded-xl px-6 py-3 text-sm font-semibold shadow-sm transition-all duration-200 ${
                      u.canUpload ? u.theme.btn : u.theme.btnDisabled
                    }`}
                  >
                    {u.loading || u.checkingDuplicates ? (
                      <>
                        <Spinner size={15} />
                        {u.checkingDuplicates ? "Checking…" : u.isTrjUpload ? "Processing…" : "Uploading…"}
                      </>
                    ) : (
                      u.isTrjUpload ? "Process" : "Upload"
                    )}
                  </button>
                  {u.isTrjUpload && u.loading && (
                    <button
                      type="button"
                      disabled={u.canceling}
                      onClick={() => setShowTrjCancelConfirm(true)}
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
                  {u.isTrjUpload && u.trjRetryVisible && !u.loading && (
                    <button
                      type="button"
                      disabled={!u.canRetryTrjUpload}
                      onClick={u.onRetryTrjUpload}
                      className={`flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold shadow-sm transition-all duration-200 ${
                        u.canRetryTrjUpload ? u.theme.btn : u.theme.btnDisabled
                      }`}
                    >
                      Retry
                    </button>
                  )}
                </div>
                {u.isTrjUpload && u.trjRetryVisible && !u.trjConnectionOk && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Retry will be available once the network connection is restored.
                  </p>
                )}
                {u.isTrjUpload && u.trjRetryVisible && u.trjConnectionOk && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Use Retry to stop the interrupted run and start a new TRJ process from zero.
                  </p>
                )}
                {u.isTrjUpload && !u.destinationReady && (u.projectId.trim() || u.locationId.trim()) && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Process stays disabled until Project ID and Location / Custom ID use only letters, numbers, and hyphens.
                  </p>
                )}
                {u.isTrjUpload && u.destinationReady && !u.trjSourceReady && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Process stays disabled until a GCS folder is selected.
                  </p>
                )}
                {u.isTrjUpload && u.destinationReady && u.trjSourceReady && u.trjDetection.status === "checking" && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>Checking GCS before processing.</p>
                )}
                {u.isTrjUpload && u.destinationReady && u.trjSourceReady && u.trjDetection.status === "empty" && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Process stays disabled because no TRJ files were found in the selected GCS folder.
                  </p>
                )}
                {u.isTrjUpload && u.destinationReady && u.trjSourceReady && u.trjDetection.invalidFiles?.length > 0 && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Process stays disabled until invalid TRJ files are removed or replaced.
                  </p>
                )}
                {!u.isTrjUpload && !u.isBtUpload && !u.isMetrocountUpload && !u.isDeliverableUpload && !u.destinationReady && (u.projectId.trim() || u.locationId?.trim()) && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled until both Project ID and Location / Custom ID are valid folder names.
                  </p>
                )}
                {u.isDeliverableUpload && !u.destinationReady && u.projectId.trim() && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled until Project ID is valid (digits only, e.g. 26-360050).
                  </p>
                )}
                {u.isDeliverableUpload && u.destinationReady && !u.fileItems.length && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>Add one or more files to the upload queue.</p>
                )}
                {u.isDeliverableUpload && u.destinationReady && u.fileItems.length > 0 && (u.queueDetecting || u.detecting) && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled until dimension detection finishes for all queued files.
                  </p>
                )}
                {u.isBtUpload && !u.destinationReady && u.projectId.trim() && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled until Project ID is valid (digits only, e.g. 26-360050).
                  </p>
                )}
                {u.isBtUpload && u.mixedProjectCodes && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled while selected files contain multiple project IDs.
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
                {!u.isMetrocountUpload && !u.isTrjUpload && !u.isDeliverableUpload && u.fileItems.length > 0 && u.csvValidating && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Checking manual-count CSV files for empty or corrupted data…
                  </p>
                )}
                {!u.isMetrocountUpload &&
                  !u.isTrjUpload &&
                  !u.isDeliverableUpload &&
                  u.fileItems.length > 0 &&
                  !u.csvValidating &&
                  !u.csvValidationOk && (
                    <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                      Upload stays disabled until all manual-count CSV files contain valid count data.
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
                  <p className={`mt-2 text-xs ${u.theme.warning}`}>
                    Upload stays disabled until duplicate files are removed from overlapping groups with the
                    same project scope.
                  </p>
                )}
                {u.isMetrocountUpload && u.metrocountBucketsMissingProjectId > 0 && (
                  <p className={`mt-2 text-xs ${u.theme.warning}`}>
                    {u.metrocountSingleGroupMode
                      ? "Enter a valid Project ID for this upload, or check Project ID not applicable."
                      : "Enter a valid Project ID for each group with files, or check Project ID not applicable."}
                  </p>
                )}
                {u.isMetrocountUpload && u.metrocountBucketsInvalidProjectId > 0 && (
                  <p className={`mt-2 text-xs ${u.theme.warning}`}>
                    Fix invalid Project IDs (use <span className="font-mono">YY-NNNNNN</span> format).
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

            {u.postUploadMinimalUi && !u.isMetrocountUpload && !fromHomeUpload && (
              <p className={`text-sm leading-relaxed ${u.theme.textSub}`}>
                {u.isMetrocountUpload
                  ? <>Select more MetroCount TXT files (click or drag above) to show <strong className={u.theme.text}>Upload</strong> again.</>
                  : u.filePickMode === "files" ? (
                    <>Choose more file(s) (click or drag above) to run validation and show <strong className={u.theme.text}>Upload</strong> again.</>
                  ) : (
                    <>Choose another folder (click or drag above) to run validation and show <strong className={u.theme.text}>Upload</strong> again.</>
                  )
                }
              </p>
            )}
            {u.postUploadMinimalUi && fromHomeUpload && (
              <p className={`text-sm leading-relaxed ${u.theme.textSub}`}>
                Use <strong className={u.theme.text}>Back to Upload</strong> to select another source.
              </p>
            )}
          </div> : null}
            </>
          )}
            </>
          ) : null}
        </section>

        {!isUnifiedAnalyticsTab && u.result && !(u.isBtUpload && (u.dbValidationOpen || u.dataVisualOpen)) && (!u.isMetrocountUpload || u.postUploadMinimalUi) && (
          <section className={`rounded-2xl border p-6 space-y-4 ${u.theme.card}`}>
            <div className="flex items-center justify-between gap-3">
              {u.isMetrocountUpload ? (
                <>
                  <div className="flex min-w-0 items-center gap-2">
                    <div className="h-2 w-2 shrink-0 rounded-full bg-blue-500" />
                    <h2 className={`truncate text-lg font-bold ${u.theme.text}`}>
                      {u.selectedUploadType.label}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={fromHomeUpload ? handleReturnHome : u.showMetrocountUpload}
                    className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-500"
                  >
                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" aria-hidden>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15 6l-6 6 6 6" />
                    </svg>
                    Back to Upload
                  </button>
                </>
              ) : (
                <h3 className={`text-sm font-bold uppercase tracking-wider ${u.theme.text}`}>Result</h3>
              )}
            </div>
            {!u.isTrjUpload && !u.isMetrocountUpload && u.folderSummary && !u.postUploadMinimalUi && (
              <p className={`text-xs leading-relaxed ${u.theme.textMuted}`}>
                Your selection was <strong className={u.theme.text}>{u.folderSummary.totalFiles}</strong> file
                {u.folderSummary.totalFiles === 1 ? "" : "s"}
                {u.folderSummary.nestedCount > 0
                  ? ` across ${u.folderSummary.nestedCount} subfolder path(s).`
                  : " with no nested subfolders."}
              </p>
            )}

            {u.isDeliverableUpload && u.result.registered?.length > 0 && (
              <div className={`rounded-xl border p-4 ${u.theme.success}`}>
                <p className="text-xs font-semibold uppercase tracking-wider mb-3">
                  Processed successfully
                </p>
                <ul className="space-y-2 text-sm">
                  {u.result.registered.map((row) => (
                    <li key={row.deliv_id || row.uploaded_filename} className={`rounded-lg border px-3 py-2 ${u.theme.cardInner}`}>
                      <p className={`font-mono break-all ${u.theme.text}`}>{row.uploaded_filename}</p>
                      <p className={`mt-1 text-xs ${u.theme.textSub}`}>
                        {row.deliv_type_name || "Deliverable"}
                        {row.location_index ? ` · loc ${row.location_index}` : ""}
                        {row.movement_count != null ? ` · ${row.movement_count} movement(s)` : ""}
                      </p>
                      <p className={`text-xs ${u.theme.textMuted}`}>
                        {row.parsed_format ? `format: ${row.parsed_format}` : null}
                        {row.deliv_id ? ` · Reference: ${row.deliv_id}` : null}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {u.isDeliverableUpload && u.result.parseErrors?.length > 0 && (
              <div className={`rounded-xl border p-4 ${u.theme.errBox}`}>
                <p className="text-xs font-semibold uppercase tracking-wider mb-3">Parse failures</p>
                <ul className="space-y-2 text-sm">
                  {u.result.parseErrors.map((row) => (
                    <li key={row.uploaded_filename}>
                      <span className="font-mono">{row.uploaded_filename}</span>
                      {": "}
                      {row.error}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {u.result.uploaded?.length > 0 && !u.isMetrocountUpload && !u.isDeliverableUpload && (
              <div className={`rounded-xl border p-4 ${u.theme.success}`}>
                <p className="text-xs font-semibold uppercase tracking-wider mb-3">
                  {u.isMetrocountUpload ? "Saved successfully" : "Uploaded file types"}
                </p>
                <UploadedFilesByType
                  groups={u.uploadedByExtension}
                  pickedFolderLabel={u.folderLabel}
                  theme={u.theme}
                  d={u.d}
                />
              </div>
            )}

            {u.isTrjUpload && u.result.ingest_summary && (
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
            )}

            {u.isTrjUpload && u.dbValidationOpen ? (
              <div className="space-y-3">
                <SegmentedTabs
                  tabs={[
                    { id: "results", label: "File Results" },
                    {
                      id: "analytics",
                      label: "Analytics",
                      disabled: !showTrjAnalytics,
                      badge: showTrjAnalytics ? trjAnalyticsRows.length : null,
                    },
                  ]}
                  activeId={trjResultTab}
                  onChange={setTrjResultTab}
                  d={u.d}
                />

                {trjResultTab === "results" || !showTrjAnalytics ? (
                  <TrjDbValidationPanel
                    result={u.dbValidationResult}
                    loading={u.dbValidationLoading}
                    error={u.dbValidationError}
                    onClose={u.onCloseDbValidation}
                    onRecheck={u.onRecheckDbValidation}
                    theme={u.theme}
                    d={u.d}
                  />
                ) : (
                  <TrjAnalytics analyticsRows={trjAnalyticsRows} d={u.d} validationResult={u.dbValidationResult} />
                )}
              </div>
            ) : null}

            {u.isMetrocountUpload && metrocountResultRows.length > 0 && (() => {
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
                        badge: showAnalytics ? analyticsRows.length : null,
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
                            const failed = metrocountResultRows.filter((r) => r.isFailed).length;
                            const withErrors = metrocountResultRows.filter((r) => !r.isFailed && r.validation?.status === "error").length;
                            const withWarnings = metrocountResultRows.filter((r) => !r.isFailed && r.validation?.status === "warning").length;
                            const passed = metrocountResultRows.filter((r) => !r.isFailed && r.validation?.status === "pass").length;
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
                                {(withErrors + failed) > 0 && (
                                  <span className={`text-[11px] font-semibold rounded-full border px-2.5 py-0.5 ${u.d ? "border-red-600/50 text-red-300 bg-red-950/30" : "border-red-300 text-red-700 bg-red-50"}`}>
                                    {withErrors + failed} error{(withErrors + failed) === 1 ? "" : "s"}
                                  </span>
                                )}
                              </>
                            );
                          })()}
                        </div>
                      </div>

                      {/* Per-file cards — scrollable panel */}
                      <div className={`space-y-4 mc-results-scroll ${u.d ? "mc-results-scroll--dark" : "mc-results-scroll--light"}`}>
                        {metrocountResultRows.map((row) => (
                          <div
                            key={row.id}
                            className={`rounded-2xl border overflow-hidden ${
                              row.isFailed
                                ? u.d ? "border-red-800/50" : "border-red-200"
                                : row.isDuplicateSkipped
                                  ? u.d ? "border-amber-700/40" : "border-amber-300"
                                  : row.validation?.status === "error"
                                    ? u.d ? "border-red-800/50" : "border-red-200"
                                    : row.validation?.status === "warning"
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
                                    : row.validation?.status === "error"
                                      ? u.d ? "bg-red-950/40" : "bg-red-50"
                                      : row.validation?.status === "warning"
                                        ? u.d ? "bg-amber-950/30" : "bg-amber-50"
                                        : u.d ? "bg-emerald-950/30" : "bg-emerald-50"
                              }`}
                            >
                              <div
                                className={`flex-shrink-0 h-2 w-2 rounded-full mt-0.5 ${
                                  row.isFailed || row.validation?.status === "error"
                                    ? "bg-red-500"
                                    : row.isDuplicateSkipped || row.validation?.status === "warning"
                                      ? "bg-amber-500"
                                      : "bg-emerald-500"
                                }`}
                              />
                              <div className="min-w-0 flex-1">
                                <p className={`font-mono text-xs font-semibold break-all ${u.theme.text}`}>
                                  {row.fileName}
                                </p>
                                {row.projectId ? (
                                  <p className={`mt-0.5 text-[10px] ${u.theme.textMuted}`}>
                                    Project:{" "}
                                    <span className="font-mono font-semibold text-inherit">
                                      {metrocountProjectDisplayLabel(row.projectId)}
                                    </span>
                                    {row.locIndex ? (
                                      <>
                                        {" "}
                                        · loc_index: <span className="font-mono">{row.locIndex}</span>
                                      </>
                                    ) : null}
                                  </p>
                                ) : null}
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
                                          ? row.validation?.status === "error"
                                            ? u.d ? "border-red-500/60 bg-red-900/30 text-red-200" : "border-red-300 bg-red-100 text-red-800"
                                            : u.d ? "border-orange-500/60 bg-orange-900/30 text-orange-200" : "border-orange-300 bg-orange-100 text-orange-800"
                                          : u.d ? "border-emerald-600/50 bg-emerald-900/30 text-emerald-200" : "border-emerald-300 bg-emerald-100 text-emerald-800"
                                  }`}
                                >
                                  {row.status}
                                </span>
                                {!row.isFailed && row.validation ? (
                                  <span
                                    className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${
                                      row.validation.status === "error"
                                        ? u.d ? "border-red-500/60 bg-red-900/30 text-red-200" : "border-red-300 bg-red-100 text-red-800"
                                        : row.validation.status === "warning"
                                          ? u.d ? "border-amber-500/60 bg-amber-900/30 text-amber-200" : "border-amber-300 bg-amber-100 text-amber-800"
                                          : u.d ? "border-emerald-600/50 bg-emerald-900/30 text-emerald-200" : "border-emerald-300 bg-emerald-100 text-emerald-800"
                                    }`}
                                  >
                                    {row.validation.label}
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
                                {row.validation.groupedIssues.length > 0 ? (
                                  <>
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                      {row.validation.checks.filter((check) => check.status !== "pass").map((check) => (
                                        <div
                                          key={`${row.id}-${check.key}`}
                                          className={`rounded-xl border px-3 py-2.5 flex flex-col gap-1 ${metrocountCheckTone(check.status)}`}
                                        >
                                          <span className="text-[10px] font-bold uppercase tracking-wider opacity-70">{check.label}</span>
                                          <span className="text-[12px] font-semibold">
                                            {check.status === "error" ? "✗ Error" : "⚠ Warning"}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  </>
                                ) : null}

                                {row.validation.groupedIssues.length > 0 ? (
                                  <div className="space-y-3">
                                    {(() => {
                                      const formatIssueLine = (value) => String(value || "").split("\n")[0].trim();

                                      const gapDisplayValue = (msg) => {
                                        const text = formatIssueLine(msg);
                                        const clockRange = text.match(/Gap\s+\d+min:\s*(\d{2}:\d{2})-(\d{2}:\d{2})/i);
                                        if (clockRange) return `${clockRange[1]}-${clockRange[2]}`;
                                        const isoRange = text.match(/Gap\s+\d+min:\s*(.+?)\s*->\s*(.+)$/i);
                                        if (isoRange) {
                                          const toHm = (s) => {
                                            const m = String(s || "").match(/T(\d{2}):(\d{2})/);
                                            return m ? `${m[1]}:${m[2]}` : String(s || "").trim();
                                          };
                                          return `${toHm(isoRange[1])}-${toHm(isoRange[2])}`;
                                        }
                                        const stamps = text.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/g);
                                        if (stamps && stamps.length >= 2) {
                                          return `${stamps[0].slice(11, 16)}-${stamps[1].slice(11, 16)}`;
                                        }
                                        return text;
                                      };

                                      const parseIssues = (issues) => {
                                        const result = { duplicates: [], gaps: [], nonNumeric: [], negative: [], missing: [], invalid: [], notOnHour: [], outsideDuration: [], other: [] };
                                        issues.forEach(g => {
                                          g.entries.forEach(issue => {
                                            const msg = issue.message;
                                            const msgLower = msg.toLowerCase();
                                            const severity = issue.severity;
                                            
                                            // Extract timestamps wherever they appear
                                            const timestampMatch = msg.match(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/g);
                                            const classDateMatch = msg.match(/(\d{6})\s+(\d{4})/); // YYMMDD HHMM format
                                            
                                            if (msgLower.includes('gap') || msgLower.includes('non-chronological')) {
                                              const gapValue = gapDisplayValue(msg);
                                              if (msgLower.includes('non-chronological')) {
                                                result.other.push({ severity, value: gapValue });
                                              } else {
                                                result.gaps.push({ severity, value: gapValue });
                                              }
                                            } else if (msgLower.includes('duplicate')) {
                                              if (timestampMatch && timestampMatch.length > 0) {
                                                timestampMatch.forEach(ts => result.duplicates.push({ severity, value: ts }));
                                              } else if (classDateMatch) {
                                                const dirMatch = msg.match(/direction\s+(\d+)/);
                                                const dir = dirMatch ? ` dir ${dirMatch[1]}` : '';
                                                result.duplicates.push({ severity, value: `${classDateMatch[1]} ${classDateMatch[2]}${dir}` });
                                              }
                                              // No-timestamp duplicate summaries are covered by gap->duplicate routing; skip.
                                            } else if (msgLower.includes('non-numeric') || msgLower.includes('malformed count')) {
                                              const examplesMatch = msg.match(/:\s*(.+)$/);
                                              if (examplesMatch) {
                                                const raw = examplesMatch[1].replace(/\)\s*$/, ''); // strip trailing )
                                                const examples = raw.split(/\s*\|\s*/).map(e => e.trim()).filter(Boolean);
                                                examples.forEach(ex => result.nonNumeric.push({ severity, value: ex }));
                                              } else {
                                                result.nonNumeric.push({ severity, value: msg });
                                              }
                                            } else if (msgLower.includes('negative')) {
                                              if (timestampMatch && timestampMatch.length > 0) {
                                                const valMatch = msg.match(/A=(-?\d+),\s*B=(-?\d+)/);
                                                if (valMatch) {
                                                  result.negative.push({ severity, value: `${timestampMatch[0]} -> A=${valMatch[1]}, B=${valMatch[2]}` });
                                                } else {
                                                  result.negative.push({ severity, value: msg });
                                                }
                                              } else if (classDateMatch) {
                                                const dirMatch = msg.match(/direction\s+(\d+)/);
                                                const dir = dirMatch ? ` dir ${dirMatch[1]}` : '';
                                                result.negative.push({ severity, value: `${classDateMatch[1]} ${classDateMatch[2]}${dir}` });
                                              } else {
                                                result.negative.push({ severity, value: msg });
                                              }
                                            } else if (msgLower.includes('not on the hour')) {
                                              if (timestampMatch && timestampMatch.length > 0) {
                                                result.notOnHour.push({ severity, value: timestampMatch[0] });
                                              } else {
                                                result.notOnHour.push({ severity, value: msg });
                                              }
                                            } else if (msgLower.includes('outside survey duration')) {
                                              if (timestampMatch && timestampMatch.length > 0) {
                                                result.outsideDuration.push({ severity, value: timestampMatch[0] });
                                              } else {
                                                result.outsideDuration.push({ severity, value: msg });
                                              }
                                            } else if (msgLower.includes('high count')) {
                                              if (timestampMatch && timestampMatch.length > 0) {
                                                const valMatch = msg.match(/A=(\d+),\s*B=(\d+)/);
                                                if (valMatch) {
                                                  result.other.push({ severity, value: `High count at ${timestampMatch[0]}: A=${valMatch[1]}, B=${valMatch[2]}` });
                                                } else {
                                                  result.other.push({ severity, value: msg });
                                                }
                                              } else {
                                                result.other.push({ severity, value: msg });
                                              }
                                            } else if (msgLower.includes('missing direction')) {
                                              result.other.push({ severity, value: formatIssueLine(msg) });
                                            } else if (msgLower.includes('missing') && msgLower.includes('hourly interval')) {
                                              result.missing.push({ severity, value: formatIssueLine(msg) });
                                            } else if (msgLower.includes('missing') && !msgLower.includes('gap')) {
                                              result.missing.push({ severity, value: formatIssueLine(msg) });
                                            } else if (msgLower.includes('invalid')) {
                                              if (timestampMatch && timestampMatch.length > 0) {
                                                result.invalid.push({ severity, value: timestampMatch[0] });
                                              } else if (classDateMatch) {
                                                result.invalid.push({ severity, value: `${classDateMatch[1]} ${classDateMatch[2]}` });
                                              } else {
                                                result.invalid.push({ severity, value: msg });
                                              }
                                            } else {
                                              result.other.push({ severity, value: msg });
                                            }
                                          });
                                        });
                                        return result;
                                      };
                                      const parsed = parseIssues(row.validation.groupedIssues);

                                      const renderSection = (title, items, icon) => {
                                        if (items.length === 0) return null;
                                        const hasError = items.some(i => i.severity === 'error');
                                        return (
                                          <div key={title} className={`rounded-lg border px-3 py-2 ${u.d ? 'bg-slate-800/30 border-slate-700/50' : 'bg-slate-50 border-slate-200'}`}>
                                            <div className="flex items-center gap-2 mb-1.5">
                                              <span className={hasError ? 'text-red-500' : 'text-amber-500'}>{icon}</span>
                                              <span className={`text-xs font-semibold ${u.theme.text}`}>{title}:</span>
                                            </div>
                                            <ul className="space-y-0.5 pl-5">
                                              {items.map((item, idx) => (
                                                <li key={idx} className={`text-xs font-mono break-all ${u.d ? 'text-slate-300' : 'text-slate-700'}`}>
                                                  {formatIssueLine(item.value)}
                                                </li>
                                              ))}
                                            </ul>
                                          </div>
                                        );
                                      };
                                      return (
                                        <>
                                          {renderSection('Duplicate Timestamps', parsed.duplicates, '✗')}
                                          {renderSection('Time Gaps', parsed.gaps, '⚠')}
                                          {renderSection('Non-Numeric Values', parsed.nonNumeric, '✗')}
                                          {renderSection('Negative Values', parsed.negative, '✗')}
                                          {renderSection('Timestamps Not On Hour', parsed.notOnHour, '✗')}
                                          {renderSection('Timestamps Outside Survey Duration', parsed.outsideDuration, '✗')}
                                          {renderSection('Missing Data', parsed.missing, '⚠')}
                                          {renderSection('Invalid Data', parsed.invalid, '✗')}
                                          {renderSection('Other Issues', parsed.other, '⚠')}
                                        </>
                                      );
                                    })()}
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
                        ))}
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

            {!u.isTrjUpload && !u.isMetrocountUpload && u.result.skipped?.length > 0 && (
              <div className={`rounded-xl border p-4 ${u.theme.warning}`}>
                <p className="text-xs font-semibold uppercase tracking-wider mb-2">Skipped (validation)</p>
                <ul className="text-xs space-y-1 max-h-40 overflow-y-auto">
                  {u.result.skipped.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </div>
            )}

            {(u.result.errorItems?.length ?? 0) > 0 && !u.isMetrocountUpload && (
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
                            Technical details (for support)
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
      )}
      </main>
      <footer
        className={`fixed bottom-0 right-0 z-20 h-10 border-t transition-[left] duration-200 ${u.theme.bg} ${
          u.d ? "border-[#1e3052]" : "border-[#c5d0de]"
        }`}
        style={{ left: "calc(var(--bt-tools-nav-w, 0px) + var(--bt-file-sidebar-w, 0px))" }}
      >
        <div className={`${APP_SHELL} flex h-full items-center`} style={APP_SHELL_STYLE}>
          <div
            className={`flex w-full flex-col gap-0.5 text-[11px] leading-tight sm:flex-row sm:items-center sm:justify-between ${
              u.d ? "text-slate-400" : "text-slate-500"
            }`}
          >
            <span>Version: {footerVersion}</span>
            <span>Created by: ORO</span>
          </div>
        </div>
      </footer>
      </>
    </BtAppFileSidebarProvider>
  );
}
