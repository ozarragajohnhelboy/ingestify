/**
 * Current user from Apache GSSAPI + LDAP via GET /api/ad/me (must be behind Apache).
 */
import { api } from "./client.js";

export async function fetchAdUser() {
  const { data } = await api.get("/ad/me");
  return data;
}
