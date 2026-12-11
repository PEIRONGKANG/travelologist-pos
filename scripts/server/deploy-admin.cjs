// Updates the web admin page on the Lighthouse server through Tencent Cloud TAT (自动化助手), no SSH.
// Needs a key with QcloudTATFullAccess in SID / SKEY; INSTANCE defaults to lhins-3mlseukg.
//   npm run build:admin && SID=… SKEY=… node scripts/server/deploy-admin.cjs
// Behind an HTTPS proxy also set NODE_USE_ENV_PROXY=1.
// First-time Nginx set-up (already done on 2026-12-11) is scripts/server/nginx-apply.sh.
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { run } = require('./tc3.cjs');

const I = process.env.INSTANCE || 'lhins-3mlseukg';
const DIST = path.join(__dirname, '..', '..', 'dist-admin');

(async () => {
  const tgz = execFileSync('tar', ['-czf', '-', 'index.html', 'assets'], { cwd: DIST });
  const sha = crypto.createHash('sha256').update(tgz).digest('hex');
  const b64 = tgz.toString('base64');
  const parts = b64.match(/.{1,40000}/g);
  let r = await run(I, 'set -e; rm -rf /tmp/pos-admin-upload; mkdir -p /tmp/pos-admin-upload', 30);
  if (r.status !== 'SUCCESS') throw new Error('prepare failed');
  for (let i = 0; i < parts.length; i++) {
    r = await run(I, `set -e; printf '%s' '${parts[i]}' > /tmp/pos-admin-upload/chunk.${String(i).padStart(3, '0')}`, 30);
    if (r.status !== 'SUCCESS') throw new Error(`chunk ${i} failed`);
  }
  r = await run(I, `set -e
cd /tmp/pos-admin-upload
cat chunk.* | base64 -d > pos-admin.tgz
echo "${sha}  pos-admin.tgz" | sha256sum -c -
mkdir -p /opt/travelologist-pos-admin/pos-admin.new
tar -xzf pos-admin.tgz -C /opt/travelologist-pos-admin/pos-admin.new
rm -rf /opt/travelologist-pos-admin/pos-admin.old
[ -d /opt/travelologist-pos-admin/pos-admin ] && mv /opt/travelologist-pos-admin/pos-admin /opt/travelologist-pos-admin/pos-admin.old
mv /opt/travelologist-pos-admin/pos-admin.new /opt/travelologist-pos-admin/pos-admin
chmod -R a+rX /opt/travelologist-pos-admin
rm -rf /tmp/pos-admin-upload
ls /opt/travelologist-pos-admin/pos-admin/assets`, 60);
  console.log(r.status, r.out);
})().catch((e) => { console.error('部署失败：', e.message); process.exit(1); });
