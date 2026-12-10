import type { Ingredient, MemberCard, Product, RecipeItem, SelectedOption } from '../types';

export interface CartItem {
  key: string;
  product: Product;
  options: SelectedOption[];
  qty: number;
  /** Punch card used on this line, and how many of the qty it covers. */
  punchCardId?: string;
  punchUses: number;
}

export interface PricedLine {
  item: CartItem;
  unitPrice: number;
  gross: number;
  punchCovered: number;
  discount: number;
  net: number;
}

export const unitPriceOf = (p: Product, opts: SelectedOption[]) =>
  p.price + opts.reduce((s, o) => s + o.price, 0);

/** Price every cart line. `rate` is the member's discount-card rate (percent paid), or null. */
export function priceCart(items: CartItem[], rate: number | null): PricedLine[] {
  return items.map((item) => {
    const unitPrice = unitPriceOf(item.product, item.options);
    const gross = unitPrice * item.qty;
    // A punch card covers the base drink; size and add-on upcharges are still paid.
    const punchCovered = item.punchCardId ? item.product.price * item.punchUses : 0;
    const payable = gross - punchCovered;
    const discount = rate != null && rate < 100 && item.product.allowDiscount
      ? Math.round((payable * (100 - rate)) / 100)
      : 0;
    return { item, unitPrice, gross, punchCovered, discount, net: payable - discount };
  });
}

export function cartTotals(lines: PricedLine[]) {
  return lines.reduce(
    (t, l) => ({
      gross: t.gross + l.gross,
      punchCovered: t.punchCovered + l.punchCovered,
      discount: t.discount + l.discount,
      net: t.net + l.net,
    }),
    { gross: 0, punchCovered: 0, discount: 0, net: 0 },
  );
}

/** Ingredients a product uses per unit with the chosen options. */
export function recipeFor(product: Product, opts: SelectedOption[]): RecipeItem[] {
  const out = new Map<string, number>();
  const add = (r: RecipeItem[]) => r.forEach((x) => out.set(x.ingredientId, (out.get(x.ingredientId) ?? 0) + x.qty));
  add(product.recipe);
  for (const so of opts) {
    const g = product.optionGroups.find((g) => g.id === so.groupId);
    const o = g?.options.find((o) => o.id === so.optionId);
    if (o) add(o.recipe);
  }
  return [...out.entries()].map(([ingredientId, qty]) => ({ ingredientId, qty }));
}

/** Unit cost in cents: Σ qty × avgCost ÷ 出成率, plus packaging. */
export function costOf(product: Product, opts: SelectedOption[], ings: Map<string, Ingredient>): number {
  let c = product.packagingCost;
  for (const r of recipeFor(product, opts)) {
    const ing = ings.get(r.ingredientId);
    if (!ing) continue;
    c += (r.qty * ing.avgCost) / (ing.yieldRate || 1);
  }
  return c;
}

/** Revenue recognised by a punch card so far: price × used / total, rounded so the parts add up to the price. */
export const punchRecognised = (card: Pick<MemberCard, 'price' | 'totalUses'>, used: number) =>
  Math.round((card.price * used) / card.totalUses);

export const cardValid = (c: MemberCard, now = Date.now()) =>
  c.status === 'active' && now < c.expiresAt && (c.kind === 'discount' || c.usedUses < c.totalUses);

/** Best (lowest) discount rate among a member's valid discount cards. */
export function bestDiscount(cards: MemberCard[], now = Date.now()): MemberCard | undefined {
  return cards
    .filter((c) => c.kind === 'discount' && cardValid(c, now))
    .sort((a, b) => (a.rate ?? 100) - (b.rate ?? 100))[0];
}
