import { TRPCError } from '@trpc/server';
import { sql, type SQL } from 'drizzle-orm';
import { readPosSettings, type PosSettings } from '../../../client-app/src/shared/lib/posSettings.js';
import { db, inDatabase, forEachDatabase } from '../db.js';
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

/** A product's category on the till: its own, or the one that stands for its group. Products are `p`. */
export const posCategory = sql`COALESCE(p.pos_category_id, (SELECT c.id FROM pos_categories c WHERE c.org_id = p.org_id AND c.group_id = p.group_id))`;
/** Whether a product (`p`) shows under one of these categories: its main one, or one it was added to. */
export const inPosCategories = (ids: number[]) => sql`(${posCategory} IN (${sql.join(ids.map((g) => sql`${g}`), sql`, `)}) OR p.pos_more_categories && ARRAY[${sql.join(ids.map((g) => sql`${g}`), sql`, `)}]::int[])`;
export type Scope = { registerId?: number; sessionId?: number; userId?: number; from?: string; to?: string; branches?: number[] };
/** Paid orders with their invoices. A return counts against the session it was made in. */
const paidOrders = (orgId: number, s: Scope): SQL => sql`pos_orders o JOIN pos_sessions s ON s.id = o.session_id JOIN pos_registers r ON r.id = s.register_id JOIN sales_invoices i ON i.id = o.invoice_id AND i.status <> 'cancelled'
  WHERE o.org_id = ${orgId} AND o.state = 'paid' ${s.registerId ? sql`AND r.id = ${s.registerId}` : sql``} ${s.sessionId ? sql`AND s.id = ${s.sessionId}` : sql``} ${s.userId ? sql`AND o.user_id = ${s.userId}` : sql``} ${s.from ? sql`AND o.day >= ${s.from}::date` : sql``} ${s.to ? sql`AND o.day <= ${s.to}::date` : sql``} ${s.branches?.length ? sql`AND r.warehouse_id IN (${sql.join(s.branches.map((id) => sql`${id}`), sql`, `)})` : sql``}`;
const SIGN = sql`(CASE WHEN i.invoice_type = 'return' THEN -1 ELSE 1 END)`;

