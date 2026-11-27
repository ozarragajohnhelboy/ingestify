import { api } from "./client.js";
import { announceAlgReportSaved } from "../lib/algReportChanged.js";
import { emptyBtPlotStats, mergeBtPlotStats, summarizeBtPlotFiles } from "../lib/btPlotStats.js";
import { chunkPlotItems, DEFAULT_PLOT_BULK_MAX_ITEMS } from "../lib/plotBulkChunks.js";
import { isNetworkInterruptionError, withTransientStatusRetry } from "../lib/networkRetry.js";
import { startServerWaitProgress } from "../lib/uploadProgress.js";

/** @param {string | undefined} requestId */
function correlationHeaders(requestId) {
  return requestId ? { "X-Request-ID": requestId } : {};
}

/**
 * @param {unknown} err
 * @returns {string}
 */
export function formatApiError(err) {
  const d = err?.response?.data?.detail;
  if (d && typeof d === "object" && !Array.isArray(d)) {
    const message = d.message || d.error || JSON.stringify(d);
    const rid = d.request_id;
    return rid ? `${message} (request id: ${rid})` : String(message);
  }
  if (Array.isArray(d)) {
    return d.map((x) => (typeof x === "object" ? x.msg || JSON.stringify(x) : String(x))).join("; ");
  }
  if (typeof d === "string") return d;
  return err?.message || "Request failed.";
}

/**
 * @param {string | undefined} requestId
 * @returns {Promise<{ max_file_mb: number; max_total_mb: number; max_concurrent_resumable: number; plot_bulk_max_items: number; bucket: string }>}
 */
export async function fetchUploadLimits(requestId) {
  const { data } = await api.get("/upload/limits", { headers: correlationHeaders(requestId) });
  return data;
}

/**
 * Validate manual-count CSVs (path, project ID, and file contents when bytes are sent).
 * @param {{ object_name: string; content_b64?: string | null; truncated?: boolean }[]} items
 * @param {string | undefined} requestId
 * @param {AbortSignal | undefined} signal
 * @param {{ project_code?: string | null }} [options]
 */
export async function validateUploadCsvs(items, requestId, signal, options = {}) {
  const { data } = await api.post(
    "/upload/validate-csvs",
    { items, project_code: options.project_code || null },
    { headers: correlationHeaders(requestId), timeout: 120000, signal }
  );
  return data;
}

/**
 * Post-upload tbl_job_trans validation (Part 2).
 * @param {{ project_code: string; destination_prefix: string; object_names: string[] }} payload
 * @param {string | undefined} requestId
 */
export async function validateJobTransData(payload, requestId) {
  const fileCount = payload?.object_names?.length || 1;
  const timeoutMs = Math.min(600000, 120000 + fileCount * 15000);
  const { data } = await api.post("/upload/validate-job-trans", payload, {
    headers: correlationHeaders(requestId),
    timeout: timeoutMs,
  });
  return data;
}

/**
 * DB-only TRJ validation for the latest completed ingest run.
 * @param {{ project_id: string; location_id: string; location_ids?: string[]; run_trans_id?: string | null; include_all_zones?: boolean; include_analytics_rows?: boolean | null; file_count?: number }} payload
 * @param {string | undefined} requestId
 */
export async function validateTrjJobTransData(payload, requestId) {
  const fileCount = payload?.file_count || 1;
  const timeoutMs = Math.min(600000, 120000 + fileCount * 3000);
  const { data } = await api.post("/trj-ingest/validate-job-trans", payload, {
    headers: correlationHeaders(requestId),
    timeout: timeoutMs,
  });
  return data;
}

/**
 * Fetch TRJ analytics rows for charts after validation omits them on large runs.
 * @param {{ project_id: string; location_id: string; location_ids?: string[]; run_trans_id?: string | null; include_all_zones?: boolean; file_count?: number }} payload
 * @param {string | undefined} requestId
 */
