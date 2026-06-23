// metrocountUpload.js
// MetroCount TXT Upload logic and helpers
// All MetroCount-specific code is isolated here for clarity and maintainability.

import { getBaseName, getExtension, parseProjectInput } from "../lib/uploadClassification.js";
import { sha256HexOfFiles } from "../lib/fileHash.js";
import {
  METROCOUNT_NO_PROJECT_ID,
  metrocountProjectDisplayLabel,
  resolveMetrocountProjectRef,
} from "../lib/uploadConstants.js";
import { newRequestId } from "../lib/executeResumableUpload.js";
import { processMetrocountBulkAsync } from "../api/metrocount.js";
import { waitForJob } from "../api/jobs.js";
import { friendlyTopLevelApiError, isRetryableUploadTimeoutError } from "../lib/uploadErrors.js";
import { METROCOUNT_JOB_WAIT_TIMEOUT_MS } from "../lib/uploadTimeouts.js";

const CLASS_MOVEMENT_PAIR_OPTIONS = new Set(["NT/ST", "ST/NT", "ET/WT", "WT/ET"]);
const VOLUME_MOVEMENT_OPTIONS = new Set(["NT", "ST", "ET", "WT"]);
const INPUT_A_BOUND_RE = /north\s*bound|south\s*bound|east\s*bound|west\s*bound|northbound|southbound|eastbound|westbound/i;
const INPUT_A_LINE_RE = /Input\s+A:\s*\d+\s*-\s*(.*?)\s*-\s*Lane=/i;
const TWO_TUBE_SITE_BOUND_RE = /\.([nesw]{2})\./i;
const TWO_TUBE_HEADER_LINE1_RE = /\b\d{2}\s+\d{4}\s+\d{6}\s+2400\s+\d{6}\s+\d{4}\s+\d{2}\s+2\b/;
const TWO_TUBE_HEADER_LINE1_ALT_RE = /\b\d{2}\s+0000\s+\d{6}\b/;
const TWO_TUBE_HEADER_NUMERIC_SITE_RE = /^\d{8,9}\s+\d{8,9}\s+/;
const TWO_TUBE_HEADER_LINE2_RE = /^(?:\d{4}\s+){4,}24000000\s*$/;
const TWO_TUBE_HEADER_LINE2_ALT_RE = /^(?:\d{4}\s+){4,}\d{8}\s*$/;
const TWO_TUBE_ROW_RE = /^\d{2}\s+\d{2}\s+2\s+\d{4}\s+\d+\s+\d+\s*$/;
const TWO_TUBE_ROW_ZERO_RE = /^\d{2}\s+\d{2}\s+0\s+\d{4}\s+\d+\s*$/;
const TWO_TUBE_DATA_ROW_RE = /^\d{2}\s+\d{2}\s+[02]\s+\d{4}\s+\d+(?:\s+\d+)?\s*$/;
const MC_BULK_MAX_FILES_PER_REQUEST = 24;

function normalizeUploadFileName(name) {
  return String(name || "").trim().toLowerCase();
}

function acceptedRowByFileName(acceptedRows) {
  return new Map(
    (acceptedRows || []).map((row) => [normalizeUploadFileName(row.file_name), row]),
  );
}

function metrocountJobIncompleteError(status) {
  const terminalStatus = String(status?.status || "").toLowerCase();
  if (terminalStatus === "completed") return null;
  return {
    summary: terminalStatus === "failed"
      ? "MetroCount job failed."
      : "MetroCount job did not complete.",
    technical: status?.error || `Job ended with status: ${terminalStatus || "unknown"}.`,
  };
}
const MC_BULK_GROUP_CONCURRENCY = 3;
const MC_PROGRESS_HOLD_PCT = 97;
const MC_PROGRESS_FINAL_TICK_MS = 40;
const MC_PROGRESS_FINAL_PAUSE_MS = 140;
const MC_JOB_POLL_INTERVAL_MS = 1000;

function mergeMetrocountRetryResult(prev, batch) {
  if (!prev) return batch;
  const retriedPaths = new Set(
    (batch.txtItems || []).map((item) => String(item.fileName || item.file?.name || "")),
  );
  const remainingErrors = (prev.errorItems || []).filter(
    (item) => !retriedPaths.has(String(item.path || "")),
  );
  return {
    ...prev,
    uploaded: [...(prev.uploaded || []), ...(batch.uploaded || [])],
    dbRows: [...(prev.dbRows || []), ...(batch.dbRows || [])],
    errorItems: [...remainingErrors, ...(batch.errorItems || [])],
    skipped: [...(prev.skipped || []), ...(batch.skipped || [])],
    total_files: prev.total_files || batch.total_files || 0,
    bucket: "database",
  };
}

function buildMetrocountRetryQueue(txtItems, errorItems, projectId, projectIdNotApplicable) {
  const failedPaths = new Set(
    (errorItems || []).map((item) => String(item.path || "").toLowerCase()),
  );
  if (!failedPaths.size) return [];
  return txtItems
    .filter((item) => failedPaths.has(String(item.fileName || item.file?.name || "").toLowerCase()))
    .map((item) => ({
      ...item,
      projectId,
      projectIdNotApplicable,
    }));
}

