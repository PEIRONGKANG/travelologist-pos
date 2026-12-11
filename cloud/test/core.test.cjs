// Run: node --test cloud/test
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApi } = require('../functions/pos-api/core');
const { makeHandler } = require('../functions/pos-api/http');
const { createMemoryStore } = require('./memory-store.cjs');

function setup() {
  let t = 1_700_000_000_000;
  const clock = { now: () => t, advance: (ms) => { t += ms; } };
  const store = createMemoryStore();
  const api = createApi(store, clock.now);
  const call = async (action, params = {}) => api({ action, ...params });
  const ok = async (action, params) => {
    const r = await call(action, params);
    assert.equal(r.ok, true, `${action} failed: ${r.error}`);
    return r.data;
  };
  const err = async (action, params) => {
    const r = await call(action, params);
    assert.equal(r.ok, false, `${action} should have failed`);
    return r;
  };
  /** Log in, changing the PIN first if the account still has its initial one. */
  const login = async (roleId, employeeNo, pin, newPin) => {
    let d = await ok('login', { roleId, employeeNo, pin });
    if (d.staff.mustChangePin) {
      await ok('changePin', { token: d.token, oldPin: pin, newPin });
      d = await ok('login', { roleId, employeeNo, pin: newPin });
    }
    return d;
  };
  return { store, clock, call, ok, err, login };
}

test('first call seeds roles and the 综合管理 0001 / 0000 account', async () => {
  const { ok, store } = setup();
  const { roles } = await ok('roles');
  assert.deepEqual(roles.map((r) => r.name), ['综合管理', '项目经理', '店长', '收银员', '吧台']);
  const d = await ok('login', { roleId: 'role-admin', employeeNo: '0001', pin: '0000' });
  assert.equal(d.staff.mustChangePin, true);
  assert.equal(d.staff.name, '综合管理');
  const staff = store.dump().pos_staff[0];
  assert.notEqual(staff.pinHash, '0000');
  assert.ok(!JSON.stringify(store.dump()).includes('"0000"'), 'PIN never stored in clear');
});

test('initial PIN must be changed before anything else; weak PINs refused', async () => {
  const { ok, err } = setup();
  const d = await ok('login', { roleId: 'role-admin', employeeNo: '0001', pin: '0000' });
  assert.equal((await err('staff.list', { token: d.token })).error, '请先修改初始密码');
  assert.match((await err('changePin', { token: d.token, oldPin: '0000', newPin: '123456' })).error, /太简单/);
  assert.match((await err('changePin', { token: d.token, oldPin: '0000', newPin: 'abcdef' })).error, /太简单/);
  assert.match((await err('changePin', { token: d.token, oldPin: '1111', newPin: 'Tr2468' })).error, /原密码/);
  await ok('changePin', { token: d.token, oldPin: '0000', newPin: 'Tr2468' });
  assert.equal((await ok('staff.list', { token: d.token })).staff.length, 1);
  await err('login', { roleId: 'role-admin', employeeNo: '0001', pin: '0000' });
});

test('identity must match: right 工号 + PIN under another identity is refused and not counted', async () => {
  const { ok, err, login, store } = setup();
  await login('role-admin', '0001', '0000', 'Tr2468');
  const r = await err('login', { roleId: 'role-cashier', employeeNo: '0001', pin: 'Tr2468' });
  assert.equal(r.status, 403);
  assert.equal(store.dump().pos_staff[0].failCount, 0);
  await ok('login', { roleId: 'role-admin', employeeNo: '0001', pin: 'Tr2468' });
});

