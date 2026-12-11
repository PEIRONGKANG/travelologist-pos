// Travelologist POS cloud API: staff accounts, roles and login, verified in the cloud.
// Storage is injected (see store-cloudbase.js / the in-memory store in tests), so the rules here run anywhere.
'use strict';
const crypto = require('crypto');

const VERSION = '1';
const SESSION_MS = 16 * 60 * 60 * 1000; // one long shift
const MAX_FAILS = 5;
const LOCK_MS = 5 * 60 * 1000;

const C = { staff: 'pos_staff', roles: 'pos_roles', sessions: 'pos_sessions', audit: 'pos_audit' };

const ALL_PERMS = [
  'pos.sell', 'order.view', 'order.refund', 'order.comp', 'member.manage', 'card.sell', 'card.refund',
  'discount.manage', 'menu.manage', 'inventory.manage', 'cost.view', 'report.view', 'staff.manage',
  'settings.manage', 'audit.view',
];
/** Permissions only the 综合管理 / 项目经理 tiers may hold. */
const MANAGER_PERMS = ['order.comp', 'discount.manage', 'staff.manage', 'settings.manage'];
const TIER_RANK = { admin: 3, manager: 2, staff: 1 };

const DEFAULT_ROLES = [
  { _id: 'role-admin', name: '综合管理', tier: 'admin', sort: 0, perms: ALL_PERMS },
  { _id: 'role-manager', name: '项目经理', tier: 'manager', sort: 1,
    perms: ALL_PERMS.filter((p) => p !== 'staff.manage' && p !== 'settings.manage') },
  { _id: 'role-lead', name: '店长', tier: 'staff', sort: 2,
    perms: ['pos.sell', 'order.view', 'order.refund', 'member.manage', 'card.sell', 'card.refund',
      'menu.manage', 'inventory.manage', 'cost.view', 'report.view', 'audit.view'] },
  { _id: 'role-cashier', name: '收银员', tier: 'staff', sort: 3, perms: ['pos.sell', 'order.view', 'member.manage', 'card.sell'] },
  { _id: 'role-bar', name: '吧台', tier: 'staff', sort: 4, perms: ['order.view'] },
];
const INITIAL_ADMIN = { employeeNo: '0001', pin: '0000', name: '综合管理' };

class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new ApiError(status, message); };

const normNo = (no) => String(no ?? '').trim().toUpperCase();
const NO_RE = /^[A-Z0-9]{2,10}$/;
// Passwords: letters (case-sensitive), digits and common symbols, at most 12 characters.
// One a person chooses: 6–12 and not trivially guessable. A temporary one set by 综合管理: 4–12.
const PW_CHARS = /^[A-Za-z0-9!@#$%^&*._-]+$/;
const PW_MIN = 6;
const PW_MAX = 12;
const TEMP_MIN = 4;
const COMMON_PW = ['password', 'passw0rd', 'qwerty', 'qwerty123', 'abc123', 'abcdef', 'abcd1234', 'admin', 'admin123',
  'iloveyou', '111111', '123123', '123456', '1234567', '12345678', '666666', '888888', '88888888', '000000', 'a123456'];
const SEQS = ['0123456789', '9876543210', 'abcdefghijklmnopqrstuvwxyz', 'zyxwvutsrqponmlkjihgfedcba', 'qwertyuiop', 'asdfghjkl'];
function passwordProblem(pw, { temp = false, staff } = {}) {
  const p = String(pw ?? '');
  const min = temp ? TEMP_MIN : PW_MIN;
  if (p.length < min || p.length > PW_MAX) return `密码须为 ${min}–${PW_MAX} 位`;
  if (!PW_CHARS.test(p)) return '密码只能使用大小写字母、数字和 !@#$%^&*._- 这些符号';
  if (temp) return null;
  const low = p.toLowerCase();
  if (/^(.)\1+$/.test(p) || SEQS.some((q) => q.includes(low)) || COMMON_PW.includes(low)) return '密码太简单，请不要用重复、连续或常见的密码';
  if (staff && [staff.employeeNo, staff.username, staff.email].some((x) => x && String(x).toLowerCase() === low)) return '密码不能与工号、账号名或邮箱相同';
  return null;
}
// Optional login names a person can add after logging in.
const USER_RE = /^[a-z][a-z0-9._-]{2,19}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function hashPin(pin, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(String(pin), salt, 32).toString('hex') };
}
function pinMatches(staff, pin) {
  if (!staff.pinHash || !staff.pinSalt) return false;
  const h = Buffer.from(hashPin(pin, staff.pinSalt).hash, 'hex');
  const want = Buffer.from(staff.pinHash, 'hex');
  return h.length === want.length && crypto.timingSafeEqual(h, want);
}

