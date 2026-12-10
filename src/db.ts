import Dexie, { type Table } from 'dexie';
import type {
  AuditLog, Category, DiscountTier, Ingredient, Member, MemberCard, Order, Perm, Product,
  Purchase, Refund, Role, Setting, Staff,
} from './types';
import { uid } from './util';

class PosDB extends Dexie {
  settings!: Table<Setting, string>;
  roles!: Table<Role, string>;
  staff!: Table<Staff, string>;
  categories!: Table<Category, string>;
  products!: Table<Product, string>;
  ingredients!: Table<Ingredient, string>;
  purchases!: Table<Purchase, string>;
  members!: Table<Member, string>;
  discountTiers!: Table<DiscountTier, string>;
  cards!: Table<MemberCard, string>;
  orders!: Table<Order, string>;
  refunds!: Table<Refund, string>;
  audit!: Table<AuditLog, string>;

  constructor() {
    super('travelologist-pos');
    this.version(1).stores({
      settings: 'key',
      roles: 'id',
      staff: 'id',
      categories: 'id, sort',
      products: 'id, categoryId, sort',
      ingredients: 'id',
      purchases: 'id, ingredientId, createdAt',
      members: 'id, &phone, studentId',
      discountTiers: 'id',
      cards: 'id, memberId, expiresAt, status',
      orders: 'id, &no, day, createdAt, memberId, status',
      refunds: 'id, day, createdAt, orderId, cardId',
      audit: 'id, at',
    });
    // v2: staff log in with 工号 + PIN.
    this.version(2).stores({ staff: 'id, &employeeNo' });
  }
}

export const db = new PosDB();

export const ALL_TABLES = [
  'settings', 'roles', 'staff', 'categories', 'products', 'ingredients', 'purchases',
  'members', 'discountTiers', 'cards', 'orders', 'refunds', 'audit',
] as const;

export const PERMS: { key: Perm; label: string; managerOnly?: boolean }[] = [
  { key: 'pos.sell', label: '点单收银' },
  { key: 'order.view', label: '查看订单' },
  { key: 'order.refund', label: '订单退款' },
  { key: 'order.comp', label: '整单免单', managerOnly: true },
  { key: 'member.manage', label: '会员登记与编辑' },
  { key: 'card.sell', label: '售卖次卡 / 折扣卡' },
  { key: 'card.refund', label: '次卡退款' },
  { key: 'discount.manage', label: '新增 / 修改折扣档位', managerOnly: true },
  { key: 'menu.manage', label: '菜单与价格管理' },
  { key: 'inventory.manage', label: '原料、配方与进货' },
  { key: 'cost.view', label: '查看成本与毛利' },
  { key: 'report.view', label: '查看营业报表' },
  { key: 'staff.manage', label: '员工与权限管理', managerOnly: true },
  { key: 'settings.manage', label: '系统设置与数据备份', managerOnly: true },
  { key: 'audit.view', label: '查看操作日志' },
];

export const MANAGER_ROLE_ID = 'role-manager';

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const s = await db.settings.get(key);
  return (s?.value as T) ?? fallback;
}

export const setSetting = (key: string, value: unknown) => db.settings.put({ key, value });

/** Next sequential order / refund number for the day: 20261210-0001, R20261210-01. */
export async function nextNo(prefix: 'order' | 'refund', day: string): Promise<string> {
  const key = `seq:${prefix}:${day}`;
  let n = 0;
  await db.transaction('rw', db.settings, async () => {
    n = ((await db.settings.get(key))?.value as number | undefined) ?? 0;
    n += 1;
    await db.settings.put({ key, value: n });
  });
  const compact = day.replace(/-/g, '');
  return prefix === 'order' ? `${compact}-${String(n).padStart(4, '0')}` : `R${compact}-${String(n).padStart(2, '0')}`;
}

