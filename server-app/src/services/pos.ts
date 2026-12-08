import { TRPCError } from '@trpc/server';
import { sql, type SQL } from 'drizzle-orm';
import { readPosSettings, type PosSettings } from '../../../client-app/src/shared/lib/posSettings.js';
import { db } from '../db.js';
import { channelsOf } from './messageChannels.js';
import { enqueue } from './messaging.js';
import { pdfOf } from './pdf.js';

/** Registers, sessions and their sums, for the point of sale and for what it does by itself. */

export const refuse = (message: string, code: 'BAD_REQUEST' | 'NOT_FOUND' | 'CONFLICT' = 'BAD_REQUEST') => new TRPCError({ code, message });
export const dayHere = (at = new Date()) => at.toLocaleDateString('en-CA');
const n = (value: unknown) => Number(value ?? 0);
const cents = (value: number) => Math.round(value * 100) / 100;
type Client = Pick<typeof db, 'execute'>;

export type Register = { id: number; orgId: number; name: string; warehouseId: number; journalId: number; returnJournalId: number | null; active: boolean; settings: PosSettings; status: Record<string, any> };
export const registerOf = (row: Record<string, unknown>): Register => ({ id: n(row.id), orgId: n(row.org_id), name: String(row.name), warehouseId: n(row.warehouse_id), journalId: n(row.journal_id), returnJournalId: row.return_journal_id ? n(row.return_journal_id) : null, active: Boolean(row.active), settings: readPosSettings(row.settings), status: (row.status ?? {}) as Record<string, any> });
export async function findRegister(orgId: number, id: number): Promise<Register> {
  const { rows: [row] } = await db.execute(sql`SELECT * FROM pos_registers WHERE id = ${id} AND org_id = ${orgId}`);
  if (!row) throw refuse('نقطة البيع غير موجودة', 'NOT_FOUND'); return registerOf(row);
}

export type Scope = { registerId?: number; sessionId?: number; userId?: number; from?: string; to?: string; branches?: number[] };
/** Paid orders with their invoices. A return counts against the session it was made in. */
const paidOrders = (orgId: number, s: Scope): SQL => sql`pos_orders o JOIN pos_sessions s ON s.id = o.session_id JOIN pos_registers r ON r.id = s.register_id JOIN sales_invoices i ON i.id = o.invoice_id AND i.status <> 'cancelled'
  WHERE o.org_id = ${orgId} AND o.state = 'paid' ${s.registerId ? sql`AND r.id = ${s.registerId}` : sql``} ${s.sessionId ? sql`AND s.id = ${s.sessionId}` : sql``} ${s.userId ? sql`AND o.user_id = ${s.userId}` : sql``} ${s.from ? sql`AND o.day >= ${s.from}::date` : sql``} ${s.to ? sql`AND o.day <= ${s.to}::date` : sql``} ${s.branches?.length ? sql`AND r.warehouse_id IN (${sql.join(s.branches.map((id) => sql`${id}`), sql`, `)})` : sql``}`;
const SIGN = sql`(CASE WHEN i.invoice_type = 'return' THEN -1 ELSE 1 END)`;

export async function totalsOf(orgId: number, scope: Scope, client: Client = db) {
  const { rows: [sum] } = await client.execute(sql`SELECT count(*) FILTER (WHERE i.invoice_type <> 'return')::int AS orders, count(*) FILTER (WHERE i.invoice_type = 'return')::int AS returns, COALESCE(sum(i.total) FILTER (WHERE i.invoice_type <> 'return'), 0) AS sales, COALESCE(sum(i.total) FILTER (WHERE i.invoice_type = 'return'), 0) AS returned, COALESCE(sum(i.tax_amount * ${SIGN}), 0) AS tax, COALESCE(sum(i.discount_amount * ${SIGN}), 0) AS discount FROM ${paidOrders(orgId, scope)}`);
  const { rows: methods } = await client.execute(sql`SELECT m.code, sum(m.value::numeric * m.sign) AS amount, max(pm.name_ar) AS name FROM (SELECT p.key AS code, p.value, ${SIGN} AS sign FROM (SELECT i.* FROM ${paidOrders(orgId, scope)}) i CROSS JOIN LATERAL jsonb_each_text(COALESCE(i.payment_breakdown, '{}'::jsonb)) p) m LEFT JOIN payment_methods pm ON pm.org_id = ${orgId} AND pm.code = m.code GROUP BY m.code ORDER BY 2 DESC`);
  const paid = methods.map((row) => ({ code: String(row.code), name: String(row.name ?? row.code), amount: cents(n(row.amount)) }));
  return { orders: n(sum.orders), returns: n(sum.returns), sales: cents(n(sum.sales)), returned: cents(n(sum.returned)), net: cents(n(sum.sales) - n(sum.returned)), tax: cents(n(sum.tax)), discount: cents(n(sum.discount)), methods: paid, cash: paid.find((one) => one.code === 'CASH')?.amount ?? 0 };
}

