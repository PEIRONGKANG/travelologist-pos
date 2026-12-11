// Updates the web admin page (www.travelologist.cloud/pos-admin/). Run `npm run build:admin` first.
//   SID=… SKEY=… node scripts/server/deploy-admin.cjs   (behind a proxy add NODE_USE_ENV_PROXY=1)
const path = require('path');
const { deployStatic } = require('./deploy-static.cjs');
deployStatic(path.join(__dirname, '..', '..', 'dist-admin'), '/opt/travelologist-pos-admin/pos-admin')
  .then((o) => console.log('SUCCESS\n' + o)).catch((e) => { console.error('部署失败：', e.message); process.exit(1); });
