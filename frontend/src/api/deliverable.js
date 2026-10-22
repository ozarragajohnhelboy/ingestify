import { api } from "./client.js";
import { formatApiError } from "./upload.js";

/** @param {string | undefined} requestId */
function correlationHeaders(requestId) {
  return requestId ? { "X-Request-ID": requestId } : {};
}

/** Max wait for POST /deliverable/upload (parse + DB load). Must stay below nginx proxy_read_timeout. */
export const DELIVERABLE_UPLOAD_TIMEOUT_CAP_MS = 3_600_000;

/**
 * Client wait budget for deliverable upload — scales with file count and payload size.
 * @param {Array<{ size?: number }>} files
 */
export function computeDeliverableUploadTimeoutMs(files = []) {
  const fileCount = Math.max(1, files?.length || 1);
  let totalBytes = 0;
  for (const file of files) {
    totalBytes += Math.max(0, Number(file?.size) || 0);
  }
  const totalMb = totalBytes / (1024 * 1024);
  const baseMs = 180_000;
  const perFileMs = 120_000;
  const perMbMs = 20_000;
  const raw = baseMs + fileCount * perFileMs + totalMb * perMbMs;
  return Math.min(
    DELIVERABLE_UPLOAD_TIMEOUT_CAP_MS,
    Math.max(baseMs, Math.round(raw)),
  );
}

/**
 * @param {string | undefined} requestId
 */
/** @param {{ includeExamples?: boolean, format?: 'csv' | 'xlsx' }} [options] */
export function deliverableManualTemplateDownloadUrl(options = {}) {
  const params = new URLSearchParams();
  params.set("format", options.format || "csv");
  const includeExamples = options.includeExamples !== false;
  params.set("include_examples", includeExamples ? "1" : "0");
  const base = String(api.defaults.baseURL || "/api").replace(/\/$/, "");
  return `${base}/deliverable/template?${params.toString()}`;
}

function parseManualTemplateDownloadOptions(source) {
  if (source && typeof source === "object" && !Array.isArray(source)) {
    return {
      format: source.format || "csv",
      includeExamples: Boolean(source.includeExamples),
    };
  }
  const raw = String(source || "").trim();
  const query = raw.includes("?") ? raw.split("?").slice(1).join("?") : "";
  const params = new URLSearchParams(query);
  return {
    format: params.get("format") || "csv",
    includeExamples: params.get("include_examples") === "1",
  };
}

/**
 * Download universal deliverable CSV/XLSX template (requires JWT like other /api routes).
 * @param {string | { format?: string, includeExamples?: boolean }} [source]
 * @param {string | undefined} requestId
 */
export async function downloadDeliverableManualTemplate(source, requestId) {
  const { format, includeExamples } = parseManualTemplateDownloadOptions(source);
  const response = await api.get("/deliverable/template", {
    params: {
      format,
      include_examples: includeExamples ? "1" : "0",
    },
    headers: correlationHeaders(requestId),
    responseType: "blob",
    timeout: 120_000,
  });
  const contentType = response.headers?.["content-type"] || "text/csv; charset=utf-8";
  const blob = new Blob([response.data], { type: contentType });
  const disposition = response.headers?.["content-disposition"] || "";
  const match = /filename="?([^"]+)"?/i.exec(disposition);
  const filename = match?.[1] || `universal_deliverable_template.${format === "xlsx" ? "xlsx" : "csv"}`;
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}

export async function fetchDeliverableDimensions(requestId) {
  try {
    const { data } = await api.get("/deliverable/dimensions", {
      headers: correlationHeaders(requestId),
    });
    return data;
  } catch (err) {
    throw new Error(formatApiError(err));
  }
}

/**
 * @param {File[]} files
 * @param {{ project_code?: string, location_id?: string, extractor_hints?: Array<string | string[] | null> }} options
 * @param {string | undefined} requestId
 */
