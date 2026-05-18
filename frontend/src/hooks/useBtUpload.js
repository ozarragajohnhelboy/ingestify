import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { processMetrocountTxt } from "../api/metrocount.js";
import { fetchUploadLimits, ingestTrjToDatabase } from "../api/upload.js";
import {
  collectFilesFromDirectoryHandle,
  collectFilesFromDropDirectory,
  computeFolderSelectionSummary,
} from "../lib/folderPicker.js";
import { executeResumableUpload, newRequestId } from "../lib/executeResumableUpload.js";
import {
  buildDestinationPrefix,
  buildGeneratedUploadPlan,
  getBaseName,
  getExtension,
  isSafePathSegment,
  parseProjectInput,
  summarizeUploadedByExtension,
} from "../lib/uploadClassification.js";
import { getUploadTheme } from "../lib/uploadTheme.js";
import { UPLOAD_TABS } from "../lib/uploadConstants.js";
import { friendlyTopLevelApiError } from "../lib/uploadErrors.js";

function metrocountFileKey(file) {
  return `${file.name}::${file.size}::${file.lastModified}`;
}

async function detectMetrocountKind(file) {
  try {
    const head = await file.slice(0, 65536).text();
    const lines = head
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 20);
    if (!lines.length) return "unknown";
    if (lines.some((l) => l.startsWith("*BEGIN"))) return "class";
    if (lines.some((l) => /^\d{6}\s+\d{4}\s+[12]\s+/.test(l))) return "class";
    const text = lines.join("\n").toLowerCase();
    if (text.includes("event list report") || text.includes("column legend:")) return "volume";
    return "unknown";
  } catch {
    return "unknown";
  }
}

