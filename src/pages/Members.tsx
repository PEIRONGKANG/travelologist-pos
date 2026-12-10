import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { audit, db } from '../db';
import type { DiscountTier, Member, MemberCard, PayMethod, Refund } from '../types';
import { useSession, useStaffNames } from '../session';
import { Empty, Field, Modal, MoneyInput, NumInput, Tabs } from '../ui/kit';
import { printNodeNow, RefundSlip } from '../ui/receipt';
import { cardValid } from '../logic/pricing';
import { PAY_LABEL, punchRemaining, refundPunchCard, sellCard } from '../logic/orders';
import { fmtDate, fmtTime, rateLabel, uid, yuan } from '../util';
import { PayDialog } from './Pos';

const phoneOk = (p: string) => /^\d{6,15}$/.test(p);

/** Find or register a member; used at the till. */
export function MemberPicker(props: { onClose: () => void; onPick: (m: Member) => void }) {
  const { toast } = useSession();
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const results = useLiveQuery(async () => {
    const s = q.trim();
    if (!s) return [];
    return db.members.filter((m) => m.phone.includes(s) || m.studentId === s || (!!m.name && m.name.includes(s))).limit(20).toArray();
  }, [q], [] as Member[]);
  if (creating) return <MemberForm initialPhone={/^\d+$/.test(q) ? q : ''} onClose={() => setCreating(false)} onSaved={(m) => { toast('已登记会员'); props.onPick(m); }} />;
  return (
    <Modal title="选择会员" onClose={props.onClose} width={480}
      footer={<button className="ghost" onClick={() => setCreating(true)}>+ 登记新会员</button>}>
      <input className="big-input" autoFocus placeholder="手机号 / 学号 / 姓名" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="pick-list">
        {results.map((m) => (
          <button key={m.id} onClick={() => props.onPick(m)}>
            <b>{m.name || '未填姓名'}</b><span>{m.phone}</span>{m.studentId && <small>学号 {m.studentId}</small>}
          </button>
        ))}
        {q && !results.length && <Empty>没有找到，可登记为新会员</Empty>}
      </div>
    </Modal>
  );
}

function MemberForm(props: { member?: Member; initialPhone?: string; onClose: () => void; onSaved: (m: Member) => void }) {
  const { staff, toast } = useSession();
  const [m, setM] = useState<Member>(props.member ?? { id: uid(), phone: props.initialPhone ?? '', name: '', studentId: '', note: '', createdAt: Date.now() });
  const save = async () => {
    if (!phoneOk(m.phone)) return toast('请填写正确的手机号', 'err');
    const dup = await db.members.where('phone').equals(m.phone).first();
    if (dup && dup.id !== m.id) return toast('该手机号已登记', 'err');
    await db.members.put(m);
    await audit(staff.id, props.member ? '编辑会员' : '登记会员', `${m.name} ${m.phone}`);
    props.onSaved(m);
  };
  return (
    <Modal title={props.member ? '编辑会员' : '登记会员'} onClose={props.onClose} width={440}
      footer={<button className="primary" onClick={save}>保存</button>}>
      <Field label="手机号"><input autoFocus inputMode="numeric" value={m.phone} onChange={(e) => setM({ ...m, phone: e.target.value.trim() })} /></Field>
      <Field label="姓名"><input value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} /></Field>
      <Field label="学号（可选）"><input value={m.studentId} onChange={(e) => setM({ ...m, studentId: e.target.value.trim() })} /></Field>
      <Field label="备注"><input value={m.note} onChange={(e) => setM({ ...m, note: e.target.value })} /></Field>
    </Modal>
  );
}

export function MembersPage() {
  const [tab, setTab] = useState<'members' | 'tiers'>('members');
  return (
    <div className="page">
      <div className="page-head">
        <h1>会员</h1>
        <Tabs value={tab} onChange={setTab} items={[{ key: 'members', label: '会员与卡' }, { key: 'tiers', label: '折扣卡档位' }]} />
      </div>
      {tab === 'members' ? <MemberList /> : <TierList />}
    </div>
  );
}