export async function detectDeliverableFiles(
  files,
  {
    project_code = "",
    location_id = "",
    extractor_hints = [],
    fallback_as_supporting_file = false,
  } = {},
  requestId,
  options = {}
) {
  const form = new FormData();
  if (project_code.trim()) {
    form.append("project_code", project_code.trim());
  }
  if (location_id.trim()) {
    form.append("location_id", location_id.trim());
  }
  if (extractor_hints.length) {
    form.append("extractor_hints", JSON.stringify(extractor_hints));
  }
  form.append("fallback_as_supporting_file", fallback_as_supporting_file ? "1" : "0");
  for (const file of files) {
    form.append("files", file, file.name);
  }
  try {
    const { data } = await api.post("/deliverable/detect", form, {
      headers: {
        ...correlationHeaders(requestId),
        "Content-Type": "multipart/form-data",
      },
      // Fail fast — backend detect is capped; NYCDOT padded templates need extra headroom.
      timeout: options.timeoutMs ?? 130_000,
      signal: options.signal,
    });
    return data;
  } catch (err) {
    throw new Error(formatApiError(err));
  }
}

/**
 * @param {Array<{ uploaded_filename: string, file_hash_sha256: string }>} items
 * @param {string | undefined} requestId
 */
export async function checkDeliverableDuplicatesByHash(items, requestId) {
  try {
    const { data } = await api.post(
      "/deliverable/check-duplicates-by-hash",
      { items },
      { headers: correlationHeaders(requestId) }
    );
    return data;
  } catch (err) {
    throw new Error(formatApiError(err));
  }
}

const DELIVERABLE_JOB_POLL_MS = 2000;
/** A status poll can 404 once if it hits a worker that has not seen the job yet. */
const DELIVERABLE_MISSING_JOB_RETRIES = 8;

/**
 * @param {File[]} files
 * @param {Record<string, unknown>} options
 */
function buildDeliverableUploadForm(files, options = {}) {
  const {
    project_code = "",
    location_id = "",
    allow_duplicate_reingest = false,
    file_overrides = [],
    fallback_as_supporting_file = false,
    save_worksheet_embedded_images = true,
    embedded_image_worksheet_blacklist = [],
  } = options;
  const form = new FormData();
  if (project_code.trim()) {
    form.append("project_code", project_code.trim());
  }
  if (location_id.trim()) {
    form.append("location_id", location_id.trim());
  }
  form.append("file_overrides", JSON.stringify(file_overrides));
  form.append("fallback_as_supporting_file", fallback_as_supporting_file ? "1" : "0");
  form.append("allow_duplicate_reingest", allow_duplicate_reingest ? "1" : "0");
  form.append(
    "save_worksheet_embedded_images",
    save_worksheet_embedded_images ? "1" : "0",
  );
  form.append(
    "embedded_image_worksheet_blacklist",
    JSON.stringify(embedded_image_worksheet_blacklist ?? []),
  );
  for (const file of files) {
    form.append("files", file, file.name);
  }
  return form;
}

/**
 * Poll a background deliverable upload job until completion.
 * @param {string} jobId
 * @param {string | undefined} requestId
 * @param {{ signal?: AbortSignal, onStatus?: (status: object) => void }} [options]
 */
function isMissingDeliverableJobError(err) {
  if (err?.response?.status === 404) return true;
  const message = String(err?.message || "").toLowerCase();
  return message.includes("status code 404") || message.includes("upload job not found");
}

export async function waitForDeliverableUploadJob(jobId, requestId, options = {}) {
  const deadline = Date.now() + DELIVERABLE_UPLOAD_TIMEOUT_CAP_MS;
  const pollMs = options.pollMs ?? DELIVERABLE_JOB_POLL_MS;
  const missingLimit = options.missingJobRetries ?? DELIVERABLE_MISSING_JOB_RETRIES;
  let missingStreak = 0;
  while (Date.now() < deadline) {
    if (options.signal?.aborted) {
      throw new Error("Upload was cancelled.");
    }
    try {
      const { data } = await api.get(`/deliverable/upload/jobs/${encodeURIComponent(jobId)}`, {
        headers: correlationHeaders(requestId),
        timeout: 60_000,
        signal: options.signal,
      });
      missingStreak = 0;
      options.onStatus?.(data);
      if (data.status === "completed") {
        return {
          registered: data.registered ?? [],
          request_id: data.request_id || requestId,
          total_files: data.total_files ?? 0,
        };
      }
      if (data.status === "failed") {
        throw new Error(data.error || "Deliverable upload processing failed.");
      }
    } catch (err) {
      if (options.signal?.aborted) {
        throw new Error("Upload was cancelled.");
      }
      if (!isMissingDeliverableJobError(err) || missingStreak >= missingLimit) {
        throw err;
      }
      missingStreak += 1;
    }
    await new Promise((resolve) => {
      setTimeout(resolve, pollMs);
    });
  }
  throw new Error(
    `timeout of ${DELIVERABLE_UPLOAD_TIMEOUT_CAP_MS}ms exceeded waiting for deliverable upload`,
  );
}

