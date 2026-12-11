# Homepage HTML (/, /index.html, /en/ /ja/ /ko/ /es/) gets "Cache-Control: no-cache" so browsers check for a
# new version on every visit (images and fonts keep their normal caching). Backup first; nginx -t; rollback on failure.
set -u
SITE=/etc/nginx/sites-available/ops-training
TS=$(date +%Y%m%d%H%M%S)
BAK="$SITE.bak.nocache-$TS"
if grep -q "homepage-nocache" "$SITE"; then echo "already installed, nothing to do"; exit 0; fi
cp -p "$SITE" "$BAK" || exit 3
echo "backup: $BAK"
python3 - "$SITE" <<'PY'
import re, sys
p = sys.argv[1]; s = open(p).read()
line = '        add_header Cache-Control "no-cache" always; # homepage-nocache\n'
n = 0
for head in ['    location = / {\n', '    location = /index.html {\n', '    location ~ ^/(en|ja|ko|es)/(index\\.html)?$ {\n']:
    if s.count(head) != 1:
        print('not found exactly once:', head.strip()); sys.exit(5)
    s = s.replace(head, head + line); n += 1
open(p, 'w').write(s)
print('added to', n, 'locations')
PY
rc=$?
if [ $rc -ne 0 ]; then cp -p "$BAK" "$SITE"; echo "aborted, restored"; exit $rc; fi
if nginx -t 2>&1; then
  nginx -s reload && echo "RELOADED OK"
  grep -n "homepage-nocache" "$SITE"
else
  echo "nginx -t FAILED: restoring backup"; cp -p "$BAK" "$SITE"; nginx -t 2>&1 && echo "restored"; exit 4
fi
