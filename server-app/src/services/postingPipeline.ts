import { randomUUID } from 'node:crypto';
import { assertAssetsFree } from './fixedAssets.js';
import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import type { DbClient } from './PostingEngine.js';
import { assertNotHeld, isHeld } from './approvals.js';
import { holdText, postingHold, setPostingHold } from './postingHolds.js';
import {
  postPurchaseDocument, postSalesDocument, unpostPurchaseDocument, unpostSalesDocument,
  type PostingUser,
} from './documentPosters.js';
import { COUNT_SOURCE, postCount, unpostCount } from './countPosting.js';
import { postStockVoucher, STOCK_VOUCHER_SOURCE, unpostStockVoucher } from './stockVoucherPosting.js';
import {
  postManualEntry, postPaymentVoucher, postReceiptVoucher, unpostManualEntry, unpostPaymentVoucher, unpostReceiptVoucher,
} from './financialPosting.js';
import { salesPendingSourceType } from './bookLinks.js';
import { assertReceived, awaitsReceipt } from './transferReceipt.js';

/**
 * The posting engine: the only way documents get posted or unposted.
 *
 *   rule  -> how this document type (or its book's exception) posts
 *   check -> state, closed period, branch/center, posted stock
 *   do    -> stock, cost and entries in one transaction (documentPosters.ts)
 *   log   -> success commits with the posting; a refusal is logged on its own
 *
 * Triggers: `manual` (the document's own button), `periodic` (posting center)
 * and `auto` (right after saving, when the rule says so).
 */

/** In the default posting order: what brings stock in comes before what takes it out. */
export const POSTING_KINDS = [
  // Quotations and orders post first: they move nothing, and an invoice made from one waits for it.
  'purchase_quote', 'purchase_order', 'sales_quote', 'sales_order',
  'purchase', 'stock_receipt', 'stock_transfer', 'purchase_return', 'stock_revaluation', 'sale', 'sales_return', 'stock_issue', 'inventory_count',
  'receipt_voucher', 'payment_voucher', 'journal_entry',
] as const;
export type PostingKind = typeof POSTING_KINDS[number];
export const POSTING_MODES = ['auto', 'manual', 'periodic', 'disabled'] as const;
export type PostingMode = typeof POSTING_MODES[number];
export type PostingTable = 'sales' | 'purchase' | 'stock' | 'receipt' | 'payment' | 'entry' | 'count';
export type PostingTrigger = 'manual' | 'periodic' | 'auto';
export type PostingRule = { mode: PostingMode; allowUnpost: boolean };

export const KIND_TABLE: Record<PostingKind, PostingTable> = {
  purchase_quote: 'purchase', purchase_order: 'purchase', sales_quote: 'sales', sales_order: 'sales',
  purchase: 'purchase', purchase_return: 'purchase', sale: 'sales', sales_return: 'sales',
  stock_receipt: 'stock', stock_issue: 'stock', stock_transfer: 'stock', stock_revaluation: 'stock',
  receipt_voucher: 'receipt', payment_voucher: 'payment', journal_entry: 'entry',
  inventory_count: 'count',
};

/** Without a saved rule: invoices wait, everything else keeps taking effect when saved. */
const defaultMode = (kind: PostingKind): PostingMode => (['sales', 'purchase'].includes(KIND_TABLE[kind]) ? 'manual' : 'auto');

/** The books whose documents belong to each kind. */
export const KIND_BOOK_TYPES: Record<PostingKind, string[]> = {
  purchase_quote: ['purchase_quote'],
  purchase_order: ['purchase_order'],
  sales_quote: ['sales_quote'],
  sales_order: ['sales_order'],
  purchase: ['purchase_invoice'],
  purchase_return: ['purchase_return'],
  sale: ['sales_invoice', 'debit_note'],
  sales_return: ['sales_return', 'credit_note'],
  stock_receipt: ['stock_receipt_items', 'stock_receipt'],
  stock_issue: ['stock_issue_items', 'stock_issue'],
  stock_transfer: ['stock_transfer'],
  stock_revaluation: ['inventory_revaluation'],
  receipt_voucher: ['receipt_voucher'],
  payment_voucher: ['payment_voucher'],
  journal_entry: ['journal_entry', 'opening_entry'],
  inventory_count: ['inventory_count'],
};

