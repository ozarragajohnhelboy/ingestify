import axios from "axios";

/** Shared API client — withCredentials required for NTLM SSO (browser sends Authorization). */
export const api = axios.create({
  baseURL: "/api",
  withCredentials: true,
  timeout: 600000,
});
