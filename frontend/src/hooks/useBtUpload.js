import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { waitForCreatedBy } from "../api/ad.js";
import {
  detectTrjFiles,
  fetchDataVisual,
  fetchUploadDiff,
  fetchUploadLimits,
  ingestTrjToDatabase,
  removeUploadOrphans,
  validateJobTransData,
  validateTrjJobTransData,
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
  uploadMetrocountQueue
} from "./metrocountUpload.js";
import {
  collectFilesFromDirectoryHandle,
  collectFilesFromDropDirectory,
  computeFolderSelectionSummary,
} from "../lib/folderPicker.js";
import {
  executeResumableUpload,
  newRequestId,
  settlePlotPromises,
} from "../lib/executeResumableUpload.js";
import {
  btDbPlotType,
  buildBtDestinationPrefix,
  buildBtGeneratedUploadPlan,
  buildDestinationPrefix,
  buildGeneratedUploadPlan,
  dbPlotType,
  checkProjectIdMajorityMismatch,
  checkBtUploadCompleteness,
  getBaseName,
  getExtension,
  isBtLocationsListPath,
  inferDominantManualCountProject,
  isSafePathSegment,
  parseProjectInput,
  groupUploadedByExtension,
} from "../lib/uploadClassification.js";
import { getUploadTheme } from "../lib/uploadTheme.js";
import { UPLOAD_TABS } from "../lib/uploadConstants.js";
import {
  BT_DB_CHECK_ENABLED,
  BT_DATA_VISUAL_ENABLED,
  BT_POST_UPLOAD_MINIMAL_UI_ENABLED,
} from "../lib/featureFlags.js";
import { friendlyTopLevelApiError } from "../lib/uploadErrors.js";
import { filterUploadItemsForReview, uploadDiffNeedsReview } from "../lib/uploadReview.js";
import {
  formatCsvValidationAlert,
  formatLocalCsvValidationAlert,
  validateAllPlottableCsvs,
  validateBtFolderStructure,
  validatePlottableCsvsLocally,
} from "../lib/btFolderValidation.js";
function resolveProjectCodeForDb(manualCountProject, projectPathSegments) {
  if (manualCountProject) return manualCountProject;
  if (projectPathSegments?.length) return projectPathSegments.join("-");
  return null;
}

