import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db.js';
import type { DbClient } from './PostingEngine.js';
import { fiscalYears, moveDay } from './fiscalYears.js';
import { groupIdsOf } from '../lib/permissions.js';
import { computeDiscounts, couponOf, tierFor, type Context, type Line, type Result } from '../../../client-app/src/shared/lib/discountRules.js';
export { computeDiscounts, POINTS, type Context, type Free, type Line, type Result } from '../../../client-app/src/shared/lib/discountRules.js';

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
export type Tier = Terms['tier']['tiers'][number];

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

/** Everything the till needs to work discounts out by itself while it has no connection. No costs: what the till knows, its user sees. */
export async function discountsOffline(user: { id: number; orgId: number }, date: string) {
  const { orgId } = user; const rules = (await discountRules(orgId)).filter((rule) => rule.state === 'active' && rule.kind !== 'coupon');
  const { rows: products } = await db.execute(sql`SELECT id, group_id, default_discount, max_discount, no_promotions FROM products WHERE org_id = ${orgId} AND is_active AND pos_visible`); const { rows: customers } = await db.execute(sql`SELECT id, group_id, max_discount_pct FROM customers WHERE org_id = ${orgId} AND (group_id IS NOT NULL OR max_discount_pct > 0)`);
  const tiers = []; for (const rule of rules) if (rule.kind === 'tier') for (const [customerId, { amount, kept }] of await tierStanding(orgId, rule, date)) tiers.push({ ruleId: rule.id, customerId, amount, kept });
  return {
    rules, settings: await discountSettings(orgId), userId: user.id, userGroupIds: await groupIdsOf(user), tiers,
    products: products.map((row) => ({ productId: Number(row.id), groupId: row.group_id ? Number(row.group_id) : null, ownDiscount: Number(row.default_discount ?? 0), maxDiscount: row.max_discount == null ? null : Number(row.max_discount), noPromotions: row.no_promotions === true })),
    customers: customers.map((row) => ({ id: Number(row.id), groupId: row.group_id ? Number(row.group_id) : null, cap: Number(row.max_discount_pct) || 0 })),
  };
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
