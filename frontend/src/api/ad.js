/**
 * Current user from Apache GSSAPI + LDAP via GET /api/ad/me (must be behind Apache).
 */
import axios from "axios";

const api = axios.create({ baseURL: "/api", timeout: 10000, withCredentials: true });

export async function fetchAdUser() {
  const { data } = await api.get("/ad/me");
  return data;
}
