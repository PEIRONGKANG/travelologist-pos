# Adds a 「金流系统登录」 pill (→ /cashier/) right after each 实训系统登录 pill (→ /ptb/) on the homepage, all languages.
# Each file is backed up first; files that already link to /cashier/ are left alone.
set -u
D=/opt/travelologist-static-20261206
TS=$(date +%Y%m%d%H%M%S)
python3 - "$D" "$TS" <<'PY'
import re, shutil, sys
d, ts = sys.argv[1], sys.argv[2]
labels = {'index.html': '金流系统登录', 'en/index.html': 'Payment System Login', 'ja/index.html': '決済システム ログイン',
          'ko/index.html': '결제 시스템 로그인', 'es/index.html': 'Acceso al sistema de cobro'}
pat = re.compile(r'(<a class="pill" href="https://www\.travelologist\.cloud/ptb/"([^>]*)>[^<]*</a>)')
for rel, label in labels.items():
    p = f'{d}/{rel}'
    s = open(p, encoding='utf-8').read()
    if '/cashier/' in s:
        print(f'{rel}: already has the button, skipped'); continue
    n = len(pat.findall(s))
    if n == 0:
        print(f'{rel}: no 实训系统 pill found, skipped'); continue
    shutil.copy2(p, f'{p}.bak.cashier-{ts}')
    s2 = pat.sub(lambda m: m.group(1) + f' <a class="pill" href="https://www.travelologist.cloud/cashier/"{m.group(2)}>{label}</a>', s)
    open(p, 'w', encoding='utf-8').write(s2)
    print(f'{rel}: added {n} button(s); backup {rel}.bak.cashier-{ts}')
PY
grep -c "/cashier/" $D/index.html $D/*/index.html