/** First launch: roles, the 项目经理 account, discount tiers and a sample menu to edit. */
export async function seedIfEmpty() {
  if ((await db.roles.count()) > 0) return;
  const now = Date.now();
  const allPerms = PERMS.map((p) => p.key);
  await db.roles.bulkAdd([
    { id: MANAGER_ROLE_ID, name: '项目经理', perms: allPerms, isManager: true },
    {
      id: 'role-lead', name: '店长',
      perms: ['pos.sell', 'order.view', 'order.refund', 'member.manage', 'card.sell', 'card.refund',
        'menu.manage', 'inventory.manage', 'cost.view', 'report.view', 'audit.view'],
    },
    { id: 'role-cashier', name: '收银员', perms: ['pos.sell', 'order.view', 'member.manage', 'card.sell'] },
    { id: 'role-bar', name: '吧台', perms: ['order.view'] },
  ]);
  // No staff yet: the first screen asks for the 项目经理's own 工号 and PIN.

  await db.discountTiers.bulkAdd([
    { id: 'tier-90', name: '9折卡', rate: 90, price: 0, validDays: 365, active: true, createdBy: '', createdAt: now },
    { id: 'tier-80', name: '8折卡', rate: 80, price: 0, validDays: 365, active: true, createdBy: '', createdAt: now },
    { id: 'tier-70', name: '7折卡', rate: 70, price: 0, validDays: 365, active: true, createdBy: '', createdAt: now },
  ]);

  // Sample menu: every price, cost and recipe below is a placeholder to replace with the store's own.
  const ing = (id: string, name: string, unit: string, avgCost: number, stock: number, yieldRate = 1, lowStock = 0): Ingredient =>
    ({ id, name, unit, avgCost, stock, yieldRate, lowStock });
  await db.ingredients.bulkAdd([
    ing('i-bean', '咖啡豆', 'g', 16, 2000, 1, 500),
    ing('i-milk', '牛奶', 'ml', 1.4, 10000, 1, 2000),
    ing('i-oat', '燕麦奶', 'ml', 2.4, 4000, 1, 1000),
    ing('i-syrup', '香草糖浆', 'ml', 3, 1000),
    ing('i-tea', '茶叶', 'g', 30, 500),
    ing('i-lemon', '柠檬', 'g', 1.2, 2000, 0.8),
    ing('i-cake-ch', '芝士蛋糕(块)', '块', 900, 12, 1, 3),
    ing('i-cake-tm', '提拉米苏(块)', '块', 1050, 10, 1, 3),
    ing('i-cup12', '中杯杯盖', '套', 45, 500, 1, 100),
    ing('i-cup16', '大杯杯盖', '套', 55, 500, 1, 100),
    ing('i-box', '蛋糕盒', '个', 80, 200, 1, 30),
  ]);
  await db.categories.bulkAdd([
    { id: 'c-coffee', name: '咖啡', sort: 1 },
    { id: 'c-drink', name: '饮品', sort: 2 },
    { id: 'c-cake', name: '蛋糕', sort: 3 },
  ]);

  const sizeGroup = (): Product['optionGroups'][number] => ({
    id: uid(), name: '杯型', multi: false, required: true,
    options: [
      { id: 'opt-m', name: '中杯', price: 0, recipe: [{ ingredientId: 'i-cup12', qty: 1 }] },
      { id: 'opt-l', name: '大杯', price: 300, recipe: [{ ingredientId: 'i-cup16', qty: 1 }, { ingredientId: 'i-milk', qty: 80 }] },
    ],
  });
  const tempGroup = (): Product['optionGroups'][number] => ({
    id: uid(), name: '温度', multi: false, required: true,
    options: [
      { id: 'opt-ice', name: '冰', price: 0, recipe: [] },
      { id: 'opt-hot', name: '热', price: 0, recipe: [] },
    ],
  });
  const extraGroup = (): Product['optionGroups'][number] => ({
    id: uid(), name: '加料', multi: true, required: false,
    options: [
      { id: 'opt-shot', name: '加浓缩', price: 400, recipe: [{ ingredientId: 'i-bean', qty: 9 }] },
      { id: 'opt-oat', name: '换燕麦奶', price: 500, recipe: [{ ingredientId: 'i-oat', qty: 200 }, { ingredientId: 'i-milk', qty: -200 }] },
      { id: 'opt-van', name: '加香草', price: 300, recipe: [{ ingredientId: 'i-syrup', qty: 15 }] },
    ],
  });
  const plan = (uses: number, price: number): Product['punchPlans'][number] =>
    ({ id: uid(), name: `${uses}次卡`, uses, price, validDays: 180, active: true });
  const prod = (p: Partial<Product> & Pick<Product, 'id' | 'name' | 'categoryId' | 'price' | 'sort'>): Product => ({
    optionGroups: [], recipe: [], packagingCost: 0, allowDiscount: true, punchPlans: [], active: true, soldOut: false, ...p,
  });

  await db.products.bulkAdd([
    prod({ id: 'p-americano', name: '美式', categoryId: 'c-coffee', price: 1800, sort: 1,
      optionGroups: [sizeGroup(), tempGroup(), extraGroup()], recipe: [{ ingredientId: 'i-bean', qty: 18 }],
      punchPlans: [plan(10, 15000), plan(20, 28000)] }),
    prod({ id: 'p-latte', name: '拿铁', categoryId: 'c-coffee', price: 2200, sort: 2,
      optionGroups: [sizeGroup(), tempGroup(), extraGroup()],
      recipe: [{ ingredientId: 'i-bean', qty: 18 }, { ingredientId: 'i-milk', qty: 200 }],
      punchPlans: [plan(10, 19000)] }),
    prod({ id: 'p-flatwhite', name: '澳白', categoryId: 'c-coffee', price: 2400, sort: 3,
      optionGroups: [tempGroup(), extraGroup()],
      recipe: [{ ingredientId: 'i-bean', qty: 20 }, { ingredientId: 'i-milk', qty: 150 }, { ingredientId: 'i-cup12', qty: 1 }] }),
    prod({ id: 'p-lemontea', name: '柠檬茶', categoryId: 'c-drink', price: 1600, sort: 1,
      optionGroups: [sizeGroup()], recipe: [{ ingredientId: 'i-tea', qty: 6 }, { ingredientId: 'i-lemon', qty: 60 }],
      punchPlans: [plan(10, 13000)] }),
    prod({ id: 'p-cheesecake', name: '芝士蛋糕', categoryId: 'c-cake', price: 2800, sort: 1,
      recipe: [{ ingredientId: 'i-cake-ch', qty: 1 }, { ingredientId: 'i-box', qty: 1 }] }),
    prod({ id: 'p-tiramisu', name: '提拉米苏', categoryId: 'c-cake', price: 3200, sort: 2,
      recipe: [{ ingredientId: 'i-cake-tm', qty: 1 }, { ingredientId: 'i-box', qty: 1 }] }),
  ]);

  await setSetting('storeName', 'Travelologist');
  await setSetting('sampleData', true);
}

export async function audit(staffId: string, action: string, detail: string, authorizerId?: string) {
  await db.audit.add({ id: uid(), at: Date.now(), staffId, action, detail, authorizerId });
}

/** True until an active 项目经理 has a 工号 (first launch, or an install from before 工号 existed). */
export async function needsSetup() {
  const n = await db.staff.filter((s) => s.active && s.roleId === MANAGER_ROLE_ID && !!s.employeeNo).count();
  return n === 0;
}

export const normalizeNo = (no: string) => no.trim().toUpperCase();
export const EMPLOYEE_NO_RE = /^[A-Z0-9]{2,10}$/;

/** Next free numeric 工号, e.g. 1001, 1002 … */
export async function suggestEmployeeNo() {
  const nos = (await db.staff.toArray()).map((s) => Number(s.employeeNo)).filter((n) => Number.isInteger(n));
  return String(Math.max(1000, ...nos) + 1);
}