export async function fetchTrjAnalyticsRows(payload, requestId) {
  const fileCount = payload?.file_count || 1;
  const timeoutMs = Math.min(900000, 180000 + fileCount * 5000);
  const { data } = await api.post("/trj-ingest/analytics-rows", payload, {
    headers: correlationHeaders(requestId),
    timeout: timeoutMs,
  });
  return data;
}

/** Fetch the ALG report's independent 15-minute movement aggregation for Excel dates. */
export async function fetchAlgReportIntervals(payload, requestId) {
  const { data } = await api.post("/trj-ingest/alg-report", payload, {
    headers: correlationHeaders(requestId),
    timeout: 900000,
  });
  return data;
}

/** Save the reviewed ALG report counts as deliverable interval rows. */
export async function saveAlgReportIntervals(payload, requestId) {
  const { data } = await api.post("/trj-ingest/alg-report/save", payload, {
    headers: correlationHeaders(requestId),
    timeout: 120000,
  });
  announceAlgReportSaved(payload.project_id);
  return data;
}

/** Check for and load a previously finished ALG report for a TRJ run. */
export async function fetchSavedAlgReport(payload, requestId) {
  const { data } = await api.post("/trj-ingest/alg-report/saved", payload, {
    headers: correlationHeaders(requestId),
    timeout: 120000,
  });
  return data;
}

/**
 * Download an ALG-style report of the latest TRJ ingest run (DB-only).
 * Volume, Class, and Speed return .xlsx files. Triggers a browser download and
 * resolves once the file has been saved.
 * @param {{ kind?: "volume" | "class" | "speed"; source?: "alg_report" | "alg" | "modified"; project_id?: string; location_id?: string; location_ids?: string[]; run_trans_id?: string | null }} payload
 * @param {string | undefined} requestId
 * @param {{ onProgress?: (progress: { phase: string; loaded?: number; total?: number | null; percent?: number | null; lengthComputable?: boolean }) => void }} options
 */
export async function exportTrjReport(payload, requestId, options = {}) {
  const kind = payload?.kind || "volume";
  const onProgress = typeof options?.onProgress === "function" ? options.onProgress : null;
  const response = await api.post(
    "/trj-ingest/export",
    { kind, ...payload },
    // Speed is one row per trajectory and can be very large, so allow well past the
    // default — the backend builds the whole file before the response returns.
    {
      headers: correlationHeaders(requestId),
      responseType: "blob",
      timeout: 600000,
      onDownloadProgress: (event) => {
        const loaded = Number(event?.loaded || 0);
        const total = Number(event?.total || 0);
        onProgress?.({
          phase: "download",
          loaded,
          total: total > 0 ? total : null,
          percent: total > 0 ? Math.min(100, (loaded / total) * 100) : null,
          lengthComputable: total > 0,
        });
      },
    }
  );
  const contentType = response.headers?.["content-type"] || "application/octet-stream";
  const blob = new Blob([response.data], { type: contentType });
  const disposition = response.headers?.["content-disposition"] || "";
  const match = /filename="?([^"]+)"?/i.exec(disposition);
  const filename = match?.[1] || `TRJ_${kind}.xlsx`;
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
  onProgress?.({
    phase: "saving",
    loaded: blob.size,
    total: blob.size,
    percent: 100,
    lengthComputable: true,
  });
}

/**
 * Compare planned upload paths with objects already in GCS under destination_prefix.
 *
 * @param {{ destination_prefix: string; planned_paths: string[] }} payload
 * @param {string | undefined} requestId
 * @returns {Promise<UploadDiffResponse>}
 */
export async function fetchUploadDiff(payload, requestId) {
  try {
    const { data } = await api.post("/upload/diff", payload, {
      headers: correlationHeaders(requestId),
      timeout: 120000,
    });
    return data;
  } catch (err) {
    throw new Error(formatApiError(err));
  }
}

/**
 * @typedef {{ object_name: string; blob_name: string; size_bytes: number }} UploadDiffEntry
 * @typedef {{
 *   bucket: string;
 *   prefix: string;
 *   new_files: string[];
 *   overwrites: UploadDiffEntry[];
 *   removed: UploadDiffEntry[];
 *   existing_paths?: string[];
 *   upload_path_map?: Record<string, string>;
 *   append_renames?: { planned_path: string; upload_path: string; blob_name: string }[];
 * }} UploadDiffResponse
 */

