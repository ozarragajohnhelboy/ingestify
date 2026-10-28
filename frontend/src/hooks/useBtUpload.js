import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  fetchUploadDiff,
  fetchUploadLimits,
  settleBulkPlotItems,
  validateJobTransData,
} from "../api/upload.js";
import { checkMetrocountExisting, validateMetrocountBulk } from "../api/metrocount.js";
import {
  metrocountFileKey,
  kindBadgeLabel,
  computeMetrocountPlan,
  appendMetrocountItems,
  removeMetrocountQueueItem,
  setMetrocountQueueMovement,
  clearMetrocountQueue,
  uploadMetrocountQueue,
  createMetrocountBucket,
  findMetrocountCrossGroupDuplicateFiles,
  metrocountExistingRowFromCheck,
  metrocountExistingScopeKeys,
  filterMetrocountBucketItems,
} from "./metrocountUpload.js";
import {
  collectFilesFromDirectoryHandle,
  collectFilesFromDropDirectory,
  computeFolderSelectionSummary,
  fileItemsFromFileList,
  folderReadErrorMessage,
  folderReadFailureSummary,
  partialFolderReadHint,
  prepareFolderUploadItems,
} from "../lib/folderPicker.js";
import {
  executeResumableUpload,
  newRequestId,
  startGcsPipelinedBtPlot,
} from "../lib/executeResumableUpload.js";
import { btPlotStatsEnableAnalytics, emptyBtPlotStats } from "../lib/btPlotStats.js";
import {
  createBtDbPlotTypeFn,
  filterBtPlottableCsvUploads,
  buildBtDestinationPrefix,
  buildBtGeneratedUploadPlan,
  buildDestinationPrefix,
  buildGeneratedUploadPlan,
  dbPlotType,
  buildBtProjectCodeGroups,
  btProjectFileSignature,
  checkProjectIdMajorityMismatch,
  filterFileItemsByProjectCode,
  findFilesWithProjectCodeMismatch,
  getMixedProjectCodesSummary,
  findCsvFilesWithMalformedProjectId,
  findFilesWithoutProjectCode,
  getExtension,
  getBaseName,
  isBtLocationsListPath,
  isBtFlowedCsvDatabasePath,
  isBtPreUploadCheckCsvPath,
  resolveBtPreUploadCsvMode,
  inferDominantManualCountProject,
  isSafePathSegment,
  parseProjectInput,
  groupUploadedByExtension,
} from "../lib/uploadClassification.js";
import { sha256HexOfFiles } from "../lib/fileHash.js";
import { BT_GCS_APPEND_ON_REUPLOAD } from "../lib/featureFlags.js";
import { applyGcsAppendPaths, gcsUploadObjectName } from "../lib/gcsAppendPaths.js";
import { getUploadTheme } from "../lib/uploadTheme.js";
import {
  UPLOAD_TABS,
  resolveMetrocountProjectRef,
  metrocountUploadScopeKey,
} from "../lib/uploadConstants.js";
import {
  BT_DB_CHECK_ENABLED,
  BT_DATA_VISUAL_ENABLED,
  BT_POST_UPLOAD_MINIMAL_UI_ENABLED,
  isSidebarNavTabEnabled,
} from "../lib/featureFlags.js";
import { friendlyTopLevelApiError } from "../lib/uploadErrors.js";
import {
  createNetworkWaitProgressHandler,
  isRawUploadNetworkFailure,
  shouldBlockBtUploadWhileCsvValidating,
} from "../lib/networkRetry.js";
import { startUploadConnectivityWatch } from "../lib/connectivityProbe.js";
import { useNetworkRetryCountdown } from "./useNetworkRetryCountdown.js";
import { useRawUploadNetworkGate } from "./useUploadConnectivityGate.js";
import {
  animateProgressToFull,
  createPhasedProgressReporter,
  createUploadPhaseState,
  phasesFromBytes,
} from "../lib/uploadProgress.js";
import {
  btDataVisualHasChartData,
  buildDataVisualStubFiles,
  fetchDataVisualInBatches,
  filterDataVisualFilesToAllowlist,
  mergeDataVisualFileRows,
  normalizeDataVisualObjectName,
  objectNamesMissingSeries,
} from "../lib/btDataVisualLoad.js";
import { prefetchBtAllFlowSession } from "../lib/btFlowCompareLaunch.js";
import {
  filterUploadItemsForReview,
  uploadDiffNeedsReview,
  uploadDiffRequestSignature,
} from "../lib/uploadReview.js";
import {
  formatCsvValidationAlert,
  formatBtPreUploadDataQualityAlert,
  formatDuplicateContentAlert,
  formatMissingClassificationAlert,
  formatMisspelledClassificationAlert,
  mergeUploadAlerts,
  formatMalformedProjectIdAlert,
  findDuplicateContentGroupsAmongPlottableCsvs,
  allCsvUploadRows,
  findMissingClassificationsAcrossLocations,
  findMisspelledClassificationsInUpload,
  formatLocalCsvValidationAlert,
  validateAllPlottableCsvs,
  btFolderRequiresPlottableCsv,
  formatBtGcsOnlyNoDatabasePlotAlert,
  formatBtMissingFlowedCsvLayoutWarningIfNeeded,
  validateBtFolderStructure,
  validatePlottableCsvsLocally,
  hasCountFolderCsvPreflight,
  allCsvUploadRowsAsync,
  preUploadReviewCsvRows,
  btPreUploadEmptyCsvItems,
  btCsvLocalPreflightFileItems,
  csvValidationFileResultsForObjectNames,
  mapWithConcurrency,
} from "../lib/btFolderValidation.js";
import { yieldForInput, yieldToMain } from "../lib/yieldToMain.js";
import {
  findDisallowedBtUploadFiles,
  formatDisallowedBtUploadFilesAlert,
} from "../lib/btUploadExtensions.js";
import {
  buildBtPreUploadLocationReport,
  uploadDayFoldersFromFileItems,
} from "../lib/btPreUploadValidationModel.js";
import {
  buildBtDataQualityModel,
  buildBtDbValidationResult,
  enrichBtValidationWithPlotFailures,
} from "../lib/btDbValidationModel.js";

function withBtLocationReport(alert, reportInput, fileItems = []) {
  if (!alert) return null;
  const locationReport = buildBtPreUploadLocationReport({
    ...reportInput,
    dayFoldersInUpload: uploadDayFoldersFromFileItems(fileItems),
  });
  if (!locationReport) return alert;
  const { technical: _technical, ...rest } = alert;
  return { ...rest, locationReport };
}

function attachBlockingCsvNotice(alert, sourceAlert) {
  const invalid = (sourceAlert?.categories || []).some((cat) => cat?.name === "Invalid CSV");
  if (!alert || !invalid || !sourceAlert?.summary) return alert;
  return {
    ...alert,
    blockingNotice: {
      summary: sourceAlert.summary,
      technical: sourceAlert.technical || "",
    },
  };
}


async function runBtPlotSettlement({
  plotItems,
  destinationPrefix,
  manualCountProject,
  requestId,
  isBtUpload,
  onProgress,
  uploadLimits,
  onNetworkWait,
  onPlotChunkComplete,
  signal,
}) {
  if (isBtUpload && plotItems?.length) {
    return settleBulkPlotItems(plotItems, destinationPrefix, manualCountProject, requestId, {
      onProgress,
      plotBulkMaxItems: uploadLimits?.plot_bulk_max_items,
      onNetworkWait,
      onPlotChunkComplete,
      signal,
    });
  }
  return emptyBtPlotStats();
}

