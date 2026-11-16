import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { browseGcs, searchTrjPaths } from "../api/gcs.js";
import {
  checkTrjExisting,
  detectTrjFiles,
  fetchAlgReportIntervals,
  fetchSavedAlgReport,
  saveAlgReportIntervals,
  fetchTrjAnalyticsRows,
  ingestTrjFromGcs,
  ingestTrjFromLocal,
  validateTrjJobTransData,
} from "../api/upload.js";
import { newRequestId } from "../lib/executeResumableUpload.js";
import { startUploadConnectivityWatch } from "../lib/connectivityProbe.js";
import { friendlyTopLevelApiError } from "../lib/uploadErrors.js";
import {
  buildDestinationPrefix,
  extractProjectCodeFromTrjFolder,
  inferTrjProjectIdFromLocalFolder,
  isTrjIdInput,
  sanitizeTrjIdInput,
} from "../lib/uploadClassification.js";
import { algClassSheetsOf, algResultFromTrj, trjDatesForReport, trjMovementsForReport } from "../lib/algReportBatch.js";
import { cloudFolderCountsFromDetect } from "../lib/trjLocationIds.js";
import { TRJ_INGEST_ENGINE } from "../lib/featureFlags.js";
import { trjExpectsSplitAnalytics } from "../lib/analyticsPerformance.js";
import {
  partitionLocalTrjItems,
  trjSkipObjectNames,
  trjSkippedObjectLabels,
  trjValidFilesReady,
} from "../lib/trjInvalidFiles.js";
import { useRawUploadNetworkGate } from "./useUploadConnectivityGate.js";
import { useTrjLocationIdDetection } from "./useTrjLocationIdDetection.js";

const EMPTY_TRJ_DETECTION = {
  status: "idle",
  count: 0,
  totalCount: 0,
  folderCounts: [],
  invalidFiles: [],
  message: "",
  sourcePrefix: "",
};

const EMPTY_TRJ_BROWSE = {
  status: "idle",
  folders: [],
  objects: [],
  folderSummary: {},
  folderSummaryLoading: {},
  folderSummaryError: {},
  message: "",
};

const ROOT_PREFIX = "";
const HIDDEN_TRJ_ROOT_FOLDERS = new Set(["ALG TEST (VIKRAM)", "archive"]);

function trjFolderLabel(prefix) {
  const parts = String(prefix || "").replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] || "bucket root";
}

function isHiddenTrjRootFolder(prefix) {
  const parts = String(prefix || "").replace(/\\/g, "/").split("/").filter(Boolean);
  return parts.length === 1 && HIDDEN_TRJ_ROOT_FOLDERS.has(parts[0]);
}

function trjDbFileOnlyMissingIntervals(file) {
  const c = file?.issue_counts || {};
  return (
    (c.missing_intervals || 0) > 0 &&
    (c.empty_cells || 0) === 0 &&
    (c.decimal_count_cells || 0) === 0 &&
    (c.negative_count_cells || 0) === 0 &&
    (c.invalid_numeric_cells || 0) === 0 &&
    (c.null_count_values || 0) === 0 &&
    (c.db_missing_intervals || 0) === 0
  );
}

function mergeSelectedTrjLocationPayloads(payloads, { runTransId, fallbackFileCount = 0 } = {}) {
  const usablePayloads = (payloads || []).filter(Boolean);
  const allFiles = usablePayloads.flatMap((payload) => (
    Array.isArray(payload) ? payload : (Array.isArray(payload.results) ? payload.results : [])
  ));
  const aggregated = usablePayloads.some((payload) => payload?.analytics_mode === "aggregated");
  let results;
  let filesChecked;

  if (aggregated) {
    results = allFiles.length
      ? [{
        object_name: "",
        file_name: "All TRJ files",
        trans_id: runTransId || usablePayloads.find((payload) => payload?.run_trans_id)?.run_trans_id,
        rows: allFiles.flatMap((file) => Array.isArray(file?.rows) ? file.rows : []),
      }]
      : [];
    filesChecked = Number(fallbackFileCount)
      || Math.max(0, ...usablePayloads.map((payload) => Number(payload?.files_checked) || 0));
  } else {
    const byFile = new Map();
    for (const file of allFiles) {
      const key = String(file?.trans_id || file?.object_name || file?.file_name || byFile.size);
      const current = byFile.get(key);
      if (!current) {
        byFile.set(key, {
          ...file,
          rows: Array.isArray(file?.rows) ? [...file.rows] : [],
          issues: { ...(file?.issues || {}) },
          issue_counts: { ...(file?.issue_counts || {}) },
        });
      } else {
        current.rows.push(...(Array.isArray(file?.rows) ? file.rows : []));
        for (const [issueType, issues] of Object.entries(file?.issues || {})) {
          const currentIssues = current.issues[issueType] || [];
          current.issues[issueType] = [...currentIssues, ...issues];
        }
        for (const [issueType, count] of Object.entries(file?.issue_counts || {})) {
          current.issue_counts[issueType] = (Number(current.issue_counts[issueType]) || 0) + (Number(count) || 0);
        }
      }
    }
    results = [...byFile.values()];
    filesChecked = results.length;
  }

  return {
    ...(usablePayloads[0] || {}),
    run_trans_id: runTransId || usablePayloads.find((payload) => payload?.run_trans_id)?.run_trans_id || null,
    results,
    analytics_mode: aggregated ? "aggregated" : "per_file",
    analytics_rows_included: usablePayloads.every((payload) => payload?.analytics_rows_included !== false),
    files_checked: filesChecked,
  };
}

function selectedTrjValidationPayload(data, locationIds, runTransId, fileCount) {
  const zonePayloads = locationIds
    .map((_, index) => data?.zone_validations?.[String(index)])
    .filter(Boolean);
  if (!zonePayloads.length) {
    return { ...data, results: [], run_issues: {} };
  }
  const merged = mergeSelectedTrjLocationPayloads(zonePayloads, { runTransId, fallbackFileCount: fileCount });
  const issueKeys = new Set(zonePayloads.flatMap((payload) => Object.keys(payload?.run_issues || {})));
  const runIssues = Object.fromEntries([...issueKeys].map((key) => [
    key,
    zonePayloads.flatMap((payload) => payload?.run_issues?.[key] || []),
  ]));
  return {
    ...data,
    ...merged,
    zone_validations: data.zone_validations,
    run_issues: runIssues,
  };
}

function selectedTrjLocationIds(locationIds) {
  return (Array.isArray(locationIds) ? locationIds : [])
    .map((value) => String(value || "").trim())
    .filter(Boolean);
}

