import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchUploadLimits } from "../api/upload.js";
import {
  checkDeliverableDuplicatesByHash,
  detectDeliverableFiles,
  fetchDeliverableDimensions,
  uploadDeliverableFiles,
} from "../api/deliverable.js";
import { newRequestId } from "../lib/executeResumableUpload.js";
import { sha256HexOfFiles } from "../lib/fileHash.js";
import { friendlyTopLevelApiError } from "../lib/uploadErrors.js";
import {
  isNumericProjectIdInput,
  parseProjectInput,
  sanitizeProjectIdInput,
} from "../lib/uploadClassification.js";
import { getUploadTheme } from "../lib/uploadTheme.js";
import { DELIVERABLE_UPLOAD_ENABLED } from "../lib/featureFlags.js";

const EMPTY_DIMENSIONS = {
  deliv_types: [],
  interval_types: [],
  directions: [],
  bin_types: [],
};

export function deliverableFileKey(file) {
  return `${file.name}::${file.size}::${file.lastModified}`;
}

function deduplicateRelativePaths(items) {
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
}

function dimensionId(value) {
  return value == null || value === "" ? "" : String(value);
}

function hasJwtToken() {
  return typeof sessionStorage !== "undefined" && Boolean(sessionStorage.getItem("bt_jwt"));
}

function createQueueItem(file, relativePath) {
  return {
    file,
    relativePath,
    itemKey: deliverableFileKey(file),
    detectStatus: "loading",
    detectError: null,
    delivTypeId: "",
    intervalTypeId: "",
    binTypeId: "",
    directionId: "",
    detectedSummary: null,
    isPreviouslyUploaded: false,
    existingCount: 0,
    fileHashSha256: "",
  };
}

function applyDetectResult(item, row) {
  if (!row?.ok) {
    return {
      ...item,
      detectStatus: "error",
      detectError: row?.error || "Could not detect dimensions for this file.",
      detectedSummary: null,
    };
  }
  const summaryParts = [
    row.deliv_type_name,
    row.interval_type_name,
    row.bin_type_label,
    row.direction_name,
  ].filter(Boolean);
  return {
    ...item,
    detectStatus: "done",
    detectError: null,
    delivTypeId: dimensionId(row.deliv_type_id),
    intervalTypeId: dimensionId(row.interval_type_id),
    binTypeId: dimensionId(row.bin_type_id),
    directionId: dimensionId(row.direction_id),
    detectedSummary: summaryParts.length ? summaryParts.join(" · ") : "No dimensions detected",
    isPreviouslyUploaded: !!row.is_previously_uploaded,
    existingCount: Number(row.existing_count || 0),
    fileHashSha256: row.file_hash_sha256 || "",
  };
}

function applyDuplicateState(item, row) {
  return {
    ...item,
    isPreviouslyUploaded: !!row?.is_previously_uploaded,
    existingCount: Number(row?.existing_count || 0),
    fileHashSha256: row?.file_hash_sha256 || item.fileHashSha256 || "",
  };
}

function duplicateRowForTask(rows, task) {
  const names = new Set([task.relativePath, task.file?.name].filter(Boolean));
  return (rows || []).find((row) => names.has(row.uploaded_filename));
}

