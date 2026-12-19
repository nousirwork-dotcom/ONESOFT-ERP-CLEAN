import { z } from 'zod';
import { sql, type SQL } from 'drizzle-orm';
import { protectedProcedure, router } from '../trpc.js';
import { db } from '../db.js';
import { can, rightsOf, type PermissionUser, type ScreenKey } from '../lib/permissions.js';
import { movements } from './partyAccounts.js';
import { remindersOf } from './reminders.js';
import { followupAlerts, rentalAlerts } from './helpServices.js';
import { waitingTickets } from '../services/supportDraft.js';
import { depreciationOf, standing } from '../services/fixedAssets.js';

const days = z.number().int().min(0).max(365);
const settingsSchema = z.object({
  stock: z.boolean().default(true),
  credit: z.boolean().default(true),
  /** Percent of the customer's limit. */
  creditFrom: z.number().min(1).max(100).default(90),
  receivable: z.boolean().default(true),
  payable: z.boolean().default(true),
  /** Days before an invoice is due. */
  receivableDays: days.default(3),
  payableDays: days.default(3),
  expiry: z.boolean().default(true),
  expiryDays: days.default(30),
  reminder: z.boolean().default(true),
  /** The monthly work: from its day (0 the month's last) and time on, until it is done. */
  depreciation: z.boolean().default(true), depreciationDay: z.number().int().min(0).max(28).default(0), depreciationTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default('09:00'),
  payroll: z.boolean().default(true), payrollDay: z.number().int().min(0).max(28).default(25), payrollTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default('09:00'),
});
type Settings = z.infer<typeof settingsSchema>;
export type AlertKind = 'stock' | 'credit' | 'receivable' | 'payable' | 'expiry' | 'reminder' | 'support' | 'depreciation' | 'payroll';

const ARABIC_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const pad = (n: number) => String(n).padStart(2, '0');
/** This month and the one before, by the server's clock, and whether a monthly reminder's day and time have come. */
function months(now = new Date()) {
  const y = now.getFullYear(); const m = now.getMonth(); const last = (yy: number, mm: number) => new Date(yy, mm + 1, 0).getDate();
  const month = (yy: number, mm: number) => ({ key: `${yy}-${pad(mm + 1)}`, end: `${yy}-${pad(mm + 1)}-${pad(last(yy, mm))}`, name: `${ARABIC_MONTHS[mm]} ${yy}` });
  const due = (day: number, time: string) => { const [h, min] = time.split(':').map(Number); return now >= new Date(y, m, day === 0 ? last(y, m) : Math.min(day, last(y, m)), h, min); };
  return { current: month(y, m), previous: m === 0 ? month(y - 1, 11) : month(y, m - 1), due };
}
export type Alert = { id: string; kind: AlertKind; title: string; detail: string; urgent: boolean };

/** «يوم واحد، يومان، 3 أيام، 11 يومًا». */
const dayCount = (n: number) => (n === 1 ? 'يوم واحد' : n === 2 ? 'يومان' : n <= 10 ? `${n} أيام` : `${n} يومًا`);
const LIMIT = 100;
/** What has expired longer ago than this is no longer news. */
const EXPIRED_DAYS = 90;
const read = async (query: SQL) => (await db.execute(query)).rows;
const money = (value: unknown) => Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 });

async function settingsOf(orgId: number): Promise<Settings> {
  const [row] = await read(sql`SELECT settings FROM alert_settings WHERE org_id = ${orgId}`);
  return settingsSchema.parse(row?.settings ?? {});
}

/** What each customer owes, or is owed to each supplier. */
const balances = (orgId: number, kind: 'customer' | 'supplier') => sql`
  SELECT p.id, p.name, ${kind === 'customer' ? sql`p.credit_limit` : sql`0::numeric`} AS credit_limit,
    p.opening_balance + ${kind === 'customer' ? sql`1` : sql`-1`} * COALESCE(sum(m.debit - m.credit), 0) AS balance
  FROM ${sql.identifier(`${kind}s`)} p LEFT JOIN ${movements(kind, orgId)} m ON m.party_id = p.id WHERE p.org_id = ${orgId} GROUP BY p.id`;

