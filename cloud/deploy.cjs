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
// CODE_ONLY=1: update an existing pos-api's code only, keeping its configuration (e.g. CLOUDBASE_APIKEY).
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

  if (process.env.CODE_ONLY === '1') {
    const varNames = async () => ((await app.functions.getFunctionDetail(NAME)).Environment?.Variables || []).map((v) => v.Key).sort().join(',');
    const before = await varNames();
    console.log(`只更新云函数 ${NAME} 的代码（保留配置和环境变量）…`);
    await app.functions.updateFunctionCode({
      func: { name: NAME, installDependency: true, ignore: ['node_modules'] },
      functionRootPath: path.join(__dirname, 'functions'),
      deployMode: 'zip',
    });
    const after = await varNames();
    console.log(before === after ? `环境变量未改变：${after || '（无）'}` : `注意：环境变量从 [${before}] 变成了 [${after}]，请到控制台检查`);
    return;
  }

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
  // If this key may not manage the database, the function creates the collections itself on first use;
  // their permission then has to be set to 仅管理端可读写 in the console.
  const tcb = app.commonService('tcb', '2018-06-08');
  const aclTodo = [];
  for (const name of Object.values(C)) {
    try {
      await app.database.createCollectionIfNotExists(name);
      await tcb.call({ Action: 'ModifyDatabaseACL', Param: { EnvId: envId, CollectionName: name, AclTag: 'ADMINONLY' } });
      console.log(`集合 ${name}：仅管理端可读写`);
    } catch (e) {
      aclTodo.push(name);
      console.warn(`集合 ${name}：此密钥无权设置（${String(e.message || e).slice(0, 80)}），将由云函数首次运行时创建`);
    }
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
        if (aclTodo.length) console.log(`请在控制台把这些集合的权限设为「仅管理端可读写」：${aclTodo.join('、')}`);
        return;
      }
    } catch { /* not ready yet */ }
    await new Promise((r) => setTimeout(r, 10000));
  }
  console.error(`已部署，但 ${url} 暂时没有正确响应。几分钟后用浏览器打开它，看到 POST only 即表示正常。`);
  if (aclTodo.length) console.error(`另外请在控制台把这些集合的权限设为「仅管理端可读写」：${aclTodo.join('、')}`);
  process.exit(1);
})().catch((e) => { console.error('部署失败：', e.message || e); process.exit(1); });
