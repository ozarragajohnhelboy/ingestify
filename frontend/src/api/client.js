import axios from "axios";

/** Shared API client. Attaches JWT Bearer token from sessionStorage to every /api request. */
export const api = axios.create({
  baseURL: "/api",
  timeout: 600000,
});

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
      sessionStorage.removeItem("bt_jwt");
    }
    return Promise.reject(error);
  }
);