/**
 * Invoices on account that are due. Payments go to the account, not to an
 * invoice, so they are taken to settle the oldest first: what is still owed
 * belongs to the newest invoices.
 */
async function dueInvoices(orgId: number, kind: 'customer' | 'supplier', dueDays: number, inBranch: SQL): Promise<Alert[]> {
  const sales = kind === 'customer';
  const rows = await read(sql`
    WITH invoices AS (
      SELECT m.party_id, m.id, m.number, m.date, ${sales ? sql`1` : sql`-1`} * (m.debit - m.credit) AS amount
      FROM ${movements(kind, orgId)} m WHERE m.type IN ('sales_invoice', 'debit_note', 'purchase_invoice') AND ${sales ? sql`1` : sql`-1`} * (m.debit - m.credit) > 0.005
    ), owed AS (
      SELECT i.*, b.name, LEAST(i.amount, b.balance - COALESCE(sum(i.amount) OVER (PARTITION BY i.party_id ORDER BY i.date DESC, i.id DESC ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0)) AS owed
      FROM invoices i JOIN (${balances(orgId, kind)}) b ON b.id = i.party_id
    )
    SELECT o.id, o.number, o.name, o.owed, to_char(COALESCE(d.due_date, d.invoice_date), 'YYYY-MM-DD') AS due, current_date - COALESCE(d.due_date, d.invoice_date)::date AS late
    FROM owed o JOIN ${sql.identifier(sales ? 'sales_invoices' : 'purchase_invoices')} d ON d.id = o.id
    WHERE o.owed > 0.005 AND COALESCE(d.due_date, d.invoice_date)::date <= current_date + ${dueDays}::int AND ${inBranch}
    ORDER BY due LIMIT ${LIMIT}`);
  return rows.map((row) => {
    const late = Number(row.late);
    return {
      id: `${kind}:${row.id}:${late > 0 ? 'late' : 'due'}`, kind: sales ? 'receivable' : 'payable', urgent: late > 0, title: `${row.name}: ${money(row.owed)}`,
      detail: `فاتورة ${row.number}، ${late > 0 ? `متأخرة ${late} يوم` : late === 0 ? 'مستحقة النهارده' : `مستحقة بعد ${-late} يوم`}`,
    };
  });
}

