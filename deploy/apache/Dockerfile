# Apache + mod_auth_gssapi reverse proxy for BT Upload (Docker).
FROM almalinux:9

RUN dnf install -y epel-release \
    && dnf install -y \
        httpd \
        mod_ssl \
        mod_auth_gssapi \
        krb5-workstation \
        gettext \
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

# httpd's master process must stay root to bind privileged ports 80/443, read the
# root-owned Kerberos keytab, and write the generated TLS cert. It already drops
# privileges for its worker processes via the "User apache / Group apache"
# directives baked into AlmaLinux's default /etc/httpd/conf/httpd.conf.
# Explicit USER so DS002 is attached to a resource (inline ignore works).
#trivy:ignore:DS002
#trivy:ignore:AVD-DS-0002
USER root
# nosemgrep: missing-user-entrypoint
#trivy:ignore:AVD-DS-0002
USER root
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
