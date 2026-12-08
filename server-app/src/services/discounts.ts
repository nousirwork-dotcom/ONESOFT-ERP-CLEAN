import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db.js';
import type { DbClient } from './PostingEngine.js';
import { fiscalYears } from './fiscalYears.js';

/**
 * Automatic discounts on a sale. The result is one percentage per line, so
 * tax, e-invoicing and posting see an ordinary line discount.
 *
 *   line:    the customer side (customer rule or accumulated tier) and the
 *            product side (product rule or offer) each give their best
 *   invoice: then the best invoice rule, then the coupon, off what is left
 *
 * A discount comes off the net of the one before it: 10% then 5% is 14.5%.
 * An exclusive rule stands alone on its line. Nothing goes over the caps or,
 * unless switched off, below cost.
 */

const ids = z.array(z.number().int().positive()).max(5000).default([]);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null);
const percent = z.number().min(0).max(100, 'نسبة الخصم لا تزيد عن 100%');
const common = {
  from: day, to: day,
  /** Empty: every branch, every customer, no product left out. */
  branches: ids, customers: ids, excluded: ids,
  /** Stands alone instead of adding to the others. */
  exclusive: z.boolean().default(false),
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
    tiers: z.array(z.object({ name: z.string().trim().max(100), minAmount: z.number().min(0), value: percent })).min(1, 'ضيف شريحة على الأقل').max(20),
  }).refine(validRange, badRange).refine((rule) => new Set(rule.tiers.map((tier) => tier.minAmount)).size === rule.tiers.length, 'كل شريحة لازم يكون لها حد مختلف'),
  /** Buy some, get some of the same product free. */
  offer: z.object({ ...common, ...picked, buy: z.number().int().min(1), free: z.number().int().min(1) }).refine(validRange, badRange).refine(hasProducts, noProducts),
  coupon: z.object({ ...common, ...amountOff, code: z.string().trim().min(2, 'اكتب كود الكوبون').max(40), maxUses: z.number().int().min(0).default(0) })
    .refine(validRange, badRange).refine(validPercent, overHundred),
};
export const KINDS = ['customer', 'product', 'invoice', 'tier', 'offer', 'coupon'] as const;
type Kind = typeof KINDS[number];
type Terms = { [K in Kind]: z.infer<(typeof termsSchemas)[K]> };
export type Rule = { [K in Kind]: { id: number; name: string; isActive: boolean; kind: K; terms: Terms[K] } }[Kind];

export const settingsSchema = z.object({
  /** When a customer discount and a product discount meet on a line. */
  policy: z.enum(['sequential', 'highest', 'customer_first', 'product_first']).default('sequential'),
  cap: percent.default(100),
  belowCost: z.boolean().default(false),
});
export type Settings = z.infer<typeof settingsSchema>;

/** `cost` is in the invoice's currency; 0 when unknown. */
export type Line = { productId: number | null; quantity: number; price: number; groupId?: number | null; cost?: number };
/** `rate` is the base currency's worth of one unit of the invoice's. */
export type Context = { date: string; warehouseId: number | null; customerId: number | null; coupon?: string | null; rate: number; customerCap?: number };
export type Result = { lines: Array<{ percent: number; sources: Array<{ ruleId: number; name: string; amount: number }> }>; couponError: string | null };

const left = (values: number[]) => values.reduce((rest, value) => rest * (1 - value / 100), 1);
const floor6 = (value: number) => Math.floor(value * 1e6 + 1e-3) / 1e6;

