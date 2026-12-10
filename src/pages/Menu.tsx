import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { audit, db } from '../db';
import type { Category, Ingredient, Option, OptionGroup, Product, PunchPlan, RecipeItem } from '../types';
import { useSession } from '../session';
import { Empty, Field, Modal, MoneyInput, NumInput } from '../ui/kit';
import { costOf } from '../logic/pricing';
import { pct, uid, yuan } from '../util';

export function MenuPage() {
  const { can, toast, staff } = useSession();
  const categories = useLiveQuery(() => db.categories.orderBy('sort').toArray(), [], [] as Category[]);
  const products = useLiveQuery(() => db.products.orderBy('sort').toArray(), [], [] as Product[]);
  const ings = useLiveQuery(async () => new Map((await db.ingredients.toArray()).map((i) => [i.id, i])), [], new Map<string, Ingredient>());
  const [edit, setEdit] = useState<Product | null>(null);
  const [cats, setCats] = useState(false);
  const showCost = can('cost.view');

  const newProduct = (): Product => ({
    id: uid(), name: '', categoryId: categories[0]?.id ?? '', price: 0, optionGroups: [], recipe: [], packagingCost: 0,
    allowDiscount: true, punchPlans: [], active: true, soldOut: false, sort: products.length + 1,
  });

  const toggleSoldOut = async (p: Product) => {
    await db.products.put({ ...p, soldOut: !p.soldOut });
    await audit(staff.id, p.soldOut ? '取消沽清' : '沽清', p.name);
    toast(p.soldOut ? `${p.name} 已恢复供应` : `${p.name} 已沽清`);
  };

  return (
    <div className="page">
      <div className="page-head">
        <h1>菜单</h1>
        <div className="btn-row">
          <button className="ghost" onClick={() => setCats(true)}>管理分类</button>
          <button className="primary" disabled={!categories.length} onClick={() => setEdit(newProduct())}>+ 新增商品</button>
        </div>
      </div>
      {categories.map((c) => {
        const list = products.filter((p) => p.categoryId === c.id);
        return (
          <section key={c.id} className="panel">
            <h3>{c.name} <small className="muted">{list.length} 个商品</small></h3>
            <table className="tbl">
              <thead><tr><th>商品</th><th className="r">售价</th>{showCost && <><th className="r">基础成本</th><th className="r">毛利率</th></>}<th>次卡方案</th><th>状态</th><th></th></tr></thead>
              <tbody>
                {list.map((p) => {
                  const cost = costOf(p, [], ings);
                  return (
                    <tr key={p.id} className={p.active ? '' : 'dim'}>
                      <td><b>{p.name}</b>{p.optionGroups.length > 0 && <div className="small muted">{p.optionGroups.map((g) => g.name).join(' · ')}</div>}</td>
                      <td className="r">{yuan(p.price)}</td>
                      {showCost && <><td className="r">{yuan(cost)}</td><td className="r">{pct(p.price - cost, p.price)}</td></>}
                      <td className="small">{p.punchPlans.filter((x) => x.active).map((x) => `${x.name} ${yuan(x.price)}`).join('，') || '—'}</td>
                      <td>{!p.active ? <span className="tag">已下架</span> : p.soldOut ? <span className="tag red">沽清</span> : <span className="tag green">在售</span>}</td>
                      <td className="r nowrap">
                        <button className="link" onClick={() => toggleSoldOut(p)}>{p.soldOut ? '恢复' : '沽清'}</button>
                        <button className="link" onClick={() => setEdit(structuredClone(p))}>编辑</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!list.length && <Empty>该分类下没有商品</Empty>}
          </section>
        );
      })}
      {!categories.length && <Empty>请先「管理分类」添加分类（如 咖啡、蛋糕、简餐）</Empty>}
      {edit && <ProductEditor product={edit} categories={categories} ings={ings} onClose={() => setEdit(null)} />}
      {cats && <CategoryDialog categories={categories} products={products} onClose={() => setCats(false)} />}
    </div>
  );
}

function CategoryDialog(props: { categories: Category[]; products: Product[]; onClose: () => void }) {
  const { toast } = useSession();
  const [name, setName] = useState('');
  const add = async () => {
    if (!name.trim()) return;
    await db.categories.add({ id: uid(), name: name.trim(), sort: props.categories.length + 1 });
    setName('');
  };
  const del = async (c: Category) => {
    if (props.products.some((p) => p.categoryId === c.id)) return toast('分类下还有商品，不能删除', 'err');
    await db.categories.delete(c.id);
  };
  const move = async (i: number, d: number) => {
    const a = props.categories[i], b = props.categories[i + d];
    if (!a || !b) return;
    await db.categories.bulkPut([{ ...a, sort: b.sort }, { ...b, sort: a.sort }]);
  };
  return (
    <Modal title="商品分类" onClose={props.onClose} width={420}>
      <div className="rows">
        {props.categories.map((c, i) => (
          <div key={c.id} className="row static">
            <input value={c.name} onChange={(e) => db.categories.put({ ...c, name: e.target.value })} />
            <button className="ghost sm" onClick={() => move(i, -1)} aria-label="上移">↑</button>
            <button className="ghost sm" onClick={() => move(i, 1)} aria-label="下移">↓</button>
            <button className="link danger" onClick={() => del(c)}>删除</button>
          </div>
        ))}
      </div>
      <div className="toolbar">
        <input placeholder="新分类，如 简餐" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button className="primary" onClick={add}>添加</button>
      </div>
    </Modal>
  );
}

function ProductEditor(props: { product: Product; categories: Category[]; ings: Map<string, Ingredient>; onClose: () => void }) {
  const { can, toast, staff } = useSession();
  const [p, setP] = useState<Product>(props.product);
  const set = (patch: Partial<Product>) => setP((x) => ({ ...x, ...patch }));
  const cost = costOf(p, [], props.ings);
  const showCost = can('cost.view');
  const canRecipe = can('inventory.manage');

  const save = async () => {
    if (!p.name.trim()) return toast('请填写商品名称', 'err');
    if (!(p.price >= 0)) return toast('请填写售价', 'err');
    if (p.punchPlans.some((x) => !(x.uses > 0) || !(x.price >= 0) || !(x.validDays > 0))) return toast('次卡方案的次数、价格、有效期需大于 0', 'err');
    const old = await db.products.get(p.id);
    await db.products.put({ ...p, name: p.name.trim() });
    await audit(staff.id, old ? '修改商品' : '新增商品',
      `${p.name} 售价 ${yuan(p.price)}${old && old.price !== p.price ? `（原 ${yuan(old.price)}）` : ''}`);
    toast('已保存');
    props.onClose();
  };

  const groupSet = (gi: number, g: OptionGroup) => set({ optionGroups: p.optionGroups.map((x, i) => (i === gi ? g : x)) });

  return (
    <Modal title={props.product.name ? `编辑 · ${props.product.name}` : '新增商品'} onClose={props.onClose} width={760}
      footer={<>
        {showCost && <span className="foot-note">基础成本 {yuan(cost)} · 毛利率 {pct(p.price - cost, p.price)}</span>}
        <button className="primary" onClick={save}>保存</button>
      </>}>
      <div className="three">
        <Field label="名称"><input autoFocus value={p.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="分类">
          <select value={p.categoryId} onChange={(e) => set({ categoryId: e.target.value })}>
            {props.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="售价"><MoneyInput value={p.price} onChange={(n) => set({ price: n })} /></Field>
      </div>
      <div className="check-row">
        <label className="check"><input type="checkbox" checked={p.allowDiscount} onChange={(e) => set({ allowDiscount: e.target.checked })} /> 可享会员折扣</label>
        <label className="check"><input type="checkbox" checked={p.active} onChange={(e) => set({ active: e.target.checked })} /> 上架</label>
      </div>

      <h4 className="sec">次卡方案 <small className="muted">此商品可单独办次卡；核销时抵扣基础售价，规格加价照付</small></h4>
      <table className="tbl compact">
        <thead><tr><th>名称</th><th>次数</th><th>卡价</th><th>有效天数</th><th className="r">单次</th><th>启用</th><th></th></tr></thead>
        <tbody>
          {p.punchPlans.map((pl, i) => {
            const up = (patch: Partial<PunchPlan>) => set({ punchPlans: p.punchPlans.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
            return (
              <tr key={pl.id}>
                <td><input value={pl.name} onChange={(e) => up({ name: e.target.value })} /></td>
                <td><NumInput width={70} value={pl.uses} onChange={(n) => up({ uses: Math.round(n), name: pl.name === `${pl.uses}次卡` ? `${Math.round(n)}次卡` : pl.name })} /></td>
                <td><MoneyInput value={pl.price} onChange={(n) => up({ price: n })} /></td>
                <td><NumInput width={70} value={pl.validDays} onChange={(n) => up({ validDays: Math.round(n) })} /></td>
                <td className="r">{pl.uses > 0 ? yuan(Math.round(pl.price / pl.uses)) : '—'}</td>
                <td><input type="checkbox" checked={pl.active} onChange={(e) => up({ active: e.target.checked })} /></td>
                <td><button className="link danger" onClick={() => set({ punchPlans: p.punchPlans.filter((_, j) => j !== i) })}>删除</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <button className="ghost sm" onClick={() => set({ punchPlans: [...p.punchPlans, { id: uid(), name: '10次卡', uses: 10, price: p.price * 9, validDays: 180, active: true }] })}>+ 添加次卡方案</button>
      <p className="small muted">已售出的次卡不受这里修改的影响。</p>

      <h4 className="sec">规格与加料</h4>
      {p.optionGroups.map((g, gi) => (
        <div key={g.id} className="opt-edit">
          <div className="toolbar">
            <input value={g.name} onChange={(e) => groupSet(gi, { ...g, name: e.target.value })} placeholder="组名，如 杯型" />
            <label className="check"><input type="checkbox" checked={g.required} onChange={(e) => groupSet(gi, { ...g, required: e.target.checked })} /> 必选</label>
            <label className="check"><input type="checkbox" checked={g.multi} onChange={(e) => groupSet(gi, { ...g, multi: e.target.checked })} /> 可多选</label>
            <button className="link danger" onClick={() => set({ optionGroups: p.optionGroups.filter((_, i) => i !== gi) })}>删除此组</button>
          </div>
          {g.options.map((o, oi) => {
            const upO = (patch: Partial<Option>) => groupSet(gi, { ...g, options: g.options.map((x, j) => (j === oi ? { ...x, ...patch } : x)) });
            return (
              <div key={o.id} className="opt-row">
                <input value={o.name} onChange={(e) => upO({ name: e.target.value })} placeholder="选项名" />
                <span className="small muted">加价</span>
                <MoneyInput value={o.price} onChange={(n) => upO({ price: isNaN(n) ? 0 : n })} />
                {canRecipe && <RecipeInline label="额外用料" recipe={o.recipe} ings={props.ings} onChange={(r) => upO({ recipe: r })} allowNegative />}
                <button className="link danger" onClick={() => groupSet(gi, { ...g, options: g.options.filter((_, j) => j !== oi) })}>删</button>
              </div>
            );
          })}
          <button className="ghost sm" onClick={() => groupSet(gi, { ...g, options: [...g.options, { id: uid(), name: '', price: 0, recipe: [] }] })}>+ 选项</button>
        </div>
      ))}
      <button className="ghost sm" onClick={() => set({ optionGroups: [...p.optionGroups, { id: uid(), name: '', multi: false, required: false, options: [] }] })}>+ 添加规格组</button>

      {canRecipe && (
        <>
          <h4 className="sec">配方（每份用料）{showCost && <small className="muted">成本按原料加权平均进价 ÷ 出成率自动计算</small>}</h4>
          <RecipeInline recipe={p.recipe} ings={props.ings} onChange={(r) => set({ recipe: r })} showCost={showCost} block />
          <Field label="包装 / 其他固定成本（每份）"><MoneyInput value={p.packagingCost} onChange={(n) => set({ packagingCost: isNaN(n) ? 0 : n })} /></Field>
        </>
      )}
    </Modal>
  );
}

function RecipeInline(props: {
  recipe: RecipeItem[]; ings: Map<string, Ingredient>; onChange: (r: RecipeItem[]) => void;
  label?: string; allowNegative?: boolean; showCost?: boolean; block?: boolean;
}) {
  const list = [...props.ings.values()];
  const [open, setOpen] = useState(!!props.block);
  if (!open) {
    return (
      <button className="link sm" onClick={() => setOpen(true)}>
        {props.label}：{props.recipe.length ? props.recipe.map((r) => `${props.ings.get(r.ingredientId)?.name ?? '?'} ${r.qty}`).join('、') : '无'}
      </button>
    );
  }
  return (
    <div className={props.block ? 'recipe block' : 'recipe'}>
      {props.recipe.map((r, i) => {
        const ing = props.ings.get(r.ingredientId);
        return (
          <div key={i} className="recipe-row">
            <select value={r.ingredientId} onChange={(e) => props.onChange(props.recipe.map((x, j) => (j === i ? { ...x, ingredientId: e.target.value } : x)))}>
              {list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
            <NumInput width={80} value={r.qty} onChange={(n) => props.onChange(props.recipe.map((x, j) => (j === i ? { ...x, qty: props.allowNegative ? n : Math.max(0, n) } : x)))} />
            <span className="small muted">{ing?.unit}</span>
            {props.showCost && ing && <span className="small">{yuan((r.qty * ing.avgCost) / (ing.yieldRate || 1))}</span>}
            <button className="link danger" onClick={() => props.onChange(props.recipe.filter((_, j) => j !== i))}>删</button>
          </div>
        );
      })}
      <button className="ghost sm" disabled={!list.length} onClick={() => props.onChange([...props.recipe, { ingredientId: list[0].id, qty: 1 }])}>+ 原料</button>
      {!list.length && <span className="small muted">请先在「原料成本」中添加原料</span>}
    </div>
  );
}
