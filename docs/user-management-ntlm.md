# User Management — NTLM Seamless Login & Hybrid Access

This document describes authentication and user identity in Ingestify App: office seamless login via **NTLM → JWT**, plus **hybrid access** for clients outside the office network (login page + admin-managed accounts).

---

## Table of contents

1. [Overview](#1-overview)
2. [Architecture](#2-architecture)
3. [Auth methods (`AUTH_METHOD`)](#3-auth-methods-auth_method)
4. [Seamless NTLM login (JWT mode — recommended)](#4-seamless-ntlm-login-jwt-mode--recommended)
5. [Code reference — NTLM / JWT path](#5-code-reference--ntlm--jwt-path)
6. [JWT lifecycle & silent refresh](#6-jwt-lifecycle--silent-refresh)
7. [Browser credential prompt & user switching](#7-browser-credential-prompt--user-switching)
8. [Identity on API requests (`created_by`)](#8-identity-on-api-requests-created_by)
9. [Key files](#9-key-files)
10. [Configuration](#10-configuration)
11. [Operational notes](#11-operational-notes)
12. [Hybrid access (outside office network)](#12-hybrid-access-outside-office-network)
13. [Hybrid access — code & files](#13-hybrid-access--code--files)
14. [Decision log](#14-decision-log)

---

## 1. Overview

| Capability | How it works |
|------------|--------------|
| Office users sign in without typing a password (when possible) | NTLM via Windows session on domain-joined PCs |
| Every upload / DB write has a human-readable author | LDAP `displayName` → `request.state.created_by` |
| App identity is consistent across routers | All auth middlewares set the same `request.state` fields |
| Long sessions without page reload | Silent JWT refresh on user activity |
| Access from outside the office network | Network-gated login page + admin-created `app_user` accounts |
| Office seamless SSO stays intact | Network detection first — login page is for external networks only, not for NTLM failure on the office network |
| Foreign offices without AD | `app_user` table; admin creates accounts |

---

## 2. Architecture

```text
Browser (React SPA)
   │
   ├─ /auth/*  ──►  auth-server (Express)
   │                  • GET  /api/auth/ntlm     → NTLM handshake → JWT
   │                  • POST /api/auth/login    → manual AD LDAP bind → JWT (dev)
   │                  • POST /api/auth/refresh  → silent JWT renewal
   │                  • GET  /api/auth/me       → token profile
   │
   └─ /api/*   ──►  FastAPI backend
                      • JwtAuthMiddleware verifies Bearer JWT
                      • Sets request.state.remote_user / sam_account_name / created_by
                      • GET /api/ad/me → current user profile for UI
```

**Public entry** is usually Apache (`:80`), which proxies:

| Path | Upstream |
|------|----------|
| `/auth/` | `auth-server:3001` |
| `/api/` | `backend:8000` |
| `/` | `frontend:80` |

The frontend nginx config mirrors the same `/auth/` and `/api/` proxy layout when used without Apache.

```mermaid
sequenceDiagram
    participant Browser
    participant Proxy as Apache / nginx
    participant Auth as auth-server
    participant AD as Active Directory
    participant API as FastAPI

    Browser->>Proxy: GET /auth/api/auth/ntlm
    Proxy->>Auth: proxy
    Auth->>Browser: NTLM challenge
    Browser->>Auth: NTLM response (Windows credentials)
    Auth->>AD: validate + LDAP lookup (displayName, mail)
    Auth->>Browser: { token: JWT, user }
    Note over Browser: Store JWT in sessionStorage.bt_jwt
    Browser->>Proxy: GET /api/ad/me (Authorization: Bearer JWT)
    Proxy->>API: forward Authorization
    API->>Browser: profile (created_by, sam_account_name, …)
```

---

## 3. Auth methods (`AUTH_METHOD`)

Configured via `.env` / `BT_UPLOAD_APP_ENV`. The backend loads **one** middleware:

| `AUTH_METHOD` | Middleware | When to use |
|---------------|------------|-------------|
| `jwt` | `JwtAuthMiddleware` | **Recommended.** Express auth-server issues JWT after NTLM; FastAPI verifies Bearer tokens. |
| `ntlm` | `PurePythonNtlmMiddleware` | Legacy — NTLM handshake directly on FastAPI (no auth-server JWT). |
| `proxy` | `ProxyAuthMiddleware` | Apache Kerberos/GSSAPI → `X-Remote-User` (requires keytab). See [apache-gssapi.md](./apache-gssapi.md). |

All three modes expose the **same** request identity fields:

| Field | Meaning |
|-------|---------|
| `request.state.remote_user` | Raw authenticated username |
| `request.state.sam_account_name` | Normalised sAMAccountName |
| `request.state.created_by` | LDAP display name (for DB writes) |
| `request.state.user_info` | Full profile (`username`, `name`, `email`) — JWT mode |
| `request.state.correlation_id` | `X-Request-ID` |

---

## 4. Seamless NTLM login (JWT mode — recommended)

### Behaviour by client context

| Client context | User experience |
|----------------|-----------------|
| Domain-joined PC, intranet hostname | **Seamless** — browser sends cached Windows credentials; no password prompt |
| Raw IP / non-intranet zone | Browser may show **native Windows credential prompt** |
| Wrong / cancelled credentials | Frontend shows `AuthCredentialsModal` (retry / dismiss) |

There is **no custom web login form** in the current app. Manual AD login exists only as an API on the auth-server (`POST /api/auth/login`) for development.

### Frontend bootstrap (page load)

1. `ensureValidAuth()`:
   - If `sessionStorage.bt_jwt` exists → try `GET /api/ad/me`
   - If that fails (or no token) → `bootstrapAuth()` → `GET /auth/api/auth/ntlm`
2. On success → store JWT in `sessionStorage.bt_jwt`
3. Load app data (`fetchAdUser`, app info) and show display name in the header
4. Dispatch `bt-auth-ready` so upload hooks that need auth can load limits

---

## 5. Code reference — NTLM / JWT path

Code below is from the NTLM → JWT path (trimmed for readability where noted).

### 5.1 Middleware selection — `backend/app/main.py`

```python
_auth_method = (settings.auth_method or "proxy").strip().lower()

if _auth_method == "jwt":
    app.add_middleware(JwtAuthMiddleware)
elif _auth_method == "ntlm":
    app.add_middleware(PurePythonNtlmMiddleware)
else:
    app.add_middleware(ProxyAuthMiddleware)
```

### 5.2 Settings — `backend/app/config.py`

```python
# Auth method:
#   "jwt"   = Express auth-server issues JWT; FastAPI verifies it (recommended).
#   "ntlm"  = pure-Python NTLM handshake (legacy, no keytab).
#   "proxy" = Apache GSSAPI X-Remote-User (requires keytab).
auth_method: str = "proxy"

# Shared secret with the Express auth-server. Required when AUTH_METHOD=jwt.
jwt_secret: str = ""
```

### 5.3 JWT verify — `backend/app/middleware/jwt_auth.py`

```python
class JwtAuthMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:
        # ... exempt paths + extract Bearer token ...

        payload = pyjwt.decode(token, jwt_secret, algorithms=["HS256"])
        username = payload.get("username", "")
        name = payload.get("name", username)
        email = payload.get("email", "")

        request.state.remote_user = username
        request.state.sam_account_name = username
        request.state.created_by = name          # displayName → created_by in DB
        request.state.user_info = {
            "username": username,
            "name": name,
            "email": email,
        }

        response = await call_next(request)
        if name:
            response.headers["X-Created-By"] = name
        return response
```

### 5.4 Current user API — `backend/app/routers/ad.py`

```python
@router.get("/me")
def get_current_ad_user(request: Request) -> dict:
    remote_user = getattr(request.state, "remote_user", None)
    if not remote_user:
        raise HTTPException(status_code=401, detail="Not authenticated.")

    sam = getattr(request.state, "sam_account_name", None) or ""
    created_by = getattr(request.state, "created_by", None)
    user_info = getattr(request.state, "user_info", {}) or {}
    email = user_info.get("email", "")

    ad_info = lookup_ad_user(sam) if sam else None
    if ad_info:
        return {
            **ad_info,
            "created_by": created_by,
            "remote_user": remote_user,
            "email": email or ad_info.get("email", ""),
        }

    return {
        "sam_account_name": sam or None,
        "display_name": created_by,
        "created_by": created_by,
        "remote_user": remote_user,
        "email": email,
    }
```

### 5.5 Auth-server — NTLM → JWT (`auth-server/auth-server.js`)

```javascript
app.get(
  "/api/auth/ntlm",
  ntlm(NTLM_OPTS),
  async (req, res) => {
    if (!req.ntlm?.Authenticated) {
      return res.status(401).json({ error: "NTLM authentication failed — invalid or missing credentials." });
    }

    const sAMAccountName = req.ntlm?.UserName;
    // ...
    const user = await lookupAdUser(sAMAccountName);
    if (!user) {
      return res.status(404).json({ error: `User '${sAMAccountName}' not found in AD.` });
    }
    res.json({ token: signToken(user), user });
  }
);
```

Silent refresh (same file):

```javascript
app.post("/api/auth/refresh", (req, res) => {
  const token = parseBearerToken(req.headers.authorization);
  // verify token (or expired within JWT_REFRESH_GRACE_SEC)
  const user = userFromJwtPayload(decoded);
  res.json({ token: signToken(user), user });
});
```

### 5.6 Frontend auth API — `frontend/src/api/ad.js`

```javascript
const AUTH_BASE = "/auth";   // proxied to auth-server via Apache/nginx

export async function bootstrapAuth() {
  try {
    const { data } = await axios.get(`${AUTH_BASE}/api/auth/ntlm`, { withCredentials: true });
    if (data?.token) {
      sessionStorage.setItem("bt_jwt", data.token);
      return { user: data.user, invalidCredentials: false };
    }
  } catch (error) {
    if (isAuthFailureStatus(error.response?.status)) {
      sessionStorage.removeItem("bt_jwt");
      return { user: null, invalidCredentials: true };
    }
    return { user: null, invalidCredentials: false };
  }
  sessionStorage.removeItem("bt_jwt");
  return { user: null, invalidCredentials: false };
}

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

export async function refreshAuthToken() {
  const token = sessionStorage.getItem("bt_jwt");
  if (!token) return false;
  const { data } = await axios.post(
    `${AUTH_BASE}/api/auth/refresh`,
    {},
    { headers: { Authorization: `Bearer ${token}` }, withCredentials: true },
  );
  if (data?.token) {
    sessionStorage.setItem("bt_jwt", data.token);
    return true;
  }
  return false;
}
```

### 5.7 API client Bearer attach — `frontend/src/api/client.js`

```javascript
export const api = axios.create({
  baseURL: "/api",
  timeout: 600000,
});

api.interceptors.request.use((config) => {
  const token = sessionStorage.getItem("bt_jwt");
  if (token) config.headers["Authorization"] = `Bearer ${token}`;
  return config;
});

// On 401, drop stale JWT so the next page load re-runs NTLM bootstrap
// (only if the failed request used the same token currently in sessionStorage).
```

### 5.8 Silent refresh hook — `frontend/src/hooks/useAuthRefresh.js`

```javascript
export function useAuthRefresh() {
  useEffect(() => {
    const tryRefresh = async () => {
      const token = sessionStorage.getItem("bt_jwt");
      if (!token || !tokenNeedsRefresh(token) || refreshInFlight) return;
      // throttle + activity / interval → refreshAuthToken()
    };
    // ACTIVITY_EVENTS listeners + setInterval(...)
  }, []);
}
```

### 5.9 App bootstrap — `frontend/src/App.jsx`

```javascript
useAuthRefresh();

useEffect(() => {
  const alive = { current: true };
  (async () => {
    try {
      const auth = await ensureValidAuth();
      if (auth?.invalidCredentials && alive.current) {
        setShowAuthCredentialsPrompt(true);
      }
      if (auth?.user) window.dispatchEvent(new Event("bt-auth-ready"));
    } catch {
      // NTLM failed or browser blocked credentials — app still loads below.
    }
    if (!alive.current) return;
    await loadAppData(alive);
    window.dispatchEvent(new Event("bt-auth-ready"));
  })();
  return () => { alive.current = false; };
}, []);
```

Header shows the authenticated display name (`adUser.created_by`). Invalid NTLM uses `AuthCredentialsModal` (`frontend/src/components/AuthCredentialsModal.jsx`).

### 5.10 Proxy `/auth/` — `frontend/nginx.conf`

```nginx
location /auth/ {
    proxy_pass http://auth-server:3001/;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header Authorization $http_authorization;
    proxy_read_timeout 30s;
}
```

Apache JWT/dev template does the same idea via `ProxyPass /auth/ ...` in `deploy/apache/bt-upload-dev.conf.template`.

---

## 6. JWT lifecycle & silent refresh

| Setting | Typical value | Purpose |
|---------|---------------|---------|
| `JWT_EXPIRES` | `8h` | Token lifetime |
| `JWT_REFRESH_GRACE_SEC` | `900` (15 min) | Accept recently expired tokens for refresh only |
| Refresh lead time (frontend) | 1 hour before `exp` | Proactive renewal while the user is active |

- Updates `sessionStorage.bt_jwt` only — **no page reload**, no modal
- Activity-throttled + periodic check while the tab is visible

---

## 7. Browser credential prompt & user switching

These are **two separate layers**:

| Layer | Stored where | Controls |
|-------|--------------|----------|
| Windows / NTLM identity | OS session + browser credential cache | Who auth-server turns into a JWT |
| App JWT | `sessionStorage.bt_jwt` | Who the API accepts |

### If the user typed a **different AD account** in the browser prompt

That account **will** enter the app. The header shows that user’s display name / `created_by`.

### How to “log out” / switch back

| Action | Effect |
|--------|--------|
| Clear `bt_jwt` + reload | Forces NTLM bootstrap again |
| Normal F5 while JWT is still valid | Reuses JWT; does not re-run NTLM |
| New Incognito / Private window | Fresh prompt opportunity |
| Windows Sign out / Switch user | Most reliable way to change NTLM identity |
| Sign out (clear JWT then reload) | Re-checks Windows/AD identity on next bootstrap |

Optional product behaviour: clear JWT on every full page load so refresh always re-checks Windows/AD identity — if AD is healthy the user name returns seamlessly; otherwise the credential prompt returns.

---

## 8. Identity on API requests (`created_by`)

The API **does not** trust a client-supplied `X-Created-By` header for author identity.

After auth middleware runs, routers read:

```python
created_by = getattr(request.state, "created_by", None)
```

Used when writing jobs / projects for BT upload, MetroCount, and TRJ ingest.

Exempt from auth (examples): `/health`, `/api/health`, `/api/ops/auth-status`, OpenAPI docs.

---

## 9. Key files

| Layer | Path | Role |
|-------|------|------|
| Auth gateway | `auth-server/auth-server.js` | NTLM, login, refresh, JWT issuance |
| Auth helpers | `auth-server/auth-utils.js` | Domain parse, bearer parse, refresh grace |
| Frontend auth API | `frontend/src/api/ad.js` | Bootstrap, refresh, ensureValidAuth |
| Frontend HTTP client | `frontend/src/api/client.js` | Bearer attach + 401 cleanup |
| Silent refresh | `frontend/src/hooks/useAuthRefresh.js` | Activity-based JWT renewal |
| App shell | `frontend/src/App.jsx` | Auth bootstrap, header user, credentials modal |
| Credentials UX | `frontend/src/components/AuthCredentialsModal.jsx` | Invalid NTLM / cancelled prompt |
| JWT middleware | `backend/app/middleware/jwt_auth.py` | Verify Bearer JWT |
| Proxy middleware | `backend/app/middleware/proxy_auth.py` | Apache `X-Remote-User` |
| NTLM middleware | `backend/app/middleware/ntlm_auth.py` | Legacy in-process NTLM |
| Current user API | `backend/app/routers/ad.py` | `GET /api/ad/me` |
| LDAP helpers | `backend/app/services/ad_client.py`, `ad_identity.py` | Lookup + display name |
| Proxy config | `deploy/apache/*`, `frontend/nginx.conf` | `/auth/` and `/api/` routing |

---

## 10. Configuration

### Required for JWT + auth-server mode

```env
AUTH_METHOD=jwt
JWT_SECRET=<shared-secret-same-on-auth-server-and-backend>
JWT_EXPIRES=8h

AD_DC=samba-ad.ad.one-nds.net
AD_BASE_DN=DC=ad,DC=one-nds,DC=net
AD_BIND_USER=sa_app_ldap@ad.one-nds.net
AD_BIND_PASSWORD=...
AD_DOMAIN=ONE-NDS
CORS_ORIGINS=http://localhost,http://localhost:5173
AUTH_PORT=3001
```

If the auth-server cannot reach LDAP from Docker:

```bash
docker compose -f docker-compose.yml -f docker-compose.auth-host.yml up -d --build
```

Also see [apache-gssapi.md](./apache-gssapi.md) for `AUTH_METHOD=proxy`.

---

## 11. Operational notes

| Topic | Guidance |
|-------|----------|
| Intranet zone | Prefer hostname users trust as intranet so Windows SSO stays seamless |
| Docker → AD | Confirm LDAP connectivity from `auth-server` |
| Secrets | Never commit `JWT_SECRET` / `AD_BIND_PASSWORD` |
| HTTPS | Required before any password-based login is exposed publicly |
| Same JWT for all upload types | BT / MetroCount / TRJ reuse authenticated identity |

---

## 12. Hybrid access (outside office network)

> **Implemented (auth-server + frontend AuthGate).** External clients get a
> full-page Sign-in against `tbl_users` (SELECT + bcrypt only; no inserts of
> staff). Internal clients get NTLM first; on failure, the staff Sign-in screen
> (employee ID + device password via AD, optional Windows retry). Staff are
> never written to `tbl_users`.

### Context

| Audience | Auth path |
|----------|-----------|
| Local office | Domain-joined / same AD / intranet → seamless NTLM (staff form on fail) |
| Other countries / external networks | Outside this AD → web login against `tbl_users` |

Do **not** show the **external** (`tbl_users`) web login whenever NTLM fails on
the office network — that UI is for outside IPs only. Office failures use the
staff AD form instead.

### Rule (network-first)

```text
Decide auth UX from network context FIRST — not from NTLM success/failure.

  Trusted office / VPN IP  →  SSO path (NTLM)
                              on failure: staff Sign-in (AD password) / Windows retry
                              NEVER the external tbl_users form

  External / unknown IP    →  External Sign-in page
                              auth against tbl_users (not office AD)
```

```mermaid
flowchart TD
    A[User opens app] --> B{Client IP in trusted office / VPN ranges?}
    B -->|Yes| C[SSO path: NTLM bootstrap]
    C -->|Success| D[Issue JWT → load app]
    C -->|Fail| E[Staff Sign-in UI:<br/>employee ID + device password]
    B -->|No| F[External Sign-in page]
    F --> G[Validate tbl_users username + password]
    G -->|Success| D
```

### Components

| Area | Responsibility |
|------|----------------|
| `auth-server` `/api/auth/mode` | Classify client IP → internal / external |
| `auth-server` `/api/auth/login` | External form → `tbl_users` only |
| `auth-server` `/api/auth/login/ad` | Staff AD bind (intranet IPs only) |
| `tbl_users` | Admin-created external accounts (hand INSERT) |
| `frontend` `AuthGate` | Gate app; choose External vs Internal screens |

### Create an external user

```sql
-- With pgcrypto:
INSERT INTO tbl_users (username, password_hash, display_name)
VALUES (
  lower('partner1'),
  crypt('choose-a-password', gen_salt('bf')),
  'Partner One'
);

-- Or hash outside the DB (bcrypt) and insert password_hash directly.
-- display_name becomes JWT "name" → request.state.created_by on uploads.
```

### Office NTLM isolation

- Office IPs take the **SSO / staff** path — the external `tbl_users` form is never shown there.
- `POST /api/auth/login/ad` is rejected from outside IPs (403).
- Existing upload tables stay unchanged — still store `created_by` as a string.

---

## 13. Hybrid access — code & files

### 13.1 Files

| Path | Purpose |
|------|---------|
| `backend/app/models/db/app_user.py` | SQLAlchemy model for admin-created accounts |
| `backend/app/services/auth_network.py` | Resolve client IP + map to `sso` / `form` |
| `backend/app/services/app_user_auth.py` | Hash / verify passwords; issue app JWT payload |
| `backend/app/routers/auth_context.py` | `GET /api/auth/context` — network gate (no login required) |
| `backend/app/routers/app_auth.py` | `POST /api/auth/app-login` — external login |
| `backend/app/routers/admin_users.py` | Admin CRUD for `app_user` |
| `frontend/src/api/appAuth.js` | Fetch auth context + app login helper |
| `frontend/src/components/AppLoginPage.jsx` | Full-page login form (external only) |
| `frontend/src/components/AdminUsersPage.jsx` | Admin UI to create / disable users |
| `frontend/src/lib/authBootstrap.js` | Orchestrate SSO vs form bootstrap (calls existing `ad.js` for NTLM) |

Related updates on existing modules:

| File | Change |
|------|--------|
| `backend/app/main.py` | Register new routers; exempt `/api/auth/context` and `/api/auth/app-login` from JWT middleware |
| `backend/app/middleware/jwt_auth.py` | Add exempt prefixes for context + app-login; pass `auth_source` / `role` into `user_info` |
| `backend/app/config.py` | `AUTH_TRUSTED_CIDRS`, bootstrap admin env vars |
| `backend/app/models/db/__init__.py` | Export `AppUser` |
| `frontend/src/App.jsx` | Use `authBootstrap`; show `AppLoginPage` when `auth_mode === "form"` and no JWT |
| `.env` | Trusted CIDRs + optional bootstrap admin |

### 13.2 Environment

```env
# Comma-separated CIDRs treated as office / VPN (SSO path)
AUTH_TRUSTED_CIDRS=10.0.0.0/8,192.168.0.0/16,203.0.113.0/24

# Optional first admin when app_user table is empty
APP_BOOTSTRAP_ADMIN_USER=admin
APP_BOOTSTRAP_ADMIN_PASSWORD=<set-on-first-deploy>
APP_BOOTSTRAP_ADMIN_DISPLAY_NAME=System Admin
```

### 13.3 Model — `backend/app/models/db/app_user.py`

```python
"""App-managed users for external offices (no AD)."""

import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, String, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class AppUser(Base):
    __tablename__ = "app_user"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    username: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    display_name: Mapped[str] = mapped_column(String(255), nullable=False)
    email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    office_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    role: Mapped[str] = mapped_column(String(32), nullable=False, default="user")  # admin | user
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_by: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
```

### 13.4 Network gate — `backend/app/services/auth_network.py`

```python
"""Decide sso vs form from client IP."""

from __future__ import annotations

import ipaddress

from starlette.requests import Request


def client_ip_from_request(request: Request) -> str:
    forwarded = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
    if forwarded:
        return forwarded
    real = (request.headers.get("x-real-ip") or "").strip()
    if real:
        return real
    return request.client.host if request.client else ""


def is_trusted_network(ip_str: str, cidr_list: list[str]) -> bool:
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError:
        return False
    for cidr in cidr_list:
        try:
            if ip in ipaddress.ip_network(cidr, strict=False):
                return True
        except ValueError:
            continue
    return False


def resolve_auth_mode(request: Request, trusted_cidrs: list[str]) -> str:
    """Return 'sso' for office/VPN, 'form' for everyone else."""
    ip = client_ip_from_request(request)
    return "sso" if is_trusted_network(ip, trusted_cidrs) else "form"
```

### 13.5 Context + app login routers

`backend/app/routers/auth_context.py`:

```python
"""GET /api/auth/context — no JWT required."""

from fastapi import APIRouter, Request
from app.config import get_settings
from app.services.auth_network import client_ip_from_request, resolve_auth_mode

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.get("/context")
def auth_context(request: Request) -> dict:
    settings = get_settings()
    cidrs = [c.strip() for c in (settings.auth_trusted_cidrs or "").split(",") if c.strip()]
    mode = resolve_auth_mode(request, cidrs)
    return {
        "auth_mode": mode,  # "sso" | "form"
        "client_ip": client_ip_from_request(request),
    }
```

`backend/app/routers/app_auth.py`:

```python
"""POST /api/auth/app-login — external form login."""

from datetime import datetime, timezone

import jwt
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.models.db import AppUser
from app.services.app_user_auth import verify_password
from app.services.auth_network import resolve_auth_mode

router = APIRouter(prefix="/api/auth", tags=["auth"])


class AppLoginBody(BaseModel):
    username: str
    password: str


@router.post("/app-login")
def app_login(body: AppLoginBody, request: Request, db: Session = Depends(get_db)) -> dict:
    settings = get_settings()
    cidrs = [c.strip() for c in (settings.auth_trusted_cidrs or "").split(",") if c.strip()]

    # Office network must use NTLM, not app-login
    if resolve_auth_mode(request, cidrs) == "sso":
        raise HTTPException(status_code=403, detail="Use Windows SSO on the office network.")

    user = db.query(AppUser).filter(AppUser.username == body.username.strip()).one_or_none()
    if not user or not user.is_active or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid credentials.")

    user.last_login_at = datetime.now(timezone.utc)
    db.commit()

    payload = {
        "username": user.username,
        "name": user.display_name,       # -> created_by on uploads
        "email": user.email or "",
        "auth_source": "app",
        "role": user.role,
    }
    token = jwt.encode(payload, settings.jwt_secret, algorithm="HS256")
    return {"token": token, "user": payload}
```

Password helpers — `backend/app/services/app_user_auth.py`:

```python
"""Password hashing for app_user."""

from passlib.context import CryptContext

_pwd = CryptContext(schemes=["bcrypt"], deprecated="auto")


def hash_password(plain: str) -> str:
    return _pwd.hash(plain)


def verify_password(plain: str, password_hash: str) -> bool:
    return _pwd.verify(plain, password_hash)
```

### 13.6 Admin users router

`backend/app/routers/admin_users.py`:

```python
"""Admin CRUD for app_user."""

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.db import get_db
from app.models.db import AppUser
from app.services.app_user_auth import hash_password

router = APIRouter(prefix="/api/admin/users", tags=["admin-users"])


class CreateUserBody(BaseModel):
    username: str
    password: str
    display_name: str
    email: str | None = None
    office_code: str | None = None
    role: str = "user"


def _require_admin(request: Request) -> None:
    info = getattr(request.state, "user_info", {}) or {}
    if info.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin only.")


@router.post("")
def create_user(body: CreateUserBody, request: Request, db: Session = Depends(get_db)) -> dict:
    _require_admin(request)
    if db.query(AppUser).filter(AppUser.username == body.username).first():
        raise HTTPException(status_code=409, detail="Username already exists.")
    row = AppUser(
        username=body.username.strip(),
        password_hash=hash_password(body.password),
        display_name=body.display_name.strip(),
        email=body.email,
        office_code=body.office_code,
        role=body.role,
        created_by=getattr(request.state, "created_by", None),
    )
    db.add(row)
    db.commit()
    return {"id": str(row.id), "username": row.username, "display_name": row.display_name}
```

### 13.7 Frontend — `frontend/src/api/appAuth.js`

```javascript
/** External / app-account auth helpers. */
import axios from "axios";
import { api } from "./client.js";

export async function fetchAuthContext() {
  const { data } = await api.get("/auth/context");
  return data; // { auth_mode, client_ip }
}

export async function loginWithAppAccount(username, password) {
  const { data } = await axios.post("/api/auth/app-login", { username, password });
  if (data?.token) {
    sessionStorage.setItem("bt_jwt", data.token);
  }
  return data;
}

export function signOutAndReload() {
  sessionStorage.removeItem("bt_jwt");
  window.location.reload();
}
```

### 13.8 Frontend — `frontend/src/lib/authBootstrap.js`

```javascript
/**
 * Network-first bootstrap.
 * Office (sso) → existing NTLM path in ad.js
 * External (form) → show login page (do NOT call NTLM)
 */
import { bootstrapAuth, ensureValidAuth } from "../api/ad.js";
import { fetchAuthContext } from "../api/appAuth.js";

export async function hybridEnsureAuth() {
  const existing = sessionStorage.getItem("bt_jwt");
  if (existing) {
    try {
      return { mode: "authenticated", ...(await ensureValidAuth()) };
    } catch {
      sessionStorage.removeItem("bt_jwt");
    }
  }

  const ctx = await fetchAuthContext();
  if (ctx.auth_mode === "sso") {
    const auth = await bootstrapAuth();
    return { mode: "sso", ...auth };
  }

  return { mode: "form", user: null, invalidCredentials: false };
}
```

### 13.9 Frontend — `frontend/src/components/AppLoginPage.jsx`

```jsx
/** Full-page login for external network only. */
import { useState } from "react";
import { loginWithAppAccount } from "../api/appAuth.js";

export function AppLoginPage({ onSuccess, d, theme }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function onSubmit(e) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const data = await loginWithAppAccount(username, password);
      onSuccess?.(data.user);
    } catch {
      setError("Invalid username or password.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className={`min-h-screen flex items-center justify-center ${theme?.page || ""}`}>
      <form onSubmit={onSubmit} className={`w-full max-w-sm space-y-4 rounded-2xl border p-6 ${theme?.card || ""}`}>
        <h1 className={`text-lg font-bold ${theme?.text || ""}`}>Sign in</h1>
        <p className={`text-sm ${theme?.textSub || ""}`}>
          Access from outside the office network. Use the account provided by your admin.
        </p>
        <input
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="Username"
          autoComplete="username"
          className="w-full rounded-xl border px-3 py-2"
        />
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
          autoComplete="current-password"
          className="w-full rounded-xl border px-3 py-2"
        />
        {error ? <p className="text-sm text-red-500">{error}</p> : null}
        <button type="submit" disabled={loading} className="w-full rounded-xl px-4 py-2.5 font-semibold">
          {loading ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </div>
  );
}
```

### 13.10 App.jsx wiring

```javascript
import { hybridEnsureAuth } from "./lib/authBootstrap.js";
import { AppLoginPage } from "./components/AppLoginPage.jsx";

const [authGate, setAuthGate] = useState("loading"); // loading | app | form

useEffect(() => {
  const alive = { current: true };
  (async () => {
    const result = await hybridEnsureAuth();
    if (!alive.current) return;
    if (result.mode === "form" && !sessionStorage.getItem("bt_jwt")) {
      setAuthGate("form");
      return;
    }
    if (result.invalidCredentials) setShowAuthCredentialsPrompt(true);
    await loadAppData(alive);
    setAuthGate("app");
  })();
  return () => { alive.current = false; };
}, []);

if (authGate === "form") {
  return (
    <AppLoginPage
      d={u.d}
      theme={u.theme}
      onSuccess={() => {
        window.location.reload(); // JWT already stored
      }}
    />
  );
}
```

### 13.11 JWT middleware exempt list

Add to `_EXEMPT_PREFIXES` in `jwt_auth.py`:

```python
_EXEMPT_PREFIXES = (
    "/health",
    "/api/health",
    "/api/ops/auth-status",
    "/api/auth/context",     # network gate — public
    "/api/auth/app-login",   # form login — public (rate-limit this)
    # ...
)
```

Also accept JWT claims `auth_source` / `role` when setting `request.state.user_info` so admin checks work for app accounts.

### 13.12 Admin UI — `frontend/src/components/AdminUsersPage.jsx`

- List users (`GET /api/admin/users`)
- Create user form (`POST /api/admin/users`)
- Disable user (`PATCH /api/admin/users/{id}` → `is_active=false`)
- Reset password (`POST /api/admin/users/{id}/reset-password`)
- Visible when JWT claims `role === "admin"`

---

## 14. Decision log

| Decision | Choice | Why |
|----------|--------|-----|
| Primary auth for office | NTLM → JWT via auth-server | Seamless on domain-joined PCs; FastAPI stays simple (Bearer only) |
| Shared identity contract | Same `request.state` for jwt / ntlm / proxy | Routers unchanged when switching `AUTH_METHOD` |
| `created_by` source | Server-side LDAP / JWT name only | Clients cannot spoof author |
| Hybrid trigger | Network / IP first | Protects office UX when AD session is temporarily unavailable |
| Foreign identity | App-managed `app_user` | Foreign offices may not share this AD |
| Hybrid login path | `POST /api/auth/app-login` + `AppLoginPage.jsx` | Separate from office NTLM; same JWT shape afterward |

---

## Related docs

- [Apache + Kerberos/GSSAPI + LDAP](./apache-gssapi.md) — classic `AUTH_METHOD=proxy` path
- [Apache deploy handoff](../deploy/apache/README.md)
