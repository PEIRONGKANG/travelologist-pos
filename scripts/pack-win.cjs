// Packages the Windows 10 / 11 (x64) app: an installer (needs makensis: `apt install nsis` / `brew install makensis`)
// and a portable zip. Works on Windows, macOS or Linux (icon and version info written with resedit; no Wine).
// Not code-signed: on first launch SmartScreen asks the user to confirm ("更多信息" → "仍要运行").
const { packager } = require('@electron/packager');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { IGNORE, trimLocales } = require('./pack-common.cjs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'release');
const NAME = 'Travelologist POS';
const VERSION = require('../package.json').version;

(async () => {
  const [dir] = await packager({
    dir: ROOT,
    out: OUT,
    name: NAME,
    platform: 'win32',
    arch: 'x64',
    overwrite: true,
    icon: path.join(ROOT, 'build', 'icon.ico'),
    appVersion: VERSION,
    appCopyright: 'Travelologist',
    asar: true,
    ignore: IGNORE,
    win32metadata: {
      CompanyName: 'Travelologist',
      ProductName: NAME,
      FileDescription: 'Travelologist 门店点单收银结算系统',
      OriginalFilename: `${NAME}.exe`,
    },
  });
  const removed = trimLocales(path.join(dir, 'locales'), (f) => (f.endsWith('.pak') ? f.slice(0, -4) : null));
  console.log(`kept zh-CN / zh-TW / en-US, removed ${removed} other Chromium locales`);

  let makensis = null;
  try { makensis = execFileSync('sh', ['-c', 'command -v makensis']).toString().trim() || null; } catch { /* none */ }
  if (makensis) {
    const setup = path.join(OUT, `Travelologist-POS-${VERSION}-windows-setup.exe`);
    execFileSync(makensis, ['-V2', `-DVERSION=${VERSION}`, `-DSRC=${dir}`, `-DOUT=${setup}`, path.join(ROOT, 'build', 'installer.nsi')],
      { cwd: path.join(ROOT, 'build'), stdio: 'inherit' });
    console.log('built', setup, (fs.statSync(setup).size / 1e6).toFixed(1) + ' MB');
  } else {
    console.warn('makensis not found: skipping the installer, building the portable zip only.');
  }

  const zip = path.join(OUT, `Travelologist-POS-${VERSION}-windows-x64.zip`);
  fs.rmSync(zip, { force: true });
  const folder = path.basename(dir);
  execFileSync('zip', ['-qr9', zip, folder], { cwd: OUT, stdio: 'inherit' });
  console.log('built', zip, (fs.statSync(zip).size / 1e6).toFixed(1) + ' MB');
})().catch((e) => { console.error(e); process.exit(1); });
