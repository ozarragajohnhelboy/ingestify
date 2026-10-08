import { useCallback, useMemo, useRef, useState } from "react";
import { fetchUploadLimits } from "../api/upload.js";
import {
  checkDeliverableDuplicatesByHash,
  detectDeliverableFiles,
  downloadDeliverableManualTemplate,
  uploadDeliverableFiles,
  uploadDeliverableFilesAsync,
} from "../api/deliverable.js";
import { newRequestId } from "../lib/executeResumableUpload.js";
import { sha256HexOfFile } from "../lib/fileHash.js";
import {
  deliverableFileReadError,
  deliverableFileReadStatus,
  getCachedDeliverableBuffer,
  getCachedDeliverableFile,
  invalidateDeliverableFileCache,
  warmDeliverableFiles,
} from "../lib/deliverableFileCache.js";
import { friendlyTopLevelApiError } from "../lib/uploadErrors.js";
import {
  isNumericProjectIdInput,
  parseDeliverableIdsFromFileName,
  sanitizeProjectIdInput,
  sanitizeTrjIdInput,
} from "../lib/uploadClassification.js";
import { getUploadTheme } from "../lib/uploadTheme.js";
import {
  DELIVERABLE_AUTODETECT_STUDY_TYPE_ENABLED,
  DELIVERABLE_EMBEDDED_IMAGE_WORKSHEET_BLACKLIST,
  DELIVERABLE_FALLBACK_AS_SUPPORTING_FILE_ENABLED,
  DELIVERABLE_SAVE_WORKSHEET_EMBEDDED_IMAGES_ENABLED,
  DELIVERABLE_ASYNC_RUST_UPLOAD_ENABLED,
  DELIVERABLE_UPLOAD_ENABLED,
} from "../lib/featureFlags.js";
import { deliverableExtensionError } from "../lib/deliverableExtensions.js";
import { collectFilesFromDirectoryHandle, collectItemsFromDataTransfer } from "../lib/folderPicker.js";
import {
  deliverableMovementFromFilename,
  deliverableMovementForItem,
  deliverableProjectCodeForItem,
  deliverableStudyTypeMatches,
  formatDeliverableDetectSummary,
  friendlyDeliverableFailure,
  isDeliverablePrnFile,
  isDeliverableQueueItemReady,
  suggestDeliverableStudyTypeId,
} from "../lib/deliverableUploadHelpers.js";
import {
  deliverableStudyTypeCascaderLabel,
  getDeliverableStudyType,
  parserIdsForStudy,
  resolveStudyGroupName,
  studyGroupStoresAsAsset,
} from "../lib/deliverableStudyTypes.js";
import {
  animateProgressToFull,
  createPhasedProgressReporter,
  createUploadPhaseState,
  phasesFromNetworkUploadBytes,
  startServerWaitProgress,
} from "../lib/uploadProgress.js";

/** Base client timeout for study-type detect — scaled up for large NYCDOT templates. */
const DELIVERABLE_DETECT_TIMEOUT_BASE_MS = 130_000;
const DELIVERABLE_DETECT_TIMEOUT_MAX_MS = 310_000;

function detectTimeoutMsForFile(file) {
  const sizeMb = (file?.size || 0) / (1024 * 1024);
  const extra = Math.max(0, sizeMb - 5) * 12_000;
  return Math.min(DELIVERABLE_DETECT_TIMEOUT_MAX_MS, DELIVERABLE_DETECT_TIMEOUT_BASE_MS + extra);
}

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
    manualTemplateAvailable: false,
    manualTemplateDownloadPath: "",
    studyTypeId: "",
    delivTypeName: "",
    detectedTypeName: "",
    detectedExtractorId: "",
    fileRole: "",
    detectedSummary: null,
    studyTypeMismatch: false,
    suggestedStudyTypeId: "",
    isPreviouslyUploaded: false,
    existingCount: 0,
    fileHashSha256: "",
    movementFromFilename: fromFile,
    requiresMovementChoice: Boolean(isDeliverablePrnFile(path) && !fromFile),
    movementOverride: fromFile || "",
    fileReadStatus: "pending",
    fileReadError: null,
  };
}

