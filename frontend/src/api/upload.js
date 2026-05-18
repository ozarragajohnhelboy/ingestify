import axios from "axios";

const api = axios.create({
  baseURL: "/api",
  timeout: 600000,
});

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
 * @param {{
 *   destination_prefix: string;
 *   object_name: string;
 *   content_type: string;
 *   size_bytes: number;
 *   upload_origin?: string | null;
 * }} payload
 * @param {string | undefined} requestId
 */
export async function initResumableUpload(payload, requestId) {
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const { data } = await api.post("/upload/resumable/init", payload, {
        headers: correlationHeaders(requestId),
      });
      return data;
    } catch (err) {
      lastErr = err;
      const status = err?.response?.status;
      const transient =
        !err?.response ||
        status === 502 ||
        status === 503 ||
        status === 504 ||
        status === 429 ||
        err?.code === "ECONNABORTED" ||
        err?.code === "ERR_NETWORK";
      if (attempt < 3 && transient) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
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
  return data;
}

/**
 * Plot all eligible files in one server request (keeps the browser UI responsive).
 *
 * @param {{
 *   destination_prefix: string;
 *   plot_project_code?: string | null;
 *   jobs: { gcs_uri: string; object_name: string }[];
 * }} body
 * @param {string | undefined} requestId
 */
export async function plotUploadedFilesBatch(body, requestId) {
  const { data } = await api.post("/upload/plot-batch", body, {
    headers: correlationHeaders(requestId),
    timeout: 600000,
  });
  return data;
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
 */
export async function ingestTrjToDatabase(payload, requestId) {
  try {
    const { data } = await api.post("/trj-ingest", payload, {
      headers: correlationHeaders(requestId),
    });
    return data;
  } catch (err) {
    throw new Error(formatApiError(err));
  }
}
