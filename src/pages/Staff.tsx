import { useCallback, useEffect, useState } from 'react';
import { EMPLOYEE_NO_RE, normalizeNo, PERMS } from '../db';
import type { CloudStaff } from '../cloud';
import type { Perm, Role, Tier } from '../types';
import { cacheAccounts, useSession } from '../session';
import { Empty, Field, Modal, Tabs } from '../ui/kit';
import { fmtTime } from '../util';

const RANK: Record<Tier, number> = { admin: 3, manager: 2, staff: 1 };
const tierOf = (r?: Role): Tier => r?.tier ?? 'staff';

export function StaffPage() {
  const [tab, setTab] = useState<'staff' | 'roles'>('staff');
  return (
    <div className="page">
      <div className="page-head">
        <h1>员工与权限</h1>
        <Tabs value={tab} onChange={setTab} items={[{ key: 'staff', label: '员工账号' }, { key: 'roles', label: '身份权限' }]} />
      </div>
      {tab === 'staff' ? <StaffList /> : <RoleMatrix />}
    </div>
  );
}

/** Roles the signed-in person may create accounts for: 综合管理 → all; others → lower tiers only. */
function useManageable() {
  const { role, roles } = useSession();
  return roles.filter((r) => tierOf(role) === 'admin' || RANK[tierOf(role)] > RANK[tierOf(r)]);
}