/**
 * Fetch tbl_job_trans time-series data grouped by movement for the Data Visual chart.
 * @param {{ project_code: string; destination_prefix: string; object_names: string[]; trans_ids_by_object_name?: Record<string, string> }} payload
 * @param {string | undefined} requestId
 */
export async function fetchDataVisual(payload, requestId) {
  const fileCount = payload?.object_names?.length || 1;
  const timeoutMs = Math.min(600000, 60000 + fileCount * 10000);
  const { data } = await api.post("/upload/data-visual", payload, {
    headers: correlationHeaders(requestId),
    timeout: timeoutMs,
  });
  return data;
}

/**
 * Group already-uploaded CSV paths by their derived BT-* vehicle type (folder in the
 * upload path, or the vehicle-name token in the filename). No hardcoded vehicle list —
 * the returned groups are whatever valid CSV names/folders were actually uploaded.
 * @param {{ object_names: string[] }} payload
 * @param {string | undefined} requestId
 * @returns {Promise<{ groups: { type_code: string; label: string; file_count: number; object_names: string[] }[]; request_id: string }>}
 */
export async function fetchCsvExportGroups(payload, requestId) {
  const fileCount = payload?.object_names?.length || 1;
  const timeoutMs = Math.min(120000, 30000 + fileCount * 50);
  const { data } = await api.post("/upload/csv-export-groups", payload, {
    headers: correlationHeaders(requestId),
    timeout: timeoutMs,
  });
  return data;
}

/**
 * Download the originally uploaded CSVs for the selected vehicle type(s) as a flat ZIP.
 * Each CSV inside the ZIP is renamed to include that file's own header Start date.
 * @param {{ destination_prefix: string; object_names: string[]; type_codes: string[]; project_code?: string }} payload
 * @param {string | undefined} requestId
 * @param {{ onProgress?: (progress: { phase: string; loaded?: number; total?: number | null; percent?: number | null; lengthComputable?: boolean }) => void }} options
 */
export async function exportBtCsvBundle(payload, requestId, options = {}) {
  const onProgress = typeof options?.onProgress === "function" ? options.onProgress : null;
  const fileCount = payload?.object_names?.length || 1;
  const timeoutMs = Math.min(600000, 120000 + fileCount * 500);
  const response = await api.post("/upload/csv-export", payload, {
    headers: correlationHeaders(requestId),
    responseType: "blob",
    timeout: timeoutMs,
    onDownloadProgress: (event) => {
      const loaded = Number(event?.loaded || 0);
      const total = Number(event?.total || 0);
      onProgress?.({
        phase: "download",
        loaded,
        total: total > 0 ? total : null,
        percent: total > 0 ? Math.min(100, (loaded / total) * 100) : null,
        lengthComputable: total > 0,
      });
    },
  });
  const contentType = response.headers?.["content-type"] || "application/zip";
  const blob = new Blob([response.data], { type: contentType });
  const disposition = response.headers?.["content-disposition"] || "";
  const match = /filename="?([^"]+)"?/i.exec(disposition);
  const filename = match?.[1] || "BT Export.zip";
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
  onProgress?.({
    phase: "saving",
    loaded: blob.size,
    total: blob.size,
    percent: 100,
    lengthComputable: true,
  });
  const skippedCount = Number(response.headers?.["x-export-skipped-count"] || 0);
  return { filename, skippedCount };
}

/**
 * Remove files from GCS (and plotted CSV rows from DB) that are no longer in the upload batch.
 *
 * @param {{ destination_prefix: string; object_names: string[]; project_code?: string | null }} payload
 * @param {string | undefined} requestId
 */
export async function removeUploadOrphans(payload, requestId) {
  try {
    const { data } = await api.post("/upload/remove-orphans", payload, {
      headers: correlationHeaders(requestId),
      timeout: 300000,
    });
    return data;
  } catch (err) {
    throw new Error(formatApiError(err));
  }
}

