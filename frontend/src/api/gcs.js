import axios from "axios";

const api = axios.create({
  baseURL: "/api",
  timeout: 60000,
});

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
 * @returns {Promise<{ bucket: string; prefix: string; delimiter: string; folders: string[]; objects: { name: string; size_bytes: number }[] }>}
 */
export const browseGcs = (prefix = "", signal) =>
  api.get("/gcs/browse", { params: { prefix, delimiter: "/" }, signal }).then((r) => r.data);

/**
 * @param {string} query
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ bucket: string; query: string; folders: string[] }>}
 */
export const searchTrjFolders = (query, signal) =>
  api.get("/gcs/search-trj-folders", { params: { query }, signal }).then((r) => r.data);
