import { api } from "./client.js";
import { formatApiError } from "./upload.js";

/** @param {string | undefined} requestId */
function correlationHeaders(requestId) {
  return requestId ? { "X-Request-ID": requestId } : {};
}

/**
 * @param {string | undefined} requestId
 */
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
  const {
    project_code = "",
    location_id = "",
    allow_duplicate_reingest = false,
    file_overrides = [],
    fallback_as_supporting_file = false,
    save_worksheet_embedded_images = true,
    embedded_image_worksheet_blacklist = [],
  } = options;
  const { onUploadProgress } = uploadOptions;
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
  // Excel deliverables (e.g. NYCDOT Bikes Peds Custom) can take minutes to parse + load.
  const fileCount = Math.max(1, files?.length || 1);
  const timeoutMs = Math.min(600000, 180000 + fileCount * 60000);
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