test('综合管理 creates 项目经理 / 店长 / 收银员; new staff change PIN at first login', async () => {
  const { ok, err, login } = setup();
  const admin = await login('role-admin', '0001', '0000', 'Tr2468');
  const t = admin.token;
  await ok('staff.save', { token: t, staff: { employeeNo: '1001', name: '王经理', roleId: 'role-manager' }, pin: '0000' });
  await ok('staff.save', { token: t, staff: { employeeNo: '1002', name: '张店长', roleId: 'role-lead' }, pin: '0000' });
  await ok('staff.save', { token: t, staff: { employeeNo: '1003', name: '小李', roleId: 'role-cashier' }, pin: '0000' });
  assert.match((await err('staff.save', { token: t, staff: { employeeNo: '1003', name: '重复', roleId: 'role-cashier' }, pin: '5555' })).error, /已分配给 小李/);
  assert.match((await err('staff.save', { token: t, staff: { employeeNo: '1004', name: '没PIN', roleId: 'role-cashier' } })).error, /初始密码/);
  const cashier = await ok('login', { roleId: 'role-cashier', employeeNo: '1003', pin: '0000' });
  assert.equal(cashier.staff.mustChangePin, true);
  const list = (await ok('staff.list', { token: t })).staff;
  assert.deepEqual(list.map((s) => s.employeeNo), ['0001', '1001', '1002', '1003']);
});

test('permissions: cashier cannot manage staff; 项目经理 can only manage lower tiers when granted', async () => {
  const { ok, err, login } = setup();
  const admin = await login('role-admin', '0001', '0000', 'Tr2468');
  await ok('staff.save', { token: admin.token, staff: { employeeNo: '1001', name: '王经理', roleId: 'role-manager' }, pin: '0000' });
  await ok('staff.save', { token: admin.token, staff: { employeeNo: '1003', name: '小李', roleId: 'role-cashier' }, pin: '0000' });
  const cashier = await login('role-cashier', '1003', '0000', 'Li1357');
  assert.equal((await err('staff.list', { token: cashier.token })).status, 403);
  const mgr = await login('role-manager', '1001', '0000', 'Wg8642');
  assert.equal((await err('staff.list', { token: mgr.token })).status, 403, '项目经理 has no staff.manage by default');

  const roles = (await ok('roles')).roles;
  const mgrRole = roles.find((r) => r.id === 'role-manager');
  await ok('roles.save', { token: admin.token, role: { ...mgrRole, perms: [...mgrRole.perms, 'staff.manage'] } });
  await ok('staff.save', { token: mgr.token, staff: { employeeNo: '1005', name: '小王', roleId: 'role-bar' }, pin: '0000' });
  assert.match((await err('staff.save', { token: mgr.token, staff: { employeeNo: '1006', name: '另一个经理', roleId: 'role-manager' }, pin: '0000' })).error, /无权/);
  assert.match((await err('staff.save', { token: mgr.token, staff: { employeeNo: '1007', name: '假管理', roleId: 'role-admin' }, pin: '0000' })).error, /无权/);

  // Staff-tier roles can never get manager-only permissions.
  const cashierRole = roles.find((r) => r.id === 'role-cashier');
  const saved = await ok('roles.save', { token: admin.token, role: { ...cashierRole, perms: [...cashierRole.perms, 'order.comp', 'staff.manage'] } });
  assert.ok(!saved.role.perms.includes('order.comp') && !saved.role.perms.includes('staff.manage'));
  assert.match((await err('roles.save', { token: admin.token, role: { ...roles[0], perms: [] } })).error, /综合管理/);
});

test('authorisation: comp needs 项目经理 or 综合管理 工号 + PIN', async () => {
  const { ok, err, login } = setup();
  const admin = await login('role-admin', '0001', '0000', 'Tr2468');
  await ok('staff.save', { token: admin.token, staff: { employeeNo: '1001', name: '王经理', roleId: 'role-manager' }, pin: '0000' });
  await ok('staff.save', { token: admin.token, staff: { employeeNo: '1003', name: '小李', roleId: 'role-cashier' }, pin: '0000' });
  const cashier = await login('role-cashier', '1003', '0000', 'Li1357');
  assert.equal((await err('verify', { token: cashier.token, employeeNo: '1003', pin: 'Li1357', perm: 'order.comp', purpose: '免单' })).status, 403);
  // 项目经理 who has not yet changed the initial PIN cannot authorise.
  assert.equal((await err('verify', { token: cashier.token, employeeNo: '1001', pin: '0000', perm: 'order.comp' })).status, 403);
  await login('role-manager', '1001', '0000', 'Wg8642');
  const v = await ok('verify', { token: cashier.token, employeeNo: '1001', pin: 'Wg8642', perm: 'order.comp', purpose: '免单' });
  assert.equal(v.staff.name, '王经理');
  await ok('verify', { token: cashier.token, employeeNo: '0001', pin: 'Tr2468', perm: 'order.comp' });
  assert.equal((await err('verify', { token: 'bogus', employeeNo: '1001', pin: 'Wg8642', perm: 'order.comp' })).status, 401);
});

