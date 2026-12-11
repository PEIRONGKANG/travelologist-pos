# Adds /ops/ (综合运营 entrance page) inside the "# BEGIN/END travelologist-pos" block of the site config.
# Backup first; nginx -t before reload; restores the backup if the test fails. Safe to run twice.
set -u
SITE=/etc/nginx/sites-available/ops-training
TS=$(date +%Y%m%d%H%M%S)
BAK="$SITE.bak.ops-$TS"
if grep -q "location ^~ /ops/" "$SITE"; then echo "already installed, nothing to do"; exit 0; fi
n=$(grep -c '^    # END travelologist-pos$' "$SITE")
if [ "$n" != "1" ]; then echo "expected one '# END travelologist-pos' line, found $n; aborting without changes"; exit 2; fi
cp -p "$SITE" "$BAK" || exit 3
echo "backup: $BAK"
cat > /tmp/ops-snippet.conf <<'SNIP'

    # 综合运营入口页
    location = /ops {
        return 301 /ops/;
    }

    location ^~ /ops/ {
        root /opt/travelologist-ops;
        try_files $uri $uri/ /ops/index.html;
        add_header X-Frame-Options SAMEORIGIN always;
        add_header X-Content-Type-Options nosniff always;
        add_header Referrer-Policy no-referrer always;
    }

    location = /ops/index.html {
        root /opt/travelologist-ops;
        add_header Cache-Control "no-cache" always;
        add_header X-Frame-Options SAMEORIGIN always;
        add_header X-Content-Type-Options nosniff always;
        add_header Referrer-Policy no-referrer always;
    }
SNIP
awk 'FNR==NR { snip = snip $0 "\n"; next } /^    # END travelologist-pos$/ { printf "%s", snip } { print }' /tmp/ops-snippet.conf "$SITE" > /tmp/ops-training.new && cat /tmp/ops-training.new > "$SITE"
rm -f /tmp/ops-snippet.conf /tmp/ops-training.new
if nginx -t 2>&1; then
  nginx -s reload && echo "RELOADED OK"
  grep -n "ops/" "$SITE"
else
  echo "nginx -t FAILED: restoring backup"
  cp -p "$BAK" "$SITE"
  nginx -t 2>&1 && echo "restored; config valid again (no reload was done)"
  exit 4
fi