export async function totalsOf(orgId: number, scope: Scope, client: Client = db) {
  const { rows: [sum] } = await client.execute(sql`SELECT count(*) FILTER (WHERE i.invoice_type <> 'return')::int AS orders, count(*) FILTER (WHERE i.invoice_type = 'return')::int AS returns, COALESCE(sum(i.total) FILTER (WHERE i.invoice_type <> 'return'), 0) AS sales, COALESCE(sum(i.total) FILTER (WHERE i.invoice_type = 'return'), 0) AS returned, COALESCE(sum(i.tax_amount * ${SIGN}), 0) AS tax, COALESCE(sum(i.discount_amount * ${SIGN}), 0) AS discount FROM ${paidOrders(orgId, scope)}`);
  const { rows: methods } = await client.execute(sql`SELECT m.code, sum(m.value::numeric * m.sign) AS amount, max(pm.name_ar) AS name FROM (SELECT p.key AS code, p.value, ${SIGN} AS sign FROM (SELECT i.* FROM ${paidOrders(orgId, scope)}) i CROSS JOIN LATERAL jsonb_each_text(COALESCE(i.payment_breakdown, '{}'::jsonb)) p) m LEFT JOIN payment_methods pm ON pm.org_id = ${orgId} AND pm.code = m.code GROUP BY m.code ORDER BY 2 DESC`);
  const paid = methods.map((row) => ({ code: String(row.code), name: String(row.name ?? row.code), amount: cents(n(row.amount)) }));
  // What is in the drawer: every cash method, not the code CASH alone. A method is cash when its code says so (CASH, CASH2 ...)
  // or it goes to the same account as CASH (the box); returns are already netted by their sign.
  const { rows: known } = await client.execute(sql`SELECT code, account_id FROM payment_methods WHERE org_id = ${orgId}`);
  const box = known.find((one) => one.code === 'CASH')?.account_id ?? null;
  const isCash = (code: string) => /^CASH/i.test(code) || (box !== null && known.some((one) => one.code === code && one.account_id === box));
  const cash = cents(paid.filter((one) => isCash(one.code)).reduce((sum, one) => sum + one.amount, 0));
  return { orders: n(sum.orders), returns: n(sum.returns), sales: cents(n(sum.sales)), returned: cents(n(sum.returned)), net: cents(n(sum.sales) - n(sum.returned)), tax: cents(n(sum.tax)), discount: cents(n(sum.discount)), methods: paid, cash };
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
    // A saving the server stopped in: its invoice if it got that far, or else the order as it was.
    await tx.execute(sql`UPDATE pos_orders o SET invoice_id = i.id, state = 'paid' FROM sales_invoices i WHERE o.session_id = ${id} AND o.state = 'paying' AND o.at < now() - interval '3 minutes' AND i.org_id = o.org_id AND i.draft_number = o.uuid::text`);
    await tx.execute(sql`UPDATE pos_orders SET state = 'held' WHERE session_id = ${id} AND state = 'paying' AND at < now() - interval '3 minutes'`);
    const { rows: [busy] } = await tx.execute(sql`SELECT count(*) FILTER (WHERE state = 'paying')::int AS paying, count(*) FILTER (WHERE state = 'held')::int AS held FROM pos_orders WHERE session_id = ${id}`);
    if (n(busy.paying)) throw refuse('توجد عملية بيع قيد الحفظ. أعد المحاولة بعد لحظات.', 'CONFLICT');
    if (n(busy.held)) { if (!how.cancelHeld) throw refuse(`توجد طلبات معلقة (${busy.held}). أكملها أو ألغها قبل الإغلاق.`, 'CONFLICT'); await tx.execute(sql`UPDATE pos_orders SET state = 'cancelled', at = now() WHERE session_id = ${id} AND state = 'held'`); }
    const totals = await totalsOf(orgId, { sessionId: id }, tx as unknown as Client); const expected = cents(n(session.opening_cash) + totals.cash); const counted = how.counted ?? expected;
    await tx.execute(sql`UPDATE pos_sessions SET closed_at = now(), closed_by = ${how.userId}, expected_cash = ${expected}, counted_cash = ${counted}, note = ${(how.note ?? '').slice(0, 500)} WHERE id = ${id}`);
    return { registerId: n(session.register_id), expected, counted, difference: cents(counted - expected), totals };
  });
}

// ── The difference ────────────────────────────────────────────────────────────

