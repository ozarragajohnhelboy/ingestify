import axios from "axios";

/** Shared API client. Attaches JWT Bearer token from sessionStorage to every /api request. */
export const api = axios.create({
  baseURL: "/api",
  timeout: 600000,
});

export const AUTH_EXPIRED_EVENT = "bt-auth-expired";

function getBearerTokenFromHeaders(headers) {
  if (!headers || typeof headers !== "object") return null;
  const authHeader =
    headers.Authorization ||
    headers.authorization ||
    (typeof headers.get === "function" ? headers.get("Authorization") : null);
  if (!authHeader || typeof authHeader !== "string") return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match?.[1] || null;
}

function setBearerTokenOnConfig(config, token) {
  if (!config) return;
  if (!config.headers) config.headers = {};
  const value = `Bearer ${token}`;
  if (typeof config.headers.set === "function") {
    config.headers.set("Authorization", value);
    return;
  }
  config.headers.Authorization = value;
}

function wipeTokenIfUnchanged(error) {
  const tokenUsedByFailedRequest = getBearerTokenFromHeaders(error.config?.headers);
  const currentToken = sessionStorage.getItem("bt_jwt");
  if (
    tokenUsedByFailedRequest
    && currentToken
    && tokenUsedByFailedRequest === currentToken
  ) {
    sessionStorage.removeItem("bt_jwt");
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
    }
  }
}

export function isRetriableUnauthorized(error) {
  return error?.response?.status === 401 && !error?.config?._authRetry;
}

/**
 * Refresh or silently re-auth, then retry the failed /api call once.
 * CSV, PRN, and TRJ all go through this client — do not drop the JWT on the
 * first 401 or later uploads stay unauthorized until a full page reload.
 */
export async function retryAfterAuthRecover(error, request) {
  const config = error?.config;
  if (!config) return Promise.reject(error);
  config._authRetry = true;
  const { recoverAuthAfter401 } = await import("./ad.js");
  const recovered = await recoverAuthAfter401();
  if (!recovered) {
    wipeTokenIfUnchanged(error);
    return Promise.reject(error);
  }
  const token = sessionStorage.getItem("bt_jwt");
  if (token) setBearerTokenOnConfig(config, token);
  return request(config);
}

api.interceptors.request.use((config) => {
  const token = sessionStorage.getItem("bt_jwt");
  if (token) config.headers["Authorization"] = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (!isRetriableUnauthorized(error)) return Promise.reject(error);
    return retryAfterAuthRecover(error, (config) => api.request(config));
  },
);
