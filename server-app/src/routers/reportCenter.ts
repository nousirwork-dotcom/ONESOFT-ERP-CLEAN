import { z } from 'zod';
import { sql, type SQL } from 'drizzle-orm';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { rowsOf } from '../services/postingPipeline.js';
import { branchMovements } from '../services/branchCurrency.js';
import { movements as partyMovements } from './partyAccounts.js';
import { can, forbid, hidesCost, isAdmin, rightsOf, type PermissionUser } from '../lib/permissions.js';
import { limitsFor } from '../lib/productLimits.js';

/**
 * The report center: the reports of the OneSoft Odoo module (onesoft_reports),
 * rebuilt on OneSoft's own tables. Every report reads one filter set (period,
 * branch/warehouse, «تضمين الحركات غير المرحلة» and the report's own options)
 * and returns its columns with its rows, so one screen shows them all.
 *
 * Saved and posted: a document counts once it is saved (not a draft, not
 * cancelled). Unchecking «تضمين الحركات غير المرحلة» keeps the posted ones only:
 * posted invoices and vouchers, posted entries (journal_entry_lines) and the
 * stock movements linked to posting (pending_stock_movements.status = 'linked').
 * Amounts are in the base currency (× base_rate), like the entries.
 */

export const REPORT_IDS = [
  'sales-summary', 'sales-documents', 'item-profitability', 'invoice-profitability', 'uninvoiced-orders', 'delivery-gaps',
  'customer-trial-balance', 'customer-statement', 'customer-collection', 'payment-promises', 'customer-notes', 'message-log',
  'purchase-report', 'purchase-cost', 'supplier-trial-balance', 'supplier-statement',
  'inventory-summary', 'inventory-valuation', 'stock-movement',
  'account-trial-balance', 'account-statement', 'purchase-reconciliation', 'balance-confirmation',
] as const;
export type ReportId = typeof REPORT_IDS[number];

type Kind = 'text' | 'money' | 'qty' | 'pct' | 'date' | 'status';
type Column = { key: string; label: string; kind?: Kind };
type Cell = string | number | null;
/** A row: its cells by column key; `_kind` marks group headers, subtotals and opening rows; `_party` opens a confirmation letter. */
type Row = Record<string, Cell | undefined> & { _kind?: 'group' | 'subtotal' | 'opening'; _posted?: number; _party?: string };
type Result = { columns: Column[]; rows: Row[]; total?: Row; notes?: string[] };

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const input = z.object({
  report: z.enum(REPORT_IDS),
  fromDate: day.optional(),
  toDate: day.optional(),
  warehouseId: z.number().int().positive().optional(),
  /** «من فرع / إلى فرع»: the branches chosen. */
  warehouseIds: z.array(z.number().int().positive()).max(500).optional(),
  includeUnposted: z.boolean().default(true),
  groupBy: z.string().max(30).optional(),
  display: z.string().max(30).optional(),
  partyId: z.number().int().positive().optional(),
  /** «مصدر المبيعات»: all, ordinary sales invoices, or the till's (point of sale). */
  source: z.enum(['all', 'sale', 'pos']).optional(),
  /** «المستخدم / مندوب البيع»: the seller, else the user who saved the invoice. */
  userId: z.number().int().positive().optional(),
  productId: z.number().int().positive().optional(),
  accountId: z.number().int().positive().optional(),
  level: z.number().int().min(1).max(9).optional(),
  minAmount: z.number().min(0).optional(),
  flags: z.array(z.string().max(30)).max(10).default([]),
  sortBy: z.string().max(30).optional(),
  sortDesc: z.boolean().optional(),
});
type Input = z.infer<typeof input>;
type Ctx = { user: PermissionUser & { name?: string | null } };

/* ─── Shared pieces ─────────────────────────────────────────────────────────── */

const num = (v: unknown) => Number(v ?? 0) || 0;
const r2 = (v: number) => Math.round(v * 100) / 100;
const r4 = (v: number) => Math.round(v * 10000) / 10000;
const pct = (part: number, whole: number) => (Math.abs(whole) < 0.005 ? null : r2((part / whole) * 100));
const text = (v: unknown) => (v === null || v === undefined ? '' : String(v));
/** One collator for every sort: localeCompare looks its rules up again at each comparison, seconds over 30,000 rows. */
const byArabic = new Intl.Collator('ar').compare;

const DOC_TYPES: Record<string, string> = {
  sale: 'فاتورة مبيعات', return: 'مردود مبيعات', credit_note: 'إشعار دائن', debit_note: 'إشعار مدين', order: 'أمر بيع', quote: 'عرض سعر',
  sales_invoice: 'فاتورة مبيعات', sales_return: 'مردود مبيعات', purchase_invoice: 'فاتورة مشتريات', purchase_return: 'مردود مشتريات',
  invoice: 'فاتورة مشتريات', receipt_voucher: 'سند قبض', payment_voucher: 'سند صرف', journal_entry: 'قيد يومية',
  stock_voucher: 'سند مخزني', inventory_count: 'جرد مخزون', production_receipt: 'استلام إنتاج', production_issue: 'صرف إنتاج',
  sales_cogs: 'تكلفة مبيعات', purchase_to_inventory: 'توريد مشتريات', year_closing: 'قيد إقفال السنة', opening_entry: 'قيد افتتاحي',
};
const docType = (t: unknown) => DOC_TYPES[text(t)] ?? text(t);
const status = (posted: unknown) => (posted === true || posted === 'linked' ? 'مرحّل' : 'غير مرحّل');

/** Inclusive period on a timestamp column. */
function period(column: SQL, from?: string, to?: string) {
  return sql`${from ? sql`${column} >= ${from}::date` : sql`true`} AND ${to ? sql`${column} < (${to}::date + 1)` : sql`true`}`;
}

/** The warehouses a user may see: those chosen, else those of their branches (null: all). */
async function scopeOf(user: PermissionUser, warehouseId?: number, warehouseIds?: number[]): Promise<number[] | null> {
  const chosen = warehouseIds?.length ? [...new Set(warehouseIds)] : warehouseId ? [warehouseId] : null;
  if (isAdmin(user)) return chosen;
  const { branches } = await rightsOf(user);
  if (!branches.length) return chosen;
  if (chosen) {
    // A range may pass over branches the user may not see: those are left out, never shown.
    const mine = chosen.filter((id) => branches.includes(id));
    if (!mine.length) throw forbid('هذا الفرع خارج صلاحياتك');
    return mine;
  }
  return branches;
}
const inScope = (column: SQL, ids: number[] | null) => (ids ? sql`${column} IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})` : sql`true`);

/** Who may open which report: sales, purchases and stock by «تقارير المبيعات والمشتريات والمخزون»; accounts by the financial reports. */
const ACCOUNTING: ReportId[] = ['customer-trial-balance', 'customer-statement', 'supplier-trial-balance', 'supplier-statement', 'account-trial-balance', 'account-statement', 'purchase-reconciliation', 'balance-confirmation', 'customer-collection'];
const COSTED: ReportId[] = ['item-profitability', 'invoice-profitability', 'inventory-valuation', 'purchase-cost'];
async function assertMay(user: PermissionUser, report: ReportId) {
  if (isAdmin(user)) return;
  const rights = await rightsOf(user);
  const allowed = ACCOUNTING.includes(report)
    ? can(rights, 'reports', 'view') || (report.startsWith('customer') && can(rights, 'customers', 'view')) || (report.startsWith('supplier') && can(rights, 'suppliers', 'view'))
    : report === 'message-log' ? can(rights, 'messaging', 'view') || can(rights, 'stock_reports', 'view')
      : can(rights, 'stock_reports', 'view') || can(rights, 'reports', 'view');
  if (!allowed) throw forbid('ليس لديك صلاحية عرض هذا التقرير');
  if (COSTED.includes(report) && await hidesCost(user)) throw forbid('ليس لديك صلاحية عرض التكلفة');
}

/** Sums the numeric cells of rows into a total row. */
function totalOf(rows: Row[], keys: string[], label: Record<string, Cell>): Row {
  const total: Row = { ...label };
  for (const key of keys) total[key] = r2(rows.reduce((sum, row) => sum + (row._kind ? 0 : num(row[key])), 0));
  return total;
}

/** Groups rows by a key into header + rows + subtotal blocks (none: as they are). */
function grouped(rows: Row[], keyOf: ((row: Row) => string) | null, labelKey: string, sumKeys: string[]): Row[] {
  if (!keyOf) return rows;
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = keyOf(row) || '—'; const own = groups.get(key);
    if (own) own.push(row); else groups.set(key, [row]);
  }
  const out: Row[] = [];
  for (const [key, members] of [...groups.entries()].sort(([a], [b]) => byArabic(a, b))) {
    out.push({ _kind: 'group', [labelKey]: key });
    out.push(...members);
    out.push({ ...totalOf(members, sumKeys, { [labelKey]: `إجمالي ${key} (${members.length})` }), _kind: 'subtotal' });
  }
  return out;
}

/* ─── Sales ─────────────────────────────────────────────────────────────────── */

/**
 * The source and seller filters of the sales reports. A till sale is an invoice a
 * point-of-sale order made (pos_orders.invoice_id); its return, one made from it.
 */
function salesFilters(i: Input) {
  const pos = sql`(EXISTS (SELECT 1 FROM pos_orders po WHERE po.invoice_id = s.id) OR EXISTS (SELECT 1 FROM pos_orders po WHERE po.invoice_id = s.ref_invoice_id))`;
  return sql`${i.source === 'pos' ? sql`AND ${pos}` : i.source === 'sale' ? sql`AND NOT ${pos}` : sql``}
    ${i.userId ? sql`AND COALESCE(s.seller_user_id, s.user_id) = ${i.userId}` : sql``}`;
}

const SALES_DIMENSIONS: Record<string, string> = {
  none: 'الإجمالي', customer: 'العميل', user: 'المستخدم', product: 'الصنف', group: 'مجموعة الصنف', branch: 'الفرع / المخزن',
  book: 'دفتر المبيعات', document: 'المستند', day: 'اليوم', month: 'الشهر',
};

/** The saved invoices and returns a sales report takes. */
const salesWhere = (orgId: number, i: Input, scope: number[] | null, types: string[]) => sql`
      s.org_id = ${orgId} AND s.status NOT IN ('draft', 'cancelled')
      AND s.invoice_type::text IN (${sql.join(types.map((t) => sql`${t}`), sql`, `)})
      AND (s.is_posted OR ${i.includeUnposted}) ${salesFilters(i)}
      AND ${period(sql`s.invoice_date`, i.fromDate, i.toDate)}
      AND ${inScope(sql`s.warehouse_id`, scope)}
      ${i.partyId ? sql`AND s.customer_id = ${i.partyId}` : sql``}`;

/** One row per sales line of a saved invoice or return, in the base currency. */
async function salesLines(orgId: number, i: Input, scope: number[] | null, types = ['sale', 'return']) {
  return rowsOf(await db.execute(sql`
    SELECT s.id AS doc_id, s.invoice_number AS number, s.invoice_type::text AS type, to_char(s.invoice_date, 'YYYY-MM-DD') AS day,
           s.is_posted AS posted, s.customer_id, COALESCE(c.name, NULLIF(s.customer_name, ''), 'عميل نقدي') AS customer,
           s.warehouse_id, COALESCE(w.name, '—') AS warehouse, COALESCE(u.name, '—') AS user_name, COALESCE(j.name, '—') AS book,
           it.id AS line_id, it.product_id, COALESCE(p.code, it.product_code, '') AS code, COALESCE(p.name, it.product_name, '') AS product,
           COALESCE(g.name, 'بدون مجموعة') AS grp, COALESCE(p.item_type, '') AS item_type, COALESCE(it.unit, p.unit, '') AS unit,
           it.quantity, COALESCE(s.base_rate, 1) * (it.total - COALESCE(it.tax_amount, 0)) AS net,
           COALESCE(s.base_rate, 1) * COALESCE(it.tax_amount, 0) AS tax, COALESCE(s.base_rate, 1) * it.total AS gross
    FROM sales_invoices s
    JOIN sales_invoice_items it ON it.invoice_id = s.id
    LEFT JOIN customers c ON c.id = s.customer_id
    LEFT JOIN warehouses w ON w.id = s.warehouse_id
    LEFT JOIN users u ON u.id = COALESCE(s.seller_user_id, s.user_id)
    LEFT JOIN document_journals j ON j.id = s.journal_id
    LEFT JOIN products p ON p.id = it.product_id
    LEFT JOIN product_groups g ON g.id = p.group_id
    WHERE ${salesWhere(orgId, i, scope, types)}
    ORDER BY s.invoice_date, s.id, it.sort_order, it.id
  `));
}

