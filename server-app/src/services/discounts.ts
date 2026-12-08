import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db.js';
import type { DbClient } from './PostingEngine.js';
import { fiscalYears, moveDay } from './fiscalYears.js';
import { groupIdsOf } from '../lib/permissions.js';

/**
 * Automatic discounts on a sale, by the rules of the owner's Odoo module. The
 * result is one percentage per line, so tax, e-invoicing and posting see an
 * ordinary line discount.
 *
 *   offers:  goods bought bring free ones, on a line of their own without a price
 *   line:    the customer side (customer rule or purchase tier) and the product
 *            side (product rule or the product's own discount) each
 *            give their best; an exclusive rule stands alone
 *   invoice: then the best invoice rule, then the coupon, off what is left
 *
 * A discount comes off the net of the one before it: 10% then 5% is 14.5%.
 * Equal discounts go by priority, smallest first. Nothing goes over the caps
 * or, unless switched off, below cost and its margin.
 */

const ids = z.array(z.number().int().positive()).max(5000).default([]);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null);
const percent = z.number().min(0).max(100, 'نسبة الخصم لا تزيد عن 100%');
const common = {
  from: day, to: day,
  /** Empty: every branch, no product left out. Any of the customers or their groups; both empty: everyone. */
  branches: ids, customers: ids, customerGroups: ids, excluded: ids,
  /** Whoever writes the invoice: any of these, or of the groups; both empty: everyone. */
  users: ids, userGroups: ids,
  /** Stands alone instead of adding to the others. */
  exclusive: z.boolean().default(false),
  priority: z.number().int().min(0).max(9999).default(10),
  /** The most this rule gives a line; 0 = no limit of its own. */
  maxPct: percent.default(0),
};
const rate = percent.positive('اكتب نسبة الخصم');
const amountOff = { valueType: z.enum(['percent', 'fixed']), value: z.number().positive('اكتب قيمة الخصم'), minAmount: z.number().min(0).default(0) };
const picked = { products: ids, groups: ids };
const validPercent = (rule: { valueType: string; value: number }) => rule.valueType === 'fixed' || rule.value <= 100;
const overHundred = 'نسبة الخصم لا تزيد عن 100%';
const validRange = (rule: { from: string | null; to: string | null }) => !rule.from || !rule.to || rule.from <= rule.to;
const badRange = 'تاريخ النهاية قبل البداية';
const hasProducts = (rule: { products: number[]; groups: number[] }) => rule.products.length + rule.groups.length > 0;
const noProducts = 'اختر صنف أو مجموعة';

export const termsSchemas = {
  customer: z.object({ ...common, value: rate }).refine(validRange, badRange),
  product: z.object({ ...common, ...picked, value: rate, minQty: z.number().min(0).default(0) }).refine(validRange, badRange).refine(hasProducts, noProducts),
  invoice: z.object({ ...common, ...amountOff }).refine(validRange, badRange).refine(validPercent, overHundred),
  tier: z.object({
    ...common, period: z.enum(['month', 'year', 'fiscal_year', 'rolling_12', 'all']).default('fiscal_year'),
    /** With this invoice counted, or only the ones before it. */
    includeCurrent: z.boolean().default(false),
    paidOnly: z.boolean().default(false),
    /** Purchases counted from these branches; empty: all. */
    accrualBranches: ids,
    allowDowngrade: z.boolean().default(true),
    /** Days a tier is kept after it is reached, whatever is bought. */
    retentionDays: z.number().int().min(0).max(3650).default(0),
    tiers: z.array(z.object({ name: z.string().trim().max(100), minAmount: z.number().min(0), value: percent })).min(1, 'ضيف شريحة على الأقل').max(20),
  }).refine(validRange, badRange).refine((rule) => new Set(rule.tiers.map((tier) => tier.minAmount)).size === rule.tiers.length, 'كل شريحة لازم يكون لها حد مختلف'),
  /**
   * Buy some, get some of the same product free: on a line of their own, or
   * (asDiscount) as a discount on the line, whose quantity then includes them.
   */
  offer: z.object({ ...common, ...picked, asDiscount: z.boolean().default(false), buy: z.number().int().min(1, 'اكتب كمية الشراء'), free: z.number().int().min(1, 'اكتب الكمية المجانية') }).refine(validRange, badRange).refine(hasProducts, noProducts),
  coupon: z.object({ ...common, ...amountOff, code: z.string().trim().min(2, 'اكتب كود الكوبون').max(40), maxUses: z.number().int().min(0).default(0) })
    .refine(validRange, badRange).refine(validPercent, overHundred),
};
export const KINDS = ['customer', 'product', 'invoice', 'tier', 'offer', 'coupon'] as const;
export const STATES = ['draft', 'active', 'paused'] as const;
type Kind = typeof KINDS[number];
type Terms = { [K in Kind]: z.infer<(typeof termsSchemas)[K]> };
export type Rule = { [K in Kind]: { id: number; name: string; state: typeof STATES[number]; kind: K; terms: Terms[K] } }[Kind];
type TierRule = Extract<Rule, { kind: 'tier' }>;
type Tier = Terms['tier']['tiers'][number];

