# Removes the retired Travelologist homepage from ERPNext (URY app), as the source project already has:
#  - running backend: delete www/travelologist-home*.html, drop home_page = "travelologist-home" and the
#    /en /ja /ko /es routes that pointed at it; restart the backend; health-check; restore on failure
#  - source /opt/travelologist-erp: delete the leftover www/travelologist-home*.html
# Everything is backed up to /opt/travelologist-backups/erp-old-home-<time>/ first.
set -u
C=docker-backend-1
APP=/home/frappe/frappe-bench/apps/ury/ury
SRC=/opt/travelologist-erp/ury/www
TS=$(date +%Y%m%d%H%M%S); B=/opt/travelologist-backups/erp-old-home-$TS
mkdir -p $B/running $B/source || exit 3
docker cp $C:$APP/hooks.py $B/running/hooks.py || exit 3
for f in $(docker exec $C sh -c "ls $APP/www/ | grep '^travelologist-home'"); do docker cp $C:$APP/www/$f $B/running/$f || exit 3; done
cp -p $SRC/travelologist-home*.html $B/source/ 2>/dev/null
echo "backup: $B"; ls $B/running $B/source

restore() {
  echo "RESTORING from $B"
  docker cp $B/running/hooks.py $C:$APP/hooks.py
  for f in $B/running/travelologist-home*.html; do docker cp $f $C:$APP/www/; done
  docker exec -u root $C chown -R frappe:frappe $APP/hooks.py $APP/www
  cp -p $B/source/travelologist-home*.html $SRC/ 2>/dev/null
  docker restart $C >/dev/null; sleep 20
  curl -s -o /dev/null -w "after restore /login: %{http_code}\n" -H "Host: www.travelologist.cloud" http://127.0.0.1:8080/login
}

# 1. Running backend: edit hooks.py (comment out home_page, drop the four routes), delete the pages.
docker exec -i $C python3 - <<'PY' || { restore; exit 5; }
p = '/home/frappe/frappe-bench/apps/ury/ury/hooks.py'
s = open(p).read()
old = 'home_page = "travelologist-home"\n'
if s.count(old) != 1: raise SystemExit('home_page line not found exactly once')
s = s.replace(old, '# home_page = "travelologist-home"  # retired 2026-12-12: old homepage removed\n')
lines = [l for l in s.splitlines(True) if '"to_route": "travelologist-home-' not in l]
removed = s.count('"to_route": "travelologist-home-')
open(p, 'w').write(''.join(lines))
print('hooks.py: home_page commented out, routes removed:', removed)
PY
docker exec $C sh -c "rm -f $APP/www/travelologist-home*.html && ls $APP/www | grep -c travelologist-home || true"

# 2. Source project: delete the leftover pages (backed up above).
rm -f $SRC/travelologist-home*.html; echo "source pages left: $(ls $SRC | grep -c travelologist-home)"

# 3. Restart the backend and wait until it serves pages again.
docker restart $C >/dev/null && echo "backend restarting…"
ok=0
for i in $(seq 1 30); do
  sleep 4
  code=$(curl -s -o /dev/null -w "%{http_code}" -H "Host: www.travelologist.cloud" http://127.0.0.1:8080/login)
  if [ "$code" = "200" ]; then ok=1; echo "backend back after $((i*4))s"; break; fi
done
if [ $ok -ne 1 ]; then echo "backend did not come back"; restore; exit 6; fi
docker exec $C bench --site www.travelologist.cloud clear-cache >/dev/null 2>&1
docker exec $C bench --site www.travelologist.cloud clear-website-cache >/dev/null 2>&1

# 4. Checks.
echo "home page after login now: $(docker exec $C bench --site www.travelologist.cloud execute frappe.website.utils.get_home_page 2>&1 | tail -1)"
for r in /login /ury /app /travelologist-home /api/method/ping; do
  printf "%-22s %s\n" $r "$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: www.travelologist.cloud' http://127.0.0.1:8080$r)"
done