function dimensionOf(groupBy: string, row: Record<string, unknown>) {
  switch (groupBy) {
    case 'customer': return text(row.customer);
    case 'user': return text(row.user_name);
    case 'product': return `${text(row.code)} ${text(row.product)}`.trim();
    case 'group': return text(row.grp);
    case 'branch': return text(row.warehouse);
    case 'book': return text(row.book);
    case 'document': return `${text(row.number)} — ${text(row.day)}`;
    case 'day': return text(row.day);
    case 'month': return text(row.day).slice(0, 7);
    case 'supplier': return text(row.supplier);
    default: return 'الإجمالي';
  }
}

/** What each grouping is keyed by, as the label it shows. */
const SALES_KEYS: Record<string, SQL> = {
  none: sql`'الإجمالي'::text`, customer: sql`COALESCE(c.name, NULLIF(s.customer_name, ''), 'عميل نقدي')`, user: sql`COALESCE(u.name, '—')`,
  product: sql`btrim(COALESCE(p.code, it.product_code, '') || ' ' || COALESCE(p.name, it.product_name, ''))`, group: sql`COALESCE(g.name, 'بدون مجموعة')`,
  branch: sql`COALESCE(w.name, '—')`, book: sql`COALESCE(j.name, '—')`, document: sql`s.invoice_number || ' — ' || to_char(s.invoice_date, 'YYYY-MM-DD')`,
  day: sql`to_char(s.invoice_date, 'YYYY-MM-DD')`, month: sql`to_char(s.invoice_date, 'YYYY-MM')`,
};

/** Summed in the database: two years of a shop are a hundred thousand lines, too many to bring here to add. */
async function salesSummary(orgId: number, i: Input, scope: number[] | null): Promise<Result> {
  const groupBy = i.groupBy && SALES_DIMENSIONS[i.groupBy] ? i.groupBy : 'none';
  const withReturns = !i.flags.includes('noReturns');
  const back = sql`(s.invoice_type = 'return')`;
  const net = sql`COALESCE(s.base_rate, 1) * (it.total - COALESCE(it.tax_amount, 0))`;
  const tax = sql`COALESCE(s.base_rate, 1) * COALESCE(it.tax_amount, 0)`;
  const gross = sql`COALESCE(s.base_rate, 1) * it.total`;
  const sums = rowsOf(await db.execute(sql`
    SELECT ${SALES_KEYS[groupBy]} AS label, count(DISTINCT s.id) AS docs, sum(CASE WHEN ${back} THEN -it.quantity ELSE it.quantity END) AS qty,
           sum(${net}) FILTER (WHERE NOT ${back}) AS s_net, sum(CASE WHEN ${back} THEN -(${tax}) ELSE ${tax} END) AS s_tax, sum(${gross}) FILTER (WHERE NOT ${back}) AS s_gross,
           sum(${net}) FILTER (WHERE ${back}) AS r_net, sum(${gross}) FILTER (WHERE ${back}) AS r_gross
    FROM sales_invoices s
    JOIN sales_invoice_items it ON it.invoice_id = s.id
    LEFT JOIN customers c ON c.id = s.customer_id
    LEFT JOIN warehouses w ON w.id = s.warehouse_id
    LEFT JOIN users u ON u.id = COALESCE(s.seller_user_id, s.user_id)
    LEFT JOIN document_journals j ON j.id = s.journal_id
    LEFT JOIN products p ON p.id = it.product_id
    LEFT JOIN product_groups g ON g.id = p.group_id
    WHERE ${salesWhere(orgId, i, scope, withReturns ? ['sale', 'return'] : ['sale'])}
    GROUP BY 1
  `));
  const rows: Row[] = sums.map((a) => ({
    label: text(a.label), docs: num(a.docs), qty: r4(num(a.qty)), sNet: r2(num(a.s_net)), sTax: r2(num(a.s_tax)), sGross: r2(num(a.s_gross)),
    rNet: r2(num(a.r_net)), rGross: r2(num(a.r_gross)), net: r2(num(a.s_net) - num(a.r_net)), netGross: r2(num(a.s_gross) - num(a.r_gross)),
  })).sort((a, b) => byArabic(a.label, b.label));
  const keys = ['qty', 'sNet', 'sTax', 'sGross', 'rNet', 'rGross', 'net', 'netGross'];
  const columns: Column[] = [
    { key: 'label', label: SALES_DIMENSIONS[groupBy] === 'الإجمالي' ? 'البيان' : SALES_DIMENSIONS[groupBy] },
    { key: 'docs', label: 'عدد المستندات', kind: 'qty' },
    ...(groupBy === 'product' || groupBy === 'group' ? [{ key: 'qty', label: 'صافي الكمية', kind: 'qty' as Kind }] : []),
    { key: 'sNet', label: 'المبيعات قبل الضريبة', kind: 'money' }, { key: 'sTax', label: 'صافي ضريبة المبيعات', kind: 'money' },
    { key: 'sGross', label: 'المبيعات شامل الضريبة', kind: 'money' },
    ...(withReturns ? [{ key: 'rNet', label: 'المردودات قبل الضريبة', kind: 'money' as Kind }, { key: 'rGross', label: 'المردودات شامل الضريبة', kind: 'money' as Kind }] : []),
    { key: 'net', label: 'صافي المبيعات قبل الضريبة', kind: 'money' }, { key: 'netGross', label: 'صافي المبيعات شامل الضريبة', kind: 'money' },
  ];
  return { columns, rows, total: totalOf(rows, keys, { label: 'الإجمالي' }) };
}

async function salesDocuments(orgId: number, i: Input, scope: number[] | null): Promise<Result> {
  const docs = rowsOf(await db.execute(sql`
    SELECT s.id, s.invoice_number AS number, s.invoice_type::text AS type, to_char(s.invoice_date, 'YYYY-MM-DD') AS day, s.is_posted AS posted,
           COALESCE(c.name, NULLIF(s.customer_name, ''), 'عميل نقدي') AS customer, COALESCE(w.name, '—') AS warehouse,
           COALESCE(s.base_rate, 1) * (s.total - COALESCE(s.tax_amount, 0)) AS net, COALESCE(s.base_rate, 1) * COALESCE(s.tax_amount, 0) AS tax,
           COALESCE(s.base_rate, 1) * s.total AS gross
    FROM sales_invoices s LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN warehouses w ON w.id = s.warehouse_id
    WHERE s.org_id = ${orgId} AND s.status NOT IN ('draft', 'cancelled') AND s.invoice_type IN ('sale', 'return')
      AND (s.is_posted OR ${i.includeUnposted}) ${i.display === 'unposted' ? sql`AND NOT s.is_posted` : sql``} ${salesFilters(i)}
      AND ${period(sql`s.invoice_date`, i.fromDate, i.toDate)} AND ${inScope(sql`s.warehouse_id`, scope)}
      ${i.partyId ? sql`AND s.customer_id = ${i.partyId}` : sql``}
    ORDER BY s.invoice_date, s.id
  `));
  const rows: Row[] = docs.map((d, n) => {
    const sign = d.type === 'return' ? -1 : 1;
    return {
      n: n + 1, day: text(d.day), number: text(d.number), type: docType(d.type), customer: text(d.customer), warehouse: text(d.warehouse),
      net: r2(sign * num(d.net)), tax: r2(sign * num(d.tax)), gross: r2(sign * num(d.gross)), status: status(d.posted), _posted: d.posted ? 1 : 0,
    };
  });
  return {
    columns: [
      { key: 'n', label: 'م', kind: 'qty' }, { key: 'day', label: 'التاريخ', kind: 'date' }, { key: 'number', label: 'رقم المستند' },
      { key: 'type', label: 'نوع المستند' }, { key: 'customer', label: 'العميل' }, { key: 'warehouse', label: 'الفرع / المخزن' },
      { key: 'net', label: 'قبل الضريبة', kind: 'money' }, { key: 'tax', label: 'الضريبة', kind: 'money' }, { key: 'gross', label: 'شامل الضريبة', kind: 'money' },
      { key: 'status', label: 'حالة الترحيل', kind: 'status' },
    ],
    rows,
    total: totalOf(rows, ['net', 'tax', 'gross'], { number: `الإجمالي (${rows.length})` }),
    notes: ['المردودات تظهر بالسالب وتُخصم من الإجمالي.'],
  };
}

/** The cost each sales document took out of stock per product: its own movements and those of stock vouchers made from it. */
const movedCosts = (orgId: number, includeUnposted: boolean) => sql`
    SELECT doc_id, product_id, sum(cost) AS cost FROM (
      SELECT m.source_doc_id AS doc_id, m.product_id, -(m.quantity * m.unit_cost) AS cost
      FROM pending_stock_movements m
      WHERE m.org_id = ${orgId} AND m.source_doc_type IN ('sales_invoice', 'sales_return') AND m.status <> 'cancelled'
        AND (m.status = 'linked' OR ${includeUnposted})
      UNION ALL
      SELECT v.source_doc_id, m.product_id, -(m.quantity * m.unit_cost)
      FROM pending_stock_movements m JOIN stock_vouchers v ON v.id = m.source_doc_id AND v.org_id = m.org_id
      WHERE m.org_id = ${orgId} AND m.source_doc_type = 'stock_voucher' AND v.source_doc_type IN ('sales_invoice', 'sales_return')
        AND m.status <> 'cancelled' AND (m.status = 'linked' OR ${includeUnposted})
    ) x GROUP BY doc_id, product_id`;
/** Each item's average cost now, over the warehouses that hold it. */
const averageCosts = (orgId: number) => sql`
    SELECT product_id, CASE WHEN sum(GREATEST(quantity, 0)) > 0 THEN sum(GREATEST(quantity, 0) * avg_cost) / sum(GREATEST(quantity, 0)) ELSE max(avg_cost) END AS cost
    FROM inventory WHERE org_id = ${orgId} GROUP BY product_id`;

async function salesCosts(orgId: number, includeUnposted: boolean) {
  const [rows, avg] = (await Promise.all([db.execute(movedCosts(orgId, includeUnposted)), db.execute(averageCosts(orgId))])).map(rowsOf);
  return {
    moved: new Map(rows.map((r) => [`${r.doc_id}:${r.product_id}`, num(r.cost)])),
    average: new Map(avg.map((r) => [num(r.product_id), num(r.cost)])),
  };
}

/**
 * The same sales and costs summed in the database, per document and item: what
 * costedSales works out line by line. An item's share of its movement's cost is
 * the whole of it once its lines are together; with no movement, its average cost.
 */
const costedSums = (orgId: number, i: Input, scope: number[] | null) => sql`
    WITH sold AS (
      SELECT s.id AS doc_id, it.product_id, CASE WHEN it.product_id IS NULL THEN COALESCE(it.product_name, '') END AS loose,
             min(it.product_code) AS item_code, min(it.product_name) AS item_name, count(*) FILTER (WHERE it.quantity <> 0) AS lines, sum(it.quantity) AS qty,
             sum(COALESCE(s.base_rate, 1) * (it.total - COALESCE(it.tax_amount, 0))) AS net
      FROM sales_invoices s JOIN sales_invoice_items it ON it.invoice_id = s.id
      WHERE ${salesWhere(orgId, i, scope, ['sale', 'return'])}
      GROUP BY 1, 2, 3
    ), moved AS (${movedCosts(orgId, i.includeUnposted)}
    ), average AS (${averageCosts(orgId)}
    ), costed AS (
      SELECT o.doc_id, o.product_id, o.loose, o.item_code, o.item_name, d.sign * o.qty AS qty, d.sign * o.net AS sales,
             CASE WHEN abs(m.cost) > 0.00001 THEN CASE WHEN o.lines > 0 THEN m.cost ELSE 0 END WHEN p.item_type = 'service' THEN 0 ELSE d.sign * o.qty * COALESCE(a.cost, 0) END AS cost,
             CASE WHEN abs(m.cost) > 0.00001 OR p.item_type = 'service' THEN 0 ELSE o.lines END AS guessed
      FROM sold o
      CROSS JOIN LATERAL (SELECT CASE WHEN s.invoice_type = 'return' THEN -1 ELSE 1 END AS sign FROM sales_invoices s WHERE s.id = o.doc_id) d
      LEFT JOIN moved m ON m.doc_id = o.doc_id AND m.product_id = o.product_id
      LEFT JOIN average a ON a.product_id = o.product_id
      LEFT JOIN products p ON p.id = o.product_id
    )`;

