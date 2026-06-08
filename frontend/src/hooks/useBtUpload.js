import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  fetchDataVisual,
  fetchUploadDiff,
  fetchUploadLimits,
  removeUploadOrphans,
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
  createBtDbPlotTypeFn,
  filterBtPlottableCsvUploads,
  buildBtDestinationPrefix,
  buildBtGeneratedUploadPlan,
  buildDestinationPrefix,
  buildGeneratedUploadPlan,
  dbPlotType,
  checkProjectIdMajorityMismatch,
  findFilesWithoutProjectCode,
  getBaseName,
  getExtension,
  isBtLocationsListPath,
  inferDominantManualCountProject,
  isSafePathSegment,
  parseProjectInput,
  groupUploadedByExtension,
} from "../lib/uploadClassification.js";
import { sha256HexOfFiles } from "../lib/fileHash.js";
import { BT_SKIP_GCS_OVERWRITE } from "../lib/featureFlags.js";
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
  const [clientHint, setClientHint] = useState("");
  const [loading, setLoading] = useState(false);
  const [bannerAlert, setBannerAlert] = useState(null);
  const [result, setResult] = useState(null);
  const [retryQueue, setRetryQueue] = useState([]);
  const [uploadLimits, setUploadLimits] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [postUploadMinimalUi, setPostUploadMinimalUi] = useState(false);
  /** False when backend CSV content validation failed for the current selection. */
  const [csvValidationOk, setCsvValidationOk] = useState(true);
  const [csvValidating, setCsvValidating] = useState(false);
  const csvValidationGen = useRef(0);
  const [dbValidationOpen, setDbValidationOpen] = useState(false);
  const [dbValidationLoading, setDbValidationLoading] = useState(false);
  const [dbValidationResult, setDbValidationResult] = useState(null);
  const [dbValidationError, setDbValidationError] = useState(null);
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

  /** Pre-upload completeness check modal (BT only). */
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

  const folderSummary = useMemo(() => computeFolderSelectionSummary(fileItems), [fileItems]);
  const manualCountProject = useMemo(
    () => (isBtUpload ? inferDominantManualCountProject(fileItems) : null),
    [fileItems, isBtUpload]
  );
  const generatedPlan = useMemo(
    () =>
      isBtUpload
        ? buildBtGeneratedUploadPlan(fileItems)
        : buildGeneratedUploadPlan(fileItems),
    [isBtUpload, fileItems]
  );
  const btPlotTypeFn = useMemo(
    () =>
      isBtUpload && generatedPlan.uploadItems.length > 0
        ? createBtDbPlotTypeFn(generatedPlan.uploadItems)
        : null,
    [isBtUpload, generatedPlan.uploadItems]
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
  const btFolderValidation = useMemo(
    () =>
      isBtUpload && fileItems.length > 0
        ? validateBtFolderStructure(fileItems, { filePickMode })
        : { ok: true, summary: null },
    [isBtUpload, fileItems, filePickMode]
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

  const filesMissingProjectCode = useMemo(
    () =>
      isBtUpload && filePickMode === "files" && fileItems.length > 0
        ? findFilesWithoutProjectCode(fileItems)
        : [],
    [isBtUpload, filePickMode, fileItems]
  );
  const btFilePickValid = filesMissingProjectCode.length === 0;

  const uploadedByExtension = useMemo(
    () => groupUploadedByExtension(result?.uploaded),
    [result?.uploaded]
  );

  const plottableUploadedCsvs = useMemo(() => {
    const uploaded = result?.uploaded || [];
    if (!uploaded.length) return [];
    if (isBtUpload) return filterBtPlottableCsvUploads(uploaded);
    return uploaded.filter((item) => dbPlotType(item.filename) === "csv");
  }, [isBtUpload, result?.uploaded]);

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
  const showTrjDbValidationTab = false;
  const showDbValidationTab = showBtDbValidationTab;

  const hasActiveSession = useMemo(() => {
    if (loading || csvValidating || dbValidationLoading) return true;
    if (fileItems.length > 0) return true;
    if (projectId.trim() || locationId.trim()) return true;
    if (result) return true;
    if (retryQueue.length > 0) return true;
    if (showConfirmModal || showMetrocountExistingModal) return true;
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
    metrocountPrevalidation.status,
  ]);

  const dbValidationIssueCount = useMemo(() => {
    if (!dbValidationResult) return 0;
    const files = dbValidationResult.results || [];
    return files.reduce((sum, file) => {
      if (file?.ok) return sum;
      return (
        sum +
        Object.values(file.issue_counts || {}).reduce(
          (acc, n) => acc + (typeof n === "number" ? n : 0),
          0
        )
      );
    }, 0);
  }, [dbValidationResult]);

  const dbValidationHasIssues = useMemo(() => {
    if (!dbValidationResult) return null;
    const files = dbValidationResult.results || [];
    const filesWithIssues = files.filter((f) => !f.ok).length;
    return !dbValidationLoading &&
      ((dbValidationResult.files_checked || 0) > 0 || dbValidationResult.run_trans_id)
      ? filesWithIssues > 0
      : null;
  }, [dbValidationResult, dbValidationLoading]);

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
  };

  const runDbValidation = async (uploadedList = plottableUploadedCsvs) => {
    if (!BT_DB_CHECK_ENABLED) return;
    const csvFiles = isBtUpload
      ? filterBtPlottableCsvUploads(uploadedList)
      : (uploadedList || []).filter((item) => dbPlotType(item.filename) === "csv");
    if (!csvFiles.length || !destinationPrefix || !projectPathSegments) return;

    const gen = ++dbValidationGen.current;
    const objectNames = csvFiles.map((item) => item.filename);
    const projectCode = projectPathSegments.join("-");
    const requestId = newRequestId();
    const BATCH_SIZE = 24;

    setDbValidationLoading(true);
    setDbValidationError(null);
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

  const onToggleDbValidation = () => {
    const next = !dbValidationOpen;
    setDbValidationOpen(next);
    if (next) {
      // Close Data Visual when opening DB Check
      setDataVisualOpen(false);
      if (!dbValidationLoading) {
        if (!dbValidationResult || dbValidationError) {
          void runDbValidation();
        }
      }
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
    setDataVisualOpen(false);
    setDataVisualLoading(false);
    setDataVisualResult(null);
    setDataVisualError(null);
  };

  const runDataVisual = async (uploadedList = plottableUploadedCsvs) => {
    if (!BT_DATA_VISUAL_ENABLED) return;
    const csvFiles = isBtUpload
      ? filterBtPlottableCsvUploads(uploadedList)
      : (uploadedList || []).filter((item) => dbPlotType(item.filename) === "csv");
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
    const structural = validateBtFolderStructure(items, { filePickMode });
    if (!structural.ok) return;
    if (structural.plottableCsv === 0) {
      // No Export/ (or fallback) plottable CSV files to validate — upload is still allowed.
      setCsvValidationOk(true);
      setCsvValidating(false);
      return;
    }

    const gen = ++csvValidationGen.current;
    setCsvValidating(true);
    setCsvValidationOk(false);

    const requestId = newRequestId();
    try {
      const localFailures = await validatePlottableCsvsLocally(items, { filePickMode });
      if (gen !== csvValidationGen.current) return;
      if (localFailures.length) {
        setBannerAlert(formatLocalCsvValidationAlert(localFailures));
        setCsvValidationOk(false);
        return;
      }

      const data = await validateAllPlottableCsvs(items, requestId, { filePickMode });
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

    const structural = validateBtFolderStructure(items, { filePickMode });

    if (isBtUpload && filePickMode === "files") {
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

    const allItems = [];
    const rootNames = [];
    for (const dirEntry of dirEntries) {
      try {
        const collected = await collectFilesFromDropDirectory(dirEntry, `${dirEntry.name}/`);
        allItems.push(...collected);
        rootNames.push(dirEntry.name);
      } catch (err) {
        setFolderLabel("");
        setFileItems([]);
        setPostUploadMinimalUi(false);
        setBannerAlert({ summary: err?.message || `Could not read folder "${dirEntry.name}".` });
        return;
      }
    }
    const multiLabel =
      rootNames.length === 1
        ? rootNames[0]
        : rootNames.length <= 3
        ? rootNames.join(", ")
        : `${rootNames.length} folders — ${allItems.length} files`;
    applyPickedItems(allItems, multiLabel);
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

    const rawItems = list.map((f) => ({ file: f, relativePath: f.name }));
    const items = deduplicateRelativePaths(rawItems);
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

    const rawItems = files.map((f) => ({ file: f, relativePath: f.name }));
    const items = deduplicateRelativePaths(rawItems);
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
    setLoading(true);
    setBannerAlert(null);
    setResult(null);
    setRetryQueue([]);
    setUploadProgress(null);
    setMetrocountExistingFiles([]);
    try {
      // Pair each task's display name with its file so names and content
      // hashes stay index-aligned for the existing-file check.
      const namedTasks = metrocountPlan.tasks
        .map((item) => ({ name: item.fileName || item.file?.name, file: item.file, pendingFilenameConflict: item.pendingFilenameConflict }))
        .filter((t) => t.name);
      const fileNames = namedTasks.map((t) => t.name);
      const fileHashes = await sha256HexOfFiles(namedTasks.map((t) => t.file));
      const projectRef = projectId.trim() || undefined;

      // Two-layer local conflict detection — both must be checked because they
      // cover different scenarios:
      //
      // 1. pendingFilenameConflict: set when the user drops a file whose name
      //    matches an item *currently in the queue* (non-empty queue scenario).
      //
      // 2. lastMcUploadedNamesRef: persists the filenames from the most recent
      //    completed upload session. resetUploadSession() does NOT clear this
      //    ref, so it catches the most common case: re-uploading the same
      //    filename right after a successful upload (queue was cleared, so
      //    pendingFilenameConflict would always be false there).
      const localConflictNames = new Set(
        namedTasks
          .filter(
            (t) =>
              t.pendingFilenameConflict ||
              lastMcUploadedNamesRef.current.has(String(t.name).trim().toLowerCase())
          )
          .map((t) => String(t.name).trim().toLowerCase())
      );

      const data = await checkMetrocountExisting(fileNames, projectRef, requestId, fileHashes);
      const fromBackend = Array.isArray(data?.existing) ? data.existing : [];

      // Merge: start with backend results, then inject any local filename
      // conflicts that the backend did not return (e.g. file not yet in DB,
      // or source record not yet committed by the async worker).
      const existingByName = new Map(
        fromBackend.map((e) => [String(e.file_name).trim().toLowerCase(), e])
      );
      for (const name of localConflictNames) {
        if (!existingByName.has(name)) {
          // File has the same name as a recently uploaded or queued item but
          // the backend did not return a match — still show the modal so the
          // user is explicitly aware they are re-uploading the file.
          const displayName = namedTasks.find(
            (t) => String(t.name).trim().toLowerCase() === name
          )?.name ?? name;
          existingByName.set(name, {
            file_name: displayName,
            trans_id: "",
            created_at: null,
            changes_found: true,
          });
        }
      }

      const existing = [...existingByName.values()];
      if (existing.length > 0) {
        setLoading(false);
        setMetrocountExistingFiles(existing);
        setShowMetrocountExistingModal(true);
        return;
      }
      // Don't setLoading(false) here — _runUpload / uploadMetrocountQueue owns the loading state from here.
      await _runUpload();
    } catch (err) {
      setLoading(false);
      setUploadProgress(null);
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
    setMetrocountExistingFiles([]);
    setLoading(true);
    await _runUpload();
  };

  const _runUpload = async (reviewChoices = null) => {
    if (isMetrocountUpload) {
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
              const name = String(row.fileName || "").trim().toLowerCase();
              if (name) names.add(name);
            }
            for (const row of (next.uploaded || [])) {
              const name = String(row.filename || "").trim().toLowerCase();
              if (name) names.add(name);
            }
            lastMcUploadedNamesRef.current = names;
          }
          return next;
        });
      };
      await uploadMetrocountQueue({
        metrocountPlan,
        projectId,
        setLoading,
        setBannerAlert,
        setResult: setResultWithTracking,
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
        ? {
            plotTypeFn: btPlotTypeFn ?? dbPlotType,
            isLocationsListFn: isBtLocationsListPath,
            skipGcsOverwrite: BT_SKIP_GCS_OVERWRITE,
            gcsExistingPaths: BT_SKIP_GCS_OVERWRITE
              ? new Set((reviewChoices?.diff?.overwrites || []).map((e) => e.object_name))
              : new Set(),
          }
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
      } else if (
        uploaded.some((item) =>
          isBtUpload
            ? filterBtPlottableCsvUploads([item]).length > 0
            : dbPlotType(item.filename) === "csv"
        )
      ) {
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
        ? {
            plotTypeFn: btPlotTypeFn ?? dbPlotType,
            isLocationsListFn: isBtLocationsListPath,
            skipGcsOverwrite: BT_SKIP_GCS_OVERWRITE,
            gcsExistingPaths: BT_SKIP_GCS_OVERWRITE
              ? new Set((uploadReviewDiff?.overwrites || []).map((e) => e.object_name))
              : new Set(),
          }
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
  const canUpload = isMetrocountUpload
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
        !busy &&
        (!isBtUpload || (!projectIdMajorityMismatch?.hasMismatch && btFilePickValid));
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
    trjProgress: 0,
    trjDetection: { status: "idle", count: 0, totalCount: 0, folderCounts: [], invalidFiles: [], message: "", sourcePrefix: "" },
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
    btFilePickValid,
    filesMissingProjectCode,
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
    onToggleDbValidation,
    onCloseDbValidation,
    onRecheckDbValidation,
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
