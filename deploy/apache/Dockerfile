# Apache + mod_auth_gssapi reverse proxy for BT Upload (Docker).
FROM almalinux:9

RUN dnf install -y epel-release \
    && dnf install -y \
        httpd \
        mod_ssl \
        mod_auth_gssapi \
        krb5-workstation \
        gettext \
        openssl \
        curl \
    && dnf clean all \
    && mkdir -p /etc/httpd/conf/keytabs /etc/httpd/templates /etc/httpd/ssl /var/log/httpd

COPY krb5.conf.example /etc/krb5.conf
COPY bt-upload-gssapi.conf.template /etc/httpd/templates/
COPY bt-upload-dev.conf.template /etc/httpd/templates/
COPY bt-upload-ssl-pubsub.conf.template /etc/httpd/templates/
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh \
    && chmod +x /usr/local/bin/docker-entrypoint.sh \
    && rm -f /etc/httpd/conf.d/welcome.conf \
    && rm -f /etc/httpd/conf.d/ssl.conf

EXPOSE 80 443

HEALTHCHECK --interval=15s --timeout=5s --retries=5 --start-period=20s \
    CMD curl -fsS http://127.0.0.1/ >/dev/null || exit 1

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