/** Sales lines with their cost: the movement's cost shared by quantity, else the item's average cost (an estimate). */
async function costedSales(orgId: number, i: Input, scope: number[] | null) {
  const lines = await salesLines(orgId, i, scope);
  const { moved, average } = await salesCosts(orgId, i.includeUnposted);
  const qtyOf = new Map<string, number>();
  for (const l of lines) qtyOf.set(`${l.doc_id}:${l.product_id}`, (qtyOf.get(`${l.doc_id}:${l.product_id}`) ?? 0) + num(l.quantity));
  let estimated = 0;
  const out = lines.map((l) => {
    const sign = l.type === 'return' ? -1 : 1;
    const key = `${l.doc_id}:${l.product_id}`;
    const m = moved.get(key);
    const qty = num(l.quantity);
    let cost: number;
    if (m && Math.abs(m) > 0.00001) cost = m * (qty / (qtyOf.get(key) || qty || 1));
    else if (l.item_type === 'service') cost = 0;
    else { cost = sign * qty * (average.get(num(l.product_id)) ?? 0); if (qty) estimated++; }
    return { ...l, sq: sign * qty, sNet: sign * num(l.net), sCost: cost } as Record<string, unknown> & { sq: number; sNet: number; sCost: number };
  });
  return { lines: out, estimated };
}

const PROFIT_COLUMNS: Column[] = [
  { key: 'qty', label: 'الكمية المباعة', kind: 'qty' }, { key: 'sales', label: 'صافي المبيعات', kind: 'money' }, { key: 'cost', label: 'صافي التكلفة', kind: 'money' },
  { key: 'avgPrice', label: 'متوسط سعر البيع', kind: 'money' }, { key: 'avgCost', label: 'متوسط سعر التكلفة', kind: 'money' }, { key: 'profit', label: 'الربح', kind: 'money' },
  { key: 'markup', label: 'الربح إلى التكلفة %', kind: 'pct' }, { key: 'margin', label: 'الربح إلى البيع %', kind: 'pct' },
];
function profitCells(qty: number, sales: number, cost: number) {
  const profit = sales - cost;
  return {
    qty: r4(qty), sales: r2(sales), cost: r2(cost), avgPrice: qty ? r2(sales / qty) : null, avgCost: qty ? r2(cost / qty) : null,
    profit: r2(profit), markup: pct(profit, cost), margin: pct(profit, sales),
  };
}
function profitTotal(rows: Row[], label: Record<string, Cell>): Row {
  const plain = rows.filter((r) => !r._kind);
  const qty = plain.reduce((s, r) => s + num(r.qty), 0); const sales = plain.reduce((s, r) => s + num(r.sales), 0); const cost = plain.reduce((s, r) => s + num(r.cost), 0);
  return { ...label, ...profitCells(qty, sales, cost) };
}
const estimateNote = (n: number) => (n ? [`${n} سطرًا بلا حركة مخزنية محسوبة تكلفتها بمتوسط تكلفة الصنف الحالي (تقديري).`] : []);

async function itemProfitability(orgId: number, i: Input, scope: number[] | null): Promise<Result> {
  const sums = rowsOf(await db.execute(sql`${costedSums(orgId, i, scope)}
    SELECT COALESCE(max(p.code), min(k.item_code), '') AS code, COALESCE(max(p.name), min(k.item_name), '') AS name, COALESCE(max(g.name), 'بدون مجموعة') AS grp,
           sum(k.qty) AS qty, sum(k.sales) AS sales, sum(k.cost) AS cost, sum(k.guessed) AS guessed
    FROM costed k LEFT JOIN products p ON p.id = k.product_id LEFT JOIN product_groups g ON g.id = p.group_id
    GROUP BY k.product_id, k.loose ORDER BY min(k.doc_id)
  `));
  const estimated = sums.reduce((n, a) => n + num(a.guessed), 0);
  let rows: Row[] = sums.map((a) => ({ code: text(a.code), name: text(a.name), group: text(a.grp), ...profitCells(num(a.qty), num(a.sales), num(a.cost)) }));
  rows = sortRows(rows, i.sortBy ?? 'name', i.sortDesc);
  if (i.groupBy === 'group') rows = groupedProfit(rows, (r) => text(r.group), 'name');
  return {
    columns: [{ key: 'code', label: 'الكود' }, { key: 'name', label: 'الصنف' }, { key: 'group', label: 'المجموعة' }, ...PROFIT_COLUMNS],
    rows, total: profitTotal(rows, { name: 'الإجمالي' }), notes: estimateNote(estimated),
  };
}

function sortRows(rows: Row[], by: string, desc?: boolean) {
  const dir = desc ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = a[by]; const y = b[by];
    if (typeof x === 'number' || typeof y === 'number') return dir * (num(x) - num(y));
    return dir * byArabic(text(x), text(y));
  });
}
function groupedProfit(rows: Row[], keyOf: (r: Row) => string, labelKey: string): Row[] {
  const groups = new Map<string, Row[]>();
  for (const row of rows) { const key = keyOf(row) || '—'; const own = groups.get(key); if (own) own.push(row); else groups.set(key, [row]); }
  const out: Row[] = [];
  for (const [key, members] of [...groups.entries()].sort(([a], [b]) => byArabic(a, b))) {
    out.push({ _kind: 'group', [labelKey]: key }, ...members, { ...profitTotal(members, { [labelKey]: `إجمالي ${key}` }), _kind: 'subtotal' });
  }
  return out;
}

async function invoiceProfitability(orgId: number, i: Input, scope: number[] | null): Promise<Result> {
  // Its items, when asked for, are read line by line; the invoices alone are summed in the database.
  const itemsOf = new Map<string, Awaited<ReturnType<typeof costedSales>>['lines']>();
  if (i.flags.includes('items')) for (const l of (await costedSales(orgId, i, scope)).lines) { const id = text(l.doc_id); const own = itemsOf.get(id); if (own) own.push(l); else itemsOf.set(id, [l]); }
  const sums = rowsOf(await db.execute(sql`${costedSums(orgId, i, scope)}
    SELECT s.id, s.invoice_number AS number, s.invoice_type::text AS type, to_char(s.invoice_date, 'YYYY-MM-DD') AS day, s.is_posted AS posted,
           COALESCE(c.name, NULLIF(s.customer_name, ''), 'عميل نقدي') AS customer, COALESCE(w.name, '—') AS warehouse, COALESCE(u.name, '—') AS user_name, COALESCE(j.name, '—') AS book,
           k.qty, k.sales, k.cost, k.guessed
    FROM (SELECT doc_id, sum(qty) AS qty, sum(sales) AS sales, sum(cost) AS cost, sum(guessed) AS guessed FROM costed GROUP BY doc_id) k
    JOIN sales_invoices s ON s.id = k.doc_id
    LEFT JOIN customers c ON c.id = s.customer_id
    LEFT JOIN warehouses w ON w.id = s.warehouse_id
    LEFT JOIN users u ON u.id = COALESCE(s.seller_user_id, s.user_id)
    LEFT JOIN document_journals j ON j.id = s.journal_id
    ORDER BY s.invoice_date, s.id
  `));
  const estimated = sums.reduce((n, a) => n + num(a.guessed), 0);
  let rows: Row[] = sums.map((a) => ({
    _doc: text(a.id), number: text(a.number), day: text(a.day), type: docType(a.type), customer: text(a.customer), user: text(a.user_name), warehouse: text(a.warehouse), book: text(a.book), _posted: a.posted ? 1 : 0,
    ...profitCells(num(a.qty), num(a.sales), num(a.cost)),
  }));
  rows = sortRows(rows, i.sortBy ?? 'number', i.sortDesc);
  const keyOf: Record<string, (r: Row) => string> = {
    customer: (r) => text(r.customer), user: (r) => text(r.user), branch: (r) => text(r.warehouse), book: (r) => text(r.book), day: (r) => text(r.day), month: (r) => text(r.day).slice(0, 7),
  };
  const total = profitTotal(rows, { number: 'الإجمالي' });
  if (i.groupBy && keyOf[i.groupBy]) rows = groupedProfit(rows, keyOf[i.groupBy], 'number');
  // Each invoice's items under it, shown as detail rows that the totals leave out.
  if (i.flags.includes('items')) {
    rows = rows.flatMap((r) => (r._kind ? [r] : [r, ...(itemsOf.get(text(r._doc)) ?? []).map((l) => ({
      _kind: 'opening' as const, customer: `${text(l.code)} ${text(l.product)}`.trim(), ...profitCells(l.sq, l.sNet, l.sCost),
    }))]));
  }
  return {
    columns: [{ key: 'day', label: 'التاريخ', kind: 'date' }, { key: 'number', label: 'رقم الفاتورة' }, { key: 'type', label: 'النوع' }, { key: 'customer', label: 'العميل / الصنف' }, ...PROFIT_COLUMNS],
    rows: rows.map(({ _doc, ...r }) => r as Row), total, notes: estimateNote(estimated),
  };
}

async function uninvoicedOrders(orgId: number, i: Input, scope: number[] | null): Promise<Result> {
  const orders = rowsOf(await db.execute(sql`
    SELECT o.id, o.invoice_number AS number, to_char(o.invoice_date, 'YYYY-MM-DD') AS day, COALESCE(c.name, NULLIF(o.customer_name, ''), '—') AS customer,
           COALESCE(w.name, '—') AS warehouse, COALESCE(o.base_rate, 1) * o.total AS total,
           COALESCE((SELECT sum(COALESCE(s.base_rate, 1) * s.total) FROM sales_invoices s
                     WHERE s.org_id = o.org_id AND s.invoice_type = 'sale' AND s.status NOT IN ('draft', 'cancelled') AND (s.is_posted OR ${i.includeUnposted})
                       AND s.based_on_type = 'order' AND s.based_on_number = o.invoice_number), 0) AS invoiced
    FROM sales_invoices o LEFT JOIN customers c ON c.id = o.customer_id LEFT JOIN warehouses w ON w.id = o.warehouse_id
    WHERE o.org_id = ${orgId} AND o.invoice_type = 'order' AND o.status NOT IN ('draft', 'cancelled')
      AND ${period(sql`o.invoice_date`, i.fromDate, i.toDate)} AND ${inScope(sql`o.warehouse_id`, scope)}
    ORDER BY o.invoice_date, o.id
  `));
  const rows: Row[] = orders.map((o) => ({
    day: text(o.day), number: text(o.number), customer: text(o.customer), warehouse: text(o.warehouse), total: r2(num(o.total)), invoiced: r2(num(o.invoiced)),
    remaining: r2(num(o.total) - num(o.invoiced)), state: num(o.invoiced) > 0.005 ? 'مفوتر جزئيًا' : 'غير مفوتر',
  })).filter((r) => num(r.remaining) > 0.005);
  return {
    columns: [{ key: 'day', label: 'تاريخ الأمر', kind: 'date' }, { key: 'number', label: 'رقم أمر البيع' }, { key: 'customer', label: 'العميل' }, { key: 'warehouse', label: 'الفرع / المخزن' },
      { key: 'total', label: 'قيمة الأمر', kind: 'money' }, { key: 'invoiced', label: 'المفوتر', kind: 'money' }, { key: 'remaining', label: 'المتبقي بلا فوترة', kind: 'money' }, { key: 'state', label: 'الحالة', kind: 'status' }],
    rows, total: totalOf(rows, ['total', 'invoiced', 'remaining'], { number: `الإجمالي (${rows.length})` }),
    notes: ['الفاتورة تُحسب على الأمر حين تُعمل «بناءً على» رقمه.'],
  };
}