/** What needs attention now, of what the user may see: in their branches, or only in the given ones of them. */
export async function alertsFor(user: PermissionUser, branches: number[] = []): Promise<Alert[]> {
  const { orgId } = user;
  const [settings, all] = await Promise.all([settingsOf(orgId), rightsOf(user)]);
  const rights = branches.length ? { ...all, branches } : all;
  const sees = (...screens: ScreenKey[]) => screens.some((screen) => can(rights, screen, 'view'));
  const inBranch = (column: SQL) => (rights.branches.length ? sql`${column} = ANY(${`{${rights.branches.join(',')}}`}::int[])` : sql`true`);

  const stock = async (): Promise<Alert[]> => (await read(sql`
    SELECT p.id, p.code, p.name, p.min_stock, COALESCE(sum(i.quantity), 0) AS quantity
    FROM products p LEFT JOIN inventory i ON i.product_id = p.id AND i.org_id = p.org_id AND ${inBranch(sql`i.warehouse_id`)}
    WHERE p.org_id = ${orgId} AND p.is_active AND NOT p.use_limits @> '[{"kind":"stop","userId":null,"warehouseId":null}]' AND p.min_stock > 0 AND COALESCE(p.item_type, '') <> 'service'
    GROUP BY p.id HAVING COALESCE(sum(i.quantity), 0) <= p.min_stock ORDER BY COALESCE(sum(i.quantity), 0) / p.min_stock, p.name LIMIT ${LIMIT}`)).map((row) => {
    const out = Number(row.quantity) <= 0;
    return { id: `stock:${row.id}:${out ? 'out' : 'low'}`, kind: 'stock', urgent: out, title: [row.code, row.name].filter(Boolean).join(' - '), detail: `${out ? 'خلص' : `باقي ${Number(row.quantity)}`}، والحد الأدنى ${Number(row.min_stock)}` };
  });
  const credit = async (): Promise<Alert[]> => (await read(sql`
    SELECT * FROM (${balances(orgId, 'customer')}) b WHERE b.credit_limit > 0 AND b.balance >= b.credit_limit * ${settings.creditFrom}::numeric / 100 ORDER BY b.balance / b.credit_limit DESC LIMIT ${LIMIT}`)).map((row) => {
    const over = Number(row.balance) > Number(row.credit_limit);
    return { id: `credit:${row.id}:${over ? 'over' : 'near'}`, kind: 'credit', urgent: over, title: String(row.name), detail: `عليه ${money(row.balance)} من حد ${money(row.credit_limit)}` };
  });
  const expiry = async (): Promise<Alert[]> => (await read(sql`
    SELECT p.id, p.name, x.batch, x.expiry, x.expiry::date - current_date AS days FROM (
      SELECT i.product_id, d.warehouse_id, i.batch_number AS batch, i.expiry_date AS expiry FROM purchase_invoice_items i JOIN purchase_invoices d ON d.id = i.invoice_id
      WHERE d.org_id = ${orgId} AND d.invoice_type = 'invoice' AND d.status NOT IN ('draft', 'cancelled')
      UNION SELECT i.product_id, d.warehouse_id, i.batch_number, i.expiry_date FROM stock_voucher_items i JOIN stock_vouchers d ON d.id = i.voucher_id
      WHERE d.org_id = ${orgId} AND d.type = 'receipt' AND d.status <> 'cancelled'
    ) x JOIN products p ON p.id = x.product_id
    WHERE x.expiry ~ '^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$' AND ${inBranch(sql`x.warehouse_id`)}
      AND x.expiry BETWEEN to_char(current_date - ${EXPIRED_DAYS}::int, 'YYYY-MM-DD') AND to_char(current_date + ${settings.expiryDays}::int, 'YYYY-MM-DD')
      AND EXISTS (SELECT 1 FROM inventory s WHERE s.product_id = p.id AND s.warehouse_id IS NOT DISTINCT FROM x.warehouse_id AND s.quantity > 0)
    GROUP BY p.id, x.batch, x.expiry ORDER BY x.expiry LIMIT ${LIMIT}`)).map((row) => {
    const left = Number(row.days);
    return { id: `expiry:${row.id}:${row.batch ?? ''}:${row.expiry}:${left < 0 ? 'past' : 'near'}`, kind: 'expiry', urgent: left < 0, title: `${row.name}${row.batch ? ` (تشغيلة ${row.batch})` : ''}`, detail: left < 0 ? `انتهت في ${row.expiry}` : `تنتهي ${row.expiry}، بعد ${left} يوم` };
  });

  const { current, previous, due } = months();
  /** Assets still to be depreciated: late for a past month, or for this one once its day has come. */
  const depreciation = async (): Promise<Alert[]> => {
    const assets = (await standing(db, orgId)).filter((a) => !rights.branches.length || (a.warehouseId !== null && rights.branches.includes(a.warehouseId)));
    const late = assets.filter((a) => depreciationOf(a, previous.end)).length;
    if (late) return [{ id: `depreciation:${previous.key}`, kind: 'depreciation', urgent: true, title: `إهلاك ${previous.name} لم يُعدّ`, detail: `${late} أصل لم يُهلك حتى ${previous.end}` }];
    const now = due(settings.depreciationDay, settings.depreciationTime) ? assets.filter((a) => depreciationOf(a, current.end)).length : 0;
    return now ? [{ id: `depreciation:${current.key}`, kind: 'depreciation', urgent: false, title: `حان إعداد إهلاك ${current.name}`, detail: `${now} أصل يستحق الإهلاك حتى ${current.end}` }] : [];
  };
  /** A month whose payroll is not made: the one before, or this one once its day has come. */
  const payroll = async (): Promise<Alert[]> => {
    const missing = async (month: { key: string; end: string }) => Number((await read(sql`SELECT count(*) AS c FROM employees e WHERE e.org_id = ${orgId} AND e.hire_date <= ${month.end}::date AND (e.status = 'active' OR e.end_date >= ${month.key + '-01'}::date)
      AND NOT EXISTS (SELECT 1 FROM hr_documents d WHERE d.org_id = e.org_id AND d.kind = 'payroll' AND d.month = ${month.key})`))[0]?.c ?? 0);
    const late = await missing(previous);
    if (late) return [{ id: `payroll:${previous.key}`, kind: 'payroll', urgent: true, title: `مسير رواتب ${previous.name} لم يُعدّ`, detail: `${late} موظف بلا مسير رواتب للشهر` }];
    const now = due(settings.payrollDay, settings.payrollTime) ? await missing(current) : 0;
    return now ? [{ id: `payroll:${current.key}`, kind: 'payroll', urgent: false, title: `حان إعداد مسير رواتب ${current.name}`, detail: `${now} موظف` }] : [];
  };

  // A customer's whole balance crosses branches, so it is not for a branch's users.
  const found = await Promise.all([
    waitingTickets(user).then((rows) => rows.map((row): Alert => ({ id: `support:${row.message}:${row.urgent}`, kind: 'support', urgent: row.urgent, title: `${row.org || row.number}: ${row.subject}`, detail: `التذكرة ${row.number} مستنية رد من ${row.hours} ساعة` }))),
    settings.reminder ? remindersOf(user, true).then((rows) => rows.filter((row) => !row.kept).map((row): Alert => ({
      id: `reminder:${row.id}:${row.dueOn}:${row.days < 0 ? 'late' : 'due'}`, kind: 'reminder', urgent: row.days <= 0,
      title: row.kind === 'promise' ? `مطالبة ${row.customer}${row.amount ? ` بمبلغ ${money(row.amount - row.paid)}` : ' بالسداد'}` : row.title,
      detail: `${row.kind === 'promise' ? 'موعد السداد ' : 'الموعد '}${row.dueOn}${row.days < 0 ? `، متأخر ${dayCount(-row.days)}` : row.days === 0 ? '، اليوم' : `، بعد ${dayCount(row.days)}`}${row.kind === 'promise' && row.title ? `. ${row.title}` : ''}`,
    }))) : [],
    settings.reminder ? Promise.all([rentalAlerts(user), followupAlerts(user)]).then((lists) => lists.flat().map((row): Alert => ({ ...row, kind: 'reminder' }))) : [],
    settings.receivable && sees('reports', 'customers') ? dueInvoices(orgId, 'customer', settings.receivableDays, inBranch(sql`d.warehouse_id`)) : [],
    settings.payable && sees('reports', 'suppliers') ? dueInvoices(orgId, 'supplier', settings.payableDays, inBranch(sql`d.warehouse_id`)) : [],
    settings.credit && sees('reports', 'customers') && !rights.branches.length ? credit() : [],
    settings.stock && sees('products', 'stock_reports') ? stock() : [],
    settings.expiry && sees('products', 'stock_reports') ? expiry() : [],
    settings.depreciation && sees('assets') ? depreciation() : [],
    settings.payroll && sees('hr') && !rights.branches.length ? payroll() : [],
  ]);
  return found.flat();
}

export const alertsRouter = router({
  settings: protectedProcedure.query(({ ctx }) => settingsOf(ctx.user.orgId)),
  save: protectedProcedure.input(settingsSchema).mutation(async ({ ctx, input }) => {
    await db.execute(sql`INSERT INTO alert_settings (org_id, settings) VALUES (${ctx.user.orgId}, ${JSON.stringify(input)}::jsonb) ON CONFLICT (org_id) DO UPDATE SET settings = EXCLUDED.settings`);
    return { success: true };
  }),
  list: protectedProcedure.query(({ ctx }) => alertsFor(ctx.user)),
});