export function rowsOf(result: unknown): Array<Record<string, unknown>> {
  const value = result as { rows?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>;
  return Array.isArray(value) ? value : (value.rows ?? []);
}

/** null = this document type does not post (orders, quotes...). */
export function postingKind(table: PostingTable, invoiceType: string | null): PostingKind | null {
  if (table === 'stock') return `stock_${invoiceType}` as PostingKind;
  if (table === 'receipt') return 'receipt_voucher';
  if (table === 'payment') return 'payment_voucher';
  if (table === 'entry') return 'journal_entry';
  if (table === 'count') return 'inventory_count';
  if (table === 'purchase') {
    if ((invoiceType ?? 'invoice') === 'invoice') return 'purchase';
    if (invoiceType === 'order') return 'purchase_order';
    if (invoiceType === 'quote') return 'purchase_quote';
    return invoiceType === 'return' ? 'purchase_return' : null;
  }
  if (invoiceType === 'quote') return 'sales_quote';
  if (invoiceType === 'order') return 'sales_order';
  if (invoiceType === 'sale' || invoiceType === 'debit_note') return 'sale';
  return invoiceType === 'return' || invoiceType === 'credit_note' ? 'sales_return' : null;
}

export async function postingRules(orgId: number, client: DbClient = db): Promise<Record<PostingKind, PostingRule>> {
  const rows = rowsOf(await client.execute(sql`
    SELECT doc_kind, mode, allow_unpost FROM posting_rules WHERE org_id = ${orgId}
  `));
  const saved = new Map(rows.map((row) => [String(row.doc_kind), row]));
  return Object.fromEntries(POSTING_KINDS.map((kind) => {
    const row = saved.get(kind);
    return [kind, {
      mode: (row ? String(row.mode) : defaultMode(kind)) as PostingMode,
      allowUnpost: row ? row.allow_unpost === true : true,
    }];
  })) as Record<PostingKind, PostingRule>;
}

export async function postingSettings(orgId: number, client: DbClient = db) {
  const [row] = rowsOf(await client.execute(sql`
    SELECT to_char(closed_until, 'YYYY-MM-DD') AS closed_until, require_posted_stock, fx_account_id, retained_account_id,
      to_char(fiscal_from, 'YYYY-MM-DD') AS fiscal_from, array_to_string(fiscal_ends, ',') AS fiscal_ends
    FROM posting_settings WHERE org_id = ${orgId}
  `));
  return {
    closedUntil: row?.closed_until ? String(row.closed_until) : null,
    requirePostedStock: row?.require_posted_stock === true,
    fxAccountId: row?.fx_account_id ? Number(row.fx_account_id) : null,
    retainedAccountId: row?.retained_account_id ? Number(row.retained_account_id) : null,
    fiscalFrom: row?.fiscal_from ? String(row.fiscal_from) : null,
    fiscalEnds: String(row?.fiscal_ends ?? '').split(',').filter(Boolean),
  };
}

async function isBranchServer(client: DbClient = db): Promise<boolean> {
  const [node] = rowsOf(await client.execute(sql`SELECT role FROM sync_node WHERE id = 1`));
  return node?.role === 'branch';
}

type DocumentState = {
  id: number;
  number: string;
  day: string;
  status: string;
  isPosted: boolean;
  hasLines: boolean;
  invoiceType: string | null;
  kind: PostingKind | null;
  rule: PostingRule;
};

async function loadDocument(
  client: DbClient, orgId: number, table: PostingTable, id: number, lock = false,
): Promise<DocumentState | null> {
  const voucher = (name: 'receipt_vouchers' | 'payment_vouchers') => sql`
      SELECT d.id, d.voucher_number AS number, NULL AS invoice_type, d.status, d.is_posted,
             to_char(d.voucher_date, 'YYYY-MM-DD') AS day, j.posting_rule_mode, j.allow_unpost, true AS has_lines
      FROM ${sql.identifier(name)} d LEFT JOIN document_journals j ON j.id = d.journal_id AND j.org_id = d.org_id
      WHERE d.id = ${id} AND d.org_id = ${orgId}`;
  // Stock vouchers and entries generated by posting a document belong to that document.
  const source = {
    receipt: voucher('receipt_vouchers'),
    payment: voucher('payment_vouchers'),
    count: sql`
      SELECT d.id, d.count_number AS number, NULL AS invoice_type, d.status::text AS status, d.is_posted,
             to_char(d.created_at, 'YYYY-MM-DD') AS day, j.posting_rule_mode, j.allow_unpost,
             EXISTS (SELECT 1 FROM inventory_count_items i WHERE i.count_id = d.id) AS has_lines
      FROM inventory_counts d LEFT JOIN document_journals j ON j.id = d.journal_id AND j.org_id = d.org_id
      WHERE d.id = ${id} AND d.org_id = ${orgId}`,
    entry: sql`
      SELECT d.id, d.entry_number AS number, NULL AS invoice_type, d.status::text AS status, d.status::text = 'posted' AS is_posted,
             to_char(d.entry_date, 'YYYY-MM-DD') AS day, j.posting_rule_mode, j.allow_unpost,
             EXISTS (SELECT 1 FROM journal_entry_lines i WHERE i.entry_id = d.id) AS has_lines
      FROM journal_entries d LEFT JOIN document_journals j ON j.id = d.journal_id AND j.org_id = d.org_id
      WHERE d.id = ${id} AND d.org_id = ${orgId} AND d.entry_type = 'manual'`,
    sales: sql`
      SELECT d.id, d.invoice_number AS number, d.invoice_type::text AS invoice_type, d.status::text AS status, d.is_posted,
             to_char(d.invoice_date, 'YYYY-MM-DD') AS day, j.posting_rule_mode, j.allow_unpost,
             EXISTS (SELECT 1 FROM sales_invoice_items i WHERE i.invoice_id = d.id) AS has_lines
      FROM sales_invoices d LEFT JOIN document_journals j ON j.id = d.journal_id AND j.org_id = d.org_id
      WHERE d.id = ${id} AND d.org_id = ${orgId}`,
    purchase: sql`
      SELECT d.id, d.invoice_number AS number, d.invoice_type AS invoice_type, d.status::text AS status, d.is_posted,
             to_char(d.invoice_date, 'YYYY-MM-DD') AS day, j.posting_rule_mode, j.allow_unpost,
             EXISTS (SELECT 1 FROM purchase_invoice_items i WHERE i.invoice_id = d.id) AS has_lines
      FROM purchase_invoices d LEFT JOIN document_journals j ON j.id = d.journal_id AND j.org_id = d.org_id
      WHERE d.id = ${id} AND d.org_id = ${orgId}`,
    stock: sql`
      SELECT d.id, d.voucher_number AS number, d.type::text AS invoice_type, d.status, d.is_posted,
             to_char(d.voucher_date, 'YYYY-MM-DD') AS day, j.posting_rule_mode, j.allow_unpost,
             EXISTS (SELECT 1 FROM stock_voucher_items i WHERE i.voucher_id = d.id) AS has_lines
      FROM stock_vouchers d LEFT JOIN document_journals j ON j.id = d.source_journal_id AND j.org_id = d.org_id
      WHERE d.id = ${id} AND d.org_id = ${orgId} AND d.source_doc_id IS NULL`,
  }[table];
  const [row] = rowsOf(await client.execute(sql`${source} ${lock ? sql`FOR UPDATE OF d` : sql``}`));
  if (!row) return null;
  const invoiceType = row.invoice_type ? String(row.invoice_type) : null;
  const kind = postingKind(table, invoiceType);
  const typeRule = kind ? (await postingRules(orgId, client))[kind] : { mode: 'disabled' as const, allowUnpost: true };
  return {
    id: Number(row.id),
    number: String(row.number ?? ''),
    day: String(row.day),
    status: String(row.status),
    isPosted: row.is_posted === true,
    hasLines: row.has_lines === true,
    invoiceType,
    kind,
    rule: {
      mode: (row.posting_rule_mode ?? typeRule.mode) as PostingMode,
      allowUnpost: typeRule.allowUnpost && row.allow_unpost !== false,
    },
  };
}

/** Nothing is saved, changed, posted or unposted on a closed day. */
export async function assertOpenDays(client: DbClient, orgId: number, ...dates: Array<string | Date | null | undefined>) {
  const { closedUntil } = await postingSettings(orgId, client);
  if (!closedUntil) return;
  for (const date of dates) {
    const day = date && (typeof date === 'string' ? date : date.toISOString()).slice(0, 10);
    if (day && day <= closedUntil) throw new Error(`الفترة مقفولة حتى ${closedUntil}، وتاريخ المستند ${day}`);
  }
}

export async function assertCenter(client: DbClient) {
  if (await isBranchServer(client)) throw new Error('هذا الجهاز سيرفر فرع: الترحيل وفك الترحيل يتمان في المركز الرئيسي فقط');
}

async function assertPostedStock(client: DbClient, orgId: number, table: PostingTable, doc: DocumentState) {
  if (table === 'receipt' || table === 'payment' || table === 'entry') return; // no stock
  if (!(await postingSettings(orgId, client)).requirePostedStock) return;
  const sourceType = table === 'sales' ? salesPendingSourceType(doc.invoiceType)
    : table === 'stock' ? STOCK_VOUCHER_SOURCE : table === 'count' ? COUNT_SOURCE : 'purchase_invoice';
  const [short] = rowsOf(await client.execute(sql`
    SELECT p.name, -m.quantity AS needed, COALESCE(i.quantity - i.unposted_quantity, 0) AS available
    FROM pending_stock_movements m
    JOIN products p ON p.id = m.product_id
    LEFT JOIN inventory i ON i.org_id = m.org_id AND i.product_id = m.product_id
      AND i.warehouse_id IS NOT DISTINCT FROM m.warehouse_id
    WHERE m.org_id = ${orgId} AND m.source_doc_type = ${sourceType} AND m.source_doc_id = ${doc.id}
      AND m.status = 'unposted' AND m.quantity < 0
      AND COALESCE(i.quantity - i.unposted_quantity, 0) < -m.quantity - 0.0001
    ORDER BY m.id LIMIT 1
  `));
  if (short) {
    throw new Error(`الرصيد المرحّل من الصنف "${short.name}" هو ${Number(short.available)} والمطلوب ${Number(short.needed)}. رحّل توريده الأول`);
  }
}

/**
 * A purchase document made «بناءً على» a purchase quotation, order or invoice posts after it: an invoice from an order
 * waits for the order. A number that names no such document (typed freely) holds nothing.
 */
const SOURCE_TYPES: Record<string, [string, string]> = {
  purchase_quote: ['quote', 'عرض السعر'], purchase_order: ['order', 'أمر الشراء'], purchase_invoice: ['invoice', 'فاتورة المشتريات'],
};
/** The same in sales: a sale from a quotation or an order, a return or note from a sale. */
const SALES_SOURCE_TYPES: Record<string, [string, string]> = {
  quote: ['quote', 'عرض السعر'], order: ['order', 'أمر البيع'], sale: ['sale', 'فاتورة المبيعات'],
};
async function assertSalesSourcePosted(client: DbClient, orgId: number, id: number) {
  const [doc] = rowsOf(await client.execute(sql`
    SELECT based_on_type, based_on_number FROM sales_invoices WHERE id = ${id} AND org_id = ${orgId}`));
  const source = SALES_SOURCE_TYPES[String(doc?.based_on_type ?? '')];
  const number = String(doc?.based_on_number ?? '').trim();
  if (!source || !number) return;
  const [found] = rowsOf(await client.execute(sql`
    SELECT is_posted FROM sales_invoices
    WHERE org_id = ${orgId} AND COALESCE(invoice_type, 'sale') = ${source[0]} AND invoice_number = ${number} AND status <> 'cancelled'
    ORDER BY id DESC LIMIT 1`));
  if (found && found.is_posted !== true) throw new Error(`رحّل ${source[1]} ${number} أولًا: هذا المستند مبني عليه`);
}
async function assertNoPostedSalesFollower(client: DbClient, orgId: number, doc: { number: string; invoiceType: string | null }) {
  const type = Object.entries(SALES_SOURCE_TYPES).find(([, [invoiceType]]) => invoiceType === (doc.invoiceType ?? 'sale'))?.[0];
  if (!type) return;
  const [follower] = rowsOf(await client.execute(sql`
    SELECT invoice_number FROM sales_invoices
    WHERE org_id = ${orgId} AND is_posted AND based_on_type = ${type} AND based_on_number = ${doc.number}
    ORDER BY id LIMIT 1`));
  if (follower) throw new Error(`فك ترحيل ${follower.invoice_number} أولًا: هو مبني على هذا المستند`);
}

async function assertSourcePosted(client: DbClient, orgId: number, id: number) {
  const [doc] = rowsOf(await client.execute(sql`
    SELECT based_on_type, based_on_number FROM purchase_invoices WHERE id = ${id} AND org_id = ${orgId}`));
  const source = SOURCE_TYPES[String(doc?.based_on_type ?? '')];
  const number = String(doc?.based_on_number ?? '').trim();
  if (!source || !number) return;
  const [found] = rowsOf(await client.execute(sql`
    SELECT is_posted FROM purchase_invoices
    WHERE org_id = ${orgId} AND COALESCE(invoice_type, 'invoice') = ${source[0]} AND invoice_number = ${number} AND status <> 'cancelled'
    ORDER BY id DESC LIMIT 1`));
  if (found && found.is_posted !== true) throw new Error(`رحّل ${source[1]} ${number} أولًا: هذا المستند مبني عليه`);
}

/** The other way: a quotation, order or invoice a posted document was made from stays posted until that one is unposted. */
async function assertNoPostedFollower(client: DbClient, orgId: number, doc: { number: string; invoiceType: string | null }) {
  const type = Object.entries(SOURCE_TYPES).find(([, [invoiceType]]) => invoiceType === (doc.invoiceType ?? 'invoice'))?.[0];
  if (!type) return;
  const [follower] = rowsOf(await client.execute(sql`
    SELECT invoice_number FROM purchase_invoices
    WHERE org_id = ${orgId} AND is_posted AND based_on_type = ${type} AND based_on_number = ${doc.number}
    ORDER BY id LIMIT 1`));
  if (follower) throw new Error(`فك ترحيل ${follower.invoice_number} أولًا: هو مبني على هذا المستند`);
}

async function checkPost(
  client: DbClient, orgId: number, table: PostingTable, id: number, trigger: PostingTrigger, testing = false,
) {
  const doc = await loadDocument(client, orgId, table, id, true);
  if (!doc) throw new Error('المستند غير موجود');
  if (!doc.kind) throw new Error(table === 'purchase'
    ? 'لا يُرحَّل من المشتريات إلا فاتورة المشتريات ومردود المشتريات'
    : 'هذا النوع من مستندات المبيعات لا يُرحَّل');
  if (doc.isPosted) throw new Error('المستند مرحَّل مسبقاً');
  if (doc.status === 'draft') throw new Error('لا يمكن ترحيل مسودة قبل اعتمادها');
  if (doc.status === 'cancelled') throw new Error('لا يمكن ترحيل مستند ملغي');
  if (!doc.hasLines) throw new Error('المستند بلا أي سطر، فلا يوجد ما يُرحَّل');
  if (doc.rule.mode === 'disabled') throw new Error('الترحيل ممنوع لهذا النوع أو الدفتر حسب قواعد الترحيل');
  if (table === 'purchase') await assertSourcePosted(client, orgId, id);
  if (table === 'sales') await assertSalesSourcePosted(client, orgId, id);
  if (doc.rule.mode === 'periodic' && trigger !== 'periodic') {
    throw new Error('هذا النوع يُرحَّل من مركز الترحيل فقط حسب قواعد الترحيل');
  }
  await assertNotHeld(client, orgId, table, id);
  if (table === 'stock') await assertReceived(client, orgId, id);
  const hold = await postingHold(client, orgId, table, id);
  if (hold) throw new Error(`${holdText(hold)}. فُك التعليق أولًا ثم رحّل المستند`);
  await assertCenter(client);
  await assertOpenDays(client, orgId, doc.day);
  // A test tries each document alone, so the purchases before it are not posted yet.
  if (!testing) await assertPostedStock(client, orgId, table, doc);
}

async function checkUnpost(client: DbClient, orgId: number, table: PostingTable, id: number) {
  const doc = await loadDocument(client, orgId, table, id, true);
  if (!doc) throw new Error('المستند غير موجود');
  if (!doc.isPosted) throw new Error('المستند ليس مرحَّلاً');
  if (!doc.rule.allowUnpost) throw new Error('فك الترحيل ممنوع لهذا النوع أو الدفتر حسب قواعد الترحيل');
  if (table === 'purchase') await assertNoPostedFollower(client, orgId, doc);
  if (table === 'sales') await assertNoPostedSalesFollower(client, orgId, doc);
  if (table === 'sales' || table === 'purchase') {
    const [voucher] = rowsOf(await client.execute(sql`
      SELECT voucher_number FROM stock_vouchers
      WHERE org_id = ${orgId} AND based_on_id = ${id} AND is_posted AND status <> 'cancelled'
        AND based_on_type IN ${table === 'sales' ? sql`('sales_invoice', 'sales_return')` : sql`('purchase_invoice', 'purchase_return')`}
      ORDER BY id LIMIT 1`));
    if (voucher) throw new Error(`فك ترحيل السند المخزني ${voucher.voucher_number} أولًا: هو مبني على هذا المستند`);
  }
  await assertCenter(client);
  await assertOpenDays(client, orgId, doc.day);
}

async function writeLog(client: DbClient, entry: {
  user: PostingUser; table: PostingTable; doc: DocumentState; action: 'post' | 'unpost'; trigger: PostingTrigger;
  runId?: string; error?: string; entryNumber?: string | null;
}) {
  const { user, table, doc } = entry;
  await client.execute(sql`
    INSERT INTO posting_log (org_id, doc_kind, document_id, document_number, document_date, action, "trigger",
                             succeeded, error, entry_number, run_id, user_id, user_name)
    VALUES (${user.orgId}, ${doc.kind ?? table}, ${doc.id}, ${doc.number}, ${doc.day}::date, ${entry.action}, ${entry.trigger},
            ${entry.error === undefined}, ${entry.error ?? null}, ${entry.entryNumber ?? null},
            ${entry.runId ?? null}::uuid, ${user.id}, ${user.name ?? null})
  `);
}

/** Numbers the posting, so unposting back to a document knows what came after it. */
async function stampPostingOrder(tx: DbClient, table: PostingTable, id: number) {
  const target = {
    sales: 'sales_invoices', purchase: 'purchase_invoices', stock: 'stock_vouchers',
    receipt: 'receipt_vouchers', payment: 'payment_vouchers', entry: 'journal_entries', count: 'inventory_counts',
  }[table];
  await tx.execute(sql`UPDATE ${sql.identifier(target)} SET posting_seq = nextval('posting_seq') WHERE id = ${id}`);
}

const POST = {
  sales: postSalesDocument, purchase: postPurchaseDocument, stock: postStockVoucher,
  receipt: postReceiptVoucher, payment: postPaymentVoucher, entry: postManualEntry, count: postCount,
};
const UNPOST = {
  sales: unpostSalesDocument, purchase: unpostPurchaseDocument, stock: unpostStockVoucher,
  receipt: unpostReceiptVoucher, payment: unpostPaymentVoucher, entry: unpostManualEntry, count: unpostCount,
};

async function logged<T>(entry: Parameters<typeof writeLog>[1], work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // A log failure must not hide why the posting was refused.
    await writeLog(db, { ...entry, error: message }).catch((logError) => console.error('[posting-log]', logError));
    throw error;
  }
}

