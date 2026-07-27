"use strict";

const express = require("express");
const cors    = require("cors");
const ntlm    = require("express-ntlm");
const ldap    = require("ldapjs");
const jwt     = require("jsonwebtoken");
const {
  deriveAdDomain,
  ntlmDomainControllerUrl,
  ldapEscape,
  parseCorsOrigins,
  parseBearerToken,
  resolveLoginUserDn,
  userFromJwtPayload,
  refreshGraceExceeded,
  clientIpFromRequest,
  parseCidrList,
  isInternalClient,
} = require("./auth-utils");
const {
  isEnabled: userTableEnabled,
  verifyExternalUser,
  recordSignIn,
} = require("./users");

// ── Config (from environment) ─────────────────────────────────────────────────
const PORT        = parseInt(process.env.AUTH_PORT  || "3001", 10);
const JWT_SECRET  = process.env.JWT_SECRET;
const JWT_EXPIRES = process.env.JWT_EXPIRES || "8h";

const AD_DC       = process.env.AD_DC       || "samba-ad.ad.one-nds.net";
const AD_BASE_DN  = process.env.AD_BASE_DN  || "DC=ad,DC=one-nds,DC=net";
const AD_BIND_USER= process.env.AD_BIND_USER;    // e.g. sa_app_ldap@ad.one-nds.net
const AD_BIND_PW  = process.env.AD_BIND_PASSWORD;
const AD_LDAP_URL = process.env.AD_LDAP_URL || `ldap://${AD_DC}:389`;
/** NetBIOS domain for NTLM (Windows prompt shows DOMAIN\user). Override via AD_DOMAIN if needed. */
const AD_DOMAIN   = process.env.AD_DOMAIN || deriveAdDomain(AD_BASE_DN);
const LDAP_CONNECT_MS = parseInt(process.env.LDAP_CONNECT_TIMEOUT_MS || "10000", 10);
const LDAP_OP_MS      = parseInt(process.env.LDAP_TIMEOUT_MS || "10000", 10);

const missing = [];
if (!JWT_SECRET)   missing.push("JWT_SECRET");
if (!AD_BIND_USER) missing.push("AD_BIND_USER");
if (!AD_BIND_PW)   missing.push("AD_BIND_PASSWORD");
if (missing.length) {
  console.error("[auth-server] FATAL — missing required env var(s):", missing.join(", "));
  console.error("[auth-server] Add them to .env / BT_UPLOAD_APP_ENV on the server, then redeploy.");
  process.exit(1);
}

const CORS_ORIGINS = parseCorsOrigins(
  process.env.CORS_ORIGINS || "http://localhost,http://localhost:5173"
);

/** CIDRs treated as inside the NDS network. Edit here — not an env var. */
const INTERNAL_NETWORKS_CIDRS = "10.0.0.0/8,172.16.0.0/12,192.168.0.0/16";
const INTERNAL_NETWORKS = parseCidrList(INTERNAL_NETWORKS_CIDRS);
/** Feature flag: seamless NTLM for intranet clients. Flip to false for forms only. */
const NTLM_AUTO_SIGNIN = true;

const NTLM_OPTS = {
  domain: AD_DOMAIN,
  domaincontroller: ntlmDomainControllerUrl(AD_LDAP_URL, AD_BASE_DN),
  debug(...args) {
    console.log("[express-ntlm]", ...args);
  },
  forbidden(req, res) {
    const who = req.ntlm ? `${req.ntlm.DomainName || AD_DOMAIN}\\${req.ntlm.UserName}` : "unknown";
    console.warn("[NTLM] invalid credentials for", who);
    res.removeHeader("WWW-Authenticate");
    res.status(401).json({ error: "Invalid credentials." });
  },
};

// This is a stateless bearer-token JSON API, not a cookie/session app: the JWT is
// read from the response body by frontend JS and sent back explicitly via the
// Authorization header on later requests — browsers never attach it automatically
// like a session cookie, so there is no ambient authority for a forged cross-site
// request to ride on. All routes are additionally locked down by an explicit
// CORS_ORIGINS allow-list, so csurf (designed for cookie-authenticated form posts)
// does not apply here.
const app = express(); // nosemgrep: express-check-csurf-middleware-usage
app.use(express.json());