test('5 wrong PINs lock the 工号 for 5 minutes', async () => {
  const { ok, err, login, clock } = setup();
  await login('role-admin', '0001', '0000', 'Tr2468');
  for (let i = 1; i <= 4; i++) {
    assert.match((await err('login', { roleId: 'role-admin', employeeNo: '0001', pin: '9999' })).error, new RegExp(`还可尝试 ${5 - i} 次`));
  }
  assert.match((await err('login', { roleId: 'role-admin', employeeNo: '0001', pin: '9999' })).error, /锁定 5 分钟/);
  assert.equal((await err('login', { roleId: 'role-admin', employeeNo: '0001', pin: 'Tr2468' })).status, 423);
  clock.advance(5 * 60 * 1000 + 1);
  await ok('login', { roleId: 'role-admin', employeeNo: '0001', pin: 'Tr2468' });
});

test('sessions expire, logout ends them, deactivated staff are signed out', async () => {
  const { ok, err, login, clock } = setup();
  const admin = await login('role-admin', '0001', '0000', 'Tr2468');
  await ok('staff.save', { token: admin.token, staff: { employeeNo: '1003', name: '小李', roleId: 'role-cashier' }, pin: '0000' });
  const c = await login('role-cashier', '1003', '0000', 'Li1357');
  await ok('me', { token: c.token });
  const list = (await ok('staff.list', { token: admin.token })).staff;
  const li = list.find((s) => s.employeeNo === '1003');
  await ok('staff.save', { token: admin.token, staff: { ...li, active: false } });
  assert.equal((await err('me', { token: c.token })).status, 401);
  await ok('logout', { token: admin.token });
  assert.equal((await err('me', { token: admin.token })).status, 401);
  const again = await ok('login', { roleId: 'role-admin', employeeNo: '0001', pin: 'Tr2468' });
  clock.advance(16 * 60 * 60 * 1000 + 1);
  assert.match((await err('me', { token: again.token })).error, /过期/);
});

test('last 综合管理 cannot be removed or demoted, nor deactivate themself', async () => {
  const { ok, err, login } = setup();
  const admin = await login('role-admin', '0001', '0000', 'Tr2468');
  const me = admin.staff;
  assert.match((await err('staff.save', { token: admin.token, staff: { ...me, active: false } })).error, /自己/);
  assert.match((await err('staff.save', { token: admin.token, staff: { ...me, roleId: 'role-manager' } })).error, /自己/);
});

test('HTTP access: CORS preflight, JSON body, base64 body, errors in body', async () => {
  const { store } = setup();
  const main = makeHandler(createApi(store));
  const pre = await main({ httpMethod: 'OPTIONS' });
  assert.equal(pre.statusCode, 204);
  assert.equal(pre.headers['Access-Control-Allow-Origin'], '*');
  const r = await main({ httpMethod: 'POST', body: JSON.stringify({ action: 'ping' }) });
  assert.equal(JSON.parse(r.body).data.ok, true);
  const b64 = await main({ httpMethod: 'POST', isBase64Encoded: true, body: Buffer.from(JSON.stringify({ action: 'roles' })).toString('base64') });
  assert.equal(JSON.parse(b64.body).data.roles.length, 5);
  const bad = JSON.parse((await main({ httpMethod: 'POST', body: JSON.stringify({ action: 'nope' }) })).body);
  assert.equal(bad.ok, false);
  const direct = await main({ action: 'ping' });
  assert.equal(direct.ok, true);
});

