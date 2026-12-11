// Offline login: when the cloud cannot be reached, staff who logged in on this device recently may still log in.
// Only a PBKDF2 hash of the password is kept, and only for staff whose last online login here is within the allowed days.
import { audit, db, getSetting, setSetting } from './db';
import { roleCan } from './auth';
import type { OfflineCred, Perm, Role, Staff } from './types';

const ITERATIONS = 150_000;
const MAX_FAILS = 5;
const LOCK_MS = 5 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
export const DEFAULT_OFFLINE_DAYS = 7;

const hex = (b: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, '0')).join('');

async function derive(pin: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: ITERATIONS }, key, 256);
  return hex(bits);
}

/** Days a device keeps accepting someone's offline login after their last online login here. 0 turns it off. */
export const getOfflineDays = () => getSetting<number>('offlineDays', DEFAULT_OFFLINE_DAYS);
export const setOfflineDays = (d: number) => setSetting('offlineDays', Math.max(0, Math.min(30, Math.round(d))));

/** After a successful online login / authorisation / password change: remember this person for offline use. */
export async function rememberOffline(
  staff: { id: string; employeeNo: string; name: string; roleId: string; username?: string; email?: string }, pin: string,
) {
  if ((await getOfflineDays()) === 0) return;
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  const now = Date.now();
  // 工号 is unique: drop a stale record that held this 工号 for someone else.
  const other = await db.offline.where('employeeNo').equals(staff.employeeNo).first();
  if (other && other.staffId !== staff.id) await db.offline.delete(other.staffId);
  await db.offline.put({
    staffId: staff.id, employeeNo: staff.employeeNo, name: staff.name, roleId: staff.roleId,
    ids: [staff.employeeNo.toUpperCase(), staff.username?.toLowerCase(), staff.email?.toLowerCase()].filter((x): x is string => !!x),
    salt, verifier: await derive(pin, salt), cachedAt: now, lastOnlineAt: now, failCount: 0, lockedUntil: 0,
  });
}

/** What the cloud needs to tell us which records to drop (see the cloud's revokedOffline). */
export async function offlineCacheSummary() {
  return (await db.offline.toArray()).map((c) => ({ id: c.staffId, roleId: c.roleId, at: c.cachedAt }));
}

export async function revokeOffline(ids: string[]) {
  if (ids.length) await db.offline.bulkDelete(ids);
}

export const clearOffline = () => db.offline.clear();

/**
 * Check 工号 / account name / email + password against this device's offline records.
 * `accept` adds the identity / permission rule; `purpose` goes in the log.
 */
export async function verifyOffline(
  rawNo: string, pin: string, accept: (c: OfflineCred, role: Role | undefined) => boolean, purpose: string,
): Promise<{ staff: Staff; role: Role } | { error: string }> {
  const days = await getOfflineDays();
  if (days === 0) return { error: '无法连接云端，本机未开启离线登录' };
  const raw = rawNo.trim();
  const keys = raw.includes('@') ? [raw.toLowerCase()] : [raw.toUpperCase(), raw.toLowerCase()];
  const c = await db.offline.where('ids').anyOf(keys).first();
  const no = c?.employeeNo ?? raw;
  if (!c) return { error: '无法连接云端，且该账号最近没有在本机联网登录过，不能离线登录' };
  const now = Date.now();
  if (now - c.lastOnlineAt > days * DAY) {
    return { error: `无法连接云端，该账号在本机的上次联网登录已超过 ${days} 天，不能离线登录` };
  }
  if (c.lockedUntil > now) return { error: `错误次数过多，请 ${Math.ceil((c.lockedUntil - now) / 60000)} 分钟后再试` };
  if ((await derive(pin, c.salt)) !== c.verifier) {
    const n = c.failCount + 1;
    const locked = n >= MAX_FAILS;
    await db.offline.update(c.staffId, { failCount: locked ? 0 : n, lockedUntil: locked ? now + LOCK_MS : 0 });
    await audit(c.staffId, locked ? '工号锁定' : '验证失败', `离线 · ${purpose}（工号 ${no}）`);
    return { error: locked ? '错误次数过多，该账号锁定 5 分钟' : `账号或密码不正确（还可尝试 ${MAX_FAILS - n} 次）` };
  }
  const role = await db.roles.get(c.roleId);
  if (!role || !accept(c, role)) {
    await audit(c.staffId, '验证失败', `离线 · ${purpose}：身份或权限不符（工号 ${no}）`);
    return { error: '账号或密码不正确，或身份 / 权限不符' };
  }
  if (c.failCount) await db.offline.update(c.staffId, { failCount: 0, lockedUntil: 0 });
  const staff: Staff = { id: c.staffId, employeeNo: c.employeeNo, name: c.name, roleId: c.roleId, pinHash: '', active: true, createdAt: 0 };
  return { staff, role };
}

export const offlineLogin = (roleId: string, no: string, pin: string, roleName: string) =>
  verifyOffline(no, pin, (c) => c.roleId === roleId, `${roleName}登录`);

export const offlineAuthorize = (no: string, pin: string, perm: Perm, purpose: string) =>
  verifyOffline(no, pin, (_c, role) => roleCan(role, perm), purpose);
