import { useCallback, useMemo, useRef, useState } from "react";
import { fetchUploadLimits } from "../api/upload.js";
import {
  checkDeliverableDuplicatesByHash,
  detectDeliverableFiles,
  fetchDeliverableTemplate,
  uploadDeliverableFiles,
} from "../api/deliverable.js";
import { newRequestId } from "../lib/executeResumableUpload.js";
import { sha256HexOfFiles } from "../lib/fileHash.js";
import { friendlyTopLevelApiError } from "../lib/uploadErrors.js";
import {
  isNumericProjectIdInput,
  parseDeliverableIdsFromFileName,
  sanitizeProjectIdInput,
  sanitizeTrjIdInput,
} from "../lib/uploadClassification.js";
import { getUploadTheme } from "../lib/uploadTheme.js";
import { DELIVERABLE_UPLOAD_ENABLED } from "../lib/featureFlags.js";
import { collectFilesFromDirectoryHandle, collectItemsFromDataTransfer } from "../lib/folderPicker.js";
import {
  DELIVERABLE_PRN_MOVEMENT_OPTIONS,
  deliverableMovementFromFilename,
  deliverableMovementForItem,
  deliverableProjectCodeForItem,
  deliverableStudyTypeMatches,
  formatDeliverableDetectSummary,
  isDeliverablePrnFile,
  isDeliverableQueueItemReady,
} from "../lib/deliverableUploadHelpers.js";
import {
  deliverableStudyTypeGroups,
  getDeliverableStudyType,
} from "../lib/deliverableStudyTypes.js";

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

function createQueueItem(file, relativePath) {
  const path = relativePath || file.name;
  const ids = parseDeliverableIdsFromFileName(path);
  const fromFile = isDeliverablePrnFile(path) ? deliverableMovementFromFilename(path) : "";
  return {
    file,
    relativePath: path,
    itemKey: deliverableFileKey(file),
    projectId: ids.projectId,
    locationId: ids.locationId,
    projectIdNotApplicable: false,
    detectStatus: "pending",
    detectError: null,
    studyTypeId: "",
    delivTypeName: "",
    detectedTypeName: "",
    detectedExtractorId: "",
    fileRole: "",
    detectedSummary: null,
    studyTypeMismatch: false,
    isPreviouslyUploaded: false,
    existingCount: 0,
    fileHashSha256: "",
    movementFromFilename: fromFile,
    requiresMovementChoice: Boolean(isDeliverablePrnFile(path) && !fromFile),
    movementOverride: fromFile || "",
  };
}