/** What a document invoiced against what moved in stock for it, per product (sales: delivered; purchases: received). */
async function documentGaps(orgId: number, i: Input, scope: number[] | null, side: 'sales' | 'purchase', onlyGaps = false) {
  const isSales = side === 'sales';
  const docs = sql.identifier(isSales ? 'sales_invoices' : 'purchase_invoices');
  const items = sql.identifier(isSales ? 'sales_invoice_items' : 'purchase_invoice_items');
  const party = isSales ? sql`COALESCE(c.name, NULLIF(d.customer_name, ''), '—')` : sql`COALESCE(c.name, NULLIF(d.supplier_name, ''), '—')`;
  const partyJoin = isSales ? sql`LEFT JOIN customers c ON c.id = d.customer_id` : sql`LEFT JOIN suppliers c ON c.id = d.supplier_id`;
  const typeCond = isSales ? sql`d.invoice_type IN ('sale', 'return')` : sql`d.invoice_type IN ('invoice', 'return') AND (d.is_posted OR NOT onesoft_is_held('purchase', d.id))`;
  const sourceOf = isSales ? sql`CASE WHEN d.invoice_type = 'return' THEN 'sales_return' ELSE 'sales_invoice' END` : sql`CASE WHEN d.invoice_type = 'return' THEN 'purchase_return' ELSE 'purchase_invoice' END`;
  // A sale or a purchase return takes stock out (movement < 0); a purchase or a sales return brings it in.
  const outward = isSales ? sql`d.invoice_type <> 'return'` : sql`d.invoice_type = 'return'`;
  return rowsOf(await db.execute(sql`
    WITH lines AS ( -- summed by number first: the names come after, for the rows that stay
      SELECT d.id AS doc_id, ${sourceOf} AS source, ${outward} AS outward, it.product_id,
             CASE WHEN it.product_id IS NULL THEN COALESCE(it.product_name, '') END AS loose, min(it.product_code) AS item_code, min(it.product_name) AS item_name,
             sum(it.quantity) AS qty, sum(COALESCE(d.base_rate, 1) * (it.total - COALESCE(it.tax_amount, 0))) AS value
      FROM ${docs} d JOIN ${items} it ON it.invoice_id = d.id
      WHERE d.org_id = ${orgId} AND d.status NOT IN ('draft', 'cancelled') AND ${typeCond} AND (d.is_posted OR ${i.includeUnposted})
        AND ${period(sql`d.invoice_date`, i.fromDate, i.toDate)} AND ${inScope(sql`d.warehouse_id`, scope)}
      GROUP BY d.id, it.product_id, loose
    ), moved AS (
      SELECT source, doc_id, product_id, sum(quantity) AS qty, sum(quantity * unit_cost) AS value, bool_or(status = 'unposted') AS unposted FROM (
        SELECT m.source_doc_type AS source, m.source_doc_id AS doc_id, m.product_id, m.quantity, m.unit_cost, m.status
        FROM pending_stock_movements m
        WHERE m.org_id = ${orgId} AND m.source_doc_type IN (${isSales ? sql`'sales_invoice', 'sales_return'` : sql`'purchase_invoice', 'purchase_return'`})
          AND m.status <> 'cancelled' AND (m.status = 'linked' OR ${i.includeUnposted})
        UNION ALL
        SELECT v.source_doc_type, v.source_doc_id, m.product_id, m.quantity, m.unit_cost, m.status
        FROM pending_stock_movements m JOIN stock_vouchers v ON v.id = m.source_doc_id AND v.org_id = m.org_id
        WHERE m.org_id = ${orgId} AND m.source_doc_type = 'stock_voucher' AND v.source_doc_id IS NOT NULL
          AND m.status <> 'cancelled' AND (m.status = 'linked' OR ${i.includeUnposted})
      ) x GROUP BY 1, 2, 3
    ), compared AS (
      SELECT l.*, COALESCE(CASE WHEN l.outward THEN -m.qty ELSE m.qty END, 0) AS moved_qty,
             COALESCE(CASE WHEN l.outward THEN -m.value ELSE m.value END, 0) AS moved_value, COALESCE(m.unposted, false) AS moved_unposted
      FROM lines l LEFT JOIN moved m ON m.source = l.source AND m.doc_id = l.doc_id AND m.product_id = l.product_id
    )
    SELECT k.*, d.invoice_number AS number, d.invoice_type::text AS type, to_char(d.invoice_date, 'YYYY-MM-DD') AS day, d.is_posted AS posted,
           ${party} AS party, COALESCE(w.name, '—') AS warehouse, COALESCE(p.code, k.item_code, '') AS code, COALESCE(p.name, k.item_name, '') AS product, COALESCE(p.item_type, '') AS item_type
    FROM compared k JOIN ${docs} d ON d.id = k.doc_id ${partyJoin}
    LEFT JOIN warehouses w ON w.id = d.warehouse_id LEFT JOIN products p ON p.id = k.product_id
    ${onlyGaps ? sql`WHERE k.qty <> k.moved_qty` : sql``}
    ORDER BY day, k.doc_id, code
  `));
}

async function deliveryGaps(orgId: number, i: Input, scope: number[] | null): Promise<Result> {
  const lines = (await documentGaps(orgId, i, scope, 'sales', true)).filter((l) => i.flags.includes('services') || l.item_type !== 'service');
  const filter = i.display ?? 'all';
  const rows: Row[] = lines.map((l) => {
    const gap = r4(num(l.qty) - num(l.moved_qty));
    return {
      day: text(l.day), number: text(l.number), type: docType(l.type), customer: text(l.party), code: text(l.code), product: text(l.product),
      invoiced: r4(num(l.qty)), delivered: r4(num(l.moved_qty)), gap,
      state: Math.abs(gap) < 0.0001 ? 'مطابق' : gap > 0 ? 'مفوتر أكثر من المسلّم' : 'مسلّم أكثر من المفوتر',
    };
  }).filter((r) => Math.abs(num(r.gap)) >= 0.0001 && (filter === 'all' || (filter === 'invoiced_not_delivered' ? num(r.gap) > 0 : num(r.gap) < 0)));
  return {
    columns: [{ key: 'day', label: 'التاريخ', kind: 'date' }, { key: 'number', label: 'رقم المستند' }, { key: 'type', label: 'النوع' }, { key: 'customer', label: 'العميل' },
      { key: 'code', label: 'الكود' }, { key: 'product', label: 'الصنف' }, { key: 'invoiced', label: 'الكمية المفوترة', kind: 'qty' }, { key: 'delivered', label: 'الكمية المسلّمة', kind: 'qty' },
      { key: 'gap', label: 'الفرق', kind: 'qty' }, { key: 'state', label: 'نوع الفرق', kind: 'status' }],
    rows, total: totalOf(rows, ['invoiced', 'delivered', 'gap'], { number: `الإجمالي (${rows.length})` }),
    notes: ['المسلّم: ما خرج من المخزن بالفاتورة نفسها أو بسندات مخزنية مصنوعة منها.'],
  };
}

/* ─── Customers and suppliers ───────────────────────────────────────────────── */

type Party = 'customer' | 'supplier';
const PARTY_LABEL = { customer: 'العميل', supplier: 'المورد' } as const;

/** A party's movements (partyAccounts.movements) with the branch of each document. */
async function partyLines(kind: Party, orgId: number, i: Input, scope: number[] | null, partyId?: number) {
  return rowsOf(await db.execute(sql`
    SELECT * FROM (
      SELECT x.party_id, x.type, x.id, x.number, to_char(x.date, 'YYYY-MM-DD') AS day, x.note, x.debit, x.credit, x.posted, x.created_at,
             CASE WHEN x.type IN ('sales_invoice', 'sales_return', 'credit_note', 'debit_note') THEN (SELECT warehouse_id FROM sales_invoices WHERE id = x.id)
                  WHEN x.type IN ('purchase_invoice', 'purchase_return') THEN (SELECT warehouse_id FROM purchase_invoices WHERE id = x.id)
                  WHEN x.type = 'receipt_voucher' THEN (SELECT b.warehouse_id FROM receipt_vouchers r JOIN document_journals b ON b.id = r.journal_id WHERE r.id = x.id)
                  WHEN x.type = 'payment_voucher' THEN (SELECT b.warehouse_id FROM payment_vouchers r JOIN document_journals b ON b.id = r.journal_id WHERE r.id = x.id)
                  ELSE (SELECT b.warehouse_id FROM journal_entries e JOIN document_journals b ON b.id = e.journal_id WHERE e.id = x.id) END AS warehouse_id
      FROM ${partyMovements(kind, orgId)} x
      WHERE (x.posted OR ${i.includeUnposted}) ${partyId ? sql`AND x.party_id = ${partyId}` : sql``}
        AND ${i.toDate ? sql`x.date < (${i.toDate}::date + 1)` : sql`true`}
    ) y WHERE ${inScope(sql`y.warehouse_id`, scope)}
    ORDER BY y.day, y.created_at, y.type, y.id
  `));
}
/** debit - credit of a party's opening balance: a customer owes it, a supplier is owed it. */
const openingSign = (kind: Party) => (kind === 'customer' ? 1 : -1);

async function partyTotals(kind: Party, orgId: number, i: Input, scope: number[] | null) {
  const parties = rowsOf(await db.execute(sql`
    SELECT id, code, name, phone, ${kind === 'customer' ? sql`credit_limit` : sql`0 AS credit_limit`}, opening_balance, is_active FROM ${sql.identifier(kind === 'customer' ? 'customers' : 'suppliers')}
    WHERE org_id = ${orgId} ORDER BY code NULLS LAST, name
  `));
  const lines = await partyLines(kind, orgId, i, scope);
  const acc = new Map<number, { before: number; debit: number; credit: number }>();
  for (const p of parties) acc.set(num(p.id), { before: scope ? 0 : openingSign(kind) * num(p.opening_balance), debit: 0, credit: 0 });
  for (const l of lines) {
    const a = acc.get(num(l.party_id));
    if (!a) continue;
    if (i.fromDate && text(l.day) < i.fromDate) a.before += num(l.debit) - num(l.credit);
    else { a.debit += num(l.debit); a.credit += num(l.credit); }
  }
  return parties.map((p) => ({ party: p, ...acc.get(num(p.id))!, closing: 0 })).map((r) => ({ ...r, closing: r.before + r.debit - r.credit }));
}
const dc = (value: number) => ({ debit: value > 0.005 ? r2(value) : 0, credit: value < -0.005 ? r2(-value) : 0 });

async function partyTrialBalance(kind: Party, orgId: number, i: Input, scope: number[] | null): Promise<Result> {
  const filter = i.display ?? 'all';
  const rows: Row[] = (await partyTotals(kind, orgId, i, scope)).filter((r) => {
    const moved = Math.abs(r.debit) > 0.005 || Math.abs(r.credit) > 0.005;
    const zero = Math.abs(r.closing) < 0.005;
    if (filter === 'movement') return moved;
    if (filter === 'zero') return zero && (moved || Math.abs(r.before) > 0.005);
    if (filter === 'balance') return !zero;
    return moved || !zero || Math.abs(r.before) > 0.005;
  }).map((r) => {
    const open = dc(r.before); const close = dc(r.closing);
    return { code: text(r.party.code), name: text(r.party.name), openDebit: open.debit, openCredit: open.credit, debit: r2(r.debit), credit: r2(r.credit), closeDebit: close.debit, closeCredit: close.credit };
  });
  const keys = ['openDebit', 'openCredit', 'debit', 'credit', 'closeDebit', 'closeCredit'];
  return {
    columns: [{ key: 'code', label: 'الكود' }, { key: 'name', label: PARTY_LABEL[kind] },
      { key: 'openDebit', label: 'رصيد أول المدة مدين', kind: 'money' }, { key: 'openCredit', label: 'رصيد أول المدة دائن', kind: 'money' },
      { key: 'debit', label: 'حركة الفترة مدين', kind: 'money' }, { key: 'credit', label: 'حركة الفترة دائن', kind: 'money' },
      { key: 'closeDebit', label: 'رصيد آخر المدة مدين', kind: 'money' }, { key: 'closeCredit', label: 'رصيد آخر المدة دائن', kind: 'money' }],
    rows, total: totalOf(rows, keys, { name: `الإجمالي (${rows.length})` }),
    notes: scope ? ['عند اختيار فرع لا يدخل الرصيد الافتتاحي المسجل في ملف الطرف، لأنه لا يخص فرعًا بعينه.'] : [],
  };
}

async function partyStatement(kind: Party, orgId: number, i: Input, scope: number[] | null): Promise<Result> {
  if (!i.partyId) return { columns: [], rows: [], notes: [`اختر ${PARTY_LABEL[kind]} ليظهر كشف حسابه.`] };
  const [owner] = rowsOf(await db.execute(sql`SELECT opening_balance FROM ${sql.identifier(kind === 'customer' ? 'customers' : 'suppliers')} WHERE id = ${i.partyId} AND org_id = ${orgId}`));
  if (!owner) throw new Error(`${PARTY_LABEL[kind]} غير موجود`);
  const sign = openingSign(kind);
  let balance = scope ? 0 : num(owner.opening_balance) * sign;
  const lines = await partyLines(kind, orgId, i, scope, i.partyId);
  const rows: Row[] = [];
  let opening = balance;
  for (const l of lines) {
    balance += num(l.debit) - num(l.credit);
    if (i.fromDate && text(l.day) < i.fromDate) { opening = balance; continue; }
    if (!i.flags.includes('cash') && Math.abs(num(l.debit) - num(l.credit)) < 0.005) continue;
    rows.push({ day: text(l.day), type: docType(l.type), number: text(l.number), note: text(l.note), debit: r2(num(l.debit)), credit: r2(num(l.credit)), balance: r2(balance * sign), status: status(l.posted), _posted: l.posted ? 1 : 0 });
  }
  const first: Row = { _kind: 'opening', note: 'رصيد سابق', balance: r2(opening * sign) };
  return {
    columns: [{ key: 'day', label: 'التاريخ', kind: 'date' }, { key: 'type', label: 'المستند' }, { key: 'number', label: 'الرقم' }, { key: 'note', label: 'البيان' },
      { key: 'debit', label: 'مدين', kind: 'money' }, { key: 'credit', label: 'دائن', kind: 'money' }, { key: 'balance', label: kind === 'customer' ? 'الرصيد (عليه)' : 'الرصيد (له)', kind: 'money' },
      { key: 'status', label: 'الحالة', kind: 'status' }],
    rows: [first, ...rows], total: { ...totalOf(rows, ['debit', 'credit'], { note: 'الإجمالي' }), balance: r2(balance * sign) },
  };
}

