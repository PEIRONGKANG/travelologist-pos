import { createPortal } from 'react-dom';
import { useEffect, useState, type ReactNode } from 'react';
import type { Member, MemberCard, Order, Refund } from '../types';
import { fmtTime, yuan } from '../util';
import { PAY_LABEL } from '../logic/orders';

let printNode: HTMLElement | null = null;
const listeners = new Set<(n: ReactNode) => void>();

/** Mount once: receives what to print. */
export function PrintHost() {
  const [node, setNode] = useState<ReactNode>(null);
  useEffect(() => {
    listeners.add(setNode);
    return () => void listeners.delete(setNode);
  }, []);
  if (!printNode) {
    printNode = document.createElement('div');
    printNode.id = 'print-root';
    document.body.appendChild(printNode);
  }
  return createPortal(node, printNode);
}

export function printNodeNow(n: ReactNode) {
  listeners.forEach((l) => l(n));
  setTimeout(() => {
    try { window.print(); } catch { /* printing unavailable */ }
  }, 60);
}

export function Receipt(props: { order: Order; store: string; staff?: string; member?: Member }) {
  const o = props.order;
  return (
    <div className="receipt">
      <h4>{props.store}</h4>
      <p>单号 {o.no}</p>
      <p>{fmtTime(o.createdAt)} · 收银 {props.staff ?? ''}</p>
      {props.member && <p>会员 {props.member.name || ''} {props.member.phone.replace(/(\d{3})\d{4}(\d+)/, '$1****$2')}</p>}
      <hr />
      {o.lines.map((l) => (
        <div key={l.id} className="r-line">
          <div className="r-row"><span>{l.name} ×{l.qty}</span><span>{yuan(l.gross)}</span></div>
          {l.options.length > 0 && <div className="r-sub">{l.options.map((x) => x.name).join(' / ')}</div>}
          {l.punchUses > 0 && <div className="r-sub">次卡核销 {l.punchUses} 次 {yuan(-(l.punchCovered))}</div>}
          {l.discount > 0 && <div className="r-sub">会员折扣 {yuan(-(l.discount))}</div>}
        </div>
      ))}
      <hr />
      {o.comp > 0 && <div className="r-row"><span>整单免单</span><span>{yuan(-(o.comp))}</span></div>}
      <div className="r-row r-big"><span>实收</span><span>{yuan(o.total)}</span></div>
      {o.payments.map((p, i) => (
        <div key={i} className="r-row"><span>{PAY_LABEL[p.method]}</span><span>{yuan(p.amount)}</span></div>
      ))}
      {o.payments.filter((p) => p.tendered).map((p, i) => (
        <div key={'c' + i} className="r-row"><span>收现 / 找零</span><span>{yuan(p.tendered!)} / {yuan(p.tendered! - p.amount)}</span></div>
      ))}
      {o.status === 'refunded' && <p className="r-flag">已退款</p>}
      <hr />
      <p className="r-thanks">谢谢光临，旅途愉快</p>
    </div>
  );
}

export function RefundSlip(props: { refund: Refund; card?: MemberCard; member?: Member; store: string; names: Map<string, string> }) {
  const f = props.refund;
  return (
    <div className="receipt slip">
      <h4>{props.store} · 次卡退款单</h4>
      <p>单号 {f.no}</p>
      <p>{fmtTime(f.createdAt)}</p>
      <hr />
      <div className="r-row"><span>会员</span><span>{props.member?.name} {props.member?.phone}</span></div>
      <div className="r-row"><span>卡名</span><span>{props.card?.name}</span></div>
      <div className="r-row"><span>购卡金额</span><span>{yuan(props.card?.price ?? 0)}</span></div>
      <div className="r-row"><span>总次数 / 已用</span><span>{props.card?.totalUses} / {props.card ? props.card.totalUses - (f.remainingUses ?? 0) : ''}</span></div>
      <div className="r-row"><span>剩余次数</span><span>{f.remainingUses}</span></div>
      <div className="r-row"><span>剩余价值</span><span>{yuan(f.remainingValue ?? 0)}</span></div>
      <div className="r-row r-big"><span>退款金额</span><span>{yuan(f.amount)}</span></div>
      <div className="r-row"><span>退款方式</span><span>{PAY_LABEL[f.method]}</span></div>
      <hr />
      <p>申请人：{f.applicant}　电话：{f.contact}</p>
      <p>原因：{f.reason}</p>
      {f.note && <p>备注：{f.note}</p>}
      <p>经办：{props.names.get(f.operatorId)}　授权：{props.names.get(f.authorizerId)}</p>
      <div className="sign">顾客签字：</div>
    </div>
  );
}
