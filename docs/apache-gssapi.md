# Apache + Kerberos/GSSAPI + LDAP

BT Upload runs **Apache in Docker** (`apache` service) as the public entry on port **80**.
The API does not accept client `X-Created-By` headers.

**Local dev without keytab:** Apache proxies without GSSAPI; set `WINDOWS_USER` in `.env`.
**Dev/UAT/prod with keytab:** IT places `bt-upload.keytab` on the server — `WINDOWS_USER` blank.

See [deploy/apache/README.md](../deploy/apache/README.md) for IT handoff.

## Flow

1. User opens `http://<hostname>/` (domain-joined PC, Kerberos ticket).
2. **Apache** (`mod_auth_gssapi`) validates SPNEGO/Kerberos and sets `REMOTE_USER`.
3. Apache proxies `/api/` → backend and `/` → frontend.
4. Apache forwards `X-Remote-User` to the API.
5. **Backend** looks up `displayName` in **LDAP** → `created_by` on DB writes.

## IT setup (Kerberos only)

| Deliverable | Detail |
|-------------|--------|
| SPN | `HTTP/<APACHE_SERVER_NAME>@<KRB5_REALM>` |
| Keytab | Server path: `deploy/apache/keytab/bt-upload.keytab` (mounted into container) |
| DNS | Hostname matches SPN |
| Firewall | Users → `:80`; app server → LDAP `:389` |

No host Apache install required when using Docker `apache` service.

## Application `.env`

```env
APACHE_SERVER_NAME=bt-upload-dev.ad.one-nds.net
KRB5_REALM=AD.ONE-NDS.NET
WINDOWS_USER=

AD_DC=samba-ad.ad.one-nds.net
AD_DOMAIN=ONE-NDS
AD_BASE_DN=DC=ad,DC=one-nds,DC=net
AD_BIND_USER=sa_app_ldap@ad.one-nds.net
AD_BIND_PASSWORD=secret
```

Add `APACHE_SERVER_NAME` and `KRB5_REALM` to GitHub `BT_UPLOAD_APP_ENV` per environment.

## API behaviour

| Request | Behaviour |
|---------|-----------|
| `/api/*` without `X-Remote-User` / `WINDOWS_USER` | `401 Unauthorized` |
| `/api/*` with proxy user + LDAP hit | `created_by` = LDAP display name |
| `/health`, `/health/db` | No auth |

## Host-native Apache (alternative)

See `deploy/apache/bt-upload.conf.example` if IT prefers Apache on the OS instead of the container.
