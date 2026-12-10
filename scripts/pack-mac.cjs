// Packages the macOS app for Apple Silicon (arm64) and Intel (x64), ad-hoc signs it, and zips it.
// Works on macOS or Linux. Signing uses `codesign` on a Mac, or `rcodesign` (apple-codesign) elsewhere.
// The result is not notarised: on first launch macOS asks the user to confirm opening it.
const { packager } = require('@electron/packager');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { IGNORE, trimLocales } = require('./pack-common.cjs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'release');
const NAME = 'Travelologist POS';
const VERSION = require('../package.json').version;

function which(cmd) {
  try { return execFileSync('sh', ['-c', `command -v ${cmd}`]).toString().trim() || null; } catch { return null; }
}
const rcodesign = which('rcodesign') || (fs.existsSync(path.join(process.env.HOME || '', '.cargo/bin/rcodesign')) ? path.join(process.env.HOME, '.cargo/bin/rcodesign') : null);

(async () => {
  const archs = (process.env.ARCHS || 'arm64,x64').split(',');
  for (const arch of archs) {
    const [dir] = await packager({
      dir: ROOT,
      out: OUT,
      name: NAME,
      platform: 'darwin',
      arch,
      overwrite: true,
      icon: path.join(ROOT, 'build', 'icon.icns'),
      appBundleId: 'com.travelologist.pos',
      appCategoryType: 'public.app-category.business',
      appVersion: VERSION,
      prune: true,
      asar: true,
      ignore: IGNORE,
    });
    const app = path.join(dir, `${NAME}.app`);
    // Chromium UI languages live in the Electron framework as *.lproj; trimmed before signing.
    const res = path.join(app, 'Contents/Frameworks/Electron Framework.framework/Versions/A/Resources');
    const removed = trimLocales(res, (f) => (f.endsWith('.lproj') ? f.slice(0, -6) : null));
    console.log(`${arch}: kept zh_CN / zh_TW / en, removed ${removed} other Chromium locales`);

    if (process.platform === 'darwin') {
      execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
    } else if (rcodesign) {
      execFileSync(rcodesign, ['sign', app], { stdio: 'inherit' });
    } else {
      console.warn('No codesign / rcodesign found: the app is unsigned and Apple Silicon Macs will refuse to open it.');
    }

    const zip = path.join(OUT, `Travelologist-POS-${VERSION}-mac-${arch}.zip`);
    fs.rmSync(zip, { force: true });
    // -y keeps the framework symlinks, which the app needs.
    execFileSync('zip', ['-qry', zip, `${NAME}.app`], { cwd: dir, stdio: 'inherit' });
    console.log('built', zip, (fs.statSync(zip).size / 1e6).toFixed(1) + ' MB');
  }
})().catch((e) => { console.error(e); process.exit(1); });
