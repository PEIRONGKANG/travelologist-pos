import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import type { Order, PayMethod } from '../types';
import { useSession, useStaffNames } from '../session';
import { Empty, Field, Modal } from '../ui/kit';
import { printNodeNow, Receipt } from '../ui/receipt';
import { PAY_LABEL, refundOrder } from '../logic/orders';
import { addDays, fmtHM, fmtTime, today, yuan } from '../util';

const STATUS: Record<Order['status'], string> = { paid: '已付', comped: '免单', refunded: '已退款' };

export function OrdersPage() {
  const { can, authorize, staff, toast } = useSession();
  const names = useStaffNames();
  const [day, setDay] = useState(today());
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [refunding, setRefunding] = useState(false);
  const storeName = useLiveQuery(async () => ((await db.settings.get('storeName'))?.value as string) ?? 'Travelologist', [], 'Travelologist');
  const orders = useLiveQuery(() => db.orders.where('day').equals(day).reverse().sortBy('createdAt'), [day], [] as Order[]);
  const members = useLiveQuery(async () => new Map((await db.members.toArray()).map((m) => [m.id, m])), [], new Map());
  const shown = orders.filter((o) => !q || o.no.includes(q) || o.lines.some((l) => l.name.includes(q)));
  const o = orders.find((x) => x.id === sel);
  const refund = useLiveQuery(() => (o?.refundId ? db.refunds.get(o.refundId) : undefined), [o?.refundId]);

  return (
    <div className="page">
      <div className="page-head">
        <h1>订单</h1>
        <div className="btn-row">
          <button className="ghost sm" onClick={() => setDay(addDays(day, -1))}>‹ 前一天</button>
          <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
          <button className="ghost sm" onClick={() => setDay(addDays(day, 1))}>后一天 ›</button>
          <button className="ghost sm" onClick={() => setDay(today())}>今天</button>
        </div>
      </div>
      <div className="split">
        <div className="list-col">
          <div className="toolbar"><input className="search" placeholder="单号 / 商品" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <div className="rows">
            {shown.map((x) => (
              <button key={x.id} className={'row ' + (sel === x.id ? 'on' : '')} onClick={() => setSel(x.id)}>
                <div className="row-top">
                  <b>{x.no.slice(-4)}</b>
                  <span className="muted">{fmtHM(x.createdAt)}</span>
                  {x.type === 'card' && <span className="tag blue">售卡</span>}
                  {x.status !== 'paid' && <span className={'tag ' + (x.status === 'comped' ? 'gold' : 'red')}>{STATUS[x.status]}</span>}
                  <b className="push">{yuan(x.total)}</b>
                </div>
                <div className="small muted ellipsis">{x.lines.map((l) => `${l.name}×${l.qty}`).join('、')}</div>
              </button>
            ))}
            {!shown.length && <Empty>当天没有订单</Empty>}
          </div>
        </div>
        <div className="detail-col">
          {o ? (
            <div className="detail">
              <div className="detail-head">
                <div>
                  <h2>{o.no} <span className="tag">{STATUS[o.status]}</span></h2>
                  <p className="muted">{fmtTime(o.createdAt)} · 收银 {names.get(o.staffId)}{o.memberId && ` · 会员 ${members.get(o.memberId)?.name ?? ''} ${members.get(o.memberId)?.phone ?? ''}`}</p>
                </div>
                <div className="btn-row">
                  <button className="ghost" onClick={() => printNodeNow(<Receipt order={o} store={storeName} staff={names.get(o.staffId)} member={o.memberId ? members.get(o.memberId) : undefined} />)}>补打小票</button>
                  {o.status === 'paid' && o.type === 'sale' && <button className="warn" onClick={() => setRefunding(true)}>整单退款</button>}
                </div>
              </div>
              <table className="tbl">
                <thead><tr><th>商品</th><th className="r">数量</th><th className="r">原价</th><th className="r">次卡</th><th className="r">折扣</th><th className="r">实收</th>{can('cost.view') && <th className="r">成本</th>}</tr></thead>
                <tbody>
                  {o.lines.map((l) => (
                    <tr key={l.id}>
                      <td>{l.name}{l.options.length > 0 && <div className="small muted">{l.options.map((x) => x.name).join(' / ')}</div>}</td>
                      <td className="r">{l.qty}</td><td className="r">{yuan(l.gross)}</td>
                      <td className="r">{l.punchUses ? `${l.punchUses}次` : '—'}</td>
                      <td className="r">{l.discount ? yuan(l.discount) : '—'}</td>
                      <td className="r">{yuan(l.net)}</td>
                      {can('cost.view') && <td className="r">{yuan(l.cost)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="kv">
                {o.comp > 0 && <div><span>免单</span><b>{yuan(o.comp)} · {o.compInfo?.reason}{o.compInfo?.note && `（${o.compInfo.note}）`} · 授权 {names.get(o.compInfo?.authorizerId ?? '')}</b></div>}
                <div><span>实收</span><b>{yuan(o.total)}</b></div>
                <div><span>支付</span><b>{o.payments.length ? o.payments.map((p) => `${PAY_LABEL[p.method]} ${yuan(p.amount)}${p.ref ? `（流水 ${p.ref}）` : ''}`).join('，') : '—'}</b></div>
                {o.note && <div><span>备注</span><b>{o.note}</b></div>}
                {refund && <div><span>退款</span><b>{refund.no} · {fmtTime(refund.createdAt)} · {PAY_LABEL[refund.method]} {yuan(refund.amount)} · {refund.reason} · 授权 {names.get(refund.authorizerId)}</b></div>}
              </div>
              {o.type === 'card' && o.status === 'paid' && <p className="small muted">售卡订单不在此退款：次卡请到「会员」中按比例退卡。</p>}
            </div>
          ) : <Empty>选择订单查看明细</Empty>}
        </div>
      </div>
      {refunding && o && (
        <RefundDialog order={o} onClose={() => setRefunding(false)} onSubmit={async (f) => {
          const who = await authorize('order.refund', '订单退款 · 授权', { confirm: true });
          if (!who) return;
          try {
            await refundOrder(o, { ...f, operatorId: staff.id, authorizerId: who.id });
            toast('已退款');
            setRefunding(false);
          } catch (e) { toast((e as Error).message, 'err'); }
        }} />
      )}
    </div>
  );
}

function RefundDialog(props: { order: Order; onClose: () => void; onSubmit: (f: { method: PayMethod; reason: string; note: string; restock: boolean }) => void }) {
  const main = [...props.order.payments].sort((a, b) => b.amount - a.amount)[0]?.method ?? 'cash';
  const [method, setMethod] = useState<PayMethod>(main);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [restock, setRestock] = useState(false);
  return (
    <Modal title={`整单退款 · ${props.order.no}`} onClose={props.onClose} width={460}
      footer={<button className="warn big" disabled={!reason.trim()} onClick={() => props.onSubmit({ method, reason: reason.trim(), note: note.trim(), restock })}>授权并退款 {yuan(props.order.total)}</button>}>
      <p className="muted">退款金额 {yuan(props.order.total)}。已核销的次卡次数会退回会员卡。</p>
      <Field label="退款方式" group>
        <div className="chips">
          {(['wechat', 'alipay', 'campus', 'cash'] as PayMethod[]).map((m) => (
            <button key={m} className={'chip ' + (method === m ? 'on' : '')} onClick={() => setMethod(m)}>{PAY_LABEL[m]}</button>
          ))}
        </div>
      </Field>
      <Field label="原因（必填）"><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="例如：点错单、出品问题" /></Field>
      <Field label="备注"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <label className="check"><input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)} /> 未制作，原料退回库存</label>
    </Modal>
  );
}
