#!/bin/sh
set -eu

export APACHE_SERVER_NAME="${APACHE_SERVER_NAME:-localhost}"
export KRB5_REALM="${KRB5_REALM:-AD.ONE-NDS.NET}"
export AUTH_SERVER_UPSTREAM="${AUTH_SERVER_UPSTREAM:-auth-server:3001}"

KEYTAB="/etc/httpd/conf/keytabs/bt-upload.keytab"
OUT="/etc/httpd/conf.d/bt-upload.conf"

AUTH_METHOD="${AUTH_METHOD:-proxy}"

if [ "$AUTH_METHOD" = "jwt" ] || [ "$AUTH_METHOD" = "ntlm" ]; then
  echo "Apache: ${AUTH_METHOD} mode — auth-server + JWT (dev proxy template)"
  envsubst '${APACHE_SERVER_NAME} ${AUTH_SERVER_UPSTREAM}' \
    < /etc/httpd/templates/bt-upload-dev.conf.template > "$OUT"
elif [ -f "$KEYTAB" ] && [ -s "$KEYTAB" ]; then
  echo "Apache: Kerberos/GSSAPI enabled (keytab: $KEYTAB)"
  envsubst '${APACHE_SERVER_NAME} ${KRB5_REALM} ${AUTH_SERVER_UPSTREAM}' \
    < /etc/httpd/templates/bt-upload-gssapi.conf.template > "$OUT"
else
  echo "Apache: dev proxy mode (no keytab) — backend auth via WINDOWS_USER or NTLM"
  envsubst '${APACHE_SERVER_NAME} ${AUTH_SERVER_UPSTREAM}' \
    < /etc/httpd/templates/bt-upload-dev.conf.template > "$OUT"
fi

if [ "${APACHE_SSL_ENABLED:-true}" = "true" ]; then
  SSL_DIR="/etc/httpd/ssl"
  mkdir -p "$SSL_DIR"
  if [ -s "$SSL_DIR/server.crt" ] && [ -s "$SSL_DIR/server.key" ]; then
    echo "Apache: using TLS cert from $SSL_DIR"
  else
    echo "Apache: generating self-signed TLS cert for ${APACHE_SERVER_NAME}"
    openssl req -x509 -nodes -days 825 -newkey rsa:2048 \
      -keyout "$SSL_DIR/server.key" \
      -out "$SSL_DIR/server.crt" \
      -subj "/CN=${APACHE_SERVER_NAME}"
  fi
  envsubst '${APACHE_SERVER_NAME}' \
    < /etc/httpd/templates/bt-upload-ssl-pubsub.conf.template >> "$OUT"
  echo "Apache: HTTPS :443 enabled for /api/gcs-events/ (Pub/Sub push)"
fi

exec /usr/sbin/httpd -DFOREGROUND