// ── CORS ──────────────────────────────────────────────────────────────────────
app.use(cors({
  origin: CORS_ORIGINS,
  credentials: true,
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
}));

// ── LDAP helper ───────────────────────────────────────────────────────────────
function createLdapClient() {
  return ldap.createClient({
    url: AD_LDAP_URL,
    connectTimeout: LDAP_CONNECT_MS,
    timeout: LDAP_OP_MS,
    reconnect: false,
  });
}

function closeLdapClient(client) {
  if (!client) return;
  try { client.unbind(); } catch { /* already closed */ }
  try { client.destroy(); } catch { /* already destroyed */ }
}

function lookupAdUser(sAMAccountName) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err, result) => {
      if (settled) return;
      settled = true;
      closeLdapClient(client);
      if (err) reject(err);
      else resolve(result);
    };

    const client = createLdapClient();

    client.on("error", (err) => {
      console.error("[LDAP] connection error:", err.message, "| url:", AD_LDAP_URL);
      finish(new Error(`LDAP connection failed: ${err.message}`));
    });

    client.bind(AD_BIND_USER, AD_BIND_PW, (bindErr) => {
      if (bindErr) {
        console.error("[LDAP] bind failed:", bindErr.message, "| user:", AD_BIND_USER);
        return finish(new Error(`LDAP bind failed: ${bindErr.message}`));
      }

      const opts = {
        filter: `(sAMAccountName=${ldapEscape(sAMAccountName)})`,
        scope: "sub",
        attributes: ["displayName", "mail", "sAMAccountName"],
      };

      client.search(AD_BASE_DN, opts, (searchErr, res) => {
        if (searchErr) {
          console.error("[LDAP] search failed:", searchErr.message);
          return finish(new Error(`LDAP search failed: ${searchErr.message}`));
        }

        const entries = [];
        res.on("searchEntry", (entry) => entries.push(entry.pojo));
        res.on("error", (err) => {
          console.error("[LDAP] search stream error:", err.message);
          finish(new Error(`LDAP search error: ${err.message}`));
        });
        res.on("end", () => {
          if (!entries.length) return finish(null, null);
          const attrs = {};
          for (const a of entries[0].attributes) attrs[a.type] = a.values[0] || "";
          finish(null, {
            username: attrs.sAMAccountName || sAMAccountName,
            name:     attrs.displayName    || sAMAccountName,
            email:    attrs.mail           || "",
          });
        });
      });
    });
  });
}

/** Startup probe — logs whether the auth-server container can reach AD. */
function probeLdap() {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok, detail) => {
      if (settled) return;
      settled = true;
      closeLdapClient(client);
      resolve({ ok, detail });
    };

    const client = createLdapClient();
    client.on("error", (err) => finish(false, err.message));
    client.bind(AD_BIND_USER, AD_BIND_PW, (bindErr) => {
      if (bindErr) return finish(false, bindErr.message);
      finish(true, "bind ok");
    });
  });
}

// Explicit claims allowlist — JWTs are base64url-encoded, not encrypted, so
// anyone holding the token can read its payload. Only sign the minimal,
// non-sensitive fields the frontend/backend actually need, even if the AD
// lookup object gains extra attributes (e.g. group DNs) in the future.
function signToken(user) {
  const claims = {
    username: user.username,
    name: user.name,
    email: user.email,
  };
  return jwt.sign(claims, JWT_SECRET, { expiresIn: JWT_EXPIRES });
}

// ── Route 0: Which sign-in the browser should attempt ────────────────────────
app.get("/api/auth/mode", (req, res) => {
  const clientIp = clientIpFromRequest(req);
  const internal = isInternalClient(clientIp, INTERNAL_NETWORKS);
  console.log("[MODE] client ip:", clientIp || "(unknown)", "→", internal ? "internal" : "external");
  res.json({
    network: internal ? "internal" : "external",
    ntlm: internal && NTLM_AUTO_SIGNIN,
    externalAccounts: userTableEnabled(),
    clientIp,
  });
});