test('login tells the device which offline-login records to drop', async () => {
  const { ok, login, clock } = setup();
  const admin = await login('role-admin', '0001', '0000', 'Tr2468');
  await ok('staff.save', { token: admin.token, staff: { employeeNo: '1002', name: '小李', roleId: 'role-cashier' }, pin: '0000' });
  await ok('staff.save', { token: admin.token, staff: { employeeNo: '1003', name: '小王', roleId: 'role-cashier' }, pin: '0000' });
  const li = await login('role-cashier', '1002', '0000', 'Li1357');
  const wang = await login('role-cashier', '1003', '0000', 'Wa1470');
  clock.advance(1000);
  const cachedAt = clock.now();
  const cache = [
    { id: li.staff.id, roleId: 'role-cashier', at: cachedAt },
    { id: wang.staff.id, roleId: 'role-cashier', at: cachedAt },
    { id: admin.staff.id, roleId: 'role-admin', at: cachedAt },
    { id: 'staff-gone', roleId: 'role-cashier', at: cachedAt },
  ];
  clock.advance(1000);
  // 小李 stopped; 小王's PIN reset by 综合管理 (changed after the record was made).
  const list = (await ok('staff.list', { token: admin.token })).staff;
  await ok('staff.save', { token: admin.token, staff: { ...list.find((s) => s.employeeNo === '1002'), active: false } });
  await ok('staff.save', { token: admin.token, staff: list.find((s) => s.employeeNo === '1003'), pin: '0000' });
  const r = await ok('login', { roleId: 'role-admin', employeeNo: '0001', pin: 'Tr2468', offlineCache: cache });
  assert.deepEqual(r.revoked.sort(), [li.staff.id, wang.staff.id, 'staff-gone'].sort());
});

test('audit.list: newest first, names resolved, only for account managers / log viewers', async () => {
  const { ok, err, login, clock } = setup();
  const admin = await login('role-admin', '0001', '0000', 'Tr2468');
  await ok('staff.save', { token: admin.token, staff: { employeeNo: '1003', name: '小李', roleId: 'role-cashier' }, pin: '0000' });
  clock.advance(1000);
  await err('login', { roleId: 'role-admin', employeeNo: '0001', pin: '9999' });
  const { entries } = await ok('audit.list', { token: admin.token, limit: 50 });
  assert.equal(entries[0].action, '验证失败');
  assert.equal(entries[0].who, '综合管理（0001）');
  assert.ok(entries.some((e) => e.action === '新增员工' && e.detail.includes('小李')));
  for (let i = 1; i < entries.length; i++) assert.ok(entries[i - 1].at >= entries[i].at);
  const cashier = await login('role-cashier', '1003', '0000', 'Li1357');
  assert.equal((await err('audit.list', { token: cashier.token })).status, 403);
});

test('passwords: letters, case-sensitive, up to 12; temporary ones from 4', async () => {
  const { ok, err, login } = setup();
  const admin = await login('role-admin', '0001', '0000', 'Tr2468');
  for (const [pw, re] of [['abc12', /6–12/], ['Abcdefgh12345', /6–12/], ['密码abc123', /只能使用/], ['Password', /太简单/], ['qwerty', /太简单/], ['0001', /6–12/]]) {
    assert.match((await err('changePin', { token: admin.token, oldPin: 'Tr2468', newPin: pw })).error, re, pw);
  }
  await ok('changePin', { token: admin.token, oldPin: 'Tr2468', newPin: 'Cafe.Latte9' });
  await err('login', { roleId: 'role-admin', id: '0001', pin: 'cafe.latte9' }); // case-sensitive
  await ok('login', { roleId: 'role-admin', id: '0001', pin: 'Cafe.Latte9' });
  assert.match((await err('staff.save', { token: admin.token, staff: { employeeNo: '1003', name: '小李', roleId: 'role-cashier' }, pin: '12' })).error, /初始密码/);
  await ok('staff.save', { token: admin.token, staff: { employeeNo: '1003', name: '小李', roleId: 'role-cashier' }, pin: 'Tmp1' });
});

