#!/bin/sh
set -e

mkdir -p /etc/ssl/certs/nara-ac

SSL_DOMAIN="${SSL_DOMAIN:-narateknindotama.com}"
CERT_PATH="/etc/letsencrypt/live/${SSL_DOMAIN}/fullchain.pem"
KEY_PATH="/etc/letsencrypt/live/${SSL_DOMAIN}/privkey.pem"

if [ ! -f "$CERT_PATH" ] && [ -f "/etc/letsencrypt/live/narateknindotama.duckdns.org/fullchain.pem" ]; then
    CERT_PATH="/etc/letsencrypt/live/narateknindotama.duckdns.org/fullchain.pem"
    KEY_PATH="/etc/letsencrypt/live/narateknindotama.duckdns.org/privkey.pem"
fi

if [ -f "$CERT_PATH" ] && [ -f "$KEY_PATH" ]; then
    echo "[nginx] Let's Encrypt certificates found ($CERT_PATH). Copying to active SSL path..."
    cp -L "$CERT_PATH" /etc/ssl/certs/nara-ac/fullchain.pem
    cp -L "$KEY_PATH" /etc/ssl/certs/nara-ac/privkey.pem
else
    echo "[nginx] No Let's Encrypt certificates detected. Generating fallback self-signed cert..."
    openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
        -keyout /etc/ssl/certs/nara-ac/privkey.pem \
        -out /etc/ssl/certs/nara-ac/fullchain.pem \
        -subj "/CN=${SSL_DOMAIN}" >/dev/null 2>&1 || true
fi

# Render konfigurasi nginx: FORCE_HTTPS=false (dev lokal) menyajikan situs via HTTP
# tanpa redirect; default true = perilaku production (redirect 301 ke HTTPS).
if [ "${FORCE_HTTPS:-true}" = "false" ]; then
    echo "[nginx] FORCE_HTTPS=false -> situs disajikan langsung di port 80 (mode dev lokal)"
    HTTP80_MODE=$(printf '    root /usr/share/nginx/html;
    index index.html;
    location / { try_files $uri $uri/ /index.html; }
    location ~* \.(?:css|js|woff2?|ttf|eot|svg|png|jpe?g|webp|gif|ico)$ { expires 30d; }
    location ^~ /api/ { proxy_pass http://backend:4000; proxy_set_header Host $host; proxy_set_header X-Forwarded-Proto $scheme; client_max_body_size 10M; }
    location ^~ /ai/ { proxy_pass http://ai-service:8000/; proxy_set_header Host $host; }')
else
    HTTP80_MODE=$(printf '    # Redirect all other HTTP traffic to HTTPS
    location / { return 301 https://$host$request_uri; }')
fi
HTTP80_MODE="$HTTP80_MODE" envsubst '${HTTP80_MODE}' \
    < /etc/nginx/templates-src/default.conf.template > /etc/nginx/conf.d/default.conf

exec nginx -g "daemon off;"
