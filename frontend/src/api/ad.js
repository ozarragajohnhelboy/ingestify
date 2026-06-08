/**
 * Current user from Apache GSSAPI + LDAP via GET /api/ad/me (must be behind Apache).
 */
import axios from "axios";
import { api } from "./client.js";

const AUTH_BASE = "/auth";   // proxied to auth-server via Apache/nginx

/**
 * NTLM via express-ntlm — browser handles auth (native prompt on IP, seamless on hostname).
 */
export async function bootstrapAuth() {
  const { data } = await axios.get(`${AUTH_BASE}/api/auth/ntlm`, { withCredentials: true });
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