/**
 * @param {{
 *   destination_prefix: string;
 *   object_name: string;
 *   content_type: string;
 *   size_bytes: number;
 *   upload_origin?: string | null;
 * }} payload
 * @param {string | undefined} requestId
 */
export async function initResumableUpload(payload, requestId, options = {}) {
  try {
    return await withTransientStatusRetry(
      async () => {
        const { data } = await api.post("/upload/resumable/init", payload, {
          headers: correlationHeaders(requestId),
          signal: options.signal,
        });
        return data;
      },
      { onWaiting: options.onNetworkWait, maxAttempts: 6, signal: options.signal },
    );
  } catch (err) {
    if (isNetworkInterruptionError(err)) {
      const interrupted = new Error("Network interruption detected. Upload incomplete.");
      interrupted.code = "NETWORK_INTERRUPTED";
      throw interrupted;
    }
    throw err;
  }
}

/**
 * @param {{
 *   destination_prefix: string;
 *   upload_origin?: string | null;
 *   items: { object_name: string; content_type: string; size_bytes: number }[];
 * }} payload
 * @param {string | undefined} requestId
 */
export async function initResumableUploadBulk(payload, requestId, options = {}) {
  try {
    return await withTransientStatusRetry(
      async () => {
        const { data } = await api.post("/upload/resumable/init-bulk", payload, {
          headers: correlationHeaders(requestId),
          signal: options.signal,
        });
        return data;
      },
      { onWaiting: options.onNetworkWait, maxAttempts: 6, signal: options.signal },
    );
  } catch (err) {
    if (isNetworkInterruptionError(err)) {
      const interrupted = new Error("Network interruption detected. Upload incomplete.");
      interrupted.code = "NETWORK_INTERRUPTED";
      throw interrupted;
    }
    throw err;
  }
}

/**
 * @param {FormData} formData
 * @param {string | undefined} requestId
 */
export const uploadFolderMultipart = (formData, requestId) =>
  api
    .post("/upload", formData, {
      headers: { ...correlationHeaders(requestId) },
    })
    .then((r) => r.data);

/**
 * Plot many BT files via sync bulk ingest (ingestify-aligned, TRJ-style).
 * @param {{ destination_prefix: string; plot_project_code?: string | null; items: object[] }} payload
 * @param {string | undefined} requestId
 * @param {{ onNetworkWait?: (state: { waiting: boolean; remainingMs: number }) => void }} [options]
 */
export async function plotUploadedFilesBulk(payload, requestId, options = {}) {
  try {
    const { data } = await api.post("/upload/plot/bulk", payload, {
      headers: correlationHeaders(requestId),
      timeout: 60 * 60 * 1000,
      signal: options.signal,
    });
    return data;
  } catch (err) {
    if (isNetworkInterruptionError(err)) {
      const interrupted = new Error("Network interruption detected. Upload incomplete.");
      interrupted.code = "NETWORK_INTERRUPTED";
      throw interrupted;
    }
    throw new Error(formatApiError(err));
  }
}

/**
 * Plot many BT files after upload (chunked sync bulk requests).
 * @param {object[]} plotItems
 * @param {string} destinationPrefix
 * @param {string | null} plotProjectCode
 * @param {string | undefined} requestId
 * @param {{ onProgress?: Function; plotBulkMaxItems?: number; onNetworkWait?: (state: { waiting: boolean; remainingMs: number }) => void; onPlotChunkComplete?: (chunk: { files: object[]; chunkIndex: number; totalChunks: number }) => void }} [options]
 */
