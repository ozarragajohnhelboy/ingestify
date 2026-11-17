import { api } from "./client.js";

/**
 * @param {string} customId
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ status: string; custom_id: string; resolved_prefix?: string | null; matches?: string[] }>}
 */
export const resolveCustomId = (customId, signal) =>
  api.get("/gcs/resolve-custom-id", { params: { custom_id: customId }, signal }).then((r) => r.data);

/**
 * @param {string} prefix
 * @param {AbortSignal} [signal]
 * @param {boolean} [includeTrjSummary]
 * @returns {Promise<{ bucket: string; prefix: string; delimiter: string; folders: string[]; objects: { name: string; size_bytes: number }[]; folder_trj_summary?: Record<string, { valid_trj_count: number; invalid_trj_count: number }> }>}
 */
export const browseGcs = (prefix = "", signal, includeTrjSummary = false, maxResults = 1000) =>
  api
    .get("/gcs/browse", {
      params: { prefix, delimiter: "/", include_trj_summary: includeTrjSummary, max_results: maxResults },
      signal,
      timeout: includeTrjSummary ? 180000 : 60000,
    })
    .then((r) => r.data);

/**
 * @param {string} query
 * @param {string} [prefix]
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ bucket: string; query: string; prefix?: string; folders: string[] }>}
 */
export const searchTrjFolders = (query, prefix = "", signal) =>
  api.get("/gcs/search-trj-folders", { params: { query, prefix }, signal }).then((r) => r.data);

/**
 * Search one page of matching folders and project IDs under a GCS prefix.
 * @param {string} query
 * @param {string} prefix
 * @param {string|null} pageToken
 * @param {AbortSignal} [signal]
 */
export const searchTrjPaths = (query, prefix = "", pageToken = null, signal) =>
  api.post("/gcs/search-trj-paths", {
    query,
    prefix,
    page_token: pageToken || undefined,
    page_size: 1000,
  }, {
    signal,
  }).then((r) => r.data);
