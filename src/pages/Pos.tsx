import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import type { Member, MemberCard, Order, PayMethod, Payment, Product, SelectedOption } from '../types';
import { useSession, useStaffNames } from '../session';
import { Empty, Field, Modal, MoneyInput } from '../ui/kit';
import { printNodeNow, Receipt } from '../ui/receipt';
import { bestDiscount, cardValid, cartTotals, priceCart, unitPriceOf, type CartItem } from '../logic/pricing';
import { checkout, COMP_REASONS, PAY_LABEL } from '../logic/orders';
import { rateLabel, uid, yuan } from '../util';
import { MemberPicker } from './Members';

export function PosPage() {
  const { staff, can, authorize, toast } = useSession();
  const categories = useLiveQuery(() => db.categories.orderBy('sort').toArray(), [], []);
  const products = useLiveQuery(() => db.products.orderBy('sort').filter((p) => p.active).toArray(), [], []);
  const storeName = useLiveQuery(async () => ((await db.settings.get('storeName'))?.value as string) ?? 'Travelologist', [], 'Travelologist');
  const names = useStaffNames();

  const [cat, setCat] = useState<string>('all');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [member, setMember] = useState<Member | null>(null);
  const [note, setNote] = useState('');
  const [optFor, setOptFor] = useState<Product | null>(null);
  const [pickMember, setPickMember] = useState(false);
  const [paying, setPaying] = useState(false);
  const [comping, setComping] = useState(false);
  const [done, setDone] = useState<Order | null>(null);
  const [search, setSearch] = useState('');

  const cards = useLiveQuery(
    () => (member ? db.cards.where('memberId').equals(member.id).toArray() : Promise.resolve([] as MemberCard[])),
    [member?.id], [] as MemberCard[],
  );
  const discountCard = bestDiscount(cards);
  const punchCards = cards.filter((c) => c.kind === 'punch' && cardValid(c));

  const priced = useMemo(() => priceCart(cart, discountCard?.rate ?? null), [cart, discountCard?.rate]);
  const totals = cartTotals(priced);

  const shown = products.filter((p) =>
    (cat === 'all' || p.categoryId === cat) && (!search || p.name.includes(search.trim())));

  const addProduct = (p: Product, options: SelectedOption[]) => {
    const sig = p.id + '|' + options.map((o) => o.optionId).sort().join(',');
    setCart((c) => {
      const i = c.findIndex((x) => x.key.startsWith(sig + '#') && !x.punchCardId);
      if (i >= 0) return c.map((x, j) => (j === i ? { ...x, qty: x.qty + 1 } : x));
      return [...c, { key: sig + '#' + uid(), product: p, options, qty: 1, punchUses: 0 }];
    });
  };

  const onProduct = (p: Product) => {
    if (p.soldOut) return toast(`${p.name} 已沽清`, 'err');
    if (p.optionGroups.length) setOptFor(p);
    else addProduct(p, []);
  };

  /** Uses of a card already claimed by other cart lines. */
  const usedElsewhere = (cardId: string, key: string) =>
    cart.filter((x) => x.key !== key && x.punchCardId === cardId).reduce((s, x) => s + x.punchUses, 0);

  const setQty = (key: string, qty: number) =>
    setCart((c) => qty <= 0 ? c.filter((x) => x.key !== key) : c.map((x) => {
      if (x.key !== key) return x;
      const card = punchCards.find((pc) => pc.id === x.punchCardId);
      const cap = card ? card.totalUses - card.usedUses - usedElsewhere(card.id, key) : 0;
      return { ...x, qty, punchUses: x.punchCardId ? Math.min(qty, cap) : 0 };
    }));

  const togglePunch = (item: CartItem) => {
    if (item.punchCardId) {
      setCart((c) => c.map((x) => (x.key === item.key ? { ...x, punchCardId: undefined, punchUses: 0 } : x)));
      return;
    }
    const card = punchCards.find((pc) => pc.productId === item.product.id
      && pc.totalUses - pc.usedUses - usedElsewhere(pc.id, item.key) > 0);
    if (!card) return toast('该会员没有此商品的可用次卡', 'err');
    const left = card.totalUses - card.usedUses - usedElsewhere(card.id, item.key);
    setCart((c) => c.map((x) => (x.key === item.key ? { ...x, punchCardId: card.id, punchUses: Math.min(x.qty, left) } : x)));
  };

  const clearMember = () => {
    setMember(null);
    setCart((c) => c.map((x) => ({ ...x, punchCardId: undefined, punchUses: 0 })));
  };

  const reset = () => {
    setCart([]); setMember(null); setNote('');
  };

  const [busy, setBusy] = useState(false);
  const finish = async (payments: Payment[], comp?: { reason: string; note: string; authorizerId: string }) => {
    if (busy) return;
    setBusy(true);
    try {
      const order = await checkout({
        items: cart, memberId: member?.id, discountRate: discountCard?.rate ?? null,
        payments, staffId: staff.id, note, comp,
      });
      setPaying(false); setComping(false);
      setDone(order);
      reset();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  const startComp = () => {
    if (!cart.length) return;
    if (cart.some((x) => x.punchCardId)) return toast('免单前请先取消次卡核销', 'err');
    setComping(true);
  };

  return (
    <div className="pos">
      <section className="pos-menu">
        <div className="pos-top">
          <div className="cats">
            <button className={cat === 'all' ? 'on' : ''} onClick={() => setCat('all')}>全部</button>
            {categories.map((c) => (
              <button key={c.id} className={cat === c.id ? 'on' : ''} onClick={() => setCat(c.id)}>{c.name}</button>
            ))}
          </div>
          <input className="search" placeholder="搜索商品" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="grid">
          {shown.map((p) => (
            <button key={p.id} className={'prod ' + (p.soldOut ? 'out' : '')} onClick={() => onProduct(p)}>
              <span className="pname">{p.name}</span>
              <span className="pprice">{yuan(p.price)}</span>
              {p.soldOut && <span className="tag red">沽清</span>}
              {member && punchCards.some((c) => c.productId === p.id) && <span className="tag blue">有次卡</span>}
            </button>
          ))}
          {!shown.length && <Empty>没有商品。请在「菜单」中添加。</Empty>}
        </div>
      </section>

      <section className="pos-cart">
        <div className="member-box">
          {member ? (
            <>
              <div>
                <b>{member.name || '会员'}</b> <span className="muted">{member.phone}</span>
                <div className="member-tags">
                  {discountCard ? <span className="tag gold">{discountCard.name} · {rateLabel(discountCard.rate!)}</span> : <span className="muted small">无折扣卡</span>}
                  {punchCards.map((c) => <span key={c.id} className="tag blue">{c.name} 余{c.totalUses - c.usedUses}次</span>)}
                </div>
              </div>
              <button className="ghost sm" onClick={clearMember}>移除</button>
            </>
          ) : (
            <button className="member-add" onClick={() => setPickMember(true)}>+ 会员（手机号 / 学号）</button>
          )}
        </div>

        <div className="cart-lines">
          {priced.map(({ item, gross, discount, punchCovered, net }) => (
            <div key={item.key} className="cart-line">
              <div className="cl-main">
                <div className="cl-name">{item.product.name}</div>
                {item.options.length > 0 && <div className="cl-opts">{item.options.map((o) => o.name).join(' / ')}</div>}
                <div className="cl-meta">
                  {yuan(unitPriceOf(item.product, item.options))}
                  {punchCovered > 0 && <span className="tag blue">次卡 ×{item.punchUses}</span>}
                  {discount > 0 && <span className="tag gold">折 {yuan(-(discount))}</span>}
                </div>
                {member && punchCards.some((c) => c.productId === item.product.id) && (
                  <button className="link sm" onClick={() => togglePunch(item)}>{item.punchCardId ? '取消次卡' : '用次卡核销'}</button>
                )}
              </div>
              <div className="qty">
                <button onClick={() => setQty(item.key, item.qty - 1)} aria-label="减少">−</button>
                <span>{item.qty}</span>
                <button onClick={() => setQty(item.key, item.qty + 1)} aria-label="增加">+</button>
              </div>
              <div className="cl-amt">
                {net !== gross && <s>{yuan(gross)}</s>}
                <b>{yuan(net)}</b>
              </div>
            </div>
          ))}
          {!cart.length && <Empty>点击左侧商品开始点单</Empty>}
        </div>

        <div className="cart-foot">
          <input className="note" placeholder="订单备注（少冰、打包…）" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="sum-row"><span>原价</span><span>{yuan(totals.gross)}</span></div>
          {totals.punchCovered > 0 && <div className="sum-row"><span>次卡抵扣</span><span>{yuan(-(totals.punchCovered))}</span></div>}
          {totals.discount > 0 && <div className="sum-row"><span>会员折扣</span><span>{yuan(-(totals.discount))}</span></div>}
          <div className="sum-row total"><span>应收</span><span>{yuan(totals.net)}</span></div>
          <div className="cart-actions">
            <button className="ghost" disabled={!cart.length} onClick={reset}>清空</button>
            <button className="warn" disabled={!cart.length} onClick={startComp}>整单免单</button>
            <button className="primary big" disabled={!cart.length}
              onClick={() => (totals.net === 0 ? finish([]) : setPaying(true))}>
              {totals.net === 0 ? '确认（无需付款）' : `收款 ${yuan(totals.net)}`}
            </button>
          </div>
        </div>
      </section>

      {optFor && <OptionDialog product={optFor} onClose={() => setOptFor(null)} onAdd={(o) => { addProduct(optFor, o); setOptFor(null); }} />}
      {pickMember && <MemberPicker onClose={() => setPickMember(false)} onPick={(m) => { setMember(m); setPickMember(false); }} />}
      {paying && <PayDialog total={totals.net} onClose={() => setPaying(false)} onPaid={(p) => finish(p)} />}
      {comping && (
        <CompDialog
          amount={totals.gross - totals.punchCovered}
          onClose={() => setComping(false)}
          onConfirm={async (reason, compNote) => {
            const who = await authorize('order.comp', '整单免单 · 项目经理授权', { confirm: true });
            if (!who) return;
            await finish([], { reason, note: compNote, authorizerId: who.id });
          }}
        />
      )}
      {done && (
        <Modal title={done.status === 'comped' ? '已免单' : '收款成功'} onClose={() => setDone(null)} width={400}
          footer={<>
            <button className="ghost" onClick={() => printNodeNow(<Receipt order={done} store={storeName} staff={names.get(done.staffId)} />)}>打印小票</button>
            <button className="primary" autoFocus onClick={() => setDone(null)}>下一单</button>
          </>}>
          <Receipt order={done} store={storeName} staff={names.get(done.staffId)} />
        </Modal>
      )}
      {!can('pos.sell') && <div className="empty">无收银权限</div>}
    </div>
  );
}

function OptionDialog(props: { product: Product; onClose: () => void; onAdd: (o: SelectedOption[]) => void }) {
  const p = props.product;
  const [sel, setSel] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(p.optionGroups.map((g) => [g.id, g.required && !g.multi && g.options[0] ? [g.options[0].id] : []])));
  const chosen: SelectedOption[] = p.optionGroups.flatMap((g) =>
    (sel[g.id] ?? []).map((oid) => {
      const o = g.options.find((x) => x.id === oid)!;
      return { groupId: g.id, optionId: o.id, name: o.name, price: o.price };
    }));
  const missing = p.optionGroups.filter((g) => g.required && !(sel[g.id] ?? []).length);
  const toggle = (gid: string, oid: string, multi: boolean) =>
    setSel((s) => {
      const cur = s[gid] ?? [];
      if (multi) return { ...s, [gid]: cur.includes(oid) ? cur.filter((x) => x !== oid) : [...cur, oid] };
      return { ...s, [gid]: [oid] };
    });
  return (
    <Modal title={p.name} onClose={props.onClose} width={480}
      footer={<button className="primary big" disabled={missing.length > 0} onClick={() => props.onAdd(chosen)}>
        加入 · {yuan(unitPriceOf(p, chosen))}
      </button>}>
      {p.optionGroups.map((g) => (
        <div key={g.id} className="opt-group">
          <h4>{g.name}{g.required ? '' : '（可选）'}{g.multi ? ' · 可多选' : ''}</h4>
          <div className="chips">
            {g.options.map((o) => (
              <button key={o.id} className={'chip ' + ((sel[g.id] ?? []).includes(o.id) ? 'on' : '')}
                onClick={() => toggle(g.id, o.id, g.multi)}>
                {o.name}{o.price ? ` +${(o.price / 100).toString()}` : ''}
              </button>
            ))}
          </div>
        </div>
      ))}
    </Modal>
  );
}

const METHODS: PayMethod[] = ['wechat', 'alipay', 'campus', 'cash'];

export function PayDialog(props: { total: number; onClose: () => void; onPaid: (p: Payment[]) => void; title?: string }) {
  const [payments, setPayments] = useState<Payment[]>([]);
  const paid = payments.reduce((s, p) => s + p.amount, 0);
  const remaining = props.total - paid;
  const [method, setMethod] = useState<PayMethod>('wechat');
  const [amount, setAmount] = useState(remaining);
  const [tendered, setTendered] = useState<number>(NaN);
  const [campusOk, setCampusOk] = useState(false);
  const [ref, setRef] = useState('');

  const pick = (m: PayMethod) => {
    setMethod(m); setAmount(remaining); setTendered(NaN); setCampusOk(false); setRef('');
  };
  const amt = isNaN(amount) ? 0 : amount;
  const change = method === 'cash' && !isNaN(tendered) ? tendered - amt : 0;
  const valid = amt > 0 && amt <= remaining
    && (method !== 'cash' || isNaN(tendered) || tendered >= amt)
    && (method !== 'campus' || campusOk);

  const add = () => {
    if (!valid) return;
    const p: Payment = { method, amount: amt };
    if (method === 'cash' && !isNaN(tendered)) p.tendered = tendered;
    if (method === 'campus' && ref) p.ref = ref;
    const next = [...payments, p];
    const left = props.total - next.reduce((s, x) => s + x.amount, 0);
    if (left === 0) props.onPaid(next);
    else {
      setPayments(next); setAmount(left); setTendered(NaN); setCampusOk(false); setRef('');
    }
  };

  return (
    <Modal title={props.title ?? '收款'} onClose={props.onClose} width={520}
      footer={<button className="primary big" disabled={!valid} onClick={add}>
        {amt === remaining ? '确认收款' : `先收 ${yuan(amt)}，余下继续`}
      </button>}>
      <div className="pay-due">
        <span>待收</span><b>{yuan(remaining)}</b>
        {payments.length > 0 && <small>已收 {payments.map((p) => `${PAY_LABEL[p.method]} ${yuan(p.amount)}`).join('，')}</small>}
      </div>
      <div className="methods">
        {METHODS.map((m) => (
          <button key={m} className={'method ' + m + (method === m ? ' on' : '')} onClick={() => pick(m)}>{PAY_LABEL[m]}</button>
        ))}
      </div>
      <Field label="本次收款金额" hint="组合支付时可改小，余额继续用其他方式收">
        <MoneyInput value={amount} onChange={setAmount} />
      </Field>
      {method === 'cash' && (
        <>
          <Field label="顾客付现（可不填）"><MoneyInput value={tendered} onChange={setTendered} autoFocus /></Field>
          {!isNaN(tendered) && <div className={'change ' + (change < 0 ? 'err' : '')}>找零 <b>{yuan(Math.max(0, change))}</b>{change < 0 && '（付现不足）'}</div>}
          <div className="quick-cash">
            {[amt, Math.ceil(amt / 1000) * 1000, Math.ceil(amt / 5000) * 5000, 10000].filter((v, i, a) => v > 0 && a.indexOf(v) === i).map((v) => (
              <button key={v} className="chip" onClick={() => setTendered(v)}>{yuan(v)}</button>
            ))}
          </div>
        </>
      )}
      {method === 'campus' && (
        <div className="campus-box">
          <p>请在<b>学校校园卡 POS 机</b>上输入金额并刷卡：</p>
          <div className="campus-amt">{yuan(amt)}</div>
          <Field label="POS 小票流水号后几位（建议填写，便于对账）"><input value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
          <label className="check"><input type="checkbox" checked={campusOk} onChange={(e) => setCampusOk(e.target.checked)} />
            已核对：校园卡 POS 机显示扣款成功，金额 {yuan(amt)}</label>
        </div>
      )}
      {(method === 'wechat' || method === 'alipay') && (
        <p className="muted">请扫描顾客付款码或让顾客扫店内收款码，确认到账后点「确认收款」。</p>
      )}
    </Modal>
  );
}

function CompDialog(props: { amount: number; onClose: () => void; onConfirm: (reason: string, note: string) => void }) {
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const needNote = reason === '其他';
  return (
    <Modal title="整单免单" onClose={props.onClose} width={460}
      footer={<button className="warn big" disabled={!reason || (needNote && !note.trim())}
        onClick={() => props.onConfirm(reason, note.trim())}>项目经理授权并免单</button>}>
      <div className="pay-due warn"><span>免单金额</span><b>{yuan(props.amount)}</b></div>
      <p className="muted">免单只能由门店项目经理授权，金额与原料成本照常计入报表，并写入操作日志。</p>
      <Field label="免单原因" group>
        <div className="chips">
          {COMP_REASONS.map((r) => (
            <button key={r} className={'chip ' + (reason === r ? 'on' : '')} onClick={() => setReason(r)}>{r}</button>
          ))}
        </div>
      </Field>
      <Field label={needNote ? '说明（必填）' : '说明（可选）'}>
        <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Modal>
  );
}