export async function settleBulkPlotItems(
  plotItems,
  destinationPrefix,
  plotProjectCode,
  requestId,
  options = {}
) {
  const onProgress = options.onProgress;
  const onNetworkWait = options.onNetworkWait;
  const onPlotChunkComplete = options.onPlotChunkComplete;
  const signal = options.signal;
  if (!plotItems?.length) {
    return emptyBtPlotStats();
  }

  const chunkSize = options.plotBulkMaxItems ?? DEFAULT_PLOT_BULK_MAX_ITEMS;
  const chunks = chunkPlotItems(plotItems, chunkSize);

  let stats = emptyBtPlotStats();

  for (let i = 0; i < chunks.length; i++) {
    if (signal?.aborted) {
      const interrupted = new Error("Network interruption detected. Upload incomplete.");
      interrupted.code = "NETWORK_INTERRUPTED";
      throw interrupted;
    }
    const batch = chunks[i];
    const writingTarget = Math.round(((i + 1) / chunks.length) * 100);
    const writingStart = Math.round((i / chunks.length) * 100);
    onProgress?.({ reading: 100, parsing: 100, writing: writingStart });

    const stopServerWait =
      onProgress && typeof onProgress === "function"
        ? startServerWaitProgress(onProgress, { tickMs: 400, maxWriting: Math.min(95, writingTarget + 8) })
        : () => {};

    let data;
    try {
      data = await plotUploadedFilesBulk(
        {
          destination_prefix: destinationPrefix,
          plot_project_code: plotProjectCode || null,
          items: batch,
          run_loc_backfill: options.runLocBackfill !== false && i === chunks.length - 1,
        },
        requestId,
        { onNetworkWait, signal }
      );
    } finally {
      stopServerWait();
    }

    onProgress?.({
      reading: 100,
      parsing: 100,
      writing: writingTarget,
    });

    const files = Array.isArray(data?.files) ? data.files : [];
    stats = mergeBtPlotStats(stats, summarizeBtPlotFiles(files));

    onPlotChunkComplete?.({ files, chunkIndex: i, totalChunks: chunks.length });
  }

  onProgress?.({ reading: 100, parsing: 100, writing: 100 }, { finalize: true });
  return stats;
}

/**
 * Trigger TRJ ingest from GCS into the database.
 *
 * @param {{
 *   project_id: string;
 *   location_id: string;
 *   source_prefix?: string;
 *   location_ids?: string[];
 * }} payload
 * @param {string | undefined} requestId
 * @param {(status: unknown) => void} [onProgress]
 */
export async function detectTrjFiles(payload, requestId) {
  try {
    const params = new URLSearchParams();
    params.set("project_id", payload.project_id || "");
    params.set("location_id", payload.location_id || "");
    const sourcePrefixes = Array.isArray(payload.source_prefixes) ? payload.source_prefixes : [];
    if (sourcePrefixes.length) {
      sourcePrefixes.forEach((prefix) => params.append("source_prefixes", prefix));
    } else if (payload.source_prefix) {
      params.set("source_prefix", payload.source_prefix);
    }
    const { data } = await api.get("/trj-ingest/detect", {
      headers: correlationHeaders(requestId),
      params,
      timeout: 120000,
    });
    return data;
  } catch (err) {
    throw new Error(formatApiError(err));
  }
}

/**
 * Check whether selected TRJ folder / project+location already has ingest rows.
 * @param {{
 *   project_id?: string;
 *   location_id?: string;
 *   source_prefix?: string;
 *   source_prefixes?: string[];
 * }} payload
 * @param {string | undefined} requestId
 */
export async function checkTrjExisting(payload, requestId) {
  try {
    const { data } = await api.post(
      "/trj-ingest/check-existing",
      {
        project_id: payload.project_id || "",
        location_id: payload.location_id || "",
        source_prefix: payload.source_prefix || null,
        source_prefixes: Array.isArray(payload.source_prefixes) ? payload.source_prefixes : [],
      },
      {
        headers: correlationHeaders(requestId),
        timeout: 60000,
      }
    );
    return data;
  } catch (err) {
    throw new Error(formatApiError(err));
  }
}

function trjConnectionLostError(err) {
  if (!err) return false;
  const msg = String(err?.message || "").toLowerCase();
  const code = String(err?.code || "").toUpperCase();
  if (code === "JOB_CONNECTION_LOST" || code === "ERR_NETWORK") return true;
  return (
    msg.includes("network error")
    || msg.includes("failed to fetch")
    || msg.includes("networkerror")
    || msg.includes("load failed")
    || msg.includes("no internet connection")
  );
}

