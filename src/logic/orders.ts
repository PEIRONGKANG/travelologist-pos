import { audit, db, nextNo } from '../db';
import type { MemberCard, Order, OrderLine, PayMethod, Payment, Refund } from '../types';
import { addDays, dayOf, dayRange, uid, yuan } from '../util';
import { cardValid, costOf, priceCart, punchRecognised, recipeFor, type CartItem } from './pricing';

export const PAY_LABEL: Record<PayMethod, string> = {
  cash: '现金',
  wechat: '微信',
  alipay: '支付宝',
  campus: '校园卡',
};

export const COMP_REASONS = ['员工餐', '客诉补偿', '试饮 / 活动', '招待', '其他'];

export interface CheckoutInput {
  items: CartItem[];
  memberId?: string;
  discountRate: number | null;
  payments: Payment[];
  staffId: string;
  note: string;
  comp?: { reason: string; note: string; authorizerId: string };
}

/** Record a sale: redeem punch cards, deduct stock, snapshot cost. Everything in one transaction. */
export async function checkout(input: CheckoutInput): Promise<Order> {
  if (!input.items.length) throw new Error('订单是空的');
  const now = Date.now();
  const day = dayOf(now);
  const no = await nextNo('order', day);
  const priced = priceCart(input.items, input.comp ? null : input.discountRate);
  let order!: Order;

  await db.transaction('rw', [db.orders, db.cards, db.ingredients, db.audit], async () => {
    const ings = new Map((await db.ingredients.toArray()).map((i) => [i.id, i]));
    const cardUpdates = new Map<string, MemberCard>();
    const lines: OrderLine[] = [];

    for (const pl of priced) {
      const { item } = pl;
      let punchRevenue = 0;
      if (item.punchCardId && item.punchUses > 0) {
        if (input.comp) throw new Error('免单订单不能同时核销次卡');
        const card = cardUpdates.get(item.punchCardId) ?? (await db.cards.get(item.punchCardId));
        if (!card || !cardValid(card, now) || card.productId !== item.product.id)
          throw new Error(`次卡不可用：${item.product.name}`);
        if (card.memberId !== input.memberId) throw new Error('次卡不属于当前会员');
        const used = card.usedUses + item.punchUses;
        if (used > card.totalUses) throw new Error(`次卡剩余次数不足：${card.name}`);
        punchRevenue = punchRecognised(card, used) - punchRecognised(card, card.usedUses);
        cardUpdates.set(card.id, { ...card, usedUses: used });
      }
      const unitCost = costOf(item.product, item.options, ings);
      for (const r of recipeFor(item.product, item.options)) {
        const ing = ings.get(r.ingredientId);
        if (ing) ing.stock -= r.qty * item.qty;
      }
      lines.push({
        id: uid(),
        kind: 'product',
        productId: item.product.id,
        name: item.product.name,
        options: item.options,
        qty: item.qty,
        unitPrice: pl.unitPrice,
        gross: pl.gross,
        discount: pl.discount,
        punchCovered: pl.punchCovered,
        punchCardId: item.punchCardId,
        punchUses: item.punchCardId ? item.punchUses : 0,
        punchRevenue,
        net: input.comp ? 0 : pl.net,
        cost: Math.round(unitCost * item.qty),
      });
    }

    const sum = (f: (l: OrderLine) => number) => lines.reduce((s, l) => s + f(l), 0);
    const due = priced.reduce((s, l) => s + l.net, 0);
    const total = input.comp ? 0 : due;
    const paid = input.payments.reduce((s, p) => s + p.amount, 0);
    if (!input.comp && paid !== total) throw new Error('收款金额与应收不一致');

    order = {
      id: uid(), no, type: 'sale', createdAt: now, day, staffId: input.staffId, memberId: input.memberId,
      lines,
      gross: sum((l) => l.gross),
      discount: sum((l) => l.discount),
      punchCovered: sum((l) => l.punchCovered),
      comp: input.comp ? due : 0,
      total,
      payments: input.comp ? [] : input.payments,
      status: input.comp ? 'comped' : 'paid',
      compInfo: input.comp,
      cost: sum((l) => l.cost),
      note: input.note,
    };
    await db.orders.add(order);
    await db.cards.bulkPut([...cardUpdates.values()]);
    await db.ingredients.bulkPut([...ings.values()]);
    if (input.comp) {
      await audit(input.staffId, '整单免单', `${no} 免单 ${yuan(due)}，原因：${input.comp.reason}${input.comp.note ? '（' + input.comp.note + '）' : ''}`, input.comp.authorizerId);
    }
  });
  return order;
}

