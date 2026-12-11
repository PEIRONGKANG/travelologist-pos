// Web page for managing POS accounts online, e.g. at https://www.travelologist.cloud/pos-admin/.
// Talks to the same cloud function as the desktop app; keeps nothing in the browser beyond the cloud address.
import { useCallback, useEffect, useRef, useState } from 'react';
import { cloud, getCloudUrl, normalizeCloudUrl, setCloudUrl, type LoginResult } from '../cloud';
import { roleCan } from '../auth';
import { SessionProvider, useSession } from '../session';
import { CredentialForm, PasswordInput } from '../ui/credentials';
import { passwordProblem, PASSWORD_HINT } from '../password';
import { Empty, Tabs } from '../ui/kit';
import { RoleMatrix, StaffList } from '../pages/Staff';
import { AccountDialog } from '../pages/Settings';
import type { Role } from '../types';
import { fmtTime } from '../util';

/** Same-site address by default: the website forwards /pos-api to CloudBase (no cross-origin problem). */
const defaultApi = () => new URL('/pos-api', location.origin).toString();
const IDLE_MS = 15 * 60 * 1000;

const canAdmin = (r?: Role) => roleCan(r, 'staff.manage') || roleCan(r, 'audit.view');

export function AdminApp() {
  // Set the default address before the first render: the login screen loads identities right away.
  useState(() => {
    if (!getCloudUrl()) setCloudUrl(defaultApi());
  });
  const [login, setLogin] = useState<LoginResult | null>(null);
  if (!login) return <AdminLogin onLogin={setLogin} />;
  return (
    <SessionProvider login={login} onLogout={() => setLogin(null)} local={false}>
      <AdminShell />
    </SessionProvider>
  );
}

function Brand() {
  return (
    <div className="admin-brand">
      <svg viewBox="0 0 64 64" aria-hidden="true" className="logo">
        <circle cx="32" cy="32" r="30" fill="none" stroke="currentColor" strokeWidth="3" />
        <path d="M18 26h26v10a10 10 0 0 1-10 10h-6a10 10 0 0 1-10-10z" fill="currentColor" />
        <path d="M44 29h3a4 4 0 0 1 0 8h-3" fill="none" stroke="currentColor" strokeWidth="3" />
      </svg>
      <div><b>Travelologist</b><small>收银账号管理</small></div>
    </div>
  );
}