function shouldFlagMetrocountNetworkIssue(err, errorItem = null) {
  if (isLikelyNetworkError(err)) return true;
  if (errorItem && isRetryableUploadTimeoutError(errorItem)) return true;
  return false;
}

function delay(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function isLikelyNetworkError(err) {
  if (!err) return false;
  const status = Number(err?.response?.status || 0);
  if (status > 0) return false;
  const code = String(err?.code || "").toUpperCase();
  const message = String(err?.message || "").toLowerCase();
  if (code === "ERR_NETWORK" || code === "ECONNABORTED") return true;
  return (
    message.includes("network error")
    || message.includes("failed to fetch")
    || message.includes("load failed")
    || message.includes("offline")
    || message.includes("timeout")
  );
}

function isRetryAbortError(err) {
  return String(err?.code || "") === "MC_RETRY_ABORT";
}

function createMetrocountPhaseState() {
  return { reading: 0, parsing: 0, writing: 0 };
}

function metrocountPhasesFromJobProgress(progress) {
  const phase = String(progress?.phase || "").toLowerCase();
  const percent = Math.max(0, Math.min(100, Number(progress?.percent) || 0));
  if (phase === "writing") {
    return { reading: 100, parsing: 100, writing: percent };
  }
  if (phase === "parsing") {
    return { reading: 100, parsing: percent, writing: 0 };
  }
  return { reading: 100, parsing: 0, writing: 0 };
}

function aggregateMetrocountPhases(items, phaseStateByKey, itemProgressKey) {
  let reading = 0;
  let parsing = 0;
  let writing = 0;
  let total = 0;
  for (const item of items) {
    const size = Number(item?.file?.size) || 0;
    if (size <= 0) continue;
    const phases = phaseStateByKey.get(itemProgressKey(item)) || createMetrocountPhaseState();
    reading += phases.reading * size;
    parsing += phases.parsing * size;
    writing += phases.writing * size;
    total += size;
  }
  if (total <= 0) return createMetrocountPhaseState();
  return {
    reading: reading / total,
    parsing: parsing / total,
    writing: writing / total,
  };
}

function metrocountOverallPct(phases) {
  return (phases.reading + phases.parsing + phases.writing) / 3;
}

function metrocountActivePhase(phases) {
  if (phases.reading < 100) return "reading";
  if (phases.parsing < 100) return "parsing";
  if (phases.writing < 100) return "writing";
  return "writing";
}

function metrocountPhaseLabel(phase) {
  if (phase === "reading") return "Reading data";
  if (phase === "parsing") return "Parsing data";
  if (phase === "writing") return "Writing to DB";
  return "Processing";
}

function buildMetrocountUploadProgress(totalBytes, phases) {
  const safePhases = phases || createMetrocountPhaseState();
  const pct = metrocountOverallPct(safePhases);
  return {
    total: totalBytes,
    done: (pct / 100) * totalBytes,
    phases: safePhases,
    activePhase: metrocountActivePhase(safePhases),
    activeLabel: metrocountPhaseLabel(metrocountActivePhase(safePhases)),
  };
}

async function animateMetrocountProgressToFull(totalBytes, setUploadProgress) {
  if (!(totalBytes > 0)) return;
  const steps = 8;
  for (let i = 1; i <= steps; i += 1) {
    const ratio = i / steps;
    const phases = {
      reading: 100,
      parsing: 100,
      writing: Math.min(100, 85 + ratio * 15),
    };
    setUploadProgress(buildMetrocountUploadProgress(totalBytes, phases));
    await delay(MC_PROGRESS_FINAL_TICK_MS);
  }
  setUploadProgress(buildMetrocountUploadProgress(totalBytes, {
    reading: 100,
    parsing: 100,
    writing: 100,
  }));
  await delay(MC_PROGRESS_FINAL_PAUSE_MS);
}

function isTwoTubeDataRow(line) {
  const safe = String(line || "").trim();
  return TWO_TUBE_DATA_ROW_RE.test(safe)
    || TWO_TUBE_ROW_RE.test(safe)
    || TWO_TUBE_ROW_ZERO_RE.test(safe);
}

function looksLikeTwoTubeHeader(lines) {
  const sample = lines.slice(0, 6);
  const hasFirst = sample.some(
    (line) =>
      TWO_TUBE_HEADER_LINE1_RE.test(line)
      || TWO_TUBE_HEADER_LINE1_ALT_RE.test(line)
      || TWO_TUBE_HEADER_NUMERIC_SITE_RE.test(line)
  );
  const hasSecond = sample.some(
    (line) => TWO_TUBE_HEADER_LINE2_RE.test(line) || TWO_TUBE_HEADER_LINE2_ALT_RE.test(line)
  );
  return hasFirst && hasSecond;
}

function isTwoTubeVolumeContent(lines) {
  const sample = lines.slice(0, 20);
  return looksLikeTwoTubeHeader(sample) || sample.some((line) => isTwoTubeDataRow(line));
}

function movementFromFilename(fileName) {
  const stem = getBaseName(fileName).replace(/\.[^/.]+$/, "").trim();
  const parts = stem.split(/[\s_-]+/).filter(Boolean);
  if (parts.length < 2) return null;
  const token = parts[1].toUpperCase();
  // Accept N/S/E/W with optional B (bound suffix like NB, EB) and optional digit (NB1, E2)
  const match = token.match(/^([NSEW])B?\d*$/);
  if (!match) return null;
  const dir = match[1];
  return {
    N: "NT",
    S: "ST",
    E: "ET",
    W: "WT",
  }[dir] || null;
}

function normalizeMovementPair(value) {
  const next = (value || "")
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/_/g, "/")
    .replace(/-/g, "/");
  return CLASS_MOVEMENT_PAIR_OPTIONS.has(next) ? next : "";
}

