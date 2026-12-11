// All money amounts are integer cents (分). Ingredient unit costs are cents per unit and may be fractional.

export type Perm =
  | 'pos.sell'
  | 'order.view'
  | 'order.refund'
  | 'order.comp'
  | 'member.manage'
  | 'card.sell'
  | 'card.refund'
  | 'discount.manage'
  | 'menu.manage'
  | 'inventory.manage'
  | 'cost.view'
  | 'report.view'
  | 'staff.manage'
  | 'settings.manage'
  | 'audit.view';

/** admin = 综合管理 (everything), manager = 项目经理 tier, staff = everyone else. Set by the cloud. */
export type Tier = 'admin' | 'manager' | 'staff';

export interface Role {
  id: string;
  name: string;
  perms: Perm[];
  tier?: Tier;
  sort?: number;
  /** Before 0.3 (local login): the 项目经理 role held everything. */
  isManager?: boolean;
}

export interface Staff {
  id: string;
  /** 工号: assigned by 综合管理; one of the ways to log in. Unique. */
  employeeNo?: string;
  name: string;
  roleId: string;
  pinHash: string;
  active: boolean;
  createdAt: number;
}

export interface Category {
  id: string;
  name: string;
  sort: number;
}

export interface RecipeItem {
  ingredientId: string;
  qty: number;
}

export interface Option {
  id: string;
  name: string;
  price: number;
  /** Extra ingredients this option uses on top of the base recipe (negative to use less). */
  recipe: RecipeItem[];
}

export interface OptionGroup {
  id: string;
  name: string;
  multi: boolean;
  required: boolean;
  options: Option[];
}

export interface PunchPlan {
  id: string;
  name: string;
  uses: number;
  price: number;
  validDays: number;
  active: boolean;
}

export interface Product {
  id: string;
  name: string;
  categoryId: string;
  price: number;
  optionGroups: OptionGroup[];
  recipe: RecipeItem[];
  packagingCost: number;
  allowDiscount: boolean;
  /** 次卡 plans for this product, chosen when the product is set up. */
  punchPlans: PunchPlan[];
  active: boolean;
  soldOut: boolean;
  sort: number;
}

export interface Ingredient {
  id: string;
  name: string;
  unit: string;
  avgCost: number;
  stock: number;
  /** 出成率 0–1: usable share of what is bought. */
  yieldRate: number;
  lowStock: number;
}

export interface Purchase {
  id: string;
  ingredientId: string;
  qty: number;
  total: number;
  createdAt: number;
  staffId: string;
  note: string;
}

export interface Member {
  id: string;
  phone: string;
  name: string;
  studentId: string;
  note: string;
  createdAt: number;
}

export interface DiscountTier {
  id: string;
  name: string;
  /** Percent paid, e.g. 90 = 9折. */
  rate: number;
  price: number;
  validDays: number;
  active: boolean;
  createdBy: string;
  createdAt: number;
}

export interface MemberCard {
  id: string;
  memberId: string;
  kind: 'punch' | 'discount';
  name: string;
  productId?: string;
  planId?: string;
  totalUses: number;
  usedUses: number;
  tierId?: string;
  rate?: number;
  price: number;
  purchasedAt: number;
  expiresAt: number;
  status: 'active' | 'refunded';
  orderId: string;
  refundId?: string;
}

export interface SelectedOption {
  groupId: string;
  optionId: string;
  name: string;
  price: number;
}

export interface OrderLine {
  id: string;
  kind: 'product' | 'punch_card' | 'discount_card';
  productId?: string;
  name: string;
  options: SelectedOption[];
  qty: number;
  /** Base price + option prices, per unit. */
  unitPrice: number;
  /** unitPrice × qty. */
  gross: number;
  /** Member discount-card saving on this line. */
  discount: number;
  /** Value covered by a punch card: base price × redeemed uses. */
  punchCovered: number;
  punchCardId?: string;
  punchUses: number;
  /** Revenue recognised from the punch card for this line (card price / total uses × uses). */
  punchRevenue: number;
  /** What the customer pays for this line. */
  net: number;
  /** Ingredient + packaging cost snapshot at sale time. */
  cost: number;
  /** For card-sale lines: the card that was created. */
  cardId?: string;
}

export type PayMethod = 'cash' | 'wechat' | 'alipay' | 'campus';

export interface Payment {
  method: PayMethod;
  amount: number;
  /** Cash handed over, for change. */
  tendered?: number;
  /** Campus-card POS serial / note. */
  ref?: string;
}

export interface Order {
  id: string;
  no: string;
  type: 'sale' | 'card';
  createdAt: number;
  day: string;
  staffId: string;
  memberId?: string;
  lines: OrderLine[];
  gross: number;
  discount: number;
  punchCovered: number;
  /** Amount waived by 整单免单. */
  comp: number;
  total: number;
  payments: Payment[];
  status: 'paid' | 'comped' | 'refunded';
  compInfo?: { reason: string; note: string; authorizerId: string };
  refundId?: string;
  cost: number;
  note: string;
}

export interface Refund {
  id: string;
  no: string;
  kind: 'order' | 'punch_card';
  orderId?: string;
  cardId?: string;
  createdAt: number;
  day: string;
  amount: number;
  method: PayMethod;
  reason: string;
  note: string;
  operatorId: string;
  authorizerId: string;
  /** Punch card refund: what the unused uses were worth, and the uses refunded. */
  remainingValue?: number;
  remainingUses?: number;
  /** Order refund: revenue reversed. */
  revenueReversed?: number;
  /** Order refund with ingredients returned to stock: cost reversed. */
  costReversed?: number;
  applicant?: string;
  contact?: string;
}

export interface AuditLog {
  id: string;
  at: number;
  staffId: string;
  authorizerId?: string;
  action: string;
  detail: string;
}

export interface Setting {
  key: string;
  value: unknown;
}

/**
 * Offline login record for a staff member who logged in on this device while online.
 * Holds a PBKDF2 hash of the password, never the password. Valid for a limited number of days after the last online login.
 */
export interface OfflineCred {
  staffId: string;
  employeeNo: string;
  name: string;
  roleId: string;
  /** Everything this person can log in with here: 工号 (upper case), account name and email (lower case). */
  ids: string[];
  salt: string;
  verifier: string;
  /** When this verifier was made (sent to the cloud to detect password / login-name changes elsewhere). */
  cachedAt: number;
  /** Last successful online login or authorisation on this device. */
  lastOnlineAt: number;
  failCount: number;
  lockedUntil: number;
}