test('after logging in, a person adds an account name and email, then logs in with either', async () => {
  const { ok, err, login } = setup();
  const admin = await login('role-admin', '0001', '0000', 'Tr2468');
  await ok('staff.save', { token: admin.token, staff: { employeeNo: '1003', name: '小李', roleId: 'role-cashier' }, pin: '0000' });
  await ok('staff.save', { token: admin.token, staff: { employeeNo: '1004', name: '小王', roleId: 'role-cashier' }, pin: '0000' });
  const li = await login('role-cashier', '1003', '0000', 'Li1357');
  assert.match((await err('account.update', { token: li.token, password: 'wrong', username: 'xiaoli' })).error, /当前密码/);
  assert.match((await err('account.update', { token: li.token, password: 'Li1357', username: '1x' })).error, /账号名/);
  assert.match((await err('account.update', { token: li.token, password: 'Li1357', email: 'not-an-email' })).error, /邮箱/);
  const u = await ok('account.update', { token: li.token, password: 'Li1357', username: 'XiaoLi', email: 'Li@Example.com' });
  assert.equal(u.staff.username, 'xiaoli');
  assert.equal(u.staff.email, 'li@example.com');
  for (const id of ['1003', 'xiaoli', 'XIAOLI', 'li@example.com', ' LI@example.COM ']) {
    const r = await ok('login', { roleId: 'role-cashier', id, pin: 'Li1357' });
    assert.equal(r.staff.employeeNo, '1003', id);
  }
  await err('login', { roleId: 'role-cashier', id: 'xiaoli', pin: 'li1357' });
  // Old clients that send employeeNo still work.
  await ok('login', { roleId: 'role-cashier', employeeNo: '1003', pin: 'Li1357' });
  // Names and emails are unique, and an account name may not equal someone's 工号.
  const wang = await login('role-cashier', '1004', '0000', 'Wa1470');
  assert.match((await err('account.update', { token: wang.token, password: 'Wa1470', username: 'xiaoli' })).error, /已被使用/);
  assert.match((await err('account.update', { token: wang.token, password: 'Wa1470', email: 'li@example.com' })).error, /已被/);
  await ok('staff.save', { token: admin.token, staff: { employeeNo: 'LI01', name: '临时', roleId: 'role-cashier' }, pin: '0000' });
  assert.match((await err('account.update', { token: wang.token, password: 'Wa1470', username: 'li01' })).error, /工号相同/);
  assert.match((await err('staff.save', { token: admin.token, staff: { employeeNo: 'XIAOLI', name: '冲突', roleId: 'role-cashier' }, pin: '0000' })).error, /账号名相同/);
  // Clearing works.
  await ok('account.update', { token: li.token, password: 'Li1357', username: '', email: '' });
  await err('login', { roleId: 'role-cashier', id: 'xiaoli', pin: 'Li1357' });
});

test('综合管理 resets an account: temporary password, unlocked, signed out, must change at login', async () => {
  const { ok, err, login } = setup();
  const admin = await login('role-admin', '0001', '0000', 'Tr2468');
  await ok('staff.save', { token: admin.token, staff: { employeeNo: '1003', name: '小李', roleId: 'role-cashier' }, pin: '0000' });
  const li = await login('role-cashier', '1003', '0000', 'Li1357');
  for (let i = 0; i < 5; i++) await err('login', { roleId: 'role-cashier', id: '1003', pin: 'nope99' });
  assert.equal((await err('login', { roleId: 'role-cashier', id: '1003', pin: 'Li1357' })).status, 423);
  let list = (await ok('staff.list', { token: admin.token })).staff;
  assert.ok(list.find((s) => s.employeeNo === '1003').lockedUntil > 0, 'list shows the lock');
  await ok('staff.unlock', { token: admin.token, id: li.staff.id });
  await ok('login', { roleId: 'role-cashier', id: '1003', pin: 'Li1357' });
  await ok('staff.resetPassword', { token: admin.token, id: li.staff.id, pin: 'Tmp1' });
  assert.equal((await err('me', { token: li.token })).status, 401, 'signed out everywhere');
  await err('login', { roleId: 'role-cashier', id: '1003', pin: 'Li1357' });
  const again = await ok('login', { roleId: 'role-cashier', id: '1003', pin: 'Tmp1' });
  assert.equal(again.staff.mustChangePin, true);
  assert.match((await err('staff.resetPassword', { token: admin.token, id: admin.staff.id, pin: 'Tmp1' })).error, /我的账号/);
  const cashier2 = await login('role-cashier', '1003', 'Tmp1', 'Li2468x');
  assert.equal((await err('staff.resetPassword', { token: cashier2.token, id: admin.staff.id, pin: 'Tmp1' })).status, 403);
});