function AdminLogin(props: { onLogin: (r: LoginResult) => void }) {
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [err, setErr] = useState('');
  const [role, setRole] = useState<Role | null>(null);
  const [pending, setPending] = useState<{ login: LoginResult; pin: string } | null>(null);
  const [showUrl, setShowUrl] = useState(false);
  const [url, setUrl] = useState(getCloudUrl() || defaultApi());

  const load = useCallback(async () => {
    setErr('');
    setRoles(null);
    try {
      const r = await cloud<{ roles: Role[] }>('roles');
      // Only identities that can manage accounts or read the log are offered here.
      setRoles(r.roles.filter(canAdmin));
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const finish = async (r: LoginResult) => {
    if (!canAdmin(r.role)) {
      await cloud('logout', { token: r.token }).catch(() => {});
      return '此账号没有账号管理权限';
    }
    props.onLogin(r);
    return null;
  };

  if (pending) {
    return (
      <div className="admin-login">
        <div className="admin-card">
          <Brand />
          <ChangeInitialPin login={pending.login} oldPin={pending.pin}
            onDone={async () => { const m = await finish({ ...pending.login, staff: { ...pending.login.staff, mustChangePin: false } }); if (m) { setErr(m); setPending(null); } }}
            onCancel={() => { cloud('logout', { token: pending.login.token }).catch(() => {}); setPending(null); }} />
        </div>
      </div>
    );
  }

  return (
    <div className="admin-login">
      <div className="admin-card">
        <Brand />
        {!role ? (
          <>
            <h2>请选择身份</h2>
            {err && <div className="hint-box"><p>{err}</p><button className="ghost sm" onClick={load}>重试</button></div>}
            {!roles && !err && <p className="muted">正在连接云端…</p>}
            {roles && (
              <div className="staff-grid">
                {roles.map((r) => (
                  <button key={r.id} onClick={() => setRole(r)}>
                    <span className={'avatar ' + (r.tier ?? '')}>{r.name.slice(0, 1)}</span>
                    {r.name}
                  </button>
                ))}
              </div>
            )}
            {roles && !roles.length && <p className="muted">没有可以管理账号的身份。</p>}
          </>
        ) : (
          <>
            <button className="link back" onClick={() => { setRole(null); setErr(''); }}>← 重新选择身份</button>
            <h2>{role.name}登录</h2>
            {err && <p className="err">{err}</p>}
            <CredentialForm
              key={role.id}
              onSubmit={async (no, pin) => {
                try {
                  const r = await cloud<LoginResult>('login', { roleId: role.id, id: no, pin, device: '网页管理端' });
                  if (r.staff.mustChangePin) { setPending({ login: r, pin }); return null; }
                  return await finish(r);
                } catch (e) {
                  return (e as Error).message;
                }
              }}
            />
          </>
        )}
        <div className="admin-foot">
          <a className="link sm" href="/ops/">← 返回综合运营</a>
          <button className="link sm" onClick={() => setShowUrl(!showUrl)}>云端地址</button>
          {showUrl && (
            <div className="toolbar">
              <input spellCheck={false} value={url} onChange={(e) => setUrl(e.target.value)} />
              <button className="ghost sm" onClick={() => {
                try { setCloudUrl(normalizeCloudUrl(url)); load(); } catch (e) { setErr((e as Error).message); }
              }}>保存</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ChangeInitialPin(props: { login: LoginResult; oldPin: string; onDone: () => void; onCancel: () => void }) {
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = passwordProblem(pin, { avoid: [props.login.staff.employeeNo, props.login.staff.username, props.login.staff.email] });
    if (problem) return setErr(problem);
    if (pin !== pin2) return setErr('两次输入的新密码不一致');
    setBusy(true);
    try {
      await cloud('changePin', { token: props.login.token, oldPin: props.oldPin, newPin: pin });
      props.onDone();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={save}>
      <h2>{props.login.staff.name}，请先修改初始密码</h2>
      <p className="muted">工号 {props.login.staff.employeeNo} 还在使用初始密码。新密码：{PASSWORD_HINT}。</p>
      <label className="field"><span>新密码</span><PasswordInput value={pin} onChange={setPin} autoFocus /></label>
      <label className="field"><span>再次输入新密码</span><PasswordInput value={pin2} onChange={setPin2} /></label>
      {err && <p className="err">{err}</p>}
      <div className="btn-row">
        <button className="primary" type="submit" disabled={busy}>修改并进入</button>
        <button className="link" type="button" onClick={props.onCancel}>返回</button>
      </div>
    </form>
  );
}

type Tab = 'staff' | 'roles' | 'log';

function AdminShell() {
  const { staff, role, can, logout, toast } = useSession();
  const tabs: { key: Tab; label: string }[] = [
    ...(can('staff.manage') ? [{ key: 'staff' as const, label: '员工账号' }, { key: 'roles' as const, label: '身份权限' }] : []),
    { key: 'log', label: '登录记录' },
  ];
  const [tab, setTab] = useState<Tab>(tabs[0].key);
  const [pinOpen, setPinOpen] = useState(false);

  // Sign out after 15 minutes without activity: this page is reachable from the internet.
  const last = useRef(Date.now());
  useEffect(() => {
    const touch = () => { last.current = Date.now(); };
    const evs = ['pointerdown', 'keydown', 'scroll'] as const;
    evs.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const t = setInterval(() => {
      if (Date.now() - last.current > IDLE_MS) { toast('长时间未操作，已自动退出', 'err'); logout(); }
    }, 30000);
    return () => { clearInterval(t); evs.forEach((e) => window.removeEventListener(e, touch)); };
  }, [logout, toast]);

  return (
    <div className="admin-root">
      <header className="admin-top">
        <Brand />
        <Tabs value={tab} onChange={setTab} items={tabs} />
        <div className="admin-user">
          <span><b>{staff.name}</b> <small>{role?.name} · 工号 {staff.employeeNo}</small></span>
          <button className="ghost sm" onClick={() => setPinOpen(true)}>我的账号</button>
          <button className="ghost sm" onClick={logout}>退出</button>
        </div>
      </header>
      <main className="admin-main">
        {tab === 'staff' && <StaffList />}
        {tab === 'roles' && <RoleMatrix />}
        {tab === 'log' && <CloudLog />}
      </main>
      {pinOpen && <AccountDialog onClose={() => setPinOpen(false)} />}
    </div>
  );
}

interface LogEntry { at: number; action: string; detail: string; who: string; device: string; requestedBy: string }

const SENSITIVE = /失败|锁定|授权|新增员工|修改员工|身份|初始化/;

function CloudLog() {
  const { api } = useSession();
  const [rows, setRows] = useState<LogEntry[] | null>(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [onlyAlerts, setOnlyAlerts] = useState(false);
  const load = useCallback(async () => {
    setErr('');
    try { setRows((await api<{ entries: LogEntry[] }>('audit.list', { limit: 300 })).entries); }
    catch (e) { setErr((e as Error).message); }
  }, [api]);
  useEffect(() => { load(); }, [load]);
  const shown = (rows ?? []).filter((r) =>
    (!onlyAlerts || /失败|锁定/.test(r.action)) && (!q || `${r.who} ${r.action} ${r.detail} ${r.device}`.includes(q.trim())));
  return (
    <div className="panel">
      <div className="toolbar">
        <input className="search" placeholder="搜索姓名、工号、操作" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="check"><input type="checkbox" checked={onlyAlerts} onChange={(e) => setOnlyAlerts(e.target.checked)} /> 只看失败与锁定</label>
        <button className="ghost sm" onClick={load}>刷新</button>
      </div>
      <p className="small muted">云端记录：登录、授权、账号和权限的改动，以及验证失败。收银机本机的操作日志在各台收银机的「操作日志」里。</p>
      {err && <div className="hint-box"><p>{err}</p><button className="ghost sm" onClick={load}>重试</button></div>}
      {!rows && !err && <Empty>正在读取…</Empty>}
      {rows && (
        <div className="scroll">
          <table className="tbl">
            <thead><tr><th>时间</th><th>人员</th><th>操作</th><th>内容</th><th>设备</th></tr></thead>
            <tbody>
              {shown.map((r, i) => (
                <tr key={i} className={/失败|锁定/.test(r.action) ? 'alert' : SENSITIVE.test(r.action) ? 'hl' : ''}>
                  <td className="nowrap">{fmtTime(r.at)}</td>
                  <td>{r.who}</td>
                  <td>{r.action}</td>
                  <td>{r.detail}{r.requestedBy && <span className="small muted">（操作人 {r.requestedBy}）</span>}</td>
                  <td className="small muted">{r.device}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!shown.length && <Empty>没有记录</Empty>}
        </div>
      )}
    </div>
  );
}
