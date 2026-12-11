// Updates the 综合运营 page (www.travelologist.cloud/ops/) from site/ops/.
//   SID=… SKEY=… node scripts/server/deploy-ops.cjs   (behind a proxy add NODE_USE_ENV_PROXY=1)
const path = require('path');
const { deployStatic } = require('./deploy-static.cjs');
deployStatic(path.join(__dirname, '..', '..', 'site', 'ops'), '/opt/travelologist-ops/ops')
  .then((o) => console.log('SUCCESS\n' + o)).catch((e) => { console.error('部署失败：', e.message); process.exit(1); });
