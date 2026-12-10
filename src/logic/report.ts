import { db } from '../db';
import type { PayMethod } from '../types';
import { cardValid, punchRecognised } from './pricing';
import { punchRemaining } from './orders';

export interface ProductRow {
  productId: string;
  name: string;
  qty: number;
  punchQty: number;
  revenue: number;
  cost: number;
}

export interface Report {
  start: number;
  end: number;
  // Sales
  saleOrders: number;
  compOrders: number;
  gross: number;
  discount: number;
  punchCovered: number;
  comp: number;
  netSales: number;
  avgTicket: number;
  // Money in / out by method (sales + card sales − refunds)
  collected: Record<PayMethod, number>;
  refundedByMethod: Record<PayMethod, number>;
  netCash: Record<PayMethod, number>;
  netCashTotal: number;
  // Cards
  punchSold: number;
  punchSoldCount: number;
  discountSold: number;
  discountSoldCount: number;
  // Revenue recognition
  revProducts: number;
  revPunchUse: number;
  revDiscountCards: number;
  revExpired: number;
  revCardRefundGap: number;
  revOrderRefunds: number;
  revenue: number;
  // Cost
  cogs: number;
  compCost: number;
  grossProfit: number;
  // Detail
  orderRefunds: number;
  orderRefundCount: number;
  cardRefunds: number;
  cardRefundCount: number;
  products: ProductRow[];
  hours: { hour: number; orders: number; sales: number }[];
  compByReason: { reason: string; count: number; amount: number; cost: number }[];
  newMembers: number;
}

const zero = (): Record<PayMethod, number> => ({ cash: 0, wechat: 0, alipay: 0, campus: 0 });

/** Business report for [start, end). Revenue is recognised, not just collected: punch-card sales are prepaid. */
export async function buildReport(start: number, end: number): Promise<Report> {
  const orders = await db.orders.where('createdAt').between(start, end, true, false).toArray();
  const refunds = await db.refunds.where('createdAt').between(start, end, true, false).toArray();
  const expiring = await db.cards.where('expiresAt').between(start, end, true, false).toArray();
  const newMembers = await db.members.filter((m) => m.createdAt >= start && m.createdAt < end).count();

  const r: Report = {
    start, end, saleOrders: 0, compOrders: 0, gross: 0, discount: 0, punchCovered: 0, comp: 0, netSales: 0, avgTicket: 0,
    collected: zero(), refundedByMethod: zero(), netCash: zero(), netCashTotal: 0,
    punchSold: 0, punchSoldCount: 0, discountSold: 0, discountSoldCount: 0,
    revProducts: 0, revPunchUse: 0, revDiscountCards: 0, revExpired: 0, revCardRefundGap: 0, revOrderRefunds: 0, revenue: 0,
    cogs: 0, compCost: 0, grossProfit: 0,
    orderRefunds: 0, orderRefundCount: 0, cardRefunds: 0, cardRefundCount: 0,
    products: [], hours: [], compByReason: [], newMembers,
  };
  const prod = new Map<string, ProductRow>();
  const hours = new Map<number, { orders: number; sales: number }>();
  const comp = new Map<string, { count: number; amount: number; cost: number }>();

  for (const o of orders) {
    for (const p of o.payments) r.collected[p.method] += p.amount;
    if (o.type === 'card') {
      for (const l of o.lines) {
        if (l.kind === 'punch_card') { r.punchSold += l.net; r.punchSoldCount++; }
        else { r.discountSold += l.net; r.discountSoldCount++; r.revDiscountCards += l.net; }
      }
      continue;
    }
    // Sale orders count on the day they were made, even if refunded later; the refund is booked on its own day.
    if (o.status === 'comped') {
      r.compOrders++;
      const k = o.compInfo?.reason ?? '其他';
      const c = comp.get(k) ?? { count: 0, amount: 0, cost: 0 };
      c.count++; c.amount += o.comp; c.cost += o.cost;
      comp.set(k, c);
      r.compCost += o.cost;
    } else r.saleOrders++;
    r.gross += o.gross;
    r.discount += o.discount;
    r.punchCovered += o.punchCovered;
    r.comp += o.comp;
    r.netSales += o.total;
    r.cogs += o.cost;
    const h = new Date(o.createdAt).getHours();
    const hh = hours.get(h) ?? { orders: 0, sales: 0 };
    hh.orders++; hh.sales += o.total;
    hours.set(h, hh);
    for (const l of o.lines) {
      r.revProducts += l.net;
      r.revPunchUse += l.punchRevenue;
      const key = l.productId ?? l.name;
      const row = prod.get(key) ?? { productId: key, name: l.name, qty: 0, punchQty: 0, revenue: 0, cost: 0 };
      row.qty += l.qty;
      row.punchQty += l.punchUses;
      row.revenue += l.net + l.punchRevenue;
      row.cost += l.cost;
      prod.set(key, row);
    }
  }

  for (const f of refunds) {
    r.refundedByMethod[f.method] += f.amount;
    if (f.kind === 'order') {
      r.orderRefunds += f.amount; r.orderRefundCount++;
      r.revOrderRefunds -= f.revenueReversed ?? f.amount;
      r.cogs -= f.costReversed ?? 0;
    } else {
      r.cardRefunds += f.amount; r.cardRefundCount++;
      // Any part of the unused value not paid back becomes revenue.
      r.revCardRefundGap += (f.remainingValue ?? f.amount) - f.amount;
    }
  }

  // Punch cards that expired in the period (expiry = midnight after the last valid day) with uses left: the unused value is recognised (breakage).
  for (const c of expiring) {
    if (c.kind !== 'punch' || c.status !== 'active' || c.usedUses >= c.totalUses) continue;
    r.revExpired += c.price - punchRecognised(c, c.usedUses);
  }

  for (const m of Object.keys(r.collected) as PayMethod[]) {
    r.netCash[m] = r.collected[m] - r.refundedByMethod[m];
    r.netCashTotal += r.netCash[m];
  }
  r.revenue = r.revProducts + r.revPunchUse + r.revDiscountCards + r.revExpired + r.revCardRefundGap + r.revOrderRefunds;
  r.grossProfit = r.revenue - r.cogs;
  r.avgTicket = r.saleOrders ? Math.round(r.netSales / r.saleOrders) : 0;
  r.products = [...prod.values()].sort((a, b) => b.qty - a.qty);
  r.hours = [...hours.entries()].sort((a, b) => a[0] - b[0]).map(([hour, v]) => ({ hour, ...v }));
  r.compByReason = [...comp.entries()].map(([reason, v]) => ({ reason, ...v }));
  return r;
}

/** Prepaid punch-card value not yet used, as of now: the store owes this in drinks. */
export async function punchLiability() {
  const cards = await db.cards.where('status').equals('active').toArray();
  let value = 0, uses = 0, count = 0;
  for (const c of cards) {
    if (c.kind !== 'punch' || !cardValid(c)) continue;
    const rem = punchRemaining(c);
    value += rem.value; uses += rem.uses; count++;
  }
  return { value, uses, count };
}
