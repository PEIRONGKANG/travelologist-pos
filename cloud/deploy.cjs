// Deploys the login service to a CloudBase environment in one go:
//   1. cloud function pos-api (code uploaded directly, dependencies installed online)
//   2. collections pos_staff / pos_roles / pos_sessions / pos_audit, set to 仅管理端可读写
//   3. HTTP access path /pos-api → pos-api, then checks it answers
//
// Needs a Tencent Cloud API key with CloudBase permission (QcloudTCBFullAccess) in the environment:
//   TENCENTCLOUD_SECRETID, TENCENTCLOUD_SECRETKEY
// Run from the repository root:
//   cd cloud && npm install && ENV_ID=你的环境ID node deploy.cjs
// Optional: TCB_REGION (default ap-shanghai), FORCE=1 to overwrite an existing pos-api function.
'use strict';
const path = require('path');
const CloudBase = require('@cloudbase/manager-node');
const { C } = require('./functions/pos-api/core');

const { TENCENTCLOUD_SECRETID: secretId, TENCENTCLOUD_SECRETKEY: secretKey, ENV_ID: envId } = process.env;
const region = process.env.TCB_REGION || 'ap-shanghai';
const NAME = 'pos-api';
const PATH = '/pos-api';

function need(v, what) {
  if (!v) { console.error(`缺少 ${what}`); process.exit(1); }
}

(async () => {
  need(secretId, '环境变量 TENCENTCLOUD_SECRETID');
  need(secretKey, '环境变量 TENCENTCLOUD_SECRETKEY');
  need(envId, '环境变量 ENV_ID（云开发环境 ID）');
  // Behind a proxy (HTTPS_PROXY), the management SDK must be told to use it.
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || undefined;
  const app = new CloudBase({ secretId, secretKey, envId, region, proxy });

  // 1. Function. Refuse to overwrite a pos-api that may belong to another project, unless told to.
  let exists = false;
  try {
    await app.functions.getFunctionDetail(NAME);
    exists = true;
  } catch (e) {
    // Only "not found" means it is free to create; any other error (network, permission) stops here.
    if (!/ResourceNotFound|not\s*exist|不存在/i.test(`${e.code || ''} ${e.message || e}`)) throw e;
  }
  if (exists && process.env.FORCE !== '1') {
    console.error(`环境 ${envId} 里已经有名为 ${NAME} 的云函数。确认它就是收银系统的、可以覆盖，再加 FORCE=1 重新运行。`);
    process.exit(1);
  }
  console.log(exists ? `更新云函数 ${NAME}…` : `创建云函数 ${NAME}…`);
  await app.functions.createFunction({
    func: {
      // No runtime: the SDK picks the environment's default (Node.js 24 on the newer CloudBase function backend).
      // The newer backend only offers 1024 MB and up.
      name: NAME, handler: 'index.main', timeout: 10, memorySize: 1024,
      installDependency: true, ignore: ['node_modules'],
    },
    functionRootPath: path.join(__dirname, 'functions'),
    force: true,
    deployMode: 'zip',
  });

  // 2. Collections, readable and writable only by the server side (the function), never by client SDKs.
  const tcb = app.commonService('tcb', '2018-06-08');
  for (const name of Object.values(C)) {
    await app.database.createCollectionIfNotExists(name);
    await tcb.call({ Action: 'ModifyDatabaseACL', Param: { EnvId: envId, CollectionName: name, AclTag: 'ADMINONLY' } });
    console.log(`集合 ${name}：仅管理端可读写`);
  }

  // 3. HTTP access.
  const list = await app.access.getAccessList();
  const route = (list.APISet || []).find((a) => a.Path === PATH);
  if (route && route.Name !== NAME) {
    console.error(`HTTP 访问路径 ${PATH} 已被 ${route.Name} 占用，未修改。`);
    process.exit(1);
  }
  if (!route) await app.access.createAccess({ name: NAME, path: PATH, type: 1 });
  const { DefaultDomain } = await app.access.getDomainList();
  const url = `https://${DefaultDomain}${PATH}`;

  // The function needs a moment after deploying (and installing dependencies) before it answers.
  const tries = Number(process.env.PING_TRIES || 30);
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"action":"ping"}' });
      const j = await r.json();
      if (j.ok) {
        console.log(`\n部署完成。收银程序里填写的云端地址：\n${url}\n首次登录：身份「综合管理」，工号 0001，PIN 0000（登录后必须修改）。`);
        return;
      }
    } catch { /* not ready yet */ }
    await new Promise((r) => setTimeout(r, 10000));
  }
  console.error(`已部署，但 ${url} 暂时没有正确响应。几分钟后用浏览器打开它，看到 POST only 即表示正常。`);
  process.exit(1);
})().catch((e) => { console.error('部署失败：', e.message || e); process.exit(1); });
