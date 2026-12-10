import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db';
import { roleCan } from './auth';
import { verifyCredentials } from './logic/login';
import { CredentialForm } from './ui/credentials';
import type { Perm, Role, Staff } from './types';
import { Modal } from './ui/kit';
import { PERMS } from './db';

interface AuthRequest {
  perm: Perm;
  title: string;
  /** Ask for a PIN even when the signed-in user holds the permission. */
  confirm: boolean;
  resolve: (s: Staff | null) => void;
}

interface Session {
  staff: Staff;
  role: Role | undefined;
  can: (p: Perm) => boolean;
  /** Ask someone holding `perm` to authorise with their PIN. Resolves to that person, or null if cancelled. */
  authorize: (perm: Perm, title: string, opts?: { confirm?: boolean }) => Promise<Staff | null>;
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

export function SessionProvider(props: { staff: Staff; onLogout: () => void; children: ReactNode }) {
  const role = useLiveQuery(() => db.roles.get(props.staff.roleId), [props.staff.roleId]);
  const [req, setReq] = useState<AuthRequest | null>(null);
  const [toasts, setToasts] = useState<{ id: number; msg: string; kind: 'ok' | 'err' }[]>([]);
  const tid = useRef(0);

  const can = useCallback((p: Perm) => roleCan(role, p), [role]);

  const toast = useCallback((msg: string, kind: 'ok' | 'err' = 'ok') => {
    const id = ++tid.current;
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'err' ? 5000 : 2600);
  }, []);

  const authorize = useCallback(
    (perm: Perm, title: string, opts?: { confirm?: boolean }) =>
      new Promise<Staff | null>((resolve) => {
        if (roleCan(role, perm) && !opts?.confirm) return resolve(props.staff);
        setReq({ perm, title, confirm: !!opts?.confirm, resolve });
      }),
    [role, props.staff],
  );

  const value: Session = { staff: props.staff, role, can, authorize, toast, logout: props.onLogout };

  return (
    <Ctx.Provider value={value}>
      {props.children}
      {req && (
        <AuthDialog
          req={req}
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

function AuthDialog(props: { req: AuthRequest; onDone: (s: Staff | null) => void }) {
  const perm = PERMS.find((p) => p.key === props.req.perm);
  return (
    <Modal title={props.req.title} onClose={() => props.onDone(null)} width={420}>
      <p className="muted">
        {perm?.managerOnly ? '只有门店项目经理可以授权，' : `需要具有「${perm?.label}」权限的人员授权，`}请输入授权人的工号和 PIN。
      </p>
      <CredentialForm
        onSubmit={async (no, pin) => {
          const r = await verifyCredentials(no, pin, (_s, role) => roleCan(role, props.req.perm), props.req.title);
          if ('error' in r) return r.error.startsWith('工号或 PIN') ? r.error.replace('工号或 PIN 不正确', '工号或 PIN 不正确，或此人无权授权') : r.error;
          props.onDone(r.staff);
          return null;
        }}
      />
    </Modal>
  );
}