export const settingsSchema = z.object({
  /** When a customer discount and a product discount meet on a line. */
  policy: z.enum(['sequential', 'highest', 'customer_first', 'product_first']).default('sequential'),
  /** The most any line may be discounted, the seller's part included. */
  cap: percent.default(100),
  belowCost: z.boolean().default(false),
  /** Kept above cost by automatic discounts, in percent of it. */
  minMargin: z.number().min(0).max(1000).default(0),
});
export type Settings = z.infer<typeof settingsSchema>;

/** `cost` is in the invoice's currency; 0 when unknown. */
export type Line = {
  productId: number | null; quantity: number; price: number; groupId?: number | null; cost?: number;
  ownDiscount?: number; maxDiscount?: number | null; noPromotions?: boolean;
};
/** `rate` is the base currency's worth of one unit of the invoice's. */
export type Context = {
  date: string; warehouseId: number | null; customerId: number | null; customerGroupId?: number | null; userId?: number; userGroupIds?: number[]; coupon?: string | null; rate: number; customerCap?: number;
  /** Money the customer's points are to take off, in the base currency. */
  points?: number;
};
/** Rule 0 is the product's own discount, and POINTS the customer's loyalty points. */
export const POINTS = -1;
export type Free = { productId: number; quantity: number; ruleId: number; name: string; /** What they would have cost. */ amount: number };
export type Result = { lines: Array<{ percent: number; sources: Array<{ ruleId: number; name: string; amount: number }> }>; free: Free[]; couponError: string | null };

const left = (values: number[]) => values.reduce((rest, value) => rest * (1 - value / 100), 1);
const floor6 = (value: number) => Math.floor(value * 1e6 + 1e-3) / 1e6;
const tierFor = (tiers: Tier[], amount: number) => tiers.filter((tier) => amount >= tier.minAmount - 1e-6).sort((a, b) => b.minAmount - a.minAmount)[0];