export function useBtUpload() {
  const [isDarkMode, setIsDarkMode] = useState(true);
  const [activeUploadTab, setActiveUploadTab] = useState("bt");
  const [projectId, setProjectId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [folderLabel, setFolderLabel] = useState("");
  const [fileItems, setFileItems] = useState([]);
  const [clientHint, setClientHint] = useState("");
  const [loading, setLoading] = useState(false);
  const [bannerAlert, setBannerAlert] = useState(null);
  const [result, setResult] = useState(null);
  const [retryQueue, setRetryQueue] = useState([]);
  const [uploadLimits, setUploadLimits] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [trjProgress, setTrjProgress] = useState(0);
  const [trjDetection, setTrjDetection] = useState({
    status: "idle",
    count: 0,
    totalCount: 0,
    folderCounts: [],
    invalidFiles: [],
    message: "",
    sourcePrefix: "",
  });
  const [postUploadMinimalUi, setPostUploadMinimalUi] = useState(false);
  /** False when backend CSV content validation failed for the current selection. */
  const [csvValidationOk, setCsvValidationOk] = useState(true);
  const [csvValidating, setCsvValidating] = useState(false);
  const csvValidationGen = useRef(0);
  const [dbValidationOpen, setDbValidationOpen] = useState(false);
  const [dbValidationLoading, setDbValidationLoading] = useState(false);
  const [dbValidationResult, setDbValidationResult] = useState(null);
  const [dbValidationError, setDbValidationError] = useState(null);
  const [dbValidationAck, setDbValidationAck] = useState({});
  const dbValidationGen = useRef(0);

  // Data Visual tab state
  const [dataVisualOpen, setDataVisualOpen] = useState(false);
  const [dataVisualLoading, setDataVisualLoading] = useState(false);
  const [dataVisualResult, setDataVisualResult] = useState(null);
  const [dataVisualError, setDataVisualError] = useState(null);
  const dataVisualGen = useRef(0);

  const [metrocountPrevalidation, setMetrocountPrevalidation] = useState({
    status: "idle",
    okFiles: 0,
    failedFiles: 0,
    files: [],
  });

  /** Pre-upload completeness check modal (BT only). */
  const [showPreUploadCheck, setShowPreUploadCheck] = useState(false);
  const [preUploadMissingItems, setPreUploadMissingItems] = useState([]);
  /** Whether the BT upload review modal is open. */
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  /** 'ready' = first upload confirm; 'review' = re-upload with overwrite / removed files */
  const [confirmModalKind, setConfirmModalKind] = useState(null);
  const [uploadReviewDiff, setUploadReviewDiff] = useState(null);
  /** MetroCount overwrite/version warning modal state. */
  const [showMetrocountExistingModal, setShowMetrocountExistingModal] = useState(false);
  const [metrocountExistingFiles, setMetrocountExistingFiles] = useState([]);

  /** "folder" = whole-folder picker, "files" = individual file picker. */
  const [filePickMode, setFilePickMode] = useState("folder");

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
    fetchUploadLimits()
      .then((data) => {
        if (!cancelled) setUploadLimits(data);
      })
      .catch(() => {
        if (!cancelled) setUploadLimits(null);
      });
    return () => {
      cancelled = true;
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

  const folderSummary = useMemo(() => computeFolderSelectionSummary(fileItems), [fileItems]);
  const manualCountProject = useMemo(
    () => (isBtUpload ? inferDominantManualCountProject(fileItems) : null),
    [fileItems, isBtUpload]
  );
  const generatedPlan = useMemo(
    () => (isBtUpload ? buildBtGeneratedUploadPlan(fileItems) : buildGeneratedUploadPlan(fileItems)),
    [isBtUpload, fileItems]
  );
  const metrocountPlan = useMemo(() => computeMetrocountPlan(fileItems), [fileItems]);
  const metrocountValidationSignature = useMemo(
    () => metrocountPlan.tasks.map((item) => metrocountFileKey(item.file)).sort().join("|"),
    [metrocountPlan]
  );
  const metrocountMissingMovementCount = useMemo(
    () =>
      metrocountPlan.tasks.filter(
        (item) => item.requiresMovementChoice && !item.classMovementPair
      ).length,
    [metrocountPlan]
  );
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
  const trjFilesReady = trjDetection.status === "ready" && trjDetection.count > 0 && trjDetection.invalidFiles.length === 0;
  const btFolderValidation = useMemo(
    () =>
      isBtUpload && fileItems.length > 0
        ? validateBtFolderStructure(fileItems)
        : { ok: true, summary: null },
    [isBtUpload, fileItems]
  );
  const btFolderValid = btFolderValidation.ok;
  const generatedPlanReady = isMetrocountUpload
    ? metrocountPlan.tasks.length > 0
    : isBtUpload
      ? btFolderValid && generatedPlan.totalClassified > 0
      : generatedPlan.totalClassified > 0;

  /**
   * Typed Project ID vs majority project code in selected filenames (BT upload only).
   */
  const projectIdMajorityMismatch = useMemo(
    () =>
      isBtUpload && fileItems.length > 0
        ? checkProjectIdMajorityMismatch(fileItems, projectId)
        : null,
    [isBtUpload, fileItems, projectId]
  );

  const uploadedByExtension = useMemo(
    () => groupUploadedByExtension(result?.uploaded),
    [result?.uploaded]
  );

  const plottableUploadedCsvs = useMemo(
    () =>
      (result?.uploaded || []).filter(
        (item) => (isBtUpload ? btDbPlotType : dbPlotType)(item.filename) === "csv"
      ),
    [isBtUpload, result?.uploaded]
  );

  const showBtDbValidationTab =
    BT_DB_CHECK_ENABLED &&
    isBtUpload &&
    postUploadMinimalUi &&
    plottableUploadedCsvs.length > 0 &&
    Boolean(destinationPrefix);
  const showBtDataVisualTab =
    BT_DATA_VISUAL_ENABLED &&
    isBtUpload &&
    postUploadMinimalUi &&
    plottableUploadedCsvs.length > 0 &&
    Boolean(destinationPrefix);
  const showTrjDbValidationTab =
    isTrjUpload && Boolean(result?.ingest_summary?.run_trans_id) && destinationReady;
  const showDbValidationTab = showBtDbValidationTab || showTrjDbValidationTab;

  const hasActiveSession = useMemo(() => {
    if (loading || csvValidating || dbValidationLoading) return true;
    if (fileItems.length > 0) return true;
    if (projectId.trim() || locationId.trim()) return true;
    if (result) return true;
    if (retryQueue.length > 0) return true;
    if (showConfirmModal || showMetrocountExistingModal) return true;
    if (trjDetection.status === "checking") return true;
    if (metrocountPrevalidation.status === "checking") return true;
    return false;
  }, [
    loading,
    csvValidating,
    dbValidationLoading,
    fileItems.length,
    projectId,
    locationId,
    result,
    retryQueue.length,
    showConfirmModal,
    showMetrocountExistingModal,
    trjDetection.status,
    metrocountPrevalidation.status,
  ]);

  const dbFileOnlyMissingIntervals = (file) => {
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
  };

  const dbFileAcknowledged = (file) => Boolean(dbValidationAck[file?.object_name || ""]);
  const dbFileEffectivelyOk = (file) =>
    Boolean(file?.ok) || (dbFileOnlyMissingIntervals(file) && dbFileAcknowledged(file));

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

  const buildDbValidationSummary = (fileResults, totalFiles) => {
    const checked = fileResults.filter((file) => !file.skipped);
    const filesWithIssues = checked.filter((file) => !file.ok).length;
    const totalIssues = checked.reduce(
      (sum, file) => sum + Object.values(file.issue_counts || {}).reduce((a, b) => a + b, 0),
      0
    );
    return {
      ok: checked.length > 0 && filesWithIssues === 0,
      project_code: projectPathSegments?.join("-") || "",
      files_checked: checked.length,
      files_with_issues: filesWithIssues,
      total_issues: totalIssues,
      total_files: totalFiles,
      results: checked,
    };
  };

  const resetDbValidation = () => {
    dbValidationGen.current += 1;
    setDbValidationOpen(false);
    setDbValidationLoading(false);
    setDbValidationResult(null);
    setDbValidationError(null);
    setDbValidationAck({});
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
        if (dbFileOnlyMissingIntervals(file)) next[file.object_name] = true;
      }
      return next;
    });
  };

  const runDbValidation = async (uploadedList = plottableUploadedCsvs) => {
    if (!BT_DB_CHECK_ENABLED) return;
    const plotFn = isBtUpload ? btDbPlotType : dbPlotType;
    const csvFiles = (uploadedList || []).filter((item) => plotFn(item.filename) === "csv");
    if (!csvFiles.length || !destinationPrefix || !projectPathSegments) return;

    const gen = ++dbValidationGen.current;
    const objectNames = csvFiles.map((item) => item.filename);
    const projectCode = projectPathSegments.join("-");
    const requestId = newRequestId();
    const BATCH_SIZE = 24;

    setDbValidationLoading(true);
    setDbValidationError(null);
    setDbValidationAck({});
    setDbValidationResult(buildDbValidationSummary([], objectNames.length));

    const publish = (fileResults) => {
      if (gen !== dbValidationGen.current) return;
      setDbValidationResult(buildDbValidationSummary(fileResults, objectNames.length));
    };

    try {
      const allResults = [];
      for (let offset = 0; offset < objectNames.length; offset += BATCH_SIZE) {
        if (gen !== dbValidationGen.current) return;
        const batch = objectNames.slice(offset, offset + BATCH_SIZE);
        const data = await validateJobTransData(
          {
            project_code: projectCode,
            destination_prefix: destinationPrefix,
            object_names: batch,
          },
          requestId
        );
        const batchResults = data?.results || [];
        allResults.push(...batchResults);
        publish(allResults);
      }
    } catch (err) {
      if (gen !== dbValidationGen.current) return;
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
    } finally {
      if (gen === dbValidationGen.current) setDbValidationLoading(false);
    }
  };

  const runTrjDbValidation = async () => {
    if (!projectId.trim() || !locationId.trim()) return;

    setDbValidationLoading(true);
    setDbValidationError(null);
    setDbValidationAck({});
    const requestId = newRequestId();
    try {
      const data = await validateTrjJobTransData(
        {
          project_id: projectId.trim(),
          location_id: locationId.trim(),
        },
        requestId
      );
      setDbValidationResult(data);
    } catch (err) {
      setDbValidationResult(null);
      setDbValidationError(friendlyTopLevelApiError(err, requestId));
    } finally {
      setDbValidationLoading(false);
    }
  };

  const onToggleDbValidation = () => {
    const next = !dbValidationOpen;
    setDbValidationOpen(next);
    if (next) {
      // Close Data Visual when opening DB Check
      setDataVisualOpen(false);
      if (!dbValidationLoading) {
        if (isTrjUpload) {
          void runTrjDbValidation();
        } else if (!dbValidationResult || dbValidationError) {
          void runDbValidation();
        }
      }
    }
  };

  const onCloseDbValidation = () => setDbValidationOpen(false);

  const onRecheckDbValidation = () => {
    if (dbValidationLoading) return;
    if (isTrjUpload) void runTrjDbValidation();
    else void runDbValidation();
  };

  // ── Data Visual ────────────────────────────────────────────────────

  const resetDataVisual = () => {
    dataVisualGen.current += 1;
    setDataVisualOpen(false);
    setDataVisualLoading(false);
    setDataVisualResult(null);
    setDataVisualError(null);
  };

  const runDataVisual = async (uploadedList = plottableUploadedCsvs) => {
    if (!BT_DATA_VISUAL_ENABLED) return;
    const plotFn = isBtUpload ? btDbPlotType : dbPlotType;
    const csvFiles = (uploadedList || []).filter((item) => plotFn(item.filename) === "csv");
    if (!csvFiles.length || !destinationPrefix || !projectPathSegments) return;

    const gen = ++dataVisualGen.current;
    const objectNames = csvFiles.map((item) => item.filename);
    const projectCode = projectPathSegments.join("-");
    const requestId = newRequestId();

    setDataVisualLoading(true);
    setDataVisualError(null);
    setDataVisualResult(null);

    try {
      const data = await fetchDataVisual(
        {
          project_code: projectCode,
          destination_prefix: destinationPrefix,
          object_names: objectNames,
        },
        requestId
      );
      if (gen !== dataVisualGen.current) return;
      setDataVisualResult(data);
    } catch (err) {
      if (gen !== dataVisualGen.current) return;
      setDataVisualError(friendlyTopLevelApiError(err, requestId));
    } finally {
      if (gen === dataVisualGen.current) setDataVisualLoading(false);
    }
  };

  const onToggleDataVisual = () => {
    if (!BT_DATA_VISUAL_ENABLED) return;
    const next = !dataVisualOpen;
    setDataVisualOpen(next);
    if (next) {
      // Close DB Check when opening Data Visual
      setDbValidationOpen(false);
      const dbCheckPassed = !dbValidationLoading && dbValidationHasIssues === false;
      if (dbCheckPassed && !dataVisualLoading && !dataVisualResult) {
        void runDataVisual();
      }
    }
  };

  const onCloseDataVisual = () => setDataVisualOpen(false);

  const onRefreshDataVisual = () => {
    if (dataVisualLoading || dbValidationLoading || dbValidationHasIssues !== false) return;
    void runDataVisual();
  };

  const inputCls = `w-full rounded-lg border px-3.5 py-2.5 text-sm transition-all duration-150 focus:outline-none focus:ring-2 ${theme.input} ${theme.inputFocus}`;
  const labelCls = `block text-xs font-semibold uppercase tracking-wider mb-1.5 ${theme.textMuted}`;

  const resetUploadSession = () => {
    setBannerAlert(null);
    setResult(null);
    setRetryQueue([]);
    setClientHint("");
    setUploadProgress(null);
    resetDbValidation();
    resetDataVisual();
  };

  useEffect(() => {
    if (!isMetrocountUpload) {
      setMetrocountPrevalidation({ status: "idle", okFiles: 0, failedFiles: 0, files: [] });
      return;
    }

    const files = metrocountPlan.tasks.map((item) => item.file).filter(Boolean);
    if (!files.length) {
      setMetrocountPrevalidation({ status: "idle", okFiles: 0, failedFiles: 0, files: [] });
      return;
    }

    let cancelled = false;
    const requestId = newRequestId();
    setMetrocountPrevalidation((prev) => ({ ...prev, status: "checking", okFiles: 0, failedFiles: 0, files: [] }));

    void validateMetrocountBulk(files, requestId)
      .then((data) => {
        if (cancelled) return;
        const rows = Array.isArray(data?.files) ? data.files : [];
        const okFiles = rows.filter((row) => row?.ok).length;
        const failedFiles = rows.length - okFiles;
        setMetrocountPrevalidation({
          status: "ready",
          okFiles,
          failedFiles,
          files: rows,
        });
      })
      .catch((err) => {
        if (cancelled) return;
        const { summary, technical } = friendlyTopLevelApiError(err, requestId);
        setMetrocountPrevalidation({
          status: "error",
          okFiles: 0,
          failedFiles: files.length,
          files: files.map((file) => ({
            file_name: file.name,
            kind: null,
            ok: false,
            errors: [summary || "Could not complete pre-upload validation."],
          })),
        });
        setBannerAlert({
          summary: `Could not run MetroCount pre-upload validation. ${summary}`,
          technical,
        });
      });

    return () => {
      cancelled = true;
    };
  }, [isMetrocountUpload, metrocountValidationSignature]);

  useEffect(() => {
    if (!isTrjUpload) {
      setTrjDetection({ status: "idle", count: 0, totalCount: 0, folderCounts: [], invalidFiles: [], message: "", sourcePrefix: "" });
      return;
    }

    if (!destinationReady || !destinationPrefix) {
      setTrjDetection({ status: "idle", count: 0, totalCount: 0, folderCounts: [], invalidFiles: [], message: "", sourcePrefix: "" });
      return;
    }

    let cancelled = false;
    const requestId = newRequestId();
    setTrjDetection({
      status: "checking",
      count: 0,
      totalCount: 0,
      folderCounts: [],
      invalidFiles: [],
      message: "Checking GCS for TRJ files...",
      sourcePrefix: destinationPrefix,
    });

    const timer = window.setTimeout(async () => {
      try {
        const data = await detectTrjFiles(
          {
            project_id: projectId.trim(),
            location_id: locationId.trim(),
            source_prefix: destinationPrefix,
          },
          requestId
        );
        if (cancelled) return;
        const count = Number(data?.trj_file_count || 0);
        const invalidFiles = Array.isArray(data?.invalid_trj_files) ? data.invalid_trj_files : [];
        setTrjDetection({
          status: invalidFiles.length > 0 ? "invalid" : count > 0 ? "ready" : "empty",
          count,
          totalCount: Number(data?.total_detected_trj_file_count || count),
          folderCounts: Array.isArray(data?.folder_counts) ? data.folder_counts : [],
          invalidFiles,
          message:
            data?.message ||
            (count > 0
              ? `${count} TRJ file${count === 1 ? "" : "s"} detected.`
              : "No existing TRJ files found in GCS."),
          sourcePrefix: data?.source_prefix || destinationPrefix,
        });
      } catch (err) {
        if (cancelled) return;
        setTrjDetection({
          status: "error",
          count: 0,
          totalCount: 0,
          folderCounts: [],
          invalidFiles: [],
          message: err?.message || "Could not check GCS for TRJ files.",
          sourcePrefix: destinationPrefix,
        });
      }
    }, 450);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [destinationPrefix, destinationReady, isTrjUpload, locationId, projectId]);

  const onSwitchUploadTab = (tabId) => {
    if (tabId === activeUploadTab) return;
    setActiveUploadTab(tabId);
    setFolderLabel("");
    setFileItems([]);
    setPostUploadMinimalUi(false);
    setFilePickMode("folder");
    setShowConfirmModal(false);
    setConfirmModalKind(null);
    setUploadReviewDiff(null);
    setShowMetrocountExistingModal(false);
    setMetrocountExistingFiles([]);
    setCsvValidationOk(true);
    setCsvValidating(false);
    csvValidationGen.current += 1;
    resetUploadSession();
    if (tabId === "metrocount") {
      setProjectId("");
      setLocationId("");
    }
  };

  const runBtCsvContentValidation = async (items) => {
    if (!items.length) return;
    const structural = validateBtFolderStructure(items);
    if (!structural.ok) return;
    if (structural.plottableCsv === 0) {
      // No Flowed/CSV/ files to validate — upload is still allowed.
      setCsvValidationOk(true);
      setCsvValidating(false);
      return;
    }

    const gen = ++csvValidationGen.current;
    setCsvValidating(true);
    setCsvValidationOk(false);

    const requestId = newRequestId();
    try {
      const localFailures = await validatePlottableCsvsLocally(items);
      if (gen !== csvValidationGen.current) return;
      if (localFailures.length) {
        setBannerAlert(formatLocalCsvValidationAlert(localFailures));
        setCsvValidationOk(false);
        return;
      }

      const data = await validateAllPlottableCsvs(items, requestId);
      if (gen !== csvValidationGen.current) return;
      const alert = formatCsvValidationAlert(data);
      if (alert) {
        setCsvValidationOk(false);
        setBannerAlert(alert);
      } else {
        setCsvValidationOk(true);
        setBannerAlert(null);
      }
    } catch (err) {
      if (gen !== csvValidationGen.current) return;
      setCsvValidationOk(false);
      const { summary, technical } = friendlyTopLevelApiError(err, requestId);
      setBannerAlert({
        summary: `Could not validate CSV contents. ${summary}`,
        technical,
      });
    } finally {
      if (gen === csvValidationGen.current) setCsvValidating(false);
    }
  };

  const applyPickedItems = (items, rootName) => {
    setPostUploadMinimalUi(false);
    setRetryQueue([]);
    if (!items.length) {
      setFolderLabel("");
      setFileItems([]);
      setClientHint("No files found in this folder.");
      setBannerAlert(null);
      return;
    }

    const structural = validateBtFolderStructure(items);
    setFolderLabel(rootName);
    setFileItems(items);
    setClientHint("");
    if (!structural.ok) {
      setBannerAlert({
        summary: structural.summary,
        technical: structural.technical || undefined,
      });
      setCsvValidationOk(false);
      setCsvValidating(false);
      return;
    }

    setBannerAlert(null);
    setCsvValidationOk(false);
    setCsvValidating(true);
    void runBtCsvContentValidation(items);
  };


  const onPickFolderLegacy = async (e) => {
    const list = Array.from(e.target.files || []);
    e.target.value = "";
    resetUploadSession();

    if (!list.length) {
      setFolderLabel("");
      setFileItems([]);
      setPostUploadMinimalUi(false);
      return;
    }

    if (activeUploadTab === "metrocount") {
      const ignored = list.filter((file) => {
        const ext = getExtension(file.name);
        return ext !== ".txt" && ext !== ".prn";
      }).length;
      if (ignored > 0) {
        setBannerAlert({ summary: `${ignored} non-MetroCount file(s) were ignored (.txt/.prn only).` });
      }
      await appendMetrocountItems(
        list,
        fileItems,
        setFileItems,
        setFolderLabel,
        setPostUploadMinimalUi,
        setRetryQueue,
        setClientHint,
        setBannerAlert
      );
      return;
    }

    const root = list[0].webkitRelativePath?.split("/")[0] || "folder";
    const items = list.map((f) => ({
      file: f,
      relativePath: f.webkitRelativePath || f.name,
    }));
    applyPickedItems(items, root);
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
        fileItems,
        setFileItems,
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

    if (dirEntries.length > 1) {
      setBannerAlert({ summary: "Please drop one folder at a time." });
      return;
    }

    const root = dirEntries[0];
    try {
      const collected = await collectFilesFromDropDirectory(root, `${root.name}/`);
      applyPickedItems(collected, root.name);
    } catch (err) {
      setFolderLabel("");
      setFileItems([]);
      setPostUploadMinimalUi(false);
      setBannerAlert({ summary: err?.message || "Could not read the dropped folder." });
    }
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
        const { items } = await collectFilesFromDirectoryHandle(dirHandle, rootPrefix);
        applyPickedItems(items, dirHandle.name);
      } catch (err) {
        if (err?.name === "AbortError") return;
        setFolderLabel("");
        setFileItems([]);
        setPostUploadMinimalUi(false);
        setBannerAlert({ summary: err?.message || "Could not open folder." });
      }
      return;
    }

    folderInputRef.current?.click();
  };

  const onClearSelection = () => {
    setFolderLabel("");
    setFileItems([]);
    setPostUploadMinimalUi(false);
    setFolderDragActive(false);
    setCsvValidationOk(true);
    setCsvValidating(false);
    csvValidationGen.current += 1;
    setShowPreUploadCheck(false);
    setPreUploadMissingItems([]);
    setShowConfirmModal(false);
    setConfirmModalKind(null);
    setUploadReviewDiff(null);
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

    const items = list.map((f) => ({ file: f, relativePath: f.name }));
    const label = list.length === 1 ? list[0].name : `${list.length} files selected`;
    applyPickedItems(items, label);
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

    const dtItems = [...e.dataTransfer.items];
    const files = dtItems
      .map((dt) => (typeof dt.getAsFile === "function" ? dt.getAsFile() : null))
      .filter(Boolean);

    if (!files.length) {
      setBannerAlert({ summary: "No files detected in the drop." });
      return;
    }

    const items = files.map((f) => ({ file: f, relativePath: f.name }));
    const label = files.length === 1 ? files[0].name : `${files.length} files selected`;
    applyPickedItems(items, label);
  };

  /**
   * BT upload: brief Uploading… while checking for existing files, then simple or review modal.
   * @param {{ skipReadyConfirm?: boolean }} opts
   *   skipReadyConfirm — user already acknowledged missing files via pre-upload check;
   *   skip the "Ready to upload?" modal and upload directly when no overwrite review needed.
   */
  const _runPrepareBtUpload = async ({ skipReadyConfirm = false } = {}) => {
    setLoading(true);
    setBannerAlert(null);
    setResult(null);
    setRetryQueue([]);
    setUploadProgress(null);
    const requestId = newRequestId();
    try {
      const diff = await fetchUploadDiff(
        {
          destination_prefix: destinationPrefix,
          planned_paths: generatedPlan.uploadItems.map((r) => r.generatedPath),
        },
        requestId
      );

      setLoading(false);
      setUploadReviewDiff(diff);

      if (uploadDiffNeedsReview(diff)) {
        setConfirmModalKind("review");
        setShowConfirmModal(true);
      } else if (skipReadyConfirm) {
        await _runUpload({
          diff,
          overwriteSelected: new Set(),
          removeSelected: new Set(),
        });
        setUploadReviewDiff(null);
      } else {
        setConfirmModalKind("ready");
        setShowConfirmModal(true);
      }
    } catch (err) {
      setLoading(false);
      setUploadProgress(null);
      const { summary, technical } = friendlyTopLevelApiError(err, requestId);
      setBannerAlert({
        summary: `Upload could not start. ${summary}`,
        technical,
      });
    }
  };

  const onPrepareBtUpload = () => {
    if (!fileItems.length || !destinationReady || !generatedPlanReady || !destinationPrefix || loading || csvValidating || !csvValidationOk) {
      return;
    }
    // Folder pick mode only — skip missing-folder warning when uploading individual files.
    if (filePickMode === "folder") {
      const missing = checkBtUploadCompleteness(fileItems);
      if (missing.length > 0) {
        setPreUploadMissingItems(missing);
        setShowPreUploadCheck(true);
        return;
      }
    }
    void _runPrepareBtUpload();
  };

  const onProceedDespiteMissingItems = () => {
    setShowPreUploadCheck(false);
    setPreUploadMissingItems([]);
    void _runPrepareBtUpload({ skipReadyConfirm: true });
  };

  const onCancelPreUploadCheck = () => {
    setShowPreUploadCheck(false);
    setPreUploadMissingItems([]);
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

  /** Dismiss the confirmation modal without uploading. */
  const onCancelConfirm = () => {
    setShowConfirmModal(false);
    setConfirmModalKind(null);
    setUploadReviewDiff(null);
  };

  /** Confirm from either the simple or review modal — runs the upload. */
  const onConfirmUpload = async (choices) => {
    setShowConfirmModal(false);
    setConfirmModalKind(null);
    await _runUpload({
      diff: uploadReviewDiff,
      overwriteSelected: choices?.overwriteSelected ?? new Set(),
      removeSelected: choices?.removeSelected ?? new Set(),
    });
    setUploadReviewDiff(null);
  };

  const onPrepareMetrocountUpload = async () => {
    if (!metrocountPlan.tasks.length || loading) return;
    if (metrocountPrevalidation.status === "checking") {
      setBannerAlert({ summary: "Pre-upload MetroCount validation is still running." });
      return;
    }
    if (metrocountPrevalidation.failedFiles > 0) {
      setBannerAlert({ summary: "Fix MetroCount pre-upload validation errors before uploading." });
      return;
    }
    const requestId = newRequestId();
    try {
      const fileNames = metrocountPlan.tasks.map((item) => item.fileName || item.file?.name).filter(Boolean);
      const projectRef = projectId.trim() || undefined;
      const data = await checkMetrocountExisting(fileNames, projectRef, requestId);
      const existing = Array.isArray(data?.existing) ? data.existing : [];
      if (existing.length > 0) {
        setMetrocountExistingFiles(existing);
        setShowMetrocountExistingModal(true);
        return;
      }
      await _runUpload();
    } catch (err) {
      const { summary, technical } = friendlyTopLevelApiError(err, requestId);
      setBannerAlert({
        summary: `Could not verify existing MetroCount files before upload. ${summary}`,
        technical,
      });
    }
  };

  const onCancelMetrocountExistingConfirm = () => {
    setShowMetrocountExistingModal(false);
    setMetrocountExistingFiles([]);
  };

  const onConfirmMetrocountExisting = async () => {
    setShowMetrocountExistingModal(false);
    await _runUpload();
  };

  const _runUpload = async (reviewChoices = null) => {
    await waitForCreatedBy();

    if (isTrjUpload) {
      if (!destinationReady || !destinationPrefix || !trjFilesReady) return;

      const requestId = newRequestId();
      setLoading(true);
      setBannerAlert(null);
      setResult(null);
      setRetryQueue([]);
      setUploadProgress(null);
      setTrjProgress(0);

      try {
        const data = await ingestTrjToDatabase(
          {
            project_id: projectId.trim(),
            location_id: locationId.trim(),
            source_prefix: destinationPrefix,
          },
          requestId,
          (status) => {
            const percent = Number(status?.progress?.percent);
            if (Number.isFinite(percent)) {
              setTrjProgress((prev) => Math.max(prev, Math.min(99, percent)));
            }
          }
        );

        setResult({
          uploaded: [],
          skipped: data.skipped_objects || [],
          errorItems: [],
          total_files: data.total_detected_trj_file_count || data.trj_file_count || 0,
          bucket: data.bucket,
          ingest_summary: data,
        });
        setTrjProgress(100);
        setPostUploadMinimalUi(false);
        void runTrjDbValidation();
        try {
          const { buildFailedJobsBanner } = await import("../lib/failedJobsAlert.js");
          const failedBanner = await buildFailedJobsBanner("trj_ingest");
          if (failedBanner) setBannerAlert(failedBanner);
        } catch {
          // Best-effort failed-job sweep.
        }
      } catch (err) {
        setTrjProgress(0);
        setBannerAlert({
          summary: err?.message || "TRJ ingest failed.",
          technical: `Request id: ${requestId}`,
        });
      } finally {
        setLoading(false);
        setUploadProgress(null);
      }
      return;
    }

    if (isMetrocountUpload) {
      await uploadMetrocountQueue({
        metrocountPlan,
        loading,
        projectId,
        setLoading,
        setBannerAlert,
        setResult,
        setRetryQueue,
        setUploadProgress,
        setPostUploadMinimalUi,
        setFileItems,
        setFolderLabel
      });
      return;
    }

    if (!fileItems.length || !destinationReady || !generatedPlanReady || !destinationPrefix || csvValidating || !csvValidationOk) return;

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

    try {
      let limits = uploadLimits;
      if (!limits) {
        limits = await fetchUploadLimits(requestId);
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
          reviewChoices.overwriteSelected ?? new Set()
        );
        candidateRows = filtered.tasks;
        skipped.push(...filtered.skipped);
      }

      /** @type {{ deleted_gcs?: string[]; deleted_db?: string[]; errors?: string[] } | null} */
      let removeResult = null;
      if (reviewChoices?.removeSelected?.size) {
        removeResult = await removeUploadOrphans(
          {
            destination_prefix: destinationPrefix,
            object_names: [...reviewChoices.removeSelected],
            project_code: resolveProjectCodeForDb(manualCountProject, projectPathSegments),
          },
          requestId
        );
        if (removeResult.errors?.length) {
          skipped.push(...removeResult.errors.map((e) => `remove: ${e}`));
        }
      }

      const tasks = [];
      for (const row of candidateRows) {
        if (row.file.size > refreshedMaxFile) {
          skipped.push(`${row.generatedPath}: exceeds per-file limit (${limits.max_file_mb} MB)`);
          continue;
        }
        tasks.push(row);
      }

      if (tasks.length === 0) {
        const removedAny =
          removeResult &&
          ((removeResult.deleted_gcs?.length ?? 0) > 0 || (removeResult.deleted_db?.length ?? 0) > 0);
        if (removedAny || skipped.length) {
          setResult({
            uploaded: [],
            skipped,
            errorItems: [],
            total_files: generatedPlan.uploadItems.length,
            bucket: limits.bucket,
            removed_gcs: removeResult?.deleted_gcs ?? [],
            removed_db: removeResult?.deleted_db ?? [],
          });
          setLoading(false);
          setUploadProgress(null);
          if (removedAny && BT_POST_UPLOAD_MINIMAL_UI_ENABLED) setPostUploadMinimalUi(true);
          return;
        }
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

      const btUploadConfig = isBtUpload
        ? { plotTypeFn: btDbPlotType, isLocationsListFn: isBtLocationsListPath }
        : {};
      const { uploaded, errorItems, failedRows, plotPromises } = await executeResumableUpload(
        tasks,
        limits,
        requestId,
        destinationPrefix,
        setUploadProgress,
        manualCountProject,
        btUploadConfig
      );

      setResult({
        uploaded,
        skipped,
        errorItems,
        total_files: generatedPlan.uploadItems.length,
        bucket: limits.bucket || bucketName,
        plot_pending: plotPromises?.length ?? 0,
        removed_gcs: removeResult?.deleted_gcs ?? [],
        removed_db: removeResult?.deleted_db ?? [],
      });

      setRetryQueue(failedRows);
      setLoading(false);
      setUploadProgress(null);
      if (uploaded.length > 0 && (!isBtUpload || BT_POST_UPLOAD_MINIMAL_UI_ENABLED)) {
        setPostUploadMinimalUi(true);
      }

      if (plotPromises?.length) {
        void settlePlotPromises(plotPromises)
          .then((plotStats) => {
            setResult((prev) =>
              prev
                ? {
                    ...prev,
                    plot_pending: 0,
                    plot_plotted: plotStats.plotted,
                    plot_failed: plotStats.failed,
                  }
                : prev
            );
            void runDbValidation(uploaded);
            const locFail = plotStats.failures?.find((f) => /locations?\s*list/i.test(f.object_name));
            if (locFail) {
              setBannerAlert({
                summary: `Locations List was not saved to dim_loc: ${locFail.reason}`,
                technical: `File: ${locFail.object_name}. Request id: ${requestId}`,
              });
            }
            return import("../lib/failedJobsAlert.js").then(({ buildFailedJobsBanner }) =>
              buildFailedJobsBanner("upload_plot")
            );
          })
          .then((failedBanner) => {
            if (failedBanner) setBannerAlert(failedBanner);
          })
          .catch((err) => {
            console.warn("[db-plot]", err?.message || err);
          });
      } else if (uploaded.some((item) => dbPlotType(item.filename) === "csv")) {
        void runDbValidation(uploaded);
      }
    } catch (err) {
      const { summary, technical } = friendlyTopLevelApiError(err, requestId);
      setBannerAlert({ summary, technical });
      setLoading(false);
      setUploadProgress(null);
    }
  };

  const onRetryFailed = async () => {
    if (!retryQueue.length || !destinationReady || !destinationPrefix || loading) return;

    const requestId = newRequestId();
    setLoading(true);
    setBannerAlert(null);
    const retried = [...retryQueue];

    try {
      let limits = uploadLimits;
      if (!limits) {
        limits = await fetchUploadLimits(requestId);
        setUploadLimits(limits);
      }

      const btRetryConfig = isBtUpload
        ? { plotTypeFn: btDbPlotType, isLocationsListFn: isBtLocationsListPath }
        : {};
      const { uploaded: newOk, errorItems: newErr, failedRows, plotPromises } =
        await executeResumableUpload(
          retried,
          limits,
          requestId,
          destinationPrefix,
          setUploadProgress,
          manualCountProject,
          btRetryConfig
        );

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
      setLoading(false);
      setUploadProgress(null);
      if (newOk.length > 0 && (!isBtUpload || BT_POST_UPLOAD_MINIMAL_UI_ENABLED)) {
        setPostUploadMinimalUi(true);
      }

      if (plotPromises?.length) {
        void settlePlotPromises(plotPromises).catch((err) =>
          console.warn("[db-plot]", err?.message || err)
        );
      }
    } catch (err) {
      const { summary, technical } = friendlyTopLevelApiError(err, requestId);
      setBannerAlert({ summary, technical });
      setLoading(false);
      setUploadProgress(null);
    }
  };

  const busy = loading;
  const canUpload = isTrjUpload
    ? destinationReady && trjFilesReady && !busy
    : isMetrocountUpload
      ? metrocountPlan.tasks.length > 0 &&
        metrocountMissingMovementCount === 0 &&
        metrocountPrevalidation.status === "ready" &&
        metrocountPrevalidation.failedFiles === 0 &&
        !busy
      : fileItems.length > 0 &&
        destinationReady &&
        generatedPlanReady &&
        csvValidationOk &&
        !csvValidating &&
        !busy;
  const canRetryFailed =
    retryQueue.length > 0 && destinationReady && Boolean(destinationPrefix) && !busy;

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
    trjProgress,
    trjDetection,
    trjFilesReady,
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
    metrocountPrevalidation,
    metrocountMissingMovementCount,
    metrocountFileKey,
    kindBadgeLabel,
    appendMetrocountItems: (incomingFiles) =>
      appendMetrocountItems(
        incomingFiles,
        fileItems,
        setFileItems,
        setFolderLabel,
        setPostUploadMinimalUi,
        setRetryQueue,
        setClientHint,
        setBannerAlert
      ),
    removeMetrocountQueueItem: (itemKey) =>
      removeMetrocountQueueItem(itemKey, fileItems, setFileItems, setFolderLabel, setPostUploadMinimalUi),
    setMetrocountQueueMovement: (itemKey, movement) =>
      setMetrocountQueueMovement(itemKey, movement, fileItems, setFileItems),
    clearMetrocountQueue: () => clearMetrocountQueue(setFileItems, setFolderLabel, setPostUploadMinimalUi),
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
    folderSummary,
    generatedPlan,
    generatedPlanReady,
    btFolderValid,
    btFolderValidation,
    projectIdMajorityMismatch,
    postUploadMinimalUi,
    hasActiveSession,
    bannerAlert,
    csvValidationOk,
    csvValidating,
    showDbValidationTab,
    showBtDbValidationTab,
    showBtDataVisualTab,
    dbValidationOpen,
    dbValidationLoading,
    dbValidationResult,
    dbValidationError,
    dbValidationIssueCount,
    dbValidationHasIssues,
    dbValidationAck,
    onToggleDbValidation,
    onCloseDbValidation,
    onRecheckDbValidation,
    onToggleDbValidationAck,
    onAcknowledgeAllMissingIntervals,
    // Data Visual tab
    dataVisualOpen,
    dataVisualLoading,
    dataVisualResult,
    dataVisualError,
    onToggleDataVisual,
    onCloseDataVisual,
    onRefreshDataVisual,
    loading,
    uploadProgress,
    canUpload,
    canRetryFailed,
    // pre-upload completeness check modal
    showPreUploadCheck,
    preUploadMissingItems,
    onProceedDespiteMissingItems,
    onCancelPreUploadCheck,
    // confirm modal
    showConfirmModal,
    confirmModalKind,
    uploadReviewDiff,
    showMetrocountExistingModal,
    metrocountExistingFiles,
    onUpload,
    onCancelConfirm,
    onConfirmUpload,
    onCancelMetrocountExistingConfirm,
    onConfirmMetrocountExisting,
    onRetryFailed,
    result,
    uploadedByExtension,
    retryQueue,
  };
}