/** Rolls a test posting back after everything in it succeeded. */
class TestRollback extends Error {}

type PostOptions = { trigger?: PostingTrigger; runId?: string };
type SalesPosted = Awaited<ReturnType<typeof postSalesDocument>>;
type PurchasePosted = Awaited<ReturnType<typeof postPurchaseDocument>>;
type StockPosted = Awaited<ReturnType<typeof postStockVoucher>>;

export async function postDocument(user: PostingUser, table: 'sales', id: number, options?: PostOptions): Promise<SalesPosted>;
export async function postDocument(user: PostingUser, table: 'purchase', id: number, options?: PostOptions): Promise<PurchasePosted>;
export async function postDocument(user: PostingUser, table: PostingTable, id: number, options?: PostOptions): Promise<SalesPosted | PurchasePosted | StockPosted>;
export async function postDocument(user: PostingUser, table: PostingTable, id: number, options: PostOptions = {}) {
  const trigger = options.trigger ?? 'manual';
  const doc = await loadDocument(db, user.orgId, table, id);
  if (!doc) throw new Error('المستند غير موجود');
  const entry = { user, table, doc, action: 'post' as const, trigger, runId: options.runId };
  // Posting with saving is the administrator's rule, not the cashier's act, so
  // it does not need the cashier to hold the posting permission.
  const actor = trigger === 'auto' ? { ...user, role: 'admin' } : user;
  return logged(entry, async () => {
    // The rules first, so their reason is reported before any account setup
    // error; again inside the posting transaction, where the row stays locked.
    const check = (client: DbClient) => checkPost(client, user.orgId, table, id, trigger);
    await db.transaction(check);
    const hooks = {
      check,
      done: async (tx: DbClient, entryNumber: string | null) => {
        await stampPostingOrder(tx, table, id);
        await writeLog(tx, { ...entry, entryNumber });
      },
    };
    return POST[table](actor, { invoiceId: id }, hooks);
  });
}