export async function reportOf(orgId: number, scope: Scope) {
  const group = async (by: SQL) => (await db.execute(sql`SELECT ${by} AS name, count(*)::int AS count, sum(i.total * ${SIGN}) AS total FROM ${paidOrders(orgId, scope)} GROUP BY 1 ORDER BY 3 DESC`)).rows.map((row) => ({ name: String(row.name ?? ''), count: n(row.count), total: cents(n(row.total)) }));
  const { rows: products } = await db.execute(sql`SELECT it.product_name AS name, sum(it.quantity * (CASE WHEN i.invoice_type = 'return' THEN -1 ELSE 1 END)) AS quantity, sum(it.total * (CASE WHEN i.invoice_type = 'return' THEN -1 ELSE 1 END)) AS total FROM (SELECT i.* FROM ${paidOrders(orgId, scope)}) i JOIN sales_invoice_items it ON it.invoice_id = i.id GROUP BY it.product_id, it.product_name ORDER BY 3 DESC LIMIT 500`);
  return { ...(await totalsOf(orgId, scope)), days: await group(sql`to_char(o.day, 'YYYY-MM-DD')`), registers: await group(sql`r.name`), cashiers: await group(sql`(SELECT u.name FROM users u WHERE u.id = o.user_id)`), types: await group(sql`o.order_type`), products: products.map((row) => ({ name: String(row.name), quantity: n(row.quantity), total: cents(n(row.total)) })) };
}

/** Counted and expected cash are kept as they were at closing. */
export async function closeSession(orgId: number, id: number, how: { userId: number | null; counted: number | null; note?: string; cancelHeld?: boolean }) {
  return db.transaction(async (tx) => {
    const { rows: [session] } = await tx.execute(sql`SELECT * FROM pos_sessions WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`);
    if (!session) throw refuse('الجلسة غير موجودة', 'NOT_FOUND'); if (session.closed_at) throw refuse('تم إغلاق هذه الجلسة من قبل', 'CONFLICT');
    const { rows: [busy] } = await tx.execute(sql`SELECT count(*) FILTER (WHERE state = 'paying')::int AS paying, count(*) FILTER (WHERE state = 'held')::int AS held FROM pos_orders WHERE session_id = ${id}`);
    if (n(busy.paying)) throw refuse('توجد عملية بيع قيد الحفظ. أعد المحاولة بعد لحظات.', 'CONFLICT');
    if (n(busy.held)) { if (!how.cancelHeld) throw refuse(`توجد طلبات معلقة (${busy.held}). أكملها أو ألغها قبل الإغلاق.`, 'CONFLICT'); await tx.execute(sql`UPDATE pos_orders SET state = 'cancelled', at = now() WHERE session_id = ${id} AND state = 'held'`); }
    const totals = await totalsOf(orgId, { sessionId: id }, tx as unknown as Client); const expected = cents(n(session.opening_cash) + totals.cash); const counted = how.counted ?? expected;
    await tx.execute(sql`UPDATE pos_sessions SET closed_at = now(), closed_by = ${how.userId}, expected_cash = ${expected}, counted_cash = ${counted}, note = ${(how.note ?? '').slice(0, 500)} WHERE id = ${id}`);
    return { registerId: n(session.register_id), expected, counted, difference: cents(counted - expected), totals };
  });
}

// ── Reports by email ──────────────────────────────────────────────────────────

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const money = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ADDRESS = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