async function balanceConfirmation(orgId: number, i: Input, scope: number[] | null): Promise<Result> {
  const kind: Party = i.display === 'supplier' ? 'supplier' : 'customer';
  const rows: Row[] = (await partyTotals(kind, orgId, { ...i, fromDate: undefined }, scope)).filter((r) => Math.abs(r.closing) >= 0.005).map((r) => {
    const owed = kind === 'customer' ? r.closing : -r.closing;
    return { code: text(r.party.code), name: text(r.party.name), phone: text(r.party.phone), balance: r2(Math.abs(owed)), side: owed > 0 ? (kind === 'customer' ? 'مدين (عليه)' : 'دائن (له)') : (kind === 'customer' ? 'دائن (له)' : 'مدين (عليه)'), _party: `${kind}:${num(r.party.id)}` };
  });
  return {
    columns: [{ key: 'code', label: 'الكود' }, { key: 'name', label: PARTY_LABEL[kind] }, { key: 'phone', label: 'الجوال' }, { key: 'balance', label: 'الرصيد', kind: 'money' }, { key: 'side', label: 'طبيعة الرصيد', kind: 'status' }],
    rows, notes: ['اضغط «خطاب مصادقة» بجوار الطرف لطباعة خطاب مصادقة رصيده في تاريخ «إلى».'],
  };
}

async function customerCollection(orgId: number, i: Input, scope: number[] | null): Promise<Result> {
  const until = i.toDate ?? new Date().toLocaleDateString('en-CA');
  const totals = await partyTotals('customer', orgId, { ...i, fromDate: undefined, toDate: until }, scope);
  const overdue = new Map(rowsOf(await db.execute(sql`
    SELECT customer_id, sum(COALESCE(base_rate, 1) * remaining_amount) AS amount, min(to_char(due_date, 'YYYY-MM-DD')) AS oldest
    FROM sales_invoices WHERE org_id = ${orgId} AND invoice_type = 'sale' AND status NOT IN ('draft', 'cancelled') AND (is_posted OR ${i.includeUnposted})
      AND remaining_amount > 0.005 AND due_date < ${until}::date AND customer_id IS NOT NULL AND ${inScope(sql`warehouse_id`, scope)}
    GROUP BY customer_id
  `)).map((r) => [num(r.customer_id), { amount: num(r.amount), oldest: text(r.oldest) }]));
  const promises = new Map(rowsOf(await db.execute(sql`
    SELECT DISTINCT ON (customer_id) customer_id, to_char(due_on, 'YYYY-MM-DD') AS due_on, amount
    FROM reminders WHERE org_id = ${orgId} AND kind = 'promise' AND done_at IS NULL AND customer_id IS NOT NULL
    ORDER BY customer_id, due_on
  `)).map((r) => [num(r.customer_id), { due: text(r.due_on), amount: num(r.amount) }]));
  const filter = i.display ?? 'all';
  const rows: Row[] = totals.filter((t) => t.closing > 0.005 && t.closing >= (i.minAmount ?? 0)).map((t) => {
    const id = num(t.party.id); const late = overdue.get(id); const promise = promises.get(id); const limit = num(t.party.credit_limit);
    return { t, late, promise, limit, over: limit > 0 && t.closing > limit };
  }).filter(({ late, promise, over }) => {
    if (filter === 'over_limit') return over;
    if (filter === 'overdue') return !!late;
    if (filter === 'promise_today') return promise?.due === until;
    if (filter === 'promise_broken') return !!promise && promise.due < until;
    if (filter === 'with_promise') return !!promise;
    return true;
  }).map(({ t, late, promise, limit, over }) => ({
    code: text(t.party.code), name: text(t.party.name), phone: text(t.party.phone), balance: r2(t.closing), limit: limit ? r2(limit) : null,
    over: over ? r2(t.closing - limit) : null, overdue: late ? r2(late.amount) : null, oldest: late?.oldest ?? '',
    promiseDue: promise?.due ?? '', promiseAmount: promise ? r2(promise.amount) : null,
    state: promise ? (promise.due < until ? 'وعد فات موعده' : promise.due === until ? 'وعد اليوم' : 'له وعد مفتوح') : over ? 'تخطى حد الرصيد' : late ? 'عليه فواتير متأخرة' : 'مدين',
  }));
  return {
    columns: [{ key: 'code', label: 'الكود' }, { key: 'name', label: 'العميل' }, { key: 'phone', label: 'الجوال' }, { key: 'balance', label: 'الرصيد', kind: 'money' },
      { key: 'limit', label: 'حد الرصيد', kind: 'money' }, { key: 'over', label: 'تجاوز الحد', kind: 'money' }, { key: 'overdue', label: 'فواتير متأخرة', kind: 'money' },
      { key: 'oldest', label: 'أقدم استحقاق', kind: 'date' }, { key: 'promiseDue', label: 'موعد الوعد', kind: 'date' }, { key: 'promiseAmount', label: 'مبلغ الوعد', kind: 'money' },
      { key: 'state', label: 'الحالة', kind: 'status' }],
    rows, total: totalOf(rows, ['balance', 'over', 'overdue', 'promiseAmount'], { name: `الإجمالي (${rows.length})` }),
  };
}

async function paymentPromises(orgId: number, i: Input): Promise<Result> {
  const today = new Date().toLocaleDateString('en-CA');
  const filter = i.display ?? 'open';
  const list = rowsOf(await db.execute(sql`
    SELECT r.id, r.title, to_char(r.due_on, 'YYYY-MM-DD') AS due_on, r.amount, r.done_at, c.code, COALESCE(c.name, '—') AS customer, c.phone,
           COALESCE(u.name, '—') AS by_user, to_char(r.created_at, 'YYYY-MM-DD') AS made_on
    FROM reminders r LEFT JOIN customers c ON c.id = r.customer_id LEFT JOIN users u ON u.id = r.created_by
    WHERE r.org_id = ${orgId} AND r.kind = 'promise' AND ${period(sql`r.due_on`, i.fromDate, i.toDate)}
      ${i.partyId ? sql`AND r.customer_id = ${i.partyId}` : sql``}
      ${filter === 'open' ? sql`AND r.done_at IS NULL` : filter === 'broken' ? sql`AND r.done_at IS NULL AND r.due_on < ${today}::date` : sql``}
    ORDER BY r.due_on, r.id
  `));
  const rows: Row[] = list.map((r) => ({
    due: text(r.due_on), customer: text(r.customer), phone: text(r.phone), amount: r.amount === null ? null : r2(num(r.amount)), title: text(r.title),
    state: r.done_at ? 'منفّذ' : text(r.due_on) < today ? 'فات موعده' : text(r.due_on) === today ? 'اليوم' : 'قادم', by: text(r.by_user), made: text(r.made_on),
  }));
  return {
    columns: [{ key: 'due', label: 'موعد السداد', kind: 'date' }, { key: 'customer', label: 'العميل' }, { key: 'phone', label: 'الجوال' }, { key: 'amount', label: 'المبلغ', kind: 'money' },
      { key: 'title', label: 'البيان' }, { key: 'state', label: 'الحالة', kind: 'status' }, { key: 'by', label: 'سجّله' }, { key: 'made', label: 'تاريخ التسجيل', kind: 'date' }],
    rows, total: totalOf(rows, ['amount'], { customer: `الإجمالي (${rows.length})` }),
  };
}

async function customerNotes(orgId: number, i: Input): Promise<Result> {
  const list = rowsOf(await db.execute(sql`
    SELECT r.title, to_char(r.due_on, 'YYYY-MM-DD') AS due_on, r.done_at, COALESCE(c.name, '—') AS customer, c.phone,
           COALESCE(f.name, 'الجميع') AS for_user, COALESCE(u.name, '—') AS by_user, to_char(r.created_at, 'YYYY-MM-DD') AS made_on
    FROM reminders r JOIN customers c ON c.id = r.customer_id LEFT JOIN users u ON u.id = r.created_by LEFT JOIN users f ON f.id = r.for_user_id
    WHERE r.org_id = ${orgId} AND r.kind <> 'promise' AND ${period(sql`r.created_at`, i.fromDate, i.toDate)}
      ${i.partyId ? sql`AND r.customer_id = ${i.partyId}` : sql``} ${i.display === 'open' ? sql`AND r.done_at IS NULL` : sql``}
    ORDER BY r.created_at DESC
  `));
  return {
    columns: [{ key: 'made', label: 'تاريخ التسجيل', kind: 'date' }, { key: 'customer', label: 'العميل' }, { key: 'phone', label: 'الجوال' }, { key: 'title', label: 'الملحوظة' },
      { key: 'due', label: 'موعد المتابعة', kind: 'date' }, { key: 'forUser', label: 'لـ' }, { key: 'state', label: 'الحالة', kind: 'status' }, { key: 'by', label: 'سجّلها' }],
    rows: list.map((r) => ({ made: text(r.made_on), customer: text(r.customer), phone: text(r.phone), title: text(r.title), due: text(r.due_on), forUser: text(r.for_user), state: r.done_at ? 'منتهية' : 'مفتوحة', by: text(r.by_user) })),
    notes: ['الملحوظات هي تذكيرات ومهام مسجلة على العملاء من شاشة كشف الحساب أو التذكيرات.'],
  };
}

async function messageLog(orgId: number, i: Input): Promise<Result> {
  const list = rowsOf(await db.execute(sql`
    SELECT to_char(l.sent_at, 'YYYY-MM-DD HH24:MI') AS at, l.doc_type, l.doc_number, l.method, l.recipient_name, l.recipient_contact, l.status, l.error_message,
           COALESCE(u.name, '—') AS by_user
    FROM document_send_logs l LEFT JOIN users u ON u.id = l.sent_by_user_id
    WHERE l.org_id = ${orgId} AND ${period(sql`l.sent_at`, i.fromDate, i.toDate)}
      ${i.display && i.display !== 'all' ? sql`AND l.method = ${i.display}` : sql``}
    ORDER BY l.sent_at DESC LIMIT 5000
  `));
  const METHODS: Record<string, string> = { whatsapp: 'واتساب', email: 'إيميل', sms: 'رسالة نصية', telegram: 'تيليجرام' };
  return {
    columns: [{ key: 'at', label: 'الوقت', kind: 'date' }, { key: 'type', label: 'المستند' }, { key: 'number', label: 'الرقم' }, { key: 'method', label: 'الطريقة' },
      { key: 'to', label: 'المستلم' }, { key: 'contact', label: 'العنوان' }, { key: 'status', label: 'الحالة', kind: 'status' }, { key: 'error', label: 'الخطأ' }, { key: 'by', label: 'أرسلها' }],
    rows: list.map((r) => ({ at: text(r.at), type: docType(r.doc_type), number: text(r.doc_number), method: METHODS[text(r.method)] ?? text(r.method), to: text(r.recipient_name), contact: text(r.recipient_contact), status: text(r.status), error: text(r.error_message), by: text(r.by_user) })),
  };
}

/* ─── Purchases ─────────────────────────────────────────────────────────────── */

const PURCHASE_DIMENSIONS: Record<string, string> = {
  document: 'المستند', supplier: 'المورد', product: 'الصنف', group: 'مجموعة الصنف', branch: 'الفرع / المخزن', month: 'الشهر', day: 'اليوم', none: 'الإجمالي',
};

async function purchaseLines(orgId: number, i: Input, scope: number[] | null, types = ['invoice', 'return']) {
  return rowsOf(await db.execute(sql`
    SELECT d.id AS doc_id, d.invoice_number AS number, d.invoice_type AS type, to_char(d.invoice_date, 'YYYY-MM-DD') AS day, d.is_posted AS posted,
           COALESCE(s.name, NULLIF(d.supplier_name, ''), '—') AS supplier, COALESCE(w.name, '—') AS warehouse,
           it.product_id, COALESCE(p.code, it.product_code, '') AS code, COALESCE(p.name, it.product_name, '') AS product, COALESCE(g.name, 'بدون مجموعة') AS grp,
           it.quantity, COALESCE(d.base_rate, 1) * (it.total - COALESCE(it.tax_amount, 0)) AS net, COALESCE(d.base_rate, 1) * COALESCE(it.tax_amount, 0) AS tax,
           COALESCE(d.base_rate, 1) * it.total AS gross, d.created_at
    FROM purchase_invoices d JOIN purchase_invoice_items it ON it.invoice_id = d.id
    LEFT JOIN suppliers s ON s.id = d.supplier_id LEFT JOIN warehouses w ON w.id = d.warehouse_id
    LEFT JOIN products p ON p.id = it.product_id LEFT JOIN product_groups g ON g.id = p.group_id
    WHERE d.org_id = ${orgId} AND d.status NOT IN ('draft', 'cancelled') AND d.invoice_type IN (${sql.join(types.map((t) => sql`${t}`), sql`, `)})
      AND (d.is_posted OR (${i.includeUnposted} AND NOT onesoft_is_held('purchase', d.id)))
      AND ${period(sql`d.invoice_date`, i.fromDate, i.toDate)} AND ${inScope(sql`d.warehouse_id`, scope)}
      ${i.partyId ? sql`AND d.supplier_id = ${i.partyId}` : sql``}
    ORDER BY d.invoice_date, d.id, it.sort_order, it.id
  `));
}

