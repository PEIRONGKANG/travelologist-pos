set -u
SITE=/etc/nginx/sites-available/ops-training
RATE=/etc/nginx/conf.d/travelologist-pos-api.conf
TS=$(date +%Y%m%d%H%M%S)
BAK="$SITE.bak.pos-admin-$TS"

if grep -q "BEGIN travelologist-pos" "$SITE"; then echo "already installed, nothing to do"; exit 0; fi
n=$(grep -c '^    location / {$' "$SITE")
if [ "$n" != "1" ]; then echo "expected exactly one 'location / {' line, found $n; aborting without changes"; exit 2; fi

cp -p "$SITE" "$BAK" || exit 3
echo "backup: $BAK"

cat > "$RATE" <<'RATECONF'
# Travelologist POS: rate limit for /pos-api (cloud login / accounts), per client IP.
limit_req_zone $binary_remote_addr zone=posapi:10m rate=60r/m;
RATECONF

cat > /tmp/pos-snippet.conf <<'SNIP'
    # BEGIN travelologist-pos (收银系统：云端接口转发 + 账号管理网页)
    location = /pos-api {
        limit_req zone=posapi burst=30 nodelay;
        client_max_body_size 16k;
        proxy_pass https://shared-python-d8geanu5h9cdca04d.service.tcloudbase.com/pos-api;
        proxy_ssl_server_name on;
        proxy_ssl_verify on;
        proxy_ssl_trusted_certificate /etc/ssl/certs/ca-certificates.crt;
        proxy_set_header Host shared-python-d8geanu5h9cdca04d.service.tcloudbase.com;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_read_timeout 15s;
    }

    location = /pos-admin {
        return 301 /pos-admin/;
    }

    location ^~ /pos-admin/ {
        root /opt/travelologist-pos-admin;
        try_files $uri $uri/ /pos-admin/index.html;
        add_header X-Frame-Options DENY always;
        add_header X-Content-Type-Options nosniff always;
        add_header Referrer-Policy no-referrer always;
    }

    location = /pos-admin/index.html {
        root /opt/travelologist-pos-admin;
        add_header Cache-Control "no-cache" always;
        add_header X-Frame-Options DENY always;
        add_header X-Content-Type-Options nosniff always;
        add_header Referrer-Policy no-referrer always;
    }
    # END travelologist-pos

SNIP

awk 'FNR==NR { snip = snip $0 "\n"; next } /^    location \/ \{$/ { printf "%s", snip } { print }' /tmp/pos-snippet.conf "$SITE" > /tmp/ops-training.new && cat /tmp/ops-training.new > "$SITE"
rm -f /tmp/pos-snippet.conf /tmp/ops-training.new

if nginx -t 2>&1; then
  nginx -s reload && echo "RELOADED OK"
  grep -n "travelologist-pos\|location = /pos-api\|location ^~ /pos-admin/" "$SITE"
else
  echo "nginx -t FAILED: restoring backup"
  cp -p "$BAK" "$SITE"; rm -f "$RATE"
  nginx -t 2>&1 && echo "restored; config valid again (no reload was done)"
  exit 4
fi