export function StaffList() {
  const { api, roles, toast, local } = useSession();
  const manageable = useManageable();
  const [list, setList] = useState<CloudStaff[] | null>(null);
  const [err, setErr] = useState('');
  const [edit, setEdit] = useState<{ s: Partial<CloudStaff>; isNew: boolean } | null>(null);

  const load = useCallback(async () => {
    setErr('');
    try {
      const r = await api<{ staff: CloudStaff[] }>('staff.list');
      setList(r.staff);
      if (local) await cacheAccounts(r.staff);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [api, local]);
  useEffect(() => { load(); }, [load]);

  const nextNo = () => {
    const nums = (list ?? []).map((s) => Number(s.employeeNo)).filter((n) => Number.isInteger(n));
    const n = Math.max(1000, ...nums) + 1;
    return String(n).padStart(4, '0');
  };

  return (
    <div className="panel">
      <div className="toolbar">
        <p className="muted">账号保存在云端。新账号用综合管理设置的初始 PIN 登录，首次登录必须改成自己的 PIN。离职员工请停用，不要删除，以保留历史记录。</p>
        <button className="primary" disabled={!list || !manageable.length}
          onClick={() => setEdit({ isNew: true, s: { employeeNo: nextNo(), name: '', roleId: manageable.find((r) => r.id === 'role-cashier')?.id ?? manageable[0]?.id, active: true } })}>
          + 新增员工
        </button>
      </div>
      {err && <div className="hint-box"><p>{err}</p><button className="ghost sm" onClick={load}>重试</button></div>}
      {!list && !err && <Empty>正在从云端读取…</Empty>}
      {list && (
        <table className="tbl">
          <thead><tr><th>工号</th><th>姓名</th><th>身份</th><th>状态</th><th>更新时间</th><th></th></tr></thead>
          <tbody>
            {list.map((s) => {
              const r = roles.find((x) => x.id === s.roleId);
              const editable = manageable.some((m) => m.id === s.roleId);
              return (
                <tr key={s.id} className={s.active ? '' : 'dim'}>
                  <td><b>{s.employeeNo}</b></td>
                  <td>{s.name}</td>
                  <td>{r?.name ?? '—'}</td>
                  <td>{!s.active ? '已停用' : s.mustChangePin ? <span className="tag gold">待改初始 PIN</span> : '在职'}</td>
                  <td className="small muted">{fmtTime(s.updatedAt)}</td>
                  <td className="r">{editable && <button className="link" onClick={() => setEdit({ isNew: false, s: { ...s } })}>编辑</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {edit && (
        <StaffDialog init={edit.s} isNew={edit.isNew} roles={manageable} onClose={() => setEdit(null)}
          onSaved={() => { setEdit(null); toast('已保存到云端'); load(); }} />
      )}
    </div>
  );
}

function StaffDialog(props: { init: Partial<CloudStaff>; isNew: boolean; roles: Role[]; onClose: () => void; onSaved: () => void }) {
  const { api, staff: me } = useSession();
  const [s, setS] = useState(props.init);
  const [pin, setPin] = useState(props.isNew ? '0000' : '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const isSelf = s.id === me.id;

  const save = async () => {
    setErr('');
    const no = normalizeNo(s.employeeNo ?? '');
    if (!EMPLOYEE_NO_RE.test(no)) return setErr('工号为 2–10 位字母或数字');
    if (!s.name?.trim()) return setErr('请填写姓名');
    if ((props.isNew || pin) && !/^\d{4,8}$/.test(pin)) return setErr('初始 PIN 须为 4–8 位数字');
    setBusy(true);
    try {
      await api('staff.save', { staff: { ...s, employeeNo: no, name: s.name.trim() }, pin: pin || undefined });
      props.onSaved();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={props.isNew ? '新增员工' : `编辑 · ${props.init.name}`} onClose={props.onClose} width={460}
      footer={<button className="primary" disabled={busy} onClick={save}>{busy ? '保存中…' : '保存'}</button>}>
      <div className="two">
        <Field label="工号" hint="2–10 位字母或数字，登录用">
          <input value={s.employeeNo ?? ''} onChange={(e) => setS({ ...s, employeeNo: e.target.value.replace(/\s/g, '').toUpperCase() })} />
        </Field>
        <Field label="姓名"><input autoFocus value={s.name ?? ''} onChange={(e) => setS({ ...s, name: e.target.value })} /></Field>
      </div>
      <Field label="身份">
        <select value={s.roleId} disabled={isSelf} onChange={(e) => setS({ ...s, roleId: e.target.value })}>
          {props.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </Field>
      <Field label={props.isNew ? '初始 PIN（员工首次登录后必须修改）' : '重置 PIN（留空则不变；重置后员工需重新修改）'}>
        <input inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} placeholder={props.isNew ? '' : '不重置'} />
      </Field>
      {!props.isNew && !isSelf && (
        <label className="check"><input type="checkbox" checked={s.active !== false} onChange={(e) => setS({ ...s, active: e.target.checked })} /> 在职（取消勾选即停用，并立即退出登录）</label>
      )}
      {err && <p className="err">{err}</p>}
    </Modal>
  );
}

export function RoleMatrix() {
  const { api, role: myRole, roles, refresh, toast } = useSession();
  const [busy, setBusy] = useState('');
  const [name, setName] = useState('');
  const editable = (r: Role) => tierOf(r) !== 'admin' && (tierOf(myRole) === 'admin' || RANK[tierOf(myRole)] > RANK[tierOf(r)]);

  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try {
      await fn();
      await refresh();
      if (ok) toast(ok);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };
  const toggle = (r: Role, p: Perm) =>
    run(r.id + p, () => api('roles.save', { role: { ...r, perms: r.perms.includes(p) ? r.perms.filter((x) => x !== p) : [...r.perms, p] } }));

  return (
    <div className="panel">
      <p className="muted">
        综合管理拥有全部权限。标 🔒 的权限（免单、折扣档位、员工权限、系统设置）只能给项目经理一级，不能给店长、收银员等。改动保存在云端，员工下次登录生效。
      </p>
      <div className="scroll">
        <table className="tbl matrix">
          <thead>
            <tr><th>权限</th>{roles.map((r) => (
              <th key={r.id} className="c">
                {r.name}
                {tierOf(r) === 'staff' && editable(r) && (
                  <button className="link danger sm" onClick={() => run('del' + r.id, () => api('roles.delete', { roleId: r.id }), `已删除身份：${r.name}`)}>删除</button>
                )}
              </th>
            ))}</tr>
          </thead>
          <tbody>
            {PERMS.map((p) => (
              <tr key={p.key}>
                <td>{p.label}{p.managerOnly && ' 🔒'}</td>
                {roles.map((r) => (
                  <td key={r.id} className="c">
                    <input type="checkbox" aria-label={`${r.name} ${p.label}`}
                      checked={tierOf(r) === 'admin' || r.perms.includes(p.key)}
                      disabled={!editable(r) || (!!p.managerOnly && tierOf(r) === 'staff') || !!busy}
                      onChange={() => toggle(r, p.key)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="toolbar">
        <input placeholder="新身份名称，如 兼职" value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && name.trim() && run('add', () => api('roles.save', { role: { name: name.trim(), perms: ['order.view'] } }), '已新增身份').then(() => setName(''))} />
        <button className="ghost" disabled={!name.trim() || !!busy}
          onClick={() => run('add', () => api('roles.save', { role: { name: name.trim(), perms: ['order.view'] } }), '已新增身份').then(() => setName(''))}>+ 新增身份</button>
      </div>
    </div>
  );
}