function browserOnline() {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

function isTrjConnectionDropError(err) {
  if (!err) return false;
  const msg = String(err?.message || "").toLowerCase();
  const code = String(err?.code || "").toUpperCase();
  return (
    code === "JOB_CONNECTION_LOST" ||
    code === "NETWORK_CONNECTION_LOST" ||
    code === "ERR_NETWORK" ||
    msg.includes("no internet connection") ||
    msg.includes("network error") ||
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("load failed")
  );
}

function isTrjRetryableInterruptionError(err) {
  return isTrjConnectionDropError(err);
}

export function useTrjUpload({
  d,
  theme,
  inputCls,
  labelCls,
  isDarkMode,
  setIsDarkMode,
  activeUploadTab,
  onSwitchUploadTab,
  selectedUploadType,
}) {
  const isTrjUpload = activeUploadTab === "trj";
  const {
    networkInterruptionActive,
    markNetworkInterruption,
    clearNetworkInterruption,
    uploadOnlineReady,
    uploadWaitingForReconnect,
  } = useRawUploadNetworkGate(isTrjUpload);
  const [projectId, setProjectId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [additionalLocationIds, setAdditionalLocationIds] = useState([]);
  const [loading, setLoading] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [trjOnline, setTrjOnline] = useState(browserOnline);
  const [trjConnectionOk, setTrjConnectionOk] = useState(true);
  const trjRequestIdRef = useRef("");
  const trjProcessingRef = useRef(false);
  const trjWaitGenerationRef = useRef(0);
  const trjProbeRunningRef = useRef(false);
  const trjProbeFailuresRef = useRef(0);
  const trjCancelOnCloseSentRef = useRef(false);
  const trjLastProgressAtRef = useRef(0);
  const trjWatchdogProbeFailuresRef = useRef(0);
  // Aborts the active /trj-ingest/stream fetch when the user cancels or retries.
  const trjWaitAbortRef = useRef(null);
  const trjSyncIngestActiveRef = useRef(false);
  const trjExistingIntentRef = useRef(null); // "folders" | "process" | null
  const trjExistingCacheRef = useRef(null);
  const [trjExistingMatches, setTrjExistingMatches] = useState([]);
  const [showTrjExistingModal, setShowTrjExistingModal] = useState(false);
  const [trjExistingChecking, setTrjExistingChecking] = useState(false);
  const [bannerAlert, setBannerAlert] = useState(null);
  const [result, setResult] = useState(null);
  const [postUploadMinimalUi, setPostUploadMinimalUi] = useState(false);
  const [trjProgress, setTrjProgress] = useState(0);
  const [trjStatusLabel, setTrjStatusLabel] = useState("");
  const [trjDetection, setTrjDetection] = useState(EMPTY_TRJ_DETECTION);
  const [trjBrowsePrefix, setTrjBrowsePrefix] = useState(ROOT_PREFIX);
  const [trjBrowse, setTrjBrowse] = useState(EMPTY_TRJ_BROWSE);
  const [trjFocusedBrowsePrefixes, setTrjFocusedBrowsePrefixes] = useState([]);
  const [trjSourcePrefixes, setTrjSourcePrefixes] = useState([]);
  const [trjPendingFolderPrefixes, setTrjPendingFolderPrefixes] = useState([]);
  const [trjSearchTerm, setTrjSearchTerm] = useState("");
  const [trjSearchResults, setTrjSearchResults] = useState([]);
  const [trjSearchLoading, setTrjSearchLoading] = useState(false);
  const [trjSearchStarted, setTrjSearchStarted] = useState(false);
  const [trjSearchStopped, setTrjSearchStopped] = useState(false);
  const [trjSearchError, setTrjSearchError] = useState("");
  const trjSearchAbortRef = useRef(null);
  const trjSearchDebounceRef = useRef(null);
  const [trjLocalMode, setTrjLocalMode] = useState(false);
  const [trjLocalItems, setTrjLocalItems] = useState([]);
  const [folderLabel, setFolderLabel] = useState("");
  const trjFolderSummaryControllers = useRef(new Map());
  const trjFolderDetectionCache = useRef(new Map());
  const [dbValidationOpen, setDbValidationOpen] = useState(false);
  const [dbValidationLoading, setDbValidationLoading] = useState(false);
  const [dbValidationResult, setDbValidationResult] = useState(null);
  const [dbValidationError, setDbValidationError] = useState(null);
  const [dbAnalyticsLoading, setDbAnalyticsLoading] = useState(false);
  const [dbAnalyticsResult, setDbAnalyticsResult] = useState(null);
  const [dbAnalyticsError, setDbAnalyticsError] = useState(null);
  const [algReportLoading, setAlgReportLoading] = useState(false);
  const [algReportResult, setAlgReportResult] = useState(null);
  const [algReportError, setAlgReportError] = useState(null);
  const [algReportSaving, setAlgReportSaving] = useState(false);
  const [algReportSaveError, setAlgReportSaveError] = useState(null);
  const [algReportSavedLoading, setAlgReportSavedLoading] = useState(false);
  const [algReportSavedResult, setAlgReportSavedResult] = useState(null);
  const [algReportSavedError, setAlgReportSavedError] = useState(null);
  const [dbValidationAck, setDbValidationAck] = useState({});
  const dbValidationGen = useRef(0);
  const dbAnalyticsGen = useRef(0);
  const algReportGen = useRef(0);
  const algReportSavedGen = useRef(0);

  const projectPathSegments = useMemo(() => {
    const trimmed = projectId.trim();
    return isTrjIdInput(trimmed) ? [trimmed] : null;
  }, [projectId]);
  const destinationPrefix = useMemo(
    () => buildDestinationPrefix(projectPathSegments, locationId),
    [projectPathSegments, locationId]
  );
  const locationIds = [locationId, ...additionalLocationIds];
  const projectIdValid = Boolean(projectPathSegments);
  const locationIdValid = isTrjIdInput(locationId);
  const locationIdsValid = locationIds.every((value) => isTrjIdInput(value));
  const destinationReady = projectIdValid && locationIdsValid;
  const {
    detectLocalLocationIds,
    detectedLocationIds,
    locationIdsNotFound,
    locationIdsEdited,
  } = useTrjLocationIdDetection({
    locationIds,
    setLocationId,
    setAdditionalLocationIds,
    trjLocalMode,
    trjSourcePrefixes,
    trjDetection,
  });
  const [localTrjPartition, setLocalTrjPartition] = useState({ validItems: [], invalidFiles: [] });
  const localTrjItemsRef = useRef(trjLocalItems);
  localTrjItemsRef.current = trjLocalItems;
  const trjInvalidFiles = trjLocalMode ? localTrjPartition.invalidFiles : (trjDetection.invalidFiles || []);
  const trjSourceReady = trjLocalMode ? trjLocalItems.length > 0 : trjSourcePrefixes.length > 0;
  const trjSourcePrefix = trjLocalMode ? folderLabel : (trjSourcePrefixes[0] || "");
  const trjFilesReady = trjLocalMode
    ? trjDetection.status !== "checking" && localTrjPartition.validItems.length > 0
    : trjValidFilesReady({
        validCount: trjDetection.count,
        detectionStatus: trjDetection.status,
      });

  const trjBrowseCrumbs = useMemo(() => {
    const parts = trjBrowsePrefix.replace(/\\/g, "/").split("/").filter(Boolean);
    const crumbs = [{ label: "Bucket root", prefix: ROOT_PREFIX }];
    return crumbs.concat(parts.map((part, index) => ({
      label: part,
      prefix: `${parts.slice(0, index + 1).join("/")}/`,
    })));
  }, [trjBrowsePrefix]);
  const canConfirmTrjFolderSelection = trjPendingFolderPrefixes.length > 0;
  const trjFolderSelected = (prefix) => {
    const normalized = String(prefix || "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
    return trjSourcePrefixes.includes(normalized);
  };
  const trjFolderPending = (prefix) => {
    const normalized = String(prefix || "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
    return trjPendingFolderPrefixes.includes(normalized);
  };
  const trjSearchQuery = trjSearchTerm.trim().toLowerCase();
  const normalizeTrjPrefix = (prefix) =>
    String(prefix || "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
  const trjBrowseFolders = trjFocusedBrowsePrefixes.length
    ? trjBrowse.folders.filter((folder) => trjFocusedBrowsePrefixes.includes(normalizeTrjPrefix(folder)))
    : trjBrowse.folders;
  const stopTrjSearch = (markStopped = false) => {
    if (trjSearchDebounceRef.current) {
      window.clearTimeout(trjSearchDebounceRef.current);
      trjSearchDebounceRef.current = null;
    }
    trjSearchAbortRef.current?.abort();
    trjSearchAbortRef.current = null;
    setTrjSearchLoading(false);
    if (markStopped && trjSearchQuery) setTrjSearchStopped(true);
  };
  const trjFolderSummaryKey = (prefix) => normalizeTrjPrefix(prefix);
  const trjFolderSummary = (prefix) => trjBrowse.folderSummary?.[trjFolderSummaryKey(prefix)] || null;
  const trjFolderSummaryLoading = (prefix) => Boolean(trjBrowse.folderSummaryLoading?.[trjFolderSummaryKey(prefix)]);
  const trjFolderSummaryError = (prefix) => Boolean(trjBrowse.folderSummaryError?.[trjFolderSummaryKey(prefix)]);
  const trjDetectionFromCachedFolders = (prefixes) => {
    const selected = (prefixes || []).map(trjFolderSummaryKey).filter(Boolean);
    if (!selected.length) return null;
    const cached = selected.map((prefix) => trjFolderDetectionCache.current.get(prefix));
    if (cached.some((data) => !data)) return null;

    const count = cached.reduce((sum, data) => sum + Number(data?.trj_file_count || 0), 0);
    const totalCount = cached.reduce(
      (sum, data) => sum + Number(data?.total_detected_trj_file_count || data?.trj_file_count || 0),
      0
    );
    const invalidFiles = cached.flatMap((data) =>
      Array.isArray(data?.invalid_trj_files) ? data.invalid_trj_files : []
    );
    return {
      status: count > 0 ? "ready" : invalidFiles.length > 0 ? "invalid" : "empty",
      count,
      totalCount,
      folderCounts: cached.flatMap((data, index) => cloudFolderCountsFromDetect(data, selected[index])),
      invalidFiles,
      message:
        count > 0
          ? `${count} TRJ file${count === 1 ? "" : "s"} detected.`
          : invalidFiles.length > 0
            ? `${invalidFiles.length} invalid TRJ file${invalidFiles.length === 1 ? "" : "s"} found.`
            : "No existing TRJ files found in GCS.",
      sourcePrefix: selected.join(";"),
    };
  };
  const trjBrowseMessage = trjSearchQuery
    ? `No project folders match "${trjSearchTerm.trim()}".`
    : trjBrowse.message;

  const dbFileAcknowledged = (file) => Boolean(dbValidationAck[file?.object_name || ""]);
  const dbFileEffectivelyOk = (file) =>
    Boolean(file?.ok) || (trjDbFileOnlyMissingIntervals(file) && dbFileAcknowledged(file));

  const dbValidationIssueCount = useMemo(() => {
    if (!dbValidationResult) return 0;
    const files = dbValidationResult.results || [];
    return files.reduce((sum, file) => {
      if (dbFileEffectivelyOk(file)) return sum;
      return (
        sum +
        Object.values(file.issue_counts || {}).reduce(
          (acc, n) => acc + (typeof n === "number" ? n : 0),
          0
        )
      );
    }, 0);
  }, [dbValidationResult, dbValidationAck]);

  const dbValidationHasIssues = useMemo(() => {
    if (!dbValidationResult) return null;
    const files = dbValidationResult.results || [];
    const effectiveFilesWithIssues = files.filter((f) => !dbFileEffectivelyOk(f)).length;
    return !dbValidationLoading &&
      ((dbValidationResult.files_checked || 0) > 0 || dbValidationResult.run_trans_id)
      ? effectiveFilesWithIssues > 0
      : null;
  }, [dbValidationResult, dbValidationLoading, dbValidationAck]);

  const resetDbValidation = () => {
    dbValidationGen.current += 1;
    dbAnalyticsGen.current += 1;
    setDbValidationOpen(false);
    setDbValidationLoading(false);
    setDbValidationResult(null);
    setDbValidationError(null);
    setDbAnalyticsLoading(false);
    setDbAnalyticsResult(null);
    setDbAnalyticsError(null);
    setDbValidationAck({});
  };

  const abortTrjWait = () => {
    if (trjWaitAbortRef.current) {
      trjWaitAbortRef.current.abort();
      trjWaitAbortRef.current = null;
    }
  };

  /** Same recovery path as BT raw upload: abort stream, surface network panel, stop loading. */
  const handleTrjNetworkLost = useCallback(() => {
    trjWaitGenerationRef.current += 1;
    abortTrjWait();
    trjSyncIngestActiveRef.current = false;
    trjProcessingRef.current = false;
    markNetworkInterruption();
    setLoading(false);
    setCanceling(false);
    setTrjProgress(0);
    setTrjStatusLabel("");
    setResult(null);
    setPostUploadMinimalUi(false);
    setBannerAlert(null);
    setTrjConnectionOk(false);
  }, [markNetworkInterruption]);

  const resetUploadSession = () => {
    trjWaitGenerationRef.current += 1;
    abortTrjWait();
    setBannerAlert(null);
    setResult(null);
    setPostUploadMinimalUi(false);
    clearNetworkInterruption();
    setTrjConnectionOk(true);
    trjProbeFailuresRef.current = 0;
    trjWatchdogProbeFailuresRef.current = 0;
    trjLastProgressAtRef.current = 0;
    trjSyncIngestActiveRef.current = false;
    setTrjProgress(0);
    setTrjStatusLabel("");
    setLoading(false);
    setCanceling(false);
    trjProcessingRef.current = false;
    trjCancelOnCloseSentRef.current = false;
    trjRequestIdRef.current = "";
    resetDbValidation();
  };

  const resetTrjSelection = () => {
    for (const controller of trjFolderSummaryControllers.current.values()) controller.abort();
    trjFolderSummaryControllers.current.clear();
    trjFolderDetectionCache.current.clear();
    setTrjSourcePrefixes([]);
    setTrjPendingFolderPrefixes([]);
    setTrjFocusedBrowsePrefixes([]);
    setTrjBrowsePrefix(ROOT_PREFIX);
    setTrjSearchTerm("");
    setTrjDetection(EMPTY_TRJ_DETECTION);
    setTrjLocalMode(false);
    setTrjLocalItems([]);
    setFolderLabel("");
  };

  const ingestLocalFromHome = (items, rootName) => {
    resetTrjSelection();
    resetUploadSession();
    const projectCode = inferTrjProjectIdFromLocalFolder(items, rootName);
    setProjectId(projectCode ? sanitizeTrjIdInput(projectCode) : "");
    detectLocalLocationIds(items, rootName);
    setTrjLocalMode(true);
    setTrjLocalItems(items);
    setFolderLabel(rootName);
    setLocalTrjPartition({ validItems: [], invalidFiles: [] });
    setTrjDetection({
      status: "checking",
      count: 0,
      totalCount: items.length,
      folderCounts: [],
      invalidFiles: [],
      message: "",
      sourcePrefix: rootName,
    });
  };

  useEffect(() => {
    if (!trjLocalMode) {
      setLocalTrjPartition({ validItems: [], invalidFiles: [] });
      return undefined;
    }
    const items = trjLocalItems;
    let cancelled = false;
    setTrjDetection((previous) => ({
      ...previous,
      status: "checking",
      totalCount: items.length,
    }));
    partitionLocalTrjItems(items).then((result) => {
      if (cancelled || localTrjItemsRef.current !== items) return;
      setLocalTrjPartition(result);
      setTrjDetection({
        status: result.validItems.length > 0 ? "ready" : result.invalidFiles.length > 0 ? "invalid" : "empty",
        count: result.validItems.length,
        totalCount: items.length,
        folderCounts: [],
        invalidFiles: result.invalidFiles,
        message: "",
        sourcePrefix: folderLabel,
      });
    }).catch(() => {
      if (cancelled || localTrjItemsRef.current !== items) return;
      setLocalTrjPartition({ validItems: [], invalidFiles: [] });
      setTrjDetection({
        status: "error",
        count: 0,
        totalCount: items.length,
        folderCounts: [],
        invalidFiles: [],
        message: "Could not check local TRJ files.",
        sourcePrefix: folderLabel,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [trjLocalMode, trjLocalItems, folderLabel]);

  const setTrjZoneLocationId = (zoneIndex, value) => {
    if (zoneIndex === 0) {
      setLocationId(value);
      return;
    }
    setAdditionalLocationIds((previous) => {
      const next = [...previous];
      next[zoneIndex - 1] = value;
      return next;
    });
  };

  const clearTrjFolderSummary = (prefix) => {
    const key = trjFolderSummaryKey(prefix);
    const controller = trjFolderSummaryControllers.current.get(key);
    if (controller) {
      controller.abort();
      trjFolderSummaryControllers.current.delete(key);
    }
    trjFolderDetectionCache.current.delete(key);
    setTrjBrowse((prev) => {
      const folderSummary = { ...(prev.folderSummary || {}) };
      const folderSummaryLoading = { ...(prev.folderSummaryLoading || {}) };
      const folderSummaryError = { ...(prev.folderSummaryError || {}) };
      delete folderSummary[key];
      delete folderSummaryLoading[key];
      delete folderSummaryError[key];
      return { ...prev, folderSummary, folderSummaryLoading, folderSummaryError };
    });
  };

  const countTrjFolderSummary = (prefix) => {
    const key = trjFolderSummaryKey(prefix);
    if (!key) return;
    const previousController = trjFolderSummaryControllers.current.get(key);
    if (previousController) previousController.abort();

    const controller = new AbortController();
    trjFolderSummaryControllers.current.set(key, controller);
    setTrjBrowse((prev) => ({
      ...prev,
      folderSummary: { ...(prev.folderSummary || {}) },
      folderSummaryLoading: { ...(prev.folderSummaryLoading || {}), [key]: true },
      folderSummaryError: { ...(prev.folderSummaryError || {}), [key]: false },
    }));

    detectTrjFiles({ project_id: "", location_id: "", source_prefix: key }, newRequestId())
      .then((data) => {
        const valid_trj_count = Number(data?.trj_file_count || 0);
        const invalid_trj_count = Array.isArray(data?.invalid_trj_files) ? data.invalid_trj_files.length : 0;
        if (controller.signal.aborted) return;
        trjFolderDetectionCache.current.set(key, data);
        setTrjBrowse((prev) => {
          const folderSummaryLoading = { ...(prev.folderSummaryLoading || {}) };
          const folderSummaryError = { ...(prev.folderSummaryError || {}) };
          delete folderSummaryLoading[key];
          delete folderSummaryError[key];
          return {
            ...prev,
            folderSummary: {
              ...(prev.folderSummary || {}),
              [key]: { valid_trj_count, invalid_trj_count },
            },
            folderSummaryLoading,
            folderSummaryError,
          };
        });
      })
      .catch((err) => {
        if (err?.name === "CanceledError" || err?.code === "ERR_CANCELED" || controller.signal.aborted) return;
        setTrjBrowse((prev) => {
          const folderSummaryLoading = { ...(prev.folderSummaryLoading || {}) };
          delete folderSummaryLoading[key];
          return {
            ...prev,
            folderSummaryLoading,
            folderSummaryError: { ...(prev.folderSummaryError || {}), [key]: true },
          };
        });
        console.warn("[trj-count]", err?.message || err);
      })
      .finally(() => {
        if (trjFolderSummaryControllers.current.get(key) === controller) {
          trjFolderSummaryControllers.current.delete(key);
        }
      });
  };

  useEffect(() => {
    if (!isTrjUpload) return;

    const controller = new AbortController();
    setTrjBrowse((prev) => ({ ...prev, status: "loading", message: "Loading folders..." }));
    browseGcs(trjBrowsePrefix, controller.signal, false, 2000)
      .then((data) => {
        const rawFolders = Array.isArray(data?.folders) ? data.folders : [];
        const folders = trjBrowsePrefix
          ? rawFolders
          : rawFolders.filter((folder) => !isHiddenTrjRootFolder(folder));
        const objects = Array.isArray(data?.objects) ? data.objects : [];
        setTrjBrowse({
          status: "ready",
          folders,
          objects,
          folderSummary: {},
          folderSummaryLoading: {},
          folderSummaryError: {},
          message: folders.length ? "" : "No child folders found here.",
        });
      })
      .catch((err) => {
        if (err?.name === "CanceledError" || err?.code === "ERR_CANCELED") return;
        setTrjBrowse({
          status: "error",
          folders: [],
          objects: [],
          folderSummary: {},
          folderSummaryLoading: {},
          folderSummaryError: {},
          message: err?.message || "Could not browse GCS folders.",
        });
      });

    return () => {
      controller.abort();
    };
  }, [isTrjUpload, trjBrowsePrefix]);

  useEffect(() => {
    if (!isTrjUpload || !trjSearchQuery) {
      setTrjSearchResults([]);
      setTrjSearchLoading(false);
      setTrjSearchStarted(false);
      setTrjSearchStopped(false);
      setTrjSearchError("");
      return undefined;
    }

    const controller = new AbortController();
    let cancelled = false;
    trjSearchAbortRef.current = controller;
    setTrjSearchResults([]);
    setTrjSearchLoading(false);
    setTrjSearchStarted(false);
    setTrjSearchStopped(false);
    setTrjSearchError("");

    trjSearchDebounceRef.current = window.setTimeout(() => {
      trjSearchDebounceRef.current = null;
      setTrjSearchStarted(true);
      setTrjSearchLoading(true);

      void (async () => {
        let pageToken = null;
        const seen = new Set();
        do {
          const page = await searchTrjPaths(trjSearchQuery, trjBrowsePrefix, pageToken, controller.signal);
          if (cancelled || controller.signal.aborted) return;
          const matches = Array.isArray(page?.matches) ? page.matches : [];
          const freshMatches = matches.filter((match) => {
            const key = `${match.kind}:${match.path}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
          if (freshMatches.length) setTrjSearchResults((previous) => [...previous, ...freshMatches]);
          pageToken = page?.next_page_token || null;
        } while (pageToken && !cancelled && !controller.signal.aborted);

        if (!cancelled && !controller.signal.aborted) setTrjSearchLoading(false);
      })().catch((err) => {
        if (cancelled || controller.signal.aborted || err?.name === "CanceledError" || err?.code === "ERR_CANCELED") return;
        setTrjSearchError(err?.response?.data?.detail || err?.message || "Could not search GCS.");
        setTrjSearchLoading(false);
      });
    }, 2000);

    return () => {
      cancelled = true;
      if (trjSearchDebounceRef.current) {
        window.clearTimeout(trjSearchDebounceRef.current);
        trjSearchDebounceRef.current = null;
      }
      controller.abort();
      if (trjSearchAbortRef.current === controller) trjSearchAbortRef.current = null;
    };
  }, [isTrjUpload, trjBrowsePrefix, trjSearchQuery]);

  useEffect(() => {
    if (!isTrjUpload || trjSourcePrefixes.length === 0) {
      setTrjDetection(EMPTY_TRJ_DETECTION);
      return;
    }

    const cachedDetection = trjDetectionFromCachedFolders(trjSourcePrefixes);
    if (cachedDetection) {
      setTrjDetection(cachedDetection);
      return;
    }

    let cancelled = false;
    const requestId = newRequestId();
    setTrjDetection({
      ...EMPTY_TRJ_DETECTION,
      status: "checking",
      message: "Checking GCS for TRJ files...",
      sourcePrefix: trjSourcePrefixes.join(";"),
    });

    const timer = window.setTimeout(async () => {
      try {
        const data = await detectTrjFiles(
          {
            project_id: projectId.trim(),
            location_id: locationId.trim(),
            source_prefix: trjSourcePrefixes[0],
            source_prefixes: trjSourcePrefixes,
          },
          requestId
        );
        if (cancelled) return;
        const count = Number(data?.trj_file_count || 0);
        const invalidFiles = Array.isArray(data?.invalid_trj_files) ? data.invalid_trj_files : [];
        setTrjDetection({
          status: count > 0 ? "ready" : invalidFiles.length > 0 ? "invalid" : "empty",
          count,
          totalCount: Number(data?.total_detected_trj_file_count || count),
          folderCounts: Array.isArray(data?.folder_counts) ? data.folder_counts : [],
          invalidFiles,
          message:
            data?.message ||
            (count > 0
              ? `${count} TRJ file${count === 1 ? "" : "s"} detected.`
              : "No existing TRJ files found in GCS."),
          sourcePrefix: data?.source_prefix || trjSourcePrefixes.join(";"),
        });
      } catch (err) {
        if (cancelled) return;
        setTrjDetection({
          ...EMPTY_TRJ_DETECTION,
          status: "error",
          message: err?.message || "Could not check GCS for TRJ files.",
          sourcePrefix: trjSourcePrefixes.join(";"),
        });
      }
    }, 450);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isTrjUpload, trjSourcePrefixes]);

  useEffect(() => {
    if (isTrjUpload) return;
    setShowTrjExistingModal(false);
    setTrjExistingMatches([]);
    trjExistingIntentRef.current = null;
  }, [isTrjUpload]);

  useEffect(() => {
    if (!isTrjUpload) return undefined;
    const syncOnline = () => setTrjOnline(browserOnline());
    syncOnline();
    window.addEventListener("online", syncOnline);
    window.addEventListener("offline", syncOnline);
    // Poll while an upload is active or while we are waiting for Retry after a
    // disconnect — online/offline events are sometimes late or missed after
    // DevTools/network toggles, and loading is already false in the retry wait.
    const timer = loading ? window.setInterval(syncOnline, 500) : null;
    return () => {
      if (timer) window.clearInterval(timer);
      window.removeEventListener("online", syncOnline);
      window.removeEventListener("offline", syncOnline);
    };
  }, [isTrjUpload, loading]);

  useEffect(() => {
    const cancelActiveTrjJob = () => {
      if (!trjProcessingRef.current || trjCancelOnCloseSentRef.current) return;
      trjCancelOnCloseSentRef.current = true;
      trjWaitGenerationRef.current += 1;
      abortTrjWait();
      trjSyncIngestActiveRef.current = false;
      trjProcessingRef.current = false;
    };

    window.addEventListener("pagehide", cancelActiveTrjJob);
    window.addEventListener("beforeunload", cancelActiveTrjJob);
    return () => {
      window.removeEventListener("pagehide", cancelActiveTrjJob);
      window.removeEventListener("beforeunload", cancelActiveTrjJob);
    };
  }, []);

  const onOpenTrjFolder = (prefix) => {
    stopTrjSearch();
    const normalized = String(prefix || "").replace(/\\/g, "/").replace(/^\/+/, "");
    for (const controller of trjFolderSummaryControllers.current.values()) controller.abort();
    trjFolderSummaryControllers.current.clear();
    trjFolderDetectionCache.current.clear();
    setTrjSearchTerm("");
    setTrjFocusedBrowsePrefixes([]);
    setTrjSourcePrefixes([]);
    setTrjPendingFolderPrefixes([]);
    setTrjDetection(EMPTY_TRJ_DETECTION);
    resetUploadSession();
    setTrjBrowsePrefix(normalized ? (normalized.endsWith("/") ? normalized : `${normalized}/`) : ROOT_PREFIX);
  };

  const onToggleTrjFolderPending = (prefix) => {
    stopTrjSearch(true);
    const normalized = normalizeTrjPrefix(prefix);
    if (trjSourcePrefixes.length) {
      const wasSelected = trjSourcePrefixes.includes(normalized);
      const next = wasSelected
        ? trjSourcePrefixes.filter((item) => item !== normalized)
        : [...trjSourcePrefixes, normalized];
      setTrjSourcePrefixes([]);
      setTrjPendingFolderPrefixes(next);
      setTrjFocusedBrowsePrefixes([]);
      if (wasSelected) clearTrjFolderSummary(normalized);
      else countTrjFolderSummary(normalized);
      setProjectId("");
      setLocationId("");
      setAdditionalLocationIds([]);
      setTrjDetection(EMPTY_TRJ_DETECTION);
      resetUploadSession();
      return;
    }
    if (trjPendingFolderPrefixes.includes(normalized)) {
      clearTrjFolderSummary(normalized);
      setTrjPendingFolderPrefixes((prev) => prev.filter((item) => item !== normalized));
      return;
    }
    countTrjFolderSummary(normalized);
    setTrjPendingFolderPrefixes((prev) => [...prev, normalized]);
  };

  const onConfirmTrjFolderSelection = (prefixes = trjPendingFolderPrefixes) => {
    stopTrjSearch(true);
    if (trjSourcePrefixes.length) {
      setTrjSourcePrefixes([]);
      setTrjPendingFolderPrefixes([]);
      setTrjFocusedBrowsePrefixes([]);
      setProjectId("");
      setLocationId("");
      setAdditionalLocationIds([]);
      setTrjDetection(EMPTY_TRJ_DETECTION);
      resetUploadSession();
      return;
    }

    const nextPrefixes = Array.isArray(prefixes) ? prefixes : [];
    if (!nextPrefixes.length) return;
    const selected = nextPrefixes.map(normalizeTrjPrefix);
    const selectedParents = selected.map((prefix) => prefix.split("/").slice(0, -1).join("/"));
    const oneParent = selectedParents.length > 0 && selectedParents.every((parent) => parent === selectedParents[0]);
    const selectedParent = oneParent ? selectedParents[0] : "";
    const browsePrefix = trjSearchQuery && oneParent
      ? (selectedParent ? `${selectedParent}/` : ROOT_PREFIX)
      : "";
    onSelectTrjFolders(nextPrefixes, { browsePrefix, navigateToParent: trjSearchQuery && oneParent });
  };

  const onSelectTrjFolders = async (prefixes, { browsePrefix = "", navigateToParent = false } = {}) => {
    stopTrjSearch(true);
    const selected = [...new Set(
      (prefixes || [])
        .map((prefix) => String(prefix || "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, ""))
        .filter(Boolean)
    )];
    const projectCode = selected.length === 1 ? extractProjectCodeFromTrjFolder(selected[0] || "") : "";
    setTrjSearchTerm("");
    if (projectCode) setProjectId(sanitizeTrjIdInput(projectCode));
    setTrjSourcePrefixes(selected);
    setTrjPendingFolderPrefixes([]);
    setTrjFocusedBrowsePrefixes(navigateToParent ? selected : []);
    if (navigateToParent) setTrjBrowsePrefix(browsePrefix || ROOT_PREFIX);
    resetUploadSession();
  };

  const onTrjSearchTermChange = (value) => {
    setTrjFocusedBrowsePrefixes([]);
    setTrjSearchTerm(value);
  };

  const onSelectTrjFolder = (prefix) => onSelectTrjFolders([prefix]);

  const buildTrjExistingPayload = () => ({
    project_id: projectId.trim(),
    location_id: locationId.trim(),
    source_prefix: trjSourcePrefixes[0] || "",
    source_prefixes: [...trjSourcePrefixes],
  });

  const trjExistingCacheKey = (payload = buildTrjExistingPayload()) =>
    JSON.stringify({
      project_id: payload.project_id,
      location_id: payload.location_id,
      source_prefixes: [...(payload.source_prefixes || [])].sort(),
    });

  const applyTrjExistingCheck = (data, { forProcess = false } = {}) => {
    if (!data?.exists) return false;
    trjExistingIntentRef.current = forProcess ? "process" : "folders";
    setTrjExistingMatches(Array.isArray(data.matches) ? data.matches : []);
    setShowTrjExistingModal(true);
    return true;
  };

  const storeTrjExistingCache = (payload, data) => {
    trjExistingCacheRef.current = {
      key: trjExistingCacheKey(payload),
      exists: Boolean(data?.exists),
      matches: Array.isArray(data?.matches) ? data.matches : [],
      data,
    };
  };

  const prefetchTrjExistingCheck = async () => {
    if (trjLocalMode) {
      if (!projectId.trim() || !locationId.trim()) return null;
    } else if (!trjSourcePrefixes.length && !(projectId.trim() && locationId.trim())) {
      return null;
    }
    const payload = buildTrjExistingPayload();
    const key = trjExistingCacheKey(payload);
    if (trjExistingCacheRef.current?.key === key) return trjExistingCacheRef.current.data;
    try {
      const data = await checkTrjExisting(payload, newRequestId());
      storeTrjExistingCache(payload, data);
      return data;
    } catch {
      return null;
    }
  };

  const warnIfTrjAlreadyInDb = async ({ forProcess = false } = {}) => {
    if (trjLocalMode) {
      if (!projectId.trim() || !locationId.trim()) return false;
    } else if (!trjSourcePrefixes.length && !(projectId.trim() && locationId.trim())) {
      return false;
    }
    const payload = buildTrjExistingPayload();
    const key = trjExistingCacheKey(payload);
    if (trjExistingCacheRef.current?.key === key) {
      return applyTrjExistingCheck(trjExistingCacheRef.current.data, { forProcess });
    }
    setTrjExistingChecking(true);
    try {
      const data = await checkTrjExisting(payload, newRequestId());
      storeTrjExistingCache(payload, data);
      return applyTrjExistingCheck(data, { forProcess });
    } catch {
      return false;
    } finally {
      setTrjExistingChecking(false);
    }
  };

  // Warm the existing-data cache while the user reviews TRJ setup so Process confirm
  // does not wait on /trj-ingest/check-existing after they click through the modal.
  useEffect(() => {
    if (!isTrjUpload || loading) return undefined;
    let cancelled = false;
    void (async () => {
      await prefetchTrjExistingCheck();
      if (cancelled) return;
    })();
    return () => {
      cancelled = true;
    };
  }, [isTrjUpload, loading, trjLocalMode, projectId, locationId, trjSourcePrefixes]);

  const onConfirmTrjExisting = () => {
    setShowTrjExistingModal(false);
    const intent = trjExistingIntentRef.current;
    trjExistingIntentRef.current = null;
    return intent;
  };

  const onCancelTrjExisting = () => {
    const intent = trjExistingIntentRef.current;
    trjExistingIntentRef.current = null;
    setShowTrjExistingModal(false);
    setTrjExistingMatches([]);
    if (intent === "folders") {
      setTrjSourcePrefixes([]);
      setTrjPendingFolderPrefixes([]);
      setTrjDetection(EMPTY_TRJ_DETECTION);
      resetUploadSession();
    }
  };

  const onClearSelection = () => {
    resetTrjSelection();
    resetUploadSession();
    setProjectId("");
    setLocationId("");
    setAdditionalLocationIds([]);
  };

  const returnToTrjCloudUpload = () => {
    const wasLocal = trjLocalMode;
    resetUploadSession();
    setTrjLocalMode(false);
    setTrjLocalItems([]);
    if (wasLocal) {
      setFolderLabel("");
      setTrjSourcePrefixes([]);
      setTrjPendingFolderPrefixes([]);
      setTrjBrowsePrefix(ROOT_PREFIX);
      setTrjSearchTerm("");
      setTrjDetection(EMPTY_TRJ_DETECTION);
    }
  };

  const runTrjDbValidation = async (
    runTransId = result?.ingest_summary?.run_trans_id || null,
    options = {},
  ) => {
    if (!projectId.trim() || !locationId.trim()) return;

    const gen = ++dbValidationGen.current;
    setDbValidationLoading(true);
    setDbValidationError(null);
    setDbValidationAck({});

    const fileCount = options.fileCount
      ?? result?.ingest_summary?.trj_file_count
      ?? result?.total_files
      ?? result?.ingest_summary?.total_detected_trj_file_count
      ?? 0;
    const trajectoryCount = options.trajectoryCount
      ?? result?.ingest_summary?.trajectory_count
      ?? 0;
    const splitAnalytics = trjExpectsSplitAnalytics(fileCount, trajectoryCount);
    const selectedLocations = selectedTrjLocationIds(locationIds);
    const includeAllZones = options.includeAllZones ?? selectedLocations.length > 1;

    if (!splitAnalytics && !options.keepAnalytics) {
      dbAnalyticsGen.current += 1;
      setDbAnalyticsLoading(false);
      setDbAnalyticsResult(null);
      setDbAnalyticsError(null);
    }

    if (splitAnalytics && !options.keepAnalytics) {
      void runTrjAnalyticsFetch(runTransId, fileCount, null, { includeAllZones });
    }

    const requestId = newRequestId();
    try {
      const data = await validateTrjJobTransData(
        {
          project_id: projectId.trim(),
          location_id: locationId.trim(),
          location_ids: selectedLocations,
          run_trans_id: runTransId,
          include_all_zones: includeAllZones,
          include_analytics_rows: splitAnalytics ? false : undefined,
          file_count: fileCount,
        },
        requestId,
      );
      if (gen !== dbValidationGen.current) return;
      const scopedData = includeAllZones
        ? selectedTrjValidationPayload(data, selectedLocations, data.run_trans_id || runTransId, fileCount)
        : data;
      setDbValidationResult(scopedData);
      if (data.analytics_rows_included) {
        setDbAnalyticsResult({
          ...scopedData,
          location_ids: scopedData.location_ids || selectedLocations,
        });
      } else if (splitAnalytics) {
        setDbAnalyticsResult((prev) =>
          prev?.analytics_rows_included
            ? {
              ...scopedData,
              results: prev.results,
              zone_results: prev.zone_results,
              location_ids: prev.location_ids || [...locationIds],
              analytics_rows_included: true,
              analytics_mode: prev.analytics_mode || data.analytics_mode || "per_file",
            }
            : prev,
        );
      } else {
        void runTrjAnalyticsFetch(data.run_trans_id || runTransId, fileCount, scopedData, { includeAllZones });
      }
    } catch (err) {
      if (gen !== dbValidationGen.current) return;
      setDbValidationError(friendlyTopLevelApiError(err, requestId));
    } finally {
      if (gen === dbValidationGen.current) setDbValidationLoading(false);
    }
  };

  const runTrjAnalyticsFetch = async (
    runTransId = result?.ingest_summary?.run_trans_id || null,
    fileCount = 0,
    validationSnapshot = null,
    options = {},
  ) => {
    if (!projectId.trim() || !locationId.trim()) return;

    const gen = ++dbAnalyticsGen.current;
    setDbAnalyticsLoading(true);
    setDbAnalyticsError(null);
    const requestId = newRequestId();
    const includeAllZones = options.includeAllZones ?? locationIds.length > 1;
    try {
      const data = await fetchTrjAnalyticsRows(
        {
          project_id: projectId.trim(),
          location_id: locationId.trim(),
          // Rows carry loc_index, so the LOC filter needs no per-location fan-out here.
          location_ids: [locationId.trim()],
          run_trans_id: runTransId,
          include_all_zones: includeAllZones,
          file_count: fileCount,
        },
        requestId,
      );
      if (gen !== dbAnalyticsGen.current) return;
      setDbAnalyticsResult({
        ...(validationSnapshot || dbValidationResult || {}),
        run_trans_id: data.run_trans_id || runTransId,
        results: data.results || [],
        zone_results: data.zone_results,
        location_ids: [...locationIds],
        analytics_rows_included: true,
        analytics_mode: data.analytics_mode || "per_file",
        files_checked: data.files_checked ?? validationSnapshot?.files_checked ?? fileCount,
      });
    } catch (err) {
      if (gen !== dbAnalyticsGen.current) return;
      setDbAnalyticsError(friendlyTopLevelApiError(err, requestId));
    } finally {
      if (gen === dbAnalyticsGen.current) setDbAnalyticsLoading(false);
    }
  };

  /** Algorithm Counts come from the TRJ data saved for each report's location. Manual Counts come from the report. */
  const runAlgReportLoad = async (reports) => {
    const runTransId = result?.ingest_summary?.run_trans_id
      || dbAnalyticsResult?.run_trans_id
      || dbValidationResult?.run_trans_id
      || null;
    setAlgReportSaveError(null);
    if (!runTransId) {
      setAlgReportError("Could not identify the TRJ run for these ALG reports.");
      setAlgReportResult(null);
      return;
    }
    const gen = ++algReportGen.current;
    setAlgReportLoading(true);
    setAlgReportError(null);
    setAlgReportResult(null);
    const requestId = newRequestId();
    try {
      const intervalsByLocation = {};
      for (const report of reports) {
        const data = await fetchAlgReportIntervals(
          {
            project_id: projectId.trim(),
            location_id: report.locationId,
            dates: trjDatesForReport(report),
            movements: trjMovementsForReport(report),
            run_trans_id: runTransId,
            include_class_counts: algClassSheetsOf(report).length > 0,
          },
          requestId,
        );
        if (gen !== algReportGen.current) return;
        if (data?.ok === false) {
          setAlgReportError(`No TRJ data was found for location ${report.locationId}.`);
          return;
        }
        intervalsByLocation[report.locationId] = data?.intervals || [];
      }
      setAlgReportResult(algResultFromTrj(reports, runTransId, intervalsByLocation));
    } catch (err) {
      if (gen !== algReportGen.current) return;
      setAlgReportError(friendlyTopLevelApiError(err, requestId));
    } finally {
      if (gen === algReportGen.current) setAlgReportLoading(false);
    }
  };

  const runAlgReportFetch = async (dates, movements) => {
    const requestedDates = [...new Set((Array.isArray(dates) ? dates : []).filter(Boolean))].sort();
    const requestedMovements = [...new Set(
      (Array.isArray(movements) ? movements : [])
        .map((movement) => String(movement || "").trim().toUpperCase())
        .filter(Boolean),
    )];
    if (!requestedDates.length) {
      setAlgReportError("No dates were found in the ALG report file.");
      setAlgReportResult(null);
      return;
    }
    if (!requestedMovements.length) {
      setAlgReportError("No movement columns were found under Manual Counts.");
      setAlgReportResult(null);
      return;
    }
    if (!projectId.trim() || !locationId.trim()) {
      setAlgReportError("Project ID and location ID are required to fetch ALG report data.");
      setAlgReportResult(null);
      return;
    }

    const gen = ++algReportGen.current;
    setAlgReportLoading(true);
    setAlgReportError(null);
    setAlgReportSaveError(null);
    setAlgReportResult(null);
    const requestId = newRequestId();
    const runTransId = result?.ingest_summary?.run_trans_id
      || dbAnalyticsResult?.run_trans_id
      || dbValidationResult?.run_trans_id
      || null;

    try {
      const data = await fetchAlgReportIntervals(
        {
          project_id: projectId.trim(),
          location_id: locationId.trim(),
          dates: requestedDates,
          movements: requestedMovements,
          run_trans_id: runTransId,
        },
        requestId,
      );
      if (gen !== algReportGen.current) return;
      setAlgReportResult(data);
    } catch (err) {
      if (gen !== algReportGen.current) return;
      setAlgReportError(friendlyTopLevelApiError(err, requestId));
    } finally {
      if (gen === algReportGen.current) setAlgReportLoading(false);
    }
  };

  const runAlgReportSave = async ({
    runTransId,
    intervals,
    classIntervals,
    locationId: locationIdOverride,
  } = {}) => {
    const selectedRunTransId = runTransId || algReportResult?.run_trans_id;
    const selectedLocationId = String(locationIdOverride || locationId || "").trim();
    if (!projectId.trim() || !selectedLocationId) {
      setAlgReportSaveError("Project ID and location ID are required to save ALG report data.");
      return false;
    }
    if (!selectedRunTransId) {
      setAlgReportSaveError("Could not identify the TRJ run to save this ALG report against.");
      return false;
    }
    if (!Array.isArray(intervals) || !intervals.length) {
      setAlgReportSaveError("There are no ALG report counts to save.");
      return false;
    }

    setAlgReportSaving(true);
    setAlgReportSaveError(null);
    const requestId = newRequestId();
    try {
      await saveAlgReportIntervals(
        {
          project_id: projectId.trim(),
          location_id: selectedLocationId,
          run_trans_id: selectedRunTransId,
          intervals,
          ...(Array.isArray(classIntervals) ? { class_intervals: classIntervals } : {}),
        },
        requestId,
      );
      return true;
    } catch (err) {
      setAlgReportSaveError(friendlyTopLevelApiError(err, requestId));
      return false;
    } finally {
      setAlgReportSaving(false);
    }
  };

  const runAlgReportSavedFetch = async ({ runTransId } = {}) => {
    if (!projectId.trim() || !locationId.trim()) {
      setAlgReportSavedError("Project ID and location ID are required to check saved ALG report data.");
      setAlgReportSavedResult(null);
      return null;
    }

    const gen = ++algReportSavedGen.current;
    setAlgReportSavedLoading(true);
    setAlgReportSavedError(null);
    const requestId = newRequestId();
    const selectedRunTransId = runTransId
      || algReportResult?.run_trans_id
      || result?.ingest_summary?.run_trans_id
      || dbAnalyticsResult?.run_trans_id
      || dbValidationResult?.run_trans_id
      || null;
    const ids = [...new Set(locationIds.map((value) => String(value || "").trim()).filter(Boolean))];
    try {
      const locations = [];
      for (const id of ids) {
        const data = await fetchSavedAlgReport(
          {
            project_id: projectId.trim(),
            location_id: id,
            run_trans_id: selectedRunTransId,
          },
          requestId,
        );
        if (gen !== algReportSavedGen.current) return null;
        if (data?.found) {
          locations.push({
            ...data,
            location_id: id,
            movements: data.movements || [],
          });
        }
      }
      if (gen !== algReportSavedGen.current) return null;
      const payload = {
        ok: true,
        found: locations.length > 0,
        locations,
        run_trans_id: locations[0]?.run_trans_id || selectedRunTransId,
      };
      setAlgReportSavedResult(payload);
      return payload;
    } catch (err) {
      if (gen !== algReportSavedGen.current) return null;
      setAlgReportSavedError(friendlyTopLevelApiError(err, requestId));
      setAlgReportSavedResult(null);
      return null;
    } finally {
      if (gen === algReportSavedGen.current) setAlgReportSavedLoading(false);
    }
  };

  const onToggleDbValidation = () => {
    const next = !dbValidationOpen;
    setDbValidationOpen(next);
    if (next && !dbValidationLoading && !dbValidationResult) void runTrjDbValidation();
  };

  const onCloseDbValidation = () => setDbValidationOpen(false);

  const onRecheckDbValidation = () => {
    if (!dbValidationLoading) {
      void runTrjDbValidation(null, {
        includeAllZones: locationIds.length > 1,
        keepAnalytics: true,
      });
    }
  };

  const onToggleDbValidationAck = (objectName, checked) => {
    setDbValidationAck((prev) => {
      const next = { ...prev };
      if (checked) next[objectName] = true;
      else delete next[objectName];
      return next;
    });
  };

  const onAcknowledgeAllMissingIntervals = () => {
    const files = dbValidationResult?.results || [];
    setDbValidationAck((prev) => {
      const next = { ...prev };
      for (const file of files) {
        if (trjDbFileOnlyMissingIntervals(file)) next[file.object_name] = true;
      }
      return next;
    });
  };

  const handleTrjProgressStatus = (status) => {
    trjLastProgressAtRef.current = Date.now();
    trjWatchdogProbeFailuresRef.current = 0;
    const p = status?.progress || status || {};
    const stage = String(p.stage || "");
    const total = Number(p.total_files || 0);
    const processed = Number(p.processed_files || 0);
    const current = p.current_file;

    if (stage === "preparing") {
      setTrjStatusLabel(p.message || "Preparing...");
    } else if (stage === "reading" && current) {
      setTrjStatusLabel(`Reading ${current} from GCS...`);
    } else if (stage === "parsing" && current) {
      setTrjStatusLabel(`Parsing ${current}...`);
    } else if (stage === "writing" && current) {
      setTrjStatusLabel(`Saving ${current} to database...`);
    } else if (stage === "completed") {
      setTrjStatusLabel("Finishing up...");
    } else if (total > 0) {
      setTrjStatusLabel(
        `Processing ${processed.toLocaleString()} / ${total.toLocaleString()} files...`
      );
    } else {
      setTrjStatusLabel("Finding TRJ files...");
    }

    const percent = Number(p.percent);
    if (Number.isFinite(percent)) {
      setTrjProgress(Math.min(99, Math.max(0, percent)));
    }
  };

  const handleTrjIngestSuccess = async (data) => {
    setResult({
      uploaded: [],
      skipped: data.skipped_objects || [],
      errorItems: [],
      total_files: data.total_detected_trj_file_count || data.trj_file_count || 0,
      bucket: data.bucket,
      ingest_summary: data,
    });
    setPostUploadMinimalUi(true);
    setTrjProgress(100);
    void runTrjDbValidation(data.run_trans_id || null, {
      fileCount: data.trj_file_count || data.total_detected_trj_file_count || 0,
      trajectoryCount: data.trajectory_count || 0,
      includeAllZones: locationIds.length > 1,
    });
  };

  useEffect(() => {
    if (!isTrjUpload || !loading || trjOnline) return;
    handleTrjNetworkLost();
  }, [isTrjUpload, loading, trjOnline, handleTrjNetworkLost]);

  // Same connectivity watch as BT: periodic /api probe while ingest stream is open.
  useEffect(() => {
    if (!isTrjUpload || !loading) return undefined;
    return startUploadConnectivityWatch({
      onLost: handleTrjNetworkLost,
    });
  }, [isTrjUpload, loading, handleTrjNetworkLost]);

  // ###
  // TRJ ingestion heads-up:
  // If the trajectories_fixed/ folder exists, the system will not save any TRJ files in it. 
  // Otherwise, it will save all TRJ files outside the trajectories_fixed/ folder to the database. For a TRJ with
  // multiple classes, keep the class with the highest confidence value. A
  // single-class TRJ keeps its class. Analytics, Project Explorer,
  // and exports use the same class selection rule.
  // ###
  const onUpload = async () => {
    const requestPayload = {
      project_id: projectId.trim(),
      location_id: locationId.trim(),
      location_ids: [...locationIds],
      source_prefix: trjSourcePrefixes[0],
      source_prefixes: trjSourcePrefixes,
      skip_object_names: trjSkipObjectNames(trjInvalidFiles),
      engine: TRJ_INGEST_ENGINE,
    };
    if (!destinationReady || !trjSourceReady || !trjFilesReady || loading) return;
    if (networkInterruptionActive && !uploadOnlineReady) return;

    const waitGeneration = ++trjWaitGenerationRef.current;
    const requestId = newRequestId();
    trjRequestIdRef.current = requestId;
    trjProcessingRef.current = true;
    trjCancelOnCloseSentRef.current = false;
    trjSyncIngestActiveRef.current = true;
    abortTrjWait();
    const waitController = new AbortController();
    trjWaitAbortRef.current = waitController;
    setLoading(true);
    setCanceling(false);
    setBannerAlert(null);
    setResult(null);
    setPostUploadMinimalUi(false);
    if (networkInterruptionActive) clearNetworkInterruption();
    setTrjConnectionOk(true);
    trjProbeFailuresRef.current = 0;
    setTrjProgress(0);
    setTrjStatusLabel("Starting...");
    trjLastProgressAtRef.current = Date.now();
    trjWatchdogProbeFailuresRef.current = 0;

    try {
      if (trjLocalMode) {
        setTrjStatusLabel("Processing local TRJ files...");
        const data = await ingestTrjFromLocal(
          localTrjPartition.validItems,
          {
            project_id: projectId.trim(),
            location_id: locationId.trim(),
            location_ids: [...locationIds],
            source_label: folderLabel || "local",
            engine: TRJ_INGEST_ENGINE,
          },
          requestId,
          waitController.signal,
          (progress) => handleTrjProgressStatus(progress),
        );
        if (waitGeneration !== trjWaitGenerationRef.current) return;
        await handleTrjIngestSuccess({
          ...data,
          skipped_objects: [
            ...trjSkippedObjectLabels(localTrjPartition.invalidFiles),
            ...(data.skipped_objects || []),
          ],
          skipped_file_count:
            (data.skipped_file_count || 0) + localTrjPartition.invalidFiles.length,
        });
        return;
      }

      setTrjStatusLabel("Reading TRJ files from GCS...");
      const data = await ingestTrjFromGcs(
        requestPayload,
        requestId,
        waitController.signal,
        (progress) => handleTrjProgressStatus(progress),
      );
      if (waitGeneration !== trjWaitGenerationRef.current) return;
      await handleTrjIngestSuccess(data);
    } catch (err) {
      if (waitGeneration !== trjWaitGenerationRef.current) return;
      // This run was superseded/aborted on purpose — drop it quietly.
      if (err?.code === "JOB_WAIT_ABORTED") {
        if (trjCancelOnCloseSentRef.current) {
          setBannerAlert({
            summary: "TRJ processing was canceled.",
            technical: `Request id: ${requestId}`,
          });
        }
        return;
      }
      if (isTrjRetryableInterruptionError(err)) {
        handleTrjNetworkLost();
        return;
      }
      setTrjProgress(0);
      setBannerAlert({
        summary: err?.message || "TRJ ingest failed.",
        technical: `Request id: ${requestId}`,
      });
    } finally {
      trjSyncIngestActiveRef.current = false;
      if (waitGeneration === trjWaitGenerationRef.current) {
        trjProcessingRef.current = false;
        setLoading(false);
        setCanceling(false);
      }
    }
  };

  const onRetryAfterNetworkTimeout = () => {
    if (loading) return;
  };

  const onCancelUpload = async () => {
    // Cancel even if the UI already flipped loading off but the stream is still open.
    if (canceling) return;
    if (!trjProcessingRef.current && !loading && !trjWaitAbortRef.current) return;

    trjCancelOnCloseSentRef.current = true;
    setCanceling(true);
    trjWaitGenerationRef.current += 1;
    abortTrjWait();
    trjSyncIngestActiveRef.current = false;
    trjProcessingRef.current = false;
    setTrjConnectionOk(true);
    trjProbeFailuresRef.current = 0;
    setLoading(false);
    setTrjProgress(0);
    setTrjStatusLabel("");
    setBannerAlert({
      summary: "TRJ processing was canceled.",
      technical: trjRequestIdRef.current ? `Request id: ${trjRequestIdRef.current}` : "",
    });
    setCanceling(false);
  };

  const canUpload = destinationReady && trjSourceReady && trjFilesReady && !loading && uploadOnlineReady && !uploadWaitingForReconnect;
  const hasActiveSession =
    loading ||
    dbValidationLoading ||
    Boolean(
      projectId.trim() ||
      locationIds.some((value) => value.trim()) ||
      trjSourcePrefixes.length ||
      trjLocalItems.length ||
      result
    ) ||
    trjDetection.status === "checking";

  return {
    d,
    theme,
    inputCls,
    labelCls,
    isDarkMode,
    setIsDarkMode,
    activeUploadTab,
    onSwitchUploadTab,
    selectedUploadType,
    isMetrocountUpload: false,
    isTrjUpload,
    isBtUpload: false,
    trjProgress,
    trjStatusLabel,
    trjOnline,
    trjConnectionOk,
    networkInterruptionActive,
    networkRetryActive: networkInterruptionActive,
    networkRetryReady: true,
    networkRetryRemainingMs: 0,
    uploadOnlineReady,
    uploadWaitingForReconnect,
    onRetryAfterNetworkTimeout,
    trjDetection,
    trjInvalidFiles,
    trjFilesReady,
    trjSourceReady,
    trjBrowse,
    trjBrowsePrefix,
    trjBrowseCrumbs,
    trjSearchSelectionActive: trjFocusedBrowsePrefixes.length > 0,
    trjSearchTerm,
    setTrjSearchTerm,
    onTrjSearchTermChange,
    trjSearchResults,
    trjSearchLoading,
    trjSearchStarted,
    trjSearchStopped,
    trjSearchError,
    trjBrowseFolders,
    trjBrowseMessage,
    trjFolderSummaryLoading,
    trjFolderSummaryError,
    trjSourcePrefix,
    trjSourcePrefixes,
    trjPendingFolderPrefixes,
    trjLocalMode,
    trjLocalItems,
    canConfirmTrjFolderSelection,
    trjFolderLabel,
    trjFolderSelected,
    trjFolderPending,
    trjFolderSummary,
    onOpenTrjFolder,
    onSelectTrjFolder,
    onToggleTrjFolderPending,
    onConfirmTrjFolderSelection,
    showTrjExistingModal,
    trjExistingMatches,
    trjExistingChecking,
    checkingDuplicates: trjExistingChecking,
    warnIfTrjAlreadyInDb,
    onConfirmTrjExisting,
    onCancelTrjExisting,
    projectId,
    setProjectId,
    locationId,
    setLocationId,
    locationIds,
    locationIdsValid,
    detectedLocationIds,
    locationIdsNotFound,
    locationIdsEdited,
    setTrjZoneLocationId,
    projectPathSegments,
    projectIdValid,
    locationIdValid,
    destinationPrefix,
    destinationReady,
    filePickMode: "folder",
    setFilePickMode: () => {},
    metrocountPlan: { tasks: [] },
    metrocountPrevalidation: { status: "idle", okFiles: 0, failedFiles: 0, files: [] },
    metrocountMissingMovementCount: 0,
    folderInputRef: { current: null },
    fileInputRef: { current: null },
    folderLabel,
    fileItems: trjLocalItems,
    clientHint: "",
    folderDragActive: false,
    setFolderDragActive: () => {},
    supportsDirectoryPicker: false,
    onPickFolderLegacy: () => {},
    onPickFilesLegacy: () => {},
    onSelectFolder: () => {},
    onSelectFiles: () => {},
    onFolderDrop: () => {},
    onFilesDrop: () => {},
    onClearSelection,
    returnToTrjCloudUpload,
    ingestLocalFromHome,
    folderSummary: trjLocalMode && trjLocalItems.length
      ? { totalFiles: trjLocalItems.length, rootName: folderLabel, byExtension: [[".trj", trjLocalItems.length]] }
      : null,
    generatedPlan: { uploadItems: [], totalClassified: 0, byFolder: [] },
    generatedPlanReady: false,
    btFolderValid: true,
    btFolderValidation: { ok: true, summary: null },
    projectIdMajorityMismatch: null,
    postUploadMinimalUi,
    hasActiveSession,
    bannerAlert,
    csvValidationOk: true,
    csvValidating: false,
    showDbValidationTab: Boolean(result?.ingest_summary?.run_trans_id) && destinationReady,
    showBtDbValidationTab: false,
    showBtDataVisualTab: false,
    dbValidationOpen,
    dbValidationLoading,
    dbValidationResult,
    dbValidationError,
    dbAnalyticsLoading,
    dbAnalyticsResult,
    dbAnalyticsError,
    algReportLoading,
    algReportResult,
    algReportError,
    algReportSaving,
    algReportSaveError,
    algReportSavedLoading,
    algReportSavedResult,
    algReportSavedError,
    onFetchAlgReport: runAlgReportFetch,
    onLoadAlgReports: runAlgReportLoad,
    onSaveAlgReport: runAlgReportSave,
    onCheckSavedAlgReport: runAlgReportSavedFetch,
    dbValidationIssueCount,
    dbValidationHasIssues,
    dbValidationAck,
    onToggleDbValidation,
    onCloseDbValidation,
    onRecheckDbValidation,
    onToggleDbValidationAck,
    onAcknowledgeAllMissingIntervals,
    dataVisualOpen: false,
    dataVisualLoading: false,
    dataVisualResult: null,
    dataVisualError: null,
    onToggleDataVisual: () => {},
    onCloseDataVisual: () => {},
    onRefreshDataVisual: () => {},
    loading,
    canceling,
    uploadProgress: null,
    canUpload,
    canRetryFailed: false,
    showConfirmModal: false,
    confirmModalKind: null,
    uploadReviewDiff: null,
    showMetrocountExistingModal: false,
    metrocountExistingFiles: [],
    onUpload,
    onCancelUpload,
    onCancelConfirm: () => {},
    onConfirmUpload: () => {},
    onCancelMetrocountExistingConfirm: () => {},
    onConfirmMetrocountExisting: () => {},
    onSkipMetrocountExisting: () => {},
    onRetryFailed: () => {},
    result,
    uploadedByExtension: [],
    retryQueue: [],
  };
}
