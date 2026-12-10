import * as XLSX from 'xlsx';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db.js';
import { can, hidesCost, rightsOf, type PermissionUser } from '../lib/permissions.js';
import { alertsFor } from '../routers/alerts.js';
import { baseCurrencyCode } from './baseCurrency.js';

const ids = z.array(z.number().int().positive()).max(1000);
const hour = z.number().int().min(0).max(23);
export const reportSettings = z.object({
  kind: z.enum(['sales', 'products', 'alerts', 'invoice']),
  channelId: z.number().int().positive('اختار القناة'),
  recipients: ids.min(1, 'اختار المستلمين'),
  period: z.enum(['today', 'yesterday', 'last_7', 'last_30', 'this_month', 'last_month']).default('yesterday'),
  /** Empty: all that the one who saved the report may see. */
  branches: ids.default([]),
  profit: z.boolean().default(false),
  /** For each new invoice: returns too. */
  returns: z.boolean().default(false),
  excel: z.boolean().default(false),
  note: z.string().trim().max(500).default(''),
  every: z.enum(['minutes', 'day', 'week', 'month']).default('day'),
  minutes: z.number().int().min(15).max(720).default(60), fromHour: hour.default(8), toHour: hour.default(23),
  hour: hour.default(8), minute: z.number().int().min(0).max(59).default(0),
  /** 0 = Sunday, as in JavaScript. */
  weekday: z.number().int().min(0).max(6).default(0), monthDay: z.number().int().min(1).max(28).default(1),
}).refine((s) => s.every !== 'minutes' || s.fromHour <= s.toHour, 'ساعات الإرسال: البداية لازم تكون قبل النهاية');
export type ReportSettings = z.infer<typeof reportSettings>;

export const dayOf = (date: Date) => date.toLocaleDateString('en-CA');
const shift = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

/** The turn whose time has come, or null. A turn missed while the server was off is sent when it is back, the same day (the same month for a monthly one). */
export function dueTurn(s: ReportSettings, now: Date): string | null {
  if (s.kind === 'invoice') return null;
  const at = now.getHours() * 60 + now.getMinutes();
  if (s.every === 'minutes') return now.getHours() < s.fromHour || now.getHours() > s.toHour ? null : `T${dayOf(now)}/${Math.floor((at - s.fromHour * 60) / s.minutes)}`;
  const passed = at >= s.hour * 60 + s.minute;
  if (s.every === 'month') return now.getDate() > s.monthDay || (now.getDate() === s.monthDay && passed) ? `M${dayOf(now).slice(0, 7)}` : null;
  if (!passed || (s.every === 'week' && now.getDay() !== s.weekday)) return null;
  return `D${dayOf(now)}`;
}

export function periodOf(period: ReportSettings['period'], now: Date): { from: Date; to: Date } {
  const today = shift(now, 0);
  if (period === 'today') return { from: today, to: today };
  if (period === 'last_7') return { from: shift(today, -7), to: shift(today, -1) };
  if (period === 'last_30') return { from: shift(today, -30), to: shift(today, -1) };
  if (period === 'this_month') return { from: new Date(today.getFullYear(), today.getMonth(), 1), to: today };
  if (period === 'last_month') return { from: new Date(today.getFullYear(), today.getMonth() - 1, 1), to: new Date(today.getFullYear(), today.getMonth(), 0) };
  return { from: shift(today, -1), to: shift(today, -1) };
}