function isTrjWaitAbortError(err) {
  if (!err) return false;
  if (err.code === "JOB_WAIT_ABORTED") return true;
  if (err.code === "ERR_CANCELED" || err.code === "ABORT_ERR") return true;
  if (err.name === "CanceledError" || err.name === "AbortError") return true;
  const msg = String(err.message || "").toLowerCase();
  return msg.includes("aborted") || msg.includes("the user aborted");
}

function trjWaitAbortedError() {
  const aborted = new Error("Stopped waiting for the TRJ job.");
  aborted.code = "JOB_WAIT_ABORTED";
  return aborted;
}

function rethrowTrjApiError(err) {
  if (
    err?.code === "JOB_CONNECTION_LOST" ||
    err?.code === "JOB_NOT_FOUND" ||
    err?.code === "JOB_WAIT_ABORTED"
  ) {
    throw err;
  }
  if (isTrjWaitAbortError(err)) {
    // Caller aborted the fetch/stream (cancel, navigate away, or retry).
    throw trjWaitAbortedError();
  }
  const wrapped = new Error(formatApiError(err));
  if (trjConnectionLostError(err)) {
    wrapped.code = "NETWORK_CONNECTION_LOST";
  }
  throw wrapped;
}

function trjIngestAuthHeaders(requestId) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/x-ndjson",
    ...correlationHeaders(requestId),
  };
  const token = sessionStorage.getItem("bt_jwt");
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function trjProgressLabel(progress) {
  const stage = String(progress?.stage || "").toLowerCase();
  const current = progress?.current_file;
  const processed = Number(progress?.processed_files) || 0;
  const total = Number(progress?.total_files) || 0;
  if (stage === "completed") return "TRJ ingest complete.";
  if (stage === "reading" && current) return `Reading ${current} from GCS...`;
  if (stage === "parsing" && current) return `Parsing ${current}...`;
  if (stage === "writing" && current) return `Saving ${current} to database...`;
  if (current && total > 0) return `Processing ${current} (${processed}/${total})...`;
  if (total > 0) return `Processing TRJ files (${processed}/${total})...`;
  return "Reading TRJ files from GCS...";
}

export function applyTrjIngestProgress(progress, setTrjProgress, setTrjStatusLabel) {
  if (!progress || typeof setTrjProgress !== "function") return;
  const pct = Math.max(0, Math.min(100, Number(progress.percent) || 0));
  setTrjProgress(pct);
  if (typeof setTrjStatusLabel === "function") {
    setTrjStatusLabel(trjProgressLabel(progress));
  }
}

export async function ingestTrjFromGcs(payload, requestId, signal, onProgress) {
  try {
    const response = await fetch("/api/trj-ingest/stream", {
      method: "POST",
      headers: trjIngestAuthHeaders(requestId),
      body: JSON.stringify(payload),
      credentials: "same-origin",
      signal,
    });

    if (!response.ok) {
      let detail = `TRJ ingest failed (${response.status})`;
      try {
        const body = await response.json();
        detail = body?.detail || detail;
      } catch {
        try {
          detail = (await response.text()) || detail;
        } catch {
          // Keep default detail.
        }
      }
      const err = new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
      if (response.status === 404) err.code = "TRJ_NOT_FOUND";
      throw err;
    }

    return await readTrjIngestNdjsonStream(response, onProgress, signal);
  } catch (err) {
    rethrowTrjApiError(err);
  }
}