/** Only arithmetic: `held` gives each tier rule the customer's purchases and the tier they keep. */
export function computeDiscounts(
  rules: Rule[], settings: Settings, context: Context, lines: Line[], held = new Map<number, { amount: number; kept?: Tier }>(),
): Result {
  const unusable = (rule: Rule): string | null => {
    const { from, to, branches, customers, customerGroups } = rule.terms;
    if (rule.state !== 'active') return 'موقوف';
    if (from && context.date < from) return `يبدأ من ${from}`;
    if (to && context.date > to) return `انتهى في ${to}`;
    if (branches.length && !branches.includes(context.warehouseId ?? 0)) return 'مش متاح في الفرع ده';
    if (customers.length + customerGroups.length && !customers.includes(context.customerId ?? 0) && !customerGroups.includes(context.customerGroupId ?? 0)) return 'مش متاح للعميل ده';
    const { users, userGroups } = rule.terms;
    if (users.length + userGroups.length && !users.includes(context.userId ?? 0) && !userGroups.some((id) => context.userGroupIds?.includes(id))) return 'مش متاح للمستخدم ده';
    return null;
  };
  const usable = rules.filter((rule) => !unusable(rule));
  const gross = lines.map((line) => Math.max(0, line.quantity * line.price));
  const total = gross.reduce((sum, value) => sum + value, 0);

  const matches = (terms: { products: number[]; groups: number[] }, line: Line) => terms.products.includes(line.productId ?? 0) || (!!line.groupId && terms.groups.includes(line.groupId));
  // By product, whatever lines it is bought on; the offer that gives the most.
  const free = [...new Set(lines.map((line) => line.productId))].flatMap((productId): Free[] => {
    const bought = lines.filter((line, index) => line.productId === productId && gross[index] > 0);
    if (!productId || !bought.length || bought[0].noPromotions) return [];
    const quantity = bought.reduce((sum, line) => sum + line.quantity, 0);
    return usable.flatMap((rule) => {
      if (rule.kind !== 'offer' || rule.terms.asDiscount || rule.terms.excluded.includes(productId) || !matches(rule.terms, bought[0])) return [];
      const given = Math.floor(quantity / rule.terms.buy + 1e-9) * rule.terms.free;
      return given ? [{ rule, given }] : [];
    }).sort((a, b) => b.given - a.given || a.rule.terms.priority - b.rule.terms.priority).slice(0, 1)
      .map(({ rule, given }) => ({ productId, quantity: given, ruleId: rule.id, name: rule.name, amount: given * bought[0].price }));
  });

  type Part = { ruleId: number; name: string; value: number };
  type Candidate = Part & { side: 'customer' | 'product'; exclusive: boolean; priority: number };
  const best = (from: Candidate[]) => [...from].sort((a, b) => b.value - a.value || a.priority - b.priority).slice(0, 1);
  const choose = (line: Line, index: number): Candidate[] => {
    if (!line.productId || line.noPromotions || gross[index] <= 0) return [];
    // Free goods that stand alone leave no discount beside them.
    if (free.some((item) => item.productId === line.productId && usable.some((rule) => rule.id === item.ruleId && rule.terms.exclusive))) return [];
    const found: Candidate[] = [];
    const add = (rule: Rule, side: Candidate['side'], value: number) => found.push({
      ruleId: rule.id, name: rule.name, side, value: Math.min(value, rule.terms.maxPct || 100), exclusive: rule.terms.exclusive, priority: rule.terms.priority,
    });
    for (const rule of usable) {
      if (rule.terms.excluded.includes(line.productId)) continue;
      if (rule.kind === 'customer') add(rule, 'customer', rule.terms.value);
      if (rule.kind === 'tier' && context.customerId) {
        const { amount, kept } = held.get(rule.id) ?? { amount: 0 };
        const reached = tierFor(rule.terms.tiers, amount + (rule.terms.includeCurrent ? total * context.rate : 0));
        const tier = kept && (!reached || kept.minAmount > reached.minAmount) ? kept : reached;
        if (tier) add(rule, 'customer', tier.value);
      }
      if (rule.kind === 'product' && matches(rule.terms, line) && line.quantity >= rule.terms.minQty) add(rule, 'product', rule.terms.value);
      if (rule.kind === 'offer' && rule.terms.asDiscount && matches(rule.terms, line)) {
        add(rule, 'product', ((Math.floor(line.quantity / (rule.terms.buy + rule.terms.free) + 1e-9) * rule.terms.free) / line.quantity) * 100);
      }
    }
    if (line.ownDiscount) found.push({ ruleId: 0, name: 'خصم الصنف', side: 'product', value: line.ownDiscount, exclusive: false, priority: 10 });
    const given = found.filter((item) => item.value > 0);
    const exclusive = given.filter((item) => item.exclusive);
    if (exclusive.length) return best(exclusive);
    const customer = best(given.filter((item) => item.side === 'customer'));
    const product = best(given.filter((item) => item.side === 'product'));
    if (settings.policy === 'highest') return best(given);
    if (settings.policy === 'customer_first') return customer.length ? customer : product;
    if (settings.policy === 'product_first') return product.length ? product : customer;
    return [...customer, ...product];
  };
  const parts: Part[][] = lines.map(choose);

  const limit = lines.map((line) => {
    const caps = [settings.cap, ...(context.customerCap ? [context.customerCap] : []), ...(line.maxDiscount == null ? [] : [line.maxDiscount])];
    if (!settings.belowCost && line.cost && line.price > 0) caps.push(Math.max(0, (1 - line.cost * (1 + settings.minMargin / 100) / line.price) * 100));
    return Math.min(...caps);
  });
  const floorOf = (index: number) => gross[index] * (1 - limit[index] / 100);
  const net = (index: number) => Math.max(floorOf(index), gross[index] * left(parts[index].map((part) => part.value)));

  /** What a discount on the whole invoice takes off each line it may touch. */
  type WholeInvoice = { id: number; name: string; terms: { valueType: 'percent' | 'fixed'; value: number; minAmount: number; excluded: number[]; maxPct: number } };
  const takeOff = (rule: WholeInvoice) => {
    if (total * context.rate < rule.terms.minAmount - 1e-6) return null;
    const open = lines.map((_line, index) => index).filter((index) => gross[index] > 0 && !lines[index].noPromotions && !rule.terms.excluded.includes(lines[index].productId ?? 0));
    const room = (index: number) => Math.max(0, Math.min(net(index) - floorOf(index), (net(index) * (rule.terms.maxPct || 100)) / 100));
    const base = open.reduce((sum, index) => sum + net(index), 0);
    if (base <= 0) return null;
    const off = new Map<number, number>();
    if (rule.terms.valueType === 'percent') {
      for (const index of open) off.set(index, Math.min(room(index), (net(index) * rule.terms.value) / 100));
    } else {
      // Shared by net value; what a full line cannot take goes to the others.
      let rest = Math.min(rule.terms.value / context.rate, base);
      let active = open;
      while (rest > 1e-9 && active.length) {
        const share = rest / active.reduce((sum, index) => sum + net(index), 0);
        const full = active.filter((index) => room(index) <= net(index) * share + 1e-12);
        for (const index of full.length ? full : active) {
          const amount = full.length ? room(index) : net(index) * share;
          off.set(index, amount);
          rest -= amount;
        }
        active = full.length ? active.filter((index) => !full.includes(index)) : [];
      }
    }
    return { off, amount: [...off.values()].reduce((sum, value) => sum + value, 0) };
  };
  const apply = (rule: { id: number; name: string }, { off }: { off: Map<number, number> }) => {
    for (const [index, value] of [...off].map(([index, amount]) => [index, net(index) > 0 ? (amount / net(index)) * 100 : 0])) {
      if (value > 0) parts[index] = [...parts[index], { ruleId: rule.id, name: rule.name, value }];
    }
  };
  const onInvoice = usable.flatMap((rule) => {
    const taken = rule.kind === 'invoice' ? takeOff(rule) : null;
    return taken ? [{ rule, taken }] : [];
  }).sort((a, b) => b.taken.amount - a.taken.amount || a.rule.terms.priority - b.rule.terms.priority)[0];
  if (onInvoice) apply(onInvoice.rule, onInvoice.taken);

  let couponError: string | null = null;
  const code = context.coupon?.trim().toUpperCase();
  if (code) {
    const coupon = couponOf(rules, code);
    const reason = coupon && unusable(coupon);
    const taken = coupon && !reason ? takeOff(coupon) : null;
    if (!coupon) couponError = 'الكوبون غير موجود';
    else if (reason) couponError = `الكوبون ${reason}`;
    else if (taken) apply(coupon, taken);
    else couponError = coupon.terms.minAmount ? `الكوبون للفواتير من ${coupon.terms.minAmount}` : 'الكوبون ما ينطبقش على أصناف الفاتورة';
  }

  if (context.points) {
    const points: WholeInvoice = { id: POINTS, name: 'نقاط الولاء', terms: { valueType: 'fixed', value: context.points, minAmount: 0, excluded: [], maxPct: 0 } };
    const taken = takeOff(points);
    if (taken) apply(points, taken);
  }

  return {
    couponError, free,
    lines: parts.map((items, index) => {
      const wanted = (1 - left(items.map((item) => item.value))) * 100;
      const value = floor6(Math.min(wanted, limit[index]));
      // Each rule's part of the money, shrunk together when a cap cut the total.
      let rest = gross[index];
      const sources = items.map((item) => {
        const amount = (rest * item.value) / 100;
        rest -= amount;
        return { ruleId: item.ruleId, name: item.name, amount: wanted > 0 ? (amount * value) / wanted : 0 };
      }).filter((source) => source.amount > 0);
      return { percent: value, sources };
    }),
  };
}