/**
 * @param {string | { filename?: string, uploaded_filename?: string, error?: string }} entry
 */
export function normalizeFailedDeliverableLogEntry(entry) {
  if (typeof entry === "string") {
    const filename = entry.trim();
    return filename ? { filename, error: "" } : null;
  }
  const filename = String(entry?.filename || entry?.uploaded_filename || "").trim();
  if (!filename) return null;
  return { filename, error: String(entry?.error || "") };
}

/** One failed tbl_deliv_job_trans row per file that failed or matched no parser. */
export async function logFailedDeliverableFiles(entries, requestId) {
  const rows = (entries || []).map(normalizeFailedDeliverableLogEntry).filter(Boolean);
  if (!rows.length) return;
  const form = new FormData();
  form.append("filenames", JSON.stringify(rows.map((row) => row.filename)));
  form.append("errors", JSON.stringify(rows.map((row) => row.error)));
  await api.post("/deliverable/unparsed-attempt", form, {
    headers: {
      ...correlationHeaders(requestId),
      "Content-Type": "multipart/form-data",
    },
    timeout: 30_000,
  });
}

/**
 * Accept files immediately, then parse/load in the background (Rust COPY for facts when available).
 * @param {File[]} files
 * @param {Parameters<typeof uploadDeliverableFiles>[1]} options
 * @param {string | undefined} requestId
 * @param {Parameters<typeof uploadDeliverableFiles>[3]} uploadOptions
 */
export async function uploadDeliverableFilesAsync(files, options = {}, requestId, uploadOptions = {}) {
  const { onUploadProgress } = uploadOptions;
  const form = buildDeliverableUploadForm(files, options);
  const acceptTimeoutMs = computeDeliverableUploadTimeoutMs(files);
  try {
    const { data: accepted } = await api.post("/deliverable/upload/async", form, {
      headers: {
        ...correlationHeaders(requestId),
        "Content-Type": "multipart/form-data",
      },
      timeout: acceptTimeoutMs,
      onUploadProgress: onUploadProgress
        ? (event) => {
            onUploadProgress({
              loaded: event.loaded ?? 0,
              total: event.total ?? null,
            });
          }
        : undefined,
    });
    return waitForDeliverableUploadJob(accepted.job_id, accepted.request_id || requestId, {
      signal: uploadOptions.signal,
      onStatus: uploadOptions.onJobStatus,
    });
  } catch (err) {
    throw new Error(formatApiError(err));
  }
}

/**
 * @param {File[]} files
 * @param {{
 *   project_code?: string,
 *   location_id?: string,
 *   allow_duplicate_reingest?: boolean,
 *   file_overrides?: Array<{
 *     deliv_type_name?: string,
 *     project_code?: string,
 *     location_id?: string,
 *   }>,
 * }} options
 * @param {string | undefined} requestId
 */
export async function uploadDeliverableFiles(files, options = {}, requestId, uploadOptions = {}) {
  const { onUploadProgress } = uploadOptions;
  const form = buildDeliverableUploadForm(files, options);
  const timeoutMs = computeDeliverableUploadTimeoutMs(files);
  try {
    const { data } = await api.post("/deliverable/upload", form, {
      headers: {
        ...correlationHeaders(requestId),
        "Content-Type": "multipart/form-data",
      },
      timeout: timeoutMs,
      onUploadProgress: onUploadProgress
        ? (event) => {
            onUploadProgress({
              loaded: event.loaded ?? 0,
              total: event.total ?? null,
            });
          }
        : undefined,
    });
    return data;
  } catch (err) {
    throw new Error(formatApiError(err));
  }
}
