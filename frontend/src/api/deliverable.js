import { api } from "./client.js";
import { formatApiError } from "./upload.js";

/** @param {string | undefined} requestId */
function correlationHeaders(requestId) {
  return requestId ? { "X-Request-ID": requestId } : {};
}

/**
 * @param {string | undefined} requestId
 */
export async function fetchDeliverableTemplate(requestId) {
  try {
    const { data } = await api.get("/deliverable/template", {
      headers: correlationHeaders(requestId),
      responseType: "blob",
    });
    return data;
  } catch (err) {
    throw new Error(formatApiError(err));
  }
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
 * @param {{ project_code?: string }} options
 * @param {string | undefined} requestId
 */
export async function detectDeliverableFiles(files, { project_code = "" } = {}, requestId) {
  const form = new FormData();
  if (project_code.trim()) {
    form.append("project_code", project_code.trim());
  }
  for (const file of files) {
    form.append("files", file, file.name);
  }
  try {
    const { data } = await api.post("/deliverable/detect", form, {
      headers: {
        ...correlationHeaders(requestId),
        "Content-Type": "multipart/form-data",
      },
      timeout: 120000,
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
 *   file_dimensions?: Array<{
 *     deliv_type_id?: string,
 *     interval_type_id?: string,
 *     bin_type_id?: string,
 *     direction_id?: string,
 *   }>,
 * }} options
 * @param {string | undefined} requestId
 */
export async function uploadDeliverableFiles(files, options = {}, requestId) {
  const { project_code = "", file_overrides = [] } = options;
  const form = new FormData();
  if (project_code.trim()) {
    form.append("project_code", project_code.trim());
  }
  form.append("file_overrides", JSON.stringify(file_overrides));
  for (const file of files) {
    form.append("files", file, file.name);
  }
  try {
    const { data } = await api.post("/deliverable/upload", form, {
      headers: {
        ...correlationHeaders(requestId),
        "Content-Type": "multipart/form-data",
      },
      timeout: 120000,
    });
    return data;
  } catch (err) {
    throw new Error(formatApiError(err));
  }
}