/** Only arithmetic: `tierAmounts` holds the customer's purchases for each tier rule. */
export function computeDiscounts(rules: Rule[], settings: Settings, context: Context, lines: Line[], tierAmounts = new Map<number, number>()): Result {
  const unusable = (rule: Rule): string | null => {
    const { from, to, branches, customers } = rule.terms;
    if (!rule.isActive) return 'موقوف';
    if (from && context.date < from) return `يبدأ من ${from}`;
    if (to && context.date > to) return `انتهى في ${to}`;
    if (branches.length && !branches.includes(context.warehouseId ?? 0)) return 'مش متاح في الفرع ده';
    if (customers.length && !customers.includes(context.customerId ?? 0)) return 'مش متاح للعميل ده';
    return null;
  };
  const usable = rules.filter((rule) => !unusable(rule));
  const gross = lines.map((line) => Math.max(0, line.quantity * line.price));
  const total = gross.reduce((sum, value) => sum + value, 0);

  type Candidate = { rule: Rule; value: number; side: 'customer' | 'product' };
  const best = (from: Candidate[]) => [...from].sort((a, b) => b.value - a.value).slice(0, 1);
  const choose = (line: Line, index: number): Candidate[] => {
    if (!line.productId || gross[index] <= 0) return [];
    const found: Candidate[] = [];
    const matches = (terms: { products: number[]; groups: number[] }) => terms.products.includes(line.productId!) || (!!line.groupId && terms.groups.includes(line.groupId));
    for (const rule of usable) {
      if (rule.terms.excluded.includes(line.productId)) continue;
      if (rule.kind === 'customer') found.push({ rule, value: rule.terms.value, side: 'customer' });
      if (rule.kind === 'tier' && context.customerId) {
        const bought = (tierAmounts.get(rule.id) ?? 0) + (rule.terms.includeCurrent ? total * context.rate : 0);
        const reached = rule.terms.tiers.filter((tier) => bought >= tier.minAmount - 1e-6).sort((a, b) => b.minAmount - a.minAmount)[0];
        if (reached) found.push({ rule, value: reached.value, side: 'customer' });
      }
      if (rule.kind === 'product' && matches(rule.terms) && line.quantity >= rule.terms.minQty) found.push({ rule, value: rule.terms.value, side: 'product' });
      if (rule.kind === 'offer' && matches(rule.terms)) {
        const free = Math.floor(line.quantity / (rule.terms.buy + rule.terms.free)) * rule.terms.free;
        if (free) found.push({ rule, value: (free / line.quantity) * 100, side: 'product' });
      }
    }
    const exclusive = found.filter((item) => item.rule.terms.exclusive);
    if (exclusive.length) return best(exclusive);
    const customer = best(found.filter((item) => item.side === 'customer'));
    const product = best(found.filter((item) => item.side === 'product'));
    if (settings.policy === 'highest') return best(found);
    if (settings.policy === 'customer_first') return customer.length ? customer : product;
    if (settings.policy === 'product_first') return product.length ? product : customer;
    return [...customer, ...product];
  };
  const parts = lines.map((line, index) => choose(line, index).map(({ rule, value }) => ({ rule, value })));

  const limit = lines.map((line) => {
    const caps = [settings.cap, ...(context.customerCap ? [context.customerCap] : [])];
    if (!settings.belowCost && line.cost && line.price > 0) caps.push(Math.max(0, (1 - line.cost / line.price) * 100));
    return Math.min(...caps);
  });
  const net = (index: number) => gross[index] * Math.max(1 - limit[index] / 100, left(parts[index].map((part) => part.value)));

  /** Off what is left of the lines it may touch; a line held by an exclusive rule is not one. */
  const takeOff = (rule: Extract<Rule, { kind: 'invoice' | 'coupon' }>) => {
    const open = lines.map((_line, index) => index).filter((index) => gross[index] > 0 && !rule.terms.excluded.includes(lines[index].productId ?? 0)
      && !parts[index].some((part) => part.rule.terms.exclusive));
    const base = open.reduce((sum, index) => sum + (rule.terms.exclusive ? gross[index] : net(index)), 0);
    if (base <= 0 || base * context.rate < rule.terms.minAmount - 1e-6) return null;
    const value = Math.min(100, rule.terms.valueType === 'percent' ? rule.terms.value : (rule.terms.value / context.rate / base) * 100);
    return { open, value, amount: (base * value) / 100 };
  };
  const apply = (rule: Rule, { open, value }: { open: number[]; value: number }) => {
    for (const index of open) parts[index] = rule.terms.exclusive ? [{ rule, value }] : [...parts[index], { rule, value }];
  };
  const onInvoice = usable.flatMap((rule) => {
    const taken = rule.kind === 'invoice' ? takeOff(rule) : null;
    return taken ? [{ rule, taken }] : [];
  }).sort((a, b) => b.taken.amount - a.taken.amount)[0];
  if (onInvoice) apply(onInvoice.rule, onInvoice.taken);

  let couponError: string | null = null;
  const code = context.coupon?.trim().toUpperCase();
  if (code) {
    const coupon = rules.find((rule): rule is Extract<Rule, { kind: 'coupon' }> => rule.kind === 'coupon' && rule.terms.code.toUpperCase() === code);
    const reason = coupon && unusable(coupon);
    const taken = coupon && !reason ? takeOff(coupon) : null;
    if (!coupon) couponError = 'الكوبون غير موجود';
    else if (reason) couponError = `الكوبون ${reason}`;
    else if (taken) apply(coupon, taken);
    else couponError = coupon.terms.minAmount ? `الكوبون للفواتير من ${coupon.terms.minAmount}` : 'الكوبون ما ينطبقش على أصناف الفاتورة';
  }

  return {
    couponError,
    lines: parts.map((items, index) => {
      const wanted = (1 - left(items.map((item) => item.value))) * 100;
      const value = floor6(Math.min(wanted, limit[index]));
      // Each rule's part of the money, shrunk together when a cap cut the total.
      let rest = gross[index];
      const sources = items.map((item) => {
        const amount = (rest * item.value) / 100;
        rest -= amount;
        return { ruleId: item.rule.id, name: item.rule.name, amount: wanted > 0 ? (amount * value) / wanted : 0 };
      }).filter((source) => source.amount > 0);
      return { percent: value, sources };
    }),
  };
}