/** Whole-order refund. Punch-card uses are returned to the card. */
export async function refundOrder(order: Order, p: {
  method: PayMethod; reason: string; note: string; operatorId: string; authorizerId: string; restock: boolean;
}): Promise<Refund> {
  if (order.status !== 'paid') throw new Error('该订单不能退款');
  const now = Date.now();
  const day = dayOf(now);
  const no = await nextNo('refund', day);
  let refund!: Refund;
  await db.transaction('rw', [db.orders, db.cards, db.refunds, db.ingredients, db.products, db.audit], async () => {
    const fresh = await db.orders.get(order.id);
    if (!fresh || fresh.status !== 'paid') throw new Error('该订单已处理');
    for (const l of fresh.lines) {
      if (l.punchCardId && l.punchUses) {
        const c = await db.cards.get(l.punchCardId);
        if (c) await db.cards.put({ ...c, usedUses: Math.max(0, c.usedUses - l.punchUses) });
      }
    }
    if (p.restock) {
      const ings = new Map((await db.ingredients.toArray()).map((i) => [i.id, i]));
      for (const l of fresh.lines) {
        const prod = l.productId ? await db.products.get(l.productId) : undefined;
        if (!prod) continue;
        for (const r of recipeFor(prod, l.options)) {
          const ing = ings.get(r.ingredientId);
          if (ing) ing.stock += r.qty * l.qty;
        }
      }
      await db.ingredients.bulkPut([...ings.values()]);
    }
    const revenueReversed = fresh.lines.reduce((s, l) => s + l.net + l.punchRevenue, 0);
    refund = {
      id: uid(), no, kind: 'order', orderId: fresh.id, createdAt: now, day,
      amount: fresh.total, method: p.method, reason: p.reason, note: p.note,
      operatorId: p.operatorId, authorizerId: p.authorizerId, revenueReversed,
      costReversed: p.restock ? fresh.cost : 0,
    };
    await db.refunds.add(refund);
    await db.orders.put({ ...fresh, status: 'refunded', refundId: refund.id });
    await audit(p.operatorId, '订单退款', `${fresh.no} 退款 ${yuan(fresh.total)}（${PAY_LABEL[p.method]}），原因：${p.reason}`, p.authorizerId);
  });
  return refund;
}

/** Card validity: from the purchase day through the end of day `validDays - 1` after it. */
export function expiryFor(purchaseTs: number, validDays: number) {
  return dayRange(addDays(dayOf(purchaseTs), validDays))[0];
}

export interface CardSaleInput {
  memberId: string;
  kind: 'punch' | 'discount';
  name: string;
  price: number;
  validDays: number;
  productId?: string;
  planId?: string;
  uses?: number;
  tierId?: string;
  rate?: number;
  payments: Payment[];
  staffId: string;
}

/** Sell a punch card or discount card. A punch card's price is prepaid (预收), recognised as it is used. */
export async function sellCard(input: CardSaleInput): Promise<{ order: Order; card: MemberCard }> {
  const now = Date.now();
  const day = dayOf(now);
  const no = await nextNo('order', day);
  const paid = input.payments.reduce((s, p) => s + p.amount, 0);
  if (paid !== input.price) throw new Error('收款金额与卡价不一致');
  const orderId = uid();
  const card: MemberCard = {
    id: uid(), memberId: input.memberId, kind: input.kind, name: input.name,
    productId: input.productId, planId: input.planId,
    totalUses: input.kind === 'punch' ? input.uses ?? 0 : 0, usedUses: 0,
    tierId: input.tierId, rate: input.rate, price: input.price,
    purchasedAt: now, expiresAt: expiryFor(now, input.validDays), status: 'active', orderId,
  };
  const line: OrderLine = {
    id: uid(), kind: input.kind === 'punch' ? 'punch_card' : 'discount_card', productId: input.productId,
    name: input.name, options: [], qty: 1, unitPrice: input.price, gross: input.price, discount: 0,
    punchCovered: 0, punchUses: 0, punchRevenue: 0, net: input.price, cost: 0, cardId: card.id,
  };
  const order: Order = {
    id: orderId, no, type: 'card', createdAt: now, day, staffId: input.staffId, memberId: input.memberId,
    lines: [line], gross: input.price, discount: 0, punchCovered: 0, comp: 0, total: input.price,
    payments: input.payments, status: 'paid', cost: 0, note: '',
  };
  await db.transaction('rw', [db.orders, db.cards, db.audit], async () => {
    await db.orders.add(order);
    await db.cards.add(card);
    await audit(input.staffId, '售卡', `${no} ${input.name} ${yuan(input.price)}`);
  });
  return { order, card };
}

/** What a punch card's unused uses are worth: price − revenue already recognised. */
export function punchRemaining(card: MemberCard) {
  const uses = card.totalUses - card.usedUses;
  return { uses, value: card.price - punchRecognised(card, card.usedUses) };
}

/** Proportional punch-card refund with a filled-in refund slip. */
export async function refundPunchCard(card: MemberCard, p: {
  amount: number; method: PayMethod; reason: string; note: string; applicant: string; contact: string;
  operatorId: string; authorizerId: string;
}): Promise<Refund> {
  const now = Date.now();
  const day = dayOf(now);
  const no = await nextNo('refund', day);
  let refund!: Refund;
  await db.transaction('rw', [db.cards, db.refunds, db.audit], async () => {
    const fresh = await db.cards.get(card.id);
    if (!fresh || fresh.status !== 'active' || fresh.kind !== 'punch') throw new Error('该次卡不能退款');
    const rem = punchRemaining(fresh);
    if (p.amount < 0 || p.amount > rem.value) throw new Error(`退款金额不能超过剩余价值 ${yuan(rem.value)}`);
    refund = {
      id: uid(), no, kind: 'punch_card', cardId: fresh.id, createdAt: now, day, amount: p.amount,
      method: p.method, reason: p.reason, note: p.note, operatorId: p.operatorId, authorizerId: p.authorizerId,
      remainingValue: rem.value, remainingUses: rem.uses, applicant: p.applicant, contact: p.contact,
    };
    await db.refunds.add(refund);
    await db.cards.put({ ...fresh, status: 'refunded', refundId: refund.id });
    await audit(p.operatorId, '次卡退款', `${no} ${fresh.name} 剩余 ${rem.uses} 次，退 ${yuan(p.amount)}（${PAY_LABEL[p.method]}），原因：${p.reason}`, p.authorizerId);
  });
  return refund;
}