// ── Route 1: NTLM auto-negotiate (validated against AD) ───────────────────────
// Domain-joined PCs: seamless SSO via cached Windows session.
// Raw IP / non-intranet: Windows security prompt — password required; AD validates via LDAP SASL.
// express-ntlm returns 401 on the first request (Type 1 challenge); Type 3 must pass AD validation.
app.get(
  "/api/auth/ntlm",
  (req, _res, next) => {
    const hasAuth = Boolean(req.headers.authorization);
    console.log(
      "[NTLM] request received —",
      "method:", req.method,
      "auth header:", hasAuth ? "yes (NTLM round 2+)" : "no (NTLM round 1 challenge)",
      "ip:", req.headers["x-real-ip"] || req.socket.remoteAddress,
    );
    next();
  },
  ntlm(NTLM_OPTS),
  async (req, res) => {
    console.log("[NTLM] handler reached (NTLM handshake complete)");
    console.log("[NTLM] req.ntlm:", JSON.stringify(req.ntlm ?? null));

    if (!req.ntlm?.Authenticated) {
      console.warn("[NTLM] credentials not validated against AD");
      res.removeHeader("WWW-Authenticate");
      return res.status(401).json({ error: "NTLM authentication failed — invalid or missing credentials." });
    }

    const sAMAccountName = req.ntlm?.UserName;
    if (!sAMAccountName) {
      console.warn("[NTLM] no username — req.ntlm was empty or missing UserName");
      res.removeHeader("WWW-Authenticate");
      return res.status(401).json({ error: "NTLM authentication failed — no username received." });
    }

    console.log("[NTLM] sAMAccountName:", sAMAccountName);

    try {
      const user = await lookupAdUser(sAMAccountName);
      console.log("[NTLM] AD lookup result:", JSON.stringify(user ?? null));

      if (!user) {
        console.warn("[NTLM] user not found in AD:", sAMAccountName);
        return res.status(404).json({ error: `User '${sAMAccountName}' not found in AD.` });
      }

      // Staff are never written to tbl_users — AD is the authority.
      console.log("[NTLM] success — issuing JWT for:", user.username, "name:", user.name);
      res.json({ token: signToken(user), user });
    } catch (err) {
      console.error("[NTLM] AD lookup error:", err.message, "— issuing JWT from NTLM identity");
      const ntlmUser = {
        username: sAMAccountName,
        name: sAMAccountName,
        email: "",
      };
      res.json({ token: signToken(ntlmUser), user: ntlmUser });
    }
  }
);

/** Validate a Windows login by binding to AD as that user. */
function verifyAdUser(username, password) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      try { verifyClient.unbind(); } catch { /* already closed */ }
      resolve(result);
    };

    const userDn = resolveLoginUserDn(username, AD_DC, AD_BASE_DN);
    const verifyClient = ldap.createClient({
      url: AD_LDAP_URL,
      connectTimeout: LDAP_CONNECT_MS,
      timeout: LDAP_OP_MS,
      reconnect: false,
    });

    verifyClient.on("error", (err) => {
      console.error("[LOGIN] AD connection error:", err.message, "| url:", AD_LDAP_URL);
      try { verifyClient.destroy(); } catch { /* already destroyed */ }
      finish({ status: "unavailable", detail: err.message });
    });

    verifyClient.bind(userDn, password, (bindErr) => {
      if (bindErr) {
        console.warn("[LOGIN] AD bind rejected for", userDn, "—", bindErr.message);
        return finish({ status: "invalid" });
      }
      finish({ status: "ok" });
    });
  });
}

// ── Route 2: External sign-in (tbl_users only) ────────────────────────────────
app.post("/api/auth/login", async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: "username and password are required." });
  }

  const external = await verifyExternalUser(username, password);
  if (external.status === "ok") {
    console.log("[LOGIN] external account:", external.user.username);
    await recordSignIn(external.user);
    return res.json({ token: signToken(external.user), user: external.user });
  }
  if (external.status === "unavailable") {
    console.error("[LOGIN] tbl_users unavailable:", external.detail);
    return res.status(502).json({
      error: "Sign-in service temporarily unavailable.",
      detail: external.detail,
    });
  }

  console.warn("[LOGIN] invalid external credentials for", String(username).trim().toLowerCase());
  return res.status(401).json({ error: "Invalid credentials." });
});

