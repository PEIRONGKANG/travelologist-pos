// Updates the web cashier (www.travelologist.cloud/cashier/). Run `npm run build:web` first.
//   SID=… SKEY=… node scripts/server/deploy-web.cjs   (behind a proxy add NODE_USE_ENV_PROXY=1)
const path = require('path');
const { deployStatic } = require('./deploy-static.cjs');
deployStatic(path.join(__dirname, '..', '..', 'dist-web'), '/opt/travelologist-pos-web/cashier')
  .then((o) => console.log('SUCCESS\n' + o)).catch((e) => { console.error('部署失败：', e.message); process.exit(1); });
