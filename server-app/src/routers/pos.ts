import { limitedProducts, limitsFor } from '../lib/productLimits.js';
import { extraBarcodes } from '../../../client-app/src/shared/lib/productExtras.js';
import { limitFor, stoppedMessage } from '../../../client-app/src/shared/lib/productLimits.js';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { ORDER_PLACES, posTotals, readPosSettings, shortcutClash, USUAL_DENOMINATIONS, USUAL_NOTES } from '../../../client-app/src/shared/lib/posSettings.js';
import { db, inDatabase } from '../db.js';
import { documentJournals } from '../schema.js';
import { salesBook } from '../services/bookLinks.js';
import { unlinkedPaymentMethods } from '../services/PostingEngine.js';
import { pictureInput, pictureUrl, savePicture } from '../lib/pictures.js';
import { can, rightsOf, worksIn, type PermissionUser } from '../lib/permissions.js';
import { seedPaymentMethods } from './paymentMethods.js';
import { findDocument, receiptText, type ReceiptText } from '../print/document.js';
import { cashAccountOf, closeSession, closingOf, postponeClosing, dayHere, enterDifference, findRegister, mailByAmount, orderNumber, mailReport, posCategory, refuse, registerOf, reportOf, sendToKitchen, totalsOf, type Ticket, type TicketLine } from '../services/pos.js';
import { protectedProcedure, router, type Context } from '../trpc.js';
import { asLateSale } from '../lib/lateSale.js';
import { discountsOffline } from '../services/discounts.js';
import { reportCashiers, salesReport, salesReportInput } from '../services/posSalesReport.js';
import { findByScan } from '../services/posScan.js';
import { optionsOf } from './attributes.js';
import { combosOf } from './combos.js';
import { assertPosCategory } from './products.js';
import type { salesRouter } from './sales.js';

const id = z.number().int().positive(); const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/); const n = (value: unknown) => Number(value ?? 0);
/** The price before tax, which the till and the invoice count by: a price that holds its tax has it taken out, unrounded, so the total comes back to it. */
const untaxed = (price: unknown, tax: unknown, included: unknown) => (included === true ? n(price) / (1 + n(tax) / 100) : n(price));
const line = z.object({ productId: id, name: z.string().max(500), code: z.string().max(100).default(''), unit: z.string().max(100).default(''), quantity: z.number().positive().max(1_000_000), price: z.number().min(0).max(1e9), discount: z.number().min(0).max(100), tax: z.number().min(0).max(100), free: z.boolean().optional(), own: z.boolean().optional(), note: z.string().max(200).optional(),
  /** A combo: the products chosen in it, each with its share of the line's price. */
  parts: z.array(z.object({ productId: id, name: z.string().max(500), code: z.string().max(100).default(''), unit: z.string().max(100).default(''), share: z.number().min(0).max(1) })).min(1).max(20).optional() });
/**
 * The invoice's lines: a combo is its own line at nothing, then a line for each product chosen in it with its share
 * of the price. They carry the combo's tax, quantity and discount, so the invoice comes to the same total.
 */
function invoiceLines(lines: Array<z.infer<typeof line>>) {
  return lines.flatMap((l) => {
    if (!l.parts?.length) return [l];
    const shares = l.parts.reduce((sum, p) => sum + p.share, 0); if (Math.abs(shares - 1) > 0.001) throw refuse(`حصص التركيبة ${l.name} غير صحيحة`);
    let left = l.price; const parts = l.parts.map((p, i) => { const price = i === l.parts!.length - 1 ? Math.round(left * 10000) / 10000 : Math.round(l.price * p.share * 10000) / 10000; left -= price; return { ...l, parts: undefined, productId: p.productId, name: p.name, code: p.code, unit: p.unit, price }; });
    return [{ ...l, parts: undefined, price: 0 }, ...parts];
  });
}
const order = z.object({ uuid: z.uuid(), sessionId: id, lines: z.array(line).min(1, 'الطلب فارغ').max(500), customerId: id.nullable(), orderType: z.string().max(50).default(''), orderPlace: z.enum(Object.keys(ORDER_PLACES) as [keyof typeof ORDER_PLACES, ...Array<keyof typeof ORDER_PLACES>]).or(z.literal('')).default(''), kitchenNote: z.string().max(500).default(''), internalNote: z.string().max(500).default(''), name: z.string().max(100).default(''), tableId: id.nullable().default(null), /** As this till last saw it; 0 before it was ever kept. */ rev: z.number().int().min(0).default(0),
  extra: z.object({ /** Printed on the invoice. */ note: z.string().max(500).default(''), coupon: z.string().max(40).default(''), points: z.number().int().min(0).default(0), guests: z.number().int().min(0).max(1000).default(0) }).default({ note: '', coupon: '', points: 0, guests: 0 }) });
const cartOf = (o: Pick<z.infer<typeof order>, 'lines' | 'customerId' | 'extra'>) => ({ lines: o.lines, customerId: o.customerId, extra: o.extra });

async function sell(user: PermissionUser) { if (user.role !== 'admin' && !can(await rightsOf(user), 'sales_invoice', 'add')) throw refuse('ليس لديك صلاحية البيع'); }
/** An open session at a register of the user's branches. */
async function openSession(user: PermissionUser, sessionId: number) {
  const { rows: [row] } = await db.execute(sql`SELECT r.*, s.closed_at, s.opening_cash FROM pos_sessions s JOIN pos_registers r ON r.id = s.register_id WHERE s.id = ${sessionId} AND s.org_id = ${user.orgId}`);
  if (!row) throw refuse('الجلسة غير موجودة', 'NOT_FOUND'); if (!(await worksIn(user, n(row.warehouse_id)))) throw refuse('هذا الفرع خارج صلاحياتك'); if (row.closed_at) throw refuse('تم إغلاق جلسة الكاشير. افتح جلسة جديدة.', 'CONFLICT');
  return { register: registerOf(row), opening: n(row.opening_cash) };
}
/** Through the whole router, so the sale's own rights are asked; typed by its own, since the whole one holds this file. */
const sales = async (ctx: Context) => ((await import('./index.js')) as { appRouter: { createCaller: (ctx: Context) => unknown } }).appRouter.createCaller(ctx) as { salesInvoices: ReturnType<typeof salesRouter.createCaller> };

