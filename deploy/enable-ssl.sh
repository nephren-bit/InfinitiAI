#!/usr/bin/env bash
# Cấp chứng chỉ SSL Let's Encrypt cho infiniti-ai.xyz bằng webroot (zero-downtime) và bật vhost HTTPS.
# Chỉ chạy sau khi DNS infiniti-ai.xyz đã phân giải về IP VPS (tắt tạm Proxy OneShield khi chạy).
set -euo pipefail

DOMAIN="infiniti-ai.xyz"
EMAIL="${1:-admin@infiniti-ai.xyz}"
SSL_CONF="/etc/nginx/sites-available/${DOMAIN}.ssl.conf"
HTTP_CONF="/etc/nginx/sites-available/${DOMAIN}.conf"
ENABLED="/etc/nginx/sites-enabled/${DOMAIN}.conf"

echo "Checking DNS for ${DOMAIN}..."
RESOLVED=$(getent ahostsv4 "${DOMAIN}" | awk '{print $1}' | head -n 1 || true)
echo "Resolved IPv4: ${RESOLVED:-NONE}"
if [ -z "${RESOLVED}" ]; then
  echo "ERROR: ${DOMAIN} chua phan giai DNS. Hay kiem tra ban ghi A truoc khi cap SSL."
  exit 1
fi

WWW_RESOLVED=$(getent ahostsv4 "www.${DOMAIN}" | awk '{print $1}' | head -n 1 || true)
CERT_DOMAINS=(-d "${DOMAIN}")
if [ -n "${WWW_RESOLVED}" ]; then
  CERT_DOMAINS+=(-d "www.${DOMAIN}")
fi

mkdir -p /var/www/certbot
certbot certonly --webroot -w /var/www/certbot "${CERT_DOMAINS[@]}" --non-interactive --agree-tos -m "${EMAIL}"

ln -sfn "${SSL_CONF}" "${ENABLED}"
if ! nginx -t; then
  echo "NGINX TEST FAILED - ROLLING BACK TO HTTP VHOST"
  ln -sfn "${HTTP_CONF}" "${ENABLED}"
  exit 1
fi

systemctl reload nginx
echo "HTTPS ENABLED FOR ${DOMAIN} (zero-downtime reload)"