/** Where the register's cash goes: the account chosen for it, or the one its sales are posted to. */
export async function cashAccountOf(register: Pick<Register, 'orgId' | 'journalId' | 'settings'>): Promise<number | null> {
  if (register.settings.cashAccount) return n(register.settings.cashAccount);
  const { rows: [book] } = await db.execute(sql`SELECT cash_account_id, payment_types_config FROM document_journals WHERE id = ${register.journalId} AND org_id = ${register.orgId}`); const links = ((book?.payment_types_config as any)?.accountLinks ?? []) as Array<{ accountId?: number; postingName?: string; postingSide?: string }>;
  return n(links.find((link) => ['CASH_AMOUNT', 'CASH'].includes(String(link.postingName)) && link.postingSide === 'debit')?.accountId ?? book?.cash_account_id) || null;
}
type NewEntry = { journalId?: number; entryDate: string; description: string; reference: string; totalDebit: string; totalCredit: string; status: 'posted'; lines: Array<{ accountId: number; accountCode: string; accountName: string; description: string; debit: string; credit: string; sortOrder: number }> };
const entering = new Map<string, Promise<void>>(); // by database and session
/** Its journal entry, once. What stops it is kept on the session, and it can be asked for again. */
export function enterDifference(orgId: number, sessionId: number): Promise<void> {
  const now = entering.get(inDatabase(sessionId)); if (now) return now;
  const work = async () => {
    const { rows: [session] } = await db.execute(sql`SELECT s.*, r.name AS register, r.id AS register_key, to_char(s.closed_at, 'YYYY-MM-DD HH24:MI') AS closed FROM pos_sessions s JOIN pos_registers r ON r.id = s.register_id WHERE s.id = ${sessionId} AND s.org_id = ${orgId} AND s.closed_at IS NOT NULL`); if (!session || session.entry_id) return;
    const difference = cents(n(session.counted_cash) - n(session.expected_cash)); const register = await findRegister(orgId, n(session.register_key)); const s = register.settings; if (!difference || !s.difference) return;
    try {
      const reference = `POS-${sessionId}`; const { rows: [made] } = await db.execute(sql`SELECT id FROM journal_entries WHERE org_id = ${orgId} AND reference = ${reference} ORDER BY id DESC LIMIT 1`); let id = n(made?.id);
      if (!id) {
        const cash = await cashAccountOf(register); const other = n(difference < 0 ? s.shortAccount : s.overAccount); if (!cash || !other) throw new Error('حدد حسابات العجز والزيادة والصندوق في إعدادات نقطة البيع');
        const { rows: [by] } = await db.execute(sql`SELECT id FROM users WHERE org_id = ${orgId} AND id IN (${n(session.closed_by)}, ${n(session.opened_by)}) ORDER BY id = ${n(session.closed_by)} DESC LIMIT 1`); if (!by) throw new Error('مستخدم الجلسة غير موجود');
        // The administrator's settings decide this entry, not the cashier's right to write entries.
        const { journalRouter } = (await import('../routers/journal.js')) as { journalRouter: { createCaller: (ctx: unknown) => { create: (input: NewEntry) => Promise<{ id: number }> } } }; const caller = journalRouter.createCaller({ req: {}, res: {}, user: { id: n(by.id), orgId, role: 'admin' } });
        const { rows: accounts } = await db.execute(sql`SELECT id, code, name FROM chart_of_accounts WHERE org_id = ${orgId} AND id IN (${cash}, ${other})`); const amount = Math.abs(difference).toFixed(2); const description = `${difference < 0 ? 'عجز' : 'زيادة'} صندوق ${register.name}، إغلاق ${session.closed}`; const line = (accountId: number, debit: boolean, sortOrder: number) => { const account = accounts.find((one) => n(one.id) === accountId); return { accountId, accountCode: String(account?.code ?? ''), accountName: String(account?.name ?? ''), description, debit: debit ? amount : '0', credit: debit ? '0' : amount, sortOrder }; };
        const entry = await caller.create({ journalId: s.differenceBook ?? undefined, entryDate: dayHere(new Date(session.closed_at as string)), description, reference, totalDebit: amount, totalCredit: amount, status: 'posted', lines: difference < 0 ? [line(other, true, 0), line(cash, false, 1)] : [line(cash, true, 0), line(other, false, 1)] }); id = n(entry.id);
      }
      await db.execute(sql`UPDATE pos_sessions SET entry_id = ${id}, entry_error = '' WHERE id = ${sessionId}`);
    } catch (error) { await db.execute(sql`UPDATE pos_sessions SET entry_error = ${(error instanceof Error ? error.message : String(error)).slice(0, 500)} WHERE id = ${sessionId}`); }
  };
  const next = work().finally(() => entering.delete(inDatabase(sessionId))); entering.set(inDatabase(sessionId), next); return next;
}

// ── Kitchen ───────────────────────────────────────────────────────────────────