const couponOf = (rules: Rule[], code: string) => rules.find((rule): rule is Extract<Rule, { kind: 'coupon' }> => rule.kind === 'coupon' && rule.terms.code.toUpperCase() === code);

export async function discountSettings(orgId: number): Promise<Settings> {
  const { rows: [row] } = await db.execute(sql`SELECT settings FROM discount_settings WHERE org_id = ${orgId}`);
  return settingsSchema.parse(row?.settings ?? {});
}

export async function discountRules(orgId: number): Promise<Rule[]> {
  const { rows } = await db.execute(sql`SELECT id, name, kind, state, terms FROM discount_rules WHERE org_id = ${orgId} ORDER BY id`);
  // Rules saved before a field existed get its default.
  return (rows as unknown as Rule[]).flatMap((rule) => {
    const terms = termsSchemas[rule.kind].safeParse(rule.terms);
    return terms.success ? [{ ...rule, terms: terms.data } as Rule] : [];
  });
}

/** The start of the period a tier rule counts purchases in. */
async function periodStart(orgId: number, period: Terms['tier']['period'], date: string): Promise<string> {
  if (period === 'month') return `${date.slice(0, 7)}-01`;
  if (period === 'year') return `${date.slice(0, 4)}-01-01`;
  if (period === 'rolling_12') return moveDay(date, -1, 1);
  if (period === 'all') return '1900-01-01';
  const { closed, opened } = await fiscalYears(db, orgId);
  return [...closed.map((year) => ({ from: year.from, to: year.end })), ...opened].find((year) => date >= year.from && date <= year.to)?.from ?? `${date.slice(0, 4)}-01-01`;
}