async function purchaseReport(orgId: number, i: Input, scope: number[] | null): Promise<Result> {
  const groupBy = i.groupBy && PURCHASE_DIMENSIONS[i.groupBy] ? i.groupBy : 'document';
  const withReturns = !i.flags.includes('noReturns');
  const lines = await purchaseLines(orgId, i, scope, withReturns ? ['invoice', 'return'] : ['invoice']);
  const acc = new Map<string, { docs: Set<number>; qty: number; pNet: number; pTax: number; pGross: number; rNet: number; rGross: number }>();
  for (const l of lines) {
    const key = dimensionOf(groupBy, l);
    const a = acc.get(key) ?? { docs: new Set<number>(), qty: 0, pNet: 0, pTax: 0, pGross: 0, rNet: 0, rGross: 0 };
    a.docs.add(num(l.doc_id));
    if (l.type === 'return') { a.qty -= num(l.quantity); a.rNet += num(l.net); a.rGross += num(l.gross); a.pTax -= num(l.tax); }
    else { a.qty += num(l.quantity); a.pNet += num(l.net); a.pTax += num(l.tax); a.pGross += num(l.gross); }
    acc.set(key, a);
  }
  const rows: Row[] = [...acc.entries()].sort(([a], [b]) => byArabic(a, b)).map(([key, a]) => ({
    label: key, docs: a.docs.size, qty: r4(a.qty), pNet: r2(a.pNet), pTax: r2(a.pTax), pGross: r2(a.pGross), rNet: r2(a.rNet), rGross: r2(a.rGross),
    net: r2(a.pNet - a.rNet), netGross: r2(a.pGross - a.rGross),
  }));
  return {
    columns: [
      { key: 'label', label: PURCHASE_DIMENSIONS[groupBy] }, { key: 'docs', label: 'عدد المستندات', kind: 'qty' },
      ...(groupBy === 'product' || groupBy === 'group' ? [{ key: 'qty', label: 'صافي الكمية', kind: 'qty' as Kind }] : []),
      { key: 'pNet', label: 'المشتريات قبل الضريبة', kind: 'money' }, { key: 'pTax', label: 'صافي ضريبة المشتريات', kind: 'money' }, { key: 'pGross', label: 'المشتريات شامل الضريبة', kind: 'money' },
      ...(withReturns ? [{ key: 'rNet', label: 'المردودات قبل الضريبة', kind: 'money' as Kind }, { key: 'rGross', label: 'المردودات شامل الضريبة', kind: 'money' as Kind }] : []),
      { key: 'net', label: 'صافي المشتريات قبل الضريبة', kind: 'money' }, { key: 'netGross', label: 'صافي المشتريات شامل الضريبة', kind: 'money' },
    ],
    rows, total: totalOf(rows, ['qty', 'pNet', 'pTax', 'pGross', 'rNet', 'rGross', 'net', 'netGross'], { label: 'الإجمالي' }),
  };
}

async function purchaseCost(orgId: number, i: Input, scope: number[] | null): Promise<Result> {
  const lines = await purchaseLines(orgId, i, scope, ['invoice']);
  const current = new Map(rowsOf(await db.execute(sql`
    SELECT product_id, CASE WHEN sum(GREATEST(quantity, 0)) > 0 THEN sum(GREATEST(quantity, 0) * avg_cost) / sum(GREATEST(quantity, 0)) ELSE max(avg_cost) END AS cost
    FROM inventory WHERE org_id = ${orgId} AND ${inScope(sql`warehouse_id`, scope)} GROUP BY product_id
  `)).map((r) => [num(r.product_id), num(r.cost)]));
  const acc = new Map<string, { id: number; code: string; name: string; qty: number; value: number; last: number; lastDay: string; lastSupplier: string }>();
  for (const l of lines) {
    const key = text(l.product_id) || text(l.product);
    const a = acc.get(key) ?? { id: num(l.product_id), code: text(l.code), name: text(l.product), qty: 0, value: 0, last: 0, lastDay: '', lastSupplier: '' };
    a.qty += num(l.quantity); a.value += num(l.net);
    if (num(l.quantity) && text(l.day) >= a.lastDay) { a.last = num(l.net) / num(l.quantity); a.lastDay = text(l.day); a.lastSupplier = text(l.supplier); }
    acc.set(key, a);
  }
  const rows: Row[] = sortRows([...acc.values()].map((a) => ({
    code: a.code, name: a.name, qty: r4(a.qty), value: r2(a.value), avg: a.qty ? r2(a.value / a.qty) : null, last: r2(a.last), lastDay: a.lastDay, supplier: a.lastSupplier,
    current: current.has(a.id) ? r2(current.get(a.id)!) : null,
  })), i.sortBy ?? 'name', i.sortDesc);
  return {
    columns: [{ key: 'code', label: 'الكود' }, { key: 'name', label: 'الصنف' }, { key: 'qty', label: 'الكمية المشتراة', kind: 'qty' }, { key: 'value', label: 'القيمة قبل الضريبة', kind: 'money' },
      { key: 'avg', label: 'متوسط تكلفة الشراء', kind: 'money' }, { key: 'last', label: 'آخر تكلفة', kind: 'money' }, { key: 'lastDay', label: 'تاريخ آخر شراء', kind: 'date' },
      { key: 'supplier', label: 'آخر مورد' }, { key: 'current', label: 'متوسط التكلفة الحالي بالمخزن', kind: 'money' }],
    rows, total: totalOf(rows, ['qty', 'value'], { name: `الإجمالي (${rows.length})` }),
  };
}

async function purchaseReconciliation(orgId: number, i: Input, scope: number[] | null): Promise<Result> {
  const lines = (await documentGaps(orgId, i, scope, 'purchase')).filter((l) => l.item_type !== 'service');
  const byProduct = i.groupBy === 'product';
  const stateOf = (qty: number, moved: number, value: number, movedValue: number, unposted: boolean, posted: boolean) =>
    Math.abs(moved) < 0.0001 && Math.abs(qty) >= 0.0001 ? 'فاتورة بدون استلام'
      : Math.abs(qty - moved) >= 0.0001 ? 'فرق كمية بين الفاتورة والاستلام'
        : Math.abs(value - movedValue) >= 0.05 ? 'فرق قيمة بين الفاتورة والاستلام'
          : unposted || !posted ? 'محفوظة غير مرحّلة' : 'مقفول / مطابق';
  type Acc = { day: string; number: string; type: string; supplier: string; code: string; product: string; qty: number; moved: number; value: number; movedValue: number; unposted: boolean; posted: boolean };
  const acc = new Map<string, Acc>();
  for (const l of lines) {
    const key = byProduct ? `${l.doc_id}:${l.product_id}` : text(l.doc_id);
    const a = acc.get(key) ?? { day: text(l.day), number: text(l.number), type: docType(l.source), supplier: text(l.party), code: byProduct ? text(l.code) : '', product: byProduct ? text(l.product) : '', qty: 0, moved: 0, value: 0, movedValue: 0, unposted: false, posted: l.posted === true };
    a.qty += num(l.qty); a.moved += num(l.moved_qty); a.value += num(l.value); a.movedValue += num(l.moved_value); a.unposted ||= l.moved_unposted === true;
    acc.set(key, a);
  }
  const receiptsOnly = rowsOf(await db.execute(sql`
    SELECT to_char(v.voucher_date, 'YYYY-MM-DD') AS day, v.voucher_number AS number, COALESCE(s.name, '—') AS supplier, v.total_cost AS value, v.is_posted AS posted
    FROM stock_vouchers v LEFT JOIN suppliers s ON s.id = v.supplier_id
    WHERE v.org_id = ${orgId} AND v.type = 'receipt' AND v.source_doc_type = 'purchase_order' AND (v.is_posted OR ${i.includeUnposted})
      AND ${period(sql`v.voucher_date`, i.fromDate, i.toDate)} AND ${inScope(sql`v.warehouse_id`, scope)}
      AND NOT EXISTS (SELECT 1 FROM purchase_invoices p WHERE p.org_id = v.org_id AND p.status NOT IN ('draft', 'cancelled')
                      AND p.based_on_type = 'order' AND p.based_on_number = v.source_doc_number)
  `));
  const rows: Row[] = [...acc.values()].map((a) => ({
    day: a.day, number: a.number, type: a.type, supplier: a.supplier, code: a.code, product: a.product, qty: r4(a.qty), moved: r4(a.moved), qtyGap: r4(a.qty - a.moved),
    value: r2(a.value), movedValue: r2(a.movedValue), valueGap: r2(a.value - a.movedValue), state: stateOf(a.qty, a.moved, a.value, a.movedValue, a.unposted, a.posted),
  }));
  for (const v of receiptsOnly) rows.push({ day: text(v.day), number: text(v.number), type: 'سند توريد من أمر شراء', supplier: text(v.supplier), code: '', product: '', qty: 0, moved: null, qtyGap: null, value: 0, movedValue: r2(num(v.value)), valueGap: r2(-num(v.value)), state: 'استلام بدون فاتورة' });
  const shown = (i.display ?? 'open') === 'all' ? rows : rows.filter((r) => r.state !== 'مقفول / مطابق');
  shown.sort((a, b) => text(a.day).localeCompare(text(b.day)) || text(a.number).localeCompare(text(b.number)));
  return {
    columns: [{ key: 'day', label: 'التاريخ', kind: 'date' }, { key: 'number', label: 'رقم المستند' }, { key: 'type', label: 'النوع' }, { key: 'supplier', label: 'المورد' },
      ...(byProduct ? [{ key: 'code', label: 'الكود' }, { key: 'product', label: 'الصنف' }] : []),
      { key: 'qty', label: 'كمية الفاتورة', kind: 'qty' }, { key: 'moved', label: 'الكمية المستلمة', kind: 'qty' }, { key: 'qtyGap', label: 'فرق الكمية', kind: 'qty' },
      { key: 'value', label: 'قيمة الفاتورة قبل الضريبة', kind: 'money' }, { key: 'movedValue', label: 'قيمة الاستلام بالتكلفة', kind: 'money' }, { key: 'valueGap', label: 'فرق القيمة', kind: 'money' },
      { key: 'state', label: 'الحالة', kind: 'status' }] as Column[],
    rows: shown, total: totalOf(shown, ['qty', 'moved', 'qtyGap', 'value', 'movedValue', 'valueGap'], { number: `الإجمالي (${shown.length})` }),
    notes: ['المستلم: ما دخل المخزن بالفاتورة نفسها أو بسندات توريد مصنوعة منها. المردود يظهر بكمياته المصروفة.'],
  };
}

/* ─── Inventory ─────────────────────────────────────────────────────────────── */

/**
 * Each product's quantity at the end of a day and its movement in the period:
 * the quantity now (posted only: less what is unposted) less every counted
 * movement after the day, as the inventory count does.
 */
