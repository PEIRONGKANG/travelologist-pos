import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { audit, db, EMPLOYEE_NO_RE, MANAGER_ROLE_ID, normalizeNo, PERMS, suggestEmployeeNo } from '../db';
import { hashPin } from '../auth';
import type { Perm, Role, Staff } from '../types';
import { useSession } from '../session';
import { Field, Modal, Tabs } from '../ui/kit';
import { uid } from '../util';

export function StaffPage() {
  const [tab, setTab] = useState<'staff' | 'roles'>('staff');
  return (
    <div className="page">
      <div className="page-head">
        <h1>员工与权限</h1>
        <Tabs value={tab} onChange={setTab} items={[{ key: 'staff', label: '员工' }, { key: 'roles', label: '角色权限' }]} />
      </div>
      {tab === 'staff' ? <StaffList /> : <RoleMatrix />}
    </div>
  );
}

function StaffList() {
  const staff = useLiveQuery(() => db.staff.toArray(), [], [] as Staff[]);
  const roles = useLiveQuery(() => db.roles.toArray(), [], [] as Role[]);
  const [edit, setEdit] = useState<{ s: Staff; isNew: boolean } | null>(null);
  return (
    <div className="panel">
      <div className="toolbar">
        <p className="muted">工号由项目经理分配，员工登录时选择身份，再输入工号和 PIN。所有操作按人记录。离职员工请停用，不要删除，以保留历史记录。</p>
        <button className="primary" onClick={async () => setEdit({ isNew: true, s: { id: uid(), employeeNo: await suggestEmployeeNo(), name: '', roleId: 'role-cashier', pinHash: '', active: true, createdAt: Date.now() } })}>+ 新增员工</button>
      </div>
      <table className="tbl">
        <thead><tr><th>工号</th><th>姓名</th><th>角色</th><th>状态</th><th></th></tr></thead>
        <tbody>
          {[...staff].sort((a, b) => (a.employeeNo ?? '').localeCompare(b.employeeNo ?? '', 'en', { numeric: true })).map((s) => (
            <tr key={s.id} className={s.active ? '' : 'dim'}>
              <td>{s.employeeNo ?? <span className="tag red">未分配</span>}</td>
              <td><b>{s.name}</b></td>
              <td>{roles.find((r) => r.id === s.roleId)?.name}</td>
              <td>{s.active ? '在职' : '已停用'}</td>
              <td className="r"><button className="link" onClick={() => setEdit({ isNew: false, s: { ...s } })}>编辑</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {edit && <StaffDialog init={edit.s} isNew={edit.isNew} roles={roles} onClose={() => setEdit(null)} />}
    </div>
  );
}

function StaffDialog(props: { init: Staff; isNew: boolean; roles: Role[]; onClose: () => void }) {
  const { staff: me, toast } = useSession();
  const [s, setS] = useState(props.init);
  const [pin, setPin] = useState('');
  const isSelf = s.id === me.id;
  const save = async () => {
    if (!s.name.trim()) return toast('请填写姓名', 'err');
    const no = normalizeNo(s.employeeNo ?? '');
    if (!EMPLOYEE_NO_RE.test(no)) return toast('工号为 2–10 位字母或数字', 'err');
    const taken = await db.staff.where('employeeNo').equals(no).first();
    if (taken && taken.id !== s.id) return toast(`工号 ${no} 已分配给 ${taken.name}`, 'err');
    if (props.isNew && !/^\d{4,8}$/.test(pin)) return toast('请设置 4–8 位数字 PIN', 'err');
    if (pin && !/^\d{4,8}$/.test(pin)) return toast('PIN 须为 4–8 位数字', 'err');
    if (isSelf && (!s.active || s.roleId !== props.init.roleId)) return toast('不能停用或降级自己的账号', 'err');
    // Keep at least one active 项目经理.
    if (props.init.roleId === MANAGER_ROLE_ID && (s.roleId !== MANAGER_ROLE_ID || !s.active)) {
      const others = await db.staff.filter((x) => x.id !== s.id && x.active && x.roleId === MANAGER_ROLE_ID).count();
      if (!others) return toast('至少需要保留一位在职的项目经理', 'err');
    }
    const next = { ...s, employeeNo: no, name: s.name.trim(), pinHash: pin ? await hashPin(pin) : s.pinHash };
    await db.staff.put(next);
    const role = props.roles.find((r) => r.id === s.roleId)?.name;
    const noChanged = !props.isNew && props.init.employeeNo !== no ? `，工号 ${props.init.employeeNo ?? '无'} → ${no}` : '';
    await audit(me.id, props.isNew ? '新增员工' : '修改员工', `${next.name}（${role}，工号 ${no}）${noChanged}${pin && !props.isNew ? '，重置 PIN' : ''}${!next.active ? '，停用' : ''}`);
    toast('已保存');
    props.onClose();
  };
  return (
    <Modal title={props.isNew ? '新增员工' : `编辑 · ${props.init.name}`} onClose={props.onClose} width={420} footer={<button className="primary" onClick={save}>保存</button>}>
      <div className="two">
        <Field label="工号" hint="2–10 位字母或数字，登录用"><input value={s.employeeNo ?? ''} onChange={(e) => setS({ ...s, employeeNo: e.target.value.replace(/\s/g, '').toUpperCase() })} /></Field>
        <Field label="姓名"><input autoFocus value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} /></Field>
      </div>
      <Field label="角色">
        <select value={s.roleId} onChange={(e) => setS({ ...s, roleId: e.target.value })}>
          {props.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </Field>
      <Field label={props.isNew ? 'PIN（4–8 位数字）' : '重置 PIN（留空则不变）'}>
        <input type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
      </Field>
      {!props.isNew && <label className="check"><input type="checkbox" checked={s.active} onChange={(e) => setS({ ...s, active: e.target.checked })} /> 在职（取消勾选即停用）</label>}
    </Modal>
  );
}

function RoleMatrix() {
  const { staff, toast } = useSession();
  const roles = useLiveQuery(() => db.roles.toArray(), [], [] as Role[]);
  const staffList = useLiveQuery(() => db.staff.toArray(), [], [] as Staff[]);
  const [name, setName] = useState('');

  const toggle = async (r: Role, p: Perm) => {
    const perms = r.perms.includes(p) ? r.perms.filter((x) => x !== p) : [...r.perms, p];
    await db.roles.put({ ...r, perms });
    await audit(staff.id, '修改权限', `${r.name}：${r.perms.includes(p) ? '取消' : '授予'}「${PERMS.find((x) => x.key === p)?.label}」`);
  };
  const addRole = async () => {
    if (!name.trim()) return;
    await db.roles.add({ id: uid(), name: name.trim(), perms: ['order.view'] });
    await audit(staff.id, '新增角色', name.trim());
    setName('');
  };
  const delRole = async (r: Role) => {
    if (staffList.some((s) => s.roleId === r.id)) return toast('还有员工使用该角色，不能删除', 'err');
    await db.roles.delete(r.id);
    await audit(staff.id, '删除角色', r.name);
  };

  return (
    <div className="panel">
      <p className="muted">标 🔒 的权限只属于「项目经理」：整单免单、新增折扣档位、员工权限、系统设置。其他人需要时，由项目经理现场输入 PIN 授权。</p>
      <div className="scroll">
        <table className="tbl matrix">
          <thead>
            <tr><th>权限</th>{roles.map((r) => (
              <th key={r.id} className="c">{r.name}{!r.isManager && <button className="link danger sm" onClick={() => delRole(r)}>删除</button>}</th>
            ))}</tr>
          </thead>
          <tbody>
            {PERMS.map((p) => (
              <tr key={p.key}>
                <td>{p.label}{p.managerOnly && ' 🔒'}</td>
                {roles.map((r) => (
                  <td key={r.id} className="c">
                    <input type="checkbox" aria-label={`${r.name} ${p.label}`}
                      checked={!!r.isManager || r.perms.includes(p.key)}
                      disabled={!!r.isManager || !!p.managerOnly}
                      onChange={() => toggle(r, p.key)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="toolbar">
        <input placeholder="新角色名称，如 兼职" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addRole()} />
        <button className="ghost" onClick={addRole}>+ 新增角色</button>
      </div>
    </div>
  );
}
