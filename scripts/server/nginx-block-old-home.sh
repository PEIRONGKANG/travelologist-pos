# The old ERPNext homepage (/travelologist-home, -en, -ja, -ko, -es) redirects to /ops/ instead of being served.
set -u
SITE=/etc/nginx/sites-available/ops-training
TS=$(date +%Y%m%d%H%M%S); BAK="$SITE.bak.oldhome-$TS"
if grep -q "travelologist-home" "$SITE"; then echo "already done"; exit 0; fi
cp -p "$SITE" "$BAK" || exit 3; echo "backup: $BAK"
cat > /tmp/oldhome.conf <<'SNIP'

    # Old ERPNext homepage (retired 2026-12-12) → 综合运营
    location ~ ^/travelologist-home(-(en|ja|ko|es))?/?$ {
        return 301 /ops/;
    }
SNIP
awk 'FNR==NR { snip = snip $0 "\n"; next } /^    # END travelologist-pos$/ { printf "%s", snip } { print }' /tmp/oldhome.conf "$SITE" > /tmp/ops-training.new && cat /tmp/ops-training.new > "$SITE"; rm -f /tmp/oldhome.conf /tmp/ops-training.new
if nginx -t 2>&1; then nginx -s reload && echo "RELOADED OK"; else echo "nginx -t FAILED: restoring"; cp -p "$BAK" "$SITE"; nginx -t 2>&1; exit 4; fi
