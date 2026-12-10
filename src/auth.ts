import type { Perm, Role } from './types';

/** 综合管理 holds every permission; everyone else holds what their role lists. */
export function roleCan(role: Role | undefined, perm: Perm): boolean {
  if (!role) return false;
  if (role.tier === 'admin') return true;
  return role.perms.includes(perm);
}
