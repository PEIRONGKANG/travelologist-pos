import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { audit, db, PERMS } from './db';
import { roleCan } from './auth';
import { cloud, CloudError, isOfflineError, toLocalStaff, type CloudStaff, type LoginResult } from './cloud';
import { offlineAuthorize, rememberOffline } from './offline';
import { CredentialForm } from './ui/credentials';
import type { Perm, Role, Staff } from './types';
import { Modal } from './ui/kit';

interface AuthRequest {
  perm: Perm;
  title: string;
  /** Ask for 工号 + password even when the signed-in user holds the permission. */
  confirm: boolean;
  resolve: (s: Staff | null) => void;
}

interface Session {
  staff: Staff;
  /** Desktop app: keeps local copies of accounts and a local log. The web admin page does not. */
  local: boolean;
  /** Logged in from this device's offline records; cloud features are unavailable. */
  offline: boolean;
  role: Role | undefined;
  roles: Role[];
  can: (p: Perm) => boolean;
  /** Ask someone holding `perm` to authorise with their 工号 + password (checked in the cloud). Resolves to that person, or null. */
  authorize: (perm: Perm, title: string, opts?: { confirm?: boolean }) => Promise<Staff | null>;
  /** Call the cloud with this session's token. An expired session logs out. */
  api: <T = unknown>(action: string, params?: Record<string, unknown>) => Promise<T>;
  /** Reload my account and roles from the cloud (after editing roles). */
  refresh: () => Promise<void>;
  toast: (msg: string, kind?: 'ok' | 'err') => void;
  logout: () => void;
}

const Ctx = createContext<Session | null>(null);
export const useSession = () => {
  const s = useContext(Ctx);
  if (!s) throw new Error('no session');
  return s;
};

export function useStaffNames() {
  return useLiveQuery(async () => new Map((await db.staff.toArray()).map((s) => [s.id, s.name])), [], new Map<string, string>());
}

/** Keep a local copy of cloud accounts (no password) and roles, so names show on orders, receipts and logs offline. */
export async function cacheAccounts(staff: CloudStaff[], roles?: Role[]) {
  await db.staff.bulkPut(staff.map(toLocalStaff));
  if (roles) await db.roles.bulkPut(roles);
}

export function SessionProvider(props: { login: LoginResult; onLogout: () => void; children: ReactNode; local?: boolean }) {
  const local = props.local !== false;
  const token = props.login.token;
  const [role, setRole] = useState<Role>(props.login.role);
  const [roles, setRoles] = useState<Role[]>(props.login.roles);
  const staff = toLocalStaff(props.login.staff);
  const [req, setReq] = useState<AuthRequest | null>(null);
  const [toasts, setToasts] = useState<{ id: number; msg: string; kind: 'ok' | 'err' }[]>([]);
  const tid = useRef(0);

  const can = useCallback((p: Perm) => roleCan(role, p), [role]);

  const toast = useCallback((msg: string, kind: 'ok' | 'err' = 'ok') => {
    const id = ++tid.current;
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'err' ? 5000 : 2600);
  }, []);

  const { onLogout } = props;
  const offline = !!props.login.offline;
  const api = useCallback(async <T,>(action: string, params: Record<string, unknown> = {}) => {
    if (offline) throw new CloudError(0, '离线登录时不能使用云端功能，请联网后退出并重新登录');
    try {
      return await cloud<T>(action, { ...params, token });
    } catch (e) {
      if (e instanceof CloudError && e.status === 401) {
        toast(e.message, 'err');
        onLogout();
      }
      throw e;
    }
  }, [token, toast, onLogout, offline]);

  const refresh = useCallback(async () => {
    const r = await api<{ staff: CloudStaff; role: Role; roles: Role[] }>('me');
    setRole(r.role);
    setRoles(r.roles);
    if (local) await cacheAccounts([r.staff], r.roles);
  }, [api, local]);

  const authorize = useCallback(
    (perm: Perm, title: string, opts?: { confirm?: boolean }) =>
      new Promise<Staff | null>((resolve) => {
        if (roleCan(role, perm) && !opts?.confirm) return resolve(staff);
        setReq({ perm, title, confirm: !!opts?.confirm, resolve });
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [role, staff.id],
  );

  const logout = useCallback(() => {
    if (token) cloud('logout', { token }).catch(() => {});
    if (local) audit(staff.id, '退出', staff.name);
    onLogout();
  }, [token, staff.id, staff.name, onLogout, local]);

  const value: Session = { staff, local, offline, role, roles, can, authorize, api, refresh, toast, logout };

  return (
    <Ctx.Provider value={value}>
      {props.children}
      {req && (
        <AuthDialog
          req={req}
          api={api}
          onDone={(s) => {
            req.resolve(s);
            setReq(null);
          }}
        />
      )}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={'toast ' + t.kind}>{t.msg}</div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

function AuthDialog(props: { req: AuthRequest; api: Session['api']; onDone: (s: Staff | null) => void }) {
  const perm = PERMS.find((p) => p.key === props.req.perm);
  return (
    <Modal title={props.req.title} onClose={() => props.onDone(null)} width={420}>
      <p className="muted">
        {perm?.managerOnly ? '只有项目经理或综合管理可以授权，' : `需要具有「${perm?.label}」权限的人员授权，`}请输入授权人的工号（或账号名、邮箱）和密码。
      </p>
      <CredentialForm
        onSubmit={async (no, pin) => {
          try {
            const r = await props.api<{ staff: CloudStaff }>('verify', { id: no, pin, perm: props.req.perm, purpose: props.req.title });
            await cacheAccounts([r.staff]);
            await rememberOffline(r.staff, pin);
            props.onDone(toLocalStaff(r.staff));
            return null;
          } catch (e) {
            if (!isOfflineError(e)) return (e as Error).message;
            // No network: an authoriser who logged in on this device recently can still authorise.
            const o = await offlineAuthorize(no, pin, props.req.perm, props.req.title);
            if ('error' in o) return o.error;
            await audit(o.staff.id, '离线授权', `${props.req.title} · 云端无法连接`);
            props.onDone(o.staff);
            return null;
          }
        }}
      />
    </Modal>
  );
}