/**
 * What customers bought before tax, in the base currency, less what came back,
 * and the tier each keeps although their purchases no longer reach it.
 */
async function tierStanding(orgId: number, rule: TierRule, date: string, only?: { customerId: number; exceptInvoice?: number | null }) {
  const { terms } = rule;
  const one = only ? sql`AND customer_id = ${only.customerId}` : sql``;
  const [{ rows }, { rows: kept }] = await Promise.all([
    db.execute(sql`
      SELECT customer_id, sum((total - COALESCE(tax_amount, 0)) * base_rate * CASE WHEN invoice_type IN ('return', 'credit_note') THEN -1 ELSE 1 END) AS amount
      FROM sales_invoices WHERE org_id = ${orgId} AND customer_id IS NOT NULL ${one} AND status NOT IN ('draft', 'cancelled')
        AND invoice_type IN ('sale', 'debit_note', 'return', 'credit_note') AND id <> ${only?.exceptInvoice ?? 0}
        AND (NOT ${terms.paidOnly} OR invoice_type <> 'sale' OR status = 'paid')
        AND (${terms.accrualBranches.length === 0} OR warehouse_id = ANY(${`{${terms.accrualBranches.join(',')}}`}::int[]))
        AND invoice_date::date BETWEEN ${await periodStart(orgId, terms.period, date)}::date AND ${date}::date
      GROUP BY customer_id`),
    db.execute(sql`SELECT customer_id, min_amount, to_char(since, 'YYYY-MM-DD') AS since FROM customer_tiers WHERE rule_id = ${rule.id} ${one}`),
  ]);
  const standing = new Map<number, { amount: number; kept?: Tier; since?: string }>(rows.map((row) => [Number(row.customer_id), { amount: Number(row.amount) }]));
  for (const row of kept) {
    const tier = terms.tiers.find((item) => item.minAmount === Number(row.min_amount));
    const since = String(row.since);
    const stays = !terms.allowDowngrade || (terms.retentionDays > 0 && date <= moveDay(since, 0, terms.retentionDays));
    const entry = standing.get(Number(row.customer_id)) ?? { amount: 0 };
    standing.set(Number(row.customer_id), { ...entry, since, kept: tier && stays ? tier : undefined });
  }
  return standing;
}

