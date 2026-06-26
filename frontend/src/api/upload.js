import { api } from "./client.js";
import { abandonJobForRetry, cancelJob, cancelJobOnPageClose, waitForJob } from "./jobs.js";
import { phasesFromJobProgress } from "../lib/uploadProgress.js";
import { isRetryableNetworkError, withNetworkRetryWindow } from "../lib/networkRetry.js";

const BT_BULK_PLOT_MAX_ITEMS = 24;
const BT_BULK_PLOT_CONCURRENCY = 3;
const BT_JOB_WAIT_TIMEOUT_MS = 600000;
const BT_JOB_POLL_INTERVAL_MS = 1500;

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
 * @returns {Promise<{ max_file_mb: number; max_total_mb: number; max_concurrent_resumable: number; bucket: string }>}
 */
export async function fetchUploadLimits(requestId) {
  const { data } = await api.get("/upload/limits", { headers: correlationHeaders(requestId) });
  return data;
}

/**
 * Validate manual-count CSV contents (same parser as DB plot).
 * @param {{ object_name: string; content_b64: string; truncated?: boolean }[]} items
 * @param {string | undefined} requestId
 */
export async function validateUploadCsvs(items, requestId) {
  const { data } = await api.post(
    "/upload/validate-csvs",
    { items },
    { headers: correlationHeaders(requestId), timeout: 120000 }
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
 * @param {{ project_id: string; location_id: string; run_trans_id?: string | null }} payload
 * @param {string | undefined} requestId
 */
export async function validateTrjJobTransData(payload, requestId) {
  const { data } = await api.post("/trj-ingest/validate-job-trans", payload, {
    headers: correlationHeaders(requestId),
    timeout: 120000,
  });
  return data;
}

/**
 * Download an ALG-style report of the latest TRJ ingest run (DB-only).
 * Volume, Class, and Speed return .xlsx files. Triggers a browser download and
 * resolves once the file has been saved.
 * @param {{ kind?: "volume" | "class" | "speed"; project_id?: string; location_id?: string; run_trans_id?: string | null }} payload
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
 * @param {{ project_code: string; destination_prefix: string; object_names: string[] }} payload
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
  const { onNetworkWait } = options;
  return withNetworkRetryWindow(
    async () => {
      const { data } = await api.post("/upload/resumable/init", payload, {
        headers: correlationHeaders(requestId),
      });
      return data;
    },
    { onWaiting: onNetworkWait, isRetryable: isRetryableNetworkError }
  );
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
 * Ask the backend to download the just-uploaded file from GCS and plot it to the DB.
 *
 * @param {{ gcs_uri: string; object_name: string; destination_prefix: string }} body
 * @param {string | undefined} requestId
 */
export async function plotUploadedFile(body, requestId) {
  const { data } = await api.post("/upload/plot", body, {
    headers: correlationHeaders(requestId),
    timeout: 600000,
  });
  return {
    plotted: Boolean(data.plotted),
    object_name: body.object_name,
    table: data.table,
    rows_inserted: data.rows_inserted,
    skipped_reason: data.skipped_reason,
  };
}

function sleep(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function isTransientAxiosError(err) {
  const status = err?.response?.status;
  if (status === 429 || status === 502 || status === 503 || status === 504) return true;
  return Boolean(err?.code) && !status;
}

/**
 * Enqueue one async bulk plot job (MetroCount-style).
 * @param {{ destination_prefix: string; plot_project_code?: string | null; items: object[] }} payload
 * @param {string | undefined} requestId
 */
export async function plotUploadedFilesBulkAsync(payload, requestId, options = {}) {
  const { maxAttempts = 4, initialBackoffMs = 500 } = options;
  let attempt = 0;
  while (attempt < maxAttempts) {
    try {
      const { data } = await api.post("/upload/plot/bulk/async", payload, {
        headers: correlationHeaders(requestId),
        timeout: 600000,
      });
      return data;
    } catch (err) {
      attempt += 1;
      if (attempt >= maxAttempts || !isTransientAxiosError(err)) {
        throw err;
      }
      await sleep(initialBackoffMs * 2 ** (attempt - 1) + Math.floor(Math.random() * 180));
    }
  }
  throw new Error("BT bulk plot async exhausted retries");
}

/**
 * Plot many BT files via async bulk jobs (batched + concurrent like MetroCount).
 * @param {object[]} plotItems
 * @param {string} destinationPrefix
 * @param {string | null} plotProjectCode
 * @param {string | undefined} requestId
 */
export async function settleBulkPlotItems(
  plotItems,
  destinationPrefix,
  plotProjectCode,
  requestId,
  options = {}
) {
  const onProgress = options.onProgress;
  if (!plotItems?.length) {
    return { plotted: 0, failed: 0, failures: [] };
  }

  const batches = [];
  for (let i = 0; i < plotItems.length; i += BT_BULK_PLOT_MAX_ITEMS) {
    batches.push(plotItems.slice(i, i + BT_BULK_PLOT_MAX_ITEMS));
  }
  const totalBatches = batches.length;
  let batchesDone = 0;

  const reportBatchProgress = (jobPhases) => {
    if (!onProgress) return;
    const batchRatio = totalBatches > 0 ? batchesDone / totalBatches : 1;
    const phases = jobPhases || { reading: 100, parsing: 15, writing: 0 };
    onProgress({
      reading: 100,
      parsing: Math.min(100, batchRatio * 35 + phases.parsing * 0.65),
      writing: Math.min(100, batchRatio * 25 + phases.writing * 0.75),
    });
  };

  onProgress?.({ reading: 100, parsing: 8, writing: 0 });

  let cursor = 0;
  const outcomes = [];
  const workers = Array.from(
    { length: Math.min(BT_BULK_PLOT_CONCURRENCY, batches.length) },
    async () => {
      while (true) {
        const at = cursor;
        cursor += 1;
        if (at >= batches.length) return;

        const items = batches[at];
        const enqueue = await plotUploadedFilesBulkAsync(
          {
            destination_prefix: destinationPrefix,
            plot_project_code: plotProjectCode || null,
            items,
          },
          requestId
        );
        const status = await waitForJob(
          enqueue.job_id,
          requestId,
          BT_JOB_WAIT_TIMEOUT_MS,
          BT_JOB_POLL_INTERVAL_MS,
          {
            resilient: true,
            forcePolling: true,
            onUpdate: (update) => {
              if (update?.progress) {
                reportBatchProgress(phasesFromJobProgress(update.progress));
                return;
              }
              const statusName = String(update?.status || "").toLowerCase();
              if (statusName === "db_processing") {
                reportBatchProgress({ reading: 100, parsing: 100, writing: 35 });
              }
            },
          }
        );
        batchesDone += 1;
        reportBatchProgress({ reading: 100, parsing: 100, writing: Math.min(100, (batchesDone / totalBatches) * 100) });
        if (String(status?.status || "").toLowerCase() === "failed") {
          for (const item of items) {
            outcomes.push({
              object_name: item.object_name,
              plotted: false,
              skipped_reason: status?.error || "Bulk plot job failed",
            });
          }
          continue;
        }
        const result = status?.result || {};
        const files = Array.isArray(result.files) ? result.files : [];
        const byName = new Map(files.map((row) => [String(row.object_name || ""), row]));
        for (const item of items) {
          const row = byName.get(item.object_name);
          if (!row) {
            outcomes.push({
              object_name: item.object_name,
              plotted: false,
              skipped_reason: "Missing file result from bulk plot job",
            });
            continue;
          }
          outcomes.push({
            object_name: row.object_name || item.object_name,
            plotted: Boolean(row.plotted),
            skipped_reason: row.skipped_reason || null,
          });
        }
      }
    }
  );

  await Promise.all(workers);

  onProgress?.({ reading: 100, parsing: 100, writing: 100 }, { finalize: true });

  let plotted = 0;
  let failed = 0;
  const failures = [];
  for (const row of outcomes) {
    if (row.plotted) plotted += 1;
    else {
      failed += 1;
      if (row.skipped_reason) {
        failures.push({ object_name: row.object_name, reason: row.skipped_reason });
      }
    }
  }
  return { plotted, failed, failures };
}

/**
 * Trigger TRJ ingest from GCS into the database.
 *
 * @param {{
 *   project_id: string;
 *   location_id: string;
 *   source_prefix?: string;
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

function trjConnectionLostError(err) {
  const msg = String(err?.message || "").toLowerCase();
  const code = String(err?.code || "").toUpperCase();
  return (
    code === "JOB_CONNECTION_LOST" ||
    code === "ERR_NETWORK" ||
    msg.includes("network error") ||
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("load failed") ||
    (typeof navigator !== "undefined" && navigator.onLine === false)
  );
}

function rethrowTrjApiError(err) {
  if (
    err?.code === "JOB_CONNECTION_LOST" ||
    err?.code === "JOB_NOT_FOUND" ||
    err?.code === "JOB_WAIT_ABORTED"
  ) {
    throw err;
  }
  if (err?.code === "ERR_CANCELED" || err?.name === "CanceledError") {
    // The caller aborted this wait (e.g. it was superseded by a retry). Surface
    // it as an abort so callers can quietly drop it instead of treating it as a
    // network failure.
    const aborted = new Error("Stopped waiting for the TRJ job.");
    aborted.code = "JOB_WAIT_ABORTED";
    throw aborted;
  }
  const wrapped = new Error(formatApiError(err));
  if (trjConnectionLostError(err)) {
    wrapped.code = "NETWORK_CONNECTION_LOST";
  }
  throw wrapped;
}

export async function waitForTrjIngestJob(jobId, requestId, onProgress, signal) {
  try {
    const status = await waitForJob(jobId, requestId, 60 * 60 * 1000, 1000, {
      forcePolling: true,
      resilient: true,
      failOnOffline: true,
      failOnNetworkError: false,
      failOnNotFound: true,
      pollRequestTimeoutMs: 10000,
      onUpdate: onProgress,
      signal,
    });
    if (String(status?.status || "").toLowerCase() === "canceled") {
      throw new Error(status?.error || "TRJ processing was canceled. No database rows were saved.");
    }
    if (String(status?.status || "").toLowerCase() === "failed") {
      throw new Error(status?.error || "TRJ ingest failed.");
    }
    return status.result || {};
  } catch (err) {
    rethrowTrjApiError(err);
  }
}

export async function ingestTrjToDatabase(payload, requestId, onProgress, signal) {
  try {
    const { onAccepted, ...requestPayload } = payload || {};
    const { data } = await api.post("/trj-ingest/async", requestPayload, {
      headers: correlationHeaders(requestId),
      signal,
    });
    onAccepted?.(data.job_id);
    return await waitForTrjIngestJob(data.job_id, requestId, onProgress, signal);
  } catch (err) {
    rethrowTrjApiError(err);
  }
}

export async function cancelTrjIngest(jobId, requestId) {
  try {
    return await cancelJob(jobId, requestId, "Canceled by user from TRJ upload screen.");
  } catch (err) {
    throw new Error(formatApiError(err));
  }
}

export async function abandonTrjIngestForRetry(jobId, requestId) {
  try {
    return await abandonJobForRetry(
      jobId,
      requestId,
      "Previous TRJ processing run failed because the connection was lost. A fresh retry was started."
    );
  } catch (err) {
    if (err?.response?.status === 404) return null;
    rethrowTrjApiError(err);
  }
}

export function cancelTrjIngestOnPageClose(jobId, requestId) {
  return cancelJobOnPageClose(jobId, requestId, "Canceled because the TRJ upload app tab was closed.");
}
