import { useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ALL_TABLES, audit, db, setSetting } from '../db';
import { cloud, getCloudUrl, normalizeCloudUrl, setCloudUrl } from '../cloud';
import { useSession } from '../session';
import { Field, Modal } from '../ui/kit';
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
        <p className="small muted">Travelologist POS 0.3.0 · 登录由云端验证，业务数据保存在本机</p>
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

/** Change my own PIN; checked and stored in the cloud. Open to every account. */
export function PinDialog(props: { onClose: () => void }) {
  const { api, toast } = useSession();
  const [old, setOld] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!/^\d{4,8}$/.test(pin)) return toast('新 PIN 须为 4–8 位数字', 'err');
    if (pin !== pin2) return toast('两次输入不一致', 'err');
    setBusy(true);
    try {
      await api('changePin', { oldPin: old, newPin: pin });
      toast('PIN 已修改');
      props.onClose();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const f = (v: string, set: (s: string) => void, auto?: boolean) => (
    <input type="password" inputMode="numeric" autoFocus={auto} value={v} onChange={(e) => set(e.target.value.replace(/\D/g, ''))} />
  );
  return (
    <Modal title="修改我的 PIN" onClose={props.onClose} width={380} footer={<button className="primary" disabled={busy} onClick={save}>保存</button>}>
      <Field label="原 PIN">{f(old, setOld, true)}</Field>
      <Field label="新 PIN（4–8 位数字，不要用重复或连续的数字）">{f(pin, setPin)}</Field>
      <Field label="再次输入新 PIN">{f(pin2, setPin2)}</Field>
    </Modal>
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