// ── Route 2b: Staff AD password sign-in (intranet only) ───────────────────────
app.post("/api/auth/login/ad", async (req, res) => {
  const clientIp = clientIpFromRequest(req);
  if (!isInternalClient(clientIp, INTERNAL_NETWORKS)) {
    console.warn("[LOGIN/AD] rejected outside client:", clientIp || "(unknown)");
    return res.status(403).json({ error: "AD sign-in is only available on the NDS network." });
  }

  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: "username and password are required." });
  }

  const ad = await verifyAdUser(username, password);
  if (ad.status === "unavailable") {
    console.error("[LOGIN/AD] directory unreachable:", ad.detail);
    return res.status(502).json({ error: "AD connection failed.", detail: ad.detail });
  }
  if (ad.status === "invalid") {
    return res.status(401).json({ error: "Invalid credentials." });
  }

  const sAMAccountName = String(username).split("@")[0];
  try {
    const user = await lookupAdUser(sAMAccountName);
    const profile = user || { username: sAMAccountName, name: sAMAccountName, email: "" };
    console.log("[LOGIN/AD] success:", profile.username);
    return res.json({ token: signToken(profile), user: profile });
  } catch (err) {
    console.error("[LOGIN/AD] lookup error:", err.message, "— issuing JWT from the login name");
    const profile = { username: sAMAccountName, name: sAMAccountName, email: "" };
    return res.json({ token: signToken(profile), user: profile });
  }
});

// ── Route 3: Silent JWT refresh (no NTLM, no page reload) ────────────────────
// Accepts a still-valid token, or one expired within JWT_REFRESH_GRACE_SEC.
const JWT_REFRESH_GRACE_SEC = parseInt(process.env.JWT_REFRESH_GRACE_SEC || "900", 10);

app.post("/api/auth/refresh", (req, res) => {
  const token = parseBearerToken(req.headers.authorization);
  if (!token) return res.status(401).json({ error: "No token." });

  try {
    let decoded;
    try {
      decoded = jwt.verify(token, JWT_SECRET);
    } catch (err) {
      if (err.name !== "TokenExpiredError") throw err;
      decoded = jwt.verify(token, JWT_SECRET, { ignoreExpiration: true });
      if (refreshGraceExceeded(decoded, JWT_REFRESH_GRACE_SEC)) {
        return res.status(401).json({ error: "Token expired." });
      }
    }

    const user = userFromJwtPayload(decoded);
    if (!user.username) return res.status(401).json({ error: "Invalid token payload." });
    res.json({ token: signToken(user), user });
  } catch {
    res.status(401).json({ error: "Invalid token." });
  }
});

// ── Route 4: Token profile ───────────────────────────────────────────────────
app.get("/api/auth/me", (req, res) => {
  const token = parseBearerToken(req.headers.authorization);
  if (!token) return res.status(401).json({ error: "No token." });
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    res.json({ user: userFromJwtPayload(decoded) });
  } catch {
    res.status(401).json({ error: "Invalid or expired token." });
  }
});

// ── Health ────────────────────────────────────────────────────────────────────
app.get("/health", (_req, res) => res.json({ status: "ok", service: "ingestify-auth-server" }));

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`[auth-server] Listening on port ${PORT}`);
    console.log(`[auth-server] LDAP url: ${AD_LDAP_URL}  Base: ${AD_BASE_DN}`);
    console.log(`[auth-server] NTLM domain: ${AD_DOMAIN}  DC: ${ntlmDomainControllerUrl(AD_LDAP_URL, AD_BASE_DN)}`);
    console.log(`[auth-server] CORS origins: ${CORS_ORIGINS.join(", ")}`);
    console.log(
      `[auth-server] NTLM auto sign-in: ${NTLM_AUTO_SIGNIN ? "on" : "off"}` +
      `  internal networks: ${INTERNAL_NETWORKS_CIDRS}`
    );
    console.log(
      `[auth-server] User table: ${userTableEnabled() ? "enabled (tbl_users — external accounts)" : "disabled (no DATABASE_URL)"}`
    );
    probeLdap().then(({ ok, detail }) => {
      if (ok) console.log("[auth-server] LDAP startup probe: OK");
      else console.error("[auth-server] LDAP startup probe FAILED:", detail);
    });
  });
}

module.exports = { app };
