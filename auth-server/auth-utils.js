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

function resolveLoginUserDn(username, adDc, baseDn) {
  const name = String(username || "");
  if (name.includes("@")) return name;

  const fromBaseDn = deriveUpnSuffix(baseDn);
  if (fromBaseDn) return `${name}@${fromBaseDn}`;

  const host = String(adDc || "").trim();
  if (!host || looksLikeIpAddress(host)) return name;
  const domain = host.split(".").slice(1).join(".");
  return domain ? `${name}@${domain}` : name;
}

/** DNS domain from AD_BASE_DN — e.g. DC=ad,DC=one-nds,DC=net → ad.one-nds.net */
function deriveUpnSuffix(baseDn) {
  const parts = String(baseDn || "").match(/DC=([^,]+)/gi);
  if (!parts || !parts.length) return "";
  return parts.map((part) => part.replace(/^DC=/i, "").trim()).filter(Boolean).join(".");
}

function looksLikeIpAddress(host) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(String(host || "").trim());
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

/**
 * Strip IPv6 wrappers so a client address can be compared as IPv4.
 * nginx/Apache may hand "::ffff:10.1.2.3" for an IPv4 client on a dual-stack socket.
 */
function normalizeIpv4(address) {
  const text = String(address || "").trim();
  if (!text) return "";
  const mapped = text.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return mapped[1];
  if (text === "::1") return "127.0.0.1";
  return text;
}

/** The address the proxy forwarded (X-Real-IP), falling back to the socket peer. */
function clientIpFromRequest(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return normalizeIpv4(req.headers["x-real-ip"] || forwarded || req.socket?.remoteAddress || "");
}

function ipv4ToInt(address) {
  const parts = String(address).split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}

/** "10.0.0.0/8, 192.168.0.0/16" → [{ base, mask }] (invalid entries dropped). */
function parseCidrList(value) {
  const networks = [];
  for (const entry of String(value || "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const [addressPart, bitsPart] = entry.split("/");
    const base = ipv4ToInt(normalizeIpv4(addressPart));
    if (base === null) {
      console.warn("[network] ignoring unparseable INTERNAL_NETWORKS entry:", entry);
      continue;
    }
    const bits = bitsPart === undefined ? 32 : Number(bitsPart);
    if (!Number.isInteger(bits) || bits < 0 || bits > 32) {
      console.warn("[network] ignoring bad prefix length in INTERNAL_NETWORKS entry:", entry);
      continue;
    }
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    networks.push({ base: (base & mask) >>> 0, mask });
  }
  return networks;
}

/** True when the client address falls inside one of the allowed networks. */
function isInternalClient(address, networks) {
  const value = ipv4ToInt(normalizeIpv4(address));
  if (value === null || !networks.length) return false;
  return networks.some(({ base, mask }) => ((value & mask) >>> 0) === base);
}

module.exports = {
  deriveAdDomain,
  deriveUpnSuffix,
  ntlmDomainControllerUrl,
  ldapEscape,
  parseCorsOrigins,
  parseBearerToken,
  resolveLoginUserDn,
  userFromJwtPayload,
  refreshGraceExceeded,
  normalizeIpv4,
  clientIpFromRequest,
  parseCidrList,
  isInternalClient,
};
