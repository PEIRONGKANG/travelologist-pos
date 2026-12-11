# Adds /cashier/ (web cashier) inside the "# BEGIN/END travelologist-pos" block of the site config.
# Backup first; nginx -t before reload; restores the backup if the test fails. Safe to run twice.
set -u
SITE=/etc/nginx/sites-available/ops-training
TS=$(date +%Y%m%d%H%M%S)
BAK="$SITE.bak.cashier-$TS"
if grep -q "location ^~ /cashier/" "$SITE"; then echo "already installed, nothing to do"; exit 0; fi
n=$(grep -c '^    # END travelologist-pos$' "$SITE")
if [ "$n" != "1" ]; then echo "expected one '# END travelologist-pos' line, found $n; aborting without changes"; exit 2; fi
cp -p "$SITE" "$BAK" || exit 3
echo "backup: $BAK"
cat > /tmp/cashier-snippet.conf <<'SNIP'

    # 收银系统网页版（金流系统）
    location = /cashier {
        return 301 /cashier/;
    }

    location ^~ /cashier/ {
        root /opt/travelologist-pos-web;
        try_files $uri $uri/ /cashier/index.html;
        add_header X-Frame-Options SAMEORIGIN always;
        add_header X-Content-Type-Options nosniff always;
        add_header Referrer-Policy no-referrer always;
    }

    location = /cashier/index.html {
        root /opt/travelologist-pos-web;
        add_header Cache-Control "no-cache" always;
        add_header X-Frame-Options SAMEORIGIN always;
        add_header X-Content-Type-Options nosniff always;
        add_header Referrer-Policy no-referrer always;
    }
SNIP
awk 'FNR==NR { snip = snip $0 "\n"; next } /^    # END travelologist-pos$/ { printf "%s", snip } { print }' /tmp/cashier-snippet.conf "$SITE" > /tmp/ops-training.new && cat /tmp/ops-training.new > "$SITE"
rm -f /tmp/cashier-snippet.conf /tmp/ops-training.new
if nginx -t 2>&1; then
  nginx -s reload && echo "RELOADED OK"
  grep -n "cashier" "$SITE"
else
  echo "nginx -t FAILED: restoring backup"
  cp -p "$BAK" "$SITE"
  nginx -t 2>&1 && echo "restored; config valid again (no reload was done)"
  exit 4
fi