export function useDeliverableUpload({
  isDarkMode,
  setIsDarkMode,
  activeUploadTab,
  onSwitchUploadTab,
  selectedUploadType,
}) {
  const isDeliverableUpload = DELIVERABLE_UPLOAD_ENABLED && activeUploadTab === "deliverable";
  const d = isDarkMode;
  const theme = useMemo(() => getUploadTheme(d), [d]);
  const inputCls = `w-full rounded-lg border px-3.5 py-2.5 text-sm transition-all duration-150 focus:outline-none focus:ring-2 ${theme.input} ${theme.inputFocus}`;
  const labelCls = `block text-xs font-semibold uppercase tracking-wider mb-1.5 ${theme.textMuted}`;
  const selectCls = inputCls;
  const compactSelectCls = `w-full rounded border px-1.5 py-1 text-[11px] focus:outline-none focus:ring-1 ${
    d ? "bg-[#0a1525] border-[#2a3a57] text-slate-100 focus:ring-blue-500/40" : "bg-white border-slate-300 text-slate-900 focus:ring-blue-400/50"
  }`;

  const [projectId, setProjectId] = useState("");
  const [fileItems, setFileItems] = useState([]);
  const [folderLabel, setFolderLabel] = useState("");
  const [folderDragActive, setFolderDragActive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [bannerAlert, setBannerAlert] = useState(null);
  const [result, setResult] = useState(null);
  const [uploadLimits, setUploadLimits] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [dimensions, setDimensions] = useState(EMPTY_DIMENSIONS);
  const [dimensionsLoading, setDimensionsLoading] = useState(false);
  const [dimensionsError, setDimensionsError] = useState(null);
  const [showDuplicateConfirm, setShowDuplicateConfirm] = useState(false);
  const [duplicateFiles, setDuplicateFiles] = useState([]);
  const [checkingDuplicates, setCheckingDuplicates] = useState(false);

  const fileInputRef = useRef(null);
  const detectRequestRef = useRef(0);
  const uploadBusyRef = useRef(false);
  const pendingUploadRef = useRef(null);

  const projectPathSegments = useMemo(() => parseProjectInput(projectId), [projectId]);
  const projectIdValid = Boolean(projectPathSegments);
  const destinationReady = projectIdValid;
  const queueDetecting = fileItems.some((item) => item.detectStatus === "loading");
  const canUpload =
    isDeliverableUpload &&
    destinationReady &&
    fileItems.length > 0 &&
    !loading &&
    !checkingDuplicates &&
    !dimensionsLoading &&
    !detecting &&
    !queueDetecting;

  const hasActiveSession =
    isDeliverableUpload &&
    (loading || fileItems.length > 0 || Boolean(projectId.trim()) || Boolean(result));

  const resetUploadSession = useCallback(() => {
    setBannerAlert(null);
    setResult(null);
    setUploadProgress(null);
  }, []);

  useEffect(() => {
    if (!isDeliverableUpload) return;
    let cancelled = false;
    const loadDimensions = () => {
      if (!hasJwtToken()) return false;
      const requestId = newRequestId();
      setDimensionsLoading(true);
      setDimensionsError(null);
      fetchDeliverableDimensions(requestId)
        .then((data) => {
          if (cancelled) return;
          setDimensions({
            deliv_types: data?.deliv_types ?? [],
            interval_types: data?.interval_types ?? [],
            directions: data?.directions ?? [],
            bin_types: data?.bin_types ?? [],
          });
        })
        .catch((err) => {
          if (cancelled) return;
          setDimensions(EMPTY_DIMENSIONS);
          setDimensionsError(err?.message || "Could not load deliverable dimension values.");
        })
        .finally(() => {
          if (!cancelled) setDimensionsLoading(false);
        });
      return true;
    };

    if (!loadDimensions()) {
      setDimensionsLoading(false);
      setDimensionsError(null);
      setDimensions(EMPTY_DIMENSIONS);
    }

    const onAuthReady = () => {
      if (cancelled) return;
      loadDimensions();
    };
    window.addEventListener("bt-auth-ready", onAuthReady);
    return () => {
      cancelled = true;
      window.removeEventListener("bt-auth-ready", onAuthReady);
    };
  }, [isDeliverableUpload]);

  const runDetectForItems = useCallback(
    async (items) => {
      if (!items.length) return;
      const requestId = newRequestId();
      const requestToken = detectRequestRef.current + 1;
      detectRequestRef.current = requestToken;
      setDetecting(true);
      try {
        const detectResult = await detectDeliverableFiles(
          items.map((item) => item.file),
          { project_code: projectId.trim() },
          requestId
        );
        if (detectRequestRef.current !== requestToken) return;
        const rows = detectResult.files || [];
        setFileItems((prev) =>
          prev.map((item) => {
            const index = items.findIndex((candidate) => candidate.itemKey === item.itemKey);
            if (index < 0) return item;
            return applyDetectResult(item, rows[index]);
          })
        );
      } catch (err) {
        if (detectRequestRef.current !== requestToken) return;
        setFileItems((prev) =>
          prev.map((item) => {
            if (!items.some((candidate) => candidate.itemKey === item.itemKey)) return item;
            return {
              ...item,
              detectStatus: "error",
              detectError: err?.message || "Dimension detection failed.",
            };
          })
        );
      } finally {
        if (detectRequestRef.current === requestToken) {
          setDetecting(false);
        }
      }
    },
    [projectId]
  );

  const appendFilesToQueue = useCallback(
    (files) => {
      if (!files.length) return;
      resetUploadSession();
      const rawItems = files.map((file) => ({ file, relativePath: file.name }));
      const deduped = deduplicateRelativePaths(rawItems);
      const additions = [];
      const seen = new Set(fileItems.map((item) => item.itemKey));
      for (const item of deduped) {
        const queueItem = createQueueItem(item.file, item.relativePath);
        if (seen.has(queueItem.itemKey)) continue;
        seen.add(queueItem.itemKey);
        additions.push(queueItem);
      }
      if (!additions.length) return;
      setFileItems((prev) => [...prev, ...additions]);
      setFolderLabel(
        files.length === 1 ? files[0].name : `${files.length} file(s) in queue`
      );
      setBannerAlert(null);
      void runDetectForItems(additions);
    },
    [fileItems, resetUploadSession, runDetectForItems]
  );

  const onPickFilesLegacy = (e) => {
    const list = Array.from(e.target.files || []);
    e.target.value = "";
    if (!list.length) return;
    appendFilesToQueue(list);
  };

  const onSelectFiles = () => {
    fileInputRef.current?.click();
  };

  const onFilesDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setFolderDragActive(false);
    const dtItems = [...e.dataTransfer.items];
    const files = dtItems
      .map((dt) => (typeof dt.getAsFile === "function" ? dt.getAsFile() : null))
      .filter(Boolean);
    if (!files.length) {
      setBannerAlert({ summary: "No files detected in the drop." });
      return;
    }
    appendFilesToQueue(files);
  };

  const onClearSelection = () => {
    detectRequestRef.current += 1;
    setFolderLabel("");
    setFileItems([]);
    setProjectId("");
    resetUploadSession();
  };

  const removeQueueItem = useCallback((itemKey) => {
    setFileItems((prev) => {
      const next = prev.filter((item) => item.itemKey !== itemKey);
      if (!next.length) {
        setFolderLabel("");
      }
      return next;
    });
    resetUploadSession();
  }, [resetUploadSession]);

  const setQueueDimension = useCallback((itemKey, field, value) => {
    setFileItems((prev) =>
      prev.map((item) => (item.itemKey === itemKey ? { ...item, [field]: value } : item))
    );
    resetUploadSession();
  }, [resetUploadSession]);

  const executeUpload = useCallback(
    async ({ tasks, skipped, requestId }) => {
      setShowDuplicateConfirm(false);
      pendingUploadRef.current = null;
      setLoading(true);
      setUploadProgress({ done: 0, total: tasks.length, phase: "parsing" });

      try {
        const uploadResult = await uploadDeliverableFiles(
          tasks.map((item) => item.file),
          {
            project_code: projectId.trim(),
            file_dimensions: tasks.map((item) => ({
              deliv_type_id: item.delivTypeId,
              interval_type_id: item.intervalTypeId,
              bin_type_id: item.binTypeId,
              direction_id: item.directionId,
            })),
          },
          requestId
        );

        const registered = (uploadResult.registered || []).filter((row) => row.ok !== false);
        const parseErrors = (uploadResult.registered || []).filter((row) => row.ok === false);
        setUploadProgress({ done: tasks.length, total: tasks.length, phase: "done" });
        setResult({
          registered,
          parseErrors,
          skipped,
          total_files: fileItems.length,
          request_id: uploadResult.request_id || requestId,
        });
        if (parseErrors.length) {
          setBannerAlert({
            summary: `${registered.length} file(s) processed successfully; ${parseErrors.length} failed.`,
            technical: `Reference: ${requestId}`,
          });
        }
      } catch (err) {
        const { summary, technical } = friendlyTopLevelApiError(err, requestId);
        setBannerAlert({
          summary: `Deliverable upload failed. ${summary}`,
          technical,
        });
      } finally {
        setLoading(false);
        setUploadProgress(null);
      }
    },
    [fileItems.length, projectId]
  );

  const onUpload = useCallback(
    async (forceDuplicateUpload = false) => {
      const force = forceDuplicateUpload === true;
      if ((!force && !canUpload) || uploadBusyRef.current) return;

      const requestId = newRequestId();
      setBannerAlert(null);
      setResult(null);

      try {
        let limits = uploadLimits;
        if (!limits) {
          limits = await fetchUploadLimits(requestId);
          setUploadLimits(limits);
        }
        const maxFile = limits.max_file_mb * 1024 * 1024;
        const maxTotal = limits.max_total_mb * 1024 * 1024;
        const tasks = [];
        const skipped = [];
        for (const item of fileItems) {
          if (item.file.size > maxFile) {
            skipped.push(`${item.relativePath}: exceeds per-file limit (${limits.max_file_mb} MB)`);
            continue;
          }
          tasks.push(item);
        }
        const totalBytes = tasks.reduce((acc, item) => acc + item.file.size, 0);
        if (!tasks.length) {
          setBannerAlert({
            summary: skipped.length
              ? `No files meet the size limit (${limits.max_file_mb} MB per file).`
              : "Nothing to upload.",
          });
          return;
        }
        if (totalBytes > maxTotal) {
          setBannerAlert({
            summary: `This batch is too large (over ${limits.max_total_mb} MB).`,
            technical: `Reference: ${requestId}`,
          });
          return;
        }

        if (!force) {
          uploadBusyRef.current = true;
          setCheckingDuplicates(true);
          try {
            const hashes = await sha256HexOfFiles(tasks.map((task) => task.file));
            const checkItems = tasks.map((task, index) => ({
              uploaded_filename: task.relativePath || task.file.name,
              file_hash_sha256: hashes[index] || "",
            }));
            const duplicateCheck = await checkDeliverableDuplicatesByHash(checkItems, requestId);
            const rows = duplicateCheck?.files || [];

            setFileItems((prev) =>
              prev.map((item) => {
                const task = tasks.find((candidate) => candidate.itemKey === item.itemKey);
                if (!task) return item;
                return applyDuplicateState(item, duplicateRowForTask(rows, task));
              })
            );

            const duplicateCandidates = tasks.filter((task) => {
              const row = duplicateRowForTask(rows, task);
              return !!row?.is_previously_uploaded;
            });

            if (duplicateCandidates.length) {
              pendingUploadRef.current = { tasks, skipped, requestId };
              setDuplicateFiles(
                duplicateCandidates.map((item) => {
                  const row = duplicateRowForTask(rows, item);
                  return {
                    itemKey: item.itemKey,
                    relativePath: item.relativePath,
                    existingCount: Number(row?.existing_count || 0),
                  };
                })
              );
              setShowDuplicateConfirm(true);
              return;
            }
          } catch (err) {
            setBannerAlert({
              summary: "Could not verify whether these files were uploaded before.",
              technical: err?.message || "",
            });
            return;
          } finally {
            setCheckingDuplicates(false);
            uploadBusyRef.current = false;
          }
        }

        uploadBusyRef.current = true;
        await executeUpload({ tasks, skipped, requestId });
      } finally {
        uploadBusyRef.current = false;
      }
    },
    [canUpload, executeUpload, fileItems, uploadLimits]
  );

  const onConfirmDuplicateUpload = useCallback(() => {
    const payload = pendingUploadRef.current;
    setShowDuplicateConfirm(false);
    if (!payload) {
      void onUpload(true);
      return;
    }
    uploadBusyRef.current = true;
    void executeUpload(payload).finally(() => {
      uploadBusyRef.current = false;
    });
  }, [executeUpload, onUpload]);

  const onCancelDuplicateUpload = useCallback(() => {
    setShowDuplicateConfirm(false);
    pendingUploadRef.current = null;
  }, []);

  return {
    d,
    theme,
    inputCls,
    labelCls,
    selectCls,
    compactSelectCls,
    isDarkMode,
    setIsDarkMode,
    activeUploadTab,
    onSwitchUploadTab,
    selectedUploadType,
    isDeliverableUpload,
    isBtUpload: false,
    isMetrocountUpload: false,
    isTrjUpload: false,
    projectId,
    setProjectId,
    projectPathSegments,
    projectIdValid,
    sanitizeProjectIdInput,
    isNumericProjectIdInput,
    destinationReady,
    fileInputRef,
    folderLabel,
    fileItems,
    folderDragActive,
    setFolderDragActive,
    onPickFilesLegacy,
    onSelectFiles,
    onFilesDrop,
    onClearSelection,
    loading,
    detecting,
    checkingDuplicates,
    queueDetecting,
    uploadProgress,
    bannerAlert,
    result,
    canUpload,
    onUpload,
    hasActiveSession,
    postUploadMinimalUi: false,
    showDbValidationTab: false,
    showBtDataVisualTab: false,
    dbValidationOpen: false,
    dataVisualOpen: false,
    dimensions,
    dimensionsLoading,
    dimensionsError,
    showDuplicateConfirm,
    duplicateFiles,
    onConfirmDuplicateUpload,
    onCancelDuplicateUpload,
    deliverableFileKey,
    removeQueueItem,
    setQueueDimension,
  };
}
