import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { audit, db, EMPLOYEE_NO_RE, MANAGER_ROLE_ID, needsSetup, normalizeNo, seedIfEmpty } from './db';
import { hashPin } from './auth';
import { verifyCredentials } from './logic/login';
import { CredentialForm } from './ui/credentials';
import { uid } from './util';
import { PrintHost } from './ui/receipt';
import type { Perm, Role, Staff } from './types';
import { SessionProvider, useSession } from './session';
import { PosPage } from './pages/Pos';
import { OrdersPage } from './pages/Orders';
import { MembersPage } from './pages/Members';
import { MenuPage } from './pages/Menu';
import { InventoryPage } from './pages/Inventory';
import { ReportsPage } from './pages/Reports';
import { StaffPage } from './pages/Staff';
import { SettingsPage } from './pages/Settings';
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
  const [staff, setStaff] = useState<Staff | null>(null);
  const setup = useLiveQuery(() => (ready ? needsSetup() : undefined), [ready]);
  useEffect(() => {
    seedIfEmpty().then(() => setReady(true));
    navigator.storage?.persist?.().catch(() => {});
  }, []);
  if (!ready || setup === undefined) return <div className="boot">Travelologist</div>;
  if (setup) return <Setup />;
  if (!staff) return <Login onLogin={setStaff} />;
  return (
    <SessionProvider staff={staff} onLogout={() => setStaff(null)}>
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

/** First launch: the 项目经理 sets their own name, 工号 and PIN. Also upgrades installs from before 工号 existed. */
function Setup() {
  const [name, setName] = useState('');
  const [no, setNo] = useState('1001');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [err, setErr] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = normalizeNo(no);
    if (!name.trim()) return setErr('请填写姓名');
    if (!EMPLOYEE_NO_RE.test(n)) return setErr('工号为 2–10 位字母或数字');
    if (!/^\d{4,8}$/.test(pin)) return setErr('PIN 须为 4–8 位数字');
    if (pin !== pin2) return setErr('两次输入的 PIN 不一致');
    if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin)) return setErr('PIN 太简单，请不要用重复或连续的数字');
    const taken = await db.staff.where('employeeNo').equals(n).first();
    // An install from before 工号 existed already has a 项目经理 record: give it the 工号 instead of adding a second one.
    const legacy = await db.staff.filter((s) => s.roleId === MANAGER_ROLE_ID && !s.employeeNo).first();
    if (taken && taken.id !== legacy?.id) return setErr('该工号已被使用');
    const me: Staff = {
      ...(legacy ?? { id: uid(), createdAt: Date.now() }),
      name: name.trim(), employeeNo: n, roleId: MANAGER_ROLE_ID, pinHash: await hashPin(pin), active: true,
    };
    await db.staff.put(me);
    await audit(me.id, '初始化项目经理', `${me.name}（工号 ${n}）`);
  };
  return (
    <div className="login">
      <Brand />
      <form className="login-card" onSubmit={save}>
        <h2>首次使用：设置项目经理账号</h2>
        <p className="muted">项目经理是门店最高权限，负责给其他员工分配工号、授权免单和折扣。请牢记工号和 PIN。</p>
        <label className="field"><span>姓名</span><input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field"><span>工号（2–10 位字母或数字）</span>
          <input value={no} onChange={(e) => setNo(e.target.value.replace(/\s/g, '').toUpperCase())} /></label>
        <div className="two">
          <label className="field"><span>PIN（4–8 位数字）</span>
            <input type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} /></label>
          <label className="field"><span>再次输入 PIN</span>
            <input type="password" inputMode="numeric" value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, ''))} /></label>
        </div>
        {err && <p className="err">{err}</p>}
        <button className="primary big" type="submit">完成设置</button>
      </form>
    </div>
  );
}

function Login(props: { onLogin: (s: Staff) => void }) {
  const roles = useLiveQuery(async () => {
    const all = await db.roles.toArray();
    // 项目经理 first, then roles with more permissions (店长, 收银员, 吧台).
    return all.sort((a, b) => Number(!!b.isManager) - Number(!!a.isManager) || b.perms.length - a.perms.length);
  }, []);
  const [role, setRole] = useState<Role | null>(null);

  return (
    <div className="login">
      <Brand />
      <div className="login-card">
        {!role ? (
          <>
            <h2>请选择身份</h2>
            <div className="staff-grid">
              {(roles ?? []).map((r) => (
                <button key={r.id} onClick={() => setRole(r)}>
                  <span className="avatar">{r.name.slice(0, 1)}</span>
                  {r.name}
                </button>
              ))}
            </div>
            <p className="small muted">工号由项目经理统一分配。忘记 PIN 请联系项目经理重置。</p>
          </>
        ) : (
          <>
            <button className="link back" onClick={() => setRole(null)}>← 重新选择身份</button>
            <h2>{role.name}登录</h2>
            <CredentialForm
              key={role.id}
              onSubmit={async (no, pin) => {
                const r = await verifyCredentials(no, pin, (s) => s.roleId === role.id, `${role.name}登录`);
                if ('error' in r) return r.error;
                await audit(r.staff.id, '登录', `${r.staff.name}（${role.name}，工号 ${r.staff.employeeNo}）`);
                props.onLogin(r.staff);
                return null;
              }}
            />
          </>
        )}
      </div>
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
  const { staff, role, can, logout } = useSession();
  const nav = NAV.filter((n) => !n.perm || can(n.perm));
  const [page, setPage] = useState<PageKey>('pos');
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
          <button onClick={() => { audit(staff.id, '退出', staff.name); logout(); }}>退出</button>
        </div>
      </aside>
      <main className="main">
        {current === 'pos' && <PosPage />}
        {current === 'orders' && <OrdersPage />}
        {current === 'members' && <MembersPage />}
        {current === 'menu' && <MenuPage />}
        {current === 'inventory' && <InventoryPage />}
        {current === 'reports' && <ReportsPage />}
        {current === 'staff' && <StaffPage />}
        {current === 'audit' && <AuditPage />}
        {current === 'settings' && <SettingsPage />}
        {!current && <div className="empty">当前角色没有可用的功能，请联系项目经理分配权限。</div>}
      </main>
    </div>
  );
}