export async function mailReport(register: Register, why: string, sessionId?: number): Promise<{ sent: number; error: string }> {
  const s = register.settings; const { orgId } = register; const to = String(s.mailTo).split(/[,;\s]+/).filter((one) => ADDRESS.test(one)).slice(0, 20); const channel = (await channelsOf(orgId)).find((one) => one.channel === 'email' && one.enabled);
  const error = !to.length ? 'أدخل عنوان بريد صحيحًا' : !channel ? 'لا توجد قناة بريد مفعّلة في مركز المراسلات' : s.mailScope === 'cashier' && !s.mailCashier ? 'اختر الكاشير' : ''; const day = dayHere(); let sent = 0;
  if (!error) {
    const { rows: [last] } = s.mailScope === 'session' && !sessionId ? await db.execute(sql`SELECT id FROM pos_sessions WHERE register_id = ${register.id} ORDER BY opened_at DESC LIMIT 1`) : { rows: [] };
    const scope: Scope = s.mailScope === 'session' ? { registerId: register.id, sessionId: sessionId ?? n(last?.id ?? -1) } : { registerId: register.id, from: day, to: day, ...(s.mailScope === 'cashier' ? { userId: s.mailCashier } : {}) };
    const report = await reportOf(orgId, scope); const row = (cells: unknown[], tag = 'td') => `<tr>${cells.map((cell) => `<${tag} style="border:1px solid #d1d5db;padding:6px 10px;text-align:right">${escape(cell)}</${tag}>`).join('')}</tr>`; const table = (title: string, head: string[], rows: unknown[][]) => (rows.length ? `<h3>${escape(title)}</h3><table style="border-collapse:collapse">${row(head, 'th')}${rows.map((one) => row(one)).join('')}</table>` : ''); const parts: string[] = []; const text: string[] = [];
    if (s.mailSummary) { const list: Array<[string, string]> = [['عدد الفواتير', String(report.orders)], ['المبيعات', money(report.sales)], ...(s.mailReturns ? [['المرتجعات', money(report.returned)]] as Array<[string, string]> : []), ...(s.mailTax ? [['الضريبة', money(report.tax)]] as Array<[string, string]> : []), ['الصافي', money(report.net)], ...report.methods.map((one): [string, string] => [one.name, money(one.amount)])]; parts.push(table('ملخص المبيعات', ['البيان', 'القيمة'], list)); text.push(...list.map((one) => one.join(': '))); }
    if (s.mailDetails) { parts.push(table('الأصناف', ['الصنف', 'الكمية', 'الإجمالي'], report.products.map((one) => [one.name, one.quantity, money(one.total)]))); text.push('', ...report.products.slice(0, 50).map((one) => `${one.name}: ${one.quantity} = ${money(one.total)}`)); }
    if (s.mailInvoices) { const { rows } = await db.execute(sql`SELECT i.invoice_number, i.customer_name, i.total * ${SIGN} AS total FROM ${paidOrders(orgId, scope)} ${s.mailReturns ? sql`` : sql`AND i.invoice_type <> 'return'`} ORDER BY o.at LIMIT 1000`); parts.push(table('الفواتير', ['رقم الفاتورة', ...(s.mailCustomers ? ['العميل'] : []), 'الإجمالي'], rows.map((one) => [one.invoice_number, ...(s.mailCustomers ? [one.customer_name ?? ''] : []), money(n(one.total))]))); text.push('', ...rows.slice(0, 50).map((one) => `${one.invoice_number}${s.mailCustomers && one.customer_name ? ` ${one.customer_name}` : ''}: ${money(n(one.total))}`)); }
    if (s.mailCancelled) { const { rows: [cancelled] } = await db.execute(sql`SELECT count(*)::int AS count, COALESCE(sum(o.total), 0) AS total FROM pos_orders o JOIN pos_sessions x ON x.id = o.session_id WHERE o.org_id = ${orgId} AND x.register_id = ${register.id} AND o.state = 'cancelled' AND ${scope.sessionId ? sql`o.session_id = ${scope.sessionId}` : sql`o.day = ${day}::date`} ${scope.userId ? sql`AND o.user_id = ${scope.userId}` : sql``}`); const line = `الطلبات الملغاة: ${cancelled.count} بإجمالي ${money(n(cancelled.total))}`; parts.push(`<p>${line}</p>`); text.push('', line); }
    const subject = `تقرير ${register.name} ${day}`; const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>body{font-family:Tahoma;font-size:12px;padding:10mm}</style></head><body><h2>${escape(subject)}</h2><p>${escape(why)}</p>${parts.join('')}</body></html>`;
    const file = s.mailPdf ? { name: `${subject}.pdf`, content: await pdfOf(html) } : null;
    for (const address of to) { await enqueue({ orgId, channel: 'email', channelId: channel!.id, to: address, name: address, subject, body: [why, '', ...text].join('\n'), file, docType: 'pos_report', refId: null }); sent++; }
  }
  await keepStatus(register.id, { mailAt: new Date().toISOString(), mailWhy: why, mailError: error }); return { sent, error };
}
const keepStatus = (id: number, values: Record<string, unknown>) => db.execute(sql`UPDATE pos_registers SET status = status || ${JSON.stringify(values)}::jsonb WHERE id = ${id}`);

/** After a sale: one report when the day passed another step, however many it passed. */
export async function mailByAmount(register: Register, sessionId: number) {
  const s = register.settings; if (!s.mail || !s.mailByAmount) return;
  const day = dayHere(); const key = s.mailScope === 'session' ? `s${sessionId}` : day; const { net } = await totalsOf(register.orgId, s.mailScope === 'session' ? { sessionId } : { registerId: register.id, from: day, to: day }); const step = Math.floor(net / s.mailAmount); if (step < 1) return;
  const { rows } = await db.execute(sql`UPDATE pos_registers SET status = status || ${JSON.stringify({ step: { key, step } })}::jsonb WHERE id = ${register.id} AND NOT (status -> 'step' ->> 'key' IS NOT DISTINCT FROM ${key} AND (status -> 'step' ->> 'step')::int >= ${step}) RETURNING id`);
  if (rows.length) await mailReport(register, `بلغت المبيعات ${money(net)}`, sessionId);
}

// ── By itself ─────────────────────────────────────────────────────────────────

/** Each register's daily closing and report, once their time has come today. */
export async function posTick(now = new Date()) {
  const { rows } = await db.execute(sql`SELECT * FROM pos_registers WHERE active AND (settings ->> 'autoClose' = 'true' OR settings ->> 'mail' = 'true')`); const day = dayHere(now); const due = (time: string) => { const [h, m] = time.split(':').map(Number); const at = new Date(now); at.setHours(h, m, 0, 0); return now >= at ? at : null; };
  for (const register of rows.map(registerOf)) try {
    const s = register.settings; const closing = s.autoClose && register.status.closeDay !== day && due(s.autoCloseAt);
    if (closing) {
      await keepStatus(register.id, { closeDay: day }); const { rows: [open] } = await db.execute(sql`SELECT id FROM pos_sessions WHERE register_id = ${register.id} AND closed_at IS NULL AND opened_at < ${closing.toISOString()}::timestamptz`);
      let result = 'لا توجد جلسة مفتوحة';
      if (open) { if (s.autoCloseMode === 'safe' && !s.noCounting) result = 'لم يتم الإغلاق: يلزم عدّ الصندوق'; else try { await closeSession(register.orgId, n(open.id), { userId: null, counted: null, note: 'إغلاق تلقائي', cancelHeld: s.autoCloseMode === 'force' && s.autoCloseHeld === 'cancel' }); result = 'تم الإغلاق'; if (s.mail && s.mailOnClose) await mailReport(register, 'إغلاق الجلسة تلقائيًا', n(open.id)); } catch (error) { result = `لم يتم الإغلاق: ${(error as Error).message}`; } }
      await keepStatus(register.id, { closeAt: now.toISOString(), closeResult: result });
    }
    if (s.mail && s.mailDaily && register.status.mailDay !== day && due(s.mailAt)) { await keepStatus(register.id, { mailDay: day }); await mailReport(register, 'التقرير اليومي'); }
  } catch (error) { console.error('[pos] register', register.id, error instanceof Error ? error.message : error); }
}
export function startPos() { let running = false; setInterval(() => { if (running) return; running = true; void posTick().catch((error) => console.error('[pos] tick failed:', error instanceof Error ? error.message : error)).finally(() => { running = false; }); }, 30_000).unref(); }