export async function discountSettings(orgId: number): Promise<Settings> {
  const { rows: [row] } = await db.execute(sql`SELECT settings FROM discount_settings WHERE org_id = ${orgId}`);
  return settingsSchema.parse(row?.settings ?? {});
}

export async function discountRules(orgId: number): Promise<Rule[]> {
  const { rows } = await db.execute(sql`SELECT id, name, kind, is_active AS "isActive", terms FROM discount_rules WHERE org_id = ${orgId} ORDER BY id`);
  return rows as unknown as Rule[];
}

/** The start of the period a tier rule counts purchases in. */
async function periodStart(orgId: number, period: Terms['tier']['period'], date: string): Promise<string> {
  if (period === 'month') return `${date.slice(0, 7)}-01`;
  if (period === 'year') return `${date.slice(0, 4)}-01-01`;
  if (period === 'rolling_12') return new Date(Date.UTC(Number(date.slice(0, 4)) - 1, Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)) + 1)).toISOString().slice(0, 10);
  if (period === 'all') return '1900-01-01';
  const { closed, opened } = await fiscalYears(db, orgId);
  return [...closed.map((year) => ({ from: year.from, to: year.end })), ...opened].find((year) => date >= year.from && date <= year.to)?.from ?? `${date.slice(0, 4)}-01-01`;
}

const couponUses = async (tx: DbClient, ruleId: number, exceptInvoice?: number | null) =>
  Number((await tx.execute(sql`SELECT count(DISTINCT invoice_id) AS uses FROM discount_uses WHERE rule_id = ${ruleId} AND invoice_id <> ${exceptInvoice ?? 0}`)).rows[0].uses);