/** The branches a report covers; empty is all of them. Refuses what its owner may not see. */
async function scopeOf(user: PermissionUser, s: ReportSettings): Promise<number[]> {
  const rights = await rightsOf(user);
  if (s.kind === 'sales' || s.kind === 'products' ? !can(rights, 'stock_reports', 'view') : s.kind === 'invoice' && !can(rights, 'stock_reports', 'view') && !can(rights, 'sales_invoice', 'view')) throw new Error('صاحب التقرير مالوش صلاحية تقارير المبيعات');
  if (s.kind === 'sales' && s.profit && await hidesCost(user)) throw new Error('صاحب التقرير مالوش صلاحية يشوف التكلفة، فشيل الربح من التقرير');
  if (!rights.branches.length) return s.branches;
  const both = s.branches.length ? s.branches.filter((id) => rights.branches.includes(id)) : rights.branches;
  if (!both.length) throw new Error('فروع التقرير بره صلاحيات صاحبه');
  return both;
}
const within = (branches: number[]) => (branches.length ? sql`d.warehouse_id = ANY(${`{${branches.join(',')}}`}::int[])` : sql`true`);
const FINAL = sql`d.status NOT IN ('draft', 'cancelled') AND d.invoice_type IN ('sale', 'return', 'credit_note', 'debit_note')`;
const SIGN = sql`(CASE WHEN d.invoice_type IN ('return', 'credit_note') THEN -1 ELSE 1 END)`;
const between = (from: Date, to: Date) => sql`d.invoice_date >= ${dayOf(from)}::date AND d.invoice_date < ${dayOf(to)}::date + 1`;
const money = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

type Totals = { name: string; invoices: number; net: number; returns: number; cost: number; noCost: number };
/** Before tax, in the base currency. The cost is what each sale's stock movement carries. */
async function salesBy(orgId: number, branches: number[], from: Date, to: Date): Promise<Totals[]> {
  const { rows } = await db.execute(sql`
    SELECT COALESCE(w.name, 'بدون فرع') AS name, count(*) FILTER (WHERE d.invoice_type = 'sale') AS invoices,
      sum(${SIGN} * (d.total - d.tax_amount) * d.base_rate) AS net,
      COALESCE(sum((d.total - d.tax_amount) * d.base_rate) FILTER (WHERE d.invoice_type IN ('return', 'credit_note')), 0) AS returns,
      COALESCE(sum(c.cost), 0) AS cost, COALESCE(sum(c.missing), 0) AS no_cost
    FROM sales_invoices d LEFT JOIN warehouses w ON w.id = d.warehouse_id
    LEFT JOIN LATERAL (SELECT -sum(m.quantity * m.unit_cost) AS cost, count(*) FILTER (WHERE m.unit_cost = 0) AS missing FROM pending_stock_movements m
      WHERE m.org_id = d.org_id AND m.source_doc_id = d.id AND m.source_doc_type IN ('sales_invoice', 'sales_return')) c ON true
    WHERE d.org_id = ${orgId} AND ${FINAL} AND ${within(branches)} AND ${between(from, to)}
    GROUP BY w.id, w.name ORDER BY net DESC`);
  return rows.map((row) => ({ name: String(row.name), invoices: Number(row.invoices), net: Number(row.net), returns: Number(row.returns), cost: Number(row.cost), noCost: Number(row.no_cost) }));
}
const total = (rows: Totals[]): Totals => rows.reduce((sum, row) => ({ name: '', invoices: sum.invoices + row.invoices, net: sum.net + row.net, returns: sum.returns + row.returns, cost: sum.cost + row.cost, noCost: sum.noCost + row.noCost }), { name: '', invoices: 0, net: 0, returns: 0, cost: 0, noCost: 0 });
const trend = (now: number, before: number) => (before > 0 ? ` (${now >= before ? '▲' : '▼'} ${Math.abs(Math.round((now - before) / before * 100))}%)` : '');

export type Rendered = { subject: string; body: string; file: { name: string; content: Buffer } | null };
const SHOWN = 30;