/**
 * Does the whole posting of one document, then rolls it back: nothing is saved
 * and nothing is logged. Throws the reason when the document would be refused.
 */
export async function testDocument(user: PostingUser, table: PostingTable, id: number): Promise<void> {
  const check = (client: DbClient) => checkPost(client, user.orgId, table, id, 'periodic', true);
  const hooks = { check, done: async () => { throw new TestRollback(); } };
  try {
    await db.transaction(check);
    await POST[table](user, { invoiceId: id }, hooks);
  } catch (error) {
    if (!(error instanceof TestRollback)) throw error;
  }
}

/**
 * The documents a run posted (or unposted) and nothing touched since, last
 * first. A document posted or unposted again later is no longer the run's.
 */
export async function documentsOfRun(orgId: number, runId: string, action: 'post' | 'unpost') {
  const rows = rowsOf(await db.execute(sql`
    SELECT l.doc_kind, l.document_id, l.document_number, to_char(l.document_date, 'YYYY-MM-DD') AS day
    FROM posting_log l
    WHERE l.org_id = ${orgId} AND l.run_id = ${runId}::uuid AND l.action = ${action} AND l.succeeded
      AND NOT EXISTS (
        SELECT 1 FROM posting_log newer
        WHERE newer.org_id = l.org_id AND newer.document_id = l.document_id AND newer.succeeded AND newer.id > l.id
          -- Ids repeat across the document tables.
          AND substring(newer.doc_kind FROM '^(purchase|stock|sale|receipt|payment|journal|inventory)')
            = substring(l.doc_kind FROM '^(purchase|stock|sale|receipt|payment|journal|inventory)')
      )
    ORDER BY l.id DESC
  `));
  return rows.map((row) => {
    const type = String(row.doc_kind) as PostingKind;
    return {
      type,
      table: KIND_TABLE[type],
      id: Number(row.document_id),
      number: String(row.document_number ?? ''),
      day: String(row.day ?? ''),
    };
  });
}

