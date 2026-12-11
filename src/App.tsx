import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { audit, db, seedIfEmpty } from './db';
import { cloud, deviceName, getCloudUrl, isOfflineError, normalizeCloudUrl, setCloudUrl, type LoginResult } from './cloud';
import { offlineCacheSummary, offlineLogin, rememberOffline, revokeOffline } from './offline';
import { CredentialForm, PasswordInput } from './ui/credentials';
import { passwordProblem, PASSWORD_HINT } from './password';
import { PrintHost } from './ui/receipt';
import type { Perm, Role } from './types';
import { cacheAccounts, SessionProvider, useSession } from './session';
import { PosPage } from './pages/Pos';
import { OrdersPage } from './pages/Orders';
import { MembersPage } from './pages/Members';
import { MenuPage } from './pages/Menu';
import { InventoryPage } from './pages/Inventory';
import { ReportsPage } from './pages/Reports';
import { StaffPage } from './pages/Staff';
import { AccountDialog, SettingsPage } from './pages/Settings';
import { AuditPage } from './pages/Audit';

type PageKey = 'pos' | 'orders' | 'members' | 'menu' | 'inventory' | 'reports' | 'staff' | 'audit' | 'settings';

const NAV: { key: PageKey; label: string; perm?: Perm; icon: string }[] = [
  { key: 'pos', label: '收银', perm: 'pos.sell', icon: 'M4 6h16v10H4zM8 20h8M12 16v4' },
  { key: 'orders', label: '订单', perm: 'order.view', icon: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6' },
  { key: 'members', label: '会员', perm: 'member.manage', icon: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c1-4 4-6 8-6s7 2 8 6' },
  { key: 'menu', label: '菜单', perm: 'menu.manage', icon: 'M5 4h14v16H5zM9 8h6M9 12h6M9 16h3' },
  { key: 'inventory', label: '原料成本', perm: 'inventory.manage', icon: 'M4 8l8-4 8 4v9l-8 4-8-4zM4 8l8 4 8-4M12 12v9' },
  { key: 'reports', label: '营业报表', perm: 'report.view', icon: 'M5 20V10M10 20V4M15 20v-7M20 20v-11' },
  { key: 'staff', label: '员工权限', perm: 'staff.manage', icon: 'M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z' },
  { key: 'audit', label: '操作日志', perm: 'audit.view', icon: 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z' },
  { key: 'settings', label: '设置', perm: 'settings.manage', icon: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12l2-1-2-4-2 1-2-1V5h-4v2l-2 1-2-1-2 4 2 1v2l-2 1 2 4 2-1 2 1v2h4v-2l2-1 2 1 2-4-2-1z' },
];

export function App() {
  const [ready, setReady] = useState(false);
  const [hasUrl, setHasUrl] = useState(() => {
    // Web build on the website: the cloud is the site's own /pos-api, so there is nothing to set up.
    const def = import.meta.env.VITE_DEFAULT_CLOUD;
    if (!getCloudUrl() && def) setCloudUrl(new URL(def, location.origin).toString());
    return !!getCloudUrl();
  });
  const [login, setLogin] = useState<LoginResult | null>(null);
  useEffect(() => {
    seedIfEmpty().then(() => setReady(true));
    navigator.storage?.persist?.().catch(() => {});
  }, []);
  if (!ready) return <div className="boot">Travelologist</div>;
  if (!hasUrl) return <CloudSetup onDone={() => setHasUrl(true)} />;
  if (!login) return <Login onLogin={setLogin} />;
  if (login.staff.mustChangePin) {
    return <ForceChangePin login={login} onDone={() => setLogin({ ...login, staff: { ...login.staff, mustChangePin: false } })} onCancel={() => setLogin(null)} />;
  }
  return (
    <SessionProvider login={login} onLogout={() => setLogin(null)}>
      <Shell />
      <PrintHost />
    </SessionProvider>
  );
}

function Brand() {
  const storeName = useLiveQuery(async () => ((await db.settings.get('storeName'))?.value as string) ?? 'Travelologist');
  return (
    <div className="login-brand">
      <Logo />
      <h1>{storeName}</h1>
      <p>点单 · 收银 · 会员 · 结算</p>
    </div>
  );
}

/** First launch: connect to the store's CloudBase function, which checks every login. */
function CloudSetup(props: { onDone: () => void }) {
  const [url, setUrl] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    let u: string;
    try { u = normalizeCloudUrl(url); } catch (x) { return setErr((x as Error).message); }
    setBusy(true);
    try {
      const r = await cloud<{ ok: boolean; version: string }>('ping', {}, u);
      if (!r.ok) throw new Error('云端没有正确响应');
      setCloudUrl(u);
      props.onDone();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="login">
      <Brand />
      <form className="login-card" onSubmit={save}>
        <h2>连接云端</h2>
        <p className="muted">员工登录由腾讯云开发（CloudBase）验证。请填写云函数 pos-api 的 HTTP 访问地址，只需设置一次。</p>
        <label className="field"><span>云端地址</span>
          <input autoFocus spellCheck={false} placeholder="https://你的环境ID.service.tcloudbase.com/pos-api" value={url} onChange={(e) => setUrl(e.target.value)} />
        </label>
        {err && <p className="err">{err}</p>}
        <button className="primary big" type="submit" disabled={busy || !url.trim()}>{busy ? '正在连接…' : '连接并保存'}</button>
      </form>
    </div>
  );
}

function Login(props: { onLogin: (r: LoginResult) => void }) {
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [offline, setOffline] = useState(false);
  const [role, setRole] = useState<Role | null>(null);

  const load = async () => {
    setLoadErr('');
    try {
      const r = await cloud<{ roles: Role[] }>('roles');
      setRoles(r.roles);
      setOffline(false);
      await db.roles.bulkPut(r.roles);
    } catch (e) {
      // Cloud unreachable: offer the identities this device knows, for offline login.
      const cached = isOfflineError(e) ? await db.roles.toArray() : [];
      if (cached.length && (await db.offline.count()) > 0) {
        setRoles(cached.filter((r) => r.tier).sort((a, b) => (a.sort ?? 99) - (b.sort ?? 99)));
        setOffline(true);
      } else {
        setLoadErr((e as Error).message);
      }
    }
  };
  useEffect(() => { load(); }, []);

  return (
    <div className="login">
      <Brand />
      <div className="login-card">
        {!role ? (
          <>
            <h2>请选择身份</h2>
            {offline && (
              <div className="hint-box offline-note">
                <p>暂时连不上云端。最近在本机联网登录过的员工可以离线登录。</p>
                <button className="ghost sm" onClick={load}>重新连接</button>
              </div>
            )}
            {loadErr ? (
              <div className="hint-box">
                <p>{loadErr}</p>
                <button className="ghost sm" onClick={load}>重试</button>
              </div>
            ) : !roles ? (
              <p className="muted">正在连接云端…</p>
            ) : (
              <div className="staff-grid">
                {roles.map((r) => (
                  <button key={r.id} onClick={() => setRole(r)}>
                    <span className={'avatar ' + (r.tier ?? '')}>{r.name.slice(0, 1)}</span>
                    {r.name}
                  </button>
                ))}
              </div>
            )}
            <p className="small muted">用工号登录；如果设置过账号名或邮箱，也可以用它们登录。忘记密码请联系综合管理重置。</p>
            {import.meta.env.VITE_DEFAULT_CLOUD && <a className="link sm back-ops" href="/ops/">← 返回综合运营</a>}
          </>
        ) : (
          <>
            <button className="link back" onClick={() => setRole(null)}>← 重新选择身份</button>
            <h2>{role.name}登录</h2>
            <CredentialForm
              key={role.id}
              onSubmit={async (no, pin) => {
                try {
                  const r = await cloud<LoginResult>('login', {
                    roleId: role.id, id: no, pin, device: deviceName(), offlineCache: await offlineCacheSummary(),
                  });
                  await revokeOffline(r.revoked ?? []);
                  await cacheAccounts([r.staff], r.roles);
                  // An initial password is not remembered; the new one is, once changed.
                  if (!r.staff.mustChangePin) await rememberOffline(r.staff, pin);
                  await audit(r.staff.id, '登录', `${r.staff.name}（${r.role.name}，工号 ${r.staff.employeeNo}）`);
                  props.onLogin(r);
                  return null;
                } catch (e) {
                  if (!isOfflineError(e)) return (e as Error).message;
                  const o = await offlineLogin(role.id, no, pin, role.name);
                  if ('error' in o) return o.error;
                  await audit(o.staff.id, '离线登录', `${o.staff.name}（${o.role.name}，工号 ${o.staff.employeeNo}）· 云端无法连接`);
                  props.onLogin({
                    token: '', expiresAt: 0, offline: true, role: o.role, roles: await db.roles.toArray(),
                    staff: { id: o.staff.id, employeeNo: o.staff.employeeNo!, name: o.staff.name, roleId: o.staff.roleId,
                      active: true, mustChangePin: false, createdAt: 0, updatedAt: 0 },
                  });
                  return null;
                }
              }}
            />
          </>
        )}
      </div>
    </div>
  );
}

/** An initial password (0000 for 0001, or one set by 综合管理) must be replaced before using the system. */
function ForceChangePin(props: { login: LoginResult; onDone: () => void; onCancel: () => void }) {
  const [old, setOld] = useState('');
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
      // The password just used to log in is the old one; the cloud checks it again.
      await cloud('changePin', { token: props.login.token, oldPin: old, newPin: pin });
      await rememberOffline(props.login.staff, pin);
      props.onDone();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="login">
      <Brand />
      <form className="login-card" onSubmit={save}>
        <h2>{props.login.staff.name}，请先修改初始密码</h2>
        <p className="muted">工号 {props.login.staff.employeeNo} 还在使用初始密码，修改后才能进入系统。新密码：{PASSWORD_HINT}。</p>
        <label className="field"><span>初始密码</span><PasswordInput value={old} onChange={setOld} autoFocus autoComplete="current-password" /></label>
        <div className="two">
          <label className="field"><span>新密码</span><PasswordInput value={pin} onChange={setPin} /></label>
          <label className="field"><span>再次输入新密码</span><PasswordInput value={pin2} onChange={setPin2} /></label>
        </div>
        {err && <p className="err">{err}</p>}
        <button className="primary big" type="submit" disabled={busy}>修改并进入</button>
        <button className="link" type="button" onClick={props.onCancel}>返回登录</button>
      </form>
    </div>
  );
}

function Logo() {
  return (
    <svg className="logo" viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="30" fill="none" stroke="currentColor" strokeWidth="3" />
      <path d="M18 26h26v10a10 10 0 0 1-10 10h-6a10 10 0 0 1-10-10z" fill="currentColor" />
      <path d="M44 29h3a4 4 0 0 1 0 8h-3" fill="none" stroke="currentColor" strokeWidth="3" />
      <path d="M24 20c0-3 3-3 3-6M31 20c0-3 3-3 3-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

function Shell() {
  const { staff, role, can, logout, offline, toast } = useSession();
  const nav = NAV.filter((n) => !n.perm || can(n.perm));
  const [page, setPage] = useState<PageKey>('pos');
  const [pinOpen, setPinOpen] = useState(false);
  if (!role) return <div className="boot">Travelologist</div>;
  const current = nav.some((n) => n.key === page) ? page : nav[0]?.key;

  return (
    <div className="shell">
      <aside className="side">
        <div className="side-brand"><Logo /><span>Travelologist</span></div>
        <nav>
          {nav.map((n) => (
            <button key={n.key} className={current === n.key ? 'on' : ''} onClick={() => setPage(n.key)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d={n.icon} /></svg>
              {n.label}
            </button>
          ))}
        </nav>
        <div className="side-user">
          <div><b>{staff.name}</b><small>{role?.name}</small><small>工号 {staff.employeeNo}</small></div>
          <div className="side-actions">
            <button onClick={() => setPinOpen(true)}>我的账号</button>
            <button onClick={logout}>退出</button>
          </div>
        </div>
      </aside>
      <main className="main">
        {offline && (
          <div className="offline-banner" role="status">
            <span><b>离线模式</b>：连不上云端，已用本机记录登录。收银、会员、订单照常使用；员工账号和「我的账号」需要联网。</span>
            <button className="ghost sm" onClick={async () => {
              try {
                await cloud('ping');
                toast('网络已恢复：请退出后重新登录，以使用云端功能');
              } catch (e) {
                toast((e as Error).message, 'err');
              }
            }}>检查网络</button>
          </div>
        )}
        {current === 'pos' && <PosPage />}
        {current === 'orders' && <OrdersPage />}
        {current === 'members' && <MembersPage />}
        {current === 'menu' && <MenuPage />}
        {current === 'inventory' && <InventoryPage />}
        {current === 'reports' && <ReportsPage />}
        {current === 'staff' && <StaffPage />}
        {current === 'audit' && <AuditPage />}
        {current === 'settings' && <SettingsPage />}
        {!current && <div className="empty">当前身份没有可用的功能，请联系综合管理分配权限。</div>}
      </main>
      {pinOpen && <AccountDialog onClose={() => setPinOpen(false)} />}
    </div>
  );
}