export async function renderReport(user: PermissionUser, name: string, s: ReportSettings, now = new Date()): Promise<Rendered> {
  if (s.kind === 'invoice') throw new Error('الإشعار ده بيتبعت لوحده مع كل فاتورة جديدة');
  const branches = await scopeOf(user, s);
  const { from, to } = periodOf(s.period, now);
  const [currency, { rows: [org] }] = await Promise.all([baseCurrencyCode(db, user.orgId), db.execute(sql`SELECT name FROM organizations WHERE id = ${user.orgId}`)]);
  const dates = s.kind === 'alerts' ? dayOf(now) : dayOf(from) === dayOf(to) ? dayOf(from) : `${dayOf(from)} إلى ${dayOf(to)}`;
  const lines = [`📊 ${name}`, `${org?.name ?? ''}، ${dates}`, ...(s.note ? ['', s.note] : []), ''];
  let table: Array<Array<string | number>> = [];
  if (s.kind === 'sales') {
    const days = Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1;
    const [rows, before] = await Promise.all([salesBy(user.orgId, branches, from, to), salesBy(user.orgId, branches, shift(from, -days), shift(from, -1))]);
    const block = (row: Totals, old?: Totals) => [
      `المبيعات قبل الضريبة: ${money(row.net)} ${currency}${trend(row.net, old?.net ?? 0)}`,
      `الفواتير: ${row.invoices}${trend(row.invoices, old?.invoices ?? 0)}${row.invoices ? `، متوسط الفاتورة ${money((row.net + row.returns) / row.invoices)}` : ''}`,
      ...(row.returns ? [`المرتجعات: ${money(row.returns)}`] : []),
      ...(s.profit ? [`الربح: ${money(row.net - row.cost)}${row.net > 0 ? `، الهامش ${((row.net - row.cost) / row.net * 100).toFixed(1)}%` : ''}`, ...(row.noCost ? [`⚠️ ${row.noCost} حركة صنف من غير تكلفة، فالربح مش دقيق`] : [])] : []),
    ];
    lines.push(...block(total(rows), total(before)));
    if (rows.length > 1) for (const row of rows) lines.push('', `🏬 ${row.name}`, ...block(row, before.find((old) => old.name === row.name)));
    if (before.length) lines.push('', 'النسبة مقارنة بنفس عدد الأيام اللي قبلها.');
    table = [['الفرع', 'الفواتير', 'الصافي قبل الضريبة', 'المرتجعات', ...(s.profit ? ['التكلفة', 'الربح'] : [])], ...rows.map((r) => [r.name, r.invoices, r.net, r.returns, ...(s.profit ? [r.cost, r.net - r.cost] : [])])];
  } else if (s.kind === 'products') {
    const { rows } = await db.execute(sql`
      SELECT max(COALESCE(i.product_code, '')) AS code, max(i.product_name) AS name, sum(${SIGN} * i.quantity) AS quantity,
        sum(${SIGN} * i.total * d.base_rate * CASE WHEN l.total > 0 THEN (d.total - d.tax_amount) / l.total ELSE 1 END) AS net
      FROM sales_invoices d JOIN sales_invoice_items i ON i.invoice_id = d.id JOIN LATERAL (SELECT sum(x.total) AS total FROM sales_invoice_items x WHERE x.invoice_id = d.id) l ON true
      WHERE d.org_id = ${user.orgId} AND ${FINAL} AND ${within(branches)} AND ${between(from, to)}
      GROUP BY COALESCE(i.product_id::text, i.product_name) ORDER BY net DESC`);
    rows.slice(0, SHOWN).forEach((row, i) => lines.push(`${i + 1}. ${row.name}: ${Number(row.quantity)}، بـ${money(Number(row.net))}`));
    lines.push(...(rows.length > SHOWN ? [`و${rows.length - SHOWN} صنف كمان.`] : []), rows.length ? `\nالإجمالي قبل الضريبة: ${money(rows.reduce((sum, row) => sum + Number(row.net), 0))} ${currency}` : 'مفيش مبيعات في الفترة دي.');
    table = [['الكود', 'الصنف', 'الكمية', 'الصافي قبل الضريبة'], ...rows.map((row) => [String(row.code), String(row.name), Number(row.quantity), Number(row.net)])];
  } else {
    const alerts = await alertsFor(user, branches);
    const KINDS = { support: 'طلبات دعم مستنية رد', reminder: 'التذكيرات ووعود السداد', stock: 'نقص المخزون', expiry: 'الصلاحية', receivable: 'فواتير العملاء', payable: 'فواتير الموردين', credit: 'حد الائتمان', depreciation: 'إهلاك الأصول', payroll: 'مسير الرواتب' };
    for (const [kind, label] of Object.entries(KINDS)) {
      const rows = alerts.filter((alert) => alert.kind === kind);
      if (rows.length) lines.push(`▪️ ${label} (${rows.length})`, ...rows.slice(0, 15).map((row) => `${row.title}، ${row.detail}`), ...(rows.length > 15 ? [`و${rows.length - 15} كمان.`] : []), '');
    }
    if (!alerts.length) lines.push('مفيش حاجة محتاجة متابعة. ✅');
    table = [['النوع', 'البيان', 'التفاصيل'], ...alerts.map((row) => [KINDS[row.kind], row.title, row.detail])];
  }
  return { subject: `${name}، ${dates}`, body: lines.join('\n').trim(), file: s.excel && table.length > 1 ? { name: `${name.replace(/[\\/:*?"<>|\r\n]/g, ' ')} ${dayOf(now)}.xlsx`, content: sheet(table) } : null };
}

