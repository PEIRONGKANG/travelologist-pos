# Retires the old /ptb/ web page: /ptb and /ptb/* now redirect (301) to the 综合运营 page /ops/,
# and requests by IP / unknown host go to the homepage instead of /ptb/. The training system itself is untouched.
# Backup first; nginx -t; rollback on failure.
set -u
SITE=/etc/nginx/sites-available/ops-training
TS=$(date +%Y%m%d%H%M%S)
BAK="$SITE.bak.retire-ptb-$TS"
if grep -q "ptb-retired" "$SITE"; then echo "already done, nothing to do"; exit 0; fi
cp -p "$SITE" "$BAK" || exit 3
echo "backup: $BAK"
python3 - "$SITE" <<'PY'
import re, sys
p = sys.argv[1]; s = open(p).read()
def once(old, new):
    global s
    if s.count(old) != 1: print('not found exactly once:', old[:60]); sys.exit(5)
    s = s.replace(old, new)
once('    return 301 https://www.travelologist.cloud/ptb/;\n', '    return 301 https://www.travelologist.cloud/; # ptb-retired: was /ptb/\n')
once('    location = /ptb {\n        return 301 /ptb/;\n    }\n',
     '    # ptb-retired 2026-12-12: the old /ptb/ page is replaced by the 综合运营 page\n    location = /ptb {\n        return 301 /ops/;\n    }\n')
m = re.search(r'    location \^~ /ptb/ \{\n(?:        [^\n]*\n)+?    \}\n', s)
if not m: print('ptb/ block not found'); sys.exit(5)
s = s[:m.start()] + '    location ^~ /ptb/ {\n        return 301 /ops/;\n    }\n' + s[m.end():]
open(p, 'w').write(s)
print('ok')
PY
rc=$?
if [ $rc -ne 0 ]; then cp -p "$BAK" "$SITE"; echo "aborted, restored"; exit $rc; fi
if nginx -t 2>&1; then
  nginx -s reload && echo "RELOADED OK"; grep -n -A2 "ptb" "$SITE"
else
  echo "nginx -t FAILED: restoring backup"; cp -p "$BAK" "$SITE"; nginx -t 2>&1 && echo "restored"; exit 4
fi
