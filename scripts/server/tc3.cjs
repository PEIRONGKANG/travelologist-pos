// Minimal Tencent Cloud API client (TC3-HMAC-SHA256). Credentials from env SID / SKEY.
const crypto = require('crypto');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const hmac = (k, s, enc) => crypto.createHmac('sha256', k).update(s).digest(enc);
async function call(service, action, version, region, payload) {
  const host = `${service}.tencentcloudapi.com`;
  const body = JSON.stringify(payload || {});
  const ts = Math.floor(Date.now() / 1000);
  const date = new Date(ts * 1000).toISOString().slice(0, 10);
  const canon = ['POST', '/', '', `content-type:application/json\nhost:${host}\n`, 'content-type;host', sha(body)].join('\n');
  const scope = `${date}/${service}/tc3_request`;
  const sts = ['TC3-HMAC-SHA256', ts, scope, sha(canon)].join('\n');
  const kDate = hmac('TC3' + process.env.SKEY, date);
  const sig = hmac(hmac(hmac(kDate, service), 'tc3_request'), sts, 'hex');
  const auth = `TC3-HMAC-SHA256 Credential=${process.env.SID}/${scope}, SignedHeaders=content-type;host, Signature=${sig}`;
  const headers = { Authorization: auth, 'Content-Type': 'application/json', Host: host, 'X-TC-Action': action, 'X-TC-Timestamp': String(ts), 'X-TC-Version': version };
  if (region) headers['X-TC-Region'] = region;
  const r = await fetch(`https://${host}`, { method: 'POST', headers, body });
  const j = await r.json();
  if (j.Response && j.Response.Error) throw new Error(`${j.Response.Error.Code}: ${j.Response.Error.Message}`);
  return j.Response;
}
/** Run a shell script on the instance through TAT and return its output. */
async function run(instanceId, script, timeout = 120) {
  const inv = await call('tat', 'RunCommand', '2020-10-28', 'ap-shanghai', {
    Content: Buffer.from(script).toString('base64'), InstanceIds: [instanceId], CommandType: 'SHELL',
    Timeout: timeout, WorkingDirectory: '/root', Username: 'root', SaveCommand: false,
  });
  for (let i = 0; i < timeout + 20; i += 2) {
    await new Promise((r) => setTimeout(r, 2000));
    const t = await call('tat', 'DescribeInvocationTasks', '2020-10-28', 'ap-shanghai', {
      Filters: [{ Name: 'invocation-id', Values: [inv.InvocationId] }], HideOutput: false,
    });
    const task = (t.InvocationTaskSet || [])[0];
    if (task && !['PENDING', 'DELIVERING', 'DELIVER_DELAYED', 'RUNNING'].includes(task.TaskStatus)) {
      const out = task.TaskResult && task.TaskResult.Output ? Buffer.from(task.TaskResult.Output, 'base64').toString('utf8') : '';
      return { status: task.TaskStatus, exitCode: task.TaskResult && task.TaskResult.ExitCode, out };
    }
  }
  return { status: 'TIMEOUT', out: '' };
}
module.exports = { call, run };
