import { audit, db, normalizeNo } from '../db';
import { checkPin } from '../auth';
import type { Role, Staff } from '../types';

const MAX_FAILS = 5;
const LOCK_MS = 5 * 60 * 1000;
const fails = new Map<string, { n: number; until: number }>();

/**
 * Check a 工号 + PIN. `accept` decides whether that person may proceed (right role, right permission).
 * After 5 wrong tries the 工号 is locked for 5 minutes. Errors never say which part was wrong.
 */
export async function verifyCredentials(
  rawNo: string,
  pin: string,
  accept: (staff: Staff, role: Role | undefined) => boolean,
  purpose: string,
): Promise<{ staff: Staff } | { error: string }> {
  const no = normalizeNo(rawNo);
  if (!no || !pin) return { error: '请输入工号和 PIN' };
  const f = fails.get(no);
  if (f && f.until > Date.now()) {
    return { error: `错误次数过多，请 ${Math.ceil((f.until - Date.now()) / 60000)} 分钟后再试` };
  }
  const staff = await db.staff.where('employeeNo').equals(no).first();
  const role = staff ? await db.roles.get(staff.roleId) : undefined;
  const pinOk = !!staff && (await checkPin(staff, pin));
  if (pinOk && accept(staff!, role)) {
    fails.delete(no);
    return { staff: staff! };
  }
  // Right PIN but wrong identity / no permission: refuse, but it is not a guessing attempt, so don't count it.
  if (pinOk) {
    await audit(staff!.id, '验证失败', `${purpose}：身份或权限不符（工号 ${no}）`);
    return { error: '工号或 PIN 不正确' };
  }
  // An expired lock starts the count again.
  const n = (f && f.until === 0 ? f.n : 0) + 1;
  const locked = n >= MAX_FAILS;
  fails.set(no, { n: locked ? 0 : n, until: locked ? Date.now() + LOCK_MS : 0 });
  if (staff) await audit(staff.id, locked ? '工号锁定' : '验证失败', `${purpose}（工号 ${no}）`);
  return { error: locked ? '错误次数过多，该工号锁定 5 分钟' : `工号或 PIN 不正确（还可尝试 ${MAX_FAILS - n} 次）` };
}