function MemberList() {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const members = useLiveQuery(async () => {
    const s = q.trim();
    const all = await db.members.reverse().sortBy('createdAt');
    return s ? all.filter((m) => m.phone.includes(s) || m.name.includes(s) || m.studentId.includes(s)) : all;
  }, [q], [] as Member[]);
  const cards = useLiveQuery(() => db.cards.toArray(), [], [] as MemberCard[]);
  const selected = members.find((m) => m.id === sel);

  return (
    <div className="split">
      <div className="list-col">
        <div className="toolbar">
          <input className="search" placeholder="搜索手机号 / 姓名 / 学号" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="primary" onClick={() => setAdding(true)}>+ 登记</button>
        </div>
        <div className="rows">
          {members.map((m) => {
            const mine = cards.filter((c) => c.memberId === m.id && cardValid(c));
            return (
              <button key={m.id} className={'row ' + (sel === m.id ? 'on' : '')} onClick={() => setSel(m.id)}>
                <div><b>{m.name || '未填姓名'}</b> <span className="muted">{m.phone}</span></div>
                <div className="small muted">{mine.length ? mine.map((c) => c.name).join('、') : '无有效卡'}</div>
              </button>
            );
          })}
          {!members.length && <Empty>还没有会员</Empty>}
        </div>
      </div>
      <div className="detail-col">
        {selected ? <MemberDetail member={selected} /> : <Empty>选择左侧会员查看详情、售卡、退卡</Empty>}
      </div>
      {adding && <MemberForm onClose={() => setAdding(false)} onSaved={(m) => { setAdding(false); setSel(m.id); }} />}
    </div>
  );
}

