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