function applyDetectResult(item, row, { autoAssignStudyType = false } = {}) {
  if (!row?.ok) {
    const suggestedStudyTypeId = suggestDeliverableStudyTypeId(row) || "";
    // Auto-detect: soft-fail — assign suggestion when available, never throw.
    if (autoAssignStudyType && suggestedStudyTypeId) {
      return {
        ...item,
        studyTypeId: suggestedStudyTypeId,
        delivTypeName: row?.deliv_type_name || "",
        detectStatus: "done",
        detectError: null,
        detectedSummary: formatDeliverableDetectSummary(row) || "Auto-detected study type",
        detectedTypeName: row?.deliv_type_name || "",
        detectedExtractorId: row?.extractor_id || "",
        fileRole: row?.file_role || "",
        studyTypeMismatch: false,
        suggestedStudyTypeId: "",
      };
    }
    return {
      ...item,
      detectStatus: "error",
      detectError: friendlyDeliverableFailure(row?.error || "This file type is not recognized."),
      manualTemplateAvailable: Boolean(row?.manual_template_available),
      manualTemplateDownloadPath: row?.manual_template_download_path || "",
      detectedSummary: null,
      detectedTypeName: row?.deliv_type_name || "",
      detectedExtractorId: row?.extractor_id || "",
      fileRole: row?.file_role || "",
      studyTypeMismatch: true,
      suggestedStudyTypeId,
    };
  }
  const detectedTypeName = row.deliv_type_name || "";
  const fileRole = row.file_role || "";
  const detectedExtractorId = row.extractor_id || "";
  const suggestedStudyTypeId = suggestDeliverableStudyTypeId(row) || "";
  const assignedStudyTypeId = autoAssignStudyType
    ? (suggestedStudyTypeId || item.studyTypeId || "")
    : item.studyTypeId;
  const studyTypeMismatch = assignedStudyTypeId
    ? !deliverableStudyTypeMatches(assignedStudyTypeId, detectedTypeName, row)
    : true;
  return {
    ...item,
    studyTypeId: assignedStudyTypeId,
    detectStatus: "done",
    detectError: null,
    detectedTypeName,
    detectedExtractorId,
    delivTypeName: detectedTypeName || item.delivTypeName || "",
    fileRole,
    detectedSummary: formatDeliverableDetectSummary(row),
    studyTypeMismatch: autoAssignStudyType ? false : studyTypeMismatch,
    suggestedStudyTypeId: autoAssignStudyType || !studyTypeMismatch ? "" : suggestedStudyTypeId,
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

async function attachHashesToTasks(tasks) {
  if (!tasks.length) return tasks;
  const missingIndexes = tasks
    .map((task, index) => (!task.fileHashSha256 ? index : -1))
    .filter((index) => index >= 0);
  if (!missingIndexes.length) return tasks;
  const hashes = await Promise.all(
    missingIndexes.map(async (index) => {
      try {
        const buffer = await getCachedDeliverableBuffer(tasks[index].file);
        const hash = await sha256HexOfFile(tasks[index].file, buffer);
        return hash || "";
      } catch {
        return "";
      }
    })
  );
  return tasks.map((task, index) => {
    const missingPos = missingIndexes.indexOf(index);
    if (missingPos < 0) return task;
    return { ...task, fileHashSha256: hashes[missingPos] || "" };
  });
}

function buildSkippedDuplicateResult(task, duplicateRow) {
  return {
    ok: true,
    uploaded_filename: task.relativePath || task.file?.name,
    etl_status: "duplicate",
    etl_message: "File already uploaded to database (same SHA-256 hash).",
    file_hash_sha256: duplicateRow?.file_hash_sha256 || task.fileHashSha256 || "",
    duplicate_skipped: true,
    existing_count: Number(duplicateRow?.existing_count || task.existingCount || 0),
  };
}

function itemHasStudyType(item) {
  return Boolean(String(item?.studyTypeId || "").trim());
}

function buildDetectFailureResult(task) {
  return {
    ok: false,
    uploaded_filename: task.relativePath || task.file?.name || "",
    error: friendlyDeliverableFailure(task.detectError),
  };
}

function isAutoDetectReady(item) {
  return item.detectStatus === "done" && itemHasStudyType(item) && Boolean(item.detectedExtractorId);
}

function extractorHintsForItem(item) {
  const parsers = parserIdsForStudy(item.studyTypeId);
  return parsers.length ? parsers : null;
}

function uploadExtractorIdForItem(item) {
  return (
    String(item.detectedExtractorId || "").trim()
    || parserIdsForStudy(item.studyTypeId)[0]
    || ""
  );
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
  const [postUploadMinimalUi, setPostUploadMinimalUi] = useState(false);
  const [uploadLimits, setUploadLimits] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [showDuplicateConfirm, setShowDuplicateConfirm] = useState(false);
  const [duplicateFiles, setDuplicateFiles] = useState([]);
  const [duplicateNewFileCount, setDuplicateNewFileCount] = useState(0);
  const [checkingDuplicates, setCheckingDuplicates] = useState(false);

  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);
  const detectRequestRef = useRef(0);
  const detectAbortRef = useRef(null);
  const uploadBusyRef = useRef(false);
  const pendingUploadRef = useRef(null);
  const awaitingDuplicateConfirmRef = useRef(false);

  const supportsDirectoryPicker = typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";
  const autoDetectStudyType = DELIVERABLE_AUTODETECT_STUDY_TYPE_ENABLED;
  const fallbackAsSupportingFile = DELIVERABLE_FALLBACK_AS_SUPPORTING_FILE_ENABLED;

  const destinationReady = fileItems.length > 0 && fileItems.every(isDeliverableQueueItemReady);
  const queueDetecting = fileItems.some((item) => item.detectStatus === "loading");
  const hasStudyTypeMismatch = autoDetectStudyType
    ? false
    : fileItems.some((item) => item.studyTypeMismatch);
  const hasDetectError = fileItems.some((item) => item.detectStatus === "error");
  const hasMissingStudyType = fileItems.some((item) => !itemHasStudyType(item));
  const queueReadingFiles = fileItems.some((item) => item.fileReadStatus === "loading");
  const hasFileReadError = fileItems.some((item) => item.fileReadStatus === "error");
  const allFilesRead =
    fileItems.length > 0
    && fileItems.every((item) => item.fileReadStatus === "ready");
  // Upload waits until every queued file has finished reading into memory.
  const canUpload =
    isDeliverableUpload &&
    fileItems.length > 0 &&
    (autoDetectStudyType || !hasMissingStudyType) &&
    destinationReady &&
    allFilesRead &&
    !hasFileReadError &&
    !queueReadingFiles &&
    !loading &&
    !checkingDuplicates &&
    !detecting &&
    !queueDetecting &&
    !showDuplicateConfirm;

  const hasActiveSession =
    isDeliverableUpload && (loading || fileItems.length > 0 || Boolean(result));

  const resetUploadSession = useCallback(() => {
    setBannerAlert(null);
    setResult(null);
    setUploadProgress(null);
  }, []);

  const clearQueueAfterSuccessfulUpload = useCallback(() => {
    setFileItems((prev) => {
      for (const item of prev) {
        if (item.file) invalidateDeliverableFileCache(item.file);
      }
      return [];
    });
    setFolderLabel("");
    setDetecting(false);
    setPostUploadMinimalUi(true);
  }, []);

  const commitDeliverableUploadResult = useCallback(
    (outcome) => {
      setResult(outcome);
      if ((outcome.registered || []).length > 0) {
        clearQueueAfterSuccessfulUpload();
      }
    },
    [clearQueueAfterSuccessfulUpload],
  );

  const onDownloadManualTemplate = useCallback(async (downloadPath) => {
    try {
      await downloadDeliverableManualTemplate(downloadPath, newRequestId());
    } catch (err) {
      setBannerAlert({
        summary: "Could not download the universal CSV template.",
        technical: err?.message || String(err),
      });
    }
  }, []);

  const updateQueueItem = useCallback((itemKey, patch) => {
    setFileItems((prev) =>
      prev.map((item) => (item.itemKey === itemKey ? { ...item, ...patch } : item))
    );
  }, []);

  const validateTasksForUpload = useCallback(async (tasks, requestId, onFileProgress) => {
    if (!tasks.length) return { ok: true, tasks };

    const requestToken = detectRequestRef.current + 1;
    detectRequestRef.current = requestToken;
    const taskKeys = new Set(tasks.map((item) => item.itemKey));
    const autoAssign = DELIVERABLE_AUTODETECT_STUDY_TYPE_ENABLED;

    // Cancel any prior in-flight detect so retries cannot stack and thrash the host.
    if (detectAbortRef.current) {
      try {
        detectAbortRef.current.abort();
      } catch {
        /* ignore */
      }
    }
    const abortController = typeof AbortController !== "undefined" ? new AbortController() : null;
    detectAbortRef.current = abortController;

    setDetecting(true);
    setFileItems((prev) =>
      prev.map((item) =>
        taskKeys.has(item.itemKey)
          ? {
              ...item,
              detectStatus: "loading",
              detectError: null,
              studyTypeMismatch: false,
              suggestedStudyTypeId: "",
            }
          : item
      )
    );

    const updatedTasks = [];

    try {
      for (let index = 0; index < tasks.length; index += 1) {
        if (detectRequestRef.current !== requestToken) {
          return { ok: false, cancelled: true, tasks: updatedTasks };
        }

        const task = tasks[index];
        onFileProgress?.(index, tasks.length);

        let row = null;
        let detectError = null;

        try {
          const cachedFile = await getCachedDeliverableFile(task.file);
          setFileItems((prev) =>
            prev.map((item) =>
              item.itemKey === task.itemKey
                ? {
                    ...item,
                    fileReadStatus: "ready",
                    fileReadError: null,
                  }
                : item
            )
          );

          // One detect call per file — never fire a second unhinted detect on failure
          // (that doubled Excel load and crashed CPU/memory on wrong study types).
          // Auto-detect: no hints (backend fast_rank). Manual: hinted by selected study.
          const hints = autoAssign ? [] : [extractorHintsForItem(task)];
          const detectResult = await detectDeliverableFiles(
            [cachedFile],
            {
              project_code: deliverableProjectCodeForItem(task),
              location_id: task.locationId || "",
              extractor_hints: hints,
              fallback_as_supporting_file: DELIVERABLE_FALLBACK_AS_SUPPORTING_FILE_ENABLED,
            },
            requestId,
            {
              timeoutMs: detectTimeoutMsForFile(task.file),
              signal: abortController?.signal,
            }
          );
          row = detectResult.files?.[0] || null;
        } catch (err) {
          // Fail soft — mark the file, keep the rest of the queue usable.
          const readFailed = deliverableFileReadStatus(task.file) === "error";
          detectError = err?.name === "CanceledError" || err?.code === "ERR_CANCELED"
            ? "Detection cancelled."
            : readFailed
              ? (deliverableFileReadError(task.file) || "Could not read this file.")
              : friendlyDeliverableFailure(err?.message || "This file type is not recognized.");
          row = null;
          if (readFailed) {
            setFileItems((prev) =>
              prev.map((item) =>
                item.itemKey === task.itemKey
                  ? {
                      ...item,
                      fileReadStatus: "error",
                      fileReadError: detectError,
                    }
                  : item
              )
            );
          }
        }

        const updated = row
          ? applyDetectResult(task, row, { autoAssignStudyType: autoAssign })
          : {
              ...task,
              detectStatus: "error",
              detectError: detectError || "Detection failed.",
              studyTypeMismatch: !autoAssign,
              suggestedStudyTypeId: "",
            };

        if (detectError && updated.detectStatus !== "done") {
          updated.detectStatus = "error";
          updated.detectError = detectError;
          if (!autoAssign) updated.studyTypeMismatch = true;
        }

        updatedTasks.push(updated);
        setFileItems((prev) =>
          prev.map((item) => (item.itemKey === task.itemKey ? updated : item))
        );
      }

      if (detectRequestRef.current !== requestToken) {
        return { ok: false, cancelled: true, tasks: updatedTasks };
      }

      if (autoAssign) {
        const hasError = updatedTasks.some(
          (item) => item.detectStatus === "error" || !itemHasStudyType(item)
        );
        return { ok: !hasError, cancelled: false, tasks: updatedTasks };
      }

      const hasMismatch = updatedTasks.some((item) => item.studyTypeMismatch);
      const hasError = updatedTasks.some((item) => item.detectStatus === "error");
      return { ok: !hasMismatch && !hasError, cancelled: false, tasks: updatedTasks };
    } catch (err) {
      if (detectRequestRef.current !== requestToken) {
        return { ok: false, cancelled: true, tasks: updatedTasks };
      }
      setBannerAlert({
        summary: autoAssign
          ? "Could not auto-detect study types for one or more files."
          : "Could not validate files against their selected study types.",
        detail: err?.message || "Detection failed. Check the file or try again.",
      });
      return { ok: false, cancelled: false, tasks: updatedTasks };
    } finally {
      if (detectAbortRef.current === abortController) {
        detectAbortRef.current = null;
      }
      if (detectRequestRef.current === requestToken) {
        setDetecting(false);
      }
    }
  }, []);

  const refreshDuplicateFlags = useCallback(async (items, requestId) => {
    if (!items.length) return;
    try {
      const tasksWithHash = await attachHashesToTasks(items);
      const checkItems = tasksWithHash.map((task) => ({
        uploaded_filename: task.relativePath || task.file.name,
        file_hash_sha256: task.fileHashSha256 || "",
      }));
      const duplicateCheck = await checkDeliverableDuplicatesByHash(checkItems, requestId);
      const rows = duplicateCheck?.files || [];
      const keyed = new Map(tasksWithHash.map((task) => [task.itemKey, task]));
      setFileItems((prev) =>
        prev.map((item) => {
          const task = keyed.get(item.itemKey);
          if (!task) return item;
          return applyDuplicateState(
            { ...item, fileHashSha256: task.fileHashSha256 || item.fileHashSha256 || "" },
            duplicateRowForTask(rows, task)
          );
        })
      );
    } catch {
      /* Non-blocking — upload path re-checks before transfer. */
    }
  }, []);

  const processAdditionsAfterWarm = useCallback(
    async (additions) => {
      const ready = additions.filter((item) => deliverableFileReadStatus(item.file) === "ready");
      if (!ready.length) return;
      void refreshDuplicateFlags(ready, newRequestId());
    },
    [refreshDuplicateFlags]
  );

  const warmQueueFiles = useCallback(
    async (additions) => {
      if (!additions.length) return;
      // Background warm — Upload stays disabled until every file is ready.
      setFileItems((prev) =>
        prev.map((item) =>
          additions.some((added) => added.itemKey === item.itemKey)
            ? { ...item, fileReadStatus: "loading", fileReadError: null }
            : item
        )
      );
      await warmDeliverableFiles(
        additions.map((item) => item.file),
        { concurrency: 2 }
      );
      setFileItems((prev) =>
        prev.map((item) => {
          const added = additions.find((candidate) => candidate.itemKey === item.itemKey);
          if (!added) return item;
          const status = deliverableFileReadStatus(item.file);
          return {
            ...item,
            fileReadStatus: status,
            fileReadError: status === "error" ? deliverableFileReadError(item.file) : null,
          };
        })
      );
      await processAdditionsAfterWarm(additions);
    },
    [processAdditionsAfterWarm]
  );

  const appendItemsToQueue = useCallback(
    (rawItems, label) => {
      if (!rawItems.length) return;
      resetUploadSession();
      setPostUploadMinimalUi(false);
      const deduped = deduplicateRelativePaths(rawItems);
      const additions = [];
      const rejected = [];
      const seen = new Set(fileItems.map((item) => item.itemKey));
      for (const item of deduped) {
        const extError = deliverableExtensionError(item.relativePath || item.file?.name);
        if (extError) {
          rejected.push(extError);
          continue;
        }
        const queueItem = createQueueItem(item.file, item.relativePath);
        if (seen.has(queueItem.itemKey)) continue;
        seen.add(queueItem.itemKey);
        additions.push(queueItem);
      }
      if (rejected.length) {
        setBannerAlert({
          summary:
            rejected.length === 1
              ? "1 file was skipped (deliverable upload accepts csv, xls, xlsx, xlsm, and prn only)."
              : `${rejected.length} files were skipped (deliverable upload accepts csv, xls, xlsx, xlsm, and prn only).`,
          detail: rejected.slice(0, 5).join(" · "),
        });
      }
      if (!additions.length) return;
      setFileItems((prev) => [...prev, ...additions]);
      setFolderLabel(label || "");
      if (!rejected.length) {
        setBannerAlert(null);
      }
      void warmQueueFiles(additions);
    },
    [fileItems, resetUploadSession, warmQueueFiles]
  );

  const onItemStudyTypeChange = useCallback((itemKey, studyTypeId) => {
    setFileItems((prev) =>
      prev.map((item) => {
        if (item.itemKey !== itemKey) return item;
        if (!studyTypeId) {
          return {
            ...item,
            studyTypeId: "",
            delivTypeName: "",
            detectStatus: "pending",
            studyTypeMismatch: false,
            suggestedStudyTypeId: "",
            detectError: null,
            detectedTypeName: "",
            detectedExtractorId: "",
            detectedSummary: null,
          };
        }
        const studyName = resolveStudyGroupName(studyTypeId) || String(studyTypeId).trim();
        // Defer server validation until Upload — keep the queue snappy while configuring.
        return {
          ...item,
          studyTypeId: studyName,
          delivTypeName: "",
          detectStatus: "pending",
          studyTypeMismatch: false,
          suggestedStudyTypeId: "",
          detectError: null,
          detectedTypeName: "",
          detectedExtractorId: "",
          detectedSummary: null,
        };
      })
    );
  }, []);

  const onApplySuggestedStudyType = useCallback((itemKey) => {
    setFileItems((prev) =>
      prev.map((item) => {
        if (item.itemKey !== itemKey || !item.suggestedStudyTypeId) return item;
        const studyName = resolveStudyGroupName(item.suggestedStudyTypeId) || item.suggestedStudyTypeId;
        if (!studyName) return item;
        const hasDetect = Boolean(item.detectedTypeName || item.detectedExtractorId);
        const detectRow = {
          ok: true,
          file_role: item.fileRole,
          extractor_id: item.detectedExtractorId,
          deliv_type_name: item.detectedTypeName,
        };
        const matches = hasDetect
          ? deliverableStudyTypeMatches(studyName, item.detectedTypeName, detectRow)
          : false;
        return {
          ...item,
          studyTypeId: studyName,
          delivTypeName: item.detectedTypeName || "",
          studyTypeMismatch: hasDetect ? !matches : false,
          suggestedStudyTypeId: "",
          detectStatus: hasDetect ? (matches ? "done" : "error") : "pending",
          detectError: hasDetect && !matches ? "Suggested study type still does not match this file." : null,
        };
      })
    );
    setBannerAlert(null);
  }, []);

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
    if (detectAbortRef.current) {
      try {
        detectAbortRef.current.abort();
      } catch {
        /* ignore */
      }
      detectAbortRef.current = null;
    }
    setFolderLabel("");
    setFileItems([]);
    setDetecting(false);
    setPostUploadMinimalUi(false);
    resetUploadSession();
  };

  const removeQueueItem = useCallback(
    (itemKey) => {
      setFileItems((prev) => {
        const removed = prev.find((item) => item.itemKey === itemKey);
        if (removed?.file) invalidateDeliverableFileCache(removed.file);
        const next = prev.filter((item) => item.itemKey !== itemKey);
        if (!next.length) setFolderLabel("");
        return next;
      });
      resetUploadSession();
    },
    [resetUploadSession]
  );

  const executeUpload = useCallback(
    async ({
      tasks,
      skipped,
      requestId,
      reportProgress,
      totalBytes,
      duplicateResults = [],
      detectFailures = [],
      allowDuplicateReingest = false,
    }) => {
      setShowDuplicateConfirm(false);
      pendingUploadRef.current = null;
      setLoading(true);

      const skippedDuplicates = Array.isArray(duplicateResults) ? duplicateResults : [];
      const priorFailures = Array.isArray(detectFailures) ? detectFailures : [];
      const totalOutcomeCount = tasks.length + skippedDuplicates.length + priorFailures.length;

      const reporter =
        reportProgress ||
        ((phases) =>
          setUploadProgress({
            done: 0,
            total: totalOutcomeCount,
            phase: "parsing",
            phases,
          }));

      let stopServerWait = null;

      try {
        if (!tasks.length) {
          if (reportProgress) {
            reporter({ reading: 100, parsing: 100, writing: 100 });
            await animateProgressToFull(reporter);
          } else {
            setUploadProgress({ done: totalOutcomeCount, total: totalOutcomeCount, phase: "done" });
          }
          commitDeliverableUploadResult({
            registered: skippedDuplicates,
            parseErrors: priorFailures,
            skipped,
            total_files: fileItems.length,
            request_id: requestId,
          });
          return;
        }

        if (reportProgress) {
          reporter({ reading: 100, parsing: 48, writing: 0 });
        } else {
          setUploadProgress({ done: 0, total: totalOutcomeCount, phase: "parsing" });
        }

        const cachedFiles = await Promise.all(
          tasks.map((item) => getCachedDeliverableFile(item.file))
        );

        const uploadOptions = {
          fallback_as_supporting_file: fallbackAsSupportingFile,
          save_worksheet_embedded_images: DELIVERABLE_SAVE_WORKSHEET_EMBEDDED_IMAGES_ENABLED,
          embedded_image_worksheet_blacklist: DELIVERABLE_EMBEDDED_IMAGE_WORKSHEET_BLACKLIST,
          allow_duplicate_reingest: allowDuplicateReingest,
          file_overrides: tasks.map((item) => ({
            deliv_type_name: item.detectedTypeName || item.delivTypeName || "",
            project_code: deliverableProjectCodeForItem(item),
            location_id: item.locationId.trim(),
            movement_override: deliverableMovementForItem(item) || "",
            extractor_id: uploadExtractorIdForItem(item),
            store_as_asset: Boolean(
              fallbackAsSupportingFile
              && (
                studyGroupStoresAsAsset(item.studyTypeId)
                || item.fileRole === "asset"
                || item.detectedExtractorId === "project_asset"
              )
            ),
            file_role:
              fallbackAsSupportingFile
              && (
                studyGroupStoresAsAsset(item.studyTypeId)
                || item.fileRole === "asset"
                || item.detectedExtractorId === "project_asset"
              )
                ? "asset"
                : "",
          })),
        };
        const uploadProgressHandlers = {
          onUploadProgress: reportProgress
            ? ({ loaded, total }) => {
                const byteTotal = total || totalBytes || 1;
                reporter(phasesFromNetworkUploadBytes(loaded, byteTotal));
                if (loaded >= byteTotal && !stopServerWait) {
                  reporter({ reading: 100, parsing: 100, writing: 0 });
                  stopServerWait = startServerWaitProgress(reporter);
                }
              }
            : undefined,
          onJobStatus: reportProgress
            ? (status) => {
                if (status.status === "running" && !stopServerWait) {
                  reporter({ reading: 100, parsing: 100, writing: 0 });
                  stopServerWait = startServerWaitProgress(reporter);
                }
              }
            : undefined,
        };
        const runUpload = DELIVERABLE_ASYNC_RUST_UPLOAD_ENABLED
          ? uploadDeliverableFilesAsync
          : uploadDeliverableFiles;
        const uploadResult = await runUpload(
          cachedFiles,
          uploadOptions,
          requestId,
          uploadProgressHandlers,
        );
        stopServerWait?.();

        const uploadedRegistered = (uploadResult.registered || []).filter((row) => row.ok !== false);
        const registered = [...skippedDuplicates, ...uploadedRegistered];
        const parseErrors = [
          ...priorFailures,
          ...(uploadResult.registered || [])
            .filter((row) => row.ok === false)
            .map((row) => ({
              ...row,
              error: friendlyDeliverableFailure(row.error),
            })),
        ];

        if (reportProgress) {
          reporter({ reading: 100, parsing: 100, writing: 90 });
          await animateProgressToFull(reporter);
        } else {
          setUploadProgress({ done: totalOutcomeCount, total: totalOutcomeCount, phase: "done" });
        }

        commitDeliverableUploadResult({
          registered,
          parseErrors,
          skipped,
          total_files: fileItems.length,
          request_id: uploadResult.request_id || requestId,
        });
      } catch (err) {
        stopServerWait?.();
        const { summary, technical } = friendlyTopLevelApiError(err, requestId);
        setBannerAlert({
          summary: `Upload failed. ${summary}`,
          technical,
        });
        setUploadProgress(null);
      } finally {
        setLoading(false);
      }
    },
    [commitDeliverableUploadResult, fileItems.length, fallbackAsSupportingFile]
  );

  const continueAfterDuplicateCheck = useCallback(
    async ({
      tasks,
      skipped,
      requestId,
      reportProgress,
      totalBytes,
      includeDuplicates = false,
      uploadTasks: initialUploadTasks = null,
      duplicateResults: initialDuplicateResults = [],
    }) => {
      let uploadTasks = includeDuplicates ? tasks : (initialUploadTasks ?? tasks);
      let duplicateResults = includeDuplicates ? [] : initialDuplicateResults;
      let detectFailures = [];

      const emitProgress = (phases) => {
        if (typeof reportProgress === "function") reportProgress(phases);
      };

      const runValidation = async (candidates, progressStart) => {
        const progressBase = progressStart || { reading: 100, parsing: 24, writing: 0 };
        emitProgress(progressBase);
        const validation = await validateTasksForUpload(candidates, requestId, (index, total) => {
          const ratio = total > 0 ? (index + 0.5) / total : 0;
          emitProgress({
            reading: 100,
            parsing: Math.min(44, (progressBase.parsing || 24) + ratio * 20),
            writing: 0,
          });
        });
        return validation;
      };

      if (!includeDuplicates) {
        const needsValidation = uploadTasks.length
          ? autoDetectStudyType
            ? uploadTasks.some((item) => !isAutoDetectReady(item))
            : true
          : false;
        if (needsValidation) {
          const validation = await runValidation(uploadTasks, { reading: 100, parsing: 24, writing: 0 });
          if (validation.cancelled) {
            setBannerAlert({ summary: "Upload was cancelled. Click Upload to try again." });
            return;
          }
          emitProgress({ reading: 100, parsing: 45, writing: 0 });
          if (autoDetectStudyType) {
            const ready = validation.tasks.filter(isAutoDetectReady);
            detectFailures = validation.tasks
              .filter((item) => !isAutoDetectReady(item))
              .map(buildDetectFailureResult);
            uploadTasks = ready;
            if (!ready.length && detectFailures.length) {
              await executeUpload({
                tasks: [],
                skipped,
                requestId,
                reportProgress,
                totalBytes: 1,
                duplicateResults,
                detectFailures,
                allowDuplicateReingest: includeDuplicates,
              });
              return;
            }
          } else if (!validation.ok) {
            setBannerAlert({
              summary: "Upload blocked: one or more files do not match the selected study type.",
              detail: "Fix the study type selection, use a suggestion, or remove mismatched files.",
            });
            return;
          } else {
            uploadTasks = validation.tasks;
          }
        } else if (uploadTasks.length) {
          emitProgress({ reading: 100, parsing: 45, writing: 0 });
        }
      } else {
        const needsValidation = autoDetectStudyType
          ? tasks.some((item) => !isAutoDetectReady(item))
          : true;
        if (needsValidation) {
          const validation = await runValidation(tasks, { reading: 20, parsing: 8, writing: 0 });
          if (validation.cancelled) {
            setBannerAlert({ summary: "Upload was cancelled. Click Upload to try again." });
            return;
          }
          emitProgress({ reading: 100, parsing: 45, writing: 0 });
          if (autoDetectStudyType) {
            const ready = validation.tasks.filter(isAutoDetectReady);
            detectFailures = validation.tasks
              .filter((item) => !isAutoDetectReady(item))
              .map(buildDetectFailureResult);
            uploadTasks = ready;
            if (!ready.length && detectFailures.length) {
              await executeUpload({
                tasks: [],
                skipped,
                requestId,
                reportProgress,
                totalBytes: 1,
                duplicateResults: [],
                detectFailures,
                allowDuplicateReingest: includeDuplicates,
              });
              return;
            }
          } else if (!validation.ok) {
            setBannerAlert({
              summary: "Upload blocked: one or more files do not match the selected study type.",
              detail: "Fix the study type selection, use a suggestion, or remove mismatched files.",
            });
            return;
          } else {
            uploadTasks = validation.tasks;
          }
        } else {
          emitProgress({ reading: 100, parsing: 45, writing: 0 });
        }
        duplicateResults = [];
      }

      const uploadBytes = uploadTasks.reduce((acc, item) => acc + item.file.size, 0);
      await executeUpload({
        tasks: uploadTasks,
        skipped: [
          ...skipped,
          ...duplicateResults.map(
            (row) => `${row.uploaded_filename}: already uploaded (duplicate skipped)`
          ),
        ],
        requestId,
        reportProgress,
        totalBytes: includeDuplicates ? totalBytes : uploadBytes || 1,
        duplicateResults,
        detectFailures,
        allowDuplicateReingest: includeDuplicates,
      });
    },
    [autoDetectStudyType, executeUpload, validateTasksForUpload]
  );

  const onUpload = useCallback(
    async (forceDuplicateUpload = false) => {
      const force = forceDuplicateUpload === true;
      if ((!force && !canUpload) || uploadBusyRef.current) return;
      awaitingDuplicateConfirmRef.current = false;

      if (!autoDetectStudyType && fileItems.some((item) => !itemHasStudyType(item))) {
        setBannerAlert({
          summary: "Choose a study type for every file before uploading.",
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

        uploadBusyRef.current = true;
        setLoading(true);
        const reportProgress = createPhasedProgressReporter(setUploadProgress, totalBytes);
        reportProgress(createUploadPhaseState());

        // Ensure files are in memory before hash / detect / upload (one read per file).
        reportProgress({ reading: 8, parsing: 2, writing: 0 });
        setFileItems((prev) =>
          prev.map((item) =>
            tasks.some((task) => task.itemKey === item.itemKey)
              ? { ...item, fileReadStatus: "loading", fileReadError: null }
              : item
          )
        );
        await warmDeliverableFiles(
          tasks.map((item) => item.file),
          { concurrency: 2 }
        );
        const warmFailed = tasks.filter(
          (task) => deliverableFileReadStatus(task.file) === "error"
        );
        setFileItems((prev) =>
          prev.map((item) => {
            const task = tasks.find((candidate) => candidate.itemKey === item.itemKey);
            if (!task) return item;
            const status = deliverableFileReadStatus(item.file);
            return {
              ...item,
              fileReadStatus: status,
              fileReadError: status === "error" ? deliverableFileReadError(item.file) : null,
            };
          })
        );
        if (warmFailed.length) {
          setBannerAlert({
            summary:
              warmFailed.length === 1
                ? "Could not read 1 file."
                : `Could not read ${warmFailed.length} files.`,
            technical: warmFailed
              .slice(0, 5)
              .map((task) => `${task.relativePath}: ${deliverableFileReadError(task.file) || "Read failed"}`)
              .join(" · "),
          });
          return;
        }

        let duplicateResults = [];
        let uploadTasks = tasks;

        // Hash + duplicate check first — skip network upload when content already exists.
        if (!force) {
          setCheckingDuplicates(true);
          reportProgress({ reading: 12, parsing: 4, writing: 0 });
          try {
            const tasksWithHash = await attachHashesToTasks(tasks);
            tasks.splice(0, tasks.length, ...tasksWithHash);

            const checkItems = tasks.map((task) => ({
              uploaded_filename: task.relativePath || task.file.name,
              file_hash_sha256: task.fileHashSha256 || "",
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

            const duplicateTasks = tasks.filter((task) => {
              const row = duplicateRowForTask(rows, task);
              return !!row?.is_previously_uploaded;
            });
            uploadTasks = tasks.filter((task) => !duplicateTasks.includes(task));
            duplicateResults = duplicateTasks.map((task) =>
              buildSkippedDuplicateResult(task, duplicateRowForTask(rows, task))
            );

            reportProgress({ reading: 100, parsing: 18, writing: 0 });

            if (duplicateTasks.length > 0) {
              awaitingDuplicateConfirmRef.current = true;
              pendingUploadRef.current = {
                tasks,
                skipped,
                requestId,
                reportProgress,
                totalBytes,
                uploadTasks,
                duplicateResults,
              };
              setDuplicateNewFileCount(uploadTasks.length);
              setDuplicateFiles(
                duplicateTasks.map((task) => ({
                  itemKey: task.itemKey,
                  relativePath: task.relativePath || task.file?.name,
                  existingCount: Number(
                    duplicateRowForTask(rows, task)?.existing_count || task.existingCount || 0
                  ),
                }))
              );
              // Stop active progress immediately while the duplicate modal is on-screen.
              setLoading(false);
              setUploadProgress(null);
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
          }
        }

        await continueAfterDuplicateCheck({
          tasks,
          skipped,
          requestId,
          reportProgress,
          totalBytes,
          uploadTasks: force ? tasks : uploadTasks,
          duplicateResults: force ? [] : duplicateResults,
          includeDuplicates: force,
        });
      } catch (err) {
        setBannerAlert({
          summary: "Upload failed.",
          technical: err?.message || String(err),
        });
      } finally {
        uploadBusyRef.current = false;
        if (awaitingDuplicateConfirmRef.current) return;
        setLoading(false);
        window.setTimeout(() => setUploadProgress(null), 500);
      }
    },
    [autoDetectStudyType, canUpload, continueAfterDuplicateCheck, fileItems, uploadLimits]
  );

  const resumePendingDuplicateUpload = useCallback(
    (includeDuplicates) => {
      const pending = pendingUploadRef.current;
      awaitingDuplicateConfirmRef.current = false;
      setShowDuplicateConfirm(false);
      setDuplicateNewFileCount(0);
      pendingUploadRef.current = null;
      if (!pending) {
        if (includeDuplicates) void onUpload(true);
        return;
      }

      const tasksForUpload = includeDuplicates ? pending.tasks : pending.uploadTasks || [];
      const progressBytes = includeDuplicates
        ? pending.totalBytes
        : tasksForUpload.reduce((acc, item) => acc + item.file.size, 0) || 1;

      uploadBusyRef.current = true;
      setBannerAlert(null);
      setResult(null);
      setLoading(true);
      const reportProgress = createPhasedProgressReporter(setUploadProgress, progressBytes);
      reportProgress({ reading: 100, parsing: 20, writing: 0 });
      const confirmRequestId = newRequestId();

      void continueAfterDuplicateCheck({
        tasks: pending.tasks,
        skipped: pending.skipped,
        totalBytes: progressBytes,
        requestId: confirmRequestId,
        reportProgress,
        includeDuplicates,
        uploadTasks: includeDuplicates ? undefined : pending.uploadTasks,
        duplicateResults: includeDuplicates ? [] : pending.duplicateResults,
      })
        .catch((err) => {
          setBannerAlert({
            summary: includeDuplicates
              ? "Upload failed after confirming duplicates."
              : "Upload failed after skipping duplicates.",
            technical: err?.message || String(err),
          });
        })
        .finally(() => {
          uploadBusyRef.current = false;
          setLoading(false);
          window.setTimeout(() => setUploadProgress(null), 500);
        });
    },
    [continueAfterDuplicateCheck, onUpload]
  );

  const onConfirmDuplicateUpload = useCallback(() => {
    resumePendingDuplicateUpload(true);
  }, [resumePendingDuplicateUpload]);

  const onSkipDuplicateUpload = useCallback(() => {
    resumePendingDuplicateUpload(false);
  }, [resumePendingDuplicateUpload]);

  const onCancelDuplicateUpload = useCallback(() => {
    awaitingDuplicateConfirmRef.current = false;
    setShowDuplicateConfirm(false);
    setDuplicateFiles([]);
    setDuplicateNewFileCount(0);
    pendingUploadRef.current = null;
    setLoading(false);
    setUploadProgress(null);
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
    autoDetectStudyType,
    fallbackAsSupportingFile,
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
    studyTypeTopFolders: [],
    deliverableStudyTypeGroupsForTopFolder: () => [],
    studyTypeTopFolderForId: () => "",
    getStudyTypeTopFolder: () => "",
    getDeliverableStudyType,
    onItemStudyTypeChange,
    onApplySuggestedStudyType,
    deliverableStudyTypeCascaderLabel,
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
    queueReadingFiles,
    hasFileReadError,
    allFilesRead,
    hasStudyTypeMismatch,
    hasDetectError,
    uploadProgress,
    bannerAlert,
    result,
    canUpload,
    onUpload,
    uploadWaitingForReconnect: false,
    hasActiveSession,
    postUploadMinimalUi,
    onDownloadManualTemplate,
    showDbValidationTab: false,
    showBtDataVisualTab: false,
    dbValidationOpen: false,
    dataVisualOpen: false,
    showDuplicateConfirm,
    duplicateFiles,
    duplicateNewFileCount,
    onConfirmDuplicateUpload,
    onSkipDuplicateUpload,
    onCancelDuplicateUpload,
    deliverableFileKey,
    removeQueueItem,
  };
}