/** Reads what the rules need and works the discounts out. */
export async function discountsFor(
  orgId: number, context: Omit<Context, 'customerCap'> & { invoiceId?: number | null }, lines: Array<{ productId?: number | null; quantity: number; price: number }>,
): Promise<Result> {
  const rules = await discountRules(orgId);
  const code = context.coupon?.trim().toUpperCase();
  if (!rules.some((rule) => rule.isActive)) return { lines: lines.map(() => ({ percent: 0, sources: [] })), couponError: code ? 'الكوبون غير موجود' : null };
  const productIds = [...new Set(lines.flatMap((line) => line.productId ?? []))];
  const [settings, { rows: products }, { rows: [customer] }] = await Promise.all([
    discountSettings(orgId),
    db.execute(sql`
      SELECT p.id, p.group_id, COALESCE((SELECT i.avg_cost FROM inventory i WHERE i.product_id = p.id AND i.org_id = p.org_id
        AND i.warehouse_id IS NOT DISTINCT FROM ${context.warehouseId}::int LIMIT 1), 0) AS cost
      FROM products p WHERE p.org_id = ${orgId} AND p.id = ANY(${`{${productIds.join(',')}}`}::int[])`),
    db.execute(sql`SELECT max_discount_pct FROM customers WHERE id = ${context.customerId}::int AND org_id = ${orgId}`),
  ]);
  const tierAmounts = new Map<number, number>();
  for (const rule of rules) {
    if (rule.kind !== 'tier' || !rule.isActive || !context.customerId) continue;
    // What they bought before tax, in the base currency, less what came back.
    const { rows: [row] } = await db.execute(sql`
      SELECT COALESCE(sum((total - COALESCE(tax_amount, 0)) * base_rate * CASE WHEN invoice_type IN ('return', 'credit_note') THEN -1 ELSE 1 END), 0) AS amount
      FROM sales_invoices WHERE org_id = ${orgId} AND customer_id = ${context.customerId} AND status NOT IN ('draft', 'cancelled')
        AND invoice_type IN ('sale', 'debit_note', 'return', 'credit_note') AND id <> ${context.invoiceId ?? 0}
        AND invoice_date::date BETWEEN ${await periodStart(orgId, rule.terms.period, context.date)}::date AND ${context.date}::date`);
    tierAmounts.set(rule.id, Number(row.amount));
  }
  const byId = new Map(products.map((row) => [Number(row.id), row]));
  const full = lines.map((line) => {
    const product = byId.get(line.productId ?? 0);
    return {
      productId: line.productId ?? null, quantity: line.quantity, price: line.price,
      groupId: product?.group_id ? Number(product.group_id) : null, cost: Number(product?.cost ?? 0) / context.rate,
    };
  });
  const compute = (coupon?: string) => computeDiscounts(rules, settings, { ...context, coupon, customerCap: Number(customer?.max_discount_pct) || 0 }, full, tierAmounts);
  const coupon = code && rules.find((rule): rule is Extract<Rule, { kind: 'coupon' }> => rule.kind === 'coupon' && rule.terms.code.toUpperCase() === code);
  if (coupon && coupon.terms.maxUses && await couponUses(db, coupon.id, context.invoiceId) >= coupon.terms.maxUses) {
    return { ...compute(), couponError: 'الكوبون اتستخدم العدد المسموح' };
  }
  return compute(code);
}

/** Records what each rule gave a sale, for the lines that kept the automatic discount. */
export async function recordDiscounts(tx: DbClient, orgId: number, invoiceId: number, baseRate: number, automatic: Result, lines: Array<{ discountPercent?: string | null }>) {
  await tx.execute(sql`DELETE FROM discount_uses WHERE invoice_id = ${invoiceId}`);
  const given = new Map<number, { name: string; amount: number }>();
  automatic.lines.forEach((line, index) => {
    if (!line.percent || Math.abs(Number(lines[index]?.discountPercent ?? 0) - line.percent) > 0.00001) return;
    for (const source of line.sources) given.set(source.ruleId, { name: source.name, amount: (given.get(source.ruleId)?.amount ?? 0) + source.amount * baseRate });
  });
  for (const [ruleId, { name, amount }] of [...given].sort(([a], [b]) => a - b)) {
    // Two sales after the last use of a coupon wait for each other here.
    const { rows: [rule] } = await tx.execute(sql`SELECT kind, (terms ->> 'maxUses')::int AS max_uses FROM discount_rules WHERE id = ${ruleId} AND kind = 'coupon' FOR UPDATE`);
    if (Number(rule?.max_uses) && await couponUses(tx, ruleId, invoiceId) >= Number(rule.max_uses)) throw new Error('الكوبون اتستخدم العدد المسموح. شيله من الفاتورة');
    await tx.execute(sql`INSERT INTO discount_uses (org_id, invoice_id, rule_id, rule_name, amount) VALUES (${orgId}, ${invoiceId}, ${ruleId}, ${name}, ${amount.toFixed(4)})`);
  }
}