function normalizeVolumeMovement(value) {
  const next = String(value || "").toUpperCase().trim();
  return VOLUME_MOVEMENT_OPTIONS.has(next) ? next : "";
}

function normalizeMovementSelection(value, kind) {
  if (String(kind || "").toLowerCase() === "volume") {
    return normalizeVolumeMovement(value);
  }
  return normalizeMovementPair(value);
}

async function detectVolumeRequiresDirectionChoice(file, fileName) {
  if (movementFromFilename(fileName)) return false;
  try {
    const head = await file.slice(0, 65536).text();
    const lines = head
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 12);
    if (isTwoTubeVolumeContent(lines)) {
      const siteLine = lines[0] || "";
      if (TWO_TUBE_SITE_BOUND_RE.test(siteLine)) return false;
      const line2 = lines[1] || "";
      return !/\b([1234])([1234])\d{6}\b/.test(line2);
    }
    const inputALine = lines.find((line) => /^Input\s+A:/i.test(line));
    if (!inputALine) return true;
    const match = inputALine.match(INPUT_A_LINE_RE);
    if (!match) return true;
    return !INPUT_A_BOUND_RE.test(match[1] || "");
  } catch {
    return true;
  }
}

/**
 * Returns a unique key for a MetroCount file based on name, size, and lastModified.
 * Used for deduplication in the MetroCount queue.
 * @param {File} file
 * @returns {string}
 */
export function metrocountFileKey(file) {
  return `${file.name}::${file.size}::${file.lastModified}`;
}

/**
 * Detects the kind of MetroCount TXT file ("class", "volume", or "unknown").
 * Reads the first 65KB and inspects header lines for known patterns.
 * Returns "class" if *BEGIN or 6-digit/4-digit/1/2 pattern is found, "volume" if certain keywords are present, else "unknown".
 * Returns "unknown" on error or if no match.
 * @param {File} file
 * @returns {Promise<string>}
 */
