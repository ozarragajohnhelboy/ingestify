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