/** Wrong passwords on a locked till, by user. */
const misses = new Map<string, { count: number; until: number }>(); // by database and user
/** Two requests for the same order share one saving. */
type Saved = { id: number; number: string; ticket?: Ticket | null; /** The receipt as words, for a register that prints it in the printer's own letters. */ receipt?: ReceiptText | null };
const saving = new Map<string, Promise<Saved>>();
function once(uuid: string, work: () => Promise<Saved>) { const now = saving.get(uuid); if (now) return now; const next = work().finally(() => saving.delete(uuid)); saving.set(uuid, next); return next; }
const CHANGED = 'تم تعديل هذا الطلب أو إنهاؤه من جهاز آخر. افتحه من جديد.';
type Kept = { /** Sold without a connection, on this day: the order is taken as it was, whatever became of it here. */ lateDay?: string; uuid: string; sessionId: number; total: number; cart: unknown; name?: string; tableId?: number | null; rev?: number; orderType?: string; orderPlace?: string; kitchenNote?: string; internalNote?: string };
function busyTable(error: unknown): never { for (let one: any = error; one; one = one.cause) if (one.constraint === 'pos_orders_table_uidx') throw refuse('على هذه الطاولة طلب آخر', 'CONFLICT'); throw error; }
async function branchTable(user: PermissionUser, tableId: number | null, warehouseId: number) { if (!tableId) return; const { rows } = await db.execute(sql`SELECT id FROM pos_tables WHERE id = ${tableId} AND warehouse_id = ${warehouseId} AND org_id = ${user.orgId}`); if (!rows.length) throw refuse('الطاولة غير موجودة في هذا الفرع'); }
/** Keeps an open order. With `kitchen`, the kitchen gets what is new in it. */
async function keep(user: PermissionUser, o: z.infer<typeof order>, kitchen: boolean) {
  await sell(user); const { register } = await openSession(user, o.sessionId); await branchTable(user, o.tableId, register.warehouseId);
  return db.transaction(async (tx) => ({ rev: await putOrder(tx as unknown as Db, user, o), ticket: kitchen ? await sendToKitchen(tx as unknown as Db, register, o.uuid) : null }));
}
type Db = typeof db;
async function putOrder(tx: Db, user: PermissionUser, o: z.infer<typeof order>): Promise<number> {
    const { total } = posTotals(o.lines); const { rows: [row] } = await tx.execute(sql`INSERT INTO pos_orders (uuid, org_id, session_id, state, name, table_id, cart, total, order_type, order_place, kitchen_note, internal_note, user_id, day) VALUES (${o.uuid}, ${user.orgId}, ${o.sessionId}, 'held', ${o.name}, ${o.tableId}, ${JSON.stringify(cartOf(o))}::jsonb, ${total}, ${o.orderType}, ${o.orderPlace}, ${o.kitchenNote}, ${o.internalNote}, ${user.id}, ${dayHere()}::date)
      ON CONFLICT (uuid) DO UPDATE SET session_id = EXCLUDED.session_id, name = EXCLUDED.name, table_id = EXCLUDED.table_id, cart = EXCLUDED.cart, total = EXCLUDED.total, order_type = EXCLUDED.order_type, order_place = EXCLUDED.order_place, kitchen_note = EXCLUDED.kitchen_note, internal_note = EXCLUDED.internal_note, rev = pos_orders.rev + 1, at = now() WHERE pos_orders.org_id = EXCLUDED.org_id AND pos_orders.state = 'held' AND pos_orders.rev = ${o.rev} RETURNING rev`).catch(busyTable);
    if (!row) throw refuse(CHANGED, 'CONFLICT'); return n(row.rev);
}
/** Takes the order, saves its invoice, and ties them. The invoice carries the order's number, so a saving cut short is found again. */
async function saveOrder(user: PermissionUser, o: Kept, make: () => Promise<{ id: number; invoiceNumber: string }>) {
  const found = async () => { const { rows: [row] } = await db.execute(sql`SELECT id, invoice_number FROM sales_invoices WHERE org_id = ${user.orgId} AND draft_number = ${o.uuid}`); return row ? { id: n(row.id), number: String(row.invoice_number) } : null; };
  const tie = async (invoice: { id: number; number: string }) => { await db.execute(sql`UPDATE pos_orders SET state = 'paid', invoice_id = ${invoice.id}, at = now() WHERE uuid = ${o.uuid} AND org_id = ${user.orgId}`); return invoice; };
  const before = await found(); if (before) return tie(before);
  const taken = await db.transaction(async (tx) => {
    const { rows: [session] } = await tx.execute(sql`SELECT id FROM pos_sessions WHERE id = ${o.sessionId} AND closed_at IS NULL FOR SHARE`); if (!session) throw refuse('تم إغلاق جلسة الكاشير. افتح جلسة جديدة.', 'CONFLICT');
    const { rows } = await tx.execute(sql`INSERT INTO pos_orders (uuid, org_id, session_id, state, name, table_id, total, cart, order_type, order_place, kitchen_note, internal_note, user_id, day) VALUES (${o.uuid}, ${user.orgId}, ${o.sessionId}, 'paying', ${o.name ?? ''}, ${o.tableId ?? null}, ${o.total}, ${JSON.stringify(o.cart)}::jsonb, ${o.orderType ?? ''}, ${o.orderPlace ?? ''}, ${o.kitchenNote ?? ''}, ${o.internalNote ?? ''}, ${user.id}, ${o.lateDay ?? dayHere()}::date)
      ON CONFLICT (uuid) DO UPDATE SET session_id = EXCLUDED.session_id, state = 'paying', total = EXCLUDED.total, cart = EXCLUDED.cart, order_type = EXCLUDED.order_type, order_place = EXCLUDED.order_place, kitchen_note = EXCLUDED.kitchen_note, internal_note = EXCLUDED.internal_note, user_id = EXCLUDED.user_id, day = EXCLUDED.day, at = now() WHERE pos_orders.org_id = EXCLUDED.org_id AND (pos_orders.state IN ('held', 'paying') OR (${!!o.lateDay} AND pos_orders.state = 'cancelled')) AND (pos_orders.state = 'paying' OR ${!!o.lateDay} OR pos_orders.rev = ${o.rev ?? 0}) RETURNING (xmax = 0) AS fresh`).catch(busyTable); return rows[0] ?? null;
  });
  if (!taken) throw refuse(CHANGED, 'CONFLICT');
  try { const invoice = await make(); return await tie({ id: invoice.id, number: invoice.invoiceNumber }); }
  catch (error) { const saved = await found(); if (saved) return tie(saved); await db.execute(taken.fresh ? sql`DELETE FROM pos_orders WHERE uuid = ${o.uuid} AND state = 'paying'` : sql`UPDATE pos_orders SET state = 'held' WHERE uuid = ${o.uuid} AND state = 'paying'`); throw error; }
}

const heldOf = (o: Record<string, unknown>) => ({ number: o.number ? n(o.number) : null, uuid: String(o.uuid), rev: n(o.rev), tableId: o.table_id ? n(o.table_id) : null, name: String(o.name), total: n(o.total), at: new Date(o.at as string), orderType: String(o.order_type), kitchenNote: String(o.kitchen_note), internalNote: String(o.internal_note), cart: o.cart as { lines: z.infer<typeof line>[]; customerId: number | null; extra?: Partial<z.infer<typeof order>['extra']> } });
/** What of an invoice can still come back. */
async function returnable(user: PermissionUser, invoiceId: number) {
  const { rows } = await db.execute(sql`SELECT it.id, it.product_id, it.product_name, it.product_code, it.unit, it.quantity, it.unit_price, it.discount_percent, it.tax_percent, it.tax_id, i.customer_id, i.warehouse_id, COALESCE((SELECT sum(b.quantity) FROM sales_invoice_items b JOIN sales_invoices x ON x.id = b.invoice_id WHERE x.org_id = i.org_id AND x.source_document_id = i.id AND x.invoice_type = 'return' AND x.status NOT IN ('draft', 'cancelled') AND b.product_id = it.product_id AND b.unit_price = it.unit_price), 0) AS back FROM sales_invoice_items it JOIN sales_invoices i ON i.id = it.invoice_id WHERE i.id = ${invoiceId} AND i.org_id = ${user.orgId} AND i.invoice_type = 'sale' ORDER BY it.sort_order, it.id`);
  if (!rows.length || !(await worksIn(user, n(rows[0].warehouse_id)))) throw refuse('الفاتورة غير موجودة', 'NOT_FOUND');
  // The same goods may be on two lines: what came back is taken from the first on.
  const back = new Map<string, number>(); return rows.map((row) => { const key = `${row.product_id}/${row.unit_price}`; const gone = back.get(key) ?? n(row.back); const here = Math.min(gone, n(row.quantity)); back.set(key, gone - here); return { id: n(row.id), productId: n(row.product_id), name: String(row.product_name), code: String(row.product_code ?? ''), unit: String(row.unit ?? ''), quantity: n(row.quantity) - here, price: n(row.unit_price), discount: n(row.discount_percent), tax: n(row.tax_percent), taxId: row.tax_id ? n(row.tax_id) : undefined, customerId: row.customer_id ? n(row.customer_id) : null, warehouseId: n(row.warehouse_id) }; });
}

