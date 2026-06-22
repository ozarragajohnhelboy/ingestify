import { useEffect, useMemo, useRef, useState } from "react";
import { browseGcs, searchTrjFolders } from "../api/gcs.js";
import {
  abandonTrjIngestForRetry,
  cancelTrjIngest,
  cancelTrjIngestOnPageClose,
  detectTrjFiles,
  ingestTrjToDatabase,
  validateTrjJobTransData,
} from "../api/upload.js";
import { newRequestId } from "../lib/executeResumableUpload.js";
import { friendlyTopLevelApiError } from "../lib/uploadErrors.js";
import { buildDestinationPrefix, isDecimalLocationIdInput, parseProjectInput } from "../lib/uploadClassification.js";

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

function browserOnline() {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

async function probeAppConnection(timeoutMs = 2500) {
  if (typeof fetch !== "function") return browserOnline();

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller
    ? window.setTimeout(() => controller.abort(), Math.max(250, timeoutMs))
    : null;

  try {
    const headers = {};
    const token = typeof sessionStorage !== "undefined" ? sessionStorage.getItem("bt_jwt") : "";
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`/api/trj-ingest/connectivity?trj_probe=${Date.now()}`, {
      method: "GET",
      headers,
      cache: "no-store",
      credentials: "same-origin",
      signal: controller?.signal,
    });
    return response.ok;
  } catch {
    return false;
  } finally {
    if (timer) window.clearTimeout(timer);
  }
}

function isTrjConnectionDropError(err) {
  const msg = String(err?.message || "").toLowerCase();
  const code = String(err?.code || "").toUpperCase();
  return (
    code === "JOB_CONNECTION_LOST" ||
    code === "NETWORK_CONNECTION_LOST" ||
    code === "ERR_NETWORK" ||
    msg.includes("internet connection lost") ||
    msg.includes("network error") ||
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("load failed") ||
    !browserOnline()
  );
}

function isTrjMissingJobError(err) {
  return String(err?.code || "").toUpperCase() === "JOB_NOT_FOUND";
}