async function readTrjIngestNdjsonStream(response, onProgress, signal) {
  if (!response.body) {
    throw new Error("TRJ ingest stream unavailable.");
  }
  if (signal?.aborted) {
    throw trjWaitAbortedError();
  }

  const reader = response.body.getReader();
  const onAbort = () => {
    reader.cancel("TRJ ingest canceled").catch(() => {});
  };
  if (signal) {
    signal.addEventListener("abort", onAbort, { once: true });
  }

  const decoder = new TextDecoder();
  let buffer = "";
  let result = null;

  try {
    while (true) {
      if (signal?.aborted) {
        throw trjWaitAbortedError();
      }
      let chunk;
      try {
        chunk = await reader.read();
      } catch (err) {
        if (signal?.aborted || isTrjWaitAbortError(err)) {
          throw trjWaitAbortedError();
        }
        throw err;
      }
      const { done, value } = chunk;
      if (done) break;
      if (signal?.aborted) {
        throw trjWaitAbortedError();
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const message = JSON.parse(trimmed);
        if (message.event === "progress") {
          onProgress?.(message.data);
          continue;
        }
        if (message.event === "result") {
          result = message.data;
          continue;
        }
        if (message.event === "error") {
          const detail = message.data?.detail || "TRJ ingest failed.";
          const err = new Error(detail);
          if (Number(message.data?.status) === 404) err.code = "TRJ_NOT_FOUND";
          if (Number(message.data?.status) === 499) {
            err.code = "JOB_WAIT_ABORTED";
          }
          throw err;
        }
      }
    }

    if (signal?.aborted) {
      throw trjWaitAbortedError();
    }

    if (buffer.trim()) {
      const message = JSON.parse(buffer.trim());
      if (message.event === "progress") onProgress?.(message.data);
      if (message.event === "result") result = message.data;
      if (message.event === "error") {
        const err = new Error(message.data?.detail || "TRJ ingest failed.");
        if (Number(message.data?.status) === 499) err.code = "JOB_WAIT_ABORTED";
        throw err;
      }
    }

    if (!result) {
      if (signal?.aborted) throw trjWaitAbortedError();
      throw new Error("TRJ ingest ended without a result.");
    }
    return result;
  } finally {
    if (signal) {
      signal.removeEventListener("abort", onAbort);
    }
  }
}

export async function ingestTrjFromLocal(files, fields, requestId, signal, onProgress) {
  const form = new FormData();
  form.append("project_id", fields.project_id || "");
  form.append("location_id", fields.location_id || "");
  form.append("location_ids", JSON.stringify(fields.location_ids || [fields.location_id].filter(Boolean)));
  form.append("source_label", fields.source_label || "local");
  if (fields.engine) {
    form.append("engine", fields.engine);
  }
  for (const entry of files || []) {
    const file = entry?.file || entry;
    const name = entry?.relativePath || file?.name || "file.trj";
    if (!file) continue;
    form.append("files", file, name);
  }

  const headers = trjIngestAuthHeaders(requestId);
  delete headers["Content-Type"];

  try {
    const response = await fetch("/api/trj-ingest/stream-local", {
      method: "POST",
      headers,
      body: form,
      credentials: "same-origin",
      signal,
    });

    if (!response.ok) {
      let detail = `TRJ ingest failed (${response.status})`;
      try {
        const body = await response.json();
        detail = body?.detail || detail;
      } catch {
        try {
          detail = (await response.text()) || detail;
        } catch {
          // Keep default detail.
        }
      }
      const err = new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
      if (response.status === 404) err.code = "TRJ_NOT_FOUND";
      throw err;
    }

    return await readTrjIngestNdjsonStream(response, onProgress, signal);
  } catch (err) {
    rethrowTrjApiError(err);
  }
}

export async function uploadTrjFileLocal(file, fields, requestId) {
  const form = new FormData();
  form.append("file", file, file.name);
  form.append("project_id", fields.project_id || "");
  form.append("location_id", fields.location_id || "");
  if (fields.trans_id) form.append("trans_id", fields.trans_id);
  if (fields.created_by) form.append("created_by", fields.created_by);

  const headers = trjIngestAuthHeaders(requestId);
  delete headers["Content-Type"];

  const response = await fetch("/api/trj-ingest/upload/trj", {
    method: "POST",
    headers,
    body: form,
    credentials: "same-origin",
  });

  if (!response.ok) {
    let detail = `TRJ upload failed (${response.status})`;
    try {
      const body = await response.json();
      detail = body?.detail || detail;
    } catch {
      // ignore parse errors
    }
    const err = new Error(typeof detail === "string" ? detail : "TRJ upload failed.");
    throw err;
  }

  return response.json();
}