async function stockTotals(orgId: number, i: Input, scope: number[] | null, posted: boolean) {
  const counted = posted ? sql`m.status = 'linked'` : sql`m.status <> 'cancelled'`;
  const to = i.toDate ?? '9999-12-31';
  const from = i.fromDate ?? '0001-01-01';
  return rowsOf(await db.execute(sql`
    WITH now AS (
      SELECT product_id, sum(quantity ${posted ? sql`- COALESCE(unposted_quantity, 0)` : sql``}) AS qty,
             CASE WHEN sum(GREATEST(quantity, 0)) > 0 THEN sum(GREATEST(quantity, 0) * avg_cost) / sum(GREATEST(quantity, 0)) ELSE max(avg_cost) END AS cost
      FROM inventory WHERE org_id = ${orgId} AND ${inScope(sql`warehouse_id`, scope)} GROUP BY product_id
    ), moves AS (
      SELECT m.product_id,
             sum(CASE WHEN m.movement_date >= (${to}::date + 1) THEN m.quantity ELSE 0 END) AS after,
             sum(CASE WHEN m.movement_date >= ${from}::date AND m.movement_date < (${to}::date + 1) AND m.quantity > 0 THEN m.quantity ELSE 0 END) AS qty_in,
             sum(CASE WHEN m.movement_date >= ${from}::date AND m.movement_date < (${to}::date + 1) AND m.quantity < 0 THEN -m.quantity ELSE 0 END) AS qty_out
      FROM pending_stock_movements m WHERE m.org_id = ${orgId} AND ${counted} AND ${inScope(sql`m.warehouse_id`, scope)}
      GROUP BY m.product_id
    )
    SELECT p.id, p.code, p.name, COALESCE(p.unit, '') AS unit, COALESCE(g.name, 'بدون مجموعة') AS grp, COALESCE(p.item_type, '') AS item_type,
           COALESCE(n.qty, 0) - COALESCE(m.after, 0) AS closing, COALESCE(m.qty_in, 0) AS qty_in, COALESCE(m.qty_out, 0) AS qty_out, COALESCE(n.cost, p.purchase_price, 0) AS cost
    FROM products p LEFT JOIN now n ON n.product_id = p.id LEFT JOIN moves m ON m.product_id = p.id LEFT JOIN product_groups g ON g.id = p.group_id
    WHERE p.org_id = ${orgId} AND COALESCE(p.item_type, '') <> 'service' ${i.productId ? sql`AND p.id = ${i.productId}` : sql``}
    ORDER BY p.code NULLS LAST, p.name
  `));
}

async function visibleProducts<T extends Record<string, unknown>>(user: PermissionUser, rows: T[]) {
  const { hidden } = await limitsFor(user);
  return rows.filter((r) => !hidden.has(num(r.id)));
}

async function inventorySummary(user: PermissionUser, i: Input, scope: number[] | null): Promise<Result> {
  const filter = i.display ?? 'all';
  const rows: Row[] = (await visibleProducts(user, await stockTotals(user.orgId, i, scope, !i.includeUnposted))).map((p) => {
    const closing = num(p.closing); const qtyIn = num(p.qty_in); const qtyOut = num(p.qty_out);
    return { code: text(p.code), name: text(p.name), unit: text(p.unit), group: text(p.grp), opening: r4(closing - qtyIn + qtyOut), qtyIn: r4(qtyIn), qtyOut: r4(qtyOut), closing: r4(closing) };
  }).filter((r) => {
    if (filter === 'movement') return num(r.qtyIn) > 0 || num(r.qtyOut) > 0;
    if (filter === 'zero') return Math.abs(num(r.closing)) < 0.0001;
    if (filter === 'balance') return Math.abs(num(r.closing)) >= 0.0001;
    return true;
  });
  const shown = i.groupBy === 'group' ? grouped(rows, (r) => text(r.group), 'name', ['opening', 'qtyIn', 'qtyOut', 'closing']) : rows;
  return {
    columns: [{ key: 'code', label: 'الكود' }, { key: 'name', label: 'الصنف' }, { key: 'unit', label: 'الوحدة' }, { key: 'opening', label: 'رصيد أول المدة', kind: 'qty' },
      { key: 'qtyIn', label: 'الوارد', kind: 'qty' }, { key: 'qtyOut', label: 'المنصرف', kind: 'qty' }, { key: 'closing', label: 'رصيد آخر المدة', kind: 'qty' }],
    rows: shown, total: totalOf(rows, ['opening', 'qtyIn', 'qtyOut', 'closing'], { name: `الإجمالي (${rows.length})` }),
  };
}

async function inventoryValuation(user: PermissionUser, i: Input, scope: number[] | null): Promise<Result> {
  const posted = new Map((await stockTotals(user.orgId, i, scope, true)).map((p) => [num(p.id), num(p.closing)]));
  const filter = i.display ?? 'all';
  const rows: Row[] = (await visibleProducts(user, await stockTotals(user.orgId, i, scope, !i.includeUnposted))).map((p) => {
    const qty = num(p.closing); const cost = num(p.cost);
    return { code: text(p.code), name: text(p.name), unit: text(p.unit), group: text(p.grp), qty: r4(qty), unposted: r4(qty - (posted.get(num(p.id)) ?? 0)), cost: r4(cost), value: r2(qty * cost) };
  }).filter((r) => (filter === 'zero' ? Math.abs(num(r.qty)) < 0.0001 : filter === 'balance' ? Math.abs(num(r.qty)) >= 0.0001 : true));
  const shown = i.groupBy === 'group' ? grouped(rows, (r) => text(r.group), 'name', ['qty', 'unposted', 'value']) : rows;
  return {
    columns: [{ key: 'code', label: 'الكود' }, { key: 'name', label: 'الصنف' }, { key: 'unit', label: 'الوحدة' }, { key: 'qty', label: 'الكمية', kind: 'qty' },
      ...(i.includeUnposted ? [{ key: 'unposted', label: 'منها غير مرحّل', kind: 'qty' as Kind }] : []),
      { key: 'cost', label: 'متوسط التكلفة', kind: 'money' }, { key: 'value', label: 'القيمة', kind: 'money' }],
    rows: shown, total: totalOf(rows, ['qty', 'unposted', 'value'], { name: `الإجمالي (${rows.length})` }),
    notes: ['القيمة = الكمية في تاريخ «إلى» × متوسط التكلفة الحالي للصنف في المخازن المختارة.'],
  };
}

async function stockMovement(user: PermissionUser, i: Input, scope: number[] | null): Promise<Result> {
  if (!i.productId) return { columns: [], rows: [], notes: ['اختر الصنف ليظهر كشف حركته.'] };
  const [total] = await visibleProducts(user, await stockTotals(user.orgId, i, scope, !i.includeUnposted));
  if (!total) throw new Error('الصنف غير موجود أو غير متاح لك');
  const counted = i.includeUnposted ? sql`m.status <> 'cancelled'` : sql`m.status = 'linked'`;
  // As Aswaq's statement: the stock document (the voucher, or the one the posting made for an invoice) and the
  // invoice (a voucher's source, or the invoice itself) in two columns; P marks what is posted.
  const moves = rowsOf(await db.execute(sql`
    SELECT to_char(m.movement_date, 'YYYY-MM-DD') AS day, m.source_doc_type AS type, m.source_doc_number AS number, COALESCE(w.name, '—') AS warehouse,
           m.quantity, m.unit_cost, m.status, m.source_doc_id AS doc_id,
           COALESCE(v.based_on_type, v.source_doc_type) AS v_from_kind, COALESCE(v.based_on_id, v.source_doc_id) AS v_from_id,
           v.type AS v_kind, COALESCE(v.based_on_type, v.source_doc_type) AS v_from_type,
           COALESCE(v.source_doc_number, si.invoice_number, pi.invoice_number) AS v_from_number,
           g.voucher_number AS g_number, g.type AS g_kind, g.id AS g_id
    FROM pending_stock_movements m LEFT JOIN warehouses w ON w.id = m.warehouse_id
    LEFT JOIN stock_vouchers v ON m.source_doc_type = 'stock_voucher' AND v.id = m.source_doc_id
    LEFT JOIN sales_invoices si ON v.based_on_type IN ('sales_invoice', 'sales_return') AND si.id = v.based_on_id
    LEFT JOIN purchase_invoices pi ON v.based_on_type IN ('purchase_invoice', 'purchase_return') AND pi.id = v.based_on_id
    LEFT JOIN LATERAL (
      SELECT x.id, x.voucher_number, x.type FROM stock_vouchers x
      WHERE m.source_doc_type <> 'stock_voucher' AND x.org_id = m.org_id AND x.source_doc_type = m.source_doc_type AND x.source_doc_id = m.source_doc_id AND x.status <> 'cancelled'
      ORDER BY x.id DESC LIMIT 1
    ) g ON true
    WHERE m.org_id = ${user.orgId} AND m.product_id = ${i.productId} AND ${counted} AND ${inScope(sql`m.warehouse_id`, scope)}
      AND ${period(sql`m.movement_date`, i.fromDate, i.toDate)}
    ORDER BY m.movement_date, m.id
  `));
  const VOUCHER: Record<string, string> = { receipt: 'سند توريد مخزني', issue: 'سند صرف مخزني', transfer: 'سند تحويل' };
  const INVOICES = new Set(['sale', 'return', 'sales_invoice', 'sales_return', 'purchase_invoice', 'purchase_return', 'invoice', 'credit_note', 'debit_note']);
  const printKind = (t: string) => (['sale', 'return', 'sales_invoice', 'sales_return', 'credit_note', 'debit_note'].includes(t) ? 'sale' : ['purchase_invoice', 'purchase_return', 'invoice'].includes(t) ? 'purchase' : '');
  const both = (kind: string, number: unknown) => (number ? `${kind} ${text(number)}` : '');
  const opening = num(total.closing) - num(total.qty_in) + num(total.qty_out);
  let balance = opening;
  const rows: Row[] = [{ _kind: 'opening', stockDoc: 'رصيد أول المدة', balance: r4(balance) }];
  let n = 0;
  for (const m of moves) {
    const q = num(m.quantity);
    balance += q;
    const type = text(m.type);
    const isVoucher = type === 'stock_voucher';
    const isInvoice = INVOICES.has(type);
    rows.push({
      n: ++n, day: text(m.day),
      stockDoc: isVoucher ? both(VOUCHER[text(m.v_kind)] ?? docType(type), m.number) : isInvoice ? both(VOUCHER[text(m.g_kind)] ?? 'سند مخزني', m.g_number) : both(docType(type), m.number),
      invoiceDoc: isVoucher ? (m.v_from_number ? both(docType(m.v_from_type), m.v_from_number) : '') : isInvoice ? both(docType(type), m.number) : '',
      warehouse: text(m.warehouse),
      qtyIn: q > 0 ? r4(q) : null, qtyOut: q < 0 ? r4(-q) : null, balance: r4(balance),
      posted: m.status === 'linked' ? 'P' : '', _posted: m.status === 'linked' ? 1 : 0,
      // What a click opens: the stock column its voucher, the invoice column its invoice.
      _stockRef: isVoucher ? `stock:${num(m.doc_id)}` : isInvoice && num(m.g_id) ? `stock:${num(m.g_id)}` : null,
      _invoiceRef: isInvoice ? `${printKind(type)}:${num(m.doc_id)}`
        : isVoucher && printKind(text(m.v_from_kind)) && num(m.v_from_id) ? `${printKind(text(m.v_from_kind))}:${num(m.v_from_id)}` : null,
    });
  }
  const moved = rows.slice(1);
  return {
    columns: [{ key: 'n', label: 'م' }, { key: 'day', label: 'التاريخ', kind: 'date' }, { key: 'stockDoc', label: 'نوع ورقم مستند المخزون' }, { key: 'invoiceDoc', label: 'نوع ورقم الفاتورة' },
      ...(scope && scope.length === 1 ? [] : [{ key: 'warehouse', label: 'المخزن' }]),
      { key: 'qtyIn', label: 'وارد', kind: 'qty' }, { key: 'qtyOut', label: 'منصرف', kind: 'qty' }, { key: 'balance', label: 'الرصيد', kind: 'qty' },
      { key: 'posted', label: 'P' }],
    rows, total: { ...totalOf(moved, ['qtyIn', 'qtyOut'], { stockDoc: `${text(total.code)} ${text(total.name)}` }), balance: r4(balance) },
    notes: [`كمية ما قبله: ${r4(opening)} — الحركة (${moved.length}) — كمية آخر الفترة: ${r4(balance)}`, 'P: الحركة مرحّلة.'],
  };

}

/* ─── Accounts ──────────────────────────────────────────────────────────────── */

type AccountLine = { accountId: number | null; debit: number; credit: number; day: string; key: string };
/** Posted entry lines, and the saved ones when asked; of one branch through branchMovements. */
async function accountLines(orgId: number, i: Input, scope: number[] | null): Promise<AccountLine[]> {
  if (scope) {
    const all = await Promise.all(scope.map((wh) => branchMovements(db, orgId, wh, false, !i.includeUnposted)));
    return all.flat().map((l) => ({ accountId: l.accountId, debit: num(l.debit), credit: num(l.credit), day: l.entryDate.toLocaleDateString('en-CA'), key: l.entryKey }));
  }
  const rows = rowsOf(await db.execute(sql`
    SELECT l.account_id, l.debit, l.credit, to_char(e.entry_date, 'YYYY-MM-DD') AS day, 'e' || e.id AS key
    FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id
    WHERE e.org_id = ${orgId} AND e.status = 'posted' AND ${i.toDate ? sql`e.entry_date < (${i.toDate}::date + 1)` : sql`true`}
    UNION ALL
    SELECT p.account_id, p.debit, p.credit, to_char(p.movement_date, 'YYYY-MM-DD'), p.source_doc_type || p.source_doc_id
    FROM pending_account_movements p
    WHERE p.org_id = ${orgId} AND p.status = 'unposted' AND ${i.includeUnposted} AND ${i.toDate ? sql`p.movement_date < (${i.toDate}::date + 1)` : sql`true`}
  `));
  return rows.map((r) => ({ accountId: r.account_id === null ? null : num(r.account_id), debit: num(r.debit), credit: num(r.credit), day: text(r.day), key: text(r.key) }));
}

