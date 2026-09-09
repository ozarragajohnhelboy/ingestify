/**
 * Sign-in against the auth-server (NTLM → AD → JWT), plus external tbl_users form.
 */
import axios from "axios";
import { api } from "./client.js";

const AUTH_BASE = "/auth";

export const INVALID_CREDENTIALS_MESSAGE =
  "Invalid credentials. Use the username and password NDS issued you.";

export const INVALID_AD_CREDENTIALS_MESSAGE =
  "Invalid credentials. Use your NDS employee ID and device password, or try Windows sign-in again.";

/** Shown when NTLM / AD credentials are rejected (legacy modal copy). */
export const AUTH_INVALID_CREDENTIALS_MESSAGE = INVALID_AD_CREDENTIALS_MESSAGE;

const REFRESH_LEAD_MS = 60 * 60 * 1000;
const AUTH_TIMEOUT_MS = 20000;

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

export function tokenNeedsRefresh(token) {
  const payload = decodeJwtPayload(token);
  if (!payload?.exp) return false;
  return payload.exp * 1000 - Date.now() < REFRESH_LEAD_MS;
}

function pageCanDoSilentSso() {
  const host = window.location.hostname;
  if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]") {
    return false;
  }
  return true;
}

let recoverAuthInFlight = null;

/**
 * After a 401, renew the JWT (grace refresh) or silently re-run NTLM.
 * Shared by CSV / PRN / TRJ because they all use the same /api client.
 */
export async function recoverAuthAfter401() {
  if (!recoverAuthInFlight) {
    recoverAuthInFlight = (async () => {
      if (await refreshAuthToken()) return true;
      if (!pageCanDoSilentSso()) return false;
      const attempt = await bootstrapAuth();
      return Boolean(attempt?.user);
    })().finally(() => {
      recoverAuthInFlight = null;
    });
  }
  return recoverAuthInFlight;
}

const EXTERNAL_MODE = { network: "external", ntlm: false, externalAccounts: true };

/**
 * Ask whether this client is inside the NDS network.
 * Loopback still calls /mode (for UI choice) but forces ntlm off.
 */
export async function fetchAuthMode() {
  const allowNtlm = pageCanDoSilentSso();
  try {
    const { data } = await axios.get(`${AUTH_BASE}/api/auth/mode`, {
      timeout: AUTH_TIMEOUT_MS,
    });
    return {
      network: data?.network === "internal" ? "internal" : "external",
      ntlm: allowNtlm && data?.ntlm === true,
      externalAccounts: data?.externalAccounts !== false,
    };
  } catch {
    return EXTERNAL_MODE;
  }
}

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
        timeout: AUTH_TIMEOUT_MS,
      },
    );
    if (data?.token) {
      sessionStorage.setItem("bt_jwt", data.token);
      return true;
    }
  } catch {
    /* expired or unreachable */
  }
  return false;
}

export async function bootstrapAuth() {
  try {
    const { data } = await axios.get(`${AUTH_BASE}/api/auth/ntlm`, {
      withCredentials: true,
      timeout: AUTH_TIMEOUT_MS,
    });
    if (data?.token) {
      sessionStorage.setItem("bt_jwt", data.token);
      return { user: data.user, invalidCredentials: false };
    }
  } catch (error) {
    if (isAuthFailureStatus(error.response?.status)) {
      sessionStorage.removeItem("bt_jwt");
      return { user: null, invalidCredentials: true };
    }
    const msg =
      error.code === "ECONNABORTED"
        ? "The sign-in service did not respond. Please try again."
        : error.response?.data?.error ||
          `Could not reach the sign-in service (${error.message || "network error"}).`;
    return { user: null, invalidCredentials: false, error: msg };
  }

  sessionStorage.removeItem("bt_jwt");
  return { user: null, invalidCredentials: false };
}

export async function ensureAuth() {
  sessionStorage.removeItem("bt_jwt");
  return bootstrapAuth();
}

/** External form → tbl_users only. */
export async function loginWithPassword(username, password) {
  try {
    const { data } = await axios.post(
      `${AUTH_BASE}/api/auth/login`,
      { username, password },
      { timeout: AUTH_TIMEOUT_MS },
    );
    if (data?.token) {
      sessionStorage.setItem("bt_jwt", data.token);
      return { user: data.user, invalidCredentials: false };
    }
  } catch (error) {
    if (error.response?.status === 401) {
      sessionStorage.removeItem("bt_jwt");
      return { user: null, invalidCredentials: true };
    }
    const msg =
      error.response?.data?.error ||
      (error.code === "ECONNABORTED"
        ? "The sign-in service did not respond. Please try again."
        : `Could not reach the sign-in service (${error.message || "network error"}).`);
    return { user: null, invalidCredentials: false, error: msg };
  }
  sessionStorage.removeItem("bt_jwt");
  return { user: null, invalidCredentials: false, error: "Sign-in failed." };
}

/** Staff fallback on intranet → AD bind. */
export async function loginWithAdPassword(username, password) {
  try {
    const { data } = await axios.post(
      `${AUTH_BASE}/api/auth/login/ad`,
      { username, password },
      { timeout: AUTH_TIMEOUT_MS },
    );
    if (data?.token) {
      sessionStorage.setItem("bt_jwt", data.token);
      return { user: data.user, invalidCredentials: false };
    }
  } catch (error) {
    if (error.response?.status === 401) {
      sessionStorage.removeItem("bt_jwt");
      return { user: null, invalidCredentials: true };
    }
    const msg =
      error.response?.data?.error ||
      (error.code === "ECONNABORTED"
        ? "The sign-in service did not respond. Please try again."
        : `Could not reach the sign-in service (${error.message || "network error"}).`);
    return { user: null, invalidCredentials: false, error: msg };
  }
  sessionStorage.removeItem("bt_jwt");
  return { user: null, invalidCredentials: false, error: "Sign-in failed." };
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

export async function fetchAdUser() {
  const { data } = await api.get("/ad/me");
  return data;
}

export function clearAuthToken() {
  sessionStorage.removeItem("bt_jwt");
}
