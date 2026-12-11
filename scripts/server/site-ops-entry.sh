# Homepage (all five languages): every system entry point becomes one entry, 综合运营 → /ops/.
# - pill buttons 实训系统登录 (+ 金流系统登录) → one pill 「综合运营」
# - menu items 「实训系统」 (#system) → 「综合运营」
# - front-page section and the #system sub-page header: title, description, link / button → /ops/
# The training system's feature list on the sub-page is kept. Every file is backed up first.
set -u
D=/opt/travelologist-static-20261206
TS=$(date +%Y%m%d%H%M%S)
python3 - "$D" "$TS" <<'PY'
import re, shutil, sys
d, ts = sys.argv[1], sys.argv[2]
OLD_DESC = {
  'zh': '实训系统面向基地学员与指导教师。学员在系统中完成日常经营训练，教师据此带教与复盘。',
  'en': 'The Training System is for base trainees and supervising faculty. Trainees complete daily operations training in the system, and faculty use it for mentoring and reviews.',
  'ja': '実習システムは拠点の受講生と指導教員を対象としています。受講生はシステム上で日々の経営トレーニングを行い、教員はその記録をもとに指導と振り返りを行います。',
  'ko': '실습 시스템은 기지 학생과 지도교원을 위한 시스템입니다. 학생은 시스템에서 일상 경영 훈련을 수행하고, 교원은 이를 바탕으로 지도와 리뷰를 진행합니다.',
  'es': 'El sistema de formación está dirigido a los participantes y al profesorado del centro. Los participantes realizan en él la práctica diaria de gestión, y el profesorado la utiliza para tutorizar y revisar.',
}
L = {
  'zh': dict(file='index.html', q='', old='实训系统', new='综合运营', h1o='旅享家实训系统', h1n='旅享家综合运营', crumb_sep='／ ',
    desc='综合运营汇集基地使用的各个系统：实训系统、金流系统（收银）与账号管理，从这里统一进入。', enter='进入综合运营'),
  'en': dict(file='en/index.html', q='?lang=en', old='Training System', new='Operations', h1o='Travelologist Training System', h1n='Travelologist Operations', crumb_sep='/ ',
    desc='Operations brings the base’s systems together in one place: the Training System, the Payment System (checkout) and account management.', enter='Enter Operations'),
  'ja': dict(file='ja/index.html', q='?lang=ja', old='実習システム', new='総合運営', h1o='旅享家 実習システム', h1n='旅享家 総合運営', crumb_sep='／ ',
    desc='総合運営は拠点で使うシステムを一つの入口にまとめています。実習システム、決済システム（レジ）、アカウント管理から選べます。', enter='総合運営へ'),
  'ko': dict(file='ko/index.html', q='?lang=ko', old='실습 시스템', new='통합 운영', h1o='여향가 실습 시스템', h1n='여향가 통합 운영', crumb_sep='/ ',
    desc='통합 운영은 기지에서 쓰는 시스템을 한 곳에 모았습니다. 실습 시스템, 결제 시스템(계산대), 계정 관리 중에서 선택할 수 있습니다.', enter='통합 운영 들어가기'),
  'es': dict(file='es/index.html', q='?lang=es', old='Sistema de formación', new='Operaciones', h1o='Sistema de Formación Travelologist', h1n='Operaciones Travelologist', crumb_sep='/ ',
    desc='Operaciones reúne en un solo acceso los sistemas del centro: el sistema de formación, el sistema de cobro (caja) y la gestión de cuentas.', enter='Entrar en Operaciones'),
}
for k, c in L.items():
    p = f"{d}/{c['file']}"
    s = open(p, encoding='utf-8').read()
    if 'travelologist.cloud/ops/' in s:
        print(f"{c['file']}: already done, skipped"); continue
    shutil.copy2(p, f'{p}.bak.ops-{ts}')
    url = f"https://www.travelologist.cloud/ops/{c['q']}"
    n = {}
    # pills: 实训系统登录 (+ the 金流系统登录 added earlier) → one 综合运营 pill
    s, n['pill'] = re.subn(r'<a class="pill" href="https://www\.travelologist\.cloud/ptb/"[^>]*>[^<]*</a>(\s*<a class="pill" href="https://www\.travelologist\.cloud/cashier/"[^>]*>[^<]*</a>)?',
                           f'<a class="pill" href="{url}">{c["new"]}</a>', s)
    # menu items (drawer, footer)
    s, n['nav'] = re.subn(re.escape(f'<a href="#system">{c["old"]}</a>'), f'<a href="#system">{c["new"]}</a>', s)
    # front-page section
    s, n['h2'] = re.subn(re.escape(f'<h2>{c["old"]}</h2>'), f'<h2>{c["new"]}</h2>', s)
    s, n['rh'] = re.subn(r'<p class="rh" lang="en">TRAINING System</p>', '<p class="rh" lang="en">OPERATIONS</p>', s)
    s, n['more'] = re.subn(r'<a class="more" href="https://www\.travelologist\.cloud/ptb/"[^>]*><i>log in</i><span>[^<]*</span></a>',
                           f'<a class="more" href="{url}"><i>enter</i><span>{c["enter"]}</span></a>', s)
    s, n['desc'] = re.subn(re.escape(OLD_DESC[k]), c['desc'], s)
    # sub-page header
    s, n['crumb'] = re.subn(re.escape(c['crumb_sep'] + c['old'] + '</div>'), c['crumb_sep'] + c['new'] + '</div>', s)
    s, n['h1'] = re.subn(re.escape(f'<h1>{c["h1o"]}</h1><p>TRAINING SYSTEM</p>'), f'<h1>{c["h1n"]}</h1><p>OPERATIONS</p>', s)
    s, n['btn'] = re.subn(r'<a class="btn-fill" href="https://www\.travelologist\.cloud/ptb/"[^>]*>[^<]*</a>', f'<a class="btn-fill" href="{url}">{c["enter"]} →</a>', s)
    s, n['small'] = re.subn(r'<small>www\.travelologist\.cloud/ptb</small>', '<small>www.travelologist.cloud/ops</small>', s)
    left = len(re.findall(r'href="https://www\.travelologist\.cloud/(ptb|cashier)/', s))
    open(p, 'w', encoding='utf-8').write(s)
    print(f"{c['file']}: " + ', '.join(f'{a} {b}' for a, b in n.items()) + f' | old system links left: {left}')
PY
