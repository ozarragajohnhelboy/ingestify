# Apache in Docker (Kerberos + reverse proxy)

BT Upload runs **Apache in Docker** as the public entry point (`:80`). IT provides **keytab + SPN** only; no host Apache install required.

## IT delivers

1. **SPN** — `HTTP/<APACHE_SERVER_NAME>@<REALM>` (must match the URL users open)
2. **Keytab** — place on server as `deploy/apache/keytab/bt-upload.keytab` (not in git)
3. **DNS** — hostname points to the app server
4. **Firewall** — users → server `:80`; app server → LDAP `:389`

## Server layout (after deploy)

```text
:80  apache (GSSAPI if keytab present)
       ├─ /api/gcs-events/  → pubsub-worker:8001  (Pub/Sub push)
       ├─ /api/  → backend:8000  (+ X-Remote-User)
       └─ /      → frontend:8080
:443 apache (TLS — self-signed unless deploy/apache/ssl/*.crt mounted)
       └─ /api/gcs-events/  → pubsub-worker:8001  (Pub/Sub push, HTTPS)
```

## Environment (`.env` or `BT_UPLOAD_APP_ENV`)

```env
APACHE_SERVER_NAME=bt-upload-dev.ad.one-nds.net
APACHE_SSL_ENABLED=true
APACHE_SSL_PORT=443
KRB5_REALM=AD.ONE-NDS.NET
WINDOWS_USER=          # blank when keytab is used
AD_DC=...
AD_BASE_DN=...
AD_BIND_USER=...
AD_BIND_PASSWORD=...
```

## Local dev without keytab

- Leave `deploy/apache/keytab/` empty (no `bt-upload.keytab`)
- Apache starts in **dev proxy mode** (no GSSAPI)
- Set `WINDOWS_USER=<your sAMAccountName>` in `.env`

## Optional: custom krb5.conf

```env
APACHE_KRB5_CONF=/path/on/server/krb5.conf
```

Default realm/KDC is baked from `krb5.conf.example`.

## Host-native Apache

See `bt-upload.conf.example` if IT prefers Apache on the OS instead of this container.
