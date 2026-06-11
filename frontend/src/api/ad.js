/**
 * Current user from Apache GSSAPI + LDAP via GET /api/ad/me (must be behind Apache).
 */
import axios from "axios";
import { api } from "./client.js";

const AUTH_BASE = "/auth";   // proxied to auth-server via Apache/nginx
const AUTH_DENIED_KEY = "bt_auth_denied";

/** Refresh when less than this many ms remain before JWT expiry. */
const REFRESH_LEAD_MS = 60 * 60 * 1000;

/** True after NTLM login failed or was denied — blocks re-prompt for this tab session. */
export function isAuthDenied() {
  return sessionStorage.getItem(AUTH_DENIED_KEY) === "1";
}

function markAuthDenied() {
  sessionStorage.setItem(AUTH_DENIED_KEY, "1");
  sessionStorage.removeItem("bt_jwt");
}

function clearAuthDenied() {
  sessionStorage.removeItem(AUTH_DENIED_KEY);
}

function isAuthFailureStatus(status) {
  return status === 401 || status === 403;
}

function decodeJwtPayload(token) {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/** True when the token should be renewed soon (active users stay signed in). */
export function tokenNeedsRefresh(token) {
  const payload = decodeJwtPayload(token);
  if (!payload?.exp) return false;
  return payload.exp * 1000 - Date.now() < REFRESH_LEAD_MS;
}

/**
 * Silent JWT refresh — no NTLM round-trip, no page reload.
 * Returns true when sessionStorage was updated with a new token.
 */
export async function refreshAuthToken() {
  const token = sessionStorage.getItem("bt_jwt");
  if (!token) return false;

  try {
    const { data } = await axios.post(
      `${AUTH_BASE}/api/auth/refresh`,
      {},
      {
        headers: { Authorization: `Bearer ${token}` },
        withCredentials: true,
      },
    );
    if (data?.token) {
      sessionStorage.setItem("bt_jwt", data.token);
      return true;
    }
  } catch {
    // Expired or invalid — next API call or page load will re-bootstrap via NTLM.
  }
  return false;
}

/**
 * NTLM via express-ntlm — browser handles auth (native prompt on IP, seamless on hostname).
 */
export async function bootstrapAuth() {
  if (isAuthDenied()) return null;

  try {
    const { data } = await axios.get(`${AUTH_BASE}/api/auth/ntlm`, { withCredentials: true });
    if (data?.token) {
      sessionStorage.setItem("bt_jwt", data.token);
      clearAuthDenied();
      return data.user;
    }
  } catch (error) {
    if (isAuthFailureStatus(error.response?.status)) {
      markAuthDenied();
    }
    return null;
  }

  sessionStorage.removeItem("bt_jwt");
  return null;
}

/** Clear stale JWT and run NTLM bootstrap. */
export async function ensureAuth() {
  sessionStorage.removeItem("bt_jwt");
  return bootstrapAuth();
}

/** Use existing JWT if /api/ad/me succeeds; otherwise re-run NTLM. */
export async function ensureValidAuth() {
  if (isAuthDenied()) return null;

  const token = sessionStorage.getItem("bt_jwt");
  if (token) {
    try {
      await api.get("/ad/me");
      return null;
    } catch {
      sessionStorage.removeItem("bt_jwt");
    }
  }
  return bootstrapAuth();
}

/** Step 2 — returns current user from the FastAPI backend (uses JWT in api client). */
export async function fetchAdUser() {
  const { data } = await api.get("/ad/me");
  return data;
}
