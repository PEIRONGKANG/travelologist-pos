# Travelologist POS — working notes for Claude

## Release rule (from the owner, 2026-12-11)
Every revision that changes the program must ship **all** of these together, in the same turn:
1. bump `version` in `package.json` (and the version line in `src/pages/Settings.tsx` / `README.md`);
2. **Windows installer** — `npm run pack:win` → `release/Travelologist-POS-<ver>-windows-setup.exe` (needs `makensis`; `apt-get install -y nsis`);
3. Mac packages — `npm run pack:mac` (arm64 + x64 zips, ad-hoc signed with `rcodesign` on Linux);
4. replace the files on the `downloads` branch (keep each under 100 MB) and update its README;
5. if web code changed: `npm run build:web` / `npm run build:admin` and deploy (`scripts/server/deploy-web.cjs`, `deploy-admin.cjs`);
6. if the cloud function changed: `CODE_ONLY=1 … node cloud/deploy.cjs` (code only — keeps the function's `CLOUDBASE_APIKEY`).
Never ship a web or Mac change without the matching Windows installer.

## Where things live
- Cloud: CloudBase env `shared-python-d8geanu5h9cdca04d` (ap-shanghai), function `pos-api` (new "cbf" backend, Node 24, needs `CLOUDBASE_APIKEY`).
- Server: Lighthouse `lhins-3mlseukg` (Ubuntu 24.04, plain Nginx, no 宝塔). Site config `/etc/nginx/sites-available/ops-training`; our rules sit between `# BEGIN travelologist-pos` and `# END travelologist-pos`.
- Website paths: `/` homepage (static, `/opt/travelologist-static-20261206`, owner uploads it from a Mac), `/ops/` 综合运营 page (`site/ops/`), `/cashier/` web cashier, `/pos-admin/` account admin, `/pos-api` → CloudBase, `/ury/` the training system (ERPNext/URY in Docker, not ours). `/ptb/` was the old page (URY `www/travelologist-home*`): retired 2026-12-12 — files removed from the running backend and the ERP source, `/ptb/` and `/travelologist-home*` redirect to `/ops/`.
- The ERP project `/opt/travelologist-erp` has its own `AGENTS.MD`. Its source is ahead of the running image: never rebuild/redeploy that image without the owner's go-ahead.
- Server changes go through Tencent Cloud TAT (`scripts/server/tc3.cjs`); always back up, `nginx -t`, roll back on failure. Deployment record and rollback: `docs/网页管理端-上线.md`.

## Tests (run before every release)
`npm run test:cloud`, plus the Playwright suites against `npm run cloud:dev` + `vite preview` (login, offline, features, business flow, admin, web).
