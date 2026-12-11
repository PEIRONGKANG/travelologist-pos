// Client for the CloudBase function pos-api (HTTP access). Login and staff accounts live in the cloud.
import type { Role, Staff } from './types';

const URL_KEY = 'travelologist.cloudUrl';

export interface CloudStaff {
  id: string;
  employeeNo: string;
  name: string;
  roleId: string;
  active: boolean;
  mustChangePin: boolean;
  /** Optional login names the person added: account name (lower case) and email. */
  username?: string;
  email?: string;
  /** Locked after too many wrong passwords, until this time. */
  lockedUntil?: number;
  createdAt: number;
  updatedAt: number;
}

export class CloudError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function getCloudUrl(): string {
  try { return localStorage.getItem(URL_KEY) ?? ''; } catch { return ''; }
}

export function setCloudUrl(url: string) {
  localStorage.setItem(URL_KEY, url.trim());
}

/** Accepts the HTTP access address as shown in the CloudBase console. */
export function normalizeCloudUrl(raw: string): string {
  const u = raw.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/]+/i.test(u)) throw new Error('请填写完整地址，以 https:// 开头');
  return u;
}

/** POST { action, ...params } and unwrap { ok, data | error }. Network problems become a readable error. */
export async function cloud<T = unknown>(action: string, params: Record<string, unknown> = {}, url = getCloudUrl()): Promise<T> {
  if (!url) throw new CloudError(0, '尚未设置云端地址');
  const body = JSON.stringify({ action, ...params });
  let status: number;
  let text: string;
  if (window.native?.cloudPost) {
    // Desktop app: sent by the main process (no CORS there; the CloudBase gateway sends no CORS headers).
    const r = await window.native.cloudPost(url, body);
    if (r.error || r.status === undefined) throw new CloudError(0, '无法连接云端，请检查网络后重试');
    status = r.status;
    text = r.text ?? '';
  } else {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: ctrl.signal });
      status = res.status;
      text = await res.text();
    } catch {
      throw new CloudError(0, '无法连接云端，请检查网络后重试');
    } finally {
      clearTimeout(timer);
    }
  }
  let json: { ok: boolean; data?: T; status?: number; error?: string };
  try {
    json = JSON.parse(text);
  } catch {
    throw new CloudError(status, `云端返回异常（HTTP ${status}），请检查云端地址`);
  }
  if (!json.ok) throw new CloudError(json.status ?? status, json.error ?? '云端出错');
  return json.data as T;
}

export interface LoginResult {
  token: string;
  expiresAt: number;
  staff: CloudStaff;
  role: Role;
  roles: Role[];
  /** Offline-login records this device should drop (sent back by the cloud). */
  revoked?: string[];
  /** Logged in from this device's offline records because the cloud could not be reached. */
  offline?: boolean;
}

/** A network failure (cloud unreachable / timeout), as opposed to the cloud saying no. */
export const isOfflineError = (e: unknown) => e instanceof CloudError && e.status === 0;

/** The cloud account as the local Staff record used for names in orders, receipts and logs (no password). */
export const toLocalStaff = (s: CloudStaff): Staff => ({
  id: s.id, employeeNo: s.employeeNo, name: s.name, roleId: s.roleId, pinHash: '', active: s.active, createdAt: s.createdAt,
});

export function deviceName() {
  const p = window.native?.platform;
  return p === 'darwin' ? 'Mac' : p === 'win32' ? 'Windows' : navigator.platform || 'browser';
}