export async function detectMetrocountKind(file) {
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
    if (isTwoTubeVolumeContent(lines)) return "volume";
    const text = lines.join("\n").toLowerCase();
    if (text.includes("event list report") || text.includes("column legend:")) return "volume";
    return "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * Returns a badge label for the detected MetroCount kind.
 * @param {string} kind
 * @returns {string}
 */
export function kindBadgeLabel(kind) {
  if (kind === "class") return "CLASS";
  if (kind === "volume") return "VOLUME";
  return "UNKNOWN";
}

/**
 * Computes the MetroCount upload plan: filters .txt files, dedupes by filename, and attaches predicted kind.
 * Returns { tasks, skipped } for queue and error display.
 * - tasks: valid .txt files, deduped by lowercase filename
 * - skipped: reasons for exclusion (non-txt, duplicate)
 * Debug: If queue is empty or files are skipped, check file extensions and duplicates.
 */
export function computeMetrocountPlan(fileItems, prevalidationFiles = []) {
  const skipped = [];
  const tasks = [];
  const seen = new Set();
  const prevalidationByName = new Map(
    (prevalidationFiles || []).map((row) => [String(row.file_name || "").toLowerCase(), row])
  );
  for (const item of fileItems) {
    const fileName = getBaseName(item.relativePath);
    const ext = getExtension(fileName);
    if (ext !== ".txt" && ext !== ".prn") {
      skipped.push(`${fileName}: only .txt or .prn files are accepted for MetroCount DB processing`);
      continue;
    }
    const key = fileName.toLowerCase();
    if (seen.has(key)) {
      skipped.push(`${fileName}: duplicate filename`);
      continue;
    }
    seen.add(key);
    const prevalidationRow = prevalidationByName.get(fileName.toLowerCase());
    const predictedKind = prevalidationRow?.kind || item.mcKind || "unknown";
    const fileMovement = movementFromFilename(fileName);
    const requiresDirectionChoice =
      predictedKind === "volume" &&
      (Boolean(item.mcRequiresDirectionChoice) || Boolean(prevalidationRow?.requires_direction_choice));
    tasks.push({
      ...item,
      fileName,
      predictedKind,
      fileMovement,
      requiresMovementChoice:
        (predictedKind === "class" && !fileMovement) || requiresDirectionChoice,
      classMovementPair: normalizeMovementSelection(
        item.mcClassMovementPair,
        requiresDirectionChoice ? "volume" : predictedKind
      ),
    });
  }
  return { tasks, skipped };
}

/**
 * Detect the same file bytes queued in multiple upload groups under the same
 * project scope (including multiple location-only / NO_PROJ_ID groups).
 */
export async function findMetrocountCrossGroupDuplicateFiles(metrocountBuckets) {
  const uploadBuckets = (metrocountBuckets || []).filter((bucket) => bucket.items?.length > 0);
  if (uploadBuckets.length < 2) return [];

  const entries = [];
  for (let bucketIndex = 0; bucketIndex < uploadBuckets.length; bucketIndex += 1) {
    const bucket = uploadBuckets[bucketIndex];
    const plan = computeMetrocountPlan(bucket.items);
    if (!plan.tasks.length) continue;

    const projectRef = resolveMetrocountProjectRef(bucket.projectId, bucket.projectIdNotApplicable);
    const hashes = await sha256HexOfFiles(plan.tasks.map((task) => task.file));
    for (let i = 0; i < plan.tasks.length; i += 1) {
      const hash = hashes[i];
      if (!hash) continue;
      const task = plan.tasks[i];
      entries.push({
        hash,
        projectRef,
        bucketId: bucket.id,
        bucketIndex,
        fileName: task.fileName || task.file?.name || "unknown",
        projectLabel: metrocountProjectDisplayLabel(bucket.projectId, bucket.projectIdNotApplicable),
      });
    }
  }

  const byScope = new Map();
  for (const entry of entries) {
    const scopeKey = `${entry.hash}|${entry.projectRef}`;
    if (!byScope.has(scopeKey)) byScope.set(scopeKey, []);
    byScope.get(scopeKey).push(entry);
  }

  const conflicts = [];
  for (const group of byScope.values()) {
    if (group.length < 2) continue;
    const bucketIds = new Set(group.map((entry) => entry.bucketId));
    if (bucketIds.size < 2) continue;
    conflicts.push({
      fileName: group[0].fileName,
      projectRef: group[0].projectRef,
      projectLabel: group[0].projectLabel,
      buckets: group.map((entry) => ({
        bucketId: entry.bucketId,
        bucketIndex: entry.bucketIndex,
        fileName: entry.fileName,
      })),
    });
  }

  return conflicts.sort((a, b) => String(a.fileName).localeCompare(String(b.fileName)));
}

/**
 * Appends new MetroCount TXT files to the queue, dedupes by file key, and detects kind for each.
 * Sets banner alert if no .txt files or all are duplicates.
 * Updates folder label and resets UI state for MetroCount tab.
 *
 * @param {File[]} incomingFiles
 * @param {Array} fileItems
 * @param {Function} setFileItems
 * @param {Function} setFolderLabel
 * @param {Function} setPostUploadMinimalUi
 * @param {Function} setRetryQueue
 * @param {Function} setClientHint
 * @param {Function} setBannerAlert
 */
export async function appendMetrocountItems(
  incomingFiles,
  fileItems,
  setFileItems,
  setFolderLabel,
  setPostUploadMinimalUi,
  setRetryQueue,
  setClientHint,
  setBannerAlert
) {
  const mcFiles = incomingFiles.filter((file) => {
    const ext = getExtension(file.name);
    return ext === ".txt" || ext === ".prn";
  });
  if (!mcFiles.length) {
    setBannerAlert({ summary: "MetroCount accepts .txt or .prn files only." });
    return;
  }
  // Build a lookup of existing queue items by lowercase filename so we can
  // detect when the same filename is re-added (possibly with changed content).
  const existingByName = new Map(
    fileItems.map((item) => [getBaseName(item.relativePath).toLowerCase(), item])
  );
  // Also track exact file-identity keys to skip truly identical drops.
  const seenKeys = new Set(fileItems.map((item) => metrocountFileKey(item.file)));

  const dedupedIncoming = [];
  const seenInBatch = new Set();
  for (const file of mcFiles) {
    const key = metrocountFileKey(file);
    const nameLower = file.name.toLowerCase();
    // Skip if this exact file object (name+size+lastModified) is already
    // in the queue or was already processed in this batch.
    if (seenKeys.has(key) || seenInBatch.has(key)) continue;
    seenInBatch.add(key);
    const mcKind = await detectMetrocountKind(file);
    const fileMovement = movementFromFilename(file.name);
    const mcRequiresDirectionChoice =
      mcKind === "volume" ? await detectVolumeRequiresDirectionChoice(file, file.name) : false;
    const isFilenameConflict = existingByName.has(nameLower);
    dedupedIncoming.push({
      file,
      relativePath: file.name,
      mcKind,
      fileMovement,
      mcRequiresDirectionChoice,
      requiresMovementChoice:
        (mcKind === "class" && !fileMovement) || mcRequiresDirectionChoice,
      // Flag set when this file replaces an existing queue item with the same
      // filename. The upload confirm modal will always show for these files so
      // the user is aware they are re-uploading.
      pendingFilenameConflict: isFilenameConflict,
    });
  }
  if (!dedupedIncoming.length) {
    setBannerAlert({ summary: "All selected files are already in queue." });
    return;
  }

  // Replace existing queue entries that share a filename with incoming files;
  // append genuinely new files at the end.
  const replacedNames = new Set(
    dedupedIncoming
      .filter((item) => item.pendingFilenameConflict)
      .map((item) => item.file.name.toLowerCase())
  );
  const retained = fileItems.filter(
    (item) => !replacedNames.has(getBaseName(item.relativePath).toLowerCase())
  );
  const next = [...retained, ...dedupedIncoming];
  setFileItems(next);
  setFolderLabel(`${next.length} MetroCount file(s)`);
  setPostUploadMinimalUi(false);
  setRetryQueue([]);
  setClientHint("");
}

/**
 * Removes a MetroCount file from the queue by its unique key.
 * Updates folder label and resets minimal UI state.
 */
export function removeMetrocountQueueItem(
  itemKey,
  fileItems,
  setFileItems,
  setFolderLabel,
  setPostUploadMinimalUi
) {
  const next = fileItems.filter((item) => metrocountFileKey(item.file) !== itemKey);
  setFileItems(next);
  setFolderLabel(next.length ? `${next.length} MetroCount file(s)` : "");
  setPostUploadMinimalUi(false);
}

/**
 * Sets per-file movement override for class files that have no movement token in filename.
 */
export function setMetrocountQueueMovement(itemKey, movement, fileItems, setFileItems, kind = "class") {
  const normalized = normalizeMovementSelection(movement, kind);
  setFileItems(
    fileItems.map((item) => {
      if (metrocountFileKey(item.file) !== itemKey) return item;
      return { ...item, mcClassMovementPair: normalized || undefined };
    })
  );
}

/**
 * Clears the entire MetroCount queue and resets folder label and minimal UI state.
 */
export function clearMetrocountQueue(setFileItems, setFolderLabel, setPostUploadMinimalUi) {
  setFileItems([]);
  setFolderLabel("");
  setPostUploadMinimalUi(false);
}

/**
 * @returns {string} Stable id for a MetroCount project upload bucket.
 */
export function createMetrocountBucketId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `mc-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function createMetrocountBucket() {
  return {
    id: createMetrocountBucketId(),
    projectId: "",
    projectIdNotApplicable: false,
    items: [],
  };
}

/**
 * Handles async bulk upload of all MetroCount TXT files in the queue.
 * Enqueues /process/bulk/async jobs, waits for worker completion, and aggregates DB results.
 */
export async function uploadMetrocountQueue({
  metrocountPlan,
  projectId,
  projectIdNotApplicable = false,
  setLoading,
  setBannerAlert,
  setResult,
  setRetryQueue,
  setUploadProgress,
  setPostUploadMinimalUi,
  setFileItems,
  setFolderLabel,
  keepLoading = false,
  onNetworkIssueChange = null,
  shouldAbort = null,
  isRetry = false,
}) {
  const throwIfAborted = () => {
    if (typeof shouldAbort === "function" && shouldAbort()) {
      const abortErr = new Error("MetroCount upload retry requested.");
      abortErr.code = "MC_RETRY_ABORT";
      throw abortErr;
    }
  };
  const setNetworkIssue = (active) => {
    if (typeof onNetworkIssueChange === "function") {
      onNetworkIssueChange(Boolean(active));
    }
  };
  const finishLoading = () => {
    if (!keepLoading) {
      setLoading(false);
      setUploadProgress(null);
    }
  };

  if (!metrocountPlan.tasks.length) {
    finishLoading();
    return { aborted: false };
  }
  const trimmedProjectId = projectId.trim();
  if (!projectIdNotApplicable && !parseProjectInput(trimmedProjectId)) {
    setBannerAlert({
      summary: "Enter a valid Project ID (YY-NNNNNN), or check Project ID not applicable.",
    });
    finishLoading();
    return { aborted: false };
  }
  const projectRef = resolveMetrocountProjectRef(projectId, projectIdNotApplicable);
  const missingMovement = metrocountPlan.tasks.filter(
    (item) => item.requiresMovementChoice && !item.classMovementPair
  );
  if (missingMovement.length) {
    const preview = missingMovement.slice(0, 3).map((item) => item.fileName).join(", ");
    const extraCount = Math.max(0, missingMovement.length - 3);
    setBannerAlert({
      summary:
        "Select direction mapping for all files missing bound/direction in the header or filename before upload.",
      technical: extraCount
        ? `Missing selection for: ${preview}, and ${extraCount} more.`
        : `Missing selection for: ${preview}.`,
    });
    finishLoading();
    return { aborted: false };
  }
  const requestId = newRequestId();
  setLoading(true);
  setNetworkIssue(false);
  setBannerAlert(null);
  if (!isRetry) {
    setResult(null);
  }
  setRetryQueue([]);
  setUploadProgress(null);
  const txtItems = metrocountPlan.tasks;
  const skipped = [...metrocountPlan.skipped];
  const totalBytes = txtItems.reduce((acc, item) => acc + item.file.size, 0);
  let doneBytes = 0;
  let queuedBytes = 0;
  const queuedItems = new Set();
  const completedItems = new Set();
  const itemPhaseState = new Map();
  const itemProgressKey = (item) => String(item.fileName || item.file?.name || "");
  const refreshProgress = ({ holdBeforeFinish = true } = {}) => {
    if (totalBytes <= 0) return;
    const phases = aggregateMetrocountPhases(txtItems, itemPhaseState, itemProgressKey);
    let payload = buildMetrocountUploadProgress(totalBytes, phases);
    if (holdBeforeFinish) {
      const cappedPct = Math.min(MC_PROGRESS_HOLD_PCT, metrocountOverallPct(payload.phases));
      payload = {
        ...payload,
        done: (cappedPct / 100) * totalBytes,
      };
    }
    setUploadProgress(payload);
  };
  const markItemReading = (item, percent = 35) => {
    const key = itemProgressKey(item);
    if (!key || completedItems.has(key)) return;
    itemPhaseState.set(key, {
      reading: Math.max(0, Math.min(100, percent)),
      parsing: 0,
      writing: 0,
    });
    refreshProgress();
  };
  const markItemQueued = (item) => {
    const key = itemProgressKey(item);
    if (!key || queuedItems.has(key) || completedItems.has(key)) return;
    queuedItems.add(key);
    queuedBytes += item.file.size;
    itemPhaseState.set(key, { reading: 100, parsing: 5, writing: 0 });
    refreshProgress();
  };
  const updateItemFromJob = (item, status) => {
    const key = itemProgressKey(item);
    if (!key || completedItems.has(key)) return;
    const statusName = String(status?.status || "").toLowerCase();
    if (statusName === "completed" || statusName === "failed" || statusName === "canceled") {
      itemPhaseState.set(key, { reading: 100, parsing: 100, writing: 100 });
      return;
    }
    if (status?.progress) {
      itemPhaseState.set(key, metrocountPhasesFromJobProgress(status.progress));
      return;
    }
    if (statusName === "db_processing") {
      const current = itemPhaseState.get(key) || createMetrocountPhaseState();
      itemPhaseState.set(key, {
        reading: 100,
        parsing: Math.max(current.parsing, 12),
        writing: current.writing,
      });
    }
  };
  const markItemDone = (item, { holdBeforeFinish = true } = {}) => {
    const key = itemProgressKey(item);
    if (!key || completedItems.has(key)) return;
    completedItems.add(key);
    if (queuedItems.delete(key)) {
      queuedBytes = Math.max(0, queuedBytes - item.file.size);
    }
    doneBytes += item.file.size;
    itemPhaseState.set(key, { reading: 100, parsing: 100, writing: 100 });
    refreshProgress({ holdBeforeFinish });
  };
  setUploadProgress(
    totalBytes > 0
      ? buildMetrocountUploadProgress(totalBytes, createMetrocountPhaseState())
      : null,
  );
  try {
    throwIfAborted();
    const uploaded = [];
    const errorItems = [];
    const dbRows = [];
    const displayProjectId = projectIdNotApplicable
      ? METROCOUNT_NO_PROJECT_ID
      : trimmedProjectId;

    const queueableItems = [];
    for (const item of txtItems) {
      const kind = String(item.predictedKind || "").toLowerCase();
      if (kind === "class" || kind === "volume") {
        queueableItems.push(item);
        continue;
      }
      errorItems.push({
        path: item.fileName || item.file?.name || "unknown",
        projectId: displayProjectId,
        summary: "MetroCount enqueue skipped.",
        technical: "File did not match known MetroCount class or volume patterns. Please verify file content and try again.",
        kind: kind,
        source_format: String(getExtension(item.fileName || item.file?.name || "") || "").replace(".", ""),
      });
      markItemDone(item);
    }

    const byMovement = new Map();
    for (const item of queueableItems) {
      const movementOverride = item.requiresMovementChoice ? item.classMovementPair : "";
      const key = movementOverride || "__none__";
      if (!byMovement.has(key)) byMovement.set(key, []);
      byMovement.get(key).push(item);
    }

    const groupTasks = [];
    for (const [movementKey, items] of byMovement.entries()) {
      for (let i = 0; i < items.length; i += MC_BULK_MAX_FILES_PER_REQUEST) {
        groupTasks.push({
          movementOverride: movementKey === "__none__" ? undefined : movementKey,
          items: items.slice(i, i + MC_BULK_MAX_FILES_PER_REQUEST),
        });
      }
    }

    let cursor = 0;
    const workers = Array.from({ length: Math.min(MC_BULK_GROUP_CONCURRENCY, groupTasks.length) }, async () => {
      while (true) {
        throwIfAborted();
        const at = cursor;
        cursor += 1;
        if (at >= groupTasks.length) return;

        const task = groupTasks[at];
        const files = task.items.map((item) => item.file);
        try {
          throwIfAborted();
          for (const item of task.items) markItemReading(item, 20);
          const enqueue = await processMetrocountBulkAsync(files, projectRef, requestId, task.movementOverride);
          setNetworkIssue(false);
          for (const item of task.items) markItemReading(item, 85);
          const acceptedRows = Array.isArray(enqueue?.files) ? enqueue.files : [];
          const byFileName = acceptedRowByFileName(acceptedRows);

          const queuedJobs = [];
          for (const item of task.items) {
            const fileName = item.fileName || item.file.name;
            const accepted = byFileName.get(normalizeUploadFileName(fileName));
            if (!accepted) {
              errorItems.push({
                path: fileName,
                projectId: displayProjectId,
                summary: "MetroCount async bulk response missing file result.",
                technical: "Expected accepted-file item was not returned by enqueue endpoint.",
                kind: String(item.predictedKind || "").toLowerCase(),
                source_format: String(getExtension(fileName) || "").replace(".", ""),
              });
              markItemDone(item);
              continue;
            }
            if (accepted.status !== "queued" || !accepted.job_id) {
              errorItems.push({
                path: fileName,
                projectId: displayProjectId,
                summary: "MetroCount enqueue failed.",
                technical: accepted.error || "Job could not be queued.",
                kind: String(item.predictedKind || "").toLowerCase(),
                source_format: String(getExtension(fileName) || "").replace(".", ""),
              });
              markItemDone(item);
              continue;
            }
            markItemQueued(item);
            queuedJobs.push({ item, jobId: accepted.job_id });
          }

          await Promise.all(
            queuedJobs.map(async ({ item, jobId }) => {
              try {
                throwIfAborted();
                const status = await waitForJob(
                  jobId,
                  requestId,
                  METROCOUNT_JOB_WAIT_TIMEOUT_MS,
                  MC_JOB_POLL_INTERVAL_MS,
                  {
                    resilient: true,
                    forcePolling: true,
                    shouldAbort,
                    onUpdate: (payload) => {
                      setNetworkIssue(false);
                      updateItemFromJob(item, payload);
                      refreshProgress();
                    },
                  },
                );
                const incomplete = metrocountJobIncompleteError(status);
                if (incomplete) {
                  const failedItem = {
                    path: item.fileName || item.file.name,
                    projectId: displayProjectId,
                    summary: incomplete.summary,
                    technical: incomplete.technical,
                    kind: String(item.predictedKind || "").toLowerCase(),
                    source_format: String(getExtension(item.fileName || item.file.name) || "").replace(".", ""),
                  };
                  errorItems.push(failedItem);
                  if (shouldFlagMetrocountNetworkIssue(null, failedItem)) setNetworkIssue(true);
                  return;
                }
                const row = status?.result || {};
                uploaded.push({
                  filename: item.fileName || item.file.name,
                  gcs_path: row.source_trans_id || row.existing_trans_id || row.run_trans_id || "",
                  size_bytes: item.file.size,
                });
                dbRows.push({
                  fileName: item.fileName || item.file.name,
                  projectId: displayProjectId,
                  projectCode: row.project_code || projectRef,
                  locIndex: row.loc_index || null,
                  kind: row.kind,
                  db_saved: row.db_saved,
                  duplicate_skipped: row.duplicate_skipped,
                  inserted_count: row.inserted_count,
                  run_trans_id: row.run_trans_id,
                  source_trans_id: row.source_trans_id,
                  existing_trans_id: row.existing_trans_id,
                  validation_report: row.validation_report || null,
                  rows: Array.isArray(row.rows) ? row.rows : [],
                });
              } catch (jobErr) {
                if (isRetryAbortError(jobErr)) throw jobErr;
                const { summary, technical } = friendlyTopLevelApiError(jobErr, requestId);
                const failedItem = {
                  path: item.fileName || item.file.name,
                  projectId: displayProjectId,
                  summary,
                  technical,
                  kind: String(item.predictedKind || "").toLowerCase(),
                  source_format: String(getExtension(item.fileName || item.file.name) || "").replace(".", ""),
                };
                if (shouldFlagMetrocountNetworkIssue(jobErr, failedItem)) setNetworkIssue(true);
                errorItems.push(failedItem);
              } finally {
                markItemDone(item);
              }
            })
          );
        } catch (batchErr) {
          if (isRetryAbortError(batchErr)) throw batchErr;
          if (shouldFlagMetrocountNetworkIssue(batchErr)) setNetworkIssue(true);
          // Fallback isolation for better operator visibility: enqueue one file per request.
          for (const item of task.items) {
            try {
              throwIfAborted();
              markItemReading(item, 20);
              const single = await processMetrocountBulkAsync([item.file], projectRef, requestId, task.movementOverride);
              setNetworkIssue(false);
              markItemReading(item, 85);
              const accepted = Array.isArray(single?.files) ? single.files[0] : null;
              if (!accepted || accepted.status !== "queued" || !accepted.job_id) {
                errorItems.push({
                  path: item.fileName || item.file.name,
                  projectId: displayProjectId,
                  summary: "MetroCount enqueue failed.",
                  technical: accepted?.error || "No queued job returned in isolated fallback upload.",
                  kind: String(item.predictedKind || "").toLowerCase(),
                  source_format: String(getExtension(item.fileName || item.file.name) || "").replace(".", ""),
                });
                markItemDone(item);
              } else {
                markItemQueued(item);
                const status = await waitForJob(
                  accepted.job_id,
                  requestId,
                  METROCOUNT_JOB_WAIT_TIMEOUT_MS,
                  MC_JOB_POLL_INTERVAL_MS,
                  {
                    resilient: true,
                    forcePolling: true,
                    shouldAbort,
                    onUpdate: (payload) => {
                      setNetworkIssue(false);
                      updateItemFromJob(item, payload);
                      refreshProgress();
                    },
                  },
                );
                const incomplete = metrocountJobIncompleteError(status);
                if (incomplete) {
                  const failedItem = {
                    path: item.fileName || item.file.name,
                    projectId: displayProjectId,
                    summary: incomplete.summary,
                    technical: incomplete.technical,
                    kind: String(item.predictedKind || "").toLowerCase(),
                    source_format: String(getExtension(item.fileName || item.file.name) || "").replace(".", ""),
                  };
                  errorItems.push(failedItem);
                  if (shouldFlagMetrocountNetworkIssue(null, failedItem)) setNetworkIssue(true);
                  markItemDone(item);
                  continue;
                }
                const row = status?.result || {};
                uploaded.push({
                  filename: item.fileName || item.file.name,
                  gcs_path: row.source_trans_id || row.existing_trans_id || row.run_trans_id || "",
                  size_bytes: item.file.size,
                });
                dbRows.push({
                  fileName: item.fileName || item.file.name,
                  projectId: displayProjectId,
                  projectCode: row.project_code || projectRef,
                  locIndex: row.loc_index || null,
                  kind: row.kind,
                  db_saved: row.db_saved,
                  duplicate_skipped: row.duplicate_skipped,
                  inserted_count: row.inserted_count,
                  run_trans_id: row.run_trans_id,
                  source_trans_id: row.source_trans_id,
                  existing_trans_id: row.existing_trans_id,
                  validation_report: row.validation_report || null,
                  rows: Array.isArray(row.rows) ? row.rows : [],
                });
                markItemDone(item);
              }
            } catch (singleErr) {
              if (isRetryAbortError(singleErr)) throw singleErr;
              const parsedErr = singleErr || batchErr;
              const { summary, technical } = friendlyTopLevelApiError(parsedErr, requestId);
              const failedItem = {
                path: item.fileName || item.file.name,
                projectId: displayProjectId,
                summary,
                technical,
                kind: String(item.predictedKind || "").toLowerCase(),
                source_format: String(getExtension(item.fileName || item.file.name) || "").replace(".", ""),
              };
              if (shouldFlagMetrocountNetworkIssue(parsedErr, failedItem)) setNetworkIssue(true);
              errorItems.push(failedItem);
              markItemDone(item);
            }
          }
        }
      }
    });

    await Promise.all(workers);
    throwIfAborted();
    await animateMetrocountProgressToFull(totalBytes, setUploadProgress);

    // Keep deterministic UI rows.
    uploaded.sort((a, b) => String(a.filename).localeCompare(String(b.filename)));
    dbRows.sort((a, b) => String(a.fileName).localeCompare(String(b.fileName)));
    errorItems.sort((a, b) => String(a.path).localeCompare(String(b.path)));

    setRetryQueue(buildMetrocountRetryQueue(txtItems, errorItems, trimmedProjectId, projectIdNotApplicable));
    const batchResult = {
      uploaded,
      skipped,
      errorItems,
      dbRows,
      total_files: txtItems.length,
      bucket: "database",
    };
    if (isRetry) {
      setResult((prev) => mergeMetrocountRetryResult(prev, { ...batchResult, txtItems }));
    } else {
      setResult(batchResult);
    }
    if (!isRetry && (uploaded.length > 0 || dbRows.length > 0 || errorItems.length > 0)) {
      setPostUploadMinimalUi(true);
      setFileItems([]);
      setFolderLabel("");
    }
    return { aborted: false };
  } catch (err) {
    if (isRetryAbortError(err)) {
      return { aborted: true };
    }
    if (shouldFlagMetrocountNetworkIssue(err)) setNetworkIssue(true);
    const { summary, technical } = friendlyTopLevelApiError(err, requestId);
    setBannerAlert({ summary, technical });
    return { aborted: false };
  } finally {
    finishLoading();
  }
}
