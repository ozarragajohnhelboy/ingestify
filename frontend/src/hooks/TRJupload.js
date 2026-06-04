import { useEffect, useMemo, useRef, useState } from "react";
import { waitForCreatedBy } from "../api/ad.js";
import { browseGcs, searchTrjFolders } from "../api/gcs.js";
import { cancelTrjIngest, detectTrjFiles, ingestTrjToDatabase, validateTrjJobTransData } from "../api/upload.js";
import { newRequestId } from "../lib/executeResumableUpload.js";
import { friendlyTopLevelApiError } from "../lib/uploadErrors.js";
import { buildDestinationPrefix, isSafePathSegment, parseProjectInput } from "../lib/uploadClassification.js";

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

function extractProjectCodeFromTrjFolder(prefix) {
  const match = String(prefix || "").match(/(?:^|[^A-Za-z0-9])([A-Za-z0-9]{2}-[A-Za-z0-9]{6})(?=$|[^A-Za-z0-9])/);
  return match?.[1] || "";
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
  const [projectId, setProjectId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [loading, setLoading] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [trjJobId, setTrjJobId] = useState("");
  const trjRequestIdRef = useRef("");
  const [bannerAlert, setBannerAlert] = useState(null);
  const [result, setResult] = useState(null);
  const [trjProgress, setTrjProgress] = useState(0);
  const [trjDetection, setTrjDetection] = useState(EMPTY_TRJ_DETECTION);
  const [trjBrowsePrefix, setTrjBrowsePrefix] = useState(ROOT_PREFIX);
  const [trjBrowse, setTrjBrowse] = useState(EMPTY_TRJ_BROWSE);
  const [trjSourcePrefixes, setTrjSourcePrefixes] = useState([]);
  const [trjPendingFolderPrefixes, setTrjPendingFolderPrefixes] = useState([]);
  const [trjSearchTerm, setTrjSearchTerm] = useState("");
  const [dbValidationOpen, setDbValidationOpen] = useState(false);
  const [dbValidationLoading, setDbValidationLoading] = useState(false);
  const [dbValidationResult, setDbValidationResult] = useState(null);
  const [dbValidationError, setDbValidationError] = useState(null);
  const [dbValidationAck, setDbValidationAck] = useState({});
  const dbValidationGen = useRef(0);

  const projectPathSegments = useMemo(() => parseProjectInput(projectId), [projectId]);
  const destinationPrefix = useMemo(
    () => buildDestinationPrefix(projectPathSegments, locationId),
    [projectPathSegments, locationId]
  );
  const projectIdValid = Boolean(projectPathSegments);
  const locationIdValid = isSafePathSegment(locationId);
  const destinationReady = projectIdValid && locationIdValid;
  const trjSourceReady = trjSourcePrefixes.length > 0;
  const trjSourcePrefix = trjSourcePrefixes[0] || "";
  const trjFilesReady =
    trjDetection.status === "ready" &&
    trjDetection.count > 0 &&
    trjDetection.invalidFiles.length === 0;

  const trjBrowseCrumbs = useMemo(() => {
    const parts = trjBrowsePrefix.replace(/\\/g, "/").split("/").filter(Boolean);
    const crumbs = [{ label: "Bucket root", prefix: ROOT_PREFIX }];
    return crumbs.concat(parts.map((part, index) => ({
      label: part,
      prefix: `${parts.slice(0, index + 1).join("/")}/`,
    })));
  }, [trjBrowsePrefix]);
  const trjCurrentFolderPrefix = useMemo(
    () => trjBrowsePrefix.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, ""),
    [trjBrowsePrefix]
  );
  const trjCurrentFolderSelected = Boolean(
    trjSourcePrefixes.length === 1 && trjSourcePrefixes[0] === trjCurrentFolderPrefix
  );
  const trjFolderSelected = (prefix) => {
    const normalized = String(prefix || "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
    return trjSourcePrefixes.includes(normalized);
  };
  const trjFolderPending = (prefix) => {
    const normalized = String(prefix || "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
    return trjPendingFolderPrefixes.includes(normalized);
  };
  const trjSearchQuery = trjSearchTerm.trim().toLowerCase();
  const trjBrowseFolders = useMemo(() => {
    const folders = Array.isArray(trjBrowse.folders) ? trjBrowse.folders : [];
    if (!trjSearchQuery) return folders;
    return folders;
  }, [trjBrowse.folders, trjSearchQuery]);
  const trjFolderSummary = (prefix) => trjBrowse.folderSummary?.[prefix] || null;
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
    setDbValidationOpen(false);
    setDbValidationLoading(false);
    setDbValidationResult(null);
    setDbValidationError(null);
    setDbValidationAck({});
  };

  const resetUploadSession = () => {
    setBannerAlert(null);
    setResult(null);
    setTrjProgress(0);
    setCanceling(false);
    setTrjJobId("");
    trjRequestIdRef.current = "";
    resetDbValidation();
  };

  const resetTrjSelection = () => {
    setTrjSourcePrefixes([]);
    setTrjPendingFolderPrefixes([]);
    setTrjBrowsePrefix(ROOT_PREFIX);
    setTrjSearchTerm("");
    setTrjDetection(EMPTY_TRJ_DETECTION);
  };

  useEffect(() => {
    if (!isTrjUpload) return;

    const controller = new AbortController();
    setTrjBrowse((prev) => ({ ...prev, status: "loading", message: "Loading folders..." }));
    const request = trjSearchQuery
      ? searchTrjFolders(trjSearchQuery, controller.signal)
      : browseGcs(trjBrowsePrefix, controller.signal);
    request
      .then((data) => {
        const rawFolders = Array.isArray(data?.folders) ? data.folders : [];
        const folders = trjSearchQuery || trjBrowsePrefix
          ? rawFolders
          : rawFolders.filter((folder) => !isHiddenTrjRootFolder(folder));
        const objects = Array.isArray(data?.objects) ? data.objects : [];
        setTrjBrowse({
          status: "ready",
          folders,
          objects,
          folderSummary: data?.folder_trj_summary || {},
          message: folders.length
            ? ""
            : trjSearchQuery
              ? "No project folders found."
              : "No child folders found here.",
        });
      })
      .catch((err) => {
        if (err?.name === "CanceledError" || err?.code === "ERR_CANCELED") return;
        setTrjBrowse({
          status: "error",
          folders: [],
          objects: [],
          folderSummary: {},
          message: err?.message || "Could not browse GCS folders.",
        });
      });

    return () => controller.abort();
  }, [isTrjUpload, trjBrowsePrefix, trjSearchQuery]);

  useEffect(() => {
    if (!isTrjUpload || trjSourcePrefixes.length === 0) {
      setTrjDetection(EMPTY_TRJ_DETECTION);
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

  const onOpenTrjFolder = (prefix) => {
    const normalized = String(prefix || "").replace(/\\/g, "/").replace(/^\/+/, "");
    setTrjSearchTerm("");
    setTrjSourcePrefixes([]);
    setTrjPendingFolderPrefixes([]);
    setTrjDetection(EMPTY_TRJ_DETECTION);
    resetUploadSession();
    setTrjBrowsePrefix(normalized ? (normalized.endsWith("/") ? normalized : `${normalized}/`) : ROOT_PREFIX);
  };

  const onToggleTrjFolderPending = (prefix) => {
    const normalized = String(prefix || "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
    if (trjSourcePrefixes.length) {
      const next = trjSourcePrefixes.includes(normalized)
        ? trjSourcePrefixes.filter((item) => item !== normalized)
        : [...trjSourcePrefixes, normalized];
      setTrjSourcePrefixes([]);
      setTrjPendingFolderPrefixes(next);
      setProjectId("");
      setLocationId("");
      setTrjDetection(EMPTY_TRJ_DETECTION);
      resetUploadSession();
      return;
    }
    setTrjPendingFolderPrefixes((prev) =>
      prev.includes(normalized) ? prev.filter((item) => item !== normalized) : [...prev, normalized]
    );
  };

  const onConfirmTrjFolderSelection = () => {
    const selected = trjPendingFolderPrefixes.length
      ? trjPendingFolderPrefixes
      : [trjCurrentFolderPrefix].filter(Boolean);
    onSelectTrjFolders(selected);
  };

  const onSelectTrjFolders = (prefixes) => {
    const selected = [...new Set(
      (prefixes || [])
        .map((prefix) => String(prefix || "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, ""))
        .filter(Boolean)
    )];
    const projectCode = selected.length === 1 ? extractProjectCodeFromTrjFolder(selected[0] || "") : "";
    setTrjSearchTerm("");
    if (projectCode) setProjectId(projectCode);
    setTrjSourcePrefixes(selected);
    setTrjPendingFolderPrefixes([]);
    resetUploadSession();
  };

  const onSelectTrjFolder = (prefix) => onSelectTrjFolders([prefix]);

  const onClearSelection = () => {
    resetTrjSelection();
    resetUploadSession();
  };

  const runTrjDbValidation = async (runTransId = result?.ingest_summary?.run_trans_id || null) => {
    if (!projectId.trim() || !locationId.trim()) return;

    const gen = ++dbValidationGen.current;
    setDbValidationLoading(true);
    setDbValidationError(null);
    setDbValidationAck({});
    const requestId = newRequestId();
    try {
      const data = await validateTrjJobTransData(
        {
          project_id: projectId.trim(),
          location_id: locationId.trim(),
          run_trans_id: runTransId,
        },
        requestId
      );
      if (gen !== dbValidationGen.current) return;
      setDbValidationResult(data);
    } catch (err) {
      if (gen !== dbValidationGen.current) return;
      setDbValidationResult(null);
      setDbValidationError(friendlyTopLevelApiError(err, requestId));
    } finally {
      if (gen === dbValidationGen.current) setDbValidationLoading(false);
    }
  };

  const onToggleDbValidation = () => {
    const next = !dbValidationOpen;
    setDbValidationOpen(next);
    if (next && !dbValidationLoading) void runTrjDbValidation();
  };

  const onCloseDbValidation = () => setDbValidationOpen(false);

  const onRecheckDbValidation = () => {
    if (!dbValidationLoading) void runTrjDbValidation();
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

  const onUpload = async () => {
    await waitForCreatedBy();
    if (!destinationReady || !trjSourceReady || !trjFilesReady || loading) return;

    const requestId = newRequestId();
    trjRequestIdRef.current = requestId;
    setLoading(true);
    setCanceling(false);
    setTrjJobId("");
    setBannerAlert(null);
    setResult(null);
    setTrjProgress(0);

    try {
      const data = await ingestTrjToDatabase(
        {
          project_id: projectId.trim(),
          location_id: locationId.trim(),
          source_prefix: trjSourcePrefixes[0],
          source_prefixes: trjSourcePrefixes,
          onAccepted: (jobId) => setTrjJobId(jobId || ""),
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
      void runTrjDbValidation(data.run_trans_id || null);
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
      setCanceling(false);
    }
  };

  const onCancelUpload = async () => {
    if (!trjJobId || canceling) return;
    setCanceling(true);
    try {
      const status = await cancelTrjIngest(trjJobId, trjRequestIdRef.current || newRequestId());
      const nextStatus = String(status?.status || "").toLowerCase();
      if (nextStatus === "completed") {
        setCanceling(false);
        setBannerAlert(null);
        return;
      }
      if (nextStatus === "failed") {
        setCanceling(false);
        setBannerAlert({
          summary: status?.error || "TRJ ingest finished with an error before cancellation could be applied.",
          technical: `Job id: ${trjJobId}`,
        });
        return;
      }
      setBannerAlert({
        summary: "Cancel requested. Waiting for the worker to stop safely.",
        technical: `Job id: ${trjJobId}`,
      });
    } catch (err) {
      setCanceling(false);
      setBannerAlert({
        summary: "Could not reach the backend to cancel. The TRJ job may still be running.",
        technical: err?.message || `Job id: ${trjJobId}`,
      });
    }
  };

  const canUpload = destinationReady && trjSourceReady && trjFilesReady && !loading;
  const hasActiveSession =
    loading ||
    dbValidationLoading ||
    Boolean(projectId.trim() || locationId.trim() || trjSourcePrefixes.length || result) ||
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
    trjJobId,
    trjDetection,
    trjFilesReady,
    trjSourceReady,
    trjBrowse,
    trjBrowsePrefix,
    trjBrowseCrumbs,
    trjSearchTerm,
    setTrjSearchTerm,
    trjBrowseFolders,
    trjBrowseMessage,
    trjSourcePrefix,
    trjSourcePrefixes,
    trjCurrentFolderSelected,
    trjPendingFolderPrefixes,
    trjFolderLabel,
    trjFolderSelected,
    trjFolderPending,
    trjFolderSummary,
    onOpenTrjFolder,
    onSelectTrjFolder,
    onToggleTrjFolderPending,
    onConfirmTrjFolderSelection,
    projectId,
    setProjectId,
    locationId,
    setLocationId,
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
    folderLabel: "",
    fileItems: [],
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
    folderSummary: null,
    generatedPlan: { uploadItems: [], totalClassified: 0, byFolder: [] },
    generatedPlanReady: false,
    btFolderValid: true,
    btFolderValidation: { ok: true, summary: null },
    projectIdMajorityMismatch: null,
    postUploadMinimalUi: false,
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
    onRetryFailed: () => {},
    result,
    uploadedByExtension: [],
    retryQueue: [],
  };
}
