/**
 * AD identity API — fetches current user info from /api/ad/me.
 * Stores the sAMAccountName in a module-level ref so API interceptors can read it.
 */
import axios from "axios";

const api = axios.create({ baseURL: "/api", timeout: 10000 });

// Module-level ref read by interceptors in other API files.
let _createdBy = null;

/** Returns the current sAMAccountName, or null if not yet resolved. */
export function getCreatedBy() {
  return _createdBy;
}

/** Call once after fetching the AD user; all subsequent upload requests will include the header. */
export function setCreatedByHeader(samAccountName) {
  _createdBy = samAccountName || null;
}

/** Fetch current user from backend (driven by WINDOWS_USER env var + LDAP). */
export async function fetchAdUser() {
  try {
    const { data } = await api.get("/ad/me");
    return data; // { sam_account_name, distinguished_name, member_of }
  } catch {
    return { sam_account_name: null, distinguished_name: null, member_of: [] };
  }
}
