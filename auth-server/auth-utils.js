"use strict";

/** NetBIOS domain from AD_BASE_DN — e.g. DC=ad,DC=one-nds,DC=net → ONE-NDS */
function deriveAdDomain(baseDn) {
  const parts = String(baseDn).match(/DC=([^,]+)/gi);
  if (!parts || parts.length < 2) return "ONE-NDS";
  return parts[1].replace(/^DC=/i, "").toUpperCase();
}

/** express-ntlm expects ldap://host:port/BaseDN — validates password via AD SASL bind. */
function ntlmDomainControllerUrl(ldapUrl, baseDn) {
  const base = String(ldapUrl || "").replace(/\/$/, "");
  const pathStart = base.indexOf("/", base.indexOf("://") + 3);
  if (pathStart !== -1 && base.length > pathStart + 1) return base;
  return `${base}/${baseDn}`;
}

/** ldapjs v3 removed ldap.escape — inline RFC 4515 escape for filter values. */
function ldapEscape(value) {
  return String(value)
    .replace(/\\/g, "\\5c")
    .replace(/\*/g, "\\2a")
    .replace(/\(/g, "\\28")
    .replace(/\)/g, "\\29")
    .replace(/\0/g, "\\00");
}

function parseCorsOrigins(value) {
  return String(value || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseBearerToken(authHeader) {
  const header = String(authHeader || "");
  return header.startsWith("Bearer ") ? header.slice(7) : null;
}

function resolveLoginUserDn(username, adDc) {
  const name = String(username || "");
  if (name.includes("@")) return name;
  const domain = String(adDc || "").split(".").slice(1).join(".");
  return `${name}@${domain}`;
}

function userFromJwtPayload(decoded) {
  return {
    username: decoded.username,
    name: decoded.name || decoded.username,
    email: decoded.email || "",
  };
}

function refreshGraceExceeded(decoded, graceSec) {
  const expiredBy = Math.floor(Date.now() / 1000) - decoded.exp;
  return expiredBy > graceSec;
}

module.exports = {
  deriveAdDomain,
  ntlmDomainControllerUrl,
  ldapEscape,
  parseCorsOrigins,
  parseBearerToken,
  resolveLoginUserDn,
  userFromJwtPayload,
  refreshGraceExceeded,
};
