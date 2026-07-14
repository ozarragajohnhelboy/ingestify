/**
 * Current user from Apache GSSAPI + LDAP via GET /api/ad/me (must be behind Apache).
 */
import axios from "axios";
import { api } from "./client.js";

const AUTH_BASE = "/auth";   // proxied to auth-server via Apache/nginx

/** Shown when NTLM / AD credentials are rejected. */
export const AUTH_INVALID_CREDENTIALS_MESSAGE =
  "Invalid credentials. Please log in with your employee ID and device password.";

/** Refresh when less than this many ms remain before JWT expiry. */
const REFRESH_LEAD_MS = 60 * 60 * 1000;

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
 * @returns {{ user: object|null, invalidCredentials: boolean }}
 */
export async function bootstrapAuth() {
  try {
    const { data } = await axios.get(`${AUTH_BASE}/api/auth/ntlm`, { withCredentials: true });
    if (data?.token) {
      sessionStorage.setItem("bt_jwt", data.token);
      return { user: data.user, invalidCredentials: false };
    }
  } catch (error) {
    if (isAuthFailureStatus(error.response?.status)) {
      sessionStorage.removeItem("bt_jwt");
      return { user: null, invalidCredentials: true };
    }
    return { user: null, invalidCredentials: false };
  }

  sessionStorage.removeItem("bt_jwt");
  return { user: null, invalidCredentials: false };
}

/** Clear stale JWT and run NTLM bootstrap. */
export async function ensureAuth() {
  sessionStorage.removeItem("bt_jwt");
  return bootstrapAuth();
}

/** Use existing JWT if /api/ad/me succeeds; otherwise re-run NTLM. */
export async function ensureValidAuth() {
  const token = sessionStorage.getItem("bt_jwt");
  if (token) {
    try {
      await api.get("/ad/me");
      return { user: null, invalidCredentials: false };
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