function sheet(rows: Array<Array<string | number>>): Buffer {
  const page = XLSX.utils.aoa_to_sheet(rows);
  page['!cols'] = rows[0].map((_, i) => ({ wch: Math.min(50, Math.max(...rows.map((row) => String(row[i] ?? '').length)) + 3) }));
  const book = XLSX.utils.book_new(); book.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(book, page, 'التقرير');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
}

/** Saved invoices this report has not told about yet. */
export async function newInvoices(user: PermissionUser, reportId: number, startedAt: string, s: ReportSettings): Promise<Array<Rendered & { id: number; number: string }>> {
  const branches = await scopeOf(user, s);
  const { rows } = await db.execute(sql`
    SELECT d.id, d.invoice_number, d.invoice_type, d.customer_name, d.currency, d.total, d.tax_amount, w.name AS branch, u.name AS seller
    FROM sales_invoices d LEFT JOIN warehouses w ON w.id = d.warehouse_id LEFT JOIN users u ON u.id = COALESCE(d.seller_user_id, d.user_id)
    WHERE d.org_id = ${user.orgId} AND ${FINAL} AND ${within(branches)} AND d.created_at >= GREATEST(${startedAt}::timestamp, now()::timestamp - interval '7 days') AND d.invoice_type = ANY(${s.returns ? '{sale,return}' : '{sale}'}::invoice_type[])
      AND NOT EXISTS (SELECT 1 FROM document_send_logs l WHERE l.org_id = d.org_id AND l.doc_type = 'report' AND l.doc_id = ${reportId} AND l.ref_id = d.id)
    ORDER BY d.id LIMIT 50`);
  return rows.map((row) => ({
    id: Number(row.id), number: String(row.invoice_number), subject: `${row.invoice_type === 'return' ? 'مرتجع' : 'فاتورة'} ${row.invoice_number}`, file: null,
    body: [`🧾 ${row.invoice_type === 'return' ? 'مرتجع جديد' : 'فاتورة جديدة'}: ${row.invoice_number}`, `العميل: ${row.customer_name || 'عميل نقدي'}`, ...(row.branch ? [`الفرع: ${row.branch}`] : []), ...(row.seller ? [`البائع: ${row.seller}`] : []),
      `قبل الضريبة: ${money(Number(row.total) - Number(row.tax_amount))}`, `الإجمالي: ${money(Number(row.total))} ${row.currency ?? ''}`].join('\n'),
  }));
}