const roleCan = (role, perm) => !!role && (role.tier === 'admin' || (role.perms || []).includes(perm));
const publicStaff = (s) => ({
  id: s._id, employeeNo: s.employeeNo, name: s.name, roleId: s.roleId, active: s.active,
  username: s.username || '', email: s.email || '', lockedUntil: s.lockedUntil || 0,
  mustChangePin: !!s.mustChangePin, createdAt: s.createdAt, updatedAt: s.updatedAt,
});
const publicRole = (r) => ({ id: r._id, name: r.name, tier: r.tier, perms: r.perms, sort: r.sort });

function createApi(store, now = () => Date.now()) {
  let seeded = false;

  async function seed() {
    if (seeded) return;
    if ((await store.count(C.roles, {})) === 0) {
      for (const r of DEFAULT_ROLES) await store.put(C.roles, r._id, { ...r });
    }
    if ((await store.count(C.staff, {})) === 0) {
      const { salt, hash } = hashPin(INITIAL_ADMIN.pin);
      await store.put(C.staff, 'staff-admin', {
        employeeNo: INITIAL_ADMIN.employeeNo, name: INITIAL_ADMIN.name, roleId: 'role-admin',
        pinHash: hash, pinSalt: salt, pinChangedAt: now(), active: true, mustChangePin: true, failCount: 0, lockedUntil: 0,
        createdAt: now(), updatedAt: now(),
      });
      await log('', '初始化', `创建综合管理账号 ${INITIAL_ADMIN.employeeNo}`);
    }
    seeded = true;
  }

  async function log(staffId, action, detail, extra = {}) {
    await store.add(C.audit, { at: now(), staffId, action, detail, ...extra });
  }

  async function roleOf(staff) {
    return staff ? store.get(C.roles, staff.roleId) : null;
  }

  async function allRoles() {
    return (await store.find(C.roles, {}, 100)).sort((a, b) => (a.sort ?? 99) - (b.sort ?? 99));
  }

  async function findByNo(no) {
    return (await store.find(C.staff, { employeeNo: no }, 1))[0] || null;
  }

  /** A person logs in with their 工号, the account name they chose, or their email. */
  async function findByIdentifier(raw) {
    const s = String(raw ?? '').trim();
    if (!s) return null;
    if (s.includes('@')) return (await store.find(C.staff, { email: s.toLowerCase() }, 1))[0] || null;
    return (await findByNo(s.toUpperCase())) || (await store.find(C.staff, { usernameLower: s.toLowerCase() }, 1))[0] || null;
  }

  /** 工号, account names and emails must all point to one person; account names may not look like someone's 工号. */
  async function checkIdentifiers(id, { employeeNo, username, email }) {
    if (employeeNo) {
      const t = await findByNo(employeeNo);
      if (t && t._id !== id) fail(409, `工号 ${employeeNo} 已分配给 ${t.name}`);
      const u = (await store.find(C.staff, { usernameLower: employeeNo.toLowerCase() }, 1))[0];
      if (u && u._id !== id) fail(409, `工号 ${employeeNo} 与 ${u.name} 的账号名相同，请换一个`);
    }
    if (username) {
      if (!USER_RE.test(username)) fail(400, '账号名为 3–20 位，以字母开头，可用小写字母、数字和 . _ -');
      const u = (await store.find(C.staff, { usernameLower: username }, 1))[0];
      if (u && u._id !== id) fail(409, '该账号名已被使用');
      const n = await findByNo(username.toUpperCase());
      if (n && n._id !== id) fail(409, '该账号名与某位员工的工号相同，请换一个');
    }
    if (email) {
      if (!EMAIL_RE.test(email) || email.length > 100) fail(400, '邮箱格式不正确');
      const e = (await store.find(C.staff, { email }, 1))[0];
      if (e && e._id !== id) fail(409, '该邮箱已被其他账号使用');
    }
  }

  async function endSessions(staffId) {
    for (const x of await store.find(C.sessions, { staffId }, 200)) await store.remove(C.sessions, x._id);
  }

  /** Wrong-PIN bookkeeping with lockout. Returns the error to show. */
  async function wrongPin(staff, no, purpose) {
    if (!staff) return '账号或密码不正确';
    const n = (staff.failCount || 0) + 1;
    const locked = n >= MAX_FAILS;
    await store.update(C.staff, staff._id, { failCount: locked ? 0 : n, lockedUntil: locked ? now() + LOCK_MS : 0 });
    await log(staff._id, locked ? '工号锁定' : '验证失败', `${purpose}（工号 ${no}）`);
    return locked ? '错误次数过多，该账号锁定 5 分钟' : `账号或密码不正确（还可尝试 ${MAX_FAILS - n} 次）`;
  }

  /** 工号 + PIN check shared by login and authorisation. `accept` adds the identity / permission rule. */
  async function checkCredentials(rawId, pin, accept, purpose) {
    const no = String(rawId ?? '').trim();
    if (!no || !pin) fail(400, '请输入工号（或账号名、邮箱）和密码');
    const staff = await findByIdentifier(no);
    if (staff && staff.lockedUntil > now()) {
      fail(423, `错误次数过多，请 ${Math.ceil((staff.lockedUntil - now()) / 60000)} 分钟后再试`);
    }
    if (!staff || !staff.active || !pinMatches(staff, String(pin))) fail(401, await wrongPin(staff && staff.active ? staff : null, no, purpose));
    const role = await roleOf(staff);
    if (!accept(staff, role)) {
      // Right PIN, wrong identity or no permission: refused, but not counted as a guess.
      await log(staff._id, '验证失败', `${purpose}：身份或权限不符（工号 ${no}）`);
      fail(403, '账号或密码不正确，或身份 / 权限不符');
    }
    if (staff.failCount) await store.update(C.staff, staff._id, { failCount: 0, lockedUntil: 0 });
    return { staff, role };
  }

  async function session(token) {
    if (!token) fail(401, '请先登录');
    const s = await store.get(C.sessions, sha256(String(token)));
    if (!s || s.expiresAt < now()) fail(401, '登录已过期，请重新登录');
    const staff = await store.get(C.staff, s.staffId);
    if (!staff || !staff.active) fail(401, '账号已停用');
    const role = await roleOf(staff);
    return { staff, role, sessionId: sha256(String(token)) };
  }

  async function requirePerm(token, perm) {
    const s = await session(token);
    if (s.staff.mustChangePin) fail(403, '请先修改初始密码');
    if (!roleCan(s.role, perm)) fail(403, '没有权限');
    return s;
  }

  function checkNewPassword(pw, staff) {
    const problem = passwordProblem(pw, { staff });
    if (problem) fail(400, problem);
  }

  /** May `actor` (with role `actorRole`) create / edit someone in `targetRole`? */
  function canManage(actorRole, targetRole) {
    if (!actorRole || !targetRole) return false;
    if (actorRole.tier === 'admin') return true;
    return TIER_RANK[actorRole.tier] > TIER_RANK[targetRole.tier];
  }

  /**
   * The device keeps offline-login records for staff who logged in there. Tell it which to drop:
   * accounts gone, stopped, moved to another identity, or whose PIN changed since the record was made.
   */
  async function revokedOffline(cache) {
    if (!Array.isArray(cache)) return [];
    const out = [];
    for (const c of cache.slice(0, 200)) {
      if (!c || typeof c.id !== 'string') continue;
      const s = await store.get(C.staff, c.id);
      const at = Number(c.at || 0);
      if (!s || !s.active || s.roleId !== c.roleId || (s.pinChangedAt || 0) > at || (s.idsChangedAt || 0) > at) out.push(c.id);
    }
    return out;
  }

  const actions = {
    async ping() {
      await seed();
      return { ok: true, version: VERSION, time: now() };
    },

    /** Identities for the login screen. */
    async roles() {
      await seed();
      return { roles: (await allRoles()).map(publicRole) };
    },

    async login({ roleId, id, employeeNo, pin, device, offlineCache }) {
      await seed();
      const role = await store.get(C.roles, roleId);
      if (!role) fail(400, '请选择身份');
      const { staff } = await checkCredentials(id ?? employeeNo, pin, (s) => s.roleId === roleId, `${role.name}登录`);
      const token = crypto.randomBytes(32).toString('hex');
      const expiresAt = now() + SESSION_MS;
      await store.put(C.sessions, sha256(token), { staffId: staff._id, createdAt: now(), expiresAt, device: String(device || '').slice(0, 60) });
      await log(staff._id, '登录', `${staff.name}（${role.name}，工号 ${staff.employeeNo}）`, { device: String(device || '').slice(0, 60) });
      return {
        token, expiresAt, staff: publicStaff(staff), role: publicRole(role), roles: (await allRoles()).map(publicRole),
        revoked: await revokedOffline(offlineCache),
      };
    },

    async logout({ token }) {
      try {
        const s = await session(token);
        await store.remove(C.sessions, s.sessionId);
        await log(s.staff._id, '退出', s.staff.name);
      } catch { /* already gone */ }
      return { ok: true };
    },

    async me({ token }) {
      const { staff, role } = await session(token);
      return { staff: publicStaff(staff), role: publicRole(role), roles: (await allRoles()).map(publicRole) };
    },

    async changePin({ token, oldPin, newPin }) {
      const { staff } = await session(token);
      if (!pinMatches(staff, String(oldPin || ''))) fail(400, '原密码不正确');
      checkNewPassword(newPin, staff);
      if (String(newPin) === String(oldPin)) fail(400, '新密码不能与原密码相同');
      const { salt, hash } = hashPin(String(newPin));
      await store.update(C.staff, staff._id, { pinHash: hash, pinSalt: salt, pinChangedAt: now(), mustChangePin: false, updatedAt: now() });
      await log(staff._id, '修改密码', staff.name);
      return { ok: true };
    },

    /** Someone at the till asks a holder of `perm` to authorise an action with their own 工号 + PIN. */
    async verify({ token, id, employeeNo, pin, perm, purpose }) {
      const s = await session(token);
      if (!ALL_PERMS.includes(perm)) fail(400, '未知权限');
      const { staff, role } = await checkCredentials(id ?? employeeNo, pin,
        (st, r) => !st.mustChangePin && roleCan(r, perm), String(purpose || '授权').slice(0, 60));
      await log(staff._id, '授权', `${String(purpose || '').slice(0, 60)}（操作人 ${s.staff.name}）`, { requestedBy: s.staff._id });
      return { staff: publicStaff(staff), role: publicRole(role) };
    },

    async 'staff.list'({ token }) {
      await requirePerm(token, 'staff.manage');
      const staff = await store.find(C.staff, {}, 1000);
      return { staff: staff.map(publicStaff).sort((a, b) => a.employeeNo.localeCompare(b.employeeNo, 'en', { numeric: true })) };
    },

    /** Create or edit an account. A new account (or a password reset) must change its password at first login. */
    async 'staff.save'({ token, staff: input, pin }) {
      const me = await requirePerm(token, 'staff.manage');
      if (!input) fail(400, '缺少员工信息');
      const no = normNo(input.employeeNo);
      if (!NO_RE.test(no)) fail(400, '工号为 2–10 位字母或数字');
      const name = String(input.name || '').trim().slice(0, 30);
      if (!name) fail(400, '请填写姓名');
      const role = await store.get(C.roles, input.roleId);
      if (!role) fail(400, '请选择身份');
      if (!canManage(me.role, role)) fail(403, `无权设置「${role.name}」账号`);
      // Account name / email are optional; '' clears them. Leaving them out keeps what is stored.
      const username = input.username === undefined ? undefined : String(input.username || '').trim().toLowerCase();
      const email = input.email === undefined ? undefined : String(input.email || '').trim().toLowerCase();
      await checkIdentifiers(input.id, { employeeNo: no, username, email });

      const old = input.id ? await store.get(C.staff, input.id) : null;
      if (input.id && !old) fail(404, '员工不存在');
      if (old) {
        if (!canManage(me.role, await roleOf(old))) fail(403, '无权修改该账号');
        if (old._id === me.staff._id && (input.active === false || input.roleId !== old.roleId)) fail(400, '不能停用或更改自己的身份');
        if (old.roleId === 'role-admin' && (input.roleId !== 'role-admin' || input.active === false)) {
          const admins = (await store.find(C.staff, { roleId: 'role-admin', active: true }, 100)).filter((s) => s._id !== old._id);
          if (!admins.length) fail(400, '至少需要保留一个在职的综合管理账号');
        }
      } else if (!pin) fail(400, '请为新员工设置初始密码');
      if (pin != null && pin !== '') {
        const problem = passwordProblem(pin, { temp: true });
        if (problem) fail(400, `初始密码：${problem}`);
      }

      const id = old ? old._id : 'staff-' + crypto.randomBytes(8).toString('hex');
      const doc = {
        ...(old || { createdAt: now(), failCount: 0, lockedUntil: 0 }),
        employeeNo: no, name, roleId: role._id, active: input.active !== false, updatedAt: now(),
      };
      delete doc._id;
      if (username !== undefined && username !== (old?.username || '')) Object.assign(doc, { username, usernameLower: username, idsChangedAt: now() });
      if (email !== undefined && email !== (old?.email || '')) Object.assign(doc, { email, idsChangedAt: now() });
      if (pin) {
        const { salt, hash } = hashPin(String(pin));
        Object.assign(doc, { pinHash: hash, pinSalt: salt, pinChangedAt: now(), mustChangePin: true, failCount: 0, lockedUntil: 0 });
      }
      await store.put(C.staff, id, doc);
      if (!doc.active || (pin && old)) await endSessions(id);
      const what = old ? '修改员工' : '新增员工';
      await log(me.staff._id, what, `${name}（${role.name}，工号 ${no}）${pin && old ? '，重置密码' : ''}${doc.active ? '' : '，停用'}`);
      return { staff: publicStaff({ _id: id, ...doc }) };
    },

    /**
     * 重置账号: a temporary password the person must change at next login; also unlocks and signs them out.
     */
    async 'staff.resetPassword'({ token, id, pin }) {
      const me = await requirePerm(token, 'staff.manage');
      const st = await store.get(C.staff, id);
      if (!st) fail(404, '员工不存在');
      if (st._id === me.staff._id) fail(400, '自己的密码请在「我的账号」里修改');
      if (!canManage(me.role, await roleOf(st))) fail(403, '无权重置该账号');
      const problem = passwordProblem(pin, { temp: true });
      if (problem) fail(400, `临时密码：${problem}`);
      const { salt, hash } = hashPin(String(pin));
      await store.update(C.staff, id, {
        pinHash: hash, pinSalt: salt, pinChangedAt: now(), mustChangePin: true, failCount: 0, lockedUntil: 0, updatedAt: now(),
      });
      await endSessions(id);
      await log(me.staff._id, '重置密码', `${st.name}（工号 ${st.employeeNo}），需在下次登录时修改`);
      return { ok: true };
    },

    async 'staff.unlock'({ token, id }) {
      const me = await requirePerm(token, 'staff.manage');
      const st = await store.get(C.staff, id);
      if (!st) fail(404, '员工不存在');
      if (!canManage(me.role, await roleOf(st))) fail(403, '无权操作该账号');
      await store.update(C.staff, id, { failCount: 0, lockedUntil: 0 });
      await log(me.staff._id, '解除锁定', `${st.name}（工号 ${st.employeeNo}）`);
      return { ok: true };
    },

    /** After logging in, a person may add an account name and / or email to log in with. Needs their password. */
    async 'account.update'({ token, password, username, email }) {
      const me = await session(token);
      if (me.staff.mustChangePin) fail(403, '请先修改初始密码');
      if (!pinMatches(me.staff, String(password || ''))) fail(400, '当前密码不正确');
      const u = String(username || '').trim().toLowerCase();
      const e = String(email || '').trim().toLowerCase();
      await checkIdentifiers(me.staff._id, { username: u, email: e });
      const patch = { updatedAt: now() };
      if (u !== (me.staff.username || '')) Object.assign(patch, { username: u, usernameLower: u, idsChangedAt: now() });
      if (e !== (me.staff.email || '')) Object.assign(patch, { email: e, idsChangedAt: now() });
      await store.update(C.staff, me.staff._id, patch);
      await log(me.staff._id, '修改登录方式', `账号名：${u || '无'}；邮箱：${e || '无'}`);
      return { staff: publicStaff({ ...me.staff, ...patch }) };
    },

    /** Cloud log of logins, authorisations and account changes, newest first. */
    async 'audit.list'({ token, limit }) {
      const me = await session(token);
      if (me.staff.mustChangePin) fail(403, '请先修改初始密码');
      if (!roleCan(me.role, 'staff.manage') && !roleCan(me.role, 'audit.view')) fail(403, '没有权限');
      const n = Math.max(1, Math.min(500, Number(limit) || 200));
      const rows = await store.recent(C.audit, 'at', n);
      const names = new Map((await store.find(C.staff, {}, 1000)).map((s) => [s._id, `${s.name}（${s.employeeNo}）`]));
      return {
        entries: rows.map((r) => ({
          at: r.at, action: r.action, detail: r.detail, device: r.device || '',
          who: r.staffId ? names.get(r.staffId) || r.staffId : '系统',
          requestedBy: r.requestedBy ? names.get(r.requestedBy) || r.requestedBy : '',
        })),
      };
    },

    async 'roles.save'({ token, role: input }) {
      const me = await requirePerm(token, 'staff.manage');
      if (!input || !String(input.name || '').trim()) fail(400, '请填写身份名称');
      const old = input.id ? await store.get(C.roles, input.id) : null;
      if (old && old.tier === 'admin') fail(400, '综合管理的权限不能修改');
      const tier = old ? old.tier : 'staff';
      if (!canManage(me.role, { tier })) fail(403, '无权修改该身份');
      const perms = [...new Set((input.perms || []).filter((p) => ALL_PERMS.includes(p)))]
        .filter((p) => tier !== 'staff' || !MANAGER_PERMS.includes(p));
      const id = old ? old._id : 'role-' + crypto.randomBytes(6).toString('hex');
      const doc = { name: String(input.name).trim().slice(0, 20), tier, perms, sort: old ? old.sort : 10 + (await store.count(C.roles, {})) };
      await store.put(C.roles, id, doc);
      await log(me.staff._id, old ? '修改身份权限' : '新增身份', `${doc.name}：${perms.length} 项权限`);
      return { role: publicRole({ _id: id, ...doc }) };
    },

    async 'roles.delete'({ token, roleId }) {
      const me = await requirePerm(token, 'staff.manage');
      const role = await store.get(C.roles, roleId);
      if (!role) fail(404, '身份不存在');
      if (role.tier !== 'staff') fail(400, '综合管理和项目经理身份不能删除');
      if (!canManage(me.role, role)) fail(403, '无权删除该身份');
      if ((await store.count(C.staff, { roleId })) > 0) fail(400, '还有员工使用该身份，不能删除');
      await store.remove(C.roles, roleId);
      await log(me.staff._id, '删除身份', role.name);
      return { ok: true };
    },
  };

  /** One request: { action, ...params } → { ok: true, data } or { ok: false, status, error }. */
  return async function handle(req) {
    try {
      const fn = actions[req && req.action];
      if (!fn) fail(404, '未知操作');
      return { ok: true, data: await fn(req) };
    } catch (e) {
      if (e instanceof ApiError) return { ok: false, status: e.status, error: e.message };
      console.error(e);
      // A short code helps diagnose (e.g. a database not enabled); no request data is echoed.
      let code = String((e && (e.code || e.name)) || '').slice(0, 60);
      if (/MISSING_CREDENTIALS|secretId or secretKey|getCredential/i.test(`${code} ${e && e.message}`)) {
        code = '云函数缺少 CLOUDBASE_APIKEY，请在云函数配置中开启 API Key';
      }
      const msg = String((e && e.message) || e).replace(/\s+/g, ' ').slice(0, 120);
      return { ok: false, status: 500, error: `云端出错，请稍后再试（${code}${code && msg ? '：' : ''}${msg}）` };
    }
  };
}

module.exports = { createApi, ALL_PERMS, MANAGER_PERMS, DEFAULT_ROLES, INITIAL_ADMIN, C };
