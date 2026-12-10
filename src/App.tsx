import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { audit, db, seedIfEmpty } from './db';
import { checkPin } from './auth';
import { PrintHost } from './ui/receipt';
import type { Perm, Staff } from './types';
import { SessionProvider, useSession } from './session';
import { PinPad } from './ui/kit';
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
  useEffect(() => {
    seedIfEmpty().then(() => setReady(true));
    navigator.storage?.persist?.().catch(() => {});
  }, []);
  if (!ready) return <div className="boot">Travelologist</div>;
  if (!staff) return <Login onLogin={setStaff} />;
  return (
    <SessionProvider staff={staff} onLogout={() => setStaff(null)}>
      <Shell />
      <PrintHost />
    </SessionProvider>
  );
}

function Login(props: { onLogin: (s: Staff) => void }) {
  const staff = useLiveQuery(() => db.staff.filter((s) => s.active).toArray(), []);
  const storeName = useLiveQuery(async () => ((await db.settings.get('storeName'))?.value as string) ?? 'Travelologist');
  const [sel, setSel] = useState<Staff | null>(null);
  const [pinState, setPin] = useState('');
  const [err, setErr] = useState('');
  const isDefault = useLiveQuery(async () => {
    const m = await db.staff.get('staff-manager');
    return !!m && (await checkPin(m, '0000'));
  });

  const submit = async (value?: string) => {
    const pin = value ?? pinState;
    if (!sel) return;
    if (await checkPin(sel, pin)) {
      await audit(sel.id, '登录', sel.name);
      props.onLogin(sel);
    } else {
      setErr('PIN 不正确');
      setPin('');
    }
  };

  return (
    <div className="login">
      <div className="login-brand">
        <Logo />
        <h1>{storeName}</h1>
        <p>点单 · 收银 · 会员 · 结算</p>
      </div>
      <div className="login-card">
        {!sel ? (
          <>
            <h2>选择员工</h2>
            <div className="staff-grid">
              {(staff ?? []).map((s) => (
                <button key={s.id} onClick={() => { setSel(s); setPin(''); setErr(''); }}>
                  <span className="avatar">{s.name.slice(0, 1)}</span>
                  {s.name}
                </button>
              ))}
            </div>
            {isDefault && <p className="hint-box">首次使用：项目经理初始 PIN 为 <b>0000</b>，登录后请在「设置」中修改。</p>}
          </>
        ) : (
          <>
            <button className="link" onClick={() => setSel(null)}>← 换人</button>
            <h2>{sel.name}，请输入 PIN</h2>
            <PinPad value={pinState} onChange={(v) => { setPin(v); setErr(''); }} onEnter={submit} />
            {err && <p className="err center">{err}</p>}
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
          <div><b>{staff.name}</b><small>{role?.name}</small></div>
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