function isTrjRetryableInterruptionError(err) {
  return isTrjConnectionDropError(err) || isTrjMissingJobError(err);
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
  const [trjOnline, setTrjOnline] = useState(browserOnline);
  const [trjConnectionOk, setTrjConnectionOk] = useState(true);
  const [trjRetryContext, setTrjRetryContext] = useState(null);
  const trjRequestIdRef = useRef("");
  const trjJobIdRef = useRef("");
  const trjProcessingRef = useRef(false);
  const trjWaitGenerationRef = useRef(0);
  const trjProbeRunningRef = useRef(false);
  const trjProbeFailuresRef = useRef(0);
  const trjCancelOnCloseSentRef = useRef(false);
  // Aborts the background poll loop of a superseded/abandoned run so orphaned
  // waits don't keep hitting the backend for up to an hour after a drop.
  const trjWaitAbortRef = useRef(null);
  // True once a connection drop has been detected, so the probe loop only shows
  // the "connection restored" message after an actual disconnect (not for the
  // job-not-found case, where the connection was never lost).
  const trjWasDisconnectedRef = useRef(false);
  const [bannerAlert, setBannerAlert] = useState(null);
  const [result, setResult] = useState(null);
  const [trjProgress, setTrjProgress] = useState(0);
  const [trjStatusLabel, setTrjStatusLabel] = useState("");
  const [trjDetection, setTrjDetection] = useState(EMPTY_TRJ_DETECTION);
  const [trjBrowsePrefix, setTrjBrowsePrefix] = useState(ROOT_PREFIX);
  const [trjBrowse, setTrjBrowse] = useState(EMPTY_TRJ_BROWSE);
  const [trjSourcePrefixes, setTrjSourcePrefixes] = useState([]);
  const [trjPendingFolderPrefixes, setTrjPendingFolderPrefixes] = useState([]);
  const [trjSearchTerm, setTrjSearchTerm] = useState("");
  const trjFolderSummaryControllers = useRef(new Map());
  const trjFolderDetectionCache = useRef(new Map());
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
  const locationIdValid = isDecimalLocationIdInput(locationId);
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
  const normalizeTrjPrefix = (prefix) =>
    String(prefix || "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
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
      folderCounts: selected.map((prefix, index) => ({
        folder: trjFolderLabel(prefix),
        trj_file_count: Number(cached[index]?.trj_file_count || 0),
      })),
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
    setDbValidationOpen(false);
    setDbValidationLoading(false);
    setDbValidationResult(null);
    setDbValidationError(null);
    setDbValidationAck({});
  };

  const abortTrjWait = () => {
    if (trjWaitAbortRef.current) {
      trjWaitAbortRef.current.abort();
      trjWaitAbortRef.current = null;
    }
  };

  const resetUploadSession = () => {
    abortTrjWait();
    setBannerAlert(null);
    setResult(null);
    setTrjRetryContext(null);
    setTrjConnectionOk(true);
    trjProbeFailuresRef.current = 0;
    trjWasDisconnectedRef.current = false;
    setTrjProgress(0);
    setTrjStatusLabel("");
    setCanceling(false);
    setTrjJobId("");
    trjJobIdRef.current = "";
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
    setTrjBrowsePrefix(ROOT_PREFIX);
    setTrjSearchTerm("");
    setTrjDetection(EMPTY_TRJ_DETECTION);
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
    const request = trjSearchQuery
      ? searchTrjFolders(trjSearchQuery, trjBrowsePrefix, controller.signal)
      : browseGcs(trjBrowsePrefix, controller.signal, false);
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
          folderSummary: {},
          folderSummaryLoading: {},
          folderSummaryError: {},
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
          folderSummaryLoading: {},
          folderSummaryError: {},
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
    if (!isTrjUpload) return undefined;
    const syncOnline = () => setTrjOnline(browserOnline());
    syncOnline();
    window.addEventListener("online", syncOnline);
    window.addEventListener("offline", syncOnline);
    // The online/offline events cover most transitions; the short poll is only a
    // safety net for the active run (some browsers fire those events late), so
    // it's scoped to loading instead of running app-wide for the whole session.
    const timer = loading ? window.setInterval(syncOnline, 500) : null;
    return () => {
      if (timer) window.clearInterval(timer);
      window.removeEventListener("online", syncOnline);
      window.removeEventListener("offline", syncOnline);
    };
  }, [isTrjUpload, loading]);

  useEffect(() => {
    if (isTrjUpload && loading && !trjOnline) {
      setTrjStatusLabel("Network connection lost. Retry once the connection is restored.");
    }
  }, [isTrjUpload, loading, trjOnline]);

  useEffect(() => {
    const cancelActiveTrjJob = () => {
      if (!trjProcessingRef.current || trjCancelOnCloseSentRef.current) return;
      const jobId = trjJobIdRef.current;
      if (!jobId) return;
      trjCancelOnCloseSentRef.current = true;
      cancelTrjIngestOnPageClose(jobId, trjRequestIdRef.current || newRequestId());
    };

    window.addEventListener("pagehide", cancelActiveTrjJob);
    window.addEventListener("beforeunload", cancelActiveTrjJob);
    return () => {
      window.removeEventListener("pagehide", cancelActiveTrjJob);
      window.removeEventListener("beforeunload", cancelActiveTrjJob);
    };
  }, []);

  const onOpenTrjFolder = (prefix) => {
    const normalized = String(prefix || "").replace(/\\/g, "/").replace(/^\/+/, "");
    for (const controller of trjFolderSummaryControllers.current.values()) controller.abort();
    trjFolderSummaryControllers.current.clear();
    trjFolderDetectionCache.current.clear();
    setTrjSearchTerm("");
    setTrjSourcePrefixes([]);
    setTrjPendingFolderPrefixes([]);
    setTrjDetection(EMPTY_TRJ_DETECTION);
    resetUploadSession();
    setTrjBrowsePrefix(normalized ? (normalized.endsWith("/") ? normalized : `${normalized}/`) : ROOT_PREFIX);
  };

  const onToggleTrjFolderPending = (prefix) => {
    const normalized = normalizeTrjPrefix(prefix);
    if (trjSourcePrefixes.length) {
      const wasSelected = trjSourcePrefixes.includes(normalized);
      const next = wasSelected
        ? trjSourcePrefixes.filter((item) => item !== normalized)
        : [...trjSourcePrefixes, normalized];
      setTrjSourcePrefixes([]);
      setTrjPendingFolderPrefixes(next);
      if (wasSelected) clearTrjFolderSummary(normalized);
      else countTrjFolderSummary(normalized);
      setProjectId("");
      setLocationId("");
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

  const onConfirmTrjFolderSelection = () => {
    if (trjSourcePrefixes.length) {
      setTrjSourcePrefixes([]);
      setTrjPendingFolderPrefixes([]);
      setProjectId("");
      setLocationId("");
      setTrjDetection(EMPTY_TRJ_DETECTION);
      resetUploadSession();
      return;
    }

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

  const handleTrjProgressStatus = (status) => {
    const p = status?.progress || {};
    const stage = String(p.stage || "");
    if (stage === "preparing") {
      setTrjStatusLabel(p.message || "Preparing...");
    } else if (stage === "processing") {
      const total = Number(p.total_files || 0);
      const processed = Number(p.processed_files || 0);
      setTrjStatusLabel(
        total > 0
          ? `Processing ${processed.toLocaleString()} / ${total.toLocaleString()} files...`
          : "Finding TRJ files..."
      );
    } else if (stage === "completed") {
      setTrjStatusLabel("Finishing up...");
    }
    const percent = Number(p.percent);
    if (Number.isFinite(percent)) {
      setTrjProgress(Math.min(99, Math.max(0, percent)));
    }
  };

  const handleTrjIngestSuccess = async (data) => {
    setTrjRetryContext(null);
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
      const failedBanner = await buildFailedJobsBanner("trj_ingest", { projectId: projectId.trim() });
      if (failedBanner) setBannerAlert(failedBanner);
    } catch {
      // Best-effort failed-job sweep.
    }
  };

  const handleTrjNetworkFailure = (err, requestId, jobId = "") => {
    const acceptedJobId = jobId || err?.jobId || trjJobIdRef.current || "";
    const missingJob = isTrjMissingJobError(err);
    // Distinguish "the browser has no internet" from "the browser is online but
    // the upload service can't be reached", so the prompt names the real problem.
    const offline = !missingJob && !browserOnline();
    if (!missingJob) trjWasDisconnectedRef.current = true;
    setTrjConnectionOk(missingJob);
    setTrjRetryContext({
      requestId,
      jobId: acceptedJobId,
      requestPayload: {
        project_id: projectId.trim(),
        location_id: locationId.trim(),
        source_prefix: trjSourcePrefixes[0],
        source_prefixes: [...trjSourcePrefixes],
      },
      message:
        err?.message ||
        (offline
          ? "No internet connection while waiting for TRJ processing."
          : "Connection to the upload service was interrupted while waiting for TRJ processing."),
    });
    setTrjStatusLabel(
      missingJob
        ? "Previous TRJ run is no longer available. Retry starts a new process."
        : offline
          ? "No internet connection. Retry once you're back online."
          : "Upload service connection interrupted. Retry once the connection is restored."
    );
    setBannerAlert({
      summary: missingJob
        ? "The previous TRJ run is no longer available. Please retry to start a new process from zero."
        : offline
          ? "No internet connection. Please reconnect to the internet, then press Retry."
          : "Connection to the upload service was interrupted. Please retry once the connection is restored.",
      technical: [
        acceptedJobId ? `Job id: ${acceptedJobId}` : null,
        `Request id: ${requestId}`,
      ].filter(Boolean).join("\n"),
    });
  };

  useEffect(() => {
    if (!isTrjUpload || !loading || trjOnline || trjRetryContext) return;
    const err = new Error("No internet connection.");
    err.code = "JOB_CONNECTION_LOST";
    trjWaitGenerationRef.current += 1;
    abortTrjWait();
    handleTrjNetworkFailure(
      err,
      trjRequestIdRef.current || newRequestId(),
      trjJobIdRef.current || trjJobId
    );
    trjProcessingRef.current = false;
    setLoading(false);
    setCanceling(false);
  }, [isTrjUpload, loading, trjOnline, trjRetryContext, trjJobId, projectId, locationId, trjSourcePrefixes]);

  useEffect(() => {
    if (!isTrjUpload || (!loading && !trjRetryContext)) return undefined;
    let stopped = false;

    const runProbe = async () => {
      if (trjProbeRunningRef.current) return;
      trjProbeRunningRef.current = true;
      const ok = await probeAppConnection(2500);
      trjProbeRunningRef.current = false;
      if (stopped) return;

      setTrjConnectionOk(ok);
      if (ok) {
        trjProbeFailuresRef.current = 0;
        // Only announce recovery if we had actually dropped — for the
        // job-not-found case the connection was never lost, so leave its prompt
        // and status label untouched.
        if (trjRetryContext && trjWasDisconnectedRef.current) {
          setTrjStatusLabel("Connection restored. Press Retry to start a new TRJ process from zero.");
          setBannerAlert((prev) => {
            const summary = String(prev?.summary || "");
            return summary.includes("Connection to the upload service") ||
              summary.includes("Network connection") ||
              summary.includes("No internet connection")
              ? null
              : prev;
          });
        }
        trjWasDisconnectedRef.current = false;
      } else {
        trjProbeFailuresRef.current += 1;
      }
      if (ok || trjRetryContext || !loading) return;
      if (trjProbeFailuresRef.current < 2 && browserOnline()) return;

      const err = new Error("No connection to the upload service.");
      err.code = "JOB_CONNECTION_LOST";
      trjWaitGenerationRef.current += 1;
      abortTrjWait();
      handleTrjNetworkFailure(
        err,
        trjRequestIdRef.current || newRequestId(),
        trjJobIdRef.current || trjJobId
      );
      trjProcessingRef.current = false;
      setLoading(false);
      setCanceling(false);
    };

    void runProbe();
    const timer = window.setInterval(runProbe, 1000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [isTrjUpload, loading, trjRetryContext, trjJobId, projectId, locationId, trjSourcePrefixes]);

  const onUpload = async (options = {}) => {
    const forceRetry = Boolean(options?.forceRetry);
    const requestPayload = options?.requestPayload || {
      project_id: projectId.trim(),
      location_id: locationId.trim(),
      source_prefix: trjSourcePrefixes[0],
      source_prefixes: trjSourcePrefixes,
    };
    if (!destinationReady || !trjSourceReady || !trjFilesReady || (!forceRetry && (loading || trjRetryContext))) return;

    const waitGeneration = ++trjWaitGenerationRef.current;
    const requestId = newRequestId();
    trjRequestIdRef.current = requestId;
    trjProcessingRef.current = true;
    trjCancelOnCloseSentRef.current = false;
    trjJobIdRef.current = "";
    // Stop any previous (now superseded) wait so it can't keep polling for an
    // hour, then start a fresh abort scope for this run.
    abortTrjWait();
    const waitController = new AbortController();
    trjWaitAbortRef.current = waitController;
    setLoading(true);
    setCanceling(false);
    setTrjJobId("");
    setBannerAlert(null);
    setResult(null);
    setTrjRetryContext(null);
    setTrjConnectionOk(true);
    trjProbeFailuresRef.current = 0;
    trjWasDisconnectedRef.current = false;
    setTrjProgress(0);
    setTrjStatusLabel(forceRetry ? "Retrying..." : "Starting...");

    try {
      const data = await ingestTrjToDatabase(
        {
          ...requestPayload,
          // An explicit retry must abandon any in-flight run sharing this
          // idempotency key and start a brand new transaction from zero, even
          // when the old job id was never received by the client.
          force_new: forceRetry,
          onAccepted: (jobId) => {
            // Ignore a late accept from a superseded run so its job id can't
            // clobber the current one.
            if (waitGeneration !== trjWaitGenerationRef.current) return;
            const nextJobId = jobId || "";
            trjJobIdRef.current = nextJobId;
            setTrjJobId(nextJobId);
          },
        },
        requestId,
        (status) => {
          // A previous/abandoned job keeps polling resiliently; drop its stale
          // progress so it can't repaint the bar after a retry reset it to 0.
          if (waitGeneration !== trjWaitGenerationRef.current) return;
          handleTrjProgressStatus(status);
        },
        waitController.signal
      );

      if (waitGeneration !== trjWaitGenerationRef.current) return;
      await handleTrjIngestSuccess(data);
    } catch (err) {
      if (waitGeneration !== trjWaitGenerationRef.current) return;
      // This run was superseded/aborted on purpose — drop it quietly.
      if (err?.code === "JOB_WAIT_ABORTED") return;
      if (isTrjRetryableInterruptionError(err)) {
        handleTrjNetworkFailure(err, requestId);
        return;
      }
      setTrjRetryContext(null);
      setTrjProgress(0);
      setBannerAlert({
        summary: err?.message || "TRJ ingest failed.",
        technical: `Request id: ${requestId}`,
      });
    } finally {
      if (waitGeneration === trjWaitGenerationRef.current) {
        trjProcessingRef.current = false;
        setLoading(false);
        setCanceling(false);
      }
    }
  };

  const onRetryTrjUpload = async () => {
    if (!trjRetryContext || loading) return;
    const retryContext = trjRetryContext;
    const oldJobId = retryContext.jobId || trjJobIdRef.current || trjJobId;
    const connectionOk = await probeAppConnection(2500);
    setTrjConnectionOk(connectionOk);
    setTrjOnline(browserOnline());
    if (!connectionOk) {
      trjWasDisconnectedRef.current = true;
      setBannerAlert({
        summary: browserOnline()
          ? "Connection to the upload service was interrupted. Please retry once the connection is restored."
          : "No internet connection. Please reconnect to the internet, then press Retry.",
        technical: oldJobId ? `Job id: ${oldJobId}` : "",
      });
      return;
    }

    trjWaitGenerationRef.current += 1;
    const requestId = newRequestId();
    setLoading(true);
    setCanceling(false);
    try {
      if (oldJobId) {
        setTrjStatusLabel("Stopping previous run...");
        await abandonTrjIngestForRetry(oldJobId, requestId);
      }
      setTrjConnectionOk(true);
      await onUpload({ forceRetry: true, requestPayload: retryContext.requestPayload });
    } catch (err) {
      if (isTrjConnectionDropError(err)) {
        handleTrjNetworkFailure(err, requestId, oldJobId);
        trjProcessingRef.current = false;
        setLoading(false);
        setCanceling(false);
        return;
      }
      if (isTrjMissingJobError(err)) {
        handleTrjNetworkFailure(err, requestId);
        trjProcessingRef.current = false;
        setLoading(false);
        setCanceling(false);
        return;
      }
      setTrjProgress(0);
      setBannerAlert({
        summary: err?.message || "Could not prepare TRJ retry.",
        technical: `Request id: ${requestId}`,
      });
      setLoading(false);
      setCanceling(false);
    }
  };

  const onCancelUpload = async () => {
    const jobId = trjJobIdRef.current || trjJobId;
    if (!jobId || canceling) return;
    trjCancelOnCloseSentRef.current = true;
    setCanceling(true);
    try {
      const status = await cancelTrjIngest(jobId, trjRequestIdRef.current || newRequestId());
      const nextStatus = String(status?.status || "").toLowerCase();
      if (nextStatus === "completed") {
        trjProcessingRef.current = false;
        setCanceling(false);
        setBannerAlert(null);
        return;
      }
      if (nextStatus === "failed") {
        trjProcessingRef.current = false;
        setCanceling(false);
        setBannerAlert({
          summary: status?.error || "TRJ ingest finished with an error before cancellation could be applied.",
          technical: `Job id: ${jobId}`,
        });
        return;
      }
      setBannerAlert({
        summary: "Cancel requested. Waiting for the worker to stop safely.",
        technical: `Job id: ${jobId}`,
      });
    } catch (err) {
      trjCancelOnCloseSentRef.current = false;
      setCanceling(false);
      setBannerAlert({
        summary: "Could not reach the backend to cancel. The TRJ job may still be running.",
        technical: err?.message || `Job id: ${jobId}`,
      });
    }
  };

  const trjRetryVisible = Boolean(trjRetryContext);
  const canRetryTrjUpload = trjRetryVisible && trjConnectionOk && !loading;
  const canUpload = destinationReady && trjSourceReady && trjFilesReady && !loading && !trjRetryVisible;
  const hasActiveSession =
    loading ||
    dbValidationLoading ||
    Boolean(projectId.trim() || locationId.trim() || trjSourcePrefixes.length || result || trjRetryContext) ||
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
    trjJobId,
    trjOnline,
    trjConnectionOk,
    trjRetryVisible,
    canRetryTrjUpload,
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
    trjFolderSummaryLoading,
    trjFolderSummaryError,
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
    onRetryTrjUpload,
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
