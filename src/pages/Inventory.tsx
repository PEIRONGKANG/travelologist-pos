import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { audit, db } from '../db';
import type { Ingredient, Product, Purchase } from '../types';
import { useSession, useStaffNames } from '../session';
import { Empty, Field, Modal, MoneyInput, NumInput, Tabs } from '../ui/kit';
import { costOf } from '../logic/pricing';
import { fmtTime, pct, uid, yuan } from '../util';

/** Unit cost can be fractional cents: show e.g. ¥0.014/ml. */
const unitCost = (c: number) => '¥' + (c / 100).toFixed(c < 100 ? 4 : 2).replace(/0+$/, '').replace(/\.$/, '');

export function InventoryPage() {
  const [tab, setTab] = useState<'ings' | 'purchases' | 'costs'>('ings');
  const { can } = useSession();
  return (
    <div className="page">
      <div className="page-head">
        <h1>原料与成本</h1>
        <Tabs value={tab} onChange={setTab} items={[
          { key: 'ings', label: '原料库存' },
          { key: 'purchases', label: '进货记录' },
          ...(can('cost.view') ? [{ key: 'costs' as const, label: '产品成本' }] : []),
        ]} />
      </div>
      {tab === 'ings' && <Ingredients />}
      {tab === 'purchases' && <Purchases />}
      {tab === 'costs' && <Costs />}
    </div>
  );
}

