"use strict";

const express = require("express");
const cors    = require("cors");
const ntlm    = require("express-ntlm");
const ldap    = require("ldapjs");
const jwt     = require("jsonwebtoken");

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

const CORS_ORIGINS = (process.env.CORS_ORIGINS || "http://localhost,http://localhost:5173")
  .split(",").map((s) => s.trim()).filter(Boolean);

/** NetBIOS domain from AD_BASE_DN — e.g. DC=ad,DC=one-nds,DC=net → ONE-NDS */
function deriveAdDomain(baseDn) {
  const parts = String(baseDn).match(/DC=([^,]+)/gi);
  if (!parts || parts.length < 2) return "ONE-NDS";
  return parts[1].replace(/^DC=/i, "").toUpperCase();
}

/** express-ntlm expects ldap://host:port/BaseDN — validates password via AD SASL bind. */
function ntlmDomainControllerUrl() {
  const base = AD_LDAP_URL.replace(/\/$/, "");
  const pathStart = base.indexOf("/", base.indexOf("://") + 3);
  if (pathStart !== -1 && base.length > pathStart + 1) return base;
  return `${base}/${AD_BASE_DN}`;
}

const NTLM_OPTS = {
  domain: AD_DOMAIN,
  domaincontroller: ntlmDomainControllerUrl(),
  debug(...args) {
    console.log("[express-ntlm]", ...args);
  },
  forbidden(req, res) {
    const who = req.ntlm ? `${req.ntlm.DomainName || AD_DOMAIN}\\${req.ntlm.UserName}` : "unknown";
    console.warn("[NTLM] invalid credentials for", who);
    // Explicitly remove WWW-Authenticate so the browser does not re-open the login popup.
    res.removeHeader("WWW-Authenticate");
    res.status(401).json({ error: "Invalid credentials." });
  },
};

/** ldapjs v3 removed ldap.escape — inline RFC 4515 escape for filter values. */
function ldapEscape(value) {
  return String(value)
    .replace(/\\/g, "\\5c")
    .replace(/\*/g, "\\2a")
    .replace(/\(/g, "\\28")
    .replace(/\)/g, "\\29")
    .replace(/\0/g, "\\00");
}

const app = express();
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

function signToken(payload) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES });
}

// ── Route 1: NTLM auto-negotiate (validated against AD) ───────────────────────
// Domain-joined PCs: seamless SSO via cached Windows session.
// Raw IP / non-intranet: browser would show a credential popup — we block that by
// returning 401 JSON immediately when no Authorization header is present yet.
// The browser (with withCredentials:true) will send the NTLM token automatically
// on domain-joined machines without a popup; non-domain machines get a clean 401.
app.get(
  "/api/auth/ntlm",
  (req, res, next) => {
    const hasAuth = Boolean(req.headers.authorization);
    console.log(
      "[NTLM] request received —",
      "method:", req.method,
      "auth header:", hasAuth ? "yes (NTLM round 2+)" : "no (initial request — no popup)",
      "ip:", req.headers["x-real-ip"] || req.socket.remoteAddress,
    );

    // Block the WWW-Authenticate challenge that triggers the browser login popup.
    // Only proceed to express-ntlm when the browser has already sent an NTLM token.
    if (!hasAuth) {
      res.removeHeader("WWW-Authenticate");
      return res.status(401).json({ error: "Authentication required.", ntlm: false });
    }

    next();
  },
  ntlm(NTLM_OPTS),
  async (req, res) => {
    console.log("[NTLM] handler reached (NTLM handshake complete)");
    console.log("[NTLM] req.ntlm:", JSON.stringify(req.ntlm ?? null));

    if (!req.ntlm?.Authenticated) {
      console.warn("[NTLM] credentials not validated against AD");
      // Remove WWW-Authenticate to prevent the browser from re-opening the login popup.
      res.removeHeader("WWW-Authenticate");
      return res.status(401).json({ error: "NTLM authentication failed — invalid or missing credentials." });
    }

    const sAMAccountName = req.ntlm?.UserName;
    if (!sAMAccountName) {
      console.warn("[NTLM] no username — req.ntlm was empty or missing UserName");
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

      console.log("[NTLM] success — issuing JWT for:", user.username, "name:", user.name);
      res.json({ token: signToken(user), user });
    } catch (err) {
      // NTLM succeeded — issue JWT from Windows identity when LDAP unreachable from Docker.
      // Backend /api/ad/me may still enrich via its own LDAP lookup. Not a manual-login fallback.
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

// ── Route 2: Manual login — for dev (raw IP, no intranet zone) ────────────────
// React POST { username, password } → validates creds via LDAP bind, returns JWT.
app.post("/api/auth/login", async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: "username and password are required." });
  }

  // Attempt to bind as the user to validate password
  const userDn = username.includes("@") ? username : `${username}@${AD_DC.split(".").slice(1).join(".")}`;
  const verifyClient = ldap.createClient({ url: `ldap://${AD_DC}` });

  verifyClient.on("error", (err) => {
    verifyClient.destroy();
    return res.status(502).json({ error: "AD connection failed.", detail: err.message });
  });

  verifyClient.bind(userDn, password, async (bindErr) => {
    verifyClient.unbind();
    if (bindErr) {
      return res.status(401).json({ error: "Invalid credentials." });
    }
    // Credentials valid — pull display name from service account lookup
    try {
      const sAMAccountName = username.split("@")[0];
      const user = await lookupAdUser(sAMAccountName);
      const profile = user || { username: sAMAccountName, name: sAMAccountName, email: "" };
      res.json({ token: signToken(profile), user: profile });
    } catch (err) {
      console.error("[LOGIN] AD lookup error:", err.message);
      res.status(502).json({ error: "AD lookup failed.", detail: err.message });
    }
  });
});

