import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db';
import { checkPin, roleCan } from './auth';
import type { Perm, Role, Staff } from './types';
import { Modal, PinPad } from './ui/kit';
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
          me={props.staff}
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

function AuthDialog(props: { req: AuthRequest; me: Staff; onDone: (s: Staff | null) => void }) {
  const data = useLiveQuery(async () => {
    const roles = await db.roles.toArray();
    const staff = await db.staff.filter((s) => s.active).toArray();
    return staff.filter((s) => roleCan(roles.find((r) => r.id === s.roleId), props.req.perm));
  }, [props.req.perm]);
  const [who, setWho] = useState<string>('');
  const [pinState, setPin] = useState('');
  const [err, setErr] = useState('');
  const list = data ?? [];
  const selected = list.find((s) => s.id === (who || (list.some((s) => s.id === props.me.id) ? props.me.id : list[0]?.id)));
  const permLabel = PERMS.find((p) => p.key === props.req.perm)?.label;

  const submit = async (value?: string) => {
    const pin = value ?? pinState;
    if (!selected) return;
    if (await checkPin(selected, pin)) props.onDone(selected);
    else {
      setErr('PIN 不正确');
      setPin('');
    }
  };

  return (
    <Modal title={props.req.title} onClose={() => props.onDone(null)} width={420}>
      <p className="muted">需要具有「{permLabel}」权限的人员输入 PIN 授权。</p>
      {list.length === 0 ? (
        <p className="err">没有可授权的人员，请先在「员工与权限」中设置。</p>
      ) : (
        <>
          <div className="chips">
            {list.map((s) => (
              <button key={s.id} className={'chip ' + (selected?.id === s.id ? 'on' : '')}
                onClick={() => { setWho(s.id); setPin(''); setErr(''); }}>
                {s.name}
              </button>
            ))}
          </div>
          <PinPad value={pinState} onChange={(v) => { setPin(v); setErr(''); }} onEnter={submit} />
          {err && <p className="err center">{err}</p>}
        </>
      )}
    </Modal>
  );
}