export const posRouter = router({
  /** Every register, with its open session or its last one. */
  registers: protectedProcedure.query(async ({ ctx }) => {
    const { rows } = await db.execute(sql`SELECT r.*, w.name AS warehouse, s.id AS session_id, s.opened_at, s.closed_at, s.opening_cash, s.counted_cash, u.name AS cashier FROM pos_registers r JOIN warehouses w ON w.id = r.warehouse_id LEFT JOIN LATERAL (SELECT * FROM pos_sessions WHERE register_id = r.id ORDER BY opened_at DESC LIMIT 1) s ON true LEFT JOIN users u ON u.id = s.opened_by WHERE r.org_id = ${ctx.user.orgId} ORDER BY r.active DESC, r.id`);
    const list = []; for (const row of rows) { const register = registerOf(row); if (!(await worksIn(ctx.user, register.warehouseId))) continue; const open = row.session_id && !row.closed_at ? n(row.session_id) : null; list.push({ ...register, warehouse: String(row.warehouse), last: row.session_id ? { id: n(row.session_id), open: !!open, cashier: String(row.cashier ?? ''), openedAt: new Date(row.opened_at as string), closedAt: row.closed_at ? new Date(row.closed_at as string) : null, cash: n(row.counted_cash), opening: n(row.opening_cash), totals: open ? await totalsOf(ctx.user.orgId, { sessionId: open }) : null } : null }); }
    return list;
  }),
  saveRegister: protectedProcedure.input(z.object({ id: id.optional(), name: z.string().trim().min(1, 'أدخل اسم نقطة البيع').max(100), warehouseId: id, journalId: id, returnJournalId: id.nullable(), active: z.boolean(), settings: z.record(z.string(), z.unknown()) })).mutation(async ({ ctx, input }) => {
    const { orgId } = ctx.user; const { rows: books } = await db.execute(sql`SELECT id, doc_type, warehouse_id FROM document_journals WHERE org_id = ${orgId} AND id IN (${input.journalId}, ${input.returnJournalId ?? input.journalId})`); const fits = (book: number | null, type: RegExp) => book === null || books.some((one) => n(one.id) === book && type.test(String(one.doc_type)) && (!one.warehouse_id || n(one.warehouse_id) === input.warehouseId));
    const { rows: [place] } = await db.execute(sql`SELECT id FROM warehouses WHERE id = ${input.warehouseId} AND org_id = ${orgId}`); if (!place) throw refuse('الفرع غير موجود'); if (!fits(input.journalId, /^(sales_invoice|sales|sale)$/) || !fits(input.returnJournalId, /^(sales_return|return)$/)) throw refuse('اختر دفترًا مناسبًا لهذا الفرع');
    const s = readPosSettings(input.settings); const settings = JSON.stringify(s); if (s.orderFrom >= s.orderTo) throw refuse('آخر رقم للطلبات يجب أن يكون أكبر من أول رقم'); const clash = shortcutClash(s); if (clash) throw refuse(clash);
    if (s.difference) {
      const cash = await cashAccountOf({ orgId, journalId: input.journalId, settings: s }); if (!cash || !s.shortAccount || !s.overAccount) throw refuse('اختر حساب العجز وحساب الزيادة وحساب الصندوق'); if (cash === s.shortAccount || cash === s.overAccount) throw refuse('حساب الصندوق يجب أن يختلف عن حسابي العجز والزيادة');
      const wanted = [...new Set([cash, n(s.shortAccount), n(s.overAccount)])]; const { rows: good } = await db.execute(sql`SELECT id FROM chart_of_accounts WHERE org_id = ${orgId} AND id IN (${sql.join(wanted.map((one) => sql`${one}`), sql`, `)}) AND is_active AND NOT is_parent AND allow_posting IS NOT FALSE`); if (good.length !== wanted.length) throw refuse('اختر حسابات فرعية نشطة تقبل الترحيل');
      if (s.differenceBook) { const { rows: [own] } = await db.execute(sql`SELECT id FROM document_journals WHERE id = ${s.differenceBook} AND org_id = ${orgId} AND doc_type = 'journal_entry' AND is_active`); if (!own) throw refuse('دفتر القيد غير صحيح'); }
    }
    // The till sells to walk-in customers: its books save invoices without a customer.
    await db.execute(sql`UPDATE document_journals SET require_customer = false WHERE org_id = ${orgId} AND id IN (${input.journalId}, ${input.returnJournalId ?? input.journalId})`);
    if (!input.id) { const { rows: [made] } = await db.execute(sql`INSERT INTO pos_registers (org_id, name, warehouse_id, journal_id, return_journal_id, active, settings) VALUES (${orgId}, ${input.name}, ${input.warehouseId}, ${input.journalId}, ${input.returnJournalId}, ${input.active}, ${settings}::jsonb) RETURNING id`); return { id: n(made.id) }; }
    const old = await findRegister(orgId, input.id); const { rows: [open] } = await db.execute(sql`SELECT id FROM pos_sessions WHERE register_id = ${old.id} AND closed_at IS NULL`); if (open && (old.warehouseId !== input.warehouseId || old.journalId !== input.journalId || !input.active)) throw refuse('أغلق جلسة الكاشير قبل تغيير الفرع أو الدفتر أو إيقاف نقطة البيع', 'CONFLICT');
    await db.execute(sql`UPDATE pos_registers SET name = ${input.name}, warehouse_id = ${input.warehouseId}, journal_id = ${input.journalId}, return_journal_id = ${input.returnJournalId}, active = ${input.active}, settings = ${settings}::jsonb WHERE id = ${old.id}`); return { id: old.id };
  }),
  removeRegister: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    const register = await findRegister(ctx.user.orgId, input.id); const { rows: [used] } = await db.execute(sql`SELECT id FROM pos_sessions WHERE register_id = ${register.id} LIMIT 1`); if (used) throw refuse('لنقطة البيع جلسات محفوظة. يمكنك إيقافها بدلًا من حذفها.', 'CONFLICT');
    await db.execute(sql`DELETE FROM pos_registers WHERE id = ${register.id}`); return { success: true };
  }),
  sendReport: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => { const { sent, error } = await mailReport(await findRegister(ctx.user.orgId, input.id), 'إرسال يدوي'); if (error) throw refuse(error); return { sent }; }),

  categories: protectedProcedure.query(async ({ ctx }) => (await db.execute(sql`SELECT c.*, (SELECT count(*) FROM products p WHERE p.org_id = c.org_id AND p.is_active AND p.pos_visible AND (${posCategory} = c.id OR c.id = ANY(p.pos_more_categories)))::int AS products FROM pos_categories c WHERE c.org_id = ${ctx.user.orgId} ORDER BY c.sort, c.id`)).rows.map((c) => ({ id: n(c.id), name: String(c.name), color: String(c.color), groupId: c.group_id ? n(c.group_id) : null, image: pictureUrl('category', n(c.id), c.picture_at), products: n(c.products) }))),
  saveCategories: protectedProcedure.input(z.array(z.object({ id: id.optional(), name: z.string().trim().min(1, 'أدخل اسم الفئة').max(100), color: z.string().regex(/^(#[\da-f]{6})?$/i, 'اللون غير صحيح'), groupId: id.nullable(), image: pictureInput })).max(300)).mutation(async ({ ctx, input }) => {
    const { orgId } = ctx.user; const linked = input.flatMap((one) => (one.groupId ? [one.groupId] : [])); if (new Set(input.map((one) => one.name)).size !== input.length) throw refuse('اسم الفئة مكرر'); if (new Set(linked).size !== linked.length) throw refuse('مجموعة الأصناف مرتبطة بأكثر من فئة'); if (linked.length) { const { rows } = await db.execute(sql`SELECT id FROM product_groups WHERE org_id = ${orgId} AND id IN (${sql.join(linked.map((one) => sql`${one}`), sql`, `)})`); if (rows.length !== linked.length) throw refuse('مجموعة الأصناف غير موجودة'); }
    await db.transaction(async (tx) => {
      const kept = input.flatMap((one) => (one.id ? [one.id] : [])); await tx.execute(sql`DELETE FROM pos_categories WHERE org_id = ${orgId} ${kept.length ? sql`AND id NOT IN (${sql.join(kept.map((one) => sql`${one}`), sql`, `)})` : sql``}`);
      // A product loses the more categories that went with them.
      await tx.execute(sql`UPDATE products p SET pos_more_categories = ARRAY(SELECT c FROM unnest(p.pos_more_categories) c WHERE EXISTS (SELECT 1 FROM pos_categories k WHERE k.id = c AND k.org_id = ${orgId})) WHERE p.org_id = ${orgId} AND p.pos_more_categories <> '{}'`);
      // Let go of the groups first, so two categories can trade theirs.
      await tx.execute(sql`UPDATE pos_categories SET group_id = NULL WHERE org_id = ${orgId}`);
      await tx.execute(sql`DELETE FROM pictures p WHERE p.kind = 'category' AND p.org_id = ${orgId} AND NOT EXISTS (SELECT 1 FROM pos_categories c WHERE c.id = p.ref_id)`);
      for (const [sort, one] of input.entries()) { const { rows: [row] } = await tx.execute(one.id ? sql`UPDATE pos_categories SET name = ${one.name}, color = ${one.color}, group_id = ${one.groupId}, sort = ${sort} WHERE id = ${one.id} AND org_id = ${orgId} RETURNING id` : sql`INSERT INTO pos_categories (org_id, name, color, group_id, sort) VALUES (${orgId}, ${one.name}, ${one.color}, ${one.groupId}, ${sort}) RETURNING id`); if (row) await savePicture(tx as unknown as Db, 'category', orgId, n(row.id), one.image); }
    }); return { success: true };
  }),
  /** Whether a product is on the till, and where. */
  setProduct: protectedProcedure.input(z.object({ id, visible: z.boolean(), categoryId: id.nullable(), /** Sold with none in stock; null follows the branch. */ negative: z.boolean().nullable().optional() })).mutation(async ({ ctx, input }) => { await assertPosCategory(input.categoryId, ctx.user.orgId); await db.execute(sql`UPDATE products SET pos_visible = ${input.visible}, pos_category_id = ${input.categoryId} ${input.negative === undefined ? sql`` : sql`, negative_stock = ${input.negative}`} WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`); return { success: true }; }),

  /** The password of whoever is signed in, for a locked till. Five wrong ones wait a minute. */
  unlock: protectedProcedure.input(z.object({ password: z.string().max(200) })).mutation(async ({ ctx, input }) => {
    const before = misses.get(inDatabase(ctx.user.id)); if (before && before.count >= 5 && before.until > Date.now()) throw refuse('محاولات كثيرة. انتظر دقيقة ثم أعد المحاولة.'); const count = before && before.until > Date.now() ? before.count : 0;
    // Counted before it is checked, so that many at once are counted too.
    misses.set(inDatabase(ctx.user.id), { count: count + 1, until: Date.now() + 60_000 }); const { rows: [user] } = await db.execute(sql`SELECT password_hash FROM users WHERE id = ${ctx.user.id} AND org_id = ${ctx.user.orgId}`); const { verifyPassword } = await import('../auth.js');
    if (!user?.password_hash || !(await verifyPassword(input.password, String(user.password_hash)))) throw refuse('كلمة المرور غير صحيحة'); misses.delete(inDatabase(ctx.user.id)); return { success: true };
  }),

  open: protectedProcedure.input(z.object({ registerId: id, cash: z.number().min(0).max(1e9) })).mutation(async ({ ctx, input }) => {
    await sell(ctx.user); const register = await findRegister(ctx.user.orgId, input.registerId); if (!register.active) throw refuse('نقطة البيع متوقفة'); if (!(await worksIn(ctx.user, register.warehouseId))) throw refuse('هذا الفرع خارج صلاحياتك');
    const { rows: [made] } = await db.execute(sql`INSERT INTO pos_sessions (org_id, register_id, opened_by, opening_cash) VALUES (${ctx.user.orgId}, ${register.id}, ${ctx.user.id}, ${register.settings.noOpening ? 0 : input.cash}) ON CONFLICT (register_id) WHERE closed_at IS NULL DO NOTHING RETURNING id`);
    if (made) return { id: n(made.id) }; const { rows: [open] } = await db.execute(sql`SELECT id FROM pos_sessions WHERE register_id = ${register.id} AND closed_at IS NULL`); return { id: n(open.id) };
  }),
  /** What the till needs: the register, its goods with their prices here, and the money so far. */
  till: protectedProcedure.input(z.object({ sessionId: id })).query(async ({ ctx, input }) => {
    const { register } = await openSession(ctx.user, input.sessionId); const { orgId } = ctx.user;
    const { rows: products } = await db.execute(sql`SELECT p.id, p.code, p.barcode, p.name, p.unit, p.picture_at, p.variant_of, p.variant_values, ${posCategory} AS group_id, p.pos_more_categories AS more_groups, p.item_type, COALESCE(NULLIF(p.branch_prices ->> ${String(register.warehouseId)}, '')::numeric, p.sale_price, 0) AS price, COALESCE(t.value, 0) AS tax, p.price_tax_included AS included, p.notes, (SELECT sum(v.quantity + v.unposted_quantity) FROM inventory v WHERE v.product_id = p.id AND v.warehouse_id = ${register.warehouseId}) AS stock FROM products p LEFT JOIN tax_definitions t ON t.id = p.tax_id AND t.org_id = p.org_id WHERE p.org_id = ${orgId} AND p.is_active AND p.pos_visible ORDER BY p.name`);
    // Kept from this cashier or this branch: hidden is not there, stopped is there and is not sold.
    const limited = await limitedProducts(db, orgId); const met = (productId: number) => limitFor(limited.get(productId)?.limits, { userId: ctx.user.id, warehouseId: register.warehouseId });
    const { rows: groups } = await db.execute(sql`SELECT g.id, g.name, g.color, g.picture_at FROM pos_categories g WHERE g.org_id = ${orgId} ORDER BY g.sort, g.id`); if (!(await db.execute(sql`SELECT 1 FROM payment_methods WHERE org_id = ${orgId} LIMIT 1`)).rows.length) await seedPaymentMethods(orgId); const { rows: methods } = await db.execute(sql`SELECT code, name_ar FROM payment_methods WHERE org_id = ${orgId} AND is_active AND is_visible ORDER BY sort_order, id`);
    // A method the register's book has no account for is shown closed. The customer may have an account of their own, so on account is left to saving.
    const [book] = await db.select().from(documentJournals).where(and(eq(documentJournals.id, register.journalId), eq(documentJournals.orgId, orgId)));
    const linkedBook = await salesBook(db, book ?? null, orgId); const unlinked = linkedBook ? unlinkedPaymentMethods(linkedBook, methods.map((m) => String(m.code)), true) : [];
    // A product's attributes (a variant takes its template's choices that make no variant), and a variant its template and values.
    const options = await optionsOf(db, orgId); const combos = await combosOf(db, orgId);
    // A combo's products, at this branch's price, though the till may not show them.
    const inCombos = [...new Set([...combos.values()].flat().flatMap((g) => g.items.map((i) => i.productId)))];
    const { rows: parts } = inCombos.length ? await db.execute(sql`SELECT p.id, p.code, p.unit, COALESCE(NULLIF(p.branch_prices ->> ${String(register.warehouseId)}, '')::numeric, p.sale_price, 0) AS price, COALESCE(t.value, 0) AS tax, p.price_tax_included AS included FROM products p LEFT JOIN tax_definitions t ON t.id = p.tax_id AND t.org_id = p.org_id WHERE p.org_id = ${orgId} AND p.id = ANY(${`{${inCombos.join(',')}}`}::int[])`) : { rows: [] };
    const partOf = new Map(parts.filter((p) => !met(n(p.id))).map((p) => [n(p.id), { code: String(p.code ?? ''), unit: String(p.unit ?? ''), price: untaxed(p.price, p.tax, p.included) }] as const));
    return { register: { id: register.id, name: register.name, warehouseId: register.warehouseId, returns: !!register.returnJournalId, settings: register.settings }, products: products.filter((p) => met(n(p.id))?.kind !== 'hide').map((p) => ({ id: n(p.id), code: String(p.code ?? ''), barcode: String(p.barcode ?? ''), name: String(p.name), stopped: met(n(p.id)) ? stoppedMessage({ name: String(p.name) }, met(n(p.id))!) : null, image: pictureUrl('product', n(p.id), p.picture_at), unit: String(p.unit ?? ''), groupId: p.group_id ? n(p.group_id) : null, groups: [...new Set([...(p.group_id ? [n(p.group_id)] : []), ...((p.more_groups as number[] | null) ?? []).map(n)])], price: untaxed(p.price, p.tax, p.included), tax: n(p.tax), more: extraBarcodes(p.notes), stock: p.item_type !== 'stock' ? null : n(p.stock), options: options.get(n(p.variant_of ?? p.id)) ?? [], variantOf: p.variant_of ? n(p.variant_of) : null, variantValues: ((p.variant_values as number[] | null) ?? []).map(Number), combo: (combos.get(n(p.id)) ?? []).map((g) => ({ id: g.id, name: g.name, items: g.items.filter((i) => partOf.has(i.productId)).map((i) => ({ ...i, ...partOf.get(i.productId)! })) })) })), groups: groups.map((g) => ({ id: n(g.id), name: String(g.name), color: g.color ? String(g.color) : null, image: pictureUrl('category', n(g.id), g.picture_at) })), methods: methods.map((m) => ({ code: String(m.code), name: String(m.name_ar), linked: !unlinked.includes(String(m.code)) })) };
  }),
  /** The discount rules, for the till to go on by itself when the connection drops. */
  offers: protectedProcedure.query(({ ctx }) => discountsOffline(ctx.user, dayHere())),
  session: protectedProcedure.input(z.object({ sessionId: id })).query(async ({ ctx, input }) => { const { opening } = await openSession(ctx.user, input.sessionId); const totals = await totalsOf(ctx.user.orgId, { sessionId: input.sessionId }); const { rows: [held] } = await db.execute(sql`SELECT count(*)::int AS count FROM pos_orders WHERE session_id = ${input.sessionId} AND state = 'held'`); return { opening, expected: Math.round((opening + totals.cash) * 100) / 100, held: n(held.count), totals }; }),
  close: protectedProcedure.input(z.object({ sessionId: id, counted: z.number().min(0).max(1e9).nullable(), note: z.string().max(500).default('') })).mutation(async ({ ctx, input }) => {
    await sell(ctx.user); const { register } = await openSession(ctx.user, input.sessionId); if (!register.settings.noCounting && input.counted === null) throw refuse('أدخل المبلغ الموجود في الصندوق');
    const result = await closeSession(ctx.user.orgId, input.sessionId, { userId: ctx.user.id, counted: register.settings.noCounting ? null : input.counted, note: input.note }); await enterDifference(ctx.user.orgId, input.sessionId); const { rows: [entry] } = await db.execute(sql`SELECT s.entry_error, e.entry_number FROM pos_sessions s LEFT JOIN journal_entries e ON e.id = s.entry_id WHERE s.id = ${input.sessionId}`); if (register.settings.mail && register.settings.mailOnClose) void mailReport(register, 'إغلاق الجلسة', input.sessionId).catch((error) => console.error('[pos] report:', error)); return { ...result, entryNumber: entry?.entry_number ? String(entry.entry_number) : null, entryError: String(entry?.entry_error ?? '') };
  }),

  /** For a closed session whose entry could not be made, or was deleted. */
  enterDifference: protectedProcedure.input(z.object({ sessionId: id })).mutation(async ({ ctx, input }) => { await enterDifference(ctx.user.orgId, input.sessionId); const { rows: [row] } = await db.execute(sql`SELECT entry_id, entry_error FROM pos_sessions WHERE id = ${input.sessionId} AND org_id = ${ctx.user.orgId}`); if (!row?.entry_id) throw refuse(String(row?.entry_error || 'فعّل قيد العجز والزيادة في إعدادات نقطة البيع أولًا')); return { success: true }; }),

  hold: protectedProcedure.input(order).mutation(({ ctx, input }) => keep(ctx.user, input, false)),
  kitchen: protectedProcedure.input(order).mutation(({ ctx, input }) => keep(ctx.user, input, true)),
  /** Part of an order as one of its own, to be paid apart. The kitchen is not asked twice. */
  split: protectedProcedure.input(order.extend({ part: z.uuid(), take: z.array(z.object({ line: z.number().int().min(0), quantity: z.number().positive() })).min(1, 'اختر الأصناف') })).mutation(async ({ ctx, input }) => {
    const { user } = ctx; await sell(user); const { register } = await openSession(user, input.sessionId); await branchTable(user, input.tableId, register.warehouseId); const round = (value: number) => Math.round(value * 1000) / 1000; const taken = new Map(input.take.map((one) => [one.line, one.quantity])); if (taken.size !== input.take.length || input.take.some((one) => !input.lines[one.line] || one.quantity > input.lines[one.line].quantity + 1e-6)) throw refuse('الكمية المختارة أكبر من الموجود في الطلب');
    const stay = input.lines.map((l, i) => ({ ...l, quantity: round(l.quantity - (taken.get(i) ?? 0)) })).filter((l) => l.quantity > 0); const away = input.lines.flatMap((l, i) => (taken.has(i) ? [{ ...l, quantity: taken.get(i)! }] : [])); if (!stay.length) throw refuse('اترك صنفًا واحدًا على الأقل في الطلب الأصلي'); const count = (lines: Array<{ productId: number; quantity: number; note?: string }>) => { const sum = new Map<string, number>(); for (const l of lines) { const key = `${l.productId}/${l.note ?? ''}`; sum.set(key, round((sum.get(key) ?? 0) + l.quantity)); } return sum; };
    return db.transaction(async (raw) => {
      const tx = raw as unknown as Db; await putOrder(tx, user, { ...input, lines: stay }); const { rows: [from] } = await tx.execute(sql`SELECT name FROM pos_tables WHERE id = ${input.tableId ?? 0}`); await putOrder(tx, user, { ...input, uuid: input.part, rev: 0, tableId: null, lines: away, name: `${from ? `طاولة ${from.name}` : input.name || 'طلب'} (جزء)`.slice(0, 100), extra: { ...input.extra, coupon: '', points: 0, guests: 0 } });
      const { rows } = await tx.execute(sql`SELECT lines FROM pos_tickets WHERE order_uuid = ${input.uuid}`); const cooked = rows.flatMap((row) => row.lines as TicketLine[]); const sent = count(cooked); const left = count(stay); const gone = count(away); const moved = [...gone].flatMap(([key, quantity]) => { const value = Math.min(quantity, round((sent.get(key) ?? 0) - (left.get(key) ?? 0))); const known = cooked.find((l) => `${l.productId}/${l.note ?? ''}` === key); return value > 0 && known ? [{ ...known, quantity: value }] : []; });
      if (moved.length) { await tx.execute(sql`SELECT pg_advisory_xact_lock(7130, ${register.warehouseId})`); for (const [uuid, sign] of [[input.uuid, -1], [input.part, 1]] as const) await tx.execute(sql`INSERT INTO pos_tickets (org_id, warehouse_id, order_uuid, number, day, lines, state, hidden) SELECT ${user.orgId}, ${register.warehouseId}, ${uuid}, LEAST(COALESCE(min(number), 0), 0) - 1, ${dayHere()}::date, ${JSON.stringify(moved.map((l) => ({ ...l, quantity: l.quantity * sign })))}::jsonb, 'done', true FROM pos_tickets WHERE warehouse_id = ${register.warehouseId} AND day = ${dayHere()}::date`); }
      const { rows: [part] } = await tx.execute(sql`SELECT * FROM pos_orders WHERE uuid = ${input.part}`); return heldOf(part);
    });
  }),
  /** This order's goods into another open one, such as two tables that sat together. */
  merge: protectedProcedure.input(order.extend({ into: z.uuid(), intoRev: z.number().int().min(1) })).mutation(async ({ ctx, input }) => {
    const { user } = ctx; await sell(user); const { register } = await openSession(user, input.sessionId); if (input.into === input.uuid) throw refuse('اختر طلبًا آخر');
    return db.transaction(async (tx) => {
      const { rows: [target] } = await tx.execute(sql`SELECT o.* FROM pos_orders o JOIN pos_sessions s ON s.id = o.session_id JOIN pos_registers r ON r.id = s.register_id WHERE o.uuid = ${input.into} AND o.org_id = ${user.orgId} AND o.state = 'held' AND o.rev = ${input.intoRev} AND r.warehouse_id = ${register.warehouseId} FOR UPDATE OF o`); if (!target) throw refuse(CHANGED, 'CONFLICT');
      if (input.rev) { const { rows } = await tx.execute(sql`DELETE FROM pos_orders WHERE uuid = ${input.uuid} AND org_id = ${user.orgId} AND state = 'held' AND rev = ${input.rev} RETURNING uuid`); if (!rows.length) throw refuse(CHANGED, 'CONFLICT'); }
      const cart = heldOf(target).cart; const lines = [...cart.lines]; for (const l of input.lines.filter((one) => !one.free)) { const i = lines.findIndex((x) => x.productId === l.productId && x.price === l.price && x.discount === l.discount && !!x.own === !!l.own && (x.note ?? '') === (l.note ?? '')); if (i < 0) lines.push(l); else lines[i] = { ...lines[i], quantity: Math.round((lines[i].quantity + l.quantity) * 1000) / 1000 }; } const guests = (cart.extra?.guests ?? 0) + input.extra.guests;
      await tx.execute(sql`UPDATE pos_tickets SET order_uuid = ${input.into} WHERE order_uuid = ${input.uuid} AND org_id = ${user.orgId}`); const { rows: [done] } = await tx.execute(sql`UPDATE pos_orders SET cart = ${JSON.stringify({ ...cart, lines, extra: { ...cart.extra, guests } })}::jsonb, total = ${posTotals(lines).total}, rev = rev + 1, at = now() WHERE uuid = ${input.into} RETURNING *`); return heldOf(done);
    });
  }),
  /** Its own, and those of the branch's other registers that share theirs too. */
  held: protectedProcedure.input(z.object({ sessionId: id })).query(async ({ ctx, input }) => {
    const { register } = await openSession(ctx.user, input.sessionId); const share = register.settings.shareOrders ? sql`OR (s.closed_at IS NULL AND r.warehouse_id = ${register.warehouseId} AND r.settings ->> 'shareOrders' = 'true')` : sql``;
    const { rows } = await db.execute(sql`SELECT o.*, r.name AS register_name FROM pos_orders o JOIN pos_sessions s ON s.id = o.session_id JOIN pos_registers r ON r.id = s.register_id WHERE o.org_id = ${ctx.user.orgId} AND o.state = 'held' AND (o.session_id = ${input.sessionId} ${share}) ORDER BY o.at`); return rows.map((row) => ({ ...heldOf(row), from: n(row.session_id) === input.sessionId ? '' : String(row.register_name) }));
  }),
  /** How long until this session is closed by itself; null when it will not be. */
  closing: protectedProcedure.input(z.object({ sessionId: id })).query(async ({ ctx, input }) => {
    const { register } = await openSession(ctx.user, input.sessionId); const next = closingOf(register); const s = register.settings; if (!next || (s.autoCloseMode === 'safe' && !s.noCounting)) return null;
    const { rows: [session] } = await db.execute(sql`SELECT opened_at FROM pos_sessions WHERE id = ${input.sessionId}`); return new Date(session.opened_at as string) < next.for ? { seconds: Math.max(0, Math.round((next.at.getTime() - Date.now()) / 1000)) } : null;
  }),
  postpone: protectedProcedure.input(z.object({ sessionId: id, /** null: not today. */ minutes: z.union([z.literal(60), z.literal(120)]).nullable() })).mutation(async ({ ctx, input }) => { await sell(ctx.user); const { register } = await openSession(ctx.user, input.sessionId); await postponeClosing(register, input.minutes); return { success: true }; }),
  cancelHeld: protectedProcedure.input(z.object({ uuid: z.uuid() })).mutation(async ({ ctx, input }) => {
    await sell(ctx.user); const { rows: [row] } = await db.execute(sql`SELECT r.* FROM pos_orders o JOIN pos_sessions s ON s.id = o.session_id JOIN pos_registers r ON r.id = s.register_id WHERE o.uuid = ${input.uuid} AND o.org_id = ${ctx.user.orgId} AND o.state = 'held'`); if (!row) return { ticket: null }; const register = registerOf(row); if (!(await worksIn(ctx.user, register.warehouseId))) throw refuse('هذا الفرع خارج صلاحياتك');
    return db.transaction(async (tx) => { const ticket = await sendToKitchen(tx as unknown as typeof db, register, input.uuid, true); await tx.execute(sql`UPDATE pos_orders SET state = 'cancelled', at = now() WHERE uuid = ${input.uuid} AND state = 'held'`); return { ticket }; });
  }),

  /** A branch's tables, each with the order on it and how far the kitchen is. */
  tables: protectedProcedure.input(z.object({ warehouseId: id })).query(async ({ ctx, input }) => {
    if (!(await worksIn(ctx.user, input.warehouseId))) throw refuse('هذا الفرع خارج صلاحياتك');
    const { rows } = await db.execute(sql`SELECT t.id AS table_key, t.area, t.name AS table_name, t.seats, o.*, (SELECT count(*) FROM pos_tickets k WHERE k.order_uuid = o.uuid AND k.state = 'new')::int AS cooking, (SELECT count(*) FROM pos_tickets k WHERE k.order_uuid = o.uuid AND k.state = 'ready')::int AS ready FROM pos_tables t LEFT JOIN pos_orders o ON o.table_id = t.id AND o.state IN ('held', 'paying') WHERE t.org_id = ${ctx.user.orgId} AND t.warehouse_id = ${input.warehouseId} ORDER BY t.sort, t.id`);
    return rows.map((row) => ({ id: n(row.table_key), area: String(row.area), name: String(row.table_name), seats: n(row.seats), paying: row.state === 'paying', cooking: n(row.cooking), ready: n(row.ready), order: row.uuid ? heldOf(row) : null }));
  }),
  saveTables: protectedProcedure.input(z.object({ warehouseId: id, tables: z.array(z.object({ id: id.optional(), area: z.string().trim().max(50), name: z.string().trim().min(1, 'أدخل رقم الطاولة أو اسمها').max(50), seats: z.number().int().min(1).max(100) })).max(500) })).mutation(async ({ ctx, input }) => {
    const { orgId } = ctx.user; const { rows: [branch] } = await db.execute(sql`SELECT id FROM warehouses WHERE id = ${input.warehouseId} AND org_id = ${orgId}`); if (!branch) throw refuse('الفرع غير موجود'); if (new Set(input.tables.map((one) => `${one.area}/${one.name}`)).size !== input.tables.length) throw refuse('توجد طاولة مكررة في القسم نفسه');
    await db.transaction(async (tx) => {
      const kept = input.tables.flatMap((one) => (one.id ? [one.id] : [])); const gone = sql`org_id = ${orgId} AND warehouse_id = ${input.warehouseId} ${kept.length ? sql`AND id NOT IN (${sql.join(kept.map((one) => sql`${one}`), sql`, `)})` : sql``}`;
      const { rows: [used] } = await tx.execute(sql`SELECT name FROM pos_tables WHERE ${gone} AND id IN (SELECT table_id FROM pos_orders WHERE state IN ('held', 'paying') AND table_id IS NOT NULL)`); if (used) throw refuse(`على الطاولة ${used.name} طلب مفتوح`, 'CONFLICT'); await tx.execute(sql`DELETE FROM pos_tables WHERE ${gone}`);
      for (const [sort, one] of input.tables.entries()) await tx.execute(one.id ? sql`UPDATE pos_tables SET area = ${one.area}, name = ${one.name}, seats = ${one.seats}, sort = ${sort} WHERE id = ${one.id} AND org_id = ${orgId} AND warehouse_id = ${input.warehouseId}` : sql`INSERT INTO pos_tables (org_id, warehouse_id, area, name, seats, sort) VALUES (${orgId}, ${input.warehouseId}, ${one.area}, ${one.name}, ${one.seats}, ${sort})`);
    }); return { success: true };
  }),
  /** The kitchen's screen: what is to be made, or what went out in the last hours. */
  tickets: protectedProcedure.input(z.object({ warehouseId: id, done: z.boolean().default(false) })).query(async ({ ctx, input }) => {
    if (!(await worksIn(ctx.user, input.warehouseId))) throw refuse('هذا الفرع خارج صلاحياتك'); const { rows } = await db.execute(sql`SELECT * FROM pos_tickets WHERE NOT hidden AND org_id = ${ctx.user.orgId} AND warehouse_id = ${input.warehouseId} AND ${input.done ? sql`state = 'done' AND changed_at > now() - interval '6 hours' ORDER BY changed_at DESC LIMIT 60` : sql`state <> 'done' AND at > now() - interval '24 hours' ORDER BY at LIMIT 300`}`);
    return rows.map((row) => ({ id: n(row.id), number: n(row.number), title: String(row.title), note: String(row.note), lines: row.lines as TicketLine[], state: String(row.state) as 'new' | 'ready' | 'done', at: new Date(row.at as string) }));
  }),
  moveTicket: protectedProcedure.input(z.object({ id, state: z.enum(['new', 'ready', 'done']) })).mutation(async ({ ctx, input }) => {
    const { rows: [row] } = await db.execute(sql`SELECT warehouse_id FROM pos_tickets WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`); if (!row) throw refuse('التذكرة غير موجودة', 'NOT_FOUND'); if (!(await worksIn(ctx.user, n(row.warehouse_id)))) throw refuse('هذا الفرع خارج صلاحياتك'); await db.execute(sql`UPDATE pos_tickets SET state = ${input.state}, changed_at = now() WHERE id = ${input.id}`); return { success: true };
  }),

  pay: protectedProcedure.input(order.extend({ payments: z.record(z.string().max(50), z.number().positive()), kitchen: z.boolean().default(false), /** Sold while the till had no connection: when, and the number on its receipt. */ late: z.object({ at: z.coerce.date(), receipt: z.string().max(30), cashier: z.string().max(100).default(''), /** The shift it was sold in, when the till kept it. */ sessionId: id.optional() }).optional() })).mutation(({ ctx, input }) => once(input.uuid, async () => {
    const { late } = input; if (late && (late.at.getTime() > Date.now() + 10 * 60_000 || late.at.getTime() < Date.now() - 30 * 86_400_000)) throw refuse('وقت البيع المسجل على الجهاز غير صحيح'); if (late && (input.payments.ACCOUNT || input.extra.coupon || input.extra.points)) throw refuse('البيع الآجل والكوبونات والنقاط تحتاج إلى اتصال');
    const day = dayHere(late?.at); const tableId = late ? null : input.tableId; const { register } = await openSession(ctx.user, input.sessionId); await branchTable(ctx.user, tableId, register.warehouseId); const totals = posTotals(input.lines); const paid = Math.round(Object.values(input.payments).reduce((sum, value) => sum + value, 0) * 100) / 100; if (Math.abs(paid - totals.total) > 0.011) throw refuse('المبلغ المدفوع لا يساوي إجمالي الفاتورة');
    const { rows: known } = await db.execute(sql`SELECT code FROM payment_methods WHERE org_id = ${ctx.user.orgId} AND is_active`); if (Object.keys(input.payments).some((code) => !known.some((one) => one.code === code))) throw refuse('طريقة الدفع غير مفعّلة');
    const account = input.payments.ACCOUNT ?? 0; if (account && !input.customerId) throw refuse('اختر العميل للبيع الآجل'); const { rows: [customer] } = input.customerId ? await db.execute(sql`SELECT name, tax_number FROM customers WHERE id = ${input.customerId} AND org_id = ${ctx.user.orgId}`) : { rows: [] }; if (input.customerId && !customer) throw refuse('العميل غير موجود');
    const create = async () => (await sales(ctx)).salesInvoices.create({
      invoiceNumber: '', draftNumber: input.uuid, invoiceType: 'sale', invoiceDate: day, customerId: input.customerId ?? undefined, customerName: customer ? String(customer.name) : 'عميل نقدي', customerTaxNumber: customer?.tax_number ? String(customer.tax_number) : undefined, warehouseId: register.warehouseId, journalId: register.journalId, couponCode: input.extra.coupon || undefined, redeemPoints: input.extra.points || undefined, notes: [input.extra.note, late && `بيع دون اتصال ${late.at.toLocaleString('en-GB')}، إيصال ${late.receipt}${late.cashier ? `، ${late.cashier}` : ''}${late.sessionId && late.sessionId !== input.sessionId ? `، تسوية من الوردية ${late.sessionId} المغلقة` : ''}`].filter(Boolean).join('\n') || undefined,
      subtotal: totals.subtotal.toFixed(2), discountAmount: totals.discount.toFixed(2), taxAmount: totals.tax.toFixed(2), total: totals.total.toFixed(2), paidAmount: (totals.total - account).toFixed(2), remainingAmount: account.toFixed(2), paymentMethod: account >= totals.total && account > 0 ? 'credit' : 'cash', paymentBreakdown: input.payments, status: account ? 'confirmed' : 'paid',
      items: invoiceLines(input.lines).map((l, sortOrder) => ({ productId: l.productId, productCode: l.code, productName: l.name, unit: l.unit, quantity: String(l.quantity), unitPrice: String(l.price), discountPercent: String(l.discount), discountAmount: (l.quantity * l.price * l.discount / 100).toFixed(4), isFree: l.free || undefined, total: '0', sortOrder })),
    }); const saved = await saveOrder(ctx.user, { ...input, tableId, lateDay: late && day, total: totals.total, cart: cartOf(input) }, () => (late ? asLateSale(create) : create()));
    void mailByAmount(register, input.sessionId).catch((error) => console.error('[pos] report:', error));
    // The sale stands even when the kitchen could not be told.
    const ticket = late ? null : await db.transaction(async (tx) => { await orderNumber(tx as unknown as Db, register, input.uuid); return input.kitchen ? sendToKitchen(tx as unknown as Db, register, input.uuid) : null; }).catch((error) => { console.error('[pos] kitchen:', error); return null; });
    // A receipt the printer prints in its own letters comes back with the sale: the till prints it at once, with no second question.
    const receipt = register.settings.receiptMode === 'text' ? await (async () => { const ref = { kind: 'sale' as const, id: saved.id, receipt: true }; const found = await findDocument(ctx.user.orgId, ref); return found ? receiptText(ctx.user.orgId, ctx.user, ref, found) : null; })().catch((error) => { console.error('[pos] receipt:', error); return null; }) : null;
    return { ...saved, ticket, receipt };
  })),

  returnable: protectedProcedure.input(z.object({ invoiceId: id })).query(({ ctx, input }) => returnable(ctx.user, input.invoiceId)),
  refund: protectedProcedure.input(z.object({ uuid: z.uuid(), sessionId: id, invoiceId: id, lines: z.array(z.object({ id, quantity: z.number().positive() })).min(1, 'اختر الأصناف المرتجعة'), reason: z.string().trim().min(1, 'أدخل سبب الإرجاع').max(500), method: z.string().max(50) })).mutation(({ ctx, input }) => once(input.uuid, async () => {
    const { register } = await openSession(ctx.user, input.sessionId); if (!register.returnJournalId) throw refuse('اختر دفتر المردودات لنقطة البيع من التهيئة'); const left = await returnable(ctx.user, input.invoiceId);
    const lines = input.lines.map((asked) => { const one = left.find((x) => x.id === asked.id); if (!one || asked.quantity > one.quantity + 1e-6) throw refuse('الكمية المرتجعة أكبر من المتبقي في الفاتورة'); return { ...one, quantity: asked.quantity }; }); if (new Set(lines.map((one) => one.id)).size !== lines.length) throw refuse('الصنف مكرر'); if (lines[0].warehouseId !== register.warehouseId) throw refuse('الفاتورة من فرع آخر'); const totals = posTotals(lines); if (!lines[0].customerId && input.method === 'ACCOUNT') throw refuse('لا يوجد عميل على الفاتورة');
    const { rows: [original] } = await db.execute(sql`SELECT customer_name, customer_tax_number FROM sales_invoices WHERE id = ${input.invoiceId}`);
    return saveOrder(ctx.user, { uuid: input.uuid, sessionId: input.sessionId, total: -totals.total, cart: {} }, async () => (await sales(ctx)).salesInvoices.create({
      invoiceNumber: '', draftNumber: input.uuid, invoiceType: 'return', invoiceDate: dayHere(), sourceDocumentId: input.invoiceId, notes: input.reason, customerId: lines[0].customerId ?? undefined, customerName: String(original.customer_name ?? 'عميل نقدي'), customerTaxNumber: original.customer_tax_number ? String(original.customer_tax_number) : undefined, warehouseId: register.warehouseId, journalId: register.returnJournalId!, subtotal: totals.subtotal.toFixed(2), discountAmount: totals.discount.toFixed(2), taxAmount: totals.tax.toFixed(2), total: totals.total.toFixed(2), paidAmount: totals.total.toFixed(2), paymentMethod: input.method === 'ACCOUNT' ? 'credit' : 'cash', paymentBreakdown: { [input.method]: totals.total }, status: 'paid',
      items: lines.map((l, sortOrder) => ({ productId: l.productId, taxId: l.taxId, productCode: l.code, productName: l.name, unit: l.unit, quantity: String(l.quantity), unitPrice: String(l.price), discountPercent: String(l.discount), discountAmount: (l.quantity * l.price * l.discount / 100).toFixed(4), total: '0', sortOrder })),
    }));
  })),

  orders: protectedProcedure.input(z.object({ registerId: id.optional(), sessionId: id.optional(), from: day.optional(), to: day.optional(), state: z.enum(['paid', 'held', 'cancelled']).optional(), search: z.string().max(100).default(''), /** What a scan found: these alone, whatever the other filters. */ invoiceIds: z.array(id).max(50).optional() })).query(async ({ ctx, input }) => {
    const { branches } = await rightsOf(ctx.user); const like = `%${input.search.trim().replace(/[%_\\]/g, '\\$&')}%`;
    const { rows } = await db.execute(sql`SELECT o.uuid, o.state, o.total, o.order_type, o.internal_note, o.at, o.session_id, o.name AS held_name, r.name AS register, u.name AS cashier, i.id AS invoice_id, i.invoice_number, i.invoice_type, i.customer_name, i.total AS invoice_total, i.payment_breakdown FROM pos_orders o JOIN pos_sessions s ON s.id = o.session_id JOIN pos_registers r ON r.id = s.register_id LEFT JOIN users u ON u.id = o.user_id LEFT JOIN sales_invoices i ON i.id = o.invoice_id
      WHERE o.org_id = ${ctx.user.orgId} AND o.state <> 'paying' ${input.invoiceIds?.length ? sql`AND o.invoice_id IN (${sql.join(input.invoiceIds.map((x) => sql`${x}`), sql`, `)})` : sql``} ${branches.length ? sql`AND r.warehouse_id IN (${sql.join(branches.map((b) => sql`${b}`), sql`, `)})` : sql``} ${input.invoiceIds?.length ? sql`` : sql`${input.registerId ? sql`AND r.id = ${input.registerId}` : sql``} ${input.sessionId ? sql`AND s.id = ${input.sessionId}` : sql``} ${input.from ? sql`AND o.day >= ${input.from}::date` : sql``} ${input.to ? sql`AND o.day <= ${input.to}::date` : sql``} ${input.state ? sql`AND o.state = ${input.state}` : sql``}`} ${!input.invoiceIds?.length && input.search.trim() ? sql`AND (i.invoice_number ILIKE ${like} OR i.customer_name ILIKE ${like} OR o.name ILIKE ${like})` : sql``} ORDER BY o.at DESC LIMIT 500`);
    return rows.map((o) => ({ uuid: String(o.uuid), state: String(o.state) as 'paid' | 'held' | 'cancelled', invoiceId: o.invoice_id ? n(o.invoice_id) : null, number: String(o.invoice_number ?? o.held_name ?? ''), isReturn: o.invoice_type === 'return', customer: String(o.customer_name ?? ''), register: String(o.register), cashier: String(o.cashier ?? ''), sessionId: n(o.session_id), orderType: String(o.order_type), note: String(o.internal_note), at: new Date(o.at as string), total: o.invoice_total === null ? n(o.total) : n(o.invoice_total) * (o.invoice_type === 'return' ? -1 : 1), methods: Object.keys((o.payment_breakdown ?? {}) as object) }));
  }),
  /** The organization's ready notes and the banknotes and coins its drawers are counted by. */
  lists: protectedProcedure.query(async ({ ctx }) => {
    const { rows: [row] } = await db.execute(sql`SELECT notes, denominations FROM pos_lists WHERE org_id = ${ctx.user.orgId}`);
    const notes = Array.isArray(row?.notes) ? (row.notes as unknown[]).map(String) : USUAL_NOTES;
    const denominations = Array.isArray(row?.denominations) ? (row.denominations as unknown[]).map(Number).filter((v) => v > 0) : USUAL_DENOMINATIONS;
    return { notes, denominations: [...denominations].sort((a, b) => a - b) };
  }),
  saveLists: protectedProcedure.input(z.object({
    notes: z.array(z.string().trim().min(1, 'اكتب نص الملاحظة').max(100)).max(100).optional(),
    denominations: z.array(z.number().positive('الفئة أكبر من صفر').max(1_000_000)).max(50).optional(),
  })).mutation(async ({ ctx, input }) => {
    if (input.notes && new Set(input.notes).size !== input.notes.length) throw refuse('توجد ملاحظة مكررة');
    const values = input.denominations?.map((v) => Math.round(v * 100) / 100); if (values && new Set(values).size !== values.length) throw refuse('توجد فئة مكررة');
    const notes = input.notes ? JSON.stringify(input.notes) : null; const cash = values ? JSON.stringify(values) : null;
    await db.execute(sql`INSERT INTO pos_lists (org_id, notes, denominations) VALUES (${ctx.user.orgId}, ${notes}::jsonb, ${cash}::jsonb)
      ON CONFLICT (org_id) DO UPDATE SET notes = COALESCE(${notes}::jsonb, pos_lists.notes), denominations = COALESCE(${cash}::jsonb, pos_lists.denominations), updated_at = now()`);
    return { success: true };
  }),
  /** The paid sales a scanned receipt or invoice QR, invoice number or product barcode points to. */
  scan: protectedProcedure.input(z.object({ code: z.string().max(4000) })).query(async ({ ctx, input }) => findByScan(ctx.user.orgId, (await rightsOf(ctx.user)).branches, input.code)),
  sessions: protectedProcedure.input(z.object({ registerId: id.optional(), from: day, to: day })).query(async ({ ctx, input }) => {
    const { branches } = await rightsOf(ctx.user); const { rows } = await db.execute(sql`SELECT s.*, r.name AS register, a.name AS opener, b.name AS closer, e.entry_number FROM pos_sessions s JOIN pos_registers r ON r.id = s.register_id LEFT JOIN users a ON a.id = s.opened_by LEFT JOIN users b ON b.id = s.closed_by LEFT JOIN journal_entries e ON e.id = s.entry_id WHERE s.org_id = ${ctx.user.orgId} ${branches.length ? sql`AND r.warehouse_id IN (${sql.join(branches.map((x) => sql`${x}`), sql`, `)})` : sql``} ${input.registerId ? sql`AND r.id = ${input.registerId}` : sql``} AND s.opened_at >= ${input.from}::date AND s.opened_at < ${input.to}::date + 1 ORDER BY s.opened_at DESC LIMIT 200`);
    const list = []; for (const s of rows) list.push({ id: n(s.id), register: String(s.register), opener: String(s.opener ?? ''), closer: s.closed_at ? String(s.closer ?? 'تلقائي') : '', openedAt: new Date(s.opened_at as string), closedAt: s.closed_at ? new Date(s.closed_at as string) : null, opening: n(s.opening_cash), expected: s.expected_cash === null ? null : n(s.expected_cash), counted: s.counted_cash === null ? null : n(s.counted_cash), note: String(s.note), entryNumber: s.entry_number ? String(s.entry_number) : '', entryError: String(s.entry_error), totals: await totalsOf(ctx.user.orgId, { sessionId: n(s.id) }) }); return list;
  }),
  /** The till's sales summary and sales details. */
  salesReport: protectedProcedure.input(salesReportInput).query(async ({ ctx, input }) => { const register = await findRegister(ctx.user.orgId, input.registerId); if (!(await worksIn(ctx.user, register.warehouseId))) throw refuse('هذا الفرع خارج صلاحياتك'); return salesReport(ctx.user.orgId, register, input); }),
  reportCashiers: protectedProcedure.input(z.object({ registerId: id })).query(async ({ ctx, input }) => { const register = await findRegister(ctx.user.orgId, input.registerId); if (!(await worksIn(ctx.user, register.warehouseId))) throw refuse('هذا الفرع خارج صلاحياتك'); return reportCashiers(register.id, ctx.user.id); }),
  report: protectedProcedure.input(z.object({ registerId: id.optional(), userId: id.optional(), from: day, to: day })).query(async ({ ctx, input }) => reportOf(ctx.user.orgId, { ...input, branches: (await rightsOf(ctx.user)).branches })),
  /** Every product, whether the till shows it, and how many there are in the user's branches. */
  goods: protectedProcedure.query(async ({ ctx }) => {
    const { branches } = await rightsOf(ctx.user); const { rows } = await db.execute(sql`SELECT p.id, p.code, p.barcode, p.name, p.unit, p.picture_at, p.item_type, p.sale_price, p.price_tax_included, p.pos_visible, p.pos_category_id, p.negative_stock, ${posCategory} AS category_id, COALESCE(t.value, 0) AS tax, (SELECT sum(v.quantity + v.unposted_quantity) FROM inventory v WHERE v.product_id = p.id ${branches.length ? sql`AND v.warehouse_id IN (${sql.join(branches.map((b) => sql`${b}`), sql`, `)})` : sql``}) AS stock FROM products p LEFT JOIN tax_definitions t ON t.id = p.tax_id AND t.org_id = p.org_id WHERE p.org_id = ${ctx.user.orgId} AND p.is_active ORDER BY p.name`);
    const { hidden } = await limitsFor(ctx.user);
    return rows.filter((p) => !hidden.has(n(p.id))).map((p) => ({ id: n(p.id), code: String(p.code ?? ''), barcode: String(p.barcode ?? ''), name: String(p.name), image: pictureUrl('product', n(p.id), p.picture_at), unit: String(p.unit ?? ''), price: p.price_tax_included === true ? n(p.sale_price) : n(p.sale_price) * (1 + n(p.tax) / 100), visible: Boolean(p.pos_visible), negative: p.negative_stock as boolean | null, own: p.pos_category_id ? n(p.pos_category_id) : null, categoryId: p.category_id ? n(p.category_id) : null, stock: p.item_type === 'service' ? null : n(p.stock) }));
  }),
  /** One product in every branch. */
  quantities: protectedProcedure.input(z.object({ search: z.string().trim().min(1).max(100) })).query(async ({ ctx, input }) => {
    const like = `%${input.search.replace(/[%_\\]/g, '\\$&')}%`; const { rows } = await db.execute(sql`SELECT p.id, p.name, p.code, w.name AS branch, v.quantity, v.unposted_quantity FROM (SELECT * FROM products WHERE org_id = ${ctx.user.orgId} AND is_active AND item_type <> 'service' AND (name ILIKE ${like} OR code ILIKE ${like} OR barcode = ${input.search}) ORDER BY name LIMIT 20) p LEFT JOIN inventory v ON v.product_id = p.id LEFT JOIN warehouses w ON w.id = v.warehouse_id ORDER BY p.name, w.name`);
    const { hidden } = await limitsFor(ctx.user);
    return rows.filter((row) => !hidden.has(n(row.id))).map((row) => ({ id: n(row.id), name: String(row.name), code: String(row.code ?? ''), branch: String(row.branch ?? ''), posted: n(row.quantity), now: n(row.quantity) + n(row.unposted_quantity) }));
  }),
});
