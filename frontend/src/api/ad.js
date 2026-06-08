/**
 * Current user from Apache GSSAPI + LDAP via GET /api/ad/me (must be behind Apache).
 */
import axios from "axios";
import { api } from "./client.js";

const AUTH_BASE = "/auth";   // proxied to auth-server via Apache/nginx

/** Raw IP / localhost cannot do silent NTLM — calling /ntlm triggers browser login popup. */
export function shouldTryNtlm() {
  const host = window.location.hostname;
  if (host === "localhost" || host === "127.0.0.1") return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;  // e.g. 192.168.0.13
  return true;  // intranet hostname — ingestify.nds.internal, etc.
}

/**
 * Step 1 — seamless SSO via express-ntlm (intranet hostname only).
 * Skipped on raw IP to avoid the native browser login popup.
 */
export async function bootstrapAuth() {
  if (!shouldTryNtlm()) return null;
  try {
    const { data } = await axios.get(`${AUTH_BASE}/api/auth/ntlm`, { withCredentials: true });
    if (data?.token) {
      sessionStorage.setItem("bt_jwt", data.token);
      return data.user;
    }
  } catch {
    // fall through to manual login form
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
