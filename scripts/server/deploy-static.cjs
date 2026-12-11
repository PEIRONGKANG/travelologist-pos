// Uploads a built folder to the Lighthouse server through Tencent Cloud TAT (自动化助手), no SSH.
//   node scripts/server/deploy-static.cjs <dist folder> <server folder>
//   e.g. dist-admin → /opt/travelologist-pos-admin/pos-admin, dist-web → /opt/travelologist-pos-web/cashier
// Needs SID / SKEY of a key with QcloudTATFullAccess; INSTANCE defaults to lhins-3mlseukg.
// Behind an HTTPS proxy also set NODE_USE_ENV_PROXY=1. The previous version is kept as <folder>.old.
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const path = require('path');
const { run } = require('./tc3.cjs');

const I = process.env.INSTANCE || 'lhins-3mlseukg';

async function deployStatic(dist, target) {
  if (!/^\/opt\/travelologist-[a-z0-9-]+\/[a-z0-9-]+$/.test(target)) throw new Error('unexpected target folder: ' + target);
  const entries = ['index.html', 'assets'].filter((f) => require('fs').existsSync(path.join(dist, f)));
  const tgz = execFileSync('tar', ['-czf', '-', ...entries], { cwd: dist });
  const sha = crypto.createHash('sha256').update(tgz).digest('hex');
  const parts = tgz.toString('base64').match(/.{1,40000}/g);
  const tmp = '/tmp/tvl-upload-' + crypto.randomBytes(4).toString('hex');
  let r = await run(I, `set -e; rm -rf ${tmp}; mkdir -p ${tmp}`, 30);
  if (r.status !== 'SUCCESS') throw new Error('prepare failed');
  for (let i = 0; i < parts.length; i++) {
    r = await run(I, `set -e; printf '%s' '${parts[i]}' > ${tmp}/chunk.${String(i).padStart(3, '0')}`, 30);
    if (r.status !== 'SUCCESS') throw new Error(`chunk ${i} failed`);
  }
  r = await run(I, `set -e
cd ${tmp}
cat chunk.* | base64 -d > site.tgz
echo "${sha}  site.tgz" | sha256sum -c -
mkdir -p ${target}.new
tar -xzf site.tgz -C ${target}.new
rm -rf ${target}.old
[ -d ${target} ] && mv ${target} ${target}.old
mv ${target}.new ${target}
chmod -R a+rX $(dirname ${target})
rm -rf ${tmp}
ls -R ${target} | head -20`, 60);
  if (r.status !== 'SUCCESS') throw new Error('install failed: ' + r.out);
  return r.out;
}

module.exports = { deployStatic };

if (require.main === module) {
  const [dist, target] = process.argv.slice(2);
  deployStatic(path.resolve(dist), target).then((o) => console.log('SUCCESS\n' + o)).catch((e) => { console.error('部署失败：', e.message); process.exit(1); });
}