function Ingredients() {
  const { can } = useSession();
  const ings = useLiveQuery(() => db.ingredients.toArray(), [], [] as Ingredient[]);
  const [edit, setEdit] = useState<Ingredient | null>(null);
  const [buy, setBuy] = useState<Ingredient | null>(null);
  const [count, setCount] = useState<Ingredient | null>(null);
  const showCost = can('cost.view');
  return (
    <div className="panel">
      <div className="toolbar">
        <p className="muted">售出商品时按配方自动扣减库存；进货时按加权平均更新单价。</p>
        <button className="primary" onClick={() => setEdit({ id: uid(), name: '', unit: 'g', avgCost: 0, stock: 0, yieldRate: 1, lowStock: 0 })}>+ 新增原料</button>
      </div>
      <table className="tbl">
        <thead><tr><th>原料</th><th className="r">库存</th>{showCost && <th className="r">加权单价</th>}<th className="r">出成率</th><th className="r">预警线</th><th></th></tr></thead>
        <tbody>
          {ings.map((i) => (
            <tr key={i.id} className={i.stock <= i.lowStock ? 'alert' : ''}>
              <td><b>{i.name}</b></td>
              <td className="r">{+i.stock.toFixed(2)} {i.unit}{i.stock <= i.lowStock && <span className="tag red">需补货</span>}</td>
              {showCost && <td className="r">{unitCost(i.avgCost)}/{i.unit}</td>}
              <td className="r">{Math.round(i.yieldRate * 100)}%</td>
              <td className="r">{i.lowStock} {i.unit}</td>
              <td className="r nowrap">
                <button className="link" onClick={() => setBuy(i)}>进货</button>
                <button className="link" onClick={() => setCount(i)}>盘点</button>
                <button className="link" onClick={() => setEdit({ ...i })}>编辑</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!ings.length && <Empty>还没有原料</Empty>}
      {edit && <IngredientDialog ing={edit} onClose={() => setEdit(null)} />}
      {buy && <PurchaseDialog ing={buy} onClose={() => setBuy(null)} />}
      {count && <CountDialog ing={count} onClose={() => setCount(null)} />}
    </div>
  );
}

function IngredientDialog(props: { ing: Ingredient; onClose: () => void }) {
  const { staff, toast, can } = useSession();
  const [i, setI] = useState(props.ing);
  const isNew = !props.ing.name;
  const save = async () => {
    if (!i.name.trim() || !i.unit.trim()) return toast('请填写名称和单位', 'err');
    await db.ingredients.put({ ...i, name: i.name.trim(), yieldRate: Math.min(1, Math.max(0.01, i.yieldRate)) });
    await audit(staff.id, isNew ? '新增原料' : '修改原料', i.name);
    props.onClose();
  };
  return (
    <Modal title={isNew ? '新增原料' : `编辑 · ${props.ing.name}`} onClose={props.onClose} width={460} footer={<button className="primary" onClick={save}>保存</button>}>
      <div className="two">
        <Field label="名称"><input autoFocus value={i.name} onChange={(e) => setI({ ...i, name: e.target.value })} /></Field>
        <Field label="计量单位" hint="配方用量的单位：g、ml、个、块…"><input value={i.unit} onChange={(e) => setI({ ...i, unit: e.target.value })} /></Field>
      </div>
      <div className="two">
        <Field label="出成率 %" hint="如水果去皮后可用 80%"><NumInput value={Math.round(i.yieldRate * 100)} onChange={(n) => setI({ ...i, yieldRate: n / 100 })} /></Field>
        <Field label="库存预警线"><NumInput value={i.lowStock} onChange={(n) => setI({ ...i, lowStock: n })} /></Field>
      </div>
      {isNew && can('cost.view') && (
        <Field label={`初始单价（元 / ${i.unit}，之后由进货自动更新）`}>
          <NumInput value={i.avgCost / 100} onChange={(n) => setI({ ...i, avgCost: n * 100 })} />
        </Field>
      )}
    </Modal>
  );
}

function PurchaseDialog(props: { ing: Ingredient; onClose: () => void }) {
  const { staff, toast } = useSession();
  const [qty, setQty] = useState(0);
  const [total, setTotal] = useState<number>(NaN);
  const [note, setNote] = useState('');
  const ok = qty > 0 && total >= 0;
  const save = async () => {
    if (!ok) return;
    await db.transaction('rw', [db.ingredients, db.purchases, db.audit], async () => {
      const i = (await db.ingredients.get(props.ing.id))!;
      // Moving weighted average. If stock had gone negative (sold before purchase was entered), start fresh.
      const base = Math.max(0, i.stock);
      const avg = base > 0 ? (base * i.avgCost + total) / (base + qty) : total / qty;
      await db.ingredients.put({ ...i, stock: i.stock + qty, avgCost: avg });
      const p: Purchase = { id: uid(), ingredientId: i.id, qty, total, createdAt: Date.now(), staffId: staff.id, note };
      await db.purchases.add(p);
      await audit(staff.id, '进货', `${i.name} ${qty}${i.unit} 共 ${yuan(total)}`);
    });
    toast('已入库');
    props.onClose();
  };
  return (
    <Modal title={`进货 · ${props.ing.name}`} onClose={props.onClose} width={420} footer={<button className="primary" disabled={!ok} onClick={save}>入库</button>}>
      <Field label={`数量（${props.ing.unit}）`} hint="例如 1kg 豆子填 1000"><NumInput value={qty} onChange={setQty} /></Field>
      <Field label="总金额"><MoneyInput value={total} onChange={setTotal} /></Field>
      {ok && <p className="muted">本次单价 {unitCost(total / qty)}/{props.ing.unit}</p>}
      <Field label="备注（供应商、批次）"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Modal>
  );
}

function CountDialog(props: { ing: Ingredient; onClose: () => void }) {
  const { staff, toast } = useSession();
  const [actual, setActual] = useState(Math.max(0, +props.ing.stock.toFixed(2)));
  const [reason, setReason] = useState('');
  const diff = actual - props.ing.stock;
  const save = async () => {
    const i = (await db.ingredients.get(props.ing.id))!;
    await db.ingredients.put({ ...i, stock: actual });
    await audit(staff.id, '盘点', `${i.name} 系统 ${+i.stock.toFixed(2)} → 实际 ${actual}${i.unit}（差 ${+(actual - i.stock).toFixed(2)}）${reason ? '，' + reason : ''}`);
    toast('已更新库存');
    props.onClose();
  };
  return (
    <Modal title={`盘点 · ${props.ing.name}`} onClose={props.onClose} width={420} footer={<button className="primary" onClick={save}>确认</button>}>
      <p className="muted">系统理论库存 {+props.ing.stock.toFixed(2)} {props.ing.unit}</p>
      <Field label={`实际盘点数量（${props.ing.unit}）`}><NumInput value={actual} onChange={setActual} /></Field>
      <p className={diff < 0 ? 'err' : 'muted'}>差异 {+diff.toFixed(2)} {props.ing.unit}{diff < 0 ? '（损耗 / 漏单）' : ''}</p>
      <Field label="说明"><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="例如：过期报废、洒漏" /></Field>
    </Modal>
  );
}

function Purchases() {
  const names = useStaffNames();
  const ings = useLiveQuery(async () => new Map((await db.ingredients.toArray()).map((i) => [i.id, i])), [], new Map<string, Ingredient>());
  const list = useLiveQuery(() => db.purchases.orderBy('createdAt').reverse().limit(300).toArray(), [], [] as Purchase[]);
  return (
    <div className="panel">
      <table className="tbl">
        <thead><tr><th>时间</th><th>原料</th><th className="r">数量</th><th className="r">金额</th><th className="r">单价</th><th>经办</th><th>备注</th></tr></thead>
        <tbody>
          {list.map((p) => {
            const i = ings.get(p.ingredientId);
            return (
              <tr key={p.id}>
                <td>{fmtTime(p.createdAt)}</td><td>{i?.name}</td><td className="r">{p.qty} {i?.unit}</td>
                <td className="r">{yuan(p.total)}</td><td className="r">{unitCost(p.total / p.qty)}</td>
                <td>{names.get(p.staffId)}</td><td>{p.note}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!list.length && <Empty>还没有进货记录</Empty>}
    </div>
  );
}

function Costs() {
  const products = useLiveQuery(() => db.products.orderBy('sort').toArray(), [], [] as Product[]);
  const ings = useLiveQuery(async () => new Map((await db.ingredients.toArray()).map((i) => [i.id, i])), [], new Map<string, Ingredient>());
  return (
    <div className="panel">
      <p className="muted">成本 = Σ 配方用量 × 原料加权单价 ÷ 出成率 + 包装成本。进价变化后自动重算；已售订单保留当时的成本。</p>
      <table className="tbl">
        <thead><tr><th>商品 / 规格</th><th className="r">售价</th><th className="r">成本</th><th className="r">毛利</th><th className="r">毛利率</th></tr></thead>
        <tbody>
          {products.map((p) => {
            const base = costOf(p, [], ings);
            return [
              <tr key={p.id}>
                <td><b>{p.name}</b>{!p.recipe.length && <span className="tag red">未设配方</span>}</td>
                <td className="r">{yuan(p.price)}</td><td className="r">{yuan(base)}</td>
                <td className="r">{yuan(p.price - base)}</td><td className="r">{pct(p.price - base, p.price)}</td>
              </tr>,
              ...p.optionGroups.flatMap((g) => g.options.filter((o) => o.price || o.recipe.length).map((o) => {
                const c = costOf(p, [{ groupId: g.id, optionId: o.id, name: o.name, price: o.price }], ings);
                const price = p.price + o.price;
                return (
                  <tr key={p.id + o.id} className="sub">
                    <td>　+ {g.name}：{o.name}</td>
                    <td className="r">{yuan(price)}</td><td className="r">{yuan(c)}</td>
                    <td className="r">{yuan(price - c)}</td><td className="r">{pct(price - c, price)}</td>
                  </tr>
                );
              })),
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}