async function accountTrialBalance(orgId: number, i: Input, scope: number[] | null): Promise<Result> {
  const accounts = rowsOf(await db.execute(sql`
    SELECT id, code, name, parent_id, level, is_parent, opening_balance, opening_balance_type FROM chart_of_accounts WHERE org_id = ${orgId} ORDER BY code
  `));
  const lines = (await accountLines(orgId, i, scope)).filter((l) => !i.toDate || l.day <= i.toDate);
  type Agg = { before: number; debit: number; credit: number };
  const agg = new Map<number, Agg>(accounts.map((a) => [num(a.id), {
    before: scope ? 0 : (a.opening_balance_type === 'credit' ? -1 : 1) * num(a.opening_balance), debit: 0, credit: 0,
  }]));
  for (const l of lines) {
    const a = l.accountId === null ? undefined : agg.get(l.accountId);
    if (!a) continue;
    if (i.fromDate && l.day < i.fromDate) a.before += l.debit - l.credit;
    else { a.debit += l.debit; a.credit += l.credit; }
  }
  // Each account carries its children's figures up to the root.
  const parentOf = new Map(accounts.map((a) => [num(a.id), a.parent_id === null ? null : num(a.parent_id)]));
  const hasChildren = new Set(accounts.filter((a) => a.parent_id !== null).map((a) => num(a.parent_id)));
  const rolled = new Map<number, Agg>(accounts.map((a) => [num(a.id), { before: 0, debit: 0, credit: 0 }]));
  for (const [id, a] of agg) {
    let at: number | null = id; const seen = new Set<number>();
    while (at !== null && !seen.has(at)) {
      seen.add(at);
      const r = rolled.get(at);
      if (r) { r.before += a.before; r.debit += a.debit; r.credit += a.credit; }
      at = parentOf.get(at) ?? null;
    }
  }
  const levelOf = new Map<number, number>();
  const depth = (id: number): number => {
    if (levelOf.has(id)) return levelOf.get(id)!;
    const parent = parentOf.get(id); const d = parent === null || parent === undefined || parent === id ? 1 : depth(parent) + 1;
    levelOf.set(id, d); return d;
  };
  const maxLevel = i.level ?? 99;
  const filter = i.display ?? 'movement';
  const rows: Row[] = accounts.filter((a) => depth(num(a.id)) <= maxLevel).map((a) => {
    const r = rolled.get(num(a.id))!; const closing = r.before + r.debit - r.credit; const open = dc(r.before); const close = dc(closing);
    const leaf = !hasChildren.has(num(a.id)) || depth(num(a.id)) === maxLevel;
    return { row: { code: text(a.code), name: `${'   '.repeat(depth(num(a.id)) - 1)}${text(a.name)}`, openDebit: open.debit, openCredit: open.credit, debit: r2(r.debit), credit: r2(r.credit), closeDebit: close.debit, closeCredit: close.credit } as Row, r, closing, leaf, top: depth(num(a.id)) === 1 };
  }).filter(({ r, closing }) => (filter === 'balance' ? Math.abs(closing) >= 0.005 : Math.abs(closing) >= 0.005 || Math.abs(r.debit) >= 0.005 || Math.abs(r.credit) >= 0.005 || Math.abs(r.before) >= 0.005))
    .map(({ row, leaf }) => (leaf ? row : { ...row, _kind: 'subtotal' as const }));
  // The totals are those of the top accounts, which hold everything below them.
  const tops = accounts.filter((a) => parentOf.get(num(a.id)) === null).map((a) => rolled.get(num(a.id))!);
  const sum = (f: (r: Agg) => number) => r2(tops.reduce((s, r) => s + f(r), 0));
  const totalRow: Row = {
    name: 'الإجمالي', openDebit: sum((r) => dc(r.before).debit), openCredit: sum((r) => dc(r.before).credit), debit: sum((r) => r.debit), credit: sum((r) => r.credit),
    closeDebit: sum((r) => dc(r.before + r.debit - r.credit).debit), closeCredit: sum((r) => dc(r.before + r.debit - r.credit).credit),
  };
  return {
    columns: [{ key: 'code', label: 'رقم الحساب' }, { key: 'name', label: 'اسم الحساب' },
      { key: 'openDebit', label: 'رصيد أول المدة مدين', kind: 'money' }, { key: 'openCredit', label: 'رصيد أول المدة دائن', kind: 'money' },
      { key: 'debit', label: 'حركة الفترة مدين', kind: 'money' }, { key: 'credit', label: 'حركة الفترة دائن', kind: 'money' },
      { key: 'closeDebit', label: 'رصيد آخر المدة مدين', kind: 'money' }, { key: 'closeCredit', label: 'رصيد آخر المدة دائن', kind: 'money' }],
    rows, total: totalRow,
  };
}

async function accountStatement(orgId: number, i: Input, scope: number[] | null): Promise<Result> {
  if (!i.accountId) return { columns: [], rows: [], notes: ['اختر الحساب ليظهر كشفه.'] };
  const accounts = rowsOf(await db.execute(sql`SELECT id, parent_id, opening_balance, opening_balance_type FROM chart_of_accounts WHERE org_id = ${orgId}`));
  const chosen = accounts.find((a) => num(a.id) === i.accountId);
  if (!chosen) throw new Error('الحساب غير موجود');
  const ids = new Set([i.accountId]);
  if (i.flags.includes('children')) {
    let grew = true;
    while (grew) { grew = false; for (const a of accounts) if (a.parent_id !== null && ids.has(num(a.parent_id)) && !ids.has(num(a.id))) { ids.add(num(a.id)); grew = true; } }
  }
  const list = sql.join([...ids].map((id) => sql`${id}`), sql`, `);
  const detail = rowsOf(await db.execute(sql`
    SELECT 'e' || e.id AS key, to_char(e.entry_date, 'YYYY-MM-DD') AS day, e.entry_number AS number, COALESCE(e.source_doc_type, b.doc_type) AS type,
           COALESCE(e.source_doc_number, e.reference) AS ref, COALESCE(NULLIF(l.description, ''), e.description) AS note, l.debit, l.credit, true AS posted, e.created_at AS at
    FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id LEFT JOIN document_journals b ON b.id = e.journal_id
    WHERE e.org_id = ${orgId} AND e.status = 'posted' AND l.account_id IN (${list}) AND ${i.toDate ? sql`e.entry_date < (${i.toDate}::date + 1)` : sql`true`}
    UNION ALL
    SELECT p.source_doc_type || p.source_doc_id, to_char(p.movement_date, 'YYYY-MM-DD'), NULL, p.source_doc_type, p.source_doc_number, p.description, p.debit, p.credit, false, p.created_at
    FROM pending_account_movements p
    WHERE p.org_id = ${orgId} AND p.status = 'unposted' AND ${i.includeUnposted} AND p.account_id IN (${list})
      AND ${i.toDate ? sql`p.movement_date < (${i.toDate}::date + 1)` : sql`true`}
    ORDER BY 2, 10
  `));
  // A branch keeps the entries branchMovements gives it.
  const branchKeys = scope ? new Set((await accountLines(orgId, i, scope)).map((l) => l.key)) : null;
  let balance = scope ? 0 : accounts.filter((a) => ids.has(num(a.id))).reduce((s, a) => s + (a.opening_balance_type === 'credit' ? -1 : 1) * num(a.opening_balance), 0);
  const rows: Row[] = [];
  let opening = balance;
  for (const d of detail) {
    if (branchKeys && !branchKeys.has(text(d.key))) continue;
    balance += num(d.debit) - num(d.credit);
    if (i.fromDate && text(d.day) < i.fromDate) { opening = balance; continue; }
    rows.push({ day: text(d.day), number: text(d.number), type: docType(d.type), ref: text(d.ref), note: text(d.note), debit: r2(num(d.debit)), credit: r2(num(d.credit)), balance: r2(balance), status: status(d.posted), _posted: d.posted ? 1 : 0 });
  }
  return {
    columns: [{ key: 'day', label: 'التاريخ', kind: 'date' }, { key: 'number', label: 'رقم القيد' }, { key: 'type', label: 'نوع المستند' }, { key: 'ref', label: 'المرجع' },
      { key: 'note', label: 'البيان' }, { key: 'debit', label: 'مدين', kind: 'money' }, { key: 'credit', label: 'دائن', kind: 'money' }, { key: 'balance', label: 'الرصيد (مدين +)', kind: 'money' },
      { key: 'status', label: 'الحالة', kind: 'status' }],
    rows: [{ _kind: 'opening', note: 'رصيد أول المدة', balance: r2(opening) }, ...rows],
    total: { ...totalOf(rows, ['debit', 'credit'], { note: 'الإجمالي' }), balance: r2(balance) },
  };
}

/* ─── Router ────────────────────────────────────────────────────────────────── */

async function run(ctx: Ctx, i: Input): Promise<Result> {
  await assertMay(ctx.user, i.report);
  const orgId = ctx.user.orgId;
  const scope = await scopeOf(ctx.user, i.warehouseId, i.warehouseIds);
  switch (i.report) {
    case 'sales-summary': return salesSummary(orgId, i, scope);
    case 'sales-documents': return salesDocuments(orgId, i, scope);
    case 'item-profitability': return itemProfitability(orgId, i, scope);
    case 'invoice-profitability': return invoiceProfitability(orgId, i, scope);
    case 'uninvoiced-orders': return uninvoicedOrders(orgId, i, scope);
    case 'delivery-gaps': return deliveryGaps(orgId, i, scope);
    case 'customer-trial-balance': return partyTrialBalance('customer', orgId, i, scope);
    case 'customer-statement': return partyStatement('customer', orgId, i, scope);
    case 'customer-collection': return customerCollection(orgId, i, scope);
    case 'payment-promises': return paymentPromises(orgId, i);
    case 'customer-notes': return customerNotes(orgId, i);
    case 'message-log': return messageLog(orgId, i);
    case 'purchase-report': return purchaseReport(orgId, i, scope);
    case 'purchase-cost': return purchaseCost(orgId, i, scope);
    case 'supplier-trial-balance': return partyTrialBalance('supplier', orgId, i, scope);
    case 'supplier-statement': return partyStatement('supplier', orgId, i, scope);
    case 'inventory-summary': return inventorySummary(ctx.user, i, scope);
    case 'inventory-valuation': return inventoryValuation(ctx.user, i, scope);
    case 'stock-movement': return stockMovement(ctx.user, i, scope);
    case 'account-trial-balance': return accountTrialBalance(orgId, i, scope);
    case 'account-statement': return accountStatement(orgId, i, scope);
    case 'purchase-reconciliation': return purchaseReconciliation(orgId, i, scope);
    case 'balance-confirmation': return balanceConfirmation(orgId, i, scope);
  }
}

export const reportCenterRouter = router({
  run: protectedProcedure.input(input).query(({ ctx, input: i }) => run(ctx as Ctx, i)),

  /** The lists the filters pick from: warehouses the user may see, customers, suppliers, products and accounts. */
  lookups: protectedProcedure.query(async ({ ctx }) => {
    const orgId = ctx.user.orgId;
    const scope = await scopeOf(ctx.user);
    const [warehouses, customers, suppliers, products, accounts, users] = await Promise.all([
      db.execute(sql`SELECT id, name FROM warehouses WHERE org_id = ${orgId} AND ${inScope(sql`id`, scope)} ORDER BY id`),
      db.execute(sql`SELECT id, code, name FROM customers WHERE org_id = ${orgId} ORDER BY code NULLS LAST, name`),
      db.execute(sql`SELECT id, code, name FROM suppliers WHERE org_id = ${orgId} ORDER BY code NULLS LAST, name`),
      db.execute(sql`SELECT id, code, name FROM products WHERE org_id = ${orgId} AND COALESCE(item_type, '') <> 'service' ORDER BY code NULLS LAST, name`),
      db.execute(sql`SELECT id, code, name FROM chart_of_accounts WHERE org_id = ${orgId} ORDER BY code`),
      db.execute(sql`SELECT id, code, name FROM users WHERE org_id = ${orgId} AND is_active ORDER BY name`),
    ]);
    const { hidden } = await limitsFor(ctx.user);
    const list = (r: unknown) => rowsOf(r).map((x) => ({ id: num(x.id), code: text(x.code), name: text(x.name) }));
    return {
      warehouses: list(warehouses), customers: list(customers), suppliers: list(suppliers),
      products: list(products).filter((p) => !hidden.has(p.id)), accounts: list(accounts), users: list(users),
    };
  }),
});
