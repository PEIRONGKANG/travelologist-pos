import type { Perm, Role, Staff } from './types';

const SALT = 'travelologist-pos:v1:';

export async function hashPin(pin: string): Promise<string> {
  const data = new TextEncoder().encode(SALT + pin);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function checkPin(staff: Staff, pin: string) {
  return staff.active && staff.pinHash === (await hashPin(pin));
}

export function roleCan(role: Role | undefined, perm: Perm): boolean {
  if (!role) return false;
  if (role.isManager) return true;
  return role.perms.includes(perm);
}