// ── Route 3: Silent JWT refresh (no NTLM, no page reload) ────────────────────
// Accepts a still-valid token, or one expired within JWT_REFRESH_GRACE_SEC.
const JWT_REFRESH_GRACE_SEC = parseInt(process.env.JWT_REFRESH_GRACE_SEC || "900", 10);

app.post("/api/auth/refresh", (req, res) => {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
  if (!token) return res.status(401).json({ error: "No token." });

  try {
    let decoded;
    try {
      decoded = jwt.verify(token, JWT_SECRET);
    } catch (err) {
      if (err.name !== "TokenExpiredError") throw err;
      decoded = jwt.verify(token, JWT_SECRET, { ignoreExpiration: true });
      const expiredBy = Math.floor(Date.now() / 1000) - decoded.exp;
      if (expiredBy > JWT_REFRESH_GRACE_SEC) {
        return res.status(401).json({ error: "Token expired." });
      }
    }

    const user = {
      username: decoded.username,
      name: decoded.name || decoded.username,
      email: decoded.email || "",
    };
    if (!user.username) return res.status(401).json({ error: "Invalid token payload." });
    res.json({ token: signToken(user), user });
  } catch {
    res.status(401).json({ error: "Invalid token." });
  }
});

// ── Route 4: Token profile ───────────────────────────────────────────────────
app.get("/api/auth/me", (req, res) => {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
  if (!token) return res.status(401).json({ error: "No token." });
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    res.json({ user: { username: decoded.username, name: decoded.name, email: decoded.email } });
  } catch {
    res.status(401).json({ error: "Invalid or expired token." });
  }
});

// ── Health ────────────────────────────────────────────────────────────────────
app.get("/health", (_req, res) => res.json({ status: "ok", service: "bt-upload-auth-server" }));

app.listen(PORT, () => {
  console.log(`[auth-server] Listening on port ${PORT}`);
  console.log(`[auth-server] LDAP url: ${AD_LDAP_URL}  Base: ${AD_BASE_DN}`);
  console.log(`[auth-server] NTLM domain: ${AD_DOMAIN}  DC: ${ntlmDomainControllerUrl()}`);
  console.log(`[auth-server] CORS origins: ${CORS_ORIGINS.join(", ")}`);
  probeLdap().then(({ ok, detail }) => {
    if (ok) console.log("[auth-server] LDAP startup probe: OK");
    else console.error("[auth-server] LDAP startup probe FAILED:", detail);
  });
});
