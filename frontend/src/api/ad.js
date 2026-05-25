/**
 * AD identity API.
 *
 * Resolution order (first hit wins):
 *   1) Local helper agent at http://127.0.0.1:9876/whoami
 *      Each user installs `desktop/user-agent` on their own PC; it
 *      exposes the Windows account name on a loopback port so the
 *      identity is correct even when the backend is shared.
 *   2) Backend /api/ad/me — server-side fallback that reads the
 *      WINDOWS_USER env var and (optionally) enriches via LDAP.
 *
 * The first non-empty `sam_account_name` is stored in a module-level
 * ref so the upload/metrocount API interceptors can attach it as the
 * `X-Created-By` request header.
 */
import axios from "axios";

const AGENT_URL = "http://127.0.0.1:9876/whoami";
const AGENT_TIMEOUT_MS = 1500;

const api = axios.create({ baseURL: "/api", timeout: 10000 });

let _createdBy = null;
let _ready = null;

export function getCreatedBy() {
  return _createdBy;
}

export function setCreatedByHeader(samAccountName) {
  _createdBy = samAccountName || null;
}

async function fetchFromAgent() {
  try {
    const { data } = await axios.get(AGENT_URL, { timeout: AGENT_TIMEOUT_MS });
    const username = (data && data.username) ? String(data.username).trim() : "";
    if (!username) return null;
    const computer = data?.computer ? String(data.computer) : "";
    return {
      sam_account_name: username,
      distinguished_name: computer ? `${username}@${computer}` : null,
      member_of: [],
      source: "agent",
    };
  } catch {
    return null;
  }
}

async function fetchFromBackend() {
  try {
    const { data } = await api.get("/ad/me");
    return { ...data, source: "backend" };
  } catch {
    return { sam_account_name: null, distinguished_name: null, member_of: [], source: "none" };
  }
}

/**
 * Resolve the current user. Tries the local helper agent first, then
 * the backend `/api/ad/me`. Always resolves to an object — never throws.
 */
export async function fetchAdUser() {
  const fromAgent = await fetchFromAgent();
  if (fromAgent && fromAgent.sam_account_name) {
    setCreatedByHeader(fromAgent.sam_account_name);
    return fromAgent;
  }
  const fromBackend = await fetchFromBackend();
  if (fromBackend?.sam_account_name) {
    setCreatedByHeader(fromBackend.sam_account_name);
  }
  return fromBackend;
}

/** Resolves user identity as soon as this module loads (before first upload). */
_ready = fetchAdUser();

/** Await before uploads so X-Created-By is always set when the agent is available. */
export function waitForCreatedBy() {
  return _ready;
}
