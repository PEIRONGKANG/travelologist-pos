import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ALL_TABLES, audit, db, setSetting } from '../db';
import { cloud, getCloudUrl, normalizeCloudUrl, setCloudUrl, type CloudStaff } from '../cloud';
import { clearOffline, DEFAULT_OFFLINE_DAYS, getOfflineDays, rememberOffline, setOfflineDays } from '../offline';
import { useSession } from '../session';
import { Field, Modal, Tabs } from '../ui/kit';
import { PasswordInput } from '../ui/credentials';
import { PASSWORD_HINT, passwordProblem } from '../password';
import { saveText, today } from '../util';

export function SettingsPage() {
  const { staff, toast, authorize } = useSession();
  const storeName = useLiveQuery(async () => ((await db.settings.get('storeName'))?.value as string) ?? 'Travelologist', [], 'Travelologist');
  const [name, setName] = useState<string | null>(null);
  const [restore, setRestore] = useState<Record<string, unknown[]> | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const backup = async () => {
    const data: Record<string, unknown[]> = {};
    for (const t of ALL_TABLES) data[t] = await db.table(t).toArray();
    const ok = await saveText(`travelologist-backup-${today()}.json`, JSON.stringify({ app: 'travelologist-pos', version: 1, at: Date.now(), data }));
    if (ok) { await audit(staff.id, '数据备份', today()); toast('备份已保存'); }
  };

  const pickRestore = async (f: File) => {
    try {
      const j = JSON.parse(await f.text());
      if (j.app !== 'travelologist-pos' || !j.data) throw new Error();
      setRestore(j.data);
    } catch { toast('不是有效的备份文件', 'err'); }
  };

  const doRestore = async () => {
    if (!restore) return;
    const who = await authorize('settings.manage', '恢复数据 · 授权', { confirm: true });
    if (!who) return;
    await db.transaction('rw', ALL_TABLES.map((t) => db.table(t)), async () => {
      for (const t of ALL_TABLES) {
        await db.table(t).clear();
        if (restore[t]) await db.table(t).bulkAdd(restore[t]);
      }
    });
    await audit(staff.id, '数据恢复', '从备份文件恢复全部数据', who.id);
    setRestore(null);
    toast('已恢复，请重新登录');
    setTimeout(() => location.reload(), 800);
  };

  return (
    <div className="page">
      <div className="page-head"><h1>设置</h1></div>
      <section className="panel narrow">
        <h3>门店</h3>
        <Field label="门店名称（显示在小票上）" group>
          <div className="toolbar">
            <input value={name ?? storeName} onChange={(e) => setName(e.target.value)} />
            <button className="primary" disabled={name === null} onClick={async () => { await setSetting('storeName', (name ?? '').trim() || 'Travelologist'); setName(null); toast('已保存'); }}>保存</button>
          </div>
        </Field>
      </section>
      <CloudSection />
      <OfflineSection />
      <section className="panel narrow">
        <h3>数据备份与恢复</h3>
        <p className="muted">数据保存在本机。建议每天营业结束后备份一次，存到 U 盘或网盘。</p>
        <div className="btn-row">
          <button className="primary" onClick={backup}>立即备份</button>
          <button className="ghost" onClick={() => file.current?.click()}>从备份恢复…</button>
          <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) pickRestore(f); e.target.value = ''; }} />
        </div>
      </section>
      <section className="panel narrow">
        <h3>关于</h3>
        <p className="small muted">Travelologist POS 0.5.0 · 登录由云端验证，业务数据保存在本机</p>
      </section>
      {restore && (
        <Modal title="确认恢复数据" onClose={() => setRestore(null)} width={440}
          footer={<button className="warn" onClick={doRestore}>覆盖并恢复</button>}>
          <p>将用备份文件<b>覆盖本机全部数据</b>（订单 {restore.orders?.length ?? 0} 条、会员 {restore.members?.length ?? 0} 位）。此操作不可撤销，建议先备份当前数据。</p>
        </Modal>
      )}
    </div>
  );
}

/** 我的账号: change my password, and add an account name / email to log in with. Checked and stored in the cloud. */
export function AccountDialog(props: { onClose: () => void }) {
  const { api, toast, staff, local, refresh } = useSession();
  const [tab, setTab] = useState<'password' | 'login'>('password');
  const [me, setMe] = useState<CloudStaff | null>(null);
  useEffect(() => {
    api<{ staff: CloudStaff }>('me').then((r) => setMe(r.staff)).catch(() => {});
  }, [api]);
  const remember = async (who: CloudStaff, pw: string) => {
    if (local) await rememberOffline({ ...who, employeeNo: who.employeeNo }, pw);
  };
  return (
    <Modal title="我的账号" onClose={props.onClose} width={460}>
      <p className="muted small">{staff.name} · 工号 {staff.employeeNo}{me?.username ? ` · 账号名 ${me.username}` : ''}{me?.email ? ` · ${me.email}` : ''}</p>
      <Tabs value={tab} onChange={setTab} items={[{ key: 'password', label: '修改密码' }, { key: 'login', label: '账号名与邮箱' }]} />
      <div style={{ marginTop: 14 }}>
        {tab === 'password'
          ? <ChangePasswordForm onDone={async (pw) => { if (me) await remember(me, pw); toast('密码已修改'); props.onClose(); }} avoid={[staff.employeeNo, me?.username, me?.email]} />
          : me && <LoginNamesForm me={me} onDone={async (updated, pw) => { setMe(updated); await remember(updated, pw); await refresh().catch(() => {}); toast('已保存：下次可以用工号、账号名或邮箱登录'); }} />}
      </div>
    </Modal>
  );
}

