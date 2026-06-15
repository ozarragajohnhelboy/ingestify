import axios from "axios";

/** Shared API client. Attaches JWT Bearer token from sessionStorage to every /api request. */
export const api = axios.create({
  baseURL: "/api",
  timeout: 600000,
});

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

api.interceptors.request.use((config) => {
  const token = sessionStorage.getItem("bt_jwt");
  if (token) config.headers["Authorization"] = `Bearer ${token}`;
  return config;
});

/** On 401, drop stale JWT so the next page load re-runs NTLM bootstrap. */
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      const tokenUsedByFailedRequest = getBearerTokenFromHeaders(error.config?.headers);
      const currentToken = sessionStorage.getItem("bt_jwt");
      // Avoid wiping a fresh token when an older in-flight request returns 401.
      if (
        tokenUsedByFailedRequest &&
        currentToken &&
        tokenUsedByFailedRequest === currentToken
      ) {
        sessionStorage.removeItem("bt_jwt");
      }
    }
    return Promise.reject(error);
  }
);