export type TicketLine = { productId: number; name: string; quantity: number; note: string };
export type Ticket = { id: number; number: number; title: string; note: string; lines: TicketLine[] };
/** An order's short number, given once: the next in the branch, and from the first again after the last or, when so set, on a new day. */
export async function orderNumber(tx: Client, register: Register, uuid: string): Promise<number> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(7130, ${register.warehouseId})`); const { rows: [order] } = await tx.execute(sql`SELECT number FROM pos_orders WHERE uuid = ${uuid} AND org_id = ${register.orgId}`); if (order?.number) return n(order.number);
  const { orderFrom, orderTo, orderReset } = register.settings; const { rows: [last] } = await tx.execute(sql`SELECT o.number, to_char(o.numbered_at, 'YYYY-MM-DD') AS day, to_char(now(), 'YYYY-MM-DD') AS today FROM pos_orders o JOIN pos_sessions s ON s.id = o.session_id JOIN pos_registers r ON r.id = s.register_id WHERE r.warehouse_id = ${register.warehouseId} AND o.number IS NOT NULL ORDER BY o.numbered_at DESC LIMIT 1`);
  const next = n(last?.number) + 1; const number = !last || (orderReset === 'day' && last.day !== last.today) || next <= orderFrom || next > orderTo ? n(orderFrom) : next;
  await tx.execute(sql`UPDATE pos_orders SET number = ${number}, numbered_at = clock_timestamp() WHERE uuid = ${uuid}`); return number;
}

/** What the kitchen has not been told yet about an order; with `cancel`, all of it is taken back. Null when there is nothing. */
export async function sendToKitchen(tx: Client, register: Register, uuid: string, cancel = false): Promise<Ticket | null> {
  const { rows: [order] } = await tx.execute(sql`SELECT o.*, t.name AS table_name, t.area FROM pos_orders o LEFT JOIN pos_tables t ON t.id = o.table_id WHERE o.uuid = ${uuid} AND o.org_id = ${register.orgId} FOR UPDATE OF o`); if (!order) return null;
  // What has a preparation printer is made too, whatever the general list says.
  const main = register.settings.kitchenGroups as number[]; const stations = register.settings.kitchenStations as Array<{ groups: number[]; products: number[] }>; const groups = main.length ? [...new Set([...main, ...stations.flatMap((one) => one.groups)])] : []; const own = new Set(stations.flatMap((one) => one.products)); const asked = cancel ? [] : (((order.cart as any)?.lines ?? []) as Array<TicketLine>); const { rows: before } = await tx.execute(sql`SELECT lines FROM pos_tickets WHERE order_uuid = ${uuid}`);
  const { rows: allowed } = asked.length && groups.length ? await tx.execute(sql`SELECT p.id FROM products p WHERE p.id IN (${sql.join(asked.map((l) => sql`${l.productId}`), sql`, `)}) AND ${inPosCategories(groups)}`) : { rows: [] }; const cooked = new Set(allowed.map((row) => n(row.id)));
  const left = new Map<string, TicketLine>(); const count = (line: TicketLine, sign: number) => { const note = line.note ?? ''; const key = `${line.productId}/${note}`; const was = left.get(key); left.set(key, { productId: line.productId, name: was?.name ?? line.name, note, quantity: Math.round(((was?.quantity ?? 0) + sign * line.quantity) * 1000) / 1000 }); };
  for (const line of asked) if (!groups.length || cooked.has(line.productId) || own.has(line.productId)) count(line, 1); for (const row of before) for (const line of row.lines as TicketLine[]) count(line, -1);
  const lines = [...left.values()].filter((line) => line.quantity !== 0); if (!lines.length) return null;
  const number = await orderNumber(tx, register, uuid); const title = [cancel ? 'إلغاء' : before.length ? 'إضافة' : '', order.table_name ? `طاولة ${order.table_name}${order.area ? ` (${order.area})` : ''}` : String(order.name ?? ''), order.order_type].filter(Boolean).join(' - ').slice(0, 150); const day = dayHere();
  const { rows: [made] } = await tx.execute(sql`INSERT INTO pos_tickets (org_id, warehouse_id, order_uuid, number, day, title, note, lines) VALUES (${register.orgId}, ${register.warehouseId}, ${uuid}, ${number}, ${day}::date, ${title}, ${String(order.kitchen_note)}, ${JSON.stringify(lines)}::jsonb) RETURNING id, number`);
  return { id: n(made.id), number: n(made.number), title, note: String(order.kitchen_note), lines };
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

/** When a register closes by itself next, today or postponed. `for` is the closing it stands for. */
export function closingOf(register: Pick<Register, 'settings' | 'status'>, now = new Date()): { at: Date; for: Date } | null {
  const { settings: s, status } = register; if (!s.autoClose) return null;
  if (status.closeHold) return { at: new Date(status.closeHold), for: new Date(status.closeHoldFor ?? status.closeHold) };
  if (status.closeDay === dayHere(now)) return null; const [h, m] = String(s.autoCloseAt).split(':').map(Number); const at = new Date(now); at.setHours(h, m, 0, 0); return { at, for: at };
}
/** Later by so many minutes, or with null not today. */
export async function postponeClosing(register: Register, minutes: number | null, now = new Date()) {
  const next = closingOf(register, now); if (!next) throw refuse('لا يوجد إغلاق تلقائي قادم اليوم');
  await keepStatus(register.id, minutes === null ? { closeDay: dayHere(next.for), closeHold: null, closeHoldFor: null } : { closeHold: new Date(now.getTime() + minutes * 60_000).toISOString(), closeHoldFor: next.for.toISOString() });
}

// ── By itself ─────────────────────────────────────────────────────────────────

/** Each register's daily closing and report, once their time has come today. */
export async function posTick(now = new Date()) {
  const { rows } = await db.execute(sql`SELECT * FROM pos_registers WHERE active AND (settings ->> 'autoClose' = 'true' OR settings ->> 'mail' = 'true')`); const day = dayHere(now); const due = (time: string) => { const [h, m] = time.split(':').map(Number); const at = new Date(now); at.setHours(h, m, 0, 0); return now >= at ? at : null; };
  for (const register of rows.map(registerOf)) try {
    const s = register.settings; const next = closingOf(register, now); const closing = next && now >= next.at ? next.for : null;
    if (closing) {
      await keepStatus(register.id, { closeDay: dayHere(closing), closeHold: null, closeHoldFor: null }); const { rows: [open] } = await db.execute(sql`SELECT id FROM pos_sessions WHERE register_id = ${register.id} AND closed_at IS NULL AND opened_at < ${closing.toISOString()}::timestamptz`);
      let result = 'لا توجد جلسة مفتوحة';
      if (open) { if (s.autoCloseMode === 'safe' && !s.noCounting) result = 'لم يتم الإغلاق: يلزم عدّ الصندوق'; else try { await closeSession(register.orgId, n(open.id), { userId: null, counted: null, note: 'إغلاق تلقائي', cancelHeld: s.autoCloseMode === 'force' && s.autoCloseHeld === 'cancel' }); result = 'تم الإغلاق'; if (s.mail && s.mailOnClose) await mailReport(register, 'إغلاق الجلسة تلقائيًا', n(open.id)); } catch (error) { result = `لم يتم الإغلاق: ${(error as Error).message}`; } }
      await keepStatus(register.id, { closeAt: now.toISOString(), closeResult: result });
    }
    if (s.mail && s.mailDaily && register.status.mailDay !== day && due(s.mailAt)) { await keepStatus(register.id, { mailDay: day }); await mailReport(register, 'التقرير اليومي'); }
  } catch (error) { console.error('[pos] register', register.id, error instanceof Error ? error.message : error); }
}
export function startPos() { let running = false; setInterval(() => { if (running) return; running = true; void forEachDatabase('pos', () => posTick()).catch((error) => console.error('[pos] tick failed:', error instanceof Error ? error.message : error)).finally(() => { running = false; }); }, 30_000).unref(); }
