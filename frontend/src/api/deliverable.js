import { api } from "./client.js";
import { formatApiError } from "./upload.js";

/** @param {string | undefined} requestId */
function correlationHeaders(requestId) {
  return requestId ? { "X-Request-ID": requestId } : {};
}

/**
 * @param {{ format?: "csv" | "xlsx" }} [options]
 * @param {string | undefined} requestId
 */
export async function fetchDeliverableTemplate({ format = "csv" } = {}, requestId) {
  try {
    const { data } = await api.get("/deliverable/template", {
      params: { format },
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
export async function detectDeliverableFiles(files, { project_code = "", location_id = "" } = {}, requestId) {
  const form = new FormData();
  if (project_code.trim()) {
    form.append("project_code", project_code.trim());
  }
  if (location_id.trim()) {
    form.append("location_id", location_id.trim());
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
      // Fail fast so queue validation cannot hang the UI forever.
      timeout: 30000,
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
 *   file_overrides?: Array<{
 *     deliv_type_name?: string,
 *     project_code?: string,
 *     location_id?: string,
 *   }>,
 * }} options
 * @param {string | undefined} requestId
 */
export async function uploadDeliverableFiles(files, options = {}, requestId) {
  const { project_code = "", location_id = "", file_overrides = [] } = options;
  const form = new FormData();
  if (project_code.trim()) {
    form.append("project_code", project_code.trim());
  }
  if (location_id.trim()) {
    form.append("location_id", location_id.trim());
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