export async function unpostDocument(user: PostingUser, table: PostingTable, id: number, reason?: string, runId?: string) {
  // Before anything else: an entry on an asset with documents stays as it is.
  if (table === 'entry' || table === 'receipt' || table === 'payment') await assertAssetsFree(db as unknown as DbClient, user.orgId, { table, id });
  const doc = await loadDocument(db, user.orgId, table, id);
  if (!doc) throw new Error('المستند غير موجود');
  const entry = { user, table, doc, action: 'unpost' as const, trigger: runId ? 'periodic' as const : 'manual' as const, runId };
  return logged(entry, async () => {
    const check = (client: DbClient) => checkUnpost(client, user.orgId, table, id);
    await db.transaction(check);
    const hooks = { check, done: (tx: DbClient) => writeLog(tx, entry) };
    return UNPOST[table](user, { invoiceId: id, reason }, hooks);
  });
}

/**
 * Called after a document's save has committed. Posts it when its rule is
 * `auto`. A refusal never undoes the save: the document stays saved and
 * unposted, the reason goes to the log and back to the screen, and the posting
 * center picks it up. A branch server only saves; the center posts.
 */
export async function postAfterSave(user: PostingUser, table: PostingTable, id: number): Promise<{
  isPosted: boolean; autoPostedEntryNumber?: string; postingError?: string; needsApproval?: boolean; awaitingReceipt?: boolean;
}> {
  try {
    const doc = await loadDocument(db, user.orgId, table, id);
    if (!doc?.kind || doc.isPosted) return { isPosted: doc?.isPosted ?? false };
    if (doc.status === 'draft' || doc.status === 'cancelled') return { isPosted: false };
    if (await isHeld(db, user.orgId, table, id)) return { isPosted: false, needsApproval: true };
    if (table === 'stock' && await awaitsReceipt(db, user.orgId, id)) return { isPosted: false, awaitingReceipt: true };
    if (doc.rule.mode !== 'auto' || await isBranchServer()) return { isPosted: false };
    if (await postingHold(db, user.orgId, table, id)) return { isPosted: false };
    const result = await postDocument(user, table, id, { trigger: 'auto' });
    return { isPosted: true, autoPostedEntryNumber: result.entryNumber ?? undefined };
  } catch (error) {
    return { isPosted: false, postingError: error instanceof Error ? error.message : String(error) };
  }
}

/** Keeps a saved, unposted document from being posted, or releases it. */
export async function holdPosting(user: PostingUser, table: PostingTable, id: number, held: boolean, reason?: string) {
  await db.transaction(async (tx) => {
    const client = tx as unknown as DbClient;
    const doc = await loadDocument(client, user.orgId, table, id, true);
    if (!doc) throw new Error('المستند غير موجود');
    if (held && !doc.kind) throw new Error('هذا النوع من المستندات لا يُرحَّل، فلا يُعلَّق ترحيله');
    if (held && doc.isPosted) throw new Error('المستند مرحَّل بالفعل. ألغِ ترحيله أولًا ثم علّقه');
    await assertCenter(client);
    await setPostingHold(client, user, table, id, held, reason);
  });
}

export const newPostingRunId = () => randomUUID();
