import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { posTotals, type PosLine } from '../../../client-app/src/shared/lib/posSettings.js';
import { db } from '../db.js';
import { refuse, type Register } from './pos.js';

/**
 * The till's sales summary and sales details, by the figures of the owner's
 * Odoo module (onesoft_customer_sales_summary): every section is on one tax
 * basis, so the totals meet with tax or without it.
 */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/); const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).or(z.literal('')).default('');
export const salesReportInput = z.object({ registerId: z.number().int().positive(), from: day, to: day, timeFrom: clock, timeTo: clock, session: z.string().trim().max(20).default(''), cashierId: z.number().int().positive().nullable().default(null), includeTax: z.boolean(), includeReturns: z.boolean(), includeCancelled: z.boolean(), showCustomers: z.boolean(), showInvoices: z.boolean(), showProducts: z.boolean().default(false), showCategories: z.boolean().default(false) });

const n = (value: unknown) => Number(value ?? 0); const cents = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const NO_CUSTOMER = 'عميل نقدي'; const NO_TYPE = 'غير محدد'; const NO_CATEGORY = 'بدون فئة';

export async function salesReport(orgId: number, register: Register, f: z.infer<typeof salesReportInput>) {
  if (f.to < f.from) throw refuse('تاريخ النهاية يجب أن يكون بعد أو مساويًا لتاريخ البداية.'); if (f.from === f.to && f.timeFrom && f.timeTo && f.timeTo < f.timeFrom) throw refuse('وقت النهاية يجب أن يكون بعد أو مساويًا لوقت البداية.');
  if (f.session) { const { rows } = /^\d{1,9}$/.test(f.session) ? await db.execute(sql`SELECT id FROM pos_sessions WHERE id = ${Number(f.session)} AND register_id = ${register.id}`) : { rows: [] }; if (!rows.length) throw refuse('لا توجد جلسة بهذا الرقم في نقطة البيع.'); }
  // Whole days go by the order's own day, which a sale made without a connection keeps.
  const period = f.timeFrom || f.timeTo ? sql`o.at >= ${`${f.from} ${f.timeFrom || '00:00'}`}::timestamp AND o.at < ${f.timeTo ? sql`${`${f.to} ${f.timeTo}`}::timestamp + interval '1 minute'` : sql`${f.to}::date + 1`}` : sql`o.day BETWEEN ${f.from}::date AND ${f.to}::date`;
  const { rows } = await db.execute(sql`SELECT o.uuid, o.invoice_id, o.state, o.number, o.order_type, o.cart, o.total AS order_total, to_char(o.at, 'YYYY-MM-DD HH24:MI') AS at, u.name AS cashier, i.invoice_number, i.invoice_type, i.customer_id, i.customer_name, i.total, i.tax_amount, i.discount_amount, i.payment_breakdown FROM pos_orders o JOIN pos_sessions s ON s.id = o.session_id LEFT JOIN users u ON u.id = o.user_id LEFT JOIN sales_invoices i ON i.id = o.invoice_id
    WHERE o.org_id = ${orgId} AND s.register_id = ${register.id} AND ${period} AND ((o.state = 'paid' AND i.status <> 'cancelled' ${f.includeReturns ? sql`` : sql`AND i.invoice_type <> 'return'`}) ${f.includeCancelled ? sql`OR o.state = 'cancelled'` : sql``}) ${f.session ? sql`AND s.id = ${Number(f.session)}` : sql``} ${f.cashierId ? sql`AND o.user_id = ${f.cashierId}` : sql``} ORDER BY o.at DESC LIMIT 20000`);
  const { rows: methods } = await db.execute(sql`SELECT code, name_ar FROM payment_methods WHERE org_id = ${orgId}`); const methodName = new Map(methods.map((m) => [String(m.code), String(m.name_ar)]));

  type Customer = { id: number; name: string; orders: number; total: number; cash: number; bank: number; credit: number }; type Part = { name: string; orders: number; amount: number };
  const customers = new Map<number | string, Customer>(); const payments = new Map<string, Part>(); const types = new Map<string, Part>(register.settings.orderTypes ? register.settings.types.filter((t) => t.active).map((t) => [t.name, { name: t.name, orders: 0, amount: 0 }]) : []);
  const add = (to: Map<string, Part>, name: string, amount: number) => { const part = to.get(name) ?? { name, orders: 0, amount: 0 }; part.orders++; part.amount += amount; to.set(name, part); };
  const sum = { gross: 0, returns: 0, net: 0, tax: 0, discounts: 0, discountOrders: 0, orders: 0, refunds: 0, cancelled: 0, cancelledAmount: 0 };
  const worth = new Map<number, number>();
  const details = rows.map((o) => {
    const line = { key: String(o.uuid), at: String(o.at), invoice: String(o.invoice_number ?? ''), order: o.number ? String(o.number) : '', cashier: String(o.cashier ?? ''), customer: String(o.customer_name || NO_CUSTOMER), type: String(o.order_type || NO_TYPE) };
    if (o.state === 'cancelled') { const { total, tax } = posTotals(((o.cart as { lines?: PosLine[] } | null)?.lines ?? [])); const amount = f.includeTax ? total : total - tax; sum.cancelled++; sum.cancelledAmount += amount; return { ...line, methods: '', status: 'cancelled' as const, tax, total: cents(amount) }; }
    const back = o.invoice_type === 'return'; const sign = back ? -1 : 1; const whole = sign * n(o.total); const tax = sign * n(o.tax_amount); const amount = f.includeTax ? whole : whole - tax;
    worth.set(n(o.invoice_id), amount); sum.orders++; sum.net += amount; sum.tax += tax; if (back) { sum.refunds++; sum.returns -= amount; } else { sum.gross += amount; if (n(o.discount_amount) > 0) { sum.discounts += n(o.discount_amount); sum.discountOrders++; } }
    add(types, line.type, amount); const key = o.customer_id ? n(o.customer_id) : line.customer; const row = customers.get(key) ?? { id: n(o.customer_id), name: line.customer, orders: 0, total: 0, cash: 0, bank: 0, credit: 0 }; row.orders++; row.total += amount; customers.set(key, row);
    const paid = Object.entries((o.payment_breakdown ?? {}) as Record<string, unknown>); for (const [code, value] of paid) { const part = whole ? sign * n(value) * (amount / whole) : 0; add(payments, methodName.get(code) ?? code, part); row[code === 'CASH' ? 'cash' : code === 'ACCOUNT' ? 'credit' : 'bank'] += part; }
    return { ...line, methods: paid.map(([code]) => methodName.get(code) ?? code).join(' / '), status: back ? 'refund' as const : 'paid' as const, tax: cents(tax), total: cents(amount) };
  });
  const share = (parts: Iterable<Part>) => [...parts].map((part) => ({ ...part, amount: cents(part.amount), percent: sum.net ? part.amount / sum.net * 100 : 0 }));
  const sold = sum.orders - sum.refunds;
  // Each invoice's amount is shared among its lines by what they cost, so the goods add up to the net sales.
  type Goods = { name: string; quantity: number; amount: number }; const products = new Map<string, Goods>(); const categories = new Map<string, Goods>(); const signs = new Map(rows.map((o) => [n(o.invoice_id), o.invoice_type === 'return' ? -1 : 1]));
  if ((f.showProducts || f.showCategories) && worth.size) {
    const cost = f.includeTax ? sql`it.total` : sql`(it.total - COALESCE(it.tax_amount, 0))`; const { rows: lines } = await db.execute(sql`SELECT it.invoice_id, it.product_id, it.product_name, it.quantity, c.id AS category_id, c.name AS category, ${cost} / NULLIF(sum(${cost}) OVER (PARTITION BY it.invoice_id), 0) AS part FROM sales_invoice_items it LEFT JOIN products p ON p.id = it.product_id LEFT JOIN pos_categories c ON c.id = p.pos_category_id WHERE it.org_id = ${orgId} AND it.invoice_id = ANY(${`{${[...worth.keys()].join(',')}}`}::int[]) ORDER BY it.invoice_id DESC, it.id`);
    const put = (to: Map<string, Goods>, key: unknown, name: string, quantity: number, amount: number) => { const one = to.get(String(key)) ?? { name, quantity: 0, amount: 0 }; one.quantity += quantity; one.amount += amount; to.set(String(key), one); };
    for (const l of lines) { const quantity = n(l.quantity) * signs.get(n(l.invoice_id))!; const amount = worth.get(n(l.invoice_id))! * n(l.part); put(products, l.product_id ?? l.product_name, String(l.product_name), quantity, amount); put(categories, l.category_id, String(l.category ?? NO_CATEGORY), quantity, amount); }
  }
  const goods = (from: Map<string, Goods>) => [...from.values()].map((one) => ({ name: one.name, quantity: Math.round(one.quantity * 1000) / 1000, amount: cents(one.amount), percent: sum.net ? one.amount / sum.net * 100 : 0 })).sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  return {
    summary: { ...sum, gross: cents(sum.gross), returns: cents(sum.returns), net: cents(sum.net), tax: cents(sum.tax), discounts: cents(sum.discounts), cancelledAmount: cents(sum.cancelledAmount), average: sold ? cents(sum.gross / sold) : 0 },
    payments: share(payments.values()).sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name)), types: share(types.values()),
    customers: f.showCustomers ? [...customers.values()].map((c) => ({ ...c, total: cents(c.total), cash: cents(c.cash), bank: cents(c.bank), credit: cents(c.credit) })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)) : [],
    products: f.showProducts ? goods(products) : [], categories: f.showCategories ? goods(categories) : [],
    details: f.showInvoices ? details : [],
  };
}

/** Whoever sold at this register, and the one asking. */
export async function reportCashiers(registerId: number, userId: number) {
  const { rows } = await db.execute(sql`SELECT u.id, u.name FROM users u WHERE u.id = ${userId} OR u.id IN (SELECT o.user_id FROM pos_orders o JOIN pos_sessions s ON s.id = o.session_id WHERE s.register_id = ${registerId}) ORDER BY u.name`);
  return rows.map((u) => ({ id: n(u.id), name: String(u.name ?? '') }));
}