/** After a sale or a return: remembers the tier its customer is in now. */
export async function refreshTiers(orgId: number, customerId: number | null | undefined, date = new Date().toLocaleDateString('en-CA')) {
  if (!customerId) return;
  for (const rule of await discountRules(orgId)) {
    if (rule.kind !== 'tier' || rule.state !== 'active') continue;
    const { amount, kept } = (await tierStanding(orgId, rule, date, { customerId })).get(customerId) ?? { amount: 0 };
    const reached = tierFor(rule.terms.tiers, amount);
    if (kept && (!reached || kept.minAmount > reached.minAmount)) continue;
    await db.execute(reached
      ? sql`INSERT INTO customer_tiers (rule_id, customer_id, min_amount, since) VALUES (${rule.id}, ${customerId}, ${reached.minAmount}, ${date}::date)
          ON CONFLICT (rule_id, customer_id) DO UPDATE SET min_amount = EXCLUDED.min_amount, since = EXCLUDED.since WHERE customer_tiers.min_amount <> EXCLUDED.min_amount`
      : sql`DELETE FROM customer_tiers WHERE rule_id = ${rule.id} AND customer_id = ${customerId}`);
  }
}

/** Each customer's tier, and what is left to the next. */
export async function customerTiers(orgId: number, date = new Date().toLocaleDateString('en-CA')) {
  const { rows: customers } = await db.execute(sql`SELECT id, name, group_id FROM customers WHERE org_id = ${orgId} AND is_active ORDER BY name`);
  const result = [];
  for (const rule of await discountRules(orgId)) {
    if (rule.kind !== 'tier' || rule.state !== 'active') continue;
    const standing = await tierStanding(orgId, rule, date);
    const { customers: only, customerGroups, tiers } = rule.terms;
    for (const customer of customers) {
      const id = Number(customer.id);
      if (only.length + customerGroups.length && !only.includes(id) && !customerGroups.includes(Number(customer.group_id))) continue;
      const { amount, kept } = standing.get(id) ?? { amount: 0 };
      const reached = tierFor(tiers, amount);
      const isKept = !!kept && (!reached || kept.minAmount > reached.minAmount);
      const tier = isKept ? kept : reached;
      const next = [...tiers].sort((a, b) => a.minAmount - b.minAmount).find((item) => item.minAmount > Math.max(amount, tier?.minAmount ?? -1));
      result.push({ ruleId: rule.id, rule: rule.name, customerId: id, customer: String(customer.name), amount, tier: tier ?? null, isKept, next: next ?? null, toNext: next ? next.minAmount - amount : null });
    }
  }
  return result;
}

const couponUses = async (tx: DbClient, ruleId: number, exceptInvoice?: number | null) =>
  Number((await tx.execute(sql`SELECT count(DISTINCT invoice_id) AS uses FROM discount_uses WHERE rule_id = ${ruleId} AND invoice_id <> ${exceptInvoice ?? 0}`)).rows[0].uses);