export function kindBadgeLabel(kind) {
  if (kind === "class") return "CLASS";
  if (kind === "volume") return "VOLUME";
  return "PENDING";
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
  const [postUploadMinimalUi, setPostUploadMinimalUi] = useState(false);

  const folderInputRef = useRef(null);
  const [folderDragActive, setFolderDragActive] = useState(false);

  const supportsDirectoryPicker =
    typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";

  useLayoutEffect(() => {
    const el = folderInputRef.current;
    if (!el) return;
    if (activeUploadTab === "metrocount") {
      el.removeAttribute("webkitdirectory");
      el.removeAttribute("directory");
      el.setAttribute("multiple", "");
      el.setAttribute("accept", ".txt,text/plain");
      return;
    }
    el.setAttribute("webkitdirectory", "");
    el.setAttribute("directory", "");
    el.setAttribute("multiple", "");
    el.removeAttribute("accept");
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

  useEffect(() => {
    if (!isTrjUpload || !loading) return;

    setTrjProgress(0);
    const timer = window.setInterval(() => {
      setTrjProgress((prev) => {
        if (prev >= 95) return prev;
        if (prev < 40) return prev + 4;
        if (prev < 70) return prev + 2;
        return prev + 1;
      });
    }, 200);

    return () => window.clearInterval(timer);
  }, [isTrjUpload, loading]);

  const folderSummary = useMemo(() => computeFolderSelectionSummary(fileItems), [fileItems]);
  const generatedPlan = useMemo(() => buildGeneratedUploadPlan(fileItems), [fileItems]);
  const metrocountPlan = useMemo(() => {
    const skipped = [];
    const tasks = [];
    const seen = new Set();
    for (const item of fileItems) {
      const fileName = getBaseName(item.relativePath);
      const ext = getExtension(fileName);
      if (ext !== ".txt") {
        skipped.push(`${fileName}: only .txt files are accepted for MetroCount DB processing`);
        continue;
      }
      const key = fileName.toLowerCase();
      if (seen.has(key)) {
        skipped.push(`${fileName}: duplicate filename`);
        continue;
      }
      seen.add(key);
      tasks.push({ ...item, fileName, predictedKind: item.mcKind || "unknown" });
    }
    return { tasks, skipped };
  }, [fileItems]);
  const projectPathSegments = useMemo(() => parseProjectInput(projectId), [projectId]);
  const destinationPrefix = useMemo(
    () => buildDestinationPrefix(projectPathSegments, locationId),
    [projectPathSegments, locationId]
  );
  const projectIdValid = Boolean(projectPathSegments);
  const locationIdValid = isSafePathSegment(locationId);
  const destinationReady = projectIdValid && locationIdValid;
  const generatedPlanReady = isMetrocountUpload ? metrocountPlan.tasks.length > 0 : generatedPlan.totalClassified > 0;

  const uploadedTypeRows = useMemo(
    () => summarizeUploadedByExtension(result?.uploaded),
    [result?.uploaded]
  );

  const inputCls = `w-full rounded-lg border px-3.5 py-2.5 text-sm transition-all duration-150 focus:outline-none focus:ring-2 ${theme.input} ${theme.inputFocus}`;
  const labelCls = `block text-xs font-semibold uppercase tracking-wider mb-1.5 ${theme.textMuted}`;

  const resetUploadSession = () => {
    setBannerAlert(null);
    setResult(null);
    setRetryQueue([]);
    setClientHint("");
    setUploadProgress(null);
  };

  const onSwitchUploadTab = (tabId) => {
    if (tabId === activeUploadTab) return;
    setActiveUploadTab(tabId);
    setFolderLabel("");
    setFileItems([]);
    setPostUploadMinimalUi(false);
    resetUploadSession();
    if (tabId === "metrocount") {
      setProjectId("");
      setLocationId("");
    }
  };

  const applyPickedItems = (items, rootName) => {
    setFolderLabel(rootName);
    setFileItems(items);
    setPostUploadMinimalUi(false);
    setRetryQueue([]);
    if (!items.length) {
      setClientHint("No files found in this folder.");
      return;
    }
    setClientHint("");
  };

  const appendMetrocountItems = async (incomingFiles) => {
    const txtOnly = incomingFiles.filter((file) => getExtension(file.name) === ".txt");
    if (!txtOnly.length) {
      setBannerAlert({ summary: "MetroCount accepts .txt files only." });
      return;
    }
    const seen = new Set(fileItems.map((item) => metrocountFileKey(item.file)));
    const dedupedIncoming = [];
    for (const file of txtOnly) {
      const key = metrocountFileKey(file);
      if (seen.has(key)) continue;
      seen.add(key);
      dedupedIncoming.push({ file, relativePath: file.name, mcKind: await detectMetrocountKind(file) });
    }
    if (!dedupedIncoming.length) {
      setBannerAlert({ summary: "All selected files are already in queue." });
      return;
    }
    const next = [...fileItems, ...dedupedIncoming];
    setFileItems(next);
    setFolderLabel(`${next.length} MetroCount file(s)`);
    setPostUploadMinimalUi(false);
    setRetryQueue([]);
    setClientHint("");
  };

  const removeMetrocountQueueItem = (itemKey) => {
    const next = fileItems.filter((item) => metrocountFileKey(item.file) !== itemKey);
    setFileItems(next);
    setFolderLabel(next.length ? `${next.length} MetroCount file(s)` : "");
    setPostUploadMinimalUi(false);
  };

  const clearMetrocountQueue = () => {
    setFileItems([]);
    setFolderLabel("");
    setPostUploadMinimalUi(false);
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
      const txtOnly = list.filter((file) => getExtension(file.name) === ".txt");
      const ignored = list.length - txtOnly.length;
      if (ignored > 0) {
        setBannerAlert({ summary: `${ignored} non-TXT file(s) were ignored.` });
      }
      await appendMetrocountItems(txtOnly);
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
        setBannerAlert({ summary: "Drop .txt files here." });
        return;
      }
      const txtOnly = droppedFiles.filter((file) => getExtension(file.name) === ".txt");
      if (!txtOnly.length) {
        setBannerAlert({ summary: "MetroCount accepts .txt files only." });
        return;
      }
      const ignored = droppedFiles.length - txtOnly.length;
      if (ignored > 0) {
        setBannerAlert({ summary: `${ignored} non-TXT file(s) were ignored.` });
      }
      await appendMetrocountItems(txtOnly);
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

  const onUpload = async () => {
    if (isTrjUpload) {
      if (!destinationReady || !destinationPrefix) return;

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
          requestId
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
      if (!metrocountPlan.tasks.length || loading) return;

      const requestId = newRequestId();
      setLoading(true);
      setBannerAlert(null);
      setResult(null);
      setRetryQueue([]);
      setUploadProgress(null);

      const txtItems = metrocountPlan.tasks;
      const skipped = [...metrocountPlan.skipped];
      const totalBytes = txtItems.reduce((acc, item) => acc + item.file.size, 0);
      let doneBytes = 0;
      setUploadProgress(totalBytes > 0 ? { done: 0, total: totalBytes } : null);

      try {
        const uploaded = [];
        const errorItems = [];
        const dbRows = [];
        const projectRef = projectId.trim() || undefined;

        for (const item of txtItems) {
          try {
            const data = await processMetrocountTxt(item.file, projectRef, requestId);
            uploaded.push({
              filename: item.fileName || item.file.name,
              gcs_path: data.source_trans_id || data.existing_trans_id || data.run_trans_id || "",
              size_bytes: item.file.size,
            });
            dbRows.push({
              fileName: item.fileName || item.file.name,
              kind: data.kind,
              db_saved: data.db_saved,
              duplicate_skipped: data.duplicate_skipped,
              inserted_count: data.inserted_count,
              run_trans_id: data.run_trans_id,
              source_trans_id: data.source_trans_id,
              existing_trans_id: data.existing_trans_id,
            });
          } catch (err) {
            const { summary, technical } = friendlyTopLevelApiError(err, requestId);
            errorItems.push({ path: item.fileName || item.file.name, summary, technical });
          } finally {
            doneBytes += item.file.size;
            setUploadProgress(totalBytes > 0 ? { done: doneBytes, total: totalBytes } : null);
          }
        }

        setResult({
          uploaded,
          skipped,
          errorItems,
          dbRows,
          total_files: txtItems.length,
          bucket: "database",
        });
        setRetryQueue([]);
        if (uploaded.length > 0 || dbRows.length > 0) {
          setPostUploadMinimalUi(true);
          setFileItems([]);
          setFolderLabel("");
        }
      } catch (err) {
        const { summary, technical } = friendlyTopLevelApiError(err, requestId);
        setBannerAlert({ summary, technical });
      } finally {
        setLoading(false);
        setUploadProgress(null);
      }
      return;
    }

    if (!fileItems.length || !destinationReady || !generatedPlanReady || !destinationPrefix) return;

    const requestId = newRequestId();
    setLoading(true);
    setBannerAlert(null);
    setResult(null);
    setRetryQueue([]);
    setUploadProgress(null);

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
      const tasks = [];
      for (const row of generatedPlan.uploadItems) {
        if (row.file.size > refreshedMaxFile) {
          skipped.push(`${row.generatedPath}: exceeds per-file limit (${limits.max_file_mb} MB)`);
          continue;
        }
        tasks.push(row);
      }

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

      const { uploaded, errorItems, failedRows } = await executeResumableUpload(
        tasks,
        limits,
        requestId,
        destinationPrefix,
        setUploadProgress
      );

      setResult({
        uploaded,
        skipped,
        errorItems,
        total_files: generatedPlan.uploadItems.length,
        bucket: limits.bucket || bucketName,
      });

      setRetryQueue(failedRows);
      if (uploaded.length > 0) setPostUploadMinimalUi(true);
    } catch (err) {
      const { summary, technical } = friendlyTopLevelApiError(err, requestId);
      setBannerAlert({ summary, technical });
    } finally {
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

      const { uploaded: newOk, errorItems: newErr, failedRows } = await executeResumableUpload(
        retried,
        limits,
        requestId,
        destinationPrefix,
        setUploadProgress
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
      if (newOk.length > 0) setPostUploadMinimalUi(true);
    } catch (err) {
      const { summary, technical } = friendlyTopLevelApiError(err, requestId);
      setBannerAlert({ summary, technical });
    } finally {
      setLoading(false);
      setUploadProgress(null);
    }
  };

  const canUpload = isTrjUpload
    ? destinationReady && !loading
    : isMetrocountUpload
      ? metrocountPlan.tasks.length > 0 && !loading
      : fileItems.length > 0 && destinationReady && generatedPlanReady && !loading;
  const canRetryFailed =
    retryQueue.length > 0 && destinationReady && Boolean(destinationPrefix) && !loading;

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
    projectId,
    setProjectId,
    locationId,
    setLocationId,
    projectPathSegments,
    projectIdValid,
    locationIdValid,
    destinationPrefix,
    destinationReady,
    metrocountPlan,
    metrocountFileKey,
    kindBadgeLabel,
    appendMetrocountItems,
    removeMetrocountQueueItem,
    clearMetrocountQueue,
    folderInputRef,
    folderLabel,
    fileItems,
    clientHint,
    folderDragActive,
    setFolderDragActive,
    supportsDirectoryPicker,
    onPickFolderLegacy,
    onSelectFolder,
    onFolderDrop,
    folderSummary,
    generatedPlan,
    generatedPlanReady,
    postUploadMinimalUi,
    bannerAlert,
    loading,
    uploadProgress,
    canUpload,
    canRetryFailed,
    onUpload,
    onRetryFailed,
    result,
    uploadedTypeRows,
    retryQueue,
  };
}
