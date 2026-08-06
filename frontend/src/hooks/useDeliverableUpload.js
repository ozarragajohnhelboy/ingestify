import { useCallback, useMemo, useRef, useState } from "react";
import { fetchUploadLimits } from "../api/upload.js";
import {
  checkDeliverableDuplicatesByHash,
  detectDeliverableFiles,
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
import {
  DELIVERABLE_AUTODETECT_STUDY_TYPE_ENABLED,
  DELIVERABLE_FALLBACK_AS_SUPPORTING_FILE_ENABLED,
  DELIVERABLE_UPLOAD_ENABLED,
} from "../lib/featureFlags.js";
import { deliverableExtensionError } from "../lib/deliverableExtensions.js";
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
  phasesFromBytes,
} from "../lib/uploadProgress.js";

/** Short client timeout for study-type detect — backend also caps per file. */
const DELIVERABLE_DETECT_TIMEOUT_MS = 45000;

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
    suggestedStudyTypeId: "",
    isPreviouslyUploaded: false,
    existingCount: 0,
    fileHashSha256: "",
    movementFromFilename: fromFile,
    requiresMovementChoice: Boolean(isDeliverablePrnFile(path) && !fromFile),
    movementOverride: fromFile || "",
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
      detectError: row?.error || "Could not detect file metadata.",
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
  const hashes = await sha256HexOfFiles(missingIndexes.map((index) => tasks[index].file));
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
  const [uploadLimits, setUploadLimits] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [showDuplicateConfirm, setShowDuplicateConfirm] = useState(false);
  const [duplicateFiles, setDuplicateFiles] = useState([]);
  const [checkingDuplicates, setCheckingDuplicates] = useState(false);

  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);
  const detectRequestRef = useRef(0);
  const detectAbortRef = useRef(null);
  const uploadBusyRef = useRef(false);
  const pendingUploadRef = useRef(null);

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
  // Study-type validation runs on Upload click (manual mode) or after auto-detect finishes.
  const canUpload =
    isDeliverableUpload &&
    fileItems.length > 0 &&
    (autoDetectStudyType ? !hasMissingStudyType && !hasDetectError : !hasMissingStudyType) &&
    destinationReady &&
    !loading &&
    !checkingDuplicates &&
    !detecting &&
    !queueDetecting;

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
          // One detect call per file — never fire a second unhinted detect on failure
          // (that doubled Excel load and crashed CPU/memory on wrong study types).
          // Auto-detect: no hints (backend fast_rank). Manual: hinted by selected study.
          const hints = autoAssign ? [] : [extractorHintsForItem(task)];
          const detectResult = await detectDeliverableFiles(
            [task.file],
            {
              project_code: task.projectId || "",
              location_id: task.locationId || "",
              extractor_hints: hints,
              fallback_as_supporting_file: DELIVERABLE_FALLBACK_AS_SUPPORTING_FILE_ENABLED,
            },
            requestId,
            { timeoutMs: DELIVERABLE_DETECT_TIMEOUT_MS, signal: abortController?.signal }
          );
          row = detectResult.files?.[0] || null;
        } catch (err) {
          // Fail soft — mark the file, keep the rest of the queue usable.
          detectError = err?.name === "CanceledError" || err?.code === "ERR_CANCELED"
            ? "Detection cancelled."
            : (err?.message || "Detection failed.");
          row = null;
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

  const appendItemsToQueue = useCallback(
    (rawItems, label) => {
      if (!rawItems.length) return;
      resetUploadSession();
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
              ? "One file was not added to the queue."
              : `${rejected.length} file(s) were not added to the queue.`,
          detail: rejected.slice(0, 5).join(" · "),
        });
      }
      if (!additions.length) return;
      setFileItems((prev) => [...prev, ...additions]);
      setFolderLabel(label || "");
      setBannerAlert(null);
      void refreshDuplicateFlags(additions, newRequestId());
      // Lightweight auto-detect on add — fail-soft, never blocks the app shell.
      if (DELIVERABLE_AUTODETECT_STUDY_TYPE_ENABLED) {
        void validateTasksForUpload(additions, newRequestId()).catch(() => {
          /* errors already applied per-file / banner inside validate */
        });
      }
    },
    [fileItems, refreshDuplicateFlags, resetUploadSession, validateTasksForUpload]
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
    async ({ tasks, skipped, requestId, reportProgress, totalBytes, duplicateResults = [] }) => {
      setShowDuplicateConfirm(false);
      pendingUploadRef.current = null;
      setLoading(true);

      const skippedDuplicates = Array.isArray(duplicateResults) ? duplicateResults : [];
      const totalOutcomeCount = tasks.length + skippedDuplicates.length;

      const reporter =
        reportProgress ||
        ((phases) =>
          setUploadProgress({
            done: 0,
            total: totalOutcomeCount,
            phase: "parsing",
            phases,
          }));

      try {
        if (!tasks.length) {
          if (reportProgress) {
            reporter({ reading: 100, parsing: 100, writing: 100 });
            await animateProgressToFull(reporter);
          } else {
            setUploadProgress({ done: totalOutcomeCount, total: totalOutcomeCount, phase: "done" });
          }
          setResult({
            registered: skippedDuplicates,
            parseErrors: [],
            skipped,
            total_files: fileItems.length,
            request_id: requestId,
          });
          return;
        }

        if (reportProgress) {
          reporter({ reading: 100, parsing: 72, writing: 0 });
        } else {
          setUploadProgress({ done: 0, total: totalOutcomeCount, phase: "parsing" });
        }

        const uploadResult = await uploadDeliverableFiles(
          tasks.map((item) => item.file),
          {
            fallback_as_supporting_file: fallbackAsSupportingFile,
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
          },
          requestId,
          {
            onUploadProgress: reportProgress
              ? ({ loaded, total }) => {
                  const byteTotal = total || totalBytes || 1;
                  reporter(phasesFromBytes(loaded, byteTotal));
                }
              : undefined,
          }
        );

        const uploadedRegistered = (uploadResult.registered || []).filter((row) => row.ok !== false);
        const registered = [...skippedDuplicates, ...uploadedRegistered];
        const parseErrors = (uploadResult.registered || []).filter((row) => row.ok === false);

        if (reportProgress) {
          reporter({ reading: 100, parsing: 100, writing: 90 });
          await animateProgressToFull(reporter);
        } else {
          setUploadProgress({ done: totalOutcomeCount, total: totalOutcomeCount, phase: "done" });
        }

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

      if (fileItems.some((item) => !itemHasStudyType(item))) {
        setBannerAlert({
          summary: autoDetectStudyType
            ? "Upload blocked: study type could not be auto-detected for every file."
            : "Upload blocked: choose a study type for every file before uploading.",
          detail: autoDetectStudyType
            ? "Remove failed files or re-add them to retry detection."
            : undefined,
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

        // Validate / auto-detect study types only for files that still need uploading.
        if (!force) {
          const needsValidation = uploadTasks.length
            ? autoDetectStudyType
              ? uploadTasks.some(
                  (item) =>
                    item.detectStatus !== "done"
                    || !itemHasStudyType(item)
                    || !item.detectedExtractorId
                )
              : true
            : false;
          if (needsValidation) {
            reportProgress({ reading: 100, parsing: 24, writing: 0 });
            const validation = await validateTasksForUpload(uploadTasks, requestId, (index, total) => {
              const ratio = total > 0 ? (index + 0.5) / total : 0;
              reportProgress({
                reading: 100,
                parsing: Math.min(44, 24 + ratio * 20),
                writing: 0,
              });
            });
            if (validation.cancelled) return;
            reportProgress({ reading: 100, parsing: 45, writing: 0 });
            if (!validation.ok) {
              setBannerAlert({
                summary: autoDetectStudyType
                  ? "Upload blocked: auto-detect could not identify the study type for one or more files."
                  : "Upload blocked: one or more files do not match the selected study type.",
                detail: autoDetectStudyType
                  ? "Remove those files or try again. Detection failures never crash the app."
                  : "Fix the study type selection, use a suggestion, or remove mismatched files.",
              });
              return;
            }
            uploadTasks = validation.tasks;
          } else if (uploadTasks.length) {
            reportProgress({ reading: 100, parsing: 45, writing: 0 });
          }
        } else {
          const needsValidation = autoDetectStudyType
            ? tasks.some(
                (item) =>
                  item.detectStatus !== "done"
                  || !itemHasStudyType(item)
                  || !item.detectedExtractorId
              )
            : true;
          if (needsValidation) {
            reportProgress({ reading: 20, parsing: 8, writing: 0 });
            const validation = await validateTasksForUpload(tasks, requestId, (index, total) => {
              const ratio = total > 0 ? (index + 0.5) / total : 0;
              reportProgress({
                reading: 100,
                parsing: Math.min(44, 8 + ratio * 36),
                writing: 0,
              });
            });
            if (validation.cancelled) return;
            reportProgress({ reading: 100, parsing: 45, writing: 0 });
            if (!validation.ok) {
              setBannerAlert({
                summary: autoDetectStudyType
                  ? "Upload blocked: auto-detect could not identify the study type for one or more files."
                  : "Upload blocked: one or more files do not match the selected study type.",
                detail: autoDetectStudyType
                  ? "Remove those files or try again. Detection failures never crash the app."
                  : "Fix the study type selection, use a suggestion, or remove mismatched files.",
              });
              return;
            }
            uploadTasks = validation.tasks;
          } else {
            reportProgress({ reading: 100, parsing: 45, writing: 0 });
          }
        }

        const uploadBytes = uploadTasks.reduce((acc, item) => acc + item.file.size, 0);
        await executeUpload({
          tasks: force ? tasks : uploadTasks,
          skipped: [
            ...skipped,
            ...duplicateResults.map(
              (row) => `${row.uploaded_filename}: already uploaded (duplicate skipped)`
            ),
          ],
          requestId,
          reportProgress,
          totalBytes: force ? totalBytes : uploadBytes || 1,
          duplicateResults: force ? [] : duplicateResults,
        });
      } finally {
        uploadBusyRef.current = false;
        setLoading(false);
        setUploadProgress(null);
      }
    },
    [autoDetectStudyType, canUpload, executeUpload, fileItems, uploadLimits, validateTasksForUpload]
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
    deliverableFileKey,
    removeQueueItem,
  };
}