function ChangePasswordForm(props: { onDone: (newPw: string) => void; avoid: (string | undefined)[] }) {
  const { api, toast } = useSession();
  const [old, setOld] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const problem = passwordProblem(pin, { avoid: props.avoid });
    if (problem) return toast(problem, 'err');
    if (pin !== pin2) return toast('两次输入的新密码不一致', 'err');
    setBusy(true);
    try {
      await api('changePin', { oldPin: old, newPin: pin });
      props.onDone(pin);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Field label="当前密码"><PasswordInput value={old} onChange={setOld} autoFocus autoComplete="current-password" /></Field>
      <Field label="新密码" hint={PASSWORD_HINT}><PasswordInput value={pin} onChange={setPin} /></Field>
      <Field label="再次输入新密码"><PasswordInput value={pin2} onChange={setPin2} /></Field>
      <button className="primary" disabled={busy} onClick={save}>{busy ? '保存中…' : '修改密码'}</button>
    </>
  );
}

function LoginNamesForm(props: { me: CloudStaff; onDone: (s: CloudStaff, pw: string) => void }) {
  const { api, toast } = useSession();
  const [username, setUsername] = useState(props.me.username ?? '');
  const [email, setEmail] = useState(props.me.email ?? '');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!pw) return toast('请输入当前密码以确认', 'err');
    setBusy(true);
    try {
      const r = await api<{ staff: CloudStaff }>('account.update', { password: pw, username: username.trim(), email: email.trim() });
      props.onDone(r.staff, pw);
      setPw('');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <p className="small muted">设置后，登录时除了工号，也可以填账号名或邮箱。留空表示不使用。</p>
      <Field label="账号名（可选）" hint="3–20 位，以字母开头，可用小写字母、数字和 . _ -">
        <input autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value.replace(/\s/g, '').toLowerCase())} placeholder="例如 xiaoli" />
      </Field>
      <Field label="邮箱（可选）">
        <input type="email" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value.trim())} placeholder="例如 name@example.com" />
      </Field>
      <Field label="当前密码（确认是本人）"><PasswordInput value={pw} onChange={setPw} autoComplete="current-password" /></Field>
      <button className="primary" disabled={busy} onClick={save}>{busy ? '保存中…' : '保存'}</button>
    </>
  );
}

function OfflineSection() {
  const { toast, staff } = useSession();
  const saved = useLiveQuery(() => getOfflineDays(), [], DEFAULT_OFFLINE_DAYS);
  const people = useLiveQuery(() => db.offline.orderBy('employeeNo').toArray(), [], []);
  const [days, setDays] = useState<number | null>(null);
  const value = days ?? saved;
  return (
    <section className="panel narrow">
      <h3>断网时离线登录</h3>
      <p className="muted">
        连不上云端时，最近在这台电脑上联网登录过的员工，可以用工号（或账号名、邮箱）和密码离线登录和授权。本机只保存密码的哈希，不保存密码本身。
        每次联网登录时，已停用、改过密码或登录方式、换了身份的员工会被自动移出离线名单。
      </p>
      <Field label="上次联网登录后，允许离线登录的天数（0 = 不允许离线登录）" group>
        <div className="toolbar">
          <input type="number" min={0} max={30} value={value} onChange={(e) => setDays(Number(e.target.value))} style={{ maxWidth: 120 }} />
          <button className="primary" disabled={days === null || days === saved} onClick={async () => {
            await setOfflineDays(value);
            if (value === 0) await clearOffline();
            await audit(staff.id, '离线登录设置', value === 0 ? '关闭离线登录' : `${value} 天`);
            setDays(null);
            toast('已保存');
          }}>保存</button>
        </div>
      </Field>
      <p className="small muted">
        本机离线名单（{people.length} 人）：{people.length ? people.map((p) => `${p.name}（${p.employeeNo}）`).join('、') : '无'}
      </p>
      {people.length > 0 && (
        <button className="ghost" onClick={async () => { await clearOffline(); await audit(staff.id, '清除离线名单', `${people.length} 人`); toast('已清除，联网登录后会重新记录'); }}>
          清除本机离线名单
        </button>
      )}
    </section>
  );
}

function CloudSection() {
  const { toast, staff } = useSession();
  const [url, setUrl] = useState(getCloudUrl());
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const u = normalizeCloudUrl(url);
      await cloud('ping', {}, u);
      setCloudUrl(u);
      await audit(staff.id, '修改云端地址', u);
      toast('已连接并保存，下次登录生效');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel narrow">
      <h3>云端（CloudBase）</h3>
      <p className="muted">员工登录、授权和账号都由这个地址的云函数验证。只有在更换云环境时才需要修改。</p>
      <Field label="云函数 pos-api 的 HTTP 访问地址" group>
        <div className="toolbar">
          <input spellCheck={false} value={url} onChange={(e) => setUrl(e.target.value)} />
          <button className="primary" disabled={busy || url.trim() === getCloudUrl()} onClick={save}>测试并保存</button>
        </div>
      </Field>
    </section>
  );
}