/** Reads what the rules need and works the discounts out. */
export async function discountsFor(
  orgId: number, context: Omit<Context, 'customerCap' | 'customerGroupId' | 'userGroupIds'> & { invoiceId?: number | null }, lines: Array<{ productId?: number | null; quantity: number; price: number }>,
): Promise<Result> {
  const productIds = [...new Set(lines.flatMap((line) => line.productId ?? []))];
  const [rules, settings, { rows: products }, { rows: [customer] }] = await Promise.all([
    discountRules(orgId), discountSettings(orgId),
    db.execute(sql`
      SELECT p.id, p.group_id, p.default_discount, p.max_discount, p.no_promotions, COALESCE((SELECT i.avg_cost FROM inventory i WHERE i.product_id = p.id AND i.org_id = p.org_id
        AND i.warehouse_id IS NOT DISTINCT FROM ${context.warehouseId}::int LIMIT 1), 0) AS cost
      FROM products p WHERE p.org_id = ${orgId} AND p.id = ANY(${`{${productIds.join(',')}}`}::int[])`),
    db.execute(sql`SELECT max_discount_pct, group_id FROM customers WHERE id = ${context.customerId}::int AND org_id = ${orgId}`),
  ]);
  const held = new Map<number, { amount: number; kept?: Tier }>();
  for (const rule of rules) {
    if (rule.kind !== 'tier' || rule.state !== 'active' || !context.customerId) continue;
    held.set(rule.id, (await tierStanding(orgId, rule, context.date, { customerId: context.customerId, exceptInvoice: context.invoiceId })).get(context.customerId) ?? { amount: 0 });
  }
  const byId = new Map(products.map((row) => [Number(row.id), row]));
  const full = lines.map((line): Line => {
    const product = byId.get(line.productId ?? 0);
    return {
      productId: line.productId ?? null, quantity: line.quantity, price: line.price, groupId: product?.group_id ? Number(product.group_id) : null,
      cost: Number(product?.cost ?? 0) / context.rate, ownDiscount: Number(product?.default_discount ?? 0),
      maxDiscount: product?.max_discount == null ? null : Number(product.max_discount), noPromotions: product?.no_promotions === true,
    };
  });
  const userGroupIds = context.userId && rules.some((rule) => rule.terms.userGroups.length) ? await groupIdsOf({ id: context.userId, orgId }) : [];
  const known = { ...context, userGroupIds, customerCap: Number(customer?.max_discount_pct) || 0, customerGroupId: customer?.group_id ? Number(customer.group_id) : null };
  const compute = (coupon?: string) => computeDiscounts(rules, settings, { ...known, coupon }, full, held);
  const code = context.coupon?.trim().toUpperCase();
  const coupon = code && couponOf(rules, code);
  if (coupon && coupon.terms.maxUses && await couponUses(db, coupon.id, context.invoiceId) >= coupon.terms.maxUses) {
    return { ...compute(), couponError: 'الكوبون اتستخدم العدد المسموح' };
  }
  return compute(code);
}

/** Records what each rule gave a sale, for the lines that kept at least the automatic discount. */
export async function recordDiscounts(tx: DbClient, orgId: number, invoiceId: number, baseRate: number, automatic: Result, lines: Array<{ discountPercent?: string | null; isFree?: boolean }>) {
  await tx.execute(sql`DELETE FROM discount_uses WHERE invoice_id = ${invoiceId}`);
  const given = new Map<number, { name: string; amount: number }>();
  automatic.lines.forEach((line, index) => {
    if (!line.percent || Number(lines[index]?.discountPercent ?? 0) < line.percent - 0.00001) return;
    for (const source of line.sources) given.set(source.ruleId, { name: source.name, amount: (given.get(source.ruleId)?.amount ?? 0) + source.amount * baseRate });
  });
  if (lines.some((line) => line.isFree)) for (const item of automatic.free) given.set(item.ruleId, { name: item.name, amount: (given.get(item.ruleId)?.amount ?? 0) + item.amount * baseRate });
  for (const [ruleId, { name, amount }] of [...given].sort(([a], [b]) => a - b)) {
    // Two sales after the last use of a coupon wait for each other here.
    const { rows: [rule] } = await tx.execute(sql`SELECT kind, (terms ->> 'maxUses')::int AS max_uses FROM discount_rules WHERE id = ${ruleId} AND kind = 'coupon' FOR UPDATE`);
    if (Number(rule?.max_uses) && await couponUses(tx, ruleId, invoiceId) >= Number(rule.max_uses)) throw new Error('الكوبون اتستخدم العدد المسموح. شيله من الفاتورة');
    await tx.execute(sql`INSERT INTO discount_uses (org_id, invoice_id, rule_id, rule_name, amount) VALUES (${orgId}, ${invoiceId}, ${ruleId > 0 ? ruleId : null}, ${name}, ${amount.toFixed(4)})`);
  }
}
