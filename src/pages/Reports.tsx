import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import type { PayMethod } from '../types';
import { useSession, useStaffNames } from '../session';
import { Empty, Tabs } from '../ui/kit';
import { buildReport, punchLiability, type Report } from '../logic/report';
import { PAY_LABEL } from '../logic/orders';
import { addDays, csv, dayRange, fmtTime, pct, saveText, today, yuan, yuanPlain } from '../util';

type Preset = 'today' | 'yesterday' | 'week' | 'month' | 'custom';
const METHODS: PayMethod[] = ['wechat', 'alipay', 'campus', 'cash'];

function rangeFor(p: Preset, from: string, to: string): [string, string] {
  const t = today();
  if (p === 'today') return [t, t];
  if (p === 'yesterday') return [addDays(t, -1), addDays(t, -1)];
  if (p === 'week') {
    const dow = (new Date().getDay() + 6) % 7; // Monday = 0
    return [addDays(t, -dow), t];
  }
  if (p === 'month') return [t.slice(0, 8) + '01', t];
  return from <= to ? [from, to] : [to, from];
}

export function ReportsPage() {
  const { can, toast } = useSession();
  const names = useStaffNames();
  const [preset, setPreset] = useState<Preset>('today');
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [a, b] = rangeFor(preset, from, to);
  const start = dayRange(a)[0];
  const end = dayRange(b)[1];
  const showCost = can('cost.view');
  const [r, setR] = useState<Report | null>(null);
  // Re-run when anything that feeds the report changes.
  const stamp = useLiveQuery(async () => `${await db.orders.count()}|${await db.refunds.count()}|${await db.cards.count()}|${(await db.orders.orderBy('createdAt').last())?.status}`, []);
  useEffect(() => { buildReport(start, end).then(setR); }, [start, end, stamp]);
  const liability = useLiveQuery(() => punchLiability(), [stamp]);

  const exportCsv = async () => {
    if (!r) return;
    const orders = await db.orders.where('createdAt').between(start, end, true, false).toArray();
    const rows: (string | number)[][] = [
      [`Travelologist 营业报表 ${a} 至 ${b}`], [],
      ['项目', '金额(元)'],
      ['确认营收', yuanPlain(r.revenue)],
      ...(showCost ? [['商品成本', yuanPlain(r.cogs)], ['毛利', yuanPlain(r.grossProfit)]] : []),
      ['商品原价合计', yuanPlain(r.gross)], ['会员折扣', yuanPlain(r.discount)], ['次卡抵扣', yuanPlain(r.punchCovered)],
      ['免单金额', yuanPlain(r.comp)], ['商品实收', yuanPlain(r.netSales)],
      ['次卡销售(预收)', yuanPlain(r.punchSold)], ['折扣卡销售', yuanPlain(r.discountSold)],
      ['订单退款', yuanPlain(r.orderRefunds)], ['次卡退款', yuanPlain(r.cardRefunds)],
      ...METHODS.map((m) => [`净收款-${PAY_LABEL[m]}`, yuanPlain(r.netCash[m])]),
      [], ['商品', '数量', '其中次卡', '营收', ...(showCost ? ['成本', '毛利'] : [])],
      ...r.products.map((p) => [p.name, p.qty, p.punchQty, yuanPlain(p.revenue), ...(showCost ? [yuanPlain(p.cost), yuanPlain(p.revenue - p.cost)] : [])]),
      [], ['单号', '时间', '类型', '状态', '内容', '原价', '折扣', '次卡抵扣', '免单', '实收', '支付方式', '收银', ...(showCost ? ['成本'] : [])],
      ...orders.map((o) => [o.no, fmtTime(o.createdAt), o.type === 'card' ? '售卡' : '销售', { paid: '已付', comped: '免单', refunded: '已退款' }[o.status],
        o.lines.map((l) => `${l.name}×${l.qty}`).join(' '), yuanPlain(o.gross), yuanPlain(o.discount), yuanPlain(o.punchCovered), yuanPlain(o.comp), yuanPlain(o.total),
        o.payments.map((p) => `${PAY_LABEL[p.method]}${yuanPlain(p.amount)}${p.ref ? '#' + p.ref : ''}`).join(' '), names.get(o.staffId) ?? '',
        ...(showCost ? [yuanPlain(o.cost)] : [])]),
    ];
    if (await saveText(`营业报表_${a}_${b}.csv`, csv(rows))) toast('已导出');
  };

  const maxHour = Math.max(1, ...(r?.hours.map((h) => h.sales) ?? [1]));

  return (
    <div className="page">
      <div className="page-head">
        <h1>营业报表</h1>
        <div className="btn-row">
          <Tabs value={preset} onChange={setPreset} items={[
            { key: 'today', label: '今天' }, { key: 'yesterday', label: '昨天' }, { key: 'week', label: '本周' },
            { key: 'month', label: '本月' }, { key: 'custom', label: '自定义' },
          ]} />
          {preset === 'custom' && <>
            <input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} />
            <span>至</span>
            <input type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} />
          </>}
          <button className="ghost" onClick={exportCsv}>导出 Excel (CSV)</button>
        </div>
      </div>
      <p className="muted">{a === b ? a : `${a} 至 ${b}`}</p>
      {!r ? <Empty>计算中…</Empty> : (
        <>
          <div className="kpis">
            <div className="kpi main"><small>确认营收</small><b>{yuan(r.revenue)}</b><span>次卡按核销确认，不按售卡</span></div>
            {showCost && <div className="kpi"><small>毛利</small><b>{yuan(r.grossProfit)}</b><span>毛利率 {pct(r.grossProfit, r.revenue)} · 成本 {yuan(r.cogs)}</span></div>}
            <div className="kpi"><small>实际收款（净）</small><b>{yuan(r.netCashTotal)}</b><span>含售卡，已扣退款</span></div>
            <div className="kpi"><small>订单</small><b>{r.saleOrders}</b><span>客单价 {yuan(r.avgTicket)}{r.compOrders ? ` · 免单 ${r.compOrders}` : ''}</span></div>
          </div>

          <div className="report-grid">
            <section className="panel">
              <h3>收款对账</h3>
              <table className="tbl">
                <thead><tr><th>方式</th><th className="r">收款</th><th className="r">退款</th><th className="r">净额</th></tr></thead>
                <tbody>
                  {METHODS.map((m) => (
                    <tr key={m}><td>{PAY_LABEL[m]}</td><td className="r">{yuan(r.collected[m])}</td><td className="r">{yuan(r.refundedByMethod[m])}</td><td className="r"><b>{yuan(r.netCash[m])}</b></td></tr>
                  ))}
                  <tr className="sum"><td>合计</td><td className="r">{yuan(METHODS.reduce((s, m) => s + r.collected[m], 0))}</td><td className="r">{yuan(METHODS.reduce((s, m) => s + r.refundedByMethod[m], 0))}</td><td className="r">{yuan(r.netCashTotal)}</td></tr>
                </tbody>
              </table>
              <p className="small muted">现金净额应与钱箱一致；校园卡净额请与学校结算单核对（订单明细里有 POS 流水号）。</p>
            </section>

            <section className="panel">
              <h3>营收确认</h3>
              <div className="kv">
                <div><span>商品实收</span><b>{yuan(r.revProducts)}</b></div>
                <div><span>次卡核销确认</span><b>{yuan(r.revPunchUse)}</b></div>
                <div><span>折扣卡卡费</span><b>{yuan(r.revDiscountCards)}</b></div>
                {r.revExpired !== 0 && <div><span>过期次卡余值</span><b>{yuan(r.revExpired)}</b></div>}
                {r.revCardRefundGap !== 0 && <div><span>次卡退款差额</span><b>{yuan(r.revCardRefundGap)}</b></div>}
                {r.revOrderRefunds !== 0 && <div><span>订单退款冲减</span><b>{yuan(r.revOrderRefunds)}</b></div>}
                <div className="total"><span>确认营收</span><b>{yuan(r.revenue)}</b></div>
              </div>
              <h4 className="sec">预收款（不计入当期营收）</h4>
              <div className="kv">
                <div><span>售出次卡 {r.punchSoldCount} 张</span><b>{yuan(r.punchSold)}</b></div>
                {r.cardRefundCount > 0 && <div><span>次卡退款 {r.cardRefundCount} 笔</span><b>{yuan(-(r.cardRefunds))}</b></div>}
                {liability && <div><span>当前全部未核销次卡（{liability.count} 张 / {liability.uses} 次）</span><b>{yuan(liability.value)}</b></div>}
              </div>
            </section>

            <section className="panel">
              <h3>销售构成</h3>
              <div className="kv">
                <div><span>商品原价合计</span><b>{yuan(r.gross)}</b></div>
                <div><span>会员折扣</span><b>{yuan(-(r.discount))}</b></div>
                <div><span>次卡抵扣</span><b>{yuan(-(r.punchCovered))}</b></div>
                <div><span>整单免单</span><b>{yuan(-(r.comp))}</b></div>
                <div className="total"><span>商品实收</span><b>{yuan(r.netSales)}</b></div>
                {r.orderRefundCount > 0 && <div><span>订单退款 {r.orderRefundCount} 笔</span><b>{yuan(-(r.orderRefunds))}</b></div>}
                <div><span>新增会员</span><b>{r.newMembers}</b></div>
                <div><span>售出折扣卡</span><b>{r.discountSoldCount} 张</b></div>
              </div>
            </section>

            <section className="panel">
              <h3>免单</h3>
              {r.compByReason.length ? (
                <table className="tbl">
                  <thead><tr><th>原因</th><th className="r">单数</th><th className="r">免单金额</th>{showCost && <th className="r">原料成本</th>}</tr></thead>
                  <tbody>{r.compByReason.map((c) => (
                    <tr key={c.reason}><td>{c.reason}</td><td className="r">{c.count}</td><td className="r">{yuan(c.amount)}</td>{showCost && <td className="r">{yuan(c.cost)}</td>}</tr>
                  ))}</tbody>
                </table>
              ) : <Empty>无免单</Empty>}
            </section>
          </div>

          <section className="panel">
            <h3>分时段销售</h3>
            {r.hours.length ? (
              <div className="hours">
                {r.hours.map((h) => (
                  <div key={h.hour} className="hour-row">
                    <span>{String(h.hour).padStart(2, '0')}:00</span>
                    <div className="bar"><i style={{ width: `${(h.sales / maxHour) * 100}%` }} /></div>
                    <span className="r">{yuan(h.sales)}</span><span className="small muted">{h.orders} 单</span>
                  </div>
                ))}
              </div>
            ) : <Empty>无销售</Empty>}
          </section>

          <section className="panel">
            <h3>商品销售排行</h3>
            <table className="tbl">
              <thead><tr><th>商品</th><th className="r">数量</th><th className="r">其中次卡</th><th className="r">营收</th>{showCost && <><th className="r">成本</th><th className="r">毛利</th><th className="r">毛利率</th></>}</tr></thead>
              <tbody>
                {r.products.map((p) => (
                  <tr key={p.productId}>
                    <td>{p.name}</td><td className="r">{p.qty}</td><td className="r">{p.punchQty || '—'}</td><td className="r">{yuan(p.revenue)}</td>
                    {showCost && <><td className="r">{yuan(p.cost)}</td><td className="r">{yuan(p.revenue - p.cost)}</td><td className="r">{pct(p.revenue - p.cost, p.revenue)}</td></>}
                  </tr>
                ))}
              </tbody>
            </table>
            {!r.products.length && <Empty>无销售</Empty>}
          </section>
        </>
      )}
    </div>
  );
}