function applyDetectResult(item, row) {
  if (!row?.ok) {
    return {
      ...item,
      detectStatus: "error",
      detectError: row?.error || "Could not detect file metadata.",
      detectedSummary: null,
      detectedTypeName: "",
      fileRole: "",
      studyTypeMismatch: true,
    };
  }
  const detectedTypeName = row.deliv_type_name || "";
  const fileRole = row.file_role || "";
  const detectedExtractorId = row.extractor_id || "";
  return {
    ...item,
    detectStatus: "done",
    detectError: null,
    detectedTypeName,
    detectedExtractorId,
    fileRole,
    detectedSummary: formatDeliverableDetectSummary(row),
    studyTypeMismatch: !deliverableStudyTypeMatches(item.studyTypeId, detectedTypeName, row),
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

function recheckStudyTypeMismatch(item, studyTypeId) {
  const study = getDeliverableStudyType(studyTypeId);
  if (!study) {
    return { ...item, studyTypeId: "", delivTypeName: "", detectStatus: "pending", studyTypeMismatch: false };
  }
  if (item.detectStatus !== "done") {
    return { ...item, studyTypeId, delivTypeName: study.delivTypeName };
  }
  return {
    ...item,
    studyTypeId,
    delivTypeName: study.delivTypeName,
    studyTypeMismatch: !deliverableStudyTypeMatches(studyTypeId, item.detectedTypeName, {
      ok: true,
      file_role: item.fileRole,
      extractor_id: item.detectedExtractorId,
    }),
  };
}

function itemHasStudyType(item) {
  return Boolean(String(item?.studyTypeId || "").trim());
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

  const [fileItems, setFileItems] = useState([]);
  const [folderLabel, setFolderLabel] = useState("");
  const [folderDragActive, setFolderDragActive] = useState(false);
  const [sourceModalOpen, setSourceModalOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [bannerAlert, setBannerAlert] = useState(null);
  const [result, setResult] = useState(null);
  const [uploadLimits, setUploadLimits] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [showDuplicateConfirm, setShowDuplicateConfirm] = useState(false);
  const [templateLoading, setTemplateLoading] = useState(false);
  const [duplicateFiles, setDuplicateFiles] = useState([]);
  const [checkingDuplicates, setCheckingDuplicates] = useState(false);

  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);
  const detectRequestRef = useRef(0);
  const uploadBusyRef = useRef(false);
  const pendingUploadRef = useRef(null);

  const supportsDirectoryPicker = typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";

  const destinationReady = fileItems.length > 0 && fileItems.every(isDeliverableQueueItemReady);
  const queueDetecting = fileItems.some((item) => item.detectStatus === "loading");
  const hasStudyTypeMismatch = fileItems.some((item) => item.studyTypeMismatch);
  const hasDetectError = fileItems.some((item) => item.detectStatus === "error");
  const hasPendingDetect = fileItems.some((item) => item.detectStatus === "pending" && itemHasStudyType(item));
  const hasMissingStudyType = fileItems.some((item) => !itemHasStudyType(item));
  const canUpload =
    isDeliverableUpload &&
    fileItems.length > 0 &&
    !hasMissingStudyType &&
    destinationReady &&
    !loading &&
    !checkingDuplicates &&
    !detecting &&
    !queueDetecting &&
    !hasPendingDetect &&
    !hasStudyTypeMismatch &&
    !hasDetectError;

  const hasActiveSession =
    isDeliverableUpload && (loading || fileItems.length > 0 || Boolean(result));

  const resetUploadSession = useCallback(() => {
    setBannerAlert(null);
    setResult(null);
    setUploadProgress(null);
  }, []);

  const updateQueueItem = useCallback((itemKey, patch) => {
    setFileItems((prev) =>
      prev.map((item) => (item.itemKey === itemKey ? { ...item, ...patch } : item))
    );
  }, []);

  const runDetectForItems = useCallback(async (items) => {
    const detectable = items.filter(itemHasStudyType);
    if (!detectable.length) return;

    const requestId = newRequestId();
    const requestToken = detectRequestRef.current + 1;
    detectRequestRef.current = requestToken;
    setDetecting(true);
    setFileItems((prev) =>
      prev.map((item) =>
        detectable.some((candidate) => candidate.itemKey === item.itemKey)
          ? { ...item, detectStatus: "loading", detectError: null, studyTypeMismatch: false }
          : item
      )
    );
    try {
      const detectResult = await detectDeliverableFiles(
        detectable.map((item) => item.file),
        { project_code: detectable[0]?.projectId || "", location_id: detectable[0]?.locationId || "" },
        requestId
      );
      if (detectRequestRef.current !== requestToken) return;
      const rows = detectResult.files || [];
      setFileItems((prev) =>
        prev.map((item) => {
          const index = detectable.findIndex((candidate) => candidate.itemKey === item.itemKey);
          if (index < 0) return item;
          return applyDetectResult(item, rows[index]);
        })
      );
    } catch (err) {
      if (detectRequestRef.current !== requestToken) return;
      setFileItems((prev) =>
        prev.map((item) => {
          if (!detectable.some((candidate) => candidate.itemKey === item.itemKey)) return item;
          return {
            ...item,
            detectStatus: "error",
            detectError: err?.message || "Detection failed.",
            studyTypeMismatch: true,
          };
        })
      );
      setBannerAlert({
        summary: "Could not validate files against their selected study types.",
        detail: err?.message || "Detection failed. Check the file or try again.",
      });
    } finally {
      if (detectRequestRef.current === requestToken) {
        setDetecting(false);
      }
    }
  }, []);

  const appendItemsToQueue = useCallback(
    (rawItems, label) => {
      if (!rawItems.length) return;
      resetUploadSession();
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
      setFolderLabel(label || (additions.length === 1 ? additions[0].relativePath : `${additions.length} file(s)`));
      setBannerAlert(null);
    },
    [fileItems, resetUploadSession]
  );

  const onItemStudyTypeChange = useCallback(
    (itemKey, studyTypeId) => {
      let toDetect = [];
      setFileItems((prev) => {
        const next = prev.map((item) => {
          if (item.itemKey !== itemKey) return item;
          if (!studyTypeId) {
            return {
              ...item,
              studyTypeId: "",
              delivTypeName: "",
              detectStatus: "pending",
              studyTypeMismatch: false,
              detectError: null,
            };
          }
          const base = recheckStudyTypeMismatch({ ...item, studyTypeId }, studyTypeId);
          if (base.detectStatus === "pending" || base.detectStatus === "error") {
            const updated = {
              ...base,
              detectStatus: "pending",
              studyTypeMismatch: false,
              detectError: null,
            };
            toDetect.push(updated);
            return updated;
          }
          return base;
        });
        return next;
      });
      if (toDetect.length) {
        void runDetectForItems(toDetect);
      }
    },
    [runDetectForItems]
  );

  const onPickFilesLegacy = (e) => {
    const list = Array.from(e.target.files || []);
    e.target.value = "";
    if (!list.length) return;
    appendItemsToQueue(
      list.map((file) => ({ file, relativePath: file.name })),
      list.length === 1 ? list[0].name : `${list.length} file(s)`
    );
  };

  const onPickFolderLegacy = (e) => {
    const list = Array.from(e.target.files || []);
    e.target.value = "";
    if (!list.length) return;
    const items = list.map((file) => ({
      file,
      relativePath: file.webkitRelativePath || file.name,
    }));
    const root = items[0]?.relativePath?.split("/")[0] || "folder";
    appendItemsToQueue(items, root);
  };

  const onSelectUploadBox = () => setSourceModalOpen(true);

  const onPickLocalFiles = () => {
    setSourceModalOpen(false);
    window.setTimeout(() => fileInputRef.current?.click(), 0);
  };

  const onPickLocalFolder = async () => {
    setSourceModalOpen(false);
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    if (supportsDirectoryPicker) {
      try {
        const dirHandle = await window.showDirectoryPicker();
        const { items } = await collectFilesFromDirectoryHandle(dirHandle, `${dirHandle.name}/`);
        if (!items.length) {
          setBannerAlert({ summary: `The selected folder "${dirHandle.name}" is empty.` });
          return;
        }
        appendItemsToQueue(items, dirHandle.name);
      } catch (err) {
        if (err?.name === "AbortError") return;
        setBannerAlert({ summary: err?.message || "Could not open folder." });
      }
      return;
    }
    folderInputRef.current?.click();
  };

  const onFilesDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setFolderDragActive(false);
    try {
      const items = await collectItemsFromDataTransfer(e.dataTransfer);
      if (!items.length) {
        setBannerAlert({ summary: "No files detected in the drop." });
        return;
      }
      const root = items[0]?.relativePath?.includes("/")
        ? items[0].relativePath.split("/")[0]
        : items.length === 1
          ? items[0].relativePath
          : `${items.length} file(s)`;
      appendItemsToQueue(items, root);
    } catch (err) {
      setBannerAlert({ summary: err?.message || "Could not read dropped files." });
    }
  };

  const onClearSelection = () => {
    detectRequestRef.current += 1;
    setFolderLabel("");
    setFileItems([]);
    setDetecting(false);
    resetUploadSession();
  };

  const removeQueueItem = useCallback(
    (itemKey) => {
      setFileItems((prev) => {
        const next = prev.filter((item) => item.itemKey !== itemKey);
        if (!next.length) setFolderLabel("");
        return next;
      });
      resetUploadSession();
    },
    [resetUploadSession]
  );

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
            file_overrides: tasks.map((item) => ({
              deliv_type_name: item.delivTypeName || "",
              project_code: deliverableProjectCodeForItem(item),
              location_id: item.locationId.trim(),
              movement_override: deliverableMovementForItem(item) || "",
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
    [fileItems.length]
  );

  const onUpload = useCallback(
    async (forceDuplicateUpload = false) => {
      const force = forceDuplicateUpload === true;
      if ((!force && !canUpload) || uploadBusyRef.current) return;

      if (fileItems.some((item) => item.studyTypeMismatch || item.detectStatus === "error" || !itemHasStudyType(item))) {
        setBannerAlert({
          summary: "Upload blocked: choose a study type for every file and fix mismatches before uploading.",
        });
        return;
      }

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

  const onDownloadDeliverableTemplate = useCallback(async () => {
    setTemplateLoading(true);
    try {
      const blob = await fetchDeliverableTemplate({ format: "csv" }, newRequestId());
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "universal_deliverable_template.csv";
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setBannerAlert({
        summary: "Could not download the blank template.",
        technical: err?.message || "",
      });
    } finally {
      setTemplateLoading(false);
    }
  }, []);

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
    isDeliverableUpload,
    isBtUpload: false,
    isMetrocountUpload: false,
    isTrjUpload: false,
    projectId: "",
    setProjectId: () => {},
    locationId: "",
    setLocationId: () => {},
    locationIdValid: true,
    sanitizeTrjIdInput,
    projectPathSegments: null,
    projectIdValid: true,
    sanitizeProjectIdInput,
    isNumericProjectIdInput,
    destinationReady,
    updateQueueItem,
    fileInputRef,
    folderInputRef,
    folderLabel,
    fileItems,
    folderDragActive,
    setFolderDragActive,
    studyTypeGroups: deliverableStudyTypeGroups(),
    onItemStudyTypeChange,
    hasMissingStudyType,
    sourceModalOpen,
    setSourceModalOpen,
    onSelectUploadBox,
    onPickLocalFiles,
    onPickLocalFolder,
    onPickFilesLegacy,
    onPickFolderLegacy,
    onSelectFiles: onSelectUploadBox,
    onFilesDrop,
    onClearSelection,
    loading,
    detecting,
    checkingDuplicates,
    queueDetecting,
    hasStudyTypeMismatch,
    hasDetectError,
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
    showDuplicateConfirm,
    duplicateFiles,
    onConfirmDuplicateUpload,
    onCancelDuplicateUpload,
    onDownloadDeliverableTemplate,
    templateLoading,
    deliverableFileKey,
    removeQueueItem,
  };
}