function MemberDetail(props: { member: Member }) {
  const m = props.member;
  const { can, authorize, staff, toast } = useSession();
  const cards = useLiveQuery(() => db.cards.where('memberId').equals(m.id).reverse().sortBy('purchasedAt'), [m.id], [] as MemberCard[]);
  const orders = useLiveQuery(() => db.orders.where('memberId').equals(m.id).reverse().sortBy('createdAt'), [m.id], []);
  const [editing, setEditing] = useState(false);
  const [selling, setSelling] = useState<'punch' | 'discount' | null>(null);
  const [refunding, setRefunding] = useState<MemberCard | null>(null);
  const now = Date.now();

  return (
    <div className="detail">
      <div className="detail-head">
        <div>
          <h2>{m.name || '未填姓名'}</h2>
          <p className="muted">{m.phone}{m.studentId && ` · 学号 ${m.studentId}`} · 登记于 {fmtDate(m.createdAt)}</p>
          {m.note && <p className="small">{m.note}</p>}
        </div>
        <div className="btn-row">
          <button className="ghost" onClick={() => setEditing(true)}>编辑</button>
          {can('card.sell') && <button className="primary" onClick={() => setSelling('punch')}>售次卡</button>}
          {can('card.sell') && <button className="primary" onClick={() => setSelling('discount')}>办折扣卡</button>}
        </div>
      </div>

      <h3>会员卡</h3>
      <div className="cards">
        {cards.map((c) => {
          const valid = cardValid(c, now);
          const rem = c.kind === 'punch' ? punchRemaining(c) : null;
          const status = c.status === 'refunded' ? '已退' : now >= c.expiresAt ? '已过期' : c.kind === 'punch' && rem!.uses === 0 ? '已用完' : '有效';
          return (
            <div key={c.id} className={'mcard ' + c.kind + (valid ? '' : ' dead')}>
              <div className="mc-top"><b>{c.name}</b><span className="tag">{status}</span></div>
              {c.kind === 'punch' ? (
                <>
                  <div className="mc-big">{rem!.uses}<small> / {c.totalUses} 次</small></div>
                  <div className="small">购卡 {yuan(c.price)} · 剩余价值 {yuan(rem!.value)}</div>
                </>
              ) : (
                <>
                  <div className="mc-big">{rateLabel(c.rate!)}</div>
                  <div className="small">办卡 {yuan(c.price)}</div>
                </>
              )}
              <div className="small muted">有效期至 {fmtDate(c.expiresAt - 1)}</div>
              {c.kind === 'punch' && c.status === 'active' && rem!.uses > 0 && (
                <button className="link sm" onClick={() => setRefunding(c)}>按比例退卡</button>
              )}
            </div>
          );
        })}
        {!cards.length && <Empty>暂无会员卡</Empty>}
      </div>

      <h3>消费记录</h3>
      <table className="tbl">
        <thead><tr><th>时间</th><th>单号</th><th>内容</th><th className="r">金额</th><th>状态</th></tr></thead>
        <tbody>
          {orders.slice(0, 50).map((o) => (
            <tr key={o.id}>
              <td>{fmtTime(o.createdAt)}</td><td>{o.no}</td>
              <td>{o.lines.map((l) => `${l.name}×${l.qty}`).join('、')}</td>
              <td className="r">{yuan(o.total)}</td>
              <td>{{ paid: '已付', comped: '免单', refunded: '已退款' }[o.status]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!orders.length && <Empty>暂无消费</Empty>}

      {editing && <MemberForm member={m} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />}
      {selling && <SellCardDialog member={m} kind={selling} onClose={() => setSelling(null)} />}
      {refunding && (
        <PunchRefundDialog card={refunding} member={m} onClose={() => setRefunding(null)}
          onSubmit={async (f) => {
            const who = await authorize('card.refund', '次卡退款 · 授权', { confirm: true });
            if (!who) return null;
            try {
              const r = await refundPunchCard(refunding, { ...f, operatorId: staff.id, authorizerId: who.id });
              toast('退卡完成');
              return r;
            } catch (e) {
              toast((e as Error).message, 'err');
              return null;
            }
          }} />
      )}
    </div>
  );
}

function SellCardDialog(props: { member: Member; kind: 'punch' | 'discount'; onClose: () => void }) {
  const { staff, toast } = useSession();
  const products = useLiveQuery(() => db.products.filter((p) => p.active && p.punchPlans.some((pl) => pl.active)).toArray(), [], []);
  const tiers = useLiveQuery(() => db.discountTiers.filter((t) => t.active).toArray(), [], [] as DiscountTier[]);
  const [choice, setChoice] = useState<string>('');
  const [paying, setPaying] = useState(false);

  type Opt = { id: string; label: string; sub: string; price: number; run: (pay: Parameters<typeof sellCard>[0]['payments']) => ReturnType<typeof sellCard> };
  const options: Opt[] = props.kind === 'punch'
    ? products.flatMap((p) => p.punchPlans.filter((pl) => pl.active).map((pl) => ({
        id: pl.id, label: `${p.name} ${pl.name}`, sub: `${pl.uses} 次 · 有效 ${pl.validDays} 天 · 单次 ${yuan(Math.round(pl.price / pl.uses))}`, price: pl.price,
        run: (payments) => sellCard({ memberId: props.member.id, kind: 'punch', name: `${p.name}${pl.name}`, price: pl.price, validDays: pl.validDays,
          productId: p.id, planId: pl.id, uses: pl.uses, payments, staffId: staff.id }),
      })))
    : tiers.sort((a, b) => b.rate - a.rate).map((t) => ({
        id: t.id, label: `${t.name}（${rateLabel(t.rate)}）`, sub: `有效 ${t.validDays} 天`, price: t.price,
        run: (payments) => sellCard({ memberId: props.member.id, kind: 'discount', name: t.name, price: t.price, validDays: t.validDays,
          tierId: t.id, rate: t.rate, payments, staffId: staff.id }),
      }));
  const opt = options.find((o) => o.id === choice);

  const complete = async (payments: Parameters<Opt['run']>[0]) => {
    if (!opt) return;
    try {
      await opt.run(payments);
      toast(`已售出：${opt.label}`);
      props.onClose();
    } catch (e) { toast((e as Error).message, 'err'); }
  };

  if (paying && opt) return <PayDialog title={`收款 · ${opt.label}`} total={opt.price} onClose={() => setPaying(false)} onPaid={complete} />;
  return (
    <Modal title={props.kind === 'punch' ? '售次卡' : '办折扣卡'} onClose={props.onClose} width={520}
      footer={<button className="primary big" disabled={!opt} onClick={() => (opt!.price > 0 ? setPaying(true) : complete([]))}>
        {opt ? (opt.price > 0 ? `收款 ${yuan(opt.price)}` : '确认办理（免费）') : '请选择'}
      </button>}>
      <p className="muted">会员：{props.member.name} {props.member.phone}</p>
      <div className="pick-list">
        {options.map((o) => (
          <button key={o.id} className={choice === o.id ? 'on' : ''} onClick={() => setChoice(o.id)}>
            <b>{o.label}</b><span>{yuan(o.price)}</span><small>{o.sub}</small>
          </button>
        ))}
        {!options.length && <Empty>{props.kind === 'punch' ? '还没有商品开通次卡。请在「菜单」编辑商品时添加次卡方案。' : '没有可用的折扣档位'}</Empty>}
      </div>
      {props.kind === 'punch' && <p className="small muted">次卡收款计入「预收款」，顾客每核销一次才确认一次营收。</p>}
    </Modal>
  );
}

function PunchRefundDialog(props: {
  card: MemberCard; member: Member; onClose: () => void;
  onSubmit: (f: { amount: number; method: PayMethod; reason: string; note: string; applicant: string; contact: string }) => Promise<Refund | null>;
}) {
  const rem = punchRemaining(props.card);
  const names = useStaffNames();
  const storeName = useLiveQuery(async () => ((await db.settings.get('storeName'))?.value as string) ?? 'Travelologist', [], 'Travelologist');
  const [amount, setAmount] = useState(rem.value);
  const [method, setMethod] = useState<PayMethod>('wechat');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [applicant, setApplicant] = useState(props.member.name);
  const [contact, setContact] = useState(props.member.phone);
  const [done, setDone] = useState<Refund | null>(null);
  const ok = !isNaN(amount) && amount >= 0 && amount <= rem.value && reason.trim() && applicant.trim() && contact.trim();

  if (done) {
    const slip = <RefundSlip refund={done} card={props.card} member={props.member} store={storeName} names={names} />;
    return (
      <Modal title="退卡完成 · 退款单" onClose={props.onClose} width={440}
        footer={<><button className="ghost" onClick={() => printNodeNow(slip)}>打印退款单</button><button className="primary" onClick={props.onClose}>完成</button></>}>
        {slip}
      </Modal>
    );
  }
  return (
    <Modal title="次卡退款单" onClose={props.onClose} width={520}
      footer={<button className="warn big" disabled={!ok} onClick={async () => {
        const r = await props.onSubmit({ amount, method, reason: reason.trim(), note: note.trim(), applicant: applicant.trim(), contact: contact.trim() });
        if (r) setDone(r);
      }}>提交并授权退款</button>}>
      <div className="slip-grid">
        <div><small>卡名</small><b>{props.card.name}</b></div>
        <div><small>购卡金额</small><b>{yuan(props.card.price)}</b></div>
        <div><small>已用 / 总次数</small><b>{props.card.usedUses} / {props.card.totalUses}</b></div>
        <div><small>剩余价值（按比例）</small><b>{yuan(rem.value)}</b></div>
      </div>
      <p className="small muted">按比例退款 = 购卡金额 × 剩余次数 ÷ 总次数。实退金额可以下调（例如扣手续费），差额计入营收；不能高于剩余价值。</p>
      <Field label="实退金额"><MoneyInput value={amount} onChange={setAmount} /></Field>
      <Field label="退款方式" group>
        <div className="chips">
          {(['wechat', 'alipay', 'cash', 'campus'] as PayMethod[]).map((m) => (
            <button key={m} className={'chip ' + (method === m ? 'on' : '')} onClick={() => setMethod(m)}>{PAY_LABEL[m]}</button>
          ))}
        </div>
      </Field>
      <div className="two">
        <Field label="申请人"><input value={applicant} onChange={(e) => setApplicant(e.target.value)} /></Field>
        <Field label="联系电话"><input value={contact} onChange={(e) => setContact(e.target.value)} /></Field>
      </div>
      <Field label="退款原因（必填）"><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="例如：毕业离校" /></Field>
      <Field label="备注"><textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Modal>
  );
}

function TierList() {
  const { authorize, toast, staff } = useSession();
  const tiers = useLiveQuery(() => db.discountTiers.toArray(), [], [] as DiscountTier[]);
  const [edit, setEdit] = useState<DiscountTier | null>(null);
  const [authBy, setAuthBy] = useState('');
  const open = async (t?: DiscountTier) => {
    const who = await authorize('discount.manage', t ? '修改折扣档位 · 项目经理授权' : '新增折扣档位 · 项目经理授权');
    if (!who) return;
    setAuthBy(who.id);
    setEdit(t ?? { id: uid(), name: '', rate: 85, price: 0, validDays: 365, active: true, createdBy: who.id, createdAt: Date.now() });
  };
  const save = async () => {
    if (!edit) return;
    if (!edit.name.trim() || !(edit.rate > 0 && edit.rate < 100)) return toast('请填写名称，折扣在 1–99 之间', 'err');
    await db.discountTiers.put({ ...edit, name: edit.name.trim() });
    await audit(staff.id, '折扣档位', `${edit.name} ${rateLabel(edit.rate)} 卡价 ${yuan(edit.price)} ${edit.active ? '启用' : '停用'}`, authBy);
    setEdit(null);
    toast('已保存');
  };
  return (
    <div className="panel">
      <div className="toolbar">
        <p className="muted">新增或修改折扣档位需要门店项目经理授权。已办出的卡不受修改影响。</p>
        <button className="primary" onClick={() => open()}>+ 新增档位</button>
      </div>
      <table className="tbl">
        <thead><tr><th>名称</th><th>折扣</th><th className="r">办卡价</th><th>有效期</th><th>状态</th><th></th></tr></thead>
        <tbody>
          {tiers.sort((a, b) => b.rate - a.rate).map((t) => (
            <tr key={t.id}>
              <td>{t.name}</td><td>{rateLabel(t.rate)}</td><td className="r">{yuan(t.price)}</td><td>{t.validDays} 天</td>
              <td>{t.active ? '启用' : '停用'}</td>
              <td className="r"><button className="link" onClick={() => open(t)}>修改</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {edit && (
        <Modal title="折扣档位" onClose={() => setEdit(null)} width={420} footer={<button className="primary" onClick={save}>保存</button>}>
          <Field label="名称"><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="例如：85折卡" /></Field>
          <Field label="折扣（顾客支付的百分比）" hint={`= ${rateLabel(edit.rate)}`}><NumInput value={edit.rate} onChange={(n) => setEdit({ ...edit, rate: Math.round(n) })} /></Field>
          <Field label="办卡价（0 = 免费）"><MoneyInput value={edit.price} onChange={(n) => setEdit({ ...edit, price: isNaN(n) ? 0 : n })} /></Field>
          <Field label="有效天数"><NumInput value={edit.validDays} onChange={(n) => setEdit({ ...edit, validDays: Math.max(1, Math.round(n)) })} /></Field>
          <label className="check"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> 启用（可办理）</label>
        </Modal>
      )}
    </div>
  );
}