export function useBtUpload(shell = {}) {
  const [internalIsDarkMode, setInternalIsDarkMode] = useState(true);
  const [internalActiveUploadTab, setInternalActiveUploadTab] = useState("bt");
  const isDarkMode = shell.isDarkMode ?? internalIsDarkMode;
  const setIsDarkMode = shell.setIsDarkMode ?? setInternalIsDarkMode;
  const activeUploadTab = shell.activeUploadTab ?? internalActiveUploadTab;
  const setActiveUploadTab = shell.setActiveUploadTab ?? setInternalActiveUploadTab;
  const [projectId, setProjectId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [folderLabel, setFolderLabel] = useState("");
  const [fileItems, setFileItems] = useState([]);
  /** When a BT folder pick contains multiple project IDs, the active project to validate/upload. */
  const [btSelectedProjectCode, setBtSelectedProjectCode] = useState(null);
  /** Cached pre-upload validation per project code when a folder pick contains multiple projects. */
  const [btPrevalidationByProjectCode, setBtPrevalidationByProjectCode] = useState({});
  const [clientHint, setClientHint] = useState("");
  const [loading, setLoading] = useState(false);
  const [bannerAlert, setBannerAlert] = useState(null);
  const [resultByTab, setResultByTab] = useState({ bt: null, metrocount: null });
  const [retryQueue, setRetryQueue] = useState([]);
  const [uploadLimits, setUploadLimits] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(null);
  const {
    active: networkRetryActive,
    remainingMs: networkRetryRemainingMs,
    retryReady: networkRetryReady,
    activate: activateNetworkRetryCountdown,
    syncRemaining: syncNetworkRetryRemaining,
    clear: clearNetworkRetry,
  } = useNetworkRetryCountdown();
  const [metrocountRetryRequested, setMetrocountRetryRequested] = useState(false);
  const metrocountAbortRequestedRef = useRef(false);
  const [postUploadMinimalUiByTab, setPostUploadMinimalUiByTab] = useState({ bt: false, metrocount: false });
  const uploadResultTabRef = useRef("bt");
  /** False when backend CSV content validation failed for the current selection. */
  const [csvValidationOk, setCsvValidationOk] = useState(true);
  const [csvValidating, setCsvValidating] = useState(false);
  /** @type {[{ done: number, total: number, label: string, unit?: "files" | "bytes" } | null, Function]} */
  const [btPrecheckProgress, setBtPrecheckProgress] = useState(null);
  const btPrecheckPaintAtRef = useRef(0);
  const btPrecheckLabelRef = useRef("");
  const csvValidationGen = useRef(0);
  /** Foreground CSV validation runs in flight; spinner clears when this hits 0. */
  const csvValidationInFlightRef = useRef(0);
  /** Latest csvValidationOk for await-after-optimistic-unlock. */
  const csvValidationOkRef = useRef(csvValidationOk);
  /** Resolves when server-side CSV parse finishes (after optimistic local unlock). */
  const btCsvForegroundValidationRef = useRef(null);
  const btCsvValidationAbortRef = useRef(null);
  const btActiveValidationProjectRef = useRef(null);
  const btProjectSelectSeqRef = useRef(0);
  const btBackgroundValidationGenRef = useRef(0);
  const btPrevalidationByProjectCodeRef = useRef({});
  const [dbValidationOpen, setDbValidationOpen] = useState(false);
  const [dbValidationLoading, setDbValidationLoading] = useState(false);
  const [dbValidationResult, setDbValidationResult] = useState(null);
  const [dbValidationError, setDbValidationError] = useState(null);
  const dbValidationGen = useRef(0);
  /** Latest POST /validate-csvs payload — seeds Data Quality before validate-job-trans finishes. */
  const btCsvValidationSnapshotRef = useRef(null);

  // Data Visual tab state
  const [dataVisualOpen, setDataVisualOpen] = useState(false);
  const [dataVisualLoading, setDataVisualLoading] = useState(false);
  const [dataVisualLoadingPercent, setDataVisualLoadingPercent] = useState(0);
  const [dataVisualResult, setDataVisualResult] = useState(null);
  const [dataVisualError, setDataVisualError] = useState(null);
  const dataVisualGen = useRef(0);
  const dataVisualDuringPlotTasksRef = useRef([]);
  const dataVisualDuringPlotMergedRef = useRef([]);
  const dataVisualTransIdsRef = useRef({});
  /** Plottable CSV object_names successfully uploaded in the current BT run. */
  const dataVisualAllowlistRef = useRef(null);

  const METROCOUNT_PREVALIDATION_IDLE = {
    status: "idle",
    okFiles: 0,
    failedFiles: 0,
    files: [],
  };
  const [metrocountPrevalidationByBucket, setMetrocountPrevalidationByBucket] = useState({});

  /**
   * Tracks the lowercase filenames of every MetroCount file that was
   * successfully saved or recognised as a duplicate in the most recent upload
   * session. Unlike `result` (which is cleared by resetUploadSession), this ref
   * is only overwritten when a new upload completes, so it remains available
   * when the user immediately re-selects files after upload. Used to guarantee
   * the existing-file modal fires for same-filename re-uploads even when the
   * backend hash check returns no match (e.g. the source_file record is still
   * being committed asynchronously).
   */
  const lastMcUploadedNamesRef = useRef(new Set());
  const metrocountPrepareInFlightRef = useRef(false);
  const metrocountPendingExistingPromptRef = useRef(null);
  const btUploadAbortRef = useRef(null);
  const btUploadRunRef = useRef(0);

  /** Pre-upload completeness check modal (BT only). */
  /** Whether the BT upload review modal is open. */
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  /** 'ready' = first upload confirm; 'review' = re-upload with overwrite / append */
  const [confirmModalKind, setConfirmModalKind] = useState(null);
  const [uploadReviewDiff, setUploadReviewDiff] = useState(null);
  const [uploadReviewChecking, setUploadReviewChecking] = useState(false);
  const uploadDiffCacheRef = useRef({ signature: "", diff: null, promise: null });
  const btUploadPrepareInFlightRef = useRef(false);
  /** MetroCount overwrite/version warning modal state. */
  const [showMetrocountExistingModal, setShowMetrocountExistingModal] = useState(false);
  const [metrocountExistingFiles, setMetrocountExistingFiles] = useState([]);
  const [metrocountCrossGroupDuplicates, setMetrocountCrossGroupDuplicates] = useState([]);
  const [metrocountCrossGroupChecking, setMetrocountCrossGroupChecking] = useState(false);
  const initialMetrocountBucketRef = useRef(null);
  if (!initialMetrocountBucketRef.current) {
    initialMetrocountBucketRef.current = createMetrocountBucket();
  }
  const [metrocountBuckets, setMetrocountBuckets] = useState([
    initialMetrocountBucketRef.current,
  ]);
  const [metrocountSingleGroupMode, setMetrocountSingleGroupMode] = useState(false);
  const [activeMetrocountBucketId, setActiveMetrocountBucketId] = useState(
    initialMetrocountBucketRef.current.id
  );
  const activeMetrocountBucketIdRef = useRef(activeMetrocountBucketId);

  const resetMetrocountBucketsState = () => {
    const bucket = createMetrocountBucket();
    setMetrocountBuckets([bucket]);
    setActiveMetrocountBucketId(bucket.id);
    setMetrocountSingleGroupMode(false);
  };

  const updateMetrocountBucketItems = (bucketId, updater) => {
    setMetrocountBuckets((buckets) =>
      buckets.map((bucket) => {
        if (bucket.id !== bucketId) return bucket;
        const nextItems = typeof updater === "function" ? updater(bucket.items) : updater;
        return { ...bucket, items: nextItems };
      })
    );
  };

  const setMetrocountActiveProjectId = (value) => {
    setMetrocountBuckets((buckets) =>
      buckets.map((bucket) =>
        bucket.id === activeMetrocountBucketId ? { ...bucket, projectId: value } : bucket
      )
    );
  };

  const setMetrocountBucketProjectId = (bucketId, value) => {
    setMetrocountBuckets((buckets) =>
      buckets.map((bucket) =>
        bucket.id === bucketId ? { ...bucket, projectId: value } : bucket
      )
    );
  };

  const setMetrocountBucketProjectIdNotApplicable = (bucketId, value) => {
    setMetrocountBuckets((buckets) =>
      buckets.map((bucket) =>
        bucket.id === bucketId
          ? {
              ...bucket,
              projectIdNotApplicable: Boolean(value),
              projectId: value ? "" : bucket.projectId,
            }
          : bucket
      )
    );
  };

  const addMetrocountProjectBucket = () => {
    if (metrocountSingleGroupMode) return;
    const bucket = createMetrocountBucket();
    setMetrocountBuckets((buckets) => [...buckets, bucket]);
    setActiveMetrocountBucketId(bucket.id);
  };

  const removeMetrocountProjectBucket = (bucketId) => {
    if (metrocountSingleGroupMode) return;
    setMetrocountBuckets((buckets) => {
      if (buckets.length <= 1) return buckets;
      const next = buckets.filter((bucket) => bucket.id !== bucketId);
      if (bucketId === activeMetrocountBucketId && next[0]) {
        setActiveMetrocountBucketId(next[0].id);
      }
      return next;
    });
  };

  /** "folder" = whole-folder picker, "files" = individual file picker. */
  const [filePickMode, setFilePickMode] = useState("folder");
  /** Same as filePickMode, updated synchronously on pick (React state can lag one render). */
  const filePickModeRef = useRef("folder");

  const folderInputRef = useRef(null);
  /** Separate hidden input used for individual-file picking (no webkitdirectory). */
  const fileInputRef = useRef(null);

  const [folderDragActive, setFolderDragActive] = useState(false);

  const supportsDirectoryPicker =
    typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";

  useLayoutEffect(() => {
    const el = folderInputRef.current;
    const fileEl = fileInputRef.current;
    if (!el) return;
    if (activeUploadTab === "metrocount") {
      el.removeAttribute("webkitdirectory");
      el.removeAttribute("directory");
      el.setAttribute("multiple", "");
      el.setAttribute("accept", ".txt,.prn,text/plain");
      if (fileEl) fileEl.setAttribute("accept", ".txt,.prn,text/plain");
      return;
    }
    el.setAttribute("webkitdirectory", "");
    el.setAttribute("directory", "");
    el.setAttribute("multiple", "");
    el.removeAttribute("accept");
    if (fileEl) fileEl.removeAttribute("accept");
  }, [activeUploadTab]);

  useEffect(() => {
    let cancelled = false;
    function loadLimits() {
      if (!sessionStorage.getItem("bt_jwt")) return;
      fetchUploadLimits()
        .then((data) => { if (!cancelled) setUploadLimits(data); })
        .catch(() => { if (!cancelled) setUploadLimits(null); });
    }
    loadLimits();
    window.addEventListener("bt-auth-ready", loadLimits);
    return () => {
      cancelled = true;
      window.removeEventListener("bt-auth-ready", loadLimits);
    };
  }, []);

  const d = isDarkMode;
  const theme = useMemo(() => getUploadTheme(d), [d]);
  const selectedUploadType = useMemo(
    () => UPLOAD_TABS.find((tab) => tab.id === activeUploadTab) || UPLOAD_TABS[0],
    [activeUploadTab]
  );
  const isMetrocountUpload = activeUploadTab === "metrocount";
  const isTrjUpload = activeUploadTab === "trj";
  const isBtUpload = activeUploadTab === "bt";
  const {
    networkInterruptionActive,
    markNetworkInterruption,
    clearNetworkInterruption,
    uploadOnlineReady,
    uploadWaitingForReconnect,
  } = useRawUploadNetworkGate(isBtUpload || isMetrocountUpload);

  useEffect(() => {
    if (isMetrocountUpload) return;
    setShowMetrocountExistingModal(false);
    setMetrocountExistingFiles([]);
  }, [isMetrocountUpload]);
  const uploadTabKey = isMetrocountUpload ? "metrocount" : "bt";
  const result = resultByTab[uploadTabKey] ?? null;
  const postUploadMinimalUi = postUploadMinimalUiByTab[uploadTabKey] ?? false;

  useEffect(() => {
    uploadResultTabRef.current = uploadTabKey;
  }, [uploadTabKey]);

  const setResult = useCallback((valueOrUpdater) => {
    const key = uploadResultTabRef.current;
    setResultByTab((prev) => {
      const current = prev[key] ?? null;
      const next = typeof valueOrUpdater === "function" ? valueOrUpdater(current) : valueOrUpdater;
      if (next === current) return prev;
      return { ...prev, [key]: next };
    });
  }, []);

  const setPostUploadMinimalUi = useCallback((valueOrUpdater) => {
    const key = uploadResultTabRef.current;
    setPostUploadMinimalUiByTab((prev) => {
      const current = prev[key] ?? false;
      const next = typeof valueOrUpdater === "function" ? valueOrUpdater(current) : valueOrUpdater;
      if (next === current) return prev;
      return { ...prev, [key]: next };
    });
  }, []);

  const mixedProjectCodes = useMemo(
    () => (isBtUpload && fileItems.length > 0 ? getMixedProjectCodesSummary(fileItems) : null),
    [isBtUpload, fileItems]
  );
  const btProjectCodeGroups = useMemo(
    () => (isBtUpload && fileItems.length > 0 ? buildBtProjectCodeGroups(fileItems) : []),
    [isBtUpload, fileItems]
  );
  // File lists stay on the previous project for one paint so the loader can show
  // before the 18k-file filter runs.
  const deferredBtProjectCode = useDeferredValue(btSelectedProjectCode);
  const activeBtFileItems = useMemo(() => {
    if (!isBtUpload || !fileItems.length) return fileItems;
    if (!mixedProjectCodes) return fileItems;
    if (!deferredBtProjectCode) return [];
    return filterFileItemsByProjectCode(fileItems, deferredBtProjectCode);
  }, [isBtUpload, fileItems, mixedProjectCodes, deferredBtProjectCode]);
  const btUploadFileItems = isBtUpload ? activeBtFileItems : fileItems;

  const folderSummary = useMemo(
    () => computeFolderSelectionSummary(btUploadFileItems, { nested: !isBtUpload }),
    [btUploadFileItems, isBtUpload]
  );
  const manualCountProject = useMemo(
    () => (isBtUpload && !csvValidating ? inferDominantManualCountProject(btUploadFileItems) : null),
    [btUploadFileItems, isBtUpload, csvValidating]
  );
  const generatedPlan = useMemo(
    () => {
      if (isBtUpload && csvValidating) {
        return { uploadItems: [], totalClassified: btUploadFileItems.length };
      }
      return isBtUpload
        ? buildBtGeneratedUploadPlan(btUploadFileItems, {
            filePickMode,
            pickRoot: folderLabel,
          })
        : buildGeneratedUploadPlan(fileItems);
    },
    [isBtUpload, csvValidating, btUploadFileItems, fileItems, filePickMode, folderLabel]
  );
  const btDbPlotOptions = useMemo(
    () => ({ filePickMode, pickRoot: folderLabel }),
    [filePickMode, folderLabel],
  );
  const btPlotTypeFn = useMemo(
    () =>
      isBtUpload && generatedPlan.uploadItems.length > 0
        ? createBtDbPlotTypeFn(generatedPlan.uploadItems, btDbPlotOptions)
        : null,
    [isBtUpload, generatedPlan.uploadItems, btDbPlotOptions]
  );
  const activeMetrocountBucket = useMemo(() => {
    if (!metrocountBuckets.length) return null;
    return (
      metrocountBuckets.find((bucket) => bucket.id === activeMetrocountBucketId) ??
      metrocountBuckets[0]
    );
  }, [metrocountBuckets, activeMetrocountBucketId]);

  const metrocountActiveFileItems = activeMetrocountBucket?.items ?? [];
  const metrocountAllFileItems = useMemo(
    () => metrocountBuckets.flatMap((bucket) => bucket.items),
    [metrocountBuckets]
  );

  const metrocountPrevalidation = useMemo(
    () => metrocountPrevalidationByBucket[activeMetrocountBucketId] ?? METROCOUNT_PREVALIDATION_IDLE,
    [metrocountPrevalidationByBucket, activeMetrocountBucketId]
  );

  const metrocountPlan = useMemo(
    () => computeMetrocountPlan(metrocountActiveFileItems, metrocountPrevalidation.files),
    [metrocountActiveFileItems, metrocountPrevalidation.files]
  );
  const metrocountAllPlan = useMemo(() => {
    const tasks = [];
    const skipped = [];
    for (const bucket of metrocountBuckets) {
      const prevalidation = metrocountPrevalidationByBucket[bucket.id]?.files || [];
      const plan = computeMetrocountPlan(bucket.items, prevalidation);
      tasks.push(...plan.tasks);
      skipped.push(...plan.skipped);
    }
    return { tasks, skipped };
  }, [metrocountBuckets, metrocountPrevalidationByBucket]);

  // File-identity only — must NOT depend on prevalidation results or the validate
  // effect re-runs after every check completes and gets stuck at "checking".
  const metrocountBucketSignatures = useMemo(() => {
    const signatures = {};
    for (const bucket of metrocountBuckets) {
      const plan = computeMetrocountPlan(bucket.items);
      signatures[bucket.id] = plan.tasks.map((item) => metrocountFileKey(item.file)).sort().join("|");
    }
    return signatures;
  }, [metrocountBuckets]);

  const metrocountAnyPrevalidationChecking = useMemo(
    () =>
      metrocountBuckets.some((bucket) => {
        if (!bucket.items.length) return false;
        return metrocountPrevalidationByBucket[bucket.id]?.status === "checking";
      }),
    [metrocountBuckets, metrocountPrevalidationByBucket]
  );

  const metrocountAllBucketsPrevalidationReady = useMemo(
    () =>
      metrocountBuckets.every((bucket) => {
        if (!bucket.items.length) return true;
        const state = metrocountPrevalidationByBucket[bucket.id];
        return state?.status === "ready" && state.failedFiles === 0;
      }),
    [metrocountBuckets, metrocountPrevalidationByBucket]
  );
  const metrocountMissingMovementCount = useMemo(
    () =>
      metrocountAllPlan.tasks.filter(
        (item) => item.requiresMovementChoice && !item.classMovementPair
      ).length,
    [metrocountAllPlan]
  );
  const metrocountBucketsMissingProjectId = useMemo(
    () =>
      metrocountBuckets.filter(
        (bucket) =>
          bucket.items.length > 0 &&
          !bucket.projectIdNotApplicable &&
          !parseProjectInput(bucket.projectId)
      ).length,
    [metrocountBuckets]
  );
  const metrocountBucketsInvalidProjectId = useMemo(
    () =>
      metrocountBuckets.filter(
        (bucket) =>
          bucket.items.length > 0 &&
          !bucket.projectIdNotApplicable &&
          bucket.projectId.trim() &&
          !parseProjectInput(bucket.projectId)
      ).length,
    [metrocountBuckets]
  );

  useEffect(() => {
    if (!isMetrocountUpload || metrocountSingleGroupMode) {
      setMetrocountCrossGroupDuplicates([]);
      setMetrocountCrossGroupChecking(false);
      return undefined;
    }

    let cancelled = false;
    setMetrocountCrossGroupChecking(true);
    void findMetrocountCrossGroupDuplicateFiles(metrocountBuckets)
      .then((conflicts) => {
        if (!cancelled) setMetrocountCrossGroupDuplicates(conflicts);
      })
      .catch(() => {
        if (!cancelled) setMetrocountCrossGroupDuplicates([]);
      })
      .finally(() => {
        if (!cancelled) setMetrocountCrossGroupChecking(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isMetrocountUpload, metrocountSingleGroupMode, metrocountBuckets, metrocountBucketSignatures]);
  const metrocountActiveProjectId = activeMetrocountBucket?.projectId ?? "";
  const metrocountActiveProjectIdValid = Boolean(
    activeMetrocountBucket?.projectIdNotApplicable ||
      parseProjectInput(metrocountActiveProjectId)
  );

  useEffect(() => {
    activeMetrocountBucketIdRef.current = activeMetrocountBucketId;
  }, [activeMetrocountBucketId]);

  const projectPathSegments = useMemo(() => parseProjectInput(projectId), [projectId]);
  const destinationPrefix = useMemo(
    () =>
      isBtUpload
        ? buildBtDestinationPrefix(projectPathSegments)
        : buildDestinationPrefix(projectPathSegments, locationId),
    [isBtUpload, projectPathSegments, locationId]
  );
  const projectIdValid = Boolean(projectPathSegments);
  const locationIdValid = isSafePathSegment(locationId);
  // BT upload only needs a valid project ID; TRJ and others need both.
  const destinationReady = isBtUpload ? projectIdValid : projectIdValid && locationIdValid;
  const btRequirePlottableCsv = useMemo(
    () =>
      btFolderRequiresPlottableCsv({
        mixedProjectCodes,
        projectIdValid,
      }),
    [mixedProjectCodes, projectIdValid]
  );
  const btFolderValidation = useMemo(
    () => {
      if (!isBtUpload || btUploadFileItems.length === 0) return { ok: true, summary: null };
      // plottableCsv stays non-zero so the supporting-file shortcut does not
      // mark the check finished while the real scan is still running.
      if (csvValidating) return { ok: true, summary: null, plottableCsv: 1, csvFiles: 1 };
      return validateBtFolderStructure(btUploadFileItems, {
        filePickMode: filePickModeRef.current ?? filePickMode,
        pickRoot: folderLabel,
        requirePlottableCsv: btRequirePlottableCsv,
      });
    },
    [isBtUpload, csvValidating, btUploadFileItems, filePickMode, folderLabel, btRequirePlottableCsv]
  );
  const btFolderValid = btFolderValidation.ok;
  const generatedPlanReady = isMetrocountUpload
    ? metrocountAllPlan.tasks.length > 0
    : isBtUpload
      ? btFolderValid && generatedPlan.totalClassified > 0
      : generatedPlan.totalClassified > 0;

  /**
   * Typed Project ID vs majority project code in selected filenames (BT upload only).
   */
  const projectIdMajorityMismatch = useMemo(
    () =>
      isBtUpload && !csvValidating && btUploadFileItems.length > 0
        ? checkProjectIdMajorityMismatch(btUploadFileItems, projectId)
        : null,
    [isBtUpload, csvValidating, btUploadFileItems, projectId]
  );

  const filesMissingProjectCode = useMemo(
    () =>
      isBtUpload && filePickMode === "files" && btUploadFileItems.length > 0
        ? findFilesWithoutProjectCode(btUploadFileItems)
        : [],
    [isBtUpload, filePickMode, btUploadFileItems]
  );
  const filesProjectCodeMismatch = useMemo(
    () =>
      isBtUpload && !csvValidating && btUploadFileItems.length > 0 && projectId.trim()
        ? findFilesWithProjectCodeMismatch(btUploadFileItems, projectId)
        : [],
    [isBtUpload, csvValidating, btUploadFileItems, projectId]
  );
  const btFilePickValid =
    filesMissingProjectCode.length === 0 &&
    filesProjectCodeMismatch.length === 0 &&
    (!mixedProjectCodes || Boolean(btSelectedProjectCode));

  // Excel/supporting-only BT picks skip CSV pre-check once a project is known (typed or mixed pick).
  useEffect(() => {
    if (!isBtUpload || !btUploadFileItems.length || !btFolderValid) return;
    if (btFolderValidation.plottableCsv > 0) return;
    if ((btFolderValidation.csvFiles || 0) > 0) return;
    setCsvValidating(false);
    setBtPrecheckProgress(null);
    setCsvValidationOk(true);
    setBannerAlert((prev) => {
      const summary = String(prev?.summary || "");
      if (!summary.includes("manual-count CSV")) return prev;
      return null;
    });
  }, [
    isBtUpload,
    btUploadFileItems.length,
    btFolderValid,
    btFolderValidation.plottableCsv,
    btRequirePlottableCsv,
  ]);

  const uploadedByExtension = useMemo(
    () => groupUploadedByExtension(result?.uploaded),
    [result?.uploaded]
  );

  const plottableUploadedCsvs = useMemo(() => {
    const uploaded = result?.uploaded || [];
    if (!uploaded.length) return [];
    if (isBtUpload) return filterBtPlottableCsvUploads(uploaded, btDbPlotOptions);
    return uploaded.filter((item) => dbPlotType(item.filename) === "csv");
  }, [isBtUpload, result?.uploaded, btDbPlotOptions]);

  // File pick + nothing plotted → no DB Check / Data Vis (red banner only).
  const hidePostPlotTabsForFailedFileUpload =
    isBtUpload &&
    filePickMode === "files" &&
    Number(result?.plot_failed || 0) > 0 &&
    Number(result?.plot_plotted || 0) === 0;

  const btHasPlottedCsvToDb = btPlotStatsEnableAnalytics({ csvPlotted: result?.plot_csv_plotted });
  const showBtDbValidationTab =
    BT_DB_CHECK_ENABLED &&
    isBtUpload &&
    postUploadMinimalUi &&
    btHasPlottedCsvToDb &&
    Boolean(destinationPrefix) &&
    !hidePostPlotTabsForFailedFileUpload;
  const showBtDataVisualTabEligible =
    BT_DATA_VISUAL_ENABLED &&
    isBtUpload &&
    postUploadMinimalUi &&
    btHasPlottedCsvToDb &&
    Boolean(destinationPrefix) &&
    !hidePostPlotTabsForFailedFileUpload;
  const btDataVisualHasCharts = useMemo(
    () => btDataVisualHasChartData(dataVisualResult),
    [dataVisualResult],
  );
  const showBtDataVisualTab =
    showBtDataVisualTabEligible &&
    (dataVisualLoading ||
      btDataVisualHasCharts ||
      (dataVisualResult == null && !dataVisualError));
  const showBtAnalyticsTab = showBtDbValidationTab || showBtDataVisualTab;
  const showDbValidationTab = showBtDbValidationTab;

  useEffect(() => {
    if (!showBtAnalyticsTab && dataVisualOpen) {
      setDataVisualOpen(false);
    }
  }, [showBtAnalyticsTab, dataVisualOpen]);

  const hasActiveSession = useMemo(() => {
    if (loading || csvValidating || dbValidationLoading) return true;
    if (fileItems.length > 0) return true;
    if (isMetrocountUpload && metrocountAllFileItems.length > 0) return true;
    if (projectId.trim() || locationId.trim()) return true;
    if (resultByTab.bt || resultByTab.metrocount) return true;
    if (retryQueue.length > 0) return true;
    if (showConfirmModal || (isMetrocountUpload && showMetrocountExistingModal)) return true;
    if (metrocountAnyPrevalidationChecking) return true;
    return false;
  }, [
    loading,
    csvValidating,
    dbValidationLoading,
    fileItems.length,
    isMetrocountUpload,
    metrocountAllFileItems.length,
    projectId,
    locationId,
    resultByTab.bt,
    resultByTab.metrocount,
    retryQueue.length,
    showConfirmModal,
    showMetrocountExistingModal,
    metrocountAnyPrevalidationChecking,
  ]);

  const dbValidationIssueCount = useMemo(() => {
    if (!dbValidationResult) return 0;
    return buildBtDataQualityModel(dbValidationResult).totalIssues;
  }, [dbValidationResult]);

  const dbValidationHasIssues = useMemo(() => {
    if (!dbValidationResult) return null;
    const files = dbValidationResult.results || [];
    const quality = buildBtDataQualityModel(dbValidationResult);
    return !dbValidationLoading &&
      ((dbValidationResult.files_checked || 0) > 0 ||
        dbValidationResult.run_trans_id ||
        files.length > 0 ||
        quality.totalIssues > 0)
      ? quality.totalIssues > 0
      : null;
  }, [dbValidationResult, dbValidationLoading]);

  const buildBtClassificationIssuesForPostUpload = (uploadedCsvs = []) => {
    const items =
      btUploadFileItems.length > 0
        ? btUploadFileItems
        : (uploadedCsvs || []).map((item) => {
            const path = String(item.filename || "").replace(/\\/g, "/");
            return { relativePath: path, generatedPath: path };
          });
    if (!items.length) return { misspellings: [], gaps: [] };

    const csvRows = allCsvUploadRows(items, {
      filePickMode,
      pickRoot: folderLabel,
    }).filter((row) =>
      isBtFlowedCsvDatabasePath(
        row.generatedPath || "",
        row.relativePath || "",
        { pickRoot: folderLabel },
      ),
    );
    const classificationOptions = {
      filePickMode,
      pickRoot: folderLabel,
      csvRows,
    };
    return {
      misspellings: findMisspelledClassificationsInUpload(items, classificationOptions),
      gaps: findMissingClassificationsAcrossLocations(items, classificationOptions),
    };
  };

  const buildDbValidationSummary = (fileResults, totalFiles, uploadedCsvs = []) =>
    buildBtDbValidationResult({
      fileResults,
      totalFiles,
      classification_issues: buildBtClassificationIssuesForPostUpload(uploadedCsvs),
      project_code: projectPathSegments?.join("-") || "",
    });

  const resetDbValidation = () => {
    dbValidationGen.current += 1;
    setDbValidationOpen(false);
    setDbValidationLoading(false);
    setDbValidationResult(null);
    setDbValidationError(null);
  };

  const runDbValidation = async (uploadedList = plottableUploadedCsvs, plotFailuresArg = null) => {
    if (!BT_DB_CHECK_ENABLED) return;
    const csvFiles = isBtUpload
      ? filterBtPlottableCsvUploads(uploadedList, btDbPlotOptions)
      : (uploadedList || []).filter((item) => dbPlotType(item.filename) === "csv");
    if (!csvFiles.length || !destinationPrefix || !projectPathSegments) return;

    const gen = ++dbValidationGen.current;
    const objectNames = csvFiles.map((item) => item.filename);
    const projectCode = projectPathSegments.join("-");
    const requestId = newRequestId();
    const BATCH_SIZE = 60;
    const BATCH_CONCURRENCY = 4;
    const plotFailures = Array.isArray(plotFailuresArg)
      ? plotFailuresArg
      : Array.isArray(result?.plot_failures)
        ? result.plot_failures
        : [];

    const seedRows = csvValidationFileResultsForObjectNames(
      btCsvValidationSnapshotRef.current,
      objectNames,
    );
    const hasSeed = seedRows.length > 0;

    setDbValidationError(null);
    if (hasSeed) {
      const enrichedSeed = enrichBtValidationWithPlotFailures(seedRows, plotFailures);
      setDbValidationResult(buildDbValidationSummary(enrichedSeed, objectNames.length, csvFiles));
    } else {
      setDbValidationResult(buildDbValidationSummary([], objectNames.length, csvFiles));
    }
    setDbValidationLoading(true);

    const publish = (fileResults) => {
      if (gen !== dbValidationGen.current) return;
      const enriched = enrichBtValidationWithPlotFailures(fileResults, plotFailures);
      setDbValidationResult(buildDbValidationSummary(enriched, objectNames.length, csvFiles));
    };

    try {
      const batches = [];
      for (let offset = 0; offset < objectNames.length; offset += BATCH_SIZE) {
        batches.push(objectNames.slice(offset, offset + BATCH_SIZE));
      }
      const byObjectName = new Map();
      for (const row of seedRows) {
        if (row?.object_name) byObjectName.set(row.object_name, row);
      }
      await mapWithConcurrency(batches, BATCH_CONCURRENCY, async (batch) => {
        if (gen !== dbValidationGen.current) return [];
        const data = await validateJobTransData(
          {
            project_code: projectCode,
            destination_prefix: destinationPrefix,
            object_names: batch,
          },
          requestId,
        );
        for (const row of data?.results || []) {
          if (row?.object_name) byObjectName.set(row.object_name, row);
        }
        publish([...byObjectName.values()]);
      });
      if (gen !== dbValidationGen.current) return;
      const allResults = [...byObjectName.values()];
      publish(allResults);
      // Even if validate returns nothing useful, still surface plot failures.
      if (!allResults.length && plotFailures.length) {
        publish([]);
      }
    } catch (err) {
      if (gen !== dbValidationGen.current) return;
      if (plotFailures.length) {
        publish([]);
      } else {
        publish([]);
        setDbValidationResult({
          ok: false,
          project_code: projectCode,
          files_checked: 0,
          files_with_issues: 1,
          total_issues: 1,
          total_files: objectNames.length,
          results: [],
        });
        setDbValidationError(friendlyTopLevelApiError(err, requestId));
      }
    } finally {
      if (gen === dbValidationGen.current) setDbValidationLoading(false);
    }
  };

  /** Kick off validate-job-trans as soon as BT upload finishes (do not wait for Analytics → Data Quality). */
  const startBtPostUploadDbValidation = (uploadedList, plotFailuresArg = null, plotStatsArg = null) => {
    if (!BT_DB_CHECK_ENABLED || !destinationPrefix || !projectPathSegments) return;
    if (!filterBtPlottableCsvUploads(uploadedList, btDbPlotOptions).length) return;
    const hideDbCheck =
      filePickMode === "files" &&
      plotStatsArg &&
      plotStatsArg.plotted === 0 &&
      (plotStatsArg.failed > 0 || (plotStatsArg.failures || []).length > 0);
    if (hideDbCheck) return;
    void runDbValidation(uploadedList, plotFailuresArg);
  };

  const ensureDbValidation = () => {
    if (!BT_DB_CHECK_ENABLED || dbValidationLoading) return;
    if (!dbValidationResult || dbValidationError) {
      void runDbValidation();
    }
  };

  const onToggleDbValidation = () => {
    const next = !dbValidationOpen;
    setDbValidationOpen(next);
    if (next) {
      ensureDbValidation();
    }
  };

  const onCloseDbValidation = () => setDbValidationOpen(false);

  const onRecheckDbValidation = () => {
    if (dbValidationLoading) return;
    void runDbValidation();
  };

  // ── Data Visual ────────────────────────────────────────────────────

  const resetDataVisual = () => {
    dataVisualGen.current += 1;
    dataVisualDuringPlotTasksRef.current = [];
    dataVisualDuringPlotMergedRef.current = [];
    dataVisualTransIdsRef.current = {};
    dataVisualAllowlistRef.current = null;
    setDataVisualOpen(false);
    setDataVisualLoading(false);
    setDataVisualLoadingPercent(0);
    setDataVisualResult(null);
    setDataVisualError(null);
  };

  const syncDataVisualAllowlist = (uploadedList) => {
    const csvFiles = filterBtPlottableCsvUploads(uploadedList, btDbPlotOptions);
    dataVisualAllowlistRef.current = new Set(
      csvFiles.map((item) => normalizeDataVisualObjectName(item.filename)),
    );
    return csvFiles;
  };

  const publishDataVisualFiles = (gen, mergedFiles, lastPayload, projectCode) => {
    if (gen !== dataVisualGen.current) return;
    const files = filterDataVisualFilesToAllowlist(mergedFiles, dataVisualAllowlistRef.current);
    dataVisualDuringPlotMergedRef.current = files;
    setDataVisualResult({
      ...(lastPayload || {}),
      ok: files.length > 0,
      project_code: projectCode,
      files,
    });
  };

  const beginDataVisualDuringPlot = () => {
    if (!BT_DATA_VISUAL_ENABLED) return false;
    dataVisualGen.current += 1;
    dataVisualDuringPlotTasksRef.current = [];
    dataVisualDuringPlotMergedRef.current = [];
    setDataVisualLoading(true);
    setDataVisualLoadingPercent(0);
    setDataVisualError(null);
    setDataVisualResult(null);
    return true;
  };

  const ingestDataVisualFromPlotChunk = (plotFiles) => {
    if (!BT_DATA_VISUAL_ENABLED || !destinationPrefix || !projectPathSegments?.length) return;
    const gen = dataVisualGen.current;
    if (!gen) return;

    const allow = dataVisualAllowlistRef.current;
    const csvPlotted = (plotFiles || []).filter((row) => {
      if (!row?.plotted || row?.plot_type !== "csv" || !row?.object_name) return false;
      if (!allow?.size) return true;
      return allow.has(normalizeDataVisualObjectName(row.object_name));
    });
    if (!csvPlotted.length) return;

    const transIdsByObjectName = { ...dataVisualTransIdsRef.current };
    for (const row of csvPlotted) {
      if (row.trans_id) transIdsByObjectName[row.object_name] = row.trans_id;
    }
    dataVisualTransIdsRef.current = transIdsByObjectName;

    const objectNames = csvPlotted.map((row) => row.object_name);
    const projectCode = projectPathSegments.join("-");
    const requestId = newRequestId();

    const task = (async () => {
      try {
        const missing = objectNamesMissingSeries(dataVisualDuringPlotMergedRef.current, objectNames);
        const namesToFetch = missing.length ? missing : objectNames;
        await fetchDataVisualInBatches({
          gen,
          dataVisualGenRef: dataVisualGen,
          projectCode,
          destinationPrefix,
          objectNames: namesToFetch,
          transIdsByObjectName,
          requestId,
          onProgress: (progress) => {
            if (gen !== dataVisualGen.current) return;
            setDataVisualLoadingPercent(Math.max(0, Math.min(100, Number(progress?.percent) || 0)));
          },
          onBatch: (data) => {
            if (gen !== dataVisualGen.current) return;
            const merged = mergeDataVisualFileRows(
              dataVisualDuringPlotMergedRef.current,
              data?.files || [],
            );
            dataVisualDuringPlotMergedRef.current = merged;
            publishDataVisualFiles(gen, merged, data, projectCode);
          },
        });
      } catch (err) {
        if (gen !== dataVisualGen.current) return;
        if (!dataVisualDuringPlotMergedRef.current.length) {
          setDataVisualError(friendlyTopLevelApiError(err, requestId));
        }
      }
    })();

    dataVisualDuringPlotTasksRef.current.push(task);
  };

  const seedDataVisualStubsForUpload = (uploadedList) => {
    if (!BT_DATA_VISUAL_ENABLED || !projectPathSegments?.length) return;
    const csvFiles = filterBtPlottableCsvUploads(uploadedList, btDbPlotOptions);
    if (!csvFiles.length) return;
    const stubs = buildDataVisualStubFiles(csvFiles);
    dataVisualDuringPlotMergedRef.current = stubs;
    const projectCode = projectPathSegments.join("-");
    if (dataVisualGen.current) {
      publishDataVisualFiles(dataVisualGen.current, stubs, null, projectCode);
    } else {
      setDataVisualResult({
        ok: true,
        project_code: projectCode,
        files: stubs,
      });
    }
  };

  const finalizeDataVisualDuringPlot = async () => {
    if (!dataVisualDuringPlotTasksRef.current.length) {
      if (dataVisualGen.current) setDataVisualLoading(false);
      return;
    }
    const pending = dataVisualDuringPlotTasksRef.current;
    dataVisualDuringPlotTasksRef.current = [];
    try {
      await Promise.all(pending);
    } finally {
      if (dataVisualGen.current) setDataVisualLoading(false);
    }
  };

  const runDataVisual = async (
    uploadedList = plottableUploadedCsvs,
    { keepExisting = false, trafficCountsPlotted = null } = {},
  ) => {
    if (!BT_DATA_VISUAL_ENABLED) return;
    const csvFiles = isBtUpload
      ? filterBtPlottableCsvUploads(uploadedList, btDbPlotOptions)
      : (uploadedList || []).filter((item) => dbPlotType(item.filename) === "csv");
    if (!csvFiles.length || !destinationPrefix || !projectPathSegments) return;
    const countsWerePlotted =
      trafficCountsPlotted == null
        ? btPlotStatsEnableAnalytics({ csvPlotted: result?.plot_csv_plotted })
        : Boolean(trafficCountsPlotted);
    if (isBtUpload && !countsWerePlotted) return;

    const objectNames = csvFiles.map((item) => item.filename);
    const projectCode = projectPathSegments.join("-");

    if (!keepExisting) {
      const gen = ++dataVisualGen.current;
      dataVisualDuringPlotTasksRef.current = [];
      dataVisualTransIdsRef.current = {};
      const stubs = buildDataVisualStubFiles(csvFiles);
      dataVisualDuringPlotMergedRef.current = stubs;
      setDataVisualError(null);
      publishDataVisualFiles(gen, stubs, null, projectCode);
    } else if (!dataVisualGen.current) {
      beginDataVisualDuringPlot();
      seedDataVisualStubsForUpload(csvFiles);
    }

    const gen = dataVisualGen.current;
    if (!gen) return;

    const merged = dataVisualDuringPlotMergedRef.current?.length
      ? dataVisualDuringPlotMergedRef.current
      : buildDataVisualStubFiles(csvFiles);
    dataVisualDuringPlotMergedRef.current = merged;
    const missingNames = objectNamesMissingSeries(merged, objectNames);
    if (!missingNames.length) {
      setDataVisualLoading(false);
      setDataVisualLoadingPercent(0);
      return;
    }

    const requestId = newRequestId();
    setDataVisualLoading(true);
    setDataVisualError(null);
    try {
      await finalizeDataVisualDuringPlot();
      await fetchDataVisualInBatches({
        gen,
        dataVisualGenRef: dataVisualGen,
        projectCode,
        destinationPrefix,
        objectNames: missingNames,
        transIdsByObjectName: dataVisualTransIdsRef.current,
        requestId,
        onProgress: (progress) => {
          if (gen !== dataVisualGen.current) return;
          setDataVisualLoadingPercent(Math.max(0, Math.min(100, Number(progress?.percent) || 0)));
        },
        onBatch: (data) => {
          if (gen !== dataVisualGen.current) return;
          const nextMerged = mergeDataVisualFileRows(
            dataVisualDuringPlotMergedRef.current,
            data?.files || [],
          );
          dataVisualDuringPlotMergedRef.current = nextMerged;
          publishDataVisualFiles(gen, nextMerged, data, projectCode);
        },
      });
    } catch (err) {
      if (gen !== dataVisualGen.current) return;
      if (!dataVisualDuringPlotMergedRef.current.some((f) => !f._stub)) {
        setDataVisualError(friendlyTopLevelApiError(err, requestId));
      }
    } finally {
      if (gen === dataVisualGen.current) {
        setDataVisualLoading(false);
        setDataVisualLoadingPercent(0);
        if (projectCode && dataVisualDuringPlotMergedRef.current?.length) {
          prefetchBtAllFlowSession(projectCode, dataVisualDuringPlotMergedRef.current);
        }
      }
    }
  };

  const startBtPostUploadAnalytics = (uploadedList, plotFailuresArg = null, plotStatsArg = null) => {
    if (plotStatsArg && !btPlotStatsEnableAnalytics(plotStatsArg)) return;
    startBtPostUploadDbValidation(uploadedList, plotFailuresArg, plotStatsArg);
    const csvFiles = syncDataVisualAllowlist(uploadedList);
    if (!BT_DATA_VISUAL_ENABLED || !csvFiles.length) return;
    if (!dataVisualGen.current) {
      beginDataVisualDuringPlot();
    }
    seedDataVisualStubsForUpload(csvFiles);
    dataVisualDuringPlotMergedRef.current = filterDataVisualFilesToAllowlist(
      dataVisualDuringPlotMergedRef.current,
      dataVisualAllowlistRef.current,
    );
    void runDataVisual(uploadedList, { keepExisting: true, trafficCountsPlotted: true });
  };

  const onToggleDataVisual = () => {
    const canOpen = BT_DATA_VISUAL_ENABLED || BT_DB_CHECK_ENABLED;
    if (!canOpen) return;
    const next = !dataVisualOpen;
    setDataVisualOpen(next);
    if (next) {
      setDbValidationOpen(false);
      if (BT_DATA_VISUAL_ENABLED && !dataVisualLoading && plottableUploadedCsvs.length) {
        if (!dataVisualAllowlistRef.current?.size) {
          syncDataVisualAllowlist(plottableUploadedCsvs);
        }
        const hasSeries = (dataVisualResult?.files || []).some((f) => f?.series && Object.keys(f.series).length > 0);
        if (!hasSeries) {
          void runDataVisual(plottableUploadedCsvs, { keepExisting: Boolean(dataVisualResult?.files?.length) });
        }
      }
    }
  };

  const onCloseDataVisual = () => setDataVisualOpen(false);

  const onRefreshDataVisual = () => {
    if (dataVisualLoading) return;
    void runDataVisual(plottableUploadedCsvs, { keepExisting: true });
  };

  const inputCls = `w-full rounded-lg border px-3.5 py-2.5 text-sm transition-all duration-150 focus:outline-none focus:ring-2 ${theme.input} ${theme.inputFocus}`;
  const labelCls = `block text-xs font-semibold uppercase tracking-wider mb-1.5 ${theme.textMuted}`;

  const resetUploadSession = () => {
    const key = uploadResultTabRef.current;
    setBannerAlert(null);
    setResultByTab((prev) => ({ ...prev, [key]: null }));
    setPostUploadMinimalUiByTab((prev) => ({ ...prev, [key]: false }));
    setRetryQueue([]);
    setClientHint("");
    setUploadProgress(null);
    clearNetworkRetry();
    clearNetworkInterruption();
    setMetrocountRetryRequested(false);
    metrocountAbortRequestedRef.current = false;
    if (key === "bt") {
      resetDbValidation();
      resetDataVisual();
    }
  };

  const handleMetrocountNetworkIssueChange = useCallback(
    (active, _remainingMs, { force = false } = {}) => {
      if (!active || !force) return;
      markNetworkInterruption();
    },
    [markNetworkInterruption],
  );

  const beginBtUploadSession = useCallback(() => {
    try {
      btUploadAbortRef.current?.abort();
    } catch {
      /* ignore */
    }
    const runId = ++btUploadRunRef.current;
    const controller = new AbortController();
    btUploadAbortRef.current = controller;
    return { signal: controller.signal, runId };
  }, []);

  const abortBtUploadSession = useCallback(() => {
    try {
      btUploadAbortRef.current?.abort();
    } catch {
      /* ignore */
    }
    btUploadAbortRef.current = null;
  }, []);

  const handleBtNetworkLost = useCallback(() => {
    abortBtUploadSession();
    markNetworkInterruption();
    setLoading(false);
    setUploadProgress(null);
    setRetryQueue([]);
    setResult(null);
    setBannerAlert(null);
    clearNetworkRetry();
  }, [abortBtUploadSession, markNetworkInterruption, clearNetworkRetry]);

  useEffect(() => {
    btPrevalidationByProjectCodeRef.current = btPrevalidationByProjectCode;
  }, [btPrevalidationByProjectCode]);

  useEffect(() => {
    csvValidationOkRef.current = csvValidationOk;
  }, [csvValidationOk]);

  useEffect(() => {
    if (!isBtUpload || !loading) return undefined;
    return startUploadConnectivityWatch({
      onLost: handleBtNetworkLost,
      periodicProbe: false,
    });
  }, [isBtUpload, loading, handleBtNetworkLost]);

  useEffect(() => {
    // Reconnect countdown flow is disabled for raw uploads.
    return undefined;
  }, [
    activateNetworkRetryCountdown,
    isBtUpload,
    isMetrocountUpload,
    loading,
    networkRetryActive,
  ]);

  useEffect(() => {
    if (!isMetrocountUpload) {
      setMetrocountPrevalidationByBucket({});
      return;
    }

    const cleanups = [];

    for (const bucket of metrocountBuckets) {
      const bucketId = bucket.id;
      const plan = computeMetrocountPlan(bucket.items);
      const files = plan.tasks.map((item) => item.file).filter(Boolean);

      if (!files.length) {
        setMetrocountPrevalidationByBucket((prev) => {
          if (prev[bucketId]?.status === "idle") return prev;
          return { ...prev, [bucketId]: METROCOUNT_PREVALIDATION_IDLE };
        });
        continue;
      }

      let cancelled = false;
      const requestId = newRequestId();
      setMetrocountPrevalidationByBucket((prev) => ({
        ...prev,
        [bucketId]: { status: "checking", okFiles: 0, failedFiles: 0, files: [] },
      }));

      void validateMetrocountBulk(files, requestId)
        .then((data) => {
          if (cancelled) return;
          const rows = Array.isArray(data?.files) ? data.files : [];
          const okFiles = rows.filter((row) => row?.ok).length;
          const failedFiles = rows.length - okFiles;
          setMetrocountPrevalidationByBucket((prev) => ({
            ...prev,
            [bucketId]: {
              status: "ready",
              okFiles,
              failedFiles,
              files: rows,
            },
          }));
        })
        .catch((err) => {
          if (cancelled) return;
          const { summary, technical } = friendlyTopLevelApiError(err, requestId);
          setMetrocountPrevalidationByBucket((prev) => ({
            ...prev,
            [bucketId]: {
              status: "error",
              okFiles: 0,
              failedFiles: files.length,
              files: files.map((file) => ({
                file_name: file.name,
                kind: null,
                ok: false,
                errors: [summary || "Could not complete pre-upload validation."],
              })),
            },
          }));
          if (bucketId === activeMetrocountBucketIdRef.current) {
            setBannerAlert({
              summary: `Could not run MetroCount pre-upload validation. ${summary}`,
              technical,
            });
          }
        });

      cleanups.push(() => {
        cancelled = true;
      });
    }

    return () => {
      cleanups.forEach((fn) => fn());
    };
  }, [isMetrocountUpload, metrocountBuckets, metrocountBucketSignatures]);

  const onSwitchUploadTab = (tabId) => {
    if (tabId === activeUploadTab) return;
    if ((tabId === "deliverable" || tabId === "analytics") && !isSidebarNavTabEnabled(tabId)) return;
    // Preserve each tab's upload state (folder, results, validation) when switching.
    setActiveUploadTab(tabId);
  };

  const abortBtCsvValidation = () => {
    try {
      btCsvValidationAbortRef.current?.abort();
    } catch {
      /* ignore */
    }
    btCsvValidationAbortRef.current = null;
    btCsvForegroundValidationRef.current = null;
  };

  /** Wait for in-flight server CSV parse after optimistic local unlock. */
  const awaitForegroundCsvValidation = async () => {
    const pending = btCsvForegroundValidationRef.current;
    if (!pending?.promise) return csvValidationOkRef.current;
    if (pending.gen !== csvValidationGen.current) return csvValidationOkRef.current;
    try {
      await pending.promise;
    } catch {
      /* errors applied via banner state */
    }
    return csvValidationOkRef.current;
  };

  const clearUploadDiffCache = useCallback(() => {
    uploadDiffCacheRef.current = { signature: "", diff: null, promise: null };
  }, []);

  const ensureUploadDiffCached = useCallback(
    async ({ force = false } = {}) => {
      if (!destinationPrefix || !generatedPlan.uploadItems.length) return null;
      const payload = {
        destination_prefix: destinationPrefix,
        planned_paths: generatedPlan.uploadItems.map((row) => row.generatedPath),
      };
      const signature = uploadDiffRequestSignature(payload);
      const cache = uploadDiffCacheRef.current;
      if (!force && cache.signature === signature && cache.diff) return cache.diff;
      if (!force && cache.signature === signature && cache.promise) return cache.promise;

      const requestId = newRequestId();
      const promise = fetchUploadDiff(payload, requestId)
        .then((diff) => {
          uploadDiffCacheRef.current = { signature, diff, promise: null };
          return diff;
        })
        .catch((err) => {
          if (uploadDiffCacheRef.current.signature === signature) {
            uploadDiffCacheRef.current = { signature, diff: null, promise: null };
          }
          throw err;
        });
      uploadDiffCacheRef.current = {
        signature,
        diff: cache.signature === signature ? cache.diff : null,
        promise,
      };
      return promise;
    },
    [destinationPrefix, generatedPlan.uploadItems],
  );

  const uploadDiffPrefetchKey = useMemo(() => {
    if (!isBtUpload || csvValidating || !destinationPrefix || !generatedPlan.uploadItems.length) return "";
    return uploadDiffRequestSignature({
      destination_prefix: destinationPrefix,
      planned_paths: generatedPlan.uploadItems.map((row) => row.generatedPath),
    });
  }, [isBtUpload, csvValidating, destinationPrefix, generatedPlan.uploadItems]);

  useEffect(() => {
    if (!isBtUpload || !destinationReady || !generatedPlanReady || !uploadDiffPrefetchKey) return;
    void ensureUploadDiffCached().catch(() => {});
  }, [
    isBtUpload,
    destinationReady,
    generatedPlanReady,
    uploadDiffPrefetchKey,
    ensureUploadDiffCached,
  ]);

  const clearBtPrevalidationCache = () => {
    btBackgroundValidationGenRef.current += 1;
    setBtPrevalidationByProjectCode({});
  };

  const storeBtPrevalidationResult = (projectCode, signature, result) => {
    if (!projectCode || !signature) return;
    setBtPrevalidationByProjectCode((prev) => ({
      ...prev,
      [projectCode]: {
        status: "ready",
        signature,
        csvValidationOk: result.csvValidationOk,
        bannerAlert: result.bannerAlert,
      },
    }));
  };

  const queueBackgroundBtProjectValidations = (activeProjectCode, allItems, groups) => {
    if (!activeProjectCode || !groups?.length) return;
    const bgGen = ++btBackgroundValidationGenRef.current;
    for (const group of groups) {
      if (!group.code || group.code === activeProjectCode) continue;
      const projectItems = filterFileItemsByProjectCode(allItems, group.code);
      if (!projectItems.length) continue;
      const signature = btProjectFileSignature(projectItems);
      const cached = btPrevalidationByProjectCodeRef.current[group.code];
      if (
        cached?.signature === signature
        && (cached.status === "ready" || cached.status === "checking")
      ) {
        continue;
      }
      void runBtCsvContentValidation(projectItems, {
        projectCode: group.code,
        signature,
        background: true,
        backgroundGen: bgGen,
        allItems,
        filePickMode: filePickModeRef.current ?? filePickMode,
      });
    }
  };

  const publishBtPrecheck = (patch, force = false) => {
    const now = performance.now();
    const finished = patch.total > 0 && patch.done >= patch.total;
    const labelChanged = btPrecheckLabelRef.current !== patch.label;
    if (!force && !finished && !labelChanged && now - btPrecheckPaintAtRef.current < 200) return;
    btPrecheckPaintAtRef.current = now;
    btPrecheckLabelRef.current = patch.label || "";
    setBtPrecheckProgress(patch);
  };

  const runBtCsvContentValidation = async (items, options = {}) => {
    const {
      projectCode = null,
      signature = null,
      background = false,
      backgroundGen = 0,
      signal: externalSignal = null,
      allItems = null,
      pickRoot: pickRootArg = null,
      filePickMode: filePickModeArg = null,
    } = options;
    const pickRoot = pickRootArg ?? folderLabel;
    const effectiveFilePickMode = filePickModeArg ?? filePickModeRef.current ?? filePickMode;
    const csvValidationOptions = {
      filePickMode: effectiveFilePickMode,
      pickRoot,
      preUploadScope: true,
    };

    const blocksOnEmpty = btPreUploadEmptyCsvItems(items, csvValidationOptions).length > 0;

    const skipCsvCheck = (ok, bannerAlert = null) => {
      const uploadOk = blocksOnEmpty ? false : ok;
      if (projectCode && signature) {
        storeBtPrevalidationResult(projectCode, signature, { csvValidationOk: uploadOk, bannerAlert });
      }
      if (background) return;
      setBannerAlert(bannerAlert);
      setCsvValidationOk(uploadOk);
      setCsvValidating(false);
      setBtPrecheckProgress(null);
      btPrecheckLabelRef.current = "";
    };

    if (!items.length) {
      skipCsvCheck(true);
      return;
    }

    const gen = background ? null : ++csvValidationGen.current;
    let signal = externalSignal;
    if (!background && !signal) {
      abortBtCsvValidation();
      const controller = new AbortController();
      btCsvValidationAbortRef.current = controller;
      signal = controller.signal;
    }

    if (!background) {
      btActiveValidationProjectRef.current = projectCode;
      setCsvValidationOk(false);
      setCsvValidating(true);
      setBannerAlert(null);
      publishBtPrecheck({
        done: 0,
        total: items.length,
        unit: "files",
        label: "Preparing pre-upload check…",
      }, true);
      await yieldToMain();
      if (
        gen !== csvValidationGen.current
        || (projectCode && btActiveValidationProjectRef.current !== projectCode)
      ) {
        return;
      }
    }

    const localScanItems = btCsvLocalPreflightFileItems(allItems, items);
    const structuralOptions = {
      filePickMode: effectiveFilePickMode,
      pickRoot: pickRoot,
      requirePlottableCsv: btFolderRequiresPlottableCsv({
        projectIdValid: Boolean(parseProjectInput(projectId)),
        projectCode,
      }),
    };
    const structural = validateBtFolderStructure(items, structuralOptions);
    await yieldForInput();
    if (
      !background
      && (
        gen !== csvValidationGen.current
        || (projectCode && btActiveValidationProjectRef.current !== projectCode)
      )
    ) {
      return;
    }
    const localScanStructural = validateBtFolderStructure(localScanItems, structuralOptions);
    await yieldForInput();
    const structuralFallback = !structural.ok
      ? { summary: structural.summary, technical: structural.technical || undefined }
      : null;
    const needsFullCsvValidation = structural.ok && structural.plottableCsv > 0;
    const needsLocalCsvPreflight = hasCountFolderCsvPreflight(localScanItems, csvValidationOptions)
      || preUploadReviewCsvRows(localScanItems, csvValidationOptions).length > 0;

    if (!needsFullCsvValidation && !needsLocalCsvPreflight) {
      if (!structural.ok) {
        skipCsvCheck(false, structuralFallback);
      } else {
        skipCsvCheck(true);
      }
      return;
    }

    if (projectCode && signature) {
      setBtPrevalidationByProjectCode((prev) => {
        const cached = prev[projectCode];
        if (cached?.signature === signature && cached.status === "ready") return prev;
        if (background && cached?.signature === signature && cached.status === "checking") return prev;
        return {
          ...prev,
          [projectCode]: {
            status: "checking",
            signature,
            csvValidationOk: false,
            bannerAlert: null,
          },
        };
      });
    }

    const isStale = () => {
      if (background) {
        return backgroundGen !== btBackgroundValidationGenRef.current;
      }
      return gen !== csvValidationGen.current
        || (projectCode && btActiveValidationProjectRef.current !== projectCode);
    };

    const applyValidationResult = (bannerAlert, csvValidationOk) => {
      const uploadOk = blocksOnEmpty ? false : csvValidationOk;
      if (projectCode && signature) {
        storeBtPrevalidationResult(projectCode, signature, { bannerAlert, csvValidationOk: uploadOk });
      }
      if (background || isStale()) return;
      setBannerAlert(bannerAlert);
      setCsvValidationOk(uploadOk);
    };

    const requestId = newRequestId();
    const onProgress = background
      ? undefined
      : (patch) => {
        if (isStale()) return;
        publishBtPrecheck(patch);
      };
    const classificationIssues = async () => {
      const preUploadMode = resolveBtPreUploadCsvMode(items, csvValidationOptions);
      const csvRows = (await allCsvUploadRowsAsync(items, csvValidationOptions)).filter((row) =>
        isBtPreUploadCheckCsvPath(row.relativePath, row.generatedPath, preUploadMode),
      );
      const scoped = { ...csvValidationOptions, csvRows };
      const misspelledClassifications = findMisspelledClassificationsInUpload(items, scoped);
      const classificationGaps = findMissingClassificationsAcrossLocations(items, scoped);
      return { misspelledClassifications, classificationGaps };
    };
    const withClassificationReport = async (alert, extra = {}, reportItems = items) => {
      const { misspelledClassifications, classificationGaps } = await classificationIssues();
      const merged = mergeUploadAlerts([
        alert,
        formatMisspelledClassificationAlert(misspelledClassifications),
        formatMissingClassificationAlert(classificationGaps),
      ]);
      return attachBlockingCsvNotice(withBtLocationReport(merged, {
        misspellings: misspelledClassifications,
        gaps: classificationGaps,
        ...extra,
      }, reportItems), alert);
    };
    const runValidationBody = async () => {
      try {
        const localFailures = await validatePlottableCsvsLocally(localScanItems, {
          ...csvValidationOptions,
          signal,
          onProgress,
        });
        if (isStale()) return;
        if (localFailures.length) {
          // Red banner keeps the file list. The location report still lists
          // missing classes and other review items underneath it.
          const localAlert = formatLocalCsvValidationAlert(localFailures);
          applyValidationResult(
            await withClassificationReport(localAlert, {
              blockingCategories: localAlert?.categories,
            }, localScanItems),
            false,
          );
          return;
        }

        if (!needsFullCsvValidation) {
          const gcsOnlyAlert = structural.gcsOnlyCsv
            ? formatBtGcsOnlyNoDatabasePlotAlert({
                pickRoot,
                plottableCsv: structural.plottableCsv,
                csvFiles: localScanStructural.csvFiles ?? structural.csvFiles,
              })
            : null;
          const layoutWarning = formatBtMissingFlowedCsvLayoutWarningIfNeeded(
            localScanItems,
            structural,
            csvValidationOptions,
          );
          applyValidationResult(
            mergeUploadAlerts([gcsOnlyAlert, layoutWarning, structuralFallback]),
            structural.ok,
          );
          return;
        }

        const data = await validateAllPlottableCsvs(items, requestId, {
          ...csvValidationOptions,
          signal,
          projectCode,
          typedProjectId: projectId,
          onProgress,
        });
        if (isStale()) return;
        btCsvValidationSnapshotRef.current = data;
        const alert = formatCsvValidationAlert(data);
        if (alert) {
          applyValidationResult(
            await withClassificationReport(alert, {
              blockingCategories: alert.categories,
            }),
            false,
          );
          return;
        }

        const duplicateGroups = await findDuplicateContentGroupsAmongPlottableCsvs(items, {
          ...csvValidationOptions,
          signal,
          onProgress,
        });
        if (isStale()) return;
        const { misspelledClassifications, classificationGaps } = await classificationIssues();
        const dataQualityAlert = formatBtPreUploadDataQualityAlert(data);
        const layoutWarning = formatBtMissingFlowedCsvLayoutWarningIfNeeded(
          localScanItems,
          structural,
          csvValidationOptions,
        );
        const merged = mergeUploadAlerts([
          formatMisspelledClassificationAlert(misspelledClassifications),
          formatMissingClassificationAlert(classificationGaps),
          dataQualityAlert,
          formatDuplicateContentAlert(duplicateGroups),
          layoutWarning,
        ]);
        applyValidationResult(
          withBtLocationReport(merged, {
            misspellings: misspelledClassifications,
            gaps: classificationGaps,
            duplicateGroups,
            dataQualityCategories: dataQualityAlert?.categories,
          }, items),
          true,
        );

        if (!background && projectCode) {
          queueBackgroundBtProjectValidations(
            projectCode,
            allItems || fileItems,
            buildBtProjectCodeGroups(allItems || fileItems),
          );
        }
      } catch (err) {
        if (err?.name === "AbortError" || err?.code === "ERR_CANCELED") return;
        if (isStale()) return;
        if (!background) setCsvValidationOk(false);
        const { summary, technical } = friendlyTopLevelApiError(err, requestId);
        applyValidationResult({
          summary: `Could not validate CSV contents. ${summary}`,
          technical,
        }, false);
      } finally {
        if (!background && !isStale()) {
          setCsvValidating(false);
          setBtPrecheckProgress(null);
          btPrecheckLabelRef.current = "";
        }
      }
    };

    const validationPromise = runValidationBody();
    if (!background) {
      btCsvForegroundValidationRef.current = { gen, promise: validationPromise };
      validationPromise.finally(() => {
        if (btCsvForegroundValidationRef.current?.gen === gen) {
          btCsvForegroundValidationRef.current = null;
        }
      });
    }
    await validationPromise;
  };

  /**
   * In file(s) pick mode, the same filename can appear multiple times (files from different
   * directories). Append "(2)", "(3)" … before the extension so each gets a unique GCS path
   * and a separate DB record.
   */
  const deduplicateRelativePaths = (items) => {
    const countMap = new Map();
    return items.map((item) => {
      const name = item.relativePath;
      const count = (countMap.get(name) ?? 0) + 1;
      countMap.set(name, count);
      if (count === 1) return item;
      const dotIdx = name.lastIndexOf(".");
      const renamed =
        dotIdx >= 0
          ? `${name.slice(0, dotIdx)} (${count})${name.slice(dotIdx)}`
          : `${name} (${count})`;
      return { ...item, relativePath: renamed };
    });
  };

  const applyPickedItems = (items, rootName, { asTab, pickMode: pickModeOverride, unreadable } = {}) => {
    const tab = asTab ?? activeUploadTab;
    const btMode = tab === "bt";
    const pickMode = pickModeOverride ?? (btMode ? filePickMode : "folder");
    if (pickMode === "folder") {
      items = prepareFolderUploadItems(items).items;
    }
    const blockingEmpty = btPreUploadEmptyCsvItems(items, { filePickMode: pickMode });
    const pickedHint = partialFolderReadHint(unreadable, blockingEmpty);
    if (btMode) {
      filePickModeRef.current = pickMode;
    }
    setPostUploadMinimalUi(false);
    setRetryQueue([]);
    if (btMode) {
      setBtSelectedProjectCode(null);
      clearBtPrevalidationCache();
      abortBtCsvValidation();
      clearUploadDiffCache();
    }
    if (!items.length) {
      const folderName = String(rootName || "").trim();
      setFolderLabel(folderName);
      setFileItems([]);
      setClientHint("");
      setCsvValidationOk(false);
      setCsvValidating(false);
      setBannerAlert({
        summary: pickedHint || (folderName
          ? `The folder "${folderName}" is empty. Select a folder that contains files.`
          : "The selected folder is empty. Select a folder that contains files."),
      });
      return;
    }

    if (btMode) {
      const disallowedOnPick = findDisallowedBtUploadFiles(items);
      if (disallowedOnPick.length > 0) {
        setFolderLabel(rootName);
        setFileItems(items);
        setClientHint("");
        setCsvValidationOk(false);
        setCsvValidating(false);
        setBannerAlert(formatDisallowedBtUploadFilesAlert(disallowedOnPick));
        return;
      }
    }

    const queueItems = items;

    const mixedOnPick = btMode ? getMixedProjectCodesSummary(queueItems) : null;
    const requirePlottableOnPick = btFolderRequiresPlottableCsv({
      mixedProjectCodes: mixedOnPick,
      projectIdValid: Boolean(parseProjectInput(projectId)),
    });
    const structural = validateBtFolderStructure(queueItems, {
      filePickMode: pickMode,
      pickRoot: rootName,
      requirePlottableCsv: requirePlottableOnPick,
    });
    const fullFolderStructural = btMode
      ? validateBtFolderStructure(items, {
          filePickMode: pickMode,
          pickRoot: rootName,
          requirePlottableCsv: requirePlottableOnPick,
        })
      : null;

    if (btMode && pickMode === "files") {
      const malformedProjectIds = findCsvFilesWithMalformedProjectId(items);
      if (malformedProjectIds.length > 0) {
        setFolderLabel(rootName);
        setFileItems(items);
        setClientHint("");
        setBannerAlert(formatMalformedProjectIdAlert(malformedProjectIds));
        setCsvValidationOk(false);
        setCsvValidating(false);
        return;
      }

      const missingCode = findFilesWithoutProjectCode(items);
      if (missingCode.length > 0) {
        setFolderLabel(rootName);
        setFileItems(items);
        setClientHint("");
        const preview = missingCode
          .slice(0, 8)
          .map((f) => f.relativePath)
          .join("\n");
        const more = missingCode.length > 8 ? `\n(+${missingCode.length - 8} more)` : "";
        setBannerAlert({
          summary: `${missingCode.length} selected file(s) have no project ID (NN-NNNNNN) in the filename. Each file must include a project code when using File(s) mode.`,
          technical: `${preview}${more}`,
        });
        setCsvValidationOk(false);
        setCsvValidating(false);
        return;
      }
    }

    setFolderLabel(rootName);
    setFileItems(queueItems);
    setClientHint(pickedHint);
    if (!structural.ok && !(btMode && mixedOnPick?.codes?.length)) {
      const relaxed = validateBtFolderStructure(queueItems, {
        filePickMode: pickMode,
        pickRoot: rootName,
        requirePlottableCsv: false,
      });
      if (
        btMode &&
        relaxed.ok &&
        relaxed.plottableCsv === 0 &&
        relaxed.csvFiles === 0
      ) {
        setBannerAlert(null);
        setCsvValidationOk(false);
        setCsvValidating(false);
        return;
      }
      if (
        btMode
        && ((fullFolderStructural?.csvFiles || 0) > 0 || (structural.csvFiles || 0) > 0)
      ) {
        setBannerAlert(null);
        setCsvValidationOk(false);
        setCsvValidating(false);
        void runBtCsvContentValidation(queueItems, {
          pickRoot: rootName,
          allItems: items,
          filePickMode: pickMode,
        });
        return;
      }
      setBannerAlert({
        summary: structural.summary,
        technical: structural.technical || undefined,
        severity: structural.severity,
      });
      setCsvValidationOk(false);
      setCsvValidating(false);
      return;
    }

    setBannerAlert(null);
    setCsvValidationOk(false);
    setCsvValidating(false);

    if (mixedOnPick?.codes?.length) {
      const defaultCode = mixedOnPick.codes[0].code;
      const defaultItems = filterFileItemsByProjectCode(queueItems, defaultCode);
      const defaultSignature = btProjectFileSignature(defaultItems);
      setBtSelectedProjectCode(defaultCode);
      setProjectId((prev) => (String(prev || "").trim() ? prev : defaultCode));
      void runBtCsvContentValidation(defaultItems, {
        projectCode: defaultCode,
        signature: defaultSignature,
        allItems: items,
        pickRoot: rootName,
        filePickMode: pickMode,
      });
      return;
    }

    setBtSelectedProjectCode(null);
    void runBtCsvContentValidation(queueItems, {
      pickRoot: rootName,
      allItems: items,
      filePickMode: pickMode,
    });
  };

  const selectBtProjectCode = useCallback(
    (code) => {
      const nextCode = String(code || "").trim().toUpperCase();
      if (!nextCode || nextCode === btSelectedProjectCode) return;

      const selectSeq = ++btProjectSelectSeqRef.current;
      setBtSelectedProjectCode(nextCode);
      setProjectId(nextCode);
      btActiveValidationProjectRef.current = nextCode;
      csvValidationGen.current += 1;
      abortBtCsvValidation();
      setCsvValidationOk(false);
      setCsvValidating(true);
      setBannerAlert(null);
      publishBtPrecheck({
        done: 0,
        total: 0,
        unit: "files",
        label: "Preparing pre-upload check…",
      }, true);

      const pickedItems = fileItems;
      const pickedMode = filePickModeRef.current ?? filePickMode;
      const cachedAtClick = btPrevalidationByProjectCode[nextCode];
      void (async () => {
        await yieldToMain();
        if (selectSeq !== btProjectSelectSeqRef.current) return;
        const projectItems = filterFileItemsByProjectCode(pickedItems, nextCode);
        const signature = btProjectFileSignature(projectItems);
        const cached = cachedAtClick?.signature === signature
          ? cachedAtClick
          : btPrevalidationByProjectCodeRef.current[nextCode];
        if (cached?.status === "ready" && cached.signature === signature) {
          setBannerAlert(cached.bannerAlert);
          setCsvValidationOk(cached.csvValidationOk);
          setCsvValidating(false);
          setBtPrecheckProgress(null);
          return;
        }
        await runBtCsvContentValidation(projectItems, {
          projectCode: nextCode,
          signature,
          allItems: pickedItems,
          pickRoot: folderLabel,
          filePickMode: pickedMode,
        });
      })();
    },
    [btSelectedProjectCode, btPrevalidationByProjectCode, fileItems, filePickMode]
  );

  const ingestFromHome = async ({ targetTab, items, pickMode = "folder", rootName = "upload", files, projectId: suggestedProjectId, skippedUnreadable }) => {
    resetUploadSession();
    setActiveUploadTab(targetTab);
    setProjectId(suggestedProjectId || "");
    setBtSelectedProjectCode(null);
    setLocationId("");
    resetMetrocountBucketsState();
    setFileItems([]);

    if (targetTab === "metrocount") {
      const bucket = createMetrocountBucket();
      setMetrocountSingleGroupMode(true);
      setMetrocountBuckets([bucket]);
      setActiveMetrocountBucketId(bucket.id);
      const incoming = files || items.map((item) => item.file);
      await appendMetrocountItems(
        incoming,
        [],
        (updater) => updateMetrocountBucketItems(bucket.id, updater),
        setFolderLabel,
        setPostUploadMinimalUi,
        setRetryQueue,
        setClientHint,
        setBannerAlert
      );
      return;
    }

    if (targetTab === "bt") {
      setFilePickMode(pickMode);
      applyPickedItems(items, rootName, { asTab: "bt", pickMode, unreadable: skippedUnreadable });
    }
  };

  const onPickFolderLegacy = async (e) => {
    const fileList = e.target.files;
    const isBtPick = activeUploadTab === "bt";
    resetUploadSession();

    if (!fileList?.length) {
      e.target.value = "";
      setFolderLabel("");
      setFileItems([]);
      setPostUploadMinimalUi(false);
      setClientHint("");
      setCsvValidationOk(false);
      setCsvValidating(false);
      setBannerAlert({
        summary: "The selected folder is empty. Select a folder that contains files.",
      });
      return;
    }

    if (activeUploadTab === "metrocount") {
      const list = Array.from(fileList);
      e.target.value = "";
      const ignored = list.filter((file) => {
        const ext = getExtension(file.name);
        return ext !== ".txt" && ext !== ".prn";
      }).length;
      if (ignored > 0) {
        setBannerAlert({ summary: `${ignored} non-MetroCount file(s) were ignored (.txt/.prn only).` });
      }
      await appendMetrocountItems(
        list,
        metrocountActiveFileItems,
        (updater) => updateMetrocountBucketItems(activeMetrocountBucketId, updater),
        setFolderLabel,
        setPostUploadMinimalUi,
        setRetryQueue,
        setClientHint,
        setBannerAlert
      );
      return;
    }

    if (isBtPick) {
      setFilePickMode("folder");
      setCsvValidating(true);
      publishBtPrecheck({
        done: 0,
        total: fileList.length,
        unit: "files",
        label: "Reading selected folder…",
      }, true);
      await yieldToMain();
    }
    const items = await fileItemsFromFileList(fileList, (patch) => {
      if (!isBtPick) return;
      publishBtPrecheck({ ...patch, label: "Reading selected folder…" });
    });
    e.target.value = "";
    const root = items[0]?.file?.webkitRelativePath?.split("/")[0] || items[0]?.relativePath?.split("/")[0] || "folder";
    applyPickedItems(items, root, { pickMode: "folder" });
  };

  const onFolderDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setFolderDragActive(false);
    resetUploadSession();

    if (activeUploadTab === "metrocount") {
      const droppedFiles = Array.from(e.dataTransfer.files || []);
      if (!droppedFiles.length) {
        setBannerAlert({ summary: "Drop .txt or .prn files here." });
        return;
      }
      const ignored = droppedFiles.filter((file) => {
        const ext = getExtension(file.name);
        return ext !== ".txt" && ext !== ".prn";
      }).length;
      if (ignored > 0) {
        setBannerAlert({ summary: `${ignored} non-MetroCount file(s) were ignored (.txt/.prn only).` });
      }
      await appendMetrocountItems(
        droppedFiles,
        metrocountActiveFileItems,
        (updater) => updateMetrocountBucketItems(activeMetrocountBucketId, updater),
        setFolderLabel,
        setPostUploadMinimalUi,
        setRetryQueue,
        setClientHint,
        setBannerAlert
      );
      return;
    }

    const dtItems = [...e.dataTransfer.items];
    const dirEntries = [];
    for (const dtItem of dtItems) {
      const entry = typeof dtItem.webkitGetAsEntry === "function" ? dtItem.webkitGetAsEntry() : null;
      if (entry?.isDirectory) {
        dirEntries.push(/** @type {FileSystemDirectoryEntry} */ (entry));
      }
    }

    if (dirEntries.length === 0) {
      const hasFile = dtItems.some((dtItem) => {
        const entry = typeof dtItem.webkitGetAsEntry === "function" ? dtItem.webkitGetAsEntry() : null;
        return entry?.isFile;
      });
      setFolderLabel("");
      setFileItems([]);
      setPostUploadMinimalUi(false);
      setBannerAlert({
        summary: hasFile ? "Drop a folder, not individual files." : "Drop a folder here.",
      });
      return;
    }

    if (activeUploadTab === "bt") {
      setCsvValidating(true);
      publishBtPrecheck({
        done: 0,
        total: 0,
        unit: "files",
        label: "Reading selected folder…",
      }, true);
      await yieldToMain();
    }
    const reportFolderRead = (done) => {
      if (activeUploadTab !== "bt") return;
      publishBtPrecheck({
        done,
        total: 0,
        unit: "files",
        label: "Reading selected folder…",
      });
    };
    const allItems = [];
    const unreadable = [];
    const rootNames = [];
    for (const dirEntry of dirEntries) {
      try {
        const collected = await collectFilesFromDropDirectory(dirEntry, `${dirEntry.name}/`, {
          onUnreadable: (entry) => unreadable.push(entry),
          onProgress: ({ done }) => reportFolderRead(allItems.length + done),
        });
        allItems.push(...collected);
        rootNames.push(dirEntry.name);
      } catch (err) {
        setFolderLabel("");
        setFileItems([]);
        setPostUploadMinimalUi(false);
        setBannerAlert({ summary: folderReadErrorMessage(err, `Could not read folder "${dirEntry.name}".`) });
        return;
      }
    }
    if (!allItems.length) {
      setFolderLabel("");
      setFileItems([]);
      setPostUploadMinimalUi(false);
      setBannerAlert({
        summary: folderReadFailureSummary(unreadable, rootNames[0] || "folder"),
      });
      return;
    }
    const multiLabel =
      rootNames.length === 1
        ? rootNames[0]
        : rootNames.length <= 3
        ? rootNames.join(", ")
        : `${rootNames.length} folders — ${allItems.length} files`;
    if (activeUploadTab === "bt") setFilePickMode("folder");
    applyPickedItems(allItems, multiLabel, { pickMode: "folder", unreadable });
  };

  const onSelectFolder = async () => {
    resetUploadSession();

    if (activeUploadTab === "metrocount") {
      folderInputRef.current?.click();
      return;
    }

    if (supportsDirectoryPicker) {
      try {
        const dirHandle = await window.showDirectoryPicker();
        const rootPrefix = `${dirHandle.name}/`;
        if (activeUploadTab === "bt") {
          setCsvValidating(true);
          publishBtPrecheck({
            done: 0,
            total: 0,
            unit: "files",
            label: "Reading selected folder…",
          }, true);
          await yieldToMain();
        }
        const unreadable = [];
        const { items } = await collectFilesFromDirectoryHandle(dirHandle, rootPrefix, {
          onUnreadable: (entry) => unreadable.push(entry),
          onProgress: ({ done, total }) => {
            if (activeUploadTab !== "bt") return;
            publishBtPrecheck({
              done,
              total,
              unit: "files",
              label: "Reading selected folder…",
            });
          },
        });
        if (!items.length) {
          setFolderLabel("");
          setFileItems([]);
          setPostUploadMinimalUi(false);
          setCsvValidating(false);
          setBtPrecheckProgress(null);
          setBannerAlert({ summary: folderReadFailureSummary(unreadable, dirHandle.name) });
          return;
        }
        if (activeUploadTab === "bt") setFilePickMode("folder");
        applyPickedItems(items, dirHandle.name, { pickMode: "folder", unreadable });
      } catch (err) {
        if (err?.name === "AbortError") return;
        setFolderLabel("");
        setFileItems([]);
        setPostUploadMinimalUi(false);
        setBannerAlert({ summary: folderReadErrorMessage(err, "Could not open folder.") });
      }
      return;
    }

    folderInputRef.current?.click();
  };

  const clearBtQueue = () => {
    if (loading) return;
    btProjectSelectSeqRef.current += 1;
    csvValidationGen.current += 1;
    abortBtCsvValidation();
    csvValidationInFlightRef.current = 0;
    clearUploadDiffCache();
    clearBtPrevalidationCache();
    setFileItems([]);
    setFolderLabel("");
    setClientHint("");
    setBannerAlert(null);
    setCsvValidationOk(true);
    setCsvValidating(false);
    setBtPrecheckProgress(null);
    setPostUploadMinimalUi(false);
    setRetryQueue([]);
  };

  const removeBtQueueItem = (relativePath) => {
    if (loading) return;
    const key = String(relativePath || "");
    const next = fileItems.filter((item) => String(item.relativePath || "") !== key);
    if (next.length === fileItems.length) return;
    csvValidationGen.current += 1;
    if (!next.length) {
      clearBtQueue();
      return;
    }
    const label =
      filePickMode === "files"
        ? next.length === 1
          ? getBaseName(next[0].relativePath || next[0].file?.name || "")
          : `${next.length} files selected`
        : folderLabel;
    applyPickedItems(next, label);
  };

  const onClearSelection = () => {
    btProjectSelectSeqRef.current += 1;
    btUploadRunRef.current += 1;
    abortBtUploadSession();
    setLoading(false);
    setFolderLabel("");
    setProjectId("");
    setBtSelectedProjectCode(null);
    setLocationId("");
    setMetrocountSingleGroupMode(false);
    resetMetrocountBucketsState();
    abortBtCsvValidation();
    csvValidationInFlightRef.current = 0;
    clearUploadDiffCache();
    clearBtPrevalidationCache();
    setFileItems([]);
    setPostUploadMinimalUi(false);
    setFolderDragActive(false);
    setCsvValidationOk(true);
    setCsvValidating(false);
    setBtPrecheckProgress(null);
    setUploadReviewChecking(false);
    csvValidationGen.current += 1;
    setShowConfirmModal(false);
    setConfirmModalKind(null);
    setUploadReviewDiff(null);
    clearNetworkRetry();
    resetUploadSession();
  };

  /** Handle individual-file selection from the hidden <input type="file" multiple> element. */
  const onPickFilesLegacy = (e) => {
    const list = Array.from(e.target.files || []);
    e.target.value = "";
    resetUploadSession();

    if (!list.length) {
      setFolderLabel("");
      setFileItems([]);
      setPostUploadMinimalUi(false);
      return;
    }

    const rawItems = list.map((f) => ({ file: f, relativePath: f.name }));
    const items = deduplicateRelativePaths(rawItems);
    const label = list.length === 1 ? list[0].name : `${list.length} files selected`;
    setFilePickMode("files");
    applyPickedItems(items, label, { pickMode: "files" });
  };

  /** Open the individual-file picker dialog. */
  const onSelectFiles = () => {
    resetUploadSession();
    fileInputRef.current?.click();
  };

  /**
   * Handle drop events when in "files" mode — accepts individual files
   * and converts them into FileItems using just the file name as the relative path.
   */
  const onFilesDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setFolderDragActive(false);
    resetUploadSession();

    const listed = Array.from(e.dataTransfer?.files || []);
    const dtItems = [...(e.dataTransfer?.items || [])];
    let hasDirectory = false;
    for (const dtItem of dtItems) {
      let entry = null;
      try {
        entry = typeof dtItem.webkitGetAsEntry === "function" ? dtItem.webkitGetAsEntry() : null;
      } catch {
        entry = null;
      }
      if (entry?.isDirectory) hasDirectory = true;
    }
    const fromItems = dtItems
      .map((dt) => (typeof dt.getAsFile === "function" ? dt.getAsFile() : null))
      .filter(Boolean);
    const files = !hasDirectory && listed.length ? listed : fromItems;

    if (!files.length) {
      setBannerAlert({ summary: "No files detected in the drop." });
      return;
    }

    const rawItems = files.map((f) => ({ file: f, relativePath: f.name }));
    const items = deduplicateRelativePaths(rawItems);
    const label = files.length === 1 ? files[0].name : `${files.length} files selected`;
    setFilePickMode("files");
    applyPickedItems(items, label, { pickMode: "files" });
  };

  /**
   * BT upload: brief Uploading… while checking for existing files, then simple or review modal.
   * @param {{ skipReadyConfirm?: boolean }} opts
   *   skipReadyConfirm — user already acknowledged missing files via pre-upload check;
   *   skip the "Ready to upload?" modal and upload directly when no overwrite review needed.
   */
  const _runPrepareBtUpload = async ({ skipReadyConfirm = false } = {}) => {
    if (networkInterruptionActive && !uploadOnlineReady) return;
    if (btUploadPrepareInFlightRef.current) return;

    setUploadReviewChecking(true);
    btUploadPrepareInFlightRef.current = true;
    try {
      const csvOk = await awaitForegroundCsvValidation();
      if (!csvOk) return;

      clearNetworkInterruption();
      uploadResultTabRef.current = "bt";
      const diff = await ensureUploadDiffCached();
      if (!diff) return;

      setUploadReviewDiff(diff);

      if (uploadDiffNeedsReview(diff)) {
        setConfirmModalKind("review");
        setShowConfirmModal(true);
      } else if (skipReadyConfirm) {
        await _runUpload({
          diff,
          overwriteSelected: new Set(),
        });
        setUploadReviewDiff(null);
      } else {
        setConfirmModalKind("ready");
        setShowConfirmModal(true);
      }
    } catch (err) {
      const requestId = newRequestId();
      const { summary, technical } = friendlyTopLevelApiError(err, requestId);
      setBannerAlert({
        summary: `Upload could not start. ${summary}`,
        technical,
      });
    } finally {
      btUploadPrepareInFlightRef.current = false;
      setUploadReviewChecking(false);
    }
  };

  const onPrepareBtUpload = () => {
    if (
      !fileItems.length
      || !destinationReady
      || !generatedPlanReady
      || !destinationPrefix
      || loading
      || uploadReviewChecking
      || !csvValidationOk
      || shouldBlockBtUploadWhileCsvValidating({ isBtUpload: true, csvValidating })
      || !uploadOnlineReady
    ) {
      return;
    }
    void _runPrepareBtUpload();
  };

  const onUpload = () => {
    if (isBtUpload) {
      void onPrepareBtUpload();
    } else if (isMetrocountUpload) {
      void onPrepareMetrocountUpload();
    } else {
      void _runUpload();
    }
  };

  const onRetryAfterNetworkTimeout = () => {
    if (!networkRetryReady) return;
    if (isMetrocountUpload) {
      if (loading) {
        setMetrocountRetryRequested(true);
        metrocountAbortRequestedRef.current = true;
        return;
      }
      clearNetworkRetry();
      if (retryQueue.length) {
        void onRetryFailed();
        return;
      }
      void onPrepareMetrocountUpload();
      return;
    }
    if (isBtUpload && retryQueue.length) {
      clearNetworkRetry();
      void onRetryFailed();
    }
  };

  const onRetryMetrocountAfterNetworkTimeout = onRetryAfterNetworkTimeout;

  /** Dismiss the confirmation modal without uploading. */
  const onCancelConfirm = () => {
    setShowConfirmModal(false);
    setConfirmModalKind(null);
    setUploadReviewDiff(null);
    setUploadReviewChecking(false);
  };

  /** Confirm from either the simple or review modal — runs the upload. */
  const onConfirmUpload = async (choices) => {
    setShowConfirmModal(false);
    setConfirmModalKind(null);
    await _runUpload({
      diff: uploadReviewDiff,
      overwriteSelected: choices?.overwriteSelected ?? new Set(),
    });
    setUploadReviewDiff(null);
  };

  const onPrepareMetrocountUpload = async () => {
    if (!isMetrocountUpload) return;
    if (!metrocountAllPlan.tasks.length || loading || metrocountPrepareInFlightRef.current) return;
    if (!uploadOnlineReady) return;
    if (metrocountBucketsMissingProjectId > 0) {
      setBannerAlert({
        summary: "Enter a valid Project ID for each upload group, or check Project ID not applicable.",
      });
      return;
    }
    if (metrocountBucketsInvalidProjectId > 0) {
      setBannerAlert({
        summary: "Fix invalid Project IDs (use YY-XXXXXX format).",
      });
      return;
    }
    if (metrocountCrossGroupChecking) {
      setBannerAlert({ summary: "Checking for duplicate files across upload groups…" });
      return;
    }
    if (metrocountCrossGroupDuplicates.length > 0) {
      setBannerAlert({
        summary:
          "Remove duplicate files queued in multiple groups under the same project scope before uploading.",
        technical: metrocountCrossGroupDuplicates
          .slice(0, 5)
          .map(
            (row) =>
              `${row.fileName} (${row.projectLabel}) in groups ${row.buckets.map((b) => b.bucketIndex + 1).join(", ")}`
          )
          .join("; "),
      });
      return;
    }
    if (metrocountAnyPrevalidationChecking) {
      setBannerAlert({ summary: "Pre-upload MetroCount validation is still running." });
      return;
    }
    if (!metrocountAllBucketsPrevalidationReady) {
      setBannerAlert({
        summary:
          "Fix MetroCount pre-upload validation errors in each project group before uploading.",
      });
      return;
    }
    uploadResultTabRef.current = "metrocount";
    clearNetworkInterruption();
    const requestId = newRequestId();
    metrocountPrepareInFlightRef.current = true;
    setLoading(true);
    setBannerAlert(null);
    setResult(null);
    setRetryQueue([]);
    setUploadProgress(null);
    setMetrocountExistingFiles([]);
    let runUploadStarted = false;
    try {
      const crossGroupConflicts = metrocountSingleGroupMode
        ? []
        : await findMetrocountCrossGroupDuplicateFiles(metrocountBuckets);
      if (crossGroupConflicts.length > 0) {
        setMetrocountCrossGroupDuplicates(crossGroupConflicts);
        setBannerAlert({
          summary:
            "Remove duplicate files queued in multiple groups under the same project scope before uploading.",
          technical: crossGroupConflicts
            .slice(0, 5)
            .map(
              (row) =>
                `${row.fileName} (${row.projectLabel}) in groups ${row.buckets.map((b) => b.bucketIndex + 1).join(", ")}`
            )
            .join("; "),
        });
        return;
      }

      const existingByScope = new Map();
      const uploadHashByScopeKey = new Map();
      const uploadBuckets = metrocountBuckets.filter((bucket) => bucket.items.length > 0);

      for (const bucket of uploadBuckets) {
        const plan = computeMetrocountPlan(bucket.items);
        const namedTasks = plan.tasks
          .map((item) => ({
            name: item.fileName || item.file?.name,
            file: item.file,
            pendingFilenameConflict: item.pendingFilenameConflict,
          }))
          .filter((t) => t.name);
        if (!namedTasks.length) continue;

        const fileNames = namedTasks.map((t) => t.name);
        const fileHashes = await sha256HexOfFiles(namedTasks.map((t) => t.file));
        const projectRef = resolveMetrocountProjectRef(bucket.projectId, bucket.projectIdNotApplicable);
        for (let index = 0; index < namedTasks.length; index += 1) {
          const task = namedTasks[index];
          const scopeKey = metrocountUploadScopeKey(projectRef, task.name);
          const hash = String(fileHashes[index] || "").trim().toLowerCase();
          if (scopeKey && hash) uploadHashByScopeKey.set(scopeKey, hash);
        }

        const localConflictScopes = new Set(
          namedTasks
            .filter((t) => {
              const scopeKey = metrocountUploadScopeKey(projectRef, t.name);
              return (
                t.pendingFilenameConflict ||
                (scopeKey && lastMcUploadedNamesRef.current.has(scopeKey))
              );
            })
            .map((t) => metrocountUploadScopeKey(projectRef, t.name))
            .filter(Boolean)
        );

        const readExistingFromDb = async () => {
          const first = await checkMetrocountExisting(fileNames, projectRef, requestId, fileHashes);
          const firstRows = Array.isArray(first?.existing) ? first.existing : [];
          if (firstRows.length > 0) return firstRows;
          // Allow a short grace window so async DB writes become visible before
          // deciding there are no existing rows.
          await new Promise((resolve) => window.setTimeout(resolve, 250));
          const second = await checkMetrocountExisting(fileNames, projectRef, requestId, fileHashes);
          return Array.isArray(second?.existing) ? second.existing : [];
        };
        const fromBackend = await readExistingFromDb();
        const uploadHashByName = new Map(
          namedTasks.map((task, index) => [
            String(task.name || "").trim().toLowerCase(),
            String(fileHashes[index] || "").trim().toLowerCase(),
          ])
        );

        for (const row of fromBackend) {
          const scopeKey = metrocountUploadScopeKey(projectRef, row.file_name);
          if (!scopeKey) continue;
          const uploadHash = uploadHashByName.get(String(row.file_name || "").trim().toLowerCase()) || "";
          existingByScope.set(scopeKey, metrocountExistingRowFromCheck(row, uploadHash, projectRef));
        }
        for (const scopeKey of localConflictScopes) {
          const fileNameLower = scopeKey.split(":").slice(1).join(":");
          const displayName =
            namedTasks.find(
              (t) => String(t.name).trim().toLowerCase() === fileNameLower
            )?.name ?? fileNameLower;
          const uploadHash = uploadHashByName.get(fileNameLower) || "";
          if (!existingByScope.has(scopeKey)) {
            existingByScope.set(scopeKey, {
              file_name: displayName,
              trans_id: "",
              created_at: null,
              stored_file_hash: null,
              filename_conflict: true,
              changes_found: false,
              project_ref: projectRef,
            });
            continue;
          }
          const merged = metrocountExistingRowFromCheck(
            existingByScope.get(scopeKey),
            uploadHash,
            projectRef
          );
          merged.filename_conflict = true;
          existingByScope.set(scopeKey, merged);
        }
      }

      const existing = [...existingByScope.values()];
      if (existing.length > 0) {
        metrocountPendingExistingPromptRef.current = {
          existingFiles: existing,
          uploadHashByScopeKey,
        };
        setMetrocountExistingFiles(existing);
        setShowMetrocountExistingModal(true);
        return;
      }
      metrocountPendingExistingPromptRef.current = null;
      runUploadStarted = true;
      await _runUpload();
    } catch (err) {
      setLoading(false);
      setUploadProgress(null);
      clearNetworkRetry();
      const { summary, technical } = friendlyTopLevelApiError(err, requestId);
      setBannerAlert({
        summary: `Could not verify existing MetroCount files before upload. ${summary}`,
        technical,
      });
    } finally {
      metrocountPrepareInFlightRef.current = false;
      if (!runUploadStarted) {
        setLoading(false);
        setUploadProgress(null);
      }
    }
  };

  const onCancelMetrocountExistingConfirm = () => {
    if (!isMetrocountUpload) return;
    metrocountPendingExistingPromptRef.current = null;
    setShowMetrocountExistingModal(false);
    setMetrocountExistingFiles([]);
  };

  const runMetrocountUploadAfterExistingPrompt = async ({
    forceNewVersion = false,
    skipExisting = false,
  } = {}) => {
    if (!isMetrocountUpload) return;
    const pendingPrompt = metrocountPendingExistingPromptRef.current;
    const existingSnapshot = pendingPrompt?.existingFiles ?? metrocountExistingFiles;
    const skipScopeKeys = skipExisting ? metrocountExistingScopeKeys(existingSnapshot) : null;
    metrocountPendingExistingPromptRef.current = null;
    setShowMetrocountExistingModal(false);
    setMetrocountExistingFiles([]);
    setLoading(true);
    try {
      await _runUpload({
        metrocountForceNewVersion: forceNewVersion,
        metrocountSkipExistingScopeKeys: skipScopeKeys,
        metrocountUploadHashByScopeKey: pendingPrompt?.uploadHashByScopeKey ?? null,
      });
    } finally {
      setLoading(false);
      setUploadProgress(null);
    }
  };

  const onConfirmMetrocountExisting = () => {
    void runMetrocountUploadAfterExistingPrompt({ forceNewVersion: true });
  };

  const onSkipMetrocountExisting = () => {
    void runMetrocountUploadAfterExistingPrompt({ skipExisting: true });
  };

  const _runUpload = async (reviewChoices = null) => {
    if (isMetrocountUpload) {
      const skipScopeKeys = reviewChoices?.metrocountSkipExistingScopeKeys;
      const forceNewVersion = Boolean(reviewChoices?.metrocountForceNewVersion);
      const uploadHashByScopeKey = reviewChoices?.metrocountUploadHashByScopeKey;
      // Intercept setResult so we can record uploaded filenames before the
      // queue is cleared. lastMcUploadedNamesRef is NOT reset by
      // resetUploadSession, so it stays available when the user immediately
      // re-picks files after a successful upload.
      const setResultWithTracking = (resultOrUpdater) => {
        setResult((prev) => {
          const next = typeof resultOrUpdater === "function" ? resultOrUpdater(prev) : resultOrUpdater;
          if (next) {
            const names = new Set(lastMcUploadedNamesRef.current);
            for (const row of (next.dbRows || [])) {
              const scopeKey = metrocountUploadScopeKey(
                row.projectCode || row.projectId,
                row.fileName
              );
              if (scopeKey) names.add(scopeKey);
            }
            for (const row of (next.uploaded || [])) {
              const scopeKey = metrocountUploadScopeKey(
                row.projectCode || row.projectId || row.project_ref,
                row.filename || row.fileName
              );
              if (scopeKey) names.add(scopeKey);
            }
            lastMcUploadedNamesRef.current = names;
          }
          return next;
        });
      };
      const mergeMetrocountResults = (prev, next) => {
        if (!next) return prev;
        if (!prev) return next;
        return {
          ...next,
          uploaded: [...(prev.uploaded || []), ...(next.uploaded || [])],
          dbRows: [...(prev.dbRows || []), ...(next.dbRows || [])],
          errorItems: [...(prev.errorItems || []), ...(next.errorItems || [])],
          skipped: [...(prev.skipped || []), ...(next.skipped || [])],
          total_files: (prev.total_files || 0) + (next.total_files || 0),
          bucket: "database",
        };
      };
      const setMergedMetrocountResult = (resultOrUpdater) => {
        setResultWithTracking((prev) => {
          const next =
            typeof resultOrUpdater === "function" ? resultOrUpdater(prev) : resultOrUpdater;
          return mergeMetrocountResults(prev, next);
        });
      };

      const uploadBuckets = metrocountBuckets.filter((bucket) => bucket.items.length > 0);
      let abortedForRetry = false;
      let userSkippedExisting = [];
      let queuedTaskCount = 0;
      metrocountAbortRequestedRef.current = false;
      try {
        for (let i = 0; i < uploadBuckets.length; i += 1) {
          if (metrocountAbortRequestedRef.current) {
            abortedForRetry = true;
            break;
          }
          const bucket = uploadBuckets[i];
          const bucketProjectRef = resolveMetrocountProjectRef(
            bucket.projectId,
            bucket.projectIdNotApplicable,
          );
          const uploadHashByFileName = new Map();
          if (skipScopeKeys?.size && uploadHashByScopeKey instanceof Map) {
            for (const item of bucket.items) {
              const fileName = getBaseName(
                item.relativePath || item.fileName || item.file?.name || item.name || "",
              );
              const scopeKey = metrocountUploadScopeKey(bucketProjectRef, fileName);
              const hash = scopeKey ? uploadHashByScopeKey.get(scopeKey) : "";
              if (fileName && hash) {
                uploadHashByFileName.set(String(fileName).trim().toLowerCase(), hash);
              }
            }
          }
          const { items: filteredItems, userSkipped } = filterMetrocountBucketItems(
            bucket.items,
            bucket.projectId,
            bucket.projectIdNotApplicable,
            skipScopeKeys,
            uploadHashByFileName,
          );
          userSkippedExisting = [...userSkippedExisting, ...userSkipped];
          if (!filteredItems.length) continue;

          const plan = computeMetrocountPlan(filteredItems);
          if (!plan.tasks.length) continue;
          queuedTaskCount += plan.tasks.length;
          const outcome = await uploadMetrocountQueue({
            metrocountPlan: plan,
            projectId: bucket.projectId,
            projectIdNotApplicable: bucket.projectIdNotApplicable,
            setLoading,
            setBannerAlert,
            setResult: setMergedMetrocountResult,
            setRetryQueue,
            setUploadProgress,
            setPostUploadMinimalUi,
            setFileItems: (updater) => updateMetrocountBucketItems(bucket.id, updater),
            setFolderLabel,
            keepLoading: i < uploadBuckets.length - 1,
            onNetworkIssueChange: handleMetrocountNetworkIssueChange,
            shouldAbort: () => metrocountAbortRequestedRef.current,
            forceNewVersion,
            userSkippedExisting: userSkipped,
          });
          if (outcome?.aborted) {
            abortedForRetry = true;
            break;
          }
          if (outcome?.interrupted) {
            abortedForRetry = true;
            break;
          }
        }
      } finally {
        setLoading(false);
        setUploadProgress(null);
        // Keep countdown state while offline so File Results stay deferred until
        // the retry window finishes.
      }
      if (abortedForRetry) {
        return;
      }
      if (queuedTaskCount === 0 && userSkippedExisting.length > 0) {
        setResult({
          uploaded: [],
          skipped: userSkippedExisting,
          errorItems: [],
          dbRows: [],
          total_files: userSkippedExisting.length,
          bucket: "database",
        });
        setBannerAlert({
          summary: "All selected files were skipped because they already exist in the database.",
        });
        return;
      }
      resetMetrocountBucketsState();
      return;
    }

    if (!fileItems.length || !destinationReady || !generatedPlanReady || !destinationPrefix || !csvValidationOk) return;
    if (networkInterruptionActive && !uploadOnlineReady) return;

    if (isBtUpload) {
      const csvOk = await awaitForegroundCsvValidation();
      if (!csvOk) return;
    }

    uploadResultTabRef.current = isMetrocountUpload ? "metrocount" : "bt";
    clearNetworkInterruption();
    const requestId = newRequestId();
    const loadingAlready = Boolean(reviewChoices?.loadingAlready);
    if (!loadingAlready) {
      setLoading(true);
      setBannerAlert(null);
      setResult(null);
      setRetryQueue([]);
      setUploadProgress(null);
    } else {
      setResult(null);
      setRetryQueue([]);
    }
    const bucketName = uploadLimits?.bucket ?? "";
    const uploadSession = isBtUpload ? beginBtUploadSession() : null;
    const uploadSignal = uploadSession?.signal ?? null;
    const uploadRunId = uploadSession?.runId ?? null;
    const uploadStale = () => isBtUpload && uploadRunId != null && btUploadRunRef.current !== uploadRunId;

    try {
      let limits = uploadLimits;
      if (!limits) {
        limits = await fetchUploadLimits(requestId);
        if (uploadStale()) return;
        setUploadLimits(limits);
      }

      const refreshedMaxFile = limits.max_file_mb * 1024 * 1024;
      const refreshedMaxTotal = limits.max_total_mb * 1024 * 1024;

      const skipped = [];
      let candidateRows = generatedPlan.uploadItems;

      if (reviewChoices?.diff) {
        const filtered = filterUploadItemsForReview(
          candidateRows,
          reviewChoices.diff,
          reviewChoices.overwriteSelected ?? new Set(),
          { appendMode: BT_GCS_APPEND_ON_REUPLOAD }
        );
        candidateRows = filtered.tasks;
        skipped.push(...filtered.skipped);
      }

      const sizedRows = [];
      for (const row of candidateRows) {
        if (row.file.size > refreshedMaxFile) {
          skipped.push(`${row.generatedPath}: exceeds per-file limit (${limits.max_file_mb} MB)`);
          continue;
        }
        sizedRows.push(row);
      }

      let gcsTasks = sizedRows;
      if (BT_GCS_APPEND_ON_REUPLOAD && sizedRows.length) {
        const existingPaths =
          reviewChoices?.diff?.existing_paths ??
          Object.keys(reviewChoices?.diff?.upload_path_map ?? {});
        candidateRows = applyGcsAppendPaths(sizedRows, existingPaths);
        gcsTasks = candidateRows;
      } else {
        candidateRows = sizedRows;
      }

      const tasks = candidateRows;

      if (tasks.length === 0) {
        setBannerAlert({
          summary: skipped.length
            ? `No files meet the size limit (${limits.max_file_mb} MB per file).`
            : "Nothing to upload.",
          technical: `Request id: ${requestId}`,
        });
        setResult({
          uploaded: [],
          skipped,
          errorItems: [],
          total_files: generatedPlan.uploadItems.length,
          bucket: limits.bucket,
        });
        setLoading(false);
        setUploadProgress(null);
        return;
      }

      const totalBytes = tasks.reduce((acc, r) => acc + r.file.size, 0);
      if (totalBytes > refreshedMaxTotal) {
        setBannerAlert({
          summary: `This folder is too large for one batch (over ${limits.max_total_mb} MB). Split the upload or ask your administrator to raise the limit.`,
          technical: `Approx. ${(totalBytes / (1024 * 1024)).toFixed(1)} MB. Request id: ${requestId}`,
        });
        return;
      }

      const phasedProgress = isBtUpload
        ? createPhasedProgressReporter(setUploadProgress, totalBytes, {
            phaseOrder: ["reading", "parsing", "writing"],
          })
        : null;
      const reportProgress = phasedProgress
        ? (state) => {
            if (uploadStale()) return;
            phasedProgress(state);
          }
        : null;
      const onUploadByteProgress = reportProgress
        ? ({ done, total }) => reportProgress(phasesFromBytes(done, total))
        : (progress) => {
            if (uploadStale()) return;
            setUploadProgress(progress);
          };

      if (reportProgress) {
        reportProgress(createUploadPhaseState());
      }

      const onNetworkWait = createNetworkWaitProgressHandler(setUploadProgress);
      const plotTypeFn =
        isBtUpload && tasks.length > 0
          ? createBtDbPlotTypeFn(tasks, btDbPlotOptions)
          : btPlotTypeFn ?? dbPlotType;
      const btPlottableCount = isBtUpload
        ? tasks.filter((row) => plotTypeFn(gcsUploadObjectName(row))).length
        : 0;
      const plotSession = isBtUpload
        ? startGcsPipelinedBtPlot({
            limits,
            requestId,
            destinationPrefix,
            manualCountProject,
            signal: uploadSignal,
            onNetworkWait,
            expectedPlottable: btPlottableCount,
            onEnqueued: (parsing) => reportProgress?.({ reading: 100, parsing, writing: 0 }),
            onWriting: (writing) => reportProgress?.({ reading: 100, parsing: 100, writing }),
            onPlotChunkComplete: ({ files }) => ingestDataVisualFromPlotChunk(files),
          })
        : null;
      const btUploadConfig = {
        onNetworkWait,
        signal: uploadSignal,
        ...(isBtUpload
          ? {
              plotTypeFn,
              isLocationsListFn: isBtLocationsListPath,
              skipPlotItems: true,
              onPlottableGcsUploaded: (item) => plotSession.enqueue(item),
            }
          : {}),
      };
      if (!gcsTasks.length) reportProgress?.({ reading: 100, parsing: 0, writing: 0 });
      let uploaded;
      let errorItems;
      let failedRows;
      let plotItems;
      try {
        if (gcsTasks.length) {
          ({ uploaded, errorItems, failedRows, plotItems } = await executeResumableUpload(
            gcsTasks,
            limits,
            requestId,
            destinationPrefix,
            onUploadByteProgress,
            manualCountProject,
            btUploadConfig,
          ));
        } else {
          uploaded = [];
          errorItems = [];
          failedRows = [];
          plotItems = [];
        }
      } catch (gcsErr) {
        if (plotSession) {
          await plotSession.finish().catch(() => {});
        }
        throw gcsErr;
      }
      if (uploadStale()) return;
      let plotStats = null;
      if (isBtUpload && plotSession) {
        try {
          plotStats = btPlottableCount
            ? await plotSession.finish()
            : emptyBtPlotStats();
        } catch (plotErr) {
          if (isRawUploadNetworkFailure(plotErr) || plotErr?.code === "NETWORK_INTERRUPTED") throw plotErr;
          plotStats = {
            ...emptyBtPlotStats(),
            failed: tasks.length,
            failures: [{ object_name: "database", reason: plotErr?.message || String(plotErr) }],
          };
        }
      }

      setResult({
        uploaded,
        skipped,
        errorItems,
        total_files: generatedPlan.uploadItems.length,
        bucket: limits.bucket || bucketName,
        plot_pending: isBtUpload ? 0 : (plotItems?.length ?? 0),
      });

      setRetryQueue(failedRows);

      if (isBtUpload && plotStats) {
        if (uploadStale()) return;
        setResult((prev) =>
          prev
            ? {
                ...prev,
                plot_pending: 0,
                plot_plotted: plotStats.plotted,
                plot_csv_plotted: plotStats.csvPlotted,
                plot_failed: plotStats.failed,
                plot_failures: plotStats.failures || [],
              }
            : prev
        );
        const locFail = plotStats.failures?.find((f) => /locations?\s*list/i.test(f.object_name));
        if (locFail) {
          setBannerAlert({
            summary: `Locations List was not saved to dim_loc: ${locFail.reason}`,
            technical: `File: ${locFail.object_name}. Request id: ${requestId}`,
          });
        } else {
          const expectedCsvPlots = filterBtPlottableCsvUploads(uploaded, btDbPlotOptions).length;
          const csvPlotted = Number(plotStats.csvPlotted || 0);
          if (expectedCsvPlots > 0 && csvPlotted < expectedCsvPlots) {
            // File pick: keep the red banner and hide DB Check (handled via plot_* flags).
            // Folder pick: no red banner — surface failures inside DB Check instead.
            if (filePickMode === "files") {
              const failedLines = (plotStats.failures || [])
                .slice(0, 5)
                .map((f) => {
                  const name = f.object_name?.split("/").pop() || f.object_name;
                  return f.reason ? `${name}: ${f.reason}` : name;
                })
                .join("\n");
              const more =
                (plotStats.failures?.length || 0) > 5
                  ? `\n(+${plotStats.failures.length - 5} more)`
                  : "";
              setBannerAlert({
                summary: `Only ${csvPlotted} of ${expectedCsvPlots} CSV file(s) were saved to the database. Re-upload the file(s) after fixing the problem.`,
                technical: failedLines
                  ? `${failedLines}${more}\nRequest id: ${requestId}`
                  : `Request id: ${requestId}`,
              });
            }
          }
        }
        const hideDbCheck =
          filePickMode === "files" &&
          plotStats.plotted === 0 &&
          (plotStats.failed > 0 || (plotStats.failures || []).length > 0);
        if (hideDbCheck) {
          setDbValidationOpen(false);
          setDataVisualOpen(false);
          setDbValidationResult(null);
          setDbValidationError(null);
          resetDataVisual();
        } else if (btPlotStatsEnableAnalytics(plotStats)) {
          startBtPostUploadAnalytics(uploaded, plotStats.failures || null, plotStats);
        } else {
          resetDataVisual();
        }
        if (reportProgress) {
          await animateProgressToFull(reportProgress);
        }
      } else if (reportProgress) {
        await animateProgressToFull(reportProgress);
      }

      if (uploadStale()) return;
      setLoading(false);
      setUploadProgress(null);
      if (uploaded.length > 0 && (!isBtUpload || BT_POST_UPLOAD_MINIMAL_UI_ENABLED)) {
        setPostUploadMinimalUi(true);
      }
    } catch (err) {
      if (uploadStale()) return;
      setLoading(false);
      setUploadProgress(null);
      if (isRawUploadNetworkFailure(err)) {
        markNetworkInterruption();
        setRetryQueue([]);
        setResult(null);
        setBannerAlert(null);
      } else {
        const { summary, technical } = friendlyTopLevelApiError(err, requestId);
        setBannerAlert({ summary, technical });
      }
      clearNetworkRetry();
    } finally {
      if (isBtUpload && uploadRunId != null && btUploadRunRef.current === uploadRunId) {
        btUploadAbortRef.current = null;
      }
    }
  };

  useEffect(() => {
    if (!isMetrocountUpload || !metrocountRetryRequested || loading) return;
    setMetrocountRetryRequested(false);
    metrocountAbortRequestedRef.current = false;
    clearNetworkRetry();
    void onPrepareMetrocountUpload();
  }, [clearNetworkRetry, isMetrocountUpload, metrocountRetryRequested, loading]);

  const onRetryFailed = async () => {
    if (!retryQueue.length || loading || !uploadOnlineReady) return;

    if (isMetrocountUpload) {
      setLoading(true);
      setBannerAlert(null);
      clearNetworkRetry();

      const retryTotalBytes = retryQueue.reduce(
        (sum, item) => sum + (Number(item.file?.size) || 0),
        0,
      );
      if (retryTotalBytes > 0) {
        setUploadProgress({
          total: retryTotalBytes,
          done: 0,
          phases: { reading: 0, parsing: 0, writing: 0 },
          activePhase: "reading",
          activeLabel: "Reading data...",
        });
      }

      const groups = new Map();
      for (const item of retryQueue) {
        const key = `${String(item.projectId || "").trim()}\0${item.projectIdNotApplicable ? "1" : "0"}`;
        if (!groups.has(key)) {
          groups.set(key, {
            projectId: String(item.projectId || "").trim(),
            projectIdNotApplicable: Boolean(item.projectIdNotApplicable),
            items: [],
          });
        }
        groups.get(key).items.push(item);
      }

      try {
        for (const group of groups.values()) {
          const plan = { tasks: group.items, skipped: [] };
          await uploadMetrocountQueue({
            metrocountPlan: plan,
            projectId: group.projectId,
            projectIdNotApplicable: group.projectIdNotApplicable,
            setLoading,
            setBannerAlert,
            setResult,
            setRetryQueue,
            setUploadProgress,
            setPostUploadMinimalUi,
            setFileItems: () => {},
            setFolderLabel: () => {},
            isRetry: true,
            onNetworkIssueChange: handleMetrocountNetworkIssueChange,
          });
        }
      } finally {
        setLoading(false);
        setUploadProgress(null);
      }
      return;
    }

    if (!destinationReady || !destinationPrefix) return;

    const requestId = newRequestId();
    const retried = [...retryQueue];
    setLoading(true);
    setBannerAlert(null);
    const retryTotalBytesEarly = retried.reduce(
      (sum, item) => sum + (Number(item.file?.size) || 0),
      0,
    );
    if (retryTotalBytesEarly > 0) {
      setUploadProgress({
        total: retryTotalBytesEarly,
        done: 0,
        phases: { reading: 0, parsing: 0, writing: 0 },
        activePhase: "reading",
        activeLabel: "Reading data...",
      });
    }
    const uploadSession = beginBtUploadSession();
    const uploadSignal = uploadSession.signal;
    const uploadRunId = uploadSession.runId;
    const uploadStale = () => btUploadRunRef.current !== uploadRunId;

    try {
      let limits = uploadLimits;
      if (!limits) {
        limits = await fetchUploadLimits(requestId);
        if (uploadStale()) return;
        setUploadLimits(limits);
      }

      let retryRows = retried;
      let retryGcsRows = retried;
      if (BT_GCS_APPEND_ON_REUPLOAD) {
        const retryDiff = await fetchUploadDiff(
          {
            destination_prefix: destinationPrefix,
            planned_paths: retried.map((r) => r.generatedPath),
          },
          requestId
        );
        retryRows = applyGcsAppendPaths(retried, retryDiff.existing_paths || []);
        retryGcsRows = retryRows;
      }

      const onNetworkWait = createNetworkWaitProgressHandler(setUploadProgress);
      const retryPlotTypeFn =
        isBtUpload && retryRows.length > 0
          ? createBtDbPlotTypeFn(retryRows, btDbPlotOptions)
          : btPlotTypeFn ?? dbPlotType;
      const retryPlottableCount = isBtUpload
        ? retryRows.filter((row) => retryPlotTypeFn(gcsUploadObjectName(row))).length
        : 0;
      const retryPlotSession = isBtUpload
        ? startGcsPipelinedBtPlot({
            limits,
            requestId,
            destinationPrefix,
            manualCountProject,
            signal: uploadSignal,
            onNetworkWait,
            expectedPlottable: retryPlottableCount,
            onEnqueued: (parsing) => reportProgress?.({ reading: 100, parsing, writing: 0 }),
            onWriting: (writing) => reportProgress?.({ reading: 100, parsing: 100, writing }),
            onPlotChunkComplete: ({ files }) => ingestDataVisualFromPlotChunk(files),
          })
        : null;
      const btRetryConfig = {
        onNetworkWait,
        signal: uploadSignal,
        ...(isBtUpload
          ? {
              plotTypeFn: retryPlotTypeFn,
              isLocationsListFn: isBtLocationsListPath,
              skipPlotItems: true,
              onPlottableGcsUploaded: (item) => retryPlotSession.enqueue(item),
            }
          : {}),
      };
      const retryTotalBytes = retryRows.reduce((acc, row) => acc + row.file.size, 0);
      const phasedProgress = isBtUpload
        ? createPhasedProgressReporter(setUploadProgress, retryTotalBytes, {
            phaseOrder: ["reading", "parsing", "writing"],
          })
        : null;
      const reportProgress = phasedProgress
        ? (state) => {
            if (uploadStale()) return;
            phasedProgress(state);
          }
        : null;
      const onUploadByteProgress = reportProgress
        ? ({ done, total }) => reportProgress(phasesFromBytes(done, total))
        : (progress) => {
            if (uploadStale()) return;
            setUploadProgress(progress);
          };

      if (reportProgress) {
        reportProgress(createUploadPhaseState());
      }

      if (!retryGcsRows.length) reportProgress?.({ reading: 100, parsing: 0, writing: 0 });
      let newOk;
      let newErr;
      let failedRows;
      try {
        if (retryGcsRows.length) {
          ({ uploaded: newOk, errorItems: newErr, failedRows } = await executeResumableUpload(
            retryGcsRows,
            limits,
            requestId,
            destinationPrefix,
            onUploadByteProgress,
            manualCountProject,
            btRetryConfig,
          ));
        } else {
          newOk = [];
          newErr = [];
          failedRows = [];
        }
      } catch (gcsErr) {
        if (retryPlotSession) {
          await retryPlotSession.finish().catch(() => {});
        }
        throw gcsErr;
      }
      if (uploadStale()) return;
      if (isBtUpload && retryPlotSession) {
        try {
          await (retryPlottableCount
            ? retryPlotSession.finish()
            : Promise.resolve(emptyBtPlotStats()));
        } catch (plotErr) {
          if (isRawUploadNetworkFailure(plotErr) || plotErr?.code === "NETWORK_INTERRUPTED") throw plotErr;
        }
      }

      setResult((prev) => {
        if (!prev) {
          return {
            uploaded: newOk,
            skipped: [],
            errorItems: newErr,
            total_files: retried.length,
            bucket: limits.bucket,
          };
        }
        const retriedPaths = new Set(retried.map((r) => r.generatedPath));
        const uploadedByPath = new Map();
        for (const u of prev.uploaded || []) {
          if (u?.filename) uploadedByPath.set(u.filename, u);
        }
        for (const u of newOk || []) {
          if (u?.filename) uploadedByPath.set(u.filename, u);
        }
        return {
          ...prev,
          uploaded: [...uploadedByPath.values()],
          errorItems: [...(prev.errorItems || []).filter((e) => !retriedPaths.has(e.path)), ...newErr],
        };
      });

      setRetryQueue(failedRows);

      if (reportProgress) {
        await animateProgressToFull(reportProgress);
      }

      if (uploadStale()) return;
      setLoading(false);
      setUploadProgress(null);
      if (newOk.length > 0 && (!isBtUpload || BT_POST_UPLOAD_MINIMAL_UI_ENABLED)) {
        setPostUploadMinimalUi(true);
      }
    } catch (err) {
      if (uploadStale()) return;
      setLoading(false);
      setUploadProgress(null);
      if (isRawUploadNetworkFailure(err)) {
        markNetworkInterruption();
        setRetryQueue([]);
        setBannerAlert(null);
      } else {
        const { summary, technical } = friendlyTopLevelApiError(err, requestId);
        setBannerAlert({ summary, technical });
      }
      clearNetworkRetry();
    } finally {
      if (btUploadRunRef.current === uploadRunId) {
        btUploadAbortRef.current = null;
      }
    }
  };

  const busy = loading;
  const canUpload = isMetrocountUpload
      ? metrocountAllPlan.tasks.length > 0 &&
        metrocountBucketsMissingProjectId === 0 &&
        metrocountBucketsInvalidProjectId === 0 &&
        metrocountCrossGroupDuplicates.length === 0 &&
        !metrocountCrossGroupChecking &&
        metrocountMissingMovementCount === 0 &&
        metrocountAllBucketsPrevalidationReady &&
        !metrocountAnyPrevalidationChecking &&
        !busy &&
        uploadOnlineReady &&
        !uploadWaitingForReconnect
      : (isBtUpload ? btUploadFileItems.length > 0 : fileItems.length > 0) &&
        destinationReady &&
        generatedPlanReady &&
        csvValidationOk &&
        !shouldBlockBtUploadWhileCsvValidating({ isBtUpload, csvValidating }) &&
        !uploadReviewChecking &&
        !busy &&
        uploadOnlineReady &&
        !uploadWaitingForReconnect &&
        (!isBtUpload || (!projectIdMajorityMismatch?.hasMismatch && btFilePickValid));
  const canRetryFailed = isMetrocountUpload
    ? retryQueue.length > 0 && !busy && uploadOnlineReady
    : retryQueue.length > 0 && destinationReady && Boolean(destinationPrefix) && !busy && uploadOnlineReady;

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
    isMetrocountUpload,
    isTrjUpload,
    isBtUpload,
    trjProgress: 0,
    trjDetection: { status: "idle", count: 0, totalCount: 0, folderCounts: [], invalidFiles: [], message: "", sourcePrefix: "" },
    trjInvalidFiles: [],
    trjFilesReady: false,
    trjSourceReady: false,
    trjBrowse: { status: "idle", folders: [], objects: [], message: "" },
    trjBrowsePrefix: "",
    trjBrowseCrumbs: [],
    trjSourcePrefix: "",
    trjFolderLabel: () => "",
    onOpenTrjFolder: () => {},
    onSelectTrjFolder: () => {},
    projectId,
    setProjectId,
    locationId,
    setLocationId,
    projectPathSegments,
    projectIdValid,
    locationIdValid,
    destinationPrefix,
    destinationReady,
    filePickMode,
    setFilePickMode,
    metrocountPlan,
    metrocountAllPlan,
    metrocountBuckets,
    metrocountSingleGroupMode,
    activeMetrocountBucketId,
    setActiveMetrocountBucketId,
    addMetrocountProjectBucket,
    removeMetrocountProjectBucket,
    metrocountActiveProjectId,
    setMetrocountActiveProjectId,
    setMetrocountBucketProjectId,
    setMetrocountBucketProjectIdNotApplicable,
    metrocountActiveProjectIdValid,
    metrocountBucketsMissingProjectId,
    metrocountBucketsInvalidProjectId,
    metrocountCrossGroupDuplicates,
    metrocountCrossGroupChecking,
    metrocountPrevalidation,
    metrocountPrevalidationByBucket,
    metrocountAllBucketsPrevalidationReady,
    metrocountAnyPrevalidationChecking,
    metrocountMissingMovementCount,
    metrocountFileKey,
    kindBadgeLabel,
    appendMetrocountItems: (incomingFiles) =>
      appendMetrocountItems(
        incomingFiles,
        metrocountActiveFileItems,
        (updater) => updateMetrocountBucketItems(activeMetrocountBucketId, updater),
        setFolderLabel,
        setPostUploadMinimalUi,
        setRetryQueue,
        setClientHint,
        setBannerAlert
      ),
    removeMetrocountQueueItem: (itemKey, bucketId = activeMetrocountBucketId) =>
      removeMetrocountQueueItem(
        itemKey,
        metrocountBuckets.find((b) => b.id === bucketId)?.items ?? [],
        (updater) => updateMetrocountBucketItems(bucketId, updater),
        setFolderLabel,
        setPostUploadMinimalUi
      ),
    setMetrocountQueueMovement: (itemKey, movement, bucketId = activeMetrocountBucketId, kind = "class") =>
      setMetrocountQueueMovement(
        itemKey,
        movement,
        metrocountBuckets.find((b) => b.id === bucketId)?.items ?? [],
        (updater) => updateMetrocountBucketItems(bucketId, updater),
        kind
      ),
    clearMetrocountQueue: (bucketId = activeMetrocountBucketId) =>
      clearMetrocountQueue(
        (updater) => updateMetrocountBucketItems(bucketId, updater),
        setFolderLabel,
        setPostUploadMinimalUi
      ),
    showMetrocountUpload: () => setPostUploadMinimalUi(false),
    folderInputRef,
    fileInputRef,
    folderLabel,
    fileItems,
    clientHint,
    folderDragActive,
    setFolderDragActive,
    supportsDirectoryPicker,
    onPickFolderLegacy,
    onPickFilesLegacy,
    onSelectFolder,
    onSelectFiles,
    onFolderDrop,
    onFilesDrop,
    onClearSelection,
    removeBtQueueItem,
    clearBtQueue,
    folderSummary,
    generatedPlan,
    generatedPlanReady,
    btFolderValid,
    btFolderValidation,
    projectIdMajorityMismatch,
    btFilePickValid,
    filesMissingProjectCode,
    filesProjectCodeMismatch,
    mixedProjectCodes,
    btProjectCodeGroups,
    btSelectedProjectCode,
    selectBtProjectCode,
    btActiveFileItems: activeBtFileItems,
    postUploadMinimalUi,
    hasActiveSession,
    bannerAlert,
    csvValidationOk,
    csvValidating,
    btPrecheckProgress,
    showDbValidationTab,
    showBtDbValidationTab,
    showBtDataVisualTab,
    showBtAnalyticsTab,
    dbValidationOpen,
    dbValidationLoading,
    dbValidationResult,
    dbValidationError,
    dbValidationIssueCount,
    dbValidationHasIssues,
    onToggleDbValidation,
    onCloseDbValidation,
    onRecheckDbValidation,
    ensureDbValidation,
    // Data Visual tab
    dataVisualOpen,
    dataVisualLoading,
    dataVisualLoadingPercent,
    dataVisualResult,
    dataVisualError,
    onToggleDataVisual,
    onCloseDataVisual,
    onRefreshDataVisual,
    loading,
    uploadProgress,
    metrocountNetworkIssueActive: networkInterruptionActive,
    metrocountNetworkRetryReady: networkRetryReady,
    metrocountNetworkWaitRemainingMs: networkRetryRemainingMs,
    networkInterruptionActive,
    networkRetryActive: networkInterruptionActive,
    networkRetryReady,
    networkRetryRemainingMs,
    uploadOnlineReady,
    uploadWaitingForReconnect,
    onRetryAfterNetworkTimeout,
    onRetryMetrocountAfterNetworkTimeout,
    canUpload,
    canRetryFailed,
    // pre-upload completeness check modal
    // confirm modal
    showConfirmModal,
    confirmModalKind,
    uploadReviewDiff,
    uploadReviewChecking,
    showMetrocountExistingModal,
    metrocountExistingFiles,
    onUpload,
    onCancelConfirm,
    onConfirmUpload,
    onCancelMetrocountExistingConfirm,
    onConfirmMetrocountExisting,
    onSkipMetrocountExisting,
    onRetryFailed,
    result,
    uploadedByExtension,
    retryQueue,
    ingestFromHome,
  };
}
