/**
 * Current user from Apache GSSAPI + LDAP via GET /api/ad/me (must be behind Apache).
 */
import axios from "axios";
import { api } from "./client.js";

const AUTH_BASE = "/auth";   // proxied to auth-server via Apache/nginx

/**
 * Step 1 — called once on app load.
 * Tries seamless NTLM first (intranet hostname); falls back to manual login.
 * Stores the JWT in sessionStorage for all subsequent API calls.
 */
export async function bootstrapAuth() {
  try {
    // withCredentials required so browser sends Windows creds for NTLM
    const { data } = await axios.get(`${AUTH_BASE}/api/auth/ntlm`, { withCredentials: true });
    if (data?.token) {
      sessionStorage.setItem("bt_jwt", data.token);
      return data.user;
    }
  } catch {
    // Seamless NTLM unavailable (raw IP or non-domain PC) — fall through to manual
  }
  return null;
}

/**
 * Step 1b (fallback) — manual username/password login for dev / raw-IP environments.
 */
export async function loginManual(username, password) {
  const { data } = await axios.post(`${AUTH_BASE}/api/auth/login`, { username, password });
  if (data?.token) {
    sessionStorage.setItem("bt_jwt", data.token);
    return data.user;
  }
  return null;
}

/** Step 2 — returns current user from the FastAPI backend (uses JWT in api client). */
export async function fetchAdUser() {
  const { data } = await api.get("/ad/me");
  return data;
}
