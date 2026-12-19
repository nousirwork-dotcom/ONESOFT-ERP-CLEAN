/**
 * Posting engine acceptance (services/postingPipeline.ts): rules per document
 * type, book exceptions, checks, posting with saving, log, and the posting
 * center's exclusions, selection and continue-on-error.
 *
 * Usage: DATABASE_URL=<admin url> pnpm test:posting-engine
 */
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { fileURLToPath } from 'node:url';

const { Client } = pg;
const root = path.dirname(fileURLToPath(import.meta.url)).replace(`${path.sep}scripts`, '');
const drizzleDir = path.join(root, 'drizzle');
const baseSchema = fs.readFileSync(path.join(drizzleDir, 'base_schema.sql'), 'utf8');
const journal = JSON.parse(fs.readFileSync(path.join(drizzleDir, 'meta/_journal.json'), 'utf8')) as {
  entries: Array<{ tag: string }>;
};
const migrations = journal.entries.map(({ tag }) => fs.readFileSync(path.join(drizzleDir, `${tag}.sql`), 'utf8'));
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl) throw new Error('DATABASE_URL is required');
const testDb = `onesoft_posting_engine_${process.pid}`;
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const testUrl = new URL(adminUrl);
testUrl.pathname = `/${testDb}`;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`POSTING ENGINE FAIL: ${message}`);
}
const near = (a: number, b: number) => Math.abs(a - b) < 0.0002;
function pass(message: string) {
  console.log(`[posting-engine] ${message}: PASS`);
}

async function q(client: pg.Client, text: string, values: unknown[] = []) {
  return client.query(text, values);
}

async function main() {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await q(admin, `DROP DATABASE IF EXISTS ${quote(testDb)}`);
  await q(admin, `CREATE DATABASE ${quote(testDb)}`);
  await admin.end();

  const client = new Client({ connectionString: testUrl.toString() });
  let activePool: { end: () => Promise<void> } | null = null;
  await client.connect();
  try {
    await q(client, baseSchema);
    for (const migration of migrations) await q(client, migration);

    const orgId = Number((await q(client, `INSERT INTO organizations (code, name, status) VALUES ('COST-TEST', 'Cost Test', 'trial') RETURNING id`)).rows[0].id);
    const userId = Number((await q(client, `INSERT INTO users (org_id, username, password_hash, name, role) VALUES ($1, 'cost_admin', 'test', 'Cost Admin', 'admin') RETURNING id`, [orgId])).rows[0].id);
    const warehouseId = Number((await q(client, `INSERT INTO warehouses (org_id, code, name) VALUES ($1, '001', 'فرع 1') RETURNING id`, [orgId])).rows[0].id);
    const accounts = await q(client, `INSERT INTO chart_of_accounts (org_id, code, name, account_type) VALUES
      ($1, '1100', 'Cash', 'asset'), ($1, '1300', 'Inventory', 'asset'), ($1, '1400', 'VAT In', 'asset'),
      ($1, '2200', 'VAT Out', 'liability'), ($1, '4100', 'Sales', 'income'),
      ($1, '5000', 'Purchases', 'expense'), ($1, '5100', 'COGS', 'expense') RETURNING id, code`, [orgId]);
    const acc = new Map(accounts.rows.map((row: { id: number; code: string }) => [row.code, Number(row.id)]));
    const customerId = Number((await q(client, `INSERT INTO customers (org_id, code, name) VALUES ($1, 'CUS-COST', 'Cost Customer') RETURNING id`, [orgId])).rows[0].id);
    const productId = Number((await q(client, `INSERT INTO products (org_id, code, name, unit, item_type, sale_price, purchase_price) VALUES ($1, 'SKU-COST', 'Cost Item', 'pcs', 'stock', '1000', '100') RETURNING id`, [orgId])).rows[0].id);

    const createJournal = async (docType: string, code: string, extra: Record<string, unknown> = {}) => {
      const result = await q(client, `INSERT INTO document_journals
        (org_id, doc_type, code, name, warehouse_id, number_prefix, first_number, last_number, num_digits, include_year,
         auto_serial, current_seq, payment_types_config, issuance_config, inventory_account_id, cogs_account_id,
         purchase_account_id, cash_account_id, tax_account_id)
        VALUES ($1,$2,$3,$3,$4,$3,1,999999,4,false,true,0,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [orgId, docType, code, warehouseId, JSON.stringify(extra.paymentTypesConfig ?? null),
          JSON.stringify(extra.issuanceConfig ?? null), extra.inventoryAccountId ?? null, extra.cogsAccountId ?? null,
          extra.purchaseAccountId ?? null, extra.cashAccountId ?? null, extra.taxAccountId ?? null]);
      return Number(result.rows[0].id);
    };
    // Purchases: invoice -> purchase journal entry + stock receipt (+ its entry)
    const purchaseEntryBook = await createJournal('journal_entry', 'PJ');
    const receiptBook = await createJournal('stock_receipt_items', 'SR', {
      inventoryAccountId: acc.get('1300'), purchaseAccountId: acc.get('5000'),
    });
    const purchaseBook = await createJournal('purchase_invoice', 'PI', {
      purchaseAccountId: acc.get('5000'), cashAccountId: acc.get('1100'), taxAccountId: acc.get('1400'),
      issuanceConfig: { journalEntryType: 'journal_entry', journalBookId: purchaseEntryBook,
        inventoryDocType: 'stock_receipt_items', inventoryDocBookId: receiptBook },
    });
    // Sales: invoice -> sales entry + stock issue -> COGS entry
    const salesEntryBook = await createJournal('journal_entry', 'SJ');
    const cogsBook = await createJournal('journal_entry', 'CG');
    const issueBook = await createJournal('stock_issue_items', 'ST', {
      issuanceConfig: { journalEntryType: 'journal_entry', journalBookId: cogsBook },
      inventoryAccountId: acc.get('1300'), cogsAccountId: acc.get('5100'),
    });
    const salesBook = await createJournal('sales_invoice', 'SI', {
      paymentTypesConfig: { types: [{ id: 'cash', codeEn: 'cash' }], accountLinks: [
        { accountId: acc.get('1100'), postingName: 'CASH_AMOUNT', postingSide: 'debit', description: 'Cash' },
        { accountId: acc.get('4100'), postingName: 'NETSALES', postingSide: 'credit', description: 'Sales' },
        { accountId: acc.get('2200'), postingName: 'TAX', postingSide: 'credit', description: 'VAT' },
        { accountId: acc.get('1100'), postingName: 'CARD_AMOUNT', postingSide: 'debit', description: 'Card' },
        { accountId: acc.get('1100'), postingName: 'ACCOUNT_AMOUNT', postingSide: 'debit', description: 'On account' },
        { accountId: acc.get('4100'), postingName: 'DISCOUNT', postingSide: 'debit', description: 'Discount' },
      ] },
      issuanceConfig: { journalEntryType: 'journal_entry', journalBookId: salesEntryBook,
        inventoryDocType: 'stock_issue_items', inventoryDocBookId: issueBook },
    });
    // A book with an account for everything, for the sections that only save.
    const fullBook = await createJournal('sales_invoice', 'SF', {
      paymentTypesConfig: { types: [{ id: 'cash', codeEn: 'cash' }], accountLinks: [
        ...[['1100', 'CASH', 'debit'], ['1100', 'CARD', 'debit'], ['1100', 'ACCOUNT', 'debit'], ['4100', 'DISCOUNT', 'debit'], ['4100', 'NETSALES', 'credit'], ['2200', 'TAX', 'credit']]
          .map(([code, postingName, postingSide]) => ({ accountId: acc.get(code), postingName, postingSide, description: postingName })),
      ] },
    });

    process.env.DATABASE_URL = testUrl.toString();
    const [{ appRouter }, { createCallerFactory }, dbModule] = await Promise.all([
      import('../src/routers/index.js'),
      import('../src/trpc.js'),
      import('../src/db.js'),
    ]);
    activePool = dbModule.pool;
    const caller = createCallerFactory(appRouter)({ req: {} as any, res: {} as any, user: {
      id: userId, orgId, role: 'admin', username: 'cost_admin', name: 'Cost Admin', extraPermissions: null,
    } as any });

    const savePurchase = async (number: string, quantity: number, unitPrice: number, invoiceDate: string) => {
      const total = (quantity * unitPrice).toFixed(4);
      const saved = await caller.purchases.create({
        invoiceNumber: number, invoiceDate, warehouseId, journalId: purchaseBook,
        subtotal: total, total, paidAmount: total, paymentMethod: 'cash', status: 'confirmed',
        items: [{ productId, productName: 'Cost Item', unit: 'pcs', quantity: String(quantity),
          unitPrice: String(unitPrice), total }],
      } as any);
      const id = Number((saved as any).id ?? (saved as any).invoice?.id);
      // The book numbers a saved invoice; the checks below find it by the short name they gave it.
      await q(client, 'UPDATE purchase_invoices SET invoice_number = $2 WHERE id = $1', [id, number]);
      return id;
    };
    const saveSale = async (number: string, quantity: number, invoiceDate: string) => {
      const net = quantity * 1000;
      const saved = await caller.salesInvoices.create({
        invoiceNumber: number, invoiceType: 'sale', invoiceDate, customerId, customerName: 'Cost Customer',
        warehouseId, journalId: salesBook, currency: 'SAR', exchangeRate: '1', subtotal: String(net),
        discountPercent: '0', discountAmount: '0', taxAmount: '0', total: String(net), paidAmount: String(net),
        remainingAmount: '0', paymentMethod: 'cash', paymentBreakdown: { CASH: net }, status: 'confirmed',
        items: [{ productId, productCode: 'SKU-COST', productName: 'Cost Item', unit: 'pcs', quantity: String(quantity),
          unitPrice: '1000', discountPercent: '0', discountAmount: '0', taxPercent: '0', taxAmount: '0', total: String(net) }],
      } as any);
      return Number(saved.id);
    };
    const stock = async () => {
      const row = (await q(client, `SELECT quantity, unposted_quantity, avg_cost FROM inventory WHERE org_id=$1 AND product_id=$2 AND warehouse_id=$3`, [orgId, productId, warehouseId])).rows[0];
      return { qty: Number(row.quantity), unposted: Number(row.unposted_quantity), posted: Number(row.quantity) - Number(row.unposted_quantity), avg: Number(row.avg_cost) };
    };
    const saleCost = async (invoiceId: number) => {
      const row = (await q(client, `SELECT unit_cost FROM pending_stock_movements WHERE source_doc_id=$1 AND source_doc_type='sales_invoice' ORDER BY id LIMIT 1`, [invoiceId])).rows[0];
      return Number(row.unit_cost);
    };

    const refused = async (work: () => Promise<unknown>, text: string, message: string) => {
      const error = await work().then(() => null, (e) => e as Error);
      assert(error && error.message.includes(text), `${message}: expected refusal with "${text}", got ${error ? error.message : 'success'}`);
    };
    const invoice = async (table: 'sales_invoices' | 'purchase_invoices', id: number) =>
      (await q(client, `SELECT is_posted, posted_journal_entry_id FROM ${table} WHERE id=$1`, [id])).rows[0];
    const lastLog = async () => (await q(client, 'SELECT * FROM posting_log ORDER BY id DESC LIMIT 1')).rows[0];
    const logCount = async () => Number((await q(client, 'SELECT count(*) AS n FROM posting_log')).rows[0].n);
    const callerAs = (role: string, extraPermissions: Record<string, boolean> | null) => createCallerFactory(appRouter)({ req: {} as any, res: {} as any, user: {
      id: userId, orgId, role, username: 'cashier', name: 'Cashier', extraPermissions,
    } as any });

    await q(client, `INSERT INTO inventory (org_id, product_id, warehouse_id, quantity, avg_cost) VALUES ($1, $2, $3, '10', '50')`, [orgId, productId, warehouseId]);

    // ── The migrations create every column the server reads ──
    const columns = new Set((await q(client, "SELECT table_name || '.' || column_name AS name FROM information_schema.columns WHERE table_schema = 'public'")).rows.map((r) => r.name));
    const missing = Object.values(await import('../src/schema.js')).filter((value) => is(value, PgTable)).flatMap((table) => {
      const config = getTableConfig(table as PgTable);
      return config.columns.map((column) => `${config.name}.${column.name}`).filter((name) => !columns.has(name));
    });
    assert(!missing.length, `columns missing from a new database: ${missing.join(', ')}`);
    assert(Array.isArray(await caller.customers.list()), 'the customers list reads');
    pass('a new database has every column the server reads');

    // ── Default: nothing posts by itself; the document button works and is logged ──
    const s1 = await saveSale('S1', 1, '2026-12-01');
    assert(!(await invoice('sales_invoices', s1)).is_posted && await logCount() === 0, 'default rule must not post on save');
    await caller.posting.postSalesInvoice({ invoiceId: s1 });
    let log = await lastLog();
    assert(log.succeeded && log.trigger === 'manual' && log.doc_kind === 'sale' && log.entry_number && log.user_name === 'Cost Admin', `manual post log, got ${JSON.stringify(log)}`);
    await refused(() => caller.posting.postSalesInvoice({ invoiceId: s1 }), 'مرحَّل مسبقاً', 'posting twice');
    log = await lastLog();
    assert(!log.succeeded && log.error.includes('مرحَّل مسبقاً'), 'a refusal must be logged with its reason');
    pass('default manual: save does not post; post and refusal are logged');

    // ── Unpost rule ──
    await caller.postingEngine.setRule({ kind: 'sale', mode: 'manual', allowUnpost: false });
    await refused(() => caller.posting.unpostSalesInvoice({ invoiceId: s1 }), 'فك الترحيل ممنوع', 'unpost with the type rule off');
    await caller.postingEngine.setRule({ kind: 'sale', mode: 'manual', allowUnpost: true });
    await caller.postingEngine.setBook({ journalId: salesBook, mode: null, allowUnpost: false });
    await refused(() => caller.posting.unpostSalesInvoice({ invoiceId: s1 }), 'فك الترحيل ممنوع', 'unpost with the book off');
    await caller.postingEngine.setBook({ journalId: salesBook, mode: null, allowUnpost: true });
    await caller.posting.unpostSalesInvoice({ invoiceId: s1 });
    log = await lastLog();
    assert(log.succeeded && log.action === 'unpost' && !(await invoice('sales_invoices', s1)).is_posted, 'unpost should succeed and be logged');
    pass('unpost follows the type rule and the book');

    // ── Periodic only / disabled, and a book exception ──
    await caller.postingEngine.setRule({ kind: 'sale', mode: 'periodic', allowUnpost: true });
    await refused(() => caller.posting.postSalesInvoice({ invoiceId: s1 }), 'مركز الترحيل فقط', 'document button on a periodic type');
    await caller.postingEngine.setRule({ kind: 'sale', mode: 'disabled', allowUnpost: true });
    const day1 = { fromDate: '2026-12-01', toDate: '2026-12-01' };
    let preview = await caller.dailyPosting.preview(day1);
    assert(preview.count === 0 && preview.excluded.length === 1 && preview.excluded[0].reason.includes('ممنوع لهذا النوع'), `disabled type is excluded with a reason, got ${JSON.stringify(preview)}`);
    await refused(() => caller.posting.postSalesInvoice({ invoiceId: s1 }), 'الترحيل ممنوع', 'document button on a disabled type');
    await caller.postingEngine.setBook({ journalId: salesBook, mode: 'periodic', allowUnpost: true });
    let run = await caller.dailyPosting.run(day1);
    assert(run.completed && run.postedCount === 1 && (await lastLog()).run_id === run.runId, `book exception lets the periodic run post, got ${JSON.stringify(run)}`);
    await caller.postingEngine.setBook({ journalId: salesBook, mode: null, allowUnpost: true });
    pass('periodic-only, disabled, and a book exception over the type rule');

    // ── With saving ──
    await caller.postingEngine.setRule({ kind: 'sale', mode: 'auto', allowUnpost: true });
    await caller.postingEngine.setRule({ kind: 'purchase', mode: 'auto', allowUnpost: true });
    const p2 = await savePurchase('P2', 9, 100, '2026-12-02');
    assert((await invoice('purchase_invoices', p2)).is_posted && (await lastLog()).trigger === 'auto', 'purchase should post with saving');
    assert(near((await stock()).avg, 75), `(9 x 50 + 9 x 100) / 18 = 75, got ${(await stock()).avg}`);
    const cashier = callerAs('accountant', { sales_post: false });
    const net = 1000;
    const saved = await cashier.salesInvoices.create({
      invoiceNumber: 'S2', invoiceType: 'sale', invoiceDate: '2026-12-02', customerId, customerName: 'Cost Customer',
      warehouseId, journalId: salesBook, currency: 'SAR', exchangeRate: '1', subtotal: String(net),
      discountPercent: '0', discountAmount: '0', taxAmount: '0', total: String(net), paidAmount: String(net),
      remainingAmount: '0', paymentMethod: 'cash', paymentBreakdown: { CASH: net }, status: 'confirmed',
      items: [{ productId, productCode: 'SKU-COST', productName: 'Cost Item', unit: 'pcs', quantity: '1',
        unitPrice: '1000', discountPercent: '0', discountAmount: '0', taxPercent: '0', taxAmount: '0', total: String(net) }],
    } as any);
    assert((saved as any).isPosted === true && (saved as any).autoPostedEntryNumber, `a cashier's sale posts by the rule, got ${JSON.stringify((saved as any).postingError)}`);
    assert(near(await saleCost(Number(saved.id)), 75), 'the auto-posted sale costs the current average');
    await refused(() => cashier.postingEngine.setRule({ kind: 'sale', mode: 'disabled', allowUnpost: true }), '', 'only an administrator changes rules');
    await refused(() => cashier.posting.unpostSalesInvoice({ invoiceId: Number(saved.id) }).then(() => cashier.posting.postSalesInvoice({ invoiceId: Number(saved.id) })), 'صلاحية', 'the cashier still cannot post by hand');
    pass('with saving: purchase and sale post at once; the cashier needs no posting permission, and gains none');

    // A failed auto-post keeps the document saved, unposted, and posts nothing partial.
    await q(client, 'UPDATE document_journals SET inventory_account_id = NULL WHERE id = $1', [issueBook]);
    const entries = async () => Number((await q(client, 'SELECT count(*) AS n FROM journal_entries')).rows[0].n);
    const entriesBefore = await entries();
    const s3 = await saveSale('S3', 1, '2026-12-03');
    log = await lastLog();
    assert(!(await invoice('sales_invoices', s3)).is_posted && !log.succeeded && log.trigger === 'auto' && log.document_id === s3, 'a failed auto-post leaves the invoice saved and logged');
    assert(await entries() === entriesBefore, 'a failed posting must leave no entries');
    pass('failed posting with saving: document saved, nothing partial, reason logged');
    await caller.postingEngine.setRule({ kind: 'sale', mode: 'manual', allowUnpost: true });
    await caller.postingEngine.setRule({ kind: 'purchase', mode: 'manual', allowUnpost: true });

    // ── Stop / continue / selected documents ──
    const p3 = await savePurchase('P3', 1, 75, '2026-12-03');
    const day3 = { fromDate: '2026-12-03', toDate: '2026-12-03', typeOrder: ['sale', 'purchase'] as Array<'sale' | 'purchase'> };
    run = await caller.dailyPosting.run(day3);
    assert(!run.completed && run.postedCount === 0 && run.remaining === 2 && run.stoppedAt?.id === s3, 'stop: nothing after the failure is posted');
    run = await caller.dailyPosting.run({ ...day3, onError: 'continue' });
    assert(!run.completed && run.postedCount === 1 && run.failed.length === 1 && (await invoice('purchase_invoices', p3)).is_posted, 'continue: the purchase posts after the failed sale');
    const progress = await caller.dailyPosting.progress({ runId: run.runId });
    assert(progress.posted === 1 && progress.failed === 1, `progress should be 1/1, got ${JSON.stringify(progress)}`);
    await q(client, 'UPDATE document_journals SET inventory_account_id = $2 WHERE id = $1', [issueBook, acc.get('1300')]);
    const p4 = await savePurchase('P4', 1, 75, '2026-12-03');
    run = await caller.dailyPosting.run({ ...day3, only: [{ table: 'purchase', id: p4 }] });
    assert(run.completed && run.total === 1 && (await invoice('purchase_invoices', p4)).is_posted && !(await invoice('sales_invoices', s3)).is_posted, 'selected documents only');
    pass('on error stop / continue, progress counters, selected documents');

    // ── Closed period, drafts and documents without lines ──
    await caller.postingEngine.setSettings({ closedUntil: '2026-12-03', requirePostedStock: false });
    await refused(() => caller.posting.postSalesInvoice({ invoiceId: s3 }), 'الفترة مقفولة', 'post in a closed period');
    await refused(() => caller.posting.unpostPurchaseInvoice({ invoiceId: p4 }), 'الفترة مقفولة', 'unpost in a closed period');
    await caller.postingEngine.setSettings({ closedUntil: null, requirePostedStock: false });
    const broken = await saveSale('S-BROKEN', 1, '2026-12-03');
    await q(client, 'DELETE FROM sales_invoice_items WHERE invoice_id = $1', [broken]);
    const draft = await savePurchase('P-DRAFT', 1, 75, '2026-12-03');
    await q(client, "UPDATE purchase_invoices SET status = 'draft' WHERE id = $1", [draft]);
    preview = await caller.dailyPosting.preview(day3);
    assert(preview.count === 1 && preview.documents[0].id === s3 && preview.excluded.length === 2, `broken and draft are excluded, got ${JSON.stringify(preview)}`);
    await refused(() => caller.posting.postSalesInvoice({ invoiceId: broken }), 'بلا أي سطر', 'a document without lines');
    await refused(() => caller.posting.postPurchaseInvoice({ invoiceId: draft }), 'مسودة', 'a draft purchase');
    pass('closed period, drafts and documents without lines');

    // ── Posted-stock check (off by default) ──
    const before = await stock();
    const needed = before.posted + 5;
    const p6 = await savePurchase('P6', 50, 75, '2026-12-06');
    const s6 = await saveSale('S6', needed, '2026-12-06');
    await caller.postingEngine.setSettings({ closedUntil: null, requirePostedStock: true });
    await refused(() => caller.posting.postSalesInvoice({ invoiceId: s6 }), 'الرصيد المرحّل', 'sale above posted stock');
    await caller.posting.postPurchaseInvoice({ invoiceId: p6 });
    await caller.posting.postSalesInvoice({ invoiceId: s6 });
    pass('posted-stock check refuses the sale until its purchase is posted');

    // ── Test only, order of entry, number range, undo, stop ──
    await caller.postingEngine.setSettings({ closedUntil: null, requirePostedStock: false });
    await q(client, 'DELETE FROM sales_invoice_items WHERE invoice_id = $1', [s3]); // keep S3 out of the runs below
    const stockBefore = await stock();
    // Sales and cost entries in one book: an invoice's own cost entry must not block its unpost.
    await q(client, `UPDATE document_journals SET issuance_config = jsonb_set(issuance_config, '{journalBookId}', to_jsonb($2::int)) WHERE id = $1`, [issueBook, salesEntryBook]);
    const s8 = await saveSale('S8', 2, '2026-12-09');
    const p8 = await savePurchase('P8', 10, 200, '2026-12-08');
    const range = { fromDate: '2026-12-08', toDate: '2026-12-09' };
    const byEntry = await caller.dailyPosting.preview({ ...range, grouping: 'by_entry' });
    assert(byEntry.documents.map((d) => d.id).join() === [s8, p8].join() && byEntry.documents[0].type === 'sale', 'by_entry follows the saving order');
    const numbered = await caller.dailyPosting.preview({ ...range, fromNumber: 'P8', toNumber: 'P10' });
    assert(numbered.count === 1 && numbered.documents[0].id === p8, `number range P8..P10, got ${JSON.stringify(numbered.documents)}`);
    const snapshot = async () => JSON.stringify((await q(client, `SELECT (SELECT count(*) FROM journal_entries) e, (SELECT count(*) FROM stock_vouchers) v,
      (SELECT count(*) FROM posting_log) l, (SELECT json_agg(current_seq ORDER BY id) FROM document_journals) seq, (SELECT json_agg(i ORDER BY i.id) FROM inventory i) inv`)).rows);
    const untouched = await snapshot();
    const tested = await caller.dailyPosting.run({ ...range, testOnly: true });
    assert(tested.completed && tested.postedCount === 2 && tested.testOnly && await snapshot() === untouched, 'test only must succeed and leave nothing behind');
    // The check lists everything missing in a document, not only what stops posting.
    const incomplete = await caller.purchases.create({
      invoiceNumber: 'PR-X', invoiceType: 'return', invoiceDate: '2026-12-10', warehouseId, journalId: purchaseBook,
      subtotal: '5', total: '5', paymentMethod: 'cash', status: 'confirmed', // its lines' total: the server checks it
      items: [{ productId, productName: 'Cost Item', quantity: '1', unitPrice: '0', total: '0' }, { productName: 'Loose', unit: 'pcs', quantity: '1', unitPrice: '5', total: '5' }],
    } as any);
    const checked = await caller.dailyPosting.run({ fromDate: '2026-12-08', toDate: '2026-12-10', testOnly: true, onError: 'continue' });
    const found = checked.warnings.find((d) => d.table === 'purchase' && d.id === (incomplete as any).id)?.warnings.join(' | ') ?? '';
    for (const text of ['سبب المردود غير مكتوب', 'غير مربوط بفاتورة أصلية', 'بدون مورد', 'بدون وحدة: Cost Item', 'غير مسجّل، فلن يؤثر على المخزون: Loose', 'سعر صفر: Cost Item']) {
      assert(found.includes(text), `the check should report "${text}", got ${found}`);
    }
    assert(!checked.warnings.some((d) => d.table === 'sale'), `a complete sale has no warnings, got ${JSON.stringify(checked.warnings)}`);
    await caller.purchases.delete({ id: (incomplete as any).id });
    pass('document check reports every missing item before posting');
    const real = await caller.dailyPosting.run(range);
    assert(real.completed && real.postedCount === 2, `real run after the test, got ${JSON.stringify(real)}`);
    const undo = await caller.dailyPosting.undo({ runId: real.runId });
    const undoneStock = await stock();
    assert(undo.undone === 2 && !undo.stoppedAt && near(undoneStock.avg, stockBefore.avg) && near(undoneStock.posted, stockBefore.posted), `undo restores stock and average, got ${JSON.stringify({ undo, undoneStock, stockBefore })}`);
    const again = await caller.dailyPosting.run(range);
    const undoOld = await caller.dailyPosting.undo({ runId: real.runId });
    assert(undoOld.undone === 0 && (await invoice('sales_invoices', s8)).is_posted, 'undoing an old run must not touch a later posting');
    await caller.dailyPosting.undo({ runId: again.runId });
    const stopId = '11111111-1111-4111-8111-111111111111';
    const stopping = caller.dailyPosting.run({ ...range, runId: stopId });
    while (!(await caller.dailyPosting.stop({ runId: stopId })).stopping) await new Promise((r) => setTimeout(r, 1));
    const stopped = await stopping;
    assert(stopped.stoppedByUser && stopped.postedCount < 2 && stopped.failed.length === 0 && !stopped.completed, `stop between documents, got ${JSON.stringify(stopped)}`);
    pass('test only leaves nothing behind; order of entry; number range; undo; stop');

    // ── Unpost back to a document, then post it all again ──
    await caller.dailyPosting.undo({ runId: stopId });
    const base = await stock();
    const p11 = await savePurchase('P11', 10, 300, '2026-12-11');
    const s11 = await saveSale('S11', 2, '2026-12-11');
    const p12 = await savePurchase('P12', 10, 500, '2026-12-12');
    await caller.dailyPosting.run({ fromDate: '2026-12-11', toDate: '2026-12-12' });
    const posted = await stock();
    const target = { kind: 'purchase' as const, number: 'P11' };
    const back = await caller.dailyPosting.unpostPreview(target);
    assert(back.documents.map((d) => d.id).join() === [p12, s11, p11].join(), `back to P11 is P12, S11, P11, got ${JSON.stringify(back.documents)}`);
    await refused(() => caller.dailyPosting.unpostPreview({ kind: 'purchase', number: 'NOPE' }), 'لا يوجد مستند مرحّل', 'unknown target');
    const unpostId = '22222222-2222-4222-8222-222222222222';
    await refused(() => caller.dailyPosting.unpostRun({ ...target, runId: unpostId, expected: 2 }), 'اتغيرت بعد المعاينة', 'a stale preview');
    await caller.postingEngine.setSettings({ closedUntil: '2026-12-11', requirePostedStock: false });
    await refused(() => caller.dailyPosting.unpostRun({ ...target, runId: unpostId, expected: 3 }), 'الفترة مقفولة', 'a blocked document stops it before anything is unposted');
    assert((await invoice('purchase_invoices', p12)).is_posted, 'nothing was unposted');
    await caller.postingEngine.setSettings({ closedUntil: null, requirePostedStock: false });
    const statement = async () => (await caller.accounting.accountStatement({ accountId: acc.get('1100')! })).filter((l) => ['P11', 'P12'].includes(String(l.reference)) || l.reference === s11Number);
    const s11Number = (await q(client, 'SELECT invoice_number FROM sales_invoices WHERE id = $1', [s11])).rows[0].invoice_number;
    const sum = (lines: Array<{ debit: string | null; credit: string | null }>) => lines.reduce((total, l) => total + Number(l.debit) - Number(l.credit), 0);
    const whenPosted = await statement();
    const p12Entry = (await invoice('purchase_invoices', p12)).posted_journal_entry_id;
    const unposted = await caller.dailyPosting.unpostRun({ ...target, runId: unpostId, expected: 3 });
    const undoneAll = await stock();
    assert(unposted.done.length === 3 && !unposted.failed.length && near(undoneAll.avg, base.avg) && near(undoneAll.posted, base.posted), `unposting back restores the stock, got ${JSON.stringify({ failed: unposted.failed, undoneAll, base })}`);
    const whenUnposted = await statement();
    assert(whenPosted.every((l) => l.status === 'posted') && whenUnposted.every((l) => l.status === 'unposted') && near(sum(whenPosted), sum(whenUnposted)), 'the live statement keeps the same balance, unposted instead of posted');
    assert(whenUnposted.find((l) => l.reference === s11Number)?.voucherType === 'فاتورة مبيعات', 'an unposted sale is labelled as a sale');
    assert(!(await q(client, 'SELECT 1 FROM journal_entries WHERE id = $1', [p12Entry])).rows.length, 'a purchase entry is gone after unposting');
    assert(JSON.stringify((await q(client, "SELECT deleted_documents FROM unpost_audit WHERE source_document_type = 'purchase_invoice' AND source_document_id = $1", [p12])).rows).includes('journal_entry'), 'its number stays in the audit');
    const reposted = await caller.dailyPosting.repost({ runId: unpostId, newRunId: '33333333-3333-4333-8333-333333333333' });
    const after = await stock();
    assert(reposted.done.map((d) => d.id).join() === [p11, s11, p12].join() && near(after.avg, posted.avg) && near(after.posted, posted.posted), `posting again gives the same stock, got ${JSON.stringify({ after, posted })}`);
    pass('unpost back to a document (last first), blocked and stale previews refused, post again in order');

    // ── Stock vouchers: receipt, issue, transfer ──
    const wh2 = Number((await q(client, `INSERT INTO warehouses (org_id, code, name) VALUES ($1, '002', 'فرع 2') RETURNING id`, [orgId])).rows[0].id);
    const item2 = Number((await q(client, `INSERT INTO products (org_id, code, name, unit, item_type) VALUES ($1, 'SKU-V', 'Voucher Item', 'pcs', 'stock') RETURNING id`, [orgId])).rows[0].id);
    const at = async (warehouse: number) => {
      const row = (await q(client, 'SELECT quantity, unposted_quantity, avg_cost FROM inventory WHERE org_id=$1 AND product_id=$2 AND warehouse_id=$3', [orgId, item2, warehouse])).rows[0];
      return row ? { qty: Number(row.quantity), posted: Number(row.quantity) - Number(row.unposted_quantity), avg: Number(row.avg_cost) } : { qty: 0, posted: 0, avg: 0 };
    };
    const same = async (warehouse: number, qty: number, postedQty: number, avg: number, message: string) => {
      const s = await at(warehouse);
      assert(near(s.qty, qty) && near(s.posted, postedQty) && near(s.avg, avg), `${message}: expected ${qty}/${postedQty} @ ${avg}, got ${JSON.stringify(s)}`);
    };
    const voucher = (type: 'receipt' | 'issue' | 'transfer', quantity: number, unitCost: number, extra: Record<string, unknown> = {}) => caller.stockVouchers.create({
      type, warehouseId, voucherDate: '2026-12-20', reason: 'test', ...extra,
      items: [{ productId: item2, quantity: String(quantity), unitCost: String(unitCost), totalCost: '0' }],
    } as any);
    const entryOf = async (id: number) => (await q(client, `SELECT l.account_id, l.debit, l.credit FROM stock_vouchers v JOIN journal_entry_lines l ON l.entry_id = v.generated_journal_entry_id WHERE v.id = $1 ORDER BY l.id`, [id])).rows;

    const manualBook = await createJournal('stock_receipt_items', 'MR', { inventoryAccountId: acc.get('1300'), purchaseAccountId: acc.get('5000') });
    await createJournal('stock_issue_items', 'MI', { inventoryAccountId: acc.get('1300'), cogsAccountId: acc.get('5100') });
    const r1 = await voucher('receipt', 10, 100);
    assert(r1.isPosted === true && r1.sourceJournalId === manualBook && r1.voucherNumber === 'MR0001', `default rule posts a receipt with saving, in the manual book, got ${JSON.stringify(r1)}`);
    await same(warehouseId, 10, 10, 100, 'receipt 10 @ 100');
    const receiptEntry = await entryOf(r1.id);
    assert(receiptEntry.length === 2 && Number(receiptEntry[0].debit) === 1000 && receiptEntry[0].account_id === acc.get('1300') && receiptEntry[1].account_id === acc.get('5000'), 'receipt entry: inventory debit, purchases credit');

    for (const kind of ['stock_receipt', 'stock_issue', 'stock_transfer'] as const) await caller.postingEngine.setRule({ kind, mode: 'manual', allowUnpost: true });
    const r2 = await voucher('receipt', 10, 200);
    await same(warehouseId, 20, 10, 100, 'an unposted receipt moves the live quantity only');
    const t1 = await voucher('transfer', 5, 999, { toWarehouseId: wh2 });
    const i1 = await voucher('issue', 3, 999);
    await same(warehouseId, 12, 10, 100, 'unposted transfer and issue');
    await same(wh2, 5, 0, 100, 'the transfer shows in the receiving warehouse');
    await refused(() => voucher('issue', 13, 0), 'أقل من المطلوب', 'issue above the live quantity');
    await refused(() => voucher('transfer', 1, 0, { toWarehouseId: warehouseId }), 'مختلفًا', 'transfer to the same warehouse');
    const stockRun = await caller.dailyPosting.run({ fromDate: '2026-12-20', toDate: '2026-12-20' });
    assert(stockRun.completed && stockRun.posted.map((d) => d.type).join() === 'stock_receipt,stock_transfer,stock_issue', `posting center posts vouchers in order, got ${JSON.stringify(stockRun)}`);
    await same(warehouseId, 12, 12, 150, 'posted: 20 @ 150, then 5 and 3 out at the average');
    await same(wh2, 5, 5, 150, 'the transfer arrives at the source average, not the typed cost');
    const issueEntry = await entryOf(i1.id);
    assert(issueEntry.length === 2 && Number(issueEntry[0].debit) === 450 && issueEntry[0].account_id === acc.get('5100'), `issue entry at the average: 3 x 150, got ${JSON.stringify(issueEntry)}`);
    await refused(() => caller.stockVouchers.unpost({ id: r2.id }), 'حركات لاحقة', 'a receipt with later postings');
    await refused(() => caller.stockVouchers.delete({ id: i1.id }), 'يجب فك الترحيل', 'deleting a posted voucher');

    const later2 = await voucher('issue', 1, 0, { warehouseId: wh2 });
    await caller.stockVouchers.post({ id: later2.id });
    const backVouchers = await caller.dailyPosting.unpostPreview({ kind: 'stock_receipt', number: r2.voucherNumber });
    assert(backVouchers.documents.map((d) => d.id).join() === [later2.id, i1.id, t1.id, r2.id].join(), `a transfer ties both warehouses, got ${JSON.stringify(backVouchers.documents)}`);
    const backRun = await caller.dailyPosting.unpostRun({ kind: 'stock_receipt', number: r2.voucherNumber, expected: 4, runId: '44444444-4444-4444-8444-444444444444' });
    assert(backRun.done.length === 4, `unposting vouchers back, got ${JSON.stringify(backRun)}`);
    await same(warehouseId, 12, 10, 100, 'unposted back to the first receipt');
    await same(wh2, 4, 0, 100, 'the receiving warehouse is provisional again');
    for (const id of [later2.id, i1.id, t1.id, r2.id]) await caller.stockVouchers.delete({ id });
    await same(warehouseId, 10, 10, 100, 'deleting the vouchers takes back their quantity');
    assert((await at(wh2)).qty === 0, 'nothing left in the receiving warehouse');
    pass('stock vouchers: receipt, issue and transfer save, post, unpost and delete');

    // ── Receipt vouchers, payment vouchers and manual entries ──
    const cash = acc.get('1100')!, expense = acc.get('5000')!, income = acc.get('4100')!;
    const balance = async (accountId: number) => {
      const lines = await caller.accounting.accountStatement({ accountId });
      const total = (status: string) => lines.filter((l) => l.status === status).reduce((t, l) => t + Number(l.debit) - Number(l.credit), 0);
      return { posted: total('posted'), live: total('posted') + total('unposted') };
    };
    const start = await balance(cash);
    const cashIs = async (postedChange: number, liveChange: number, message: string) => {
      const now = await balance(cash);
      assert(near(now.posted - start.posted, postedChange) && near(now.live - start.live, liveChange), `${message}: expected ${postedChange}/${liveChange}, got ${now.posted - start.posted}/${now.live - start.live}`);
    };
    const receive = (amount: string, extra: Record<string, unknown> = {}) => caller.receiptVouchers.create({
      voucherDate: new Date('2026-12-25'), amount, accountId: cash, contraAccountId: income, receivedFrom: 'Customer', description: 'test', ...extra } as any);
    const pay = (amount: string) => caller.paymentVouchers.create({
      voucherDate: new Date('2026-12-25'), amount, accountId: cash, contraAccountId: expense, paidTo: 'Supplier', description: 'test' } as any);
    const write = (amount: string, extra: Record<string, unknown> = {}) => caller.journal.create({
      entryDate: '2026-12-25', description: 'test', totalDebit: amount, totalCredit: amount,
      lines: [{ accountId: expense, debit: amount, credit: '0' }, { accountId: cash, debit: '0', credit: amount }], ...extra } as any);

    const rv1 = await receive('500');
    assert(rv1.isPosted && rv1.voucherNumber === 'RV-0001' && rv1.autoPostedEntryNumber, `a receipt posts with saving by default, got ${JSON.stringify(rv1)}`);
    await cashIs(500, 500, 'receipt 500 posted');
    await refused(() => receive('0'), 'أكبر من صفر', 'a zero receipt');
    await refused(() => receive('5', { contraAccountId: cash }), 'مختلفين', 'the same account twice');
    const generated = Number((await q(client, 'SELECT journal_entry_id FROM receipt_vouchers WHERE id = $1', [rv1.id])).rows[0].journal_entry_id);
    await refused(() => caller.journal.delete({ id: generated }), 'متولّد من المستند', 'cancelling a generated entry');
    await refused(async () => caller.journal.delete({ id: Number((await q(client, "SELECT id FROM journal_entries WHERE source_doc_type = 'sales_invoice' AND status = 'posted' LIMIT 1")).rows[0].id) }), 'متولّد من المستند', 'cancelling an invoice entry');

    for (const kind of ['receipt_voucher', 'payment_voucher', 'journal_entry'] as const) await caller.postingEngine.setRule({ kind, mode: 'manual', allowUnpost: true });
    const rv2 = await receive('100', { journalId: await createJournal('receipt_voucher', 'CR') });
    assert(rv2.voucherNumber === 'CR0001' && !rv2.isPosted, 'a voucher takes its number from its book');
    const pv1 = await pay('30');
    const je1 = await write('20', { journalId: await createJournal('journal_entry', 'MJ') });
    assert(je1.entryNumber === 'MJ0001' && je1.status === 'unposted', `an entry takes its number from its book, got ${JSON.stringify(je1)}`);
    await cashIs(500, 550, 'unposted vouchers and entry change the live balance only');
    const draftEntry = await write('999', { status: 'draft' });
    await cashIs(500, 550, 'a draft changes nothing');
    const edited = await write('25', { id: je1.id });
    assert(edited.id === je1.id && edited.entryNumber === 'MJ0001', 'editing keeps the entry and its number');
    await cashIs(500, 545, 'the edited entry replaces its live effect');

    const financialDay = { fromDate: '2026-12-25', toDate: '2026-12-25' };
    const financialPreview = await caller.dailyPosting.preview(financialDay);
    assert(financialPreview.excluded.length === 1 && financialPreview.excluded[0].id === draftEntry.id, 'the draft entry is excluded');
    const financialRun = await caller.dailyPosting.run(financialDay);
    assert(financialRun.completed && financialRun.posted.map((d) => d.type).join() === 'receipt_voucher,payment_voucher,journal_entry', `the posting center posts them, got ${JSON.stringify(financialRun)}`);
    await cashIs(545, 545, 'all posted');
    await refused(() => write('1', { id: je1.id }), 'يجب فك الترحيل', 'editing a posted entry');
    await refused(() => caller.journal.delete({ id: je1.id }), 'يجب فك الترحيل', 'deleting a posted entry');
    await refused(() => caller.paymentVouchers.delete({ id: pv1.id }), 'يجب فك الترحيل', 'deleting a posted payment');
    const undoFinancial = await caller.dailyPosting.undo({ runId: financialRun.runId });
    assert(undoFinancial.undone === 3, `undo, got ${JSON.stringify(undoFinancial)}`);
    await cashIs(500, 545, 'unposted again, live balance unchanged');
    await caller.receiptVouchers.delete({ id: rv2.id });
    await caller.paymentVouchers.delete({ id: pv1.id });
    await caller.journal.delete({ id: je1.id });
    await cashIs(500, 500, 'deleting removes the live effect');
    const finalDraft = await write('7', { id: draftEntry.id });
    assert(finalDraft.id === draftEntry.id && /^JE-\d{4}$/.test(finalDraft.entryNumber), `finishing a draft gives it a JE number, got ${finalDraft.entryNumber}`);
    await caller.journal.delete({ id: draftEntry.id });
    pass('receipts, payments and manual entries save, post, unpost, edit and delete; generated entries are protected');

    // ── Customer and supplier statements ──
    const buyer = Number((await q(client, `INSERT INTO customers (org_id, code, name) VALUES ($1, 'C9', 'Buyer') RETURNING id`, [orgId])).rows[0].id);
    const vendor = Number((await q(client, `INSERT INTO suppliers (org_id, code, name) VALUES ($1, 'V9', 'Vendor') RETURNING id`, [orgId])).rows[0].id);
    const sale = (type: string, date: string, total: number, method: string, breakdown: unknown, postedSale: boolean) => q(client, `INSERT INTO sales_invoices
      (org_id, invoice_number, invoice_type, invoice_date, customer_id, total, payment_method, payment_breakdown, status, is_posted)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'confirmed', $9)`, [orgId, `ST-${type}-${total}`, type, date, buyer, total, method, breakdown ? JSON.stringify(breakdown) : null, postedSale]);
    await caller.partyAccounts.setOpeningBalance({ kind: 'customer', id: buyer, amount: 50 });
    await sale('sale', '2026-11-01', 1000, 'credit', null, true);
    await sale('sale', '2026-12-01', 300, 'cash', { CASH: 100, ACCOUNT: 200 }, false);
    await sale('sale', '2026-12-02', 77, 'cash', { CASH: 77 }, true);
    await sale('return', '2026-12-03', 150, 'credit', null, true);
    await sale('debit_note', '2026-12-03', 10, 'cash', null, true);
    await sale('quote', '2026-12-03', 9999, 'credit', null, false);
    await refused(() => receive('5', { customerId: buyer, supplierId: vendor }), 'وليس الاثنين', 'a voucher for two parties');
    const settled = await receive('400', { customerId: buyer, receivedFrom: 'typed', voucherDate: new Date('2026-12-04') });
    assert(settled.receivedFrom === 'Buyer', 'the voucher takes the customer name');
    const account = await caller.partyAccounts.statement({ kind: 'customer', id: buyer, fromDate: '2026-12-01' });
    assert(near(account.opening, 1050) && account.lines.map((l) => l.balance).join() === '1250,1100,1110,710' && near(account.closing, 710),
      `customer statement: 50 + 1000, +200 on account, -150, +10, -400, got ${JSON.stringify(account)}`);
    const withCash = await caller.partyAccounts.statement({ kind: 'customer', id: buyer, includeCash: true });
    assert(withCash.lines.length === 6 && near(withCash.closing, 710), 'cash invoices can be shown and do not change the balance');
    const customerRow = (await caller.partyAccounts.balances({ kind: 'customer' })).find((r) => r.id === buyer)!;
    // The receipt voucher rule is manual at this point, so it is not posted either.
    assert(near(customerRow.balance, 710) && near(customerRow.unposted, -200), `balance list 710, of which 200 - 400 unposted, got ${JSON.stringify(customerRow)}`);
    const postedRow = (await caller.partyAccounts.balances({ kind: 'customer', postedOnly: true })).find((r) => r.id === buyer)!;
    assert(near(postedRow.balance, 910), `posted balance 50 + 1000 - 150 + 10, got ${postedRow.balance}`);

    const bill = (type: string, total: number, method: string) => q(client, `INSERT INTO purchase_invoices
      (org_id, invoice_number, invoice_type, invoice_date, supplier_id, total, payment_method, status) VALUES ($1, $2, $3, '2026-12-01', $4, $5, $6, 'confirmed')`, [orgId, `SP-${type}-${total}`, type, vendor, total, method]);
    await bill('invoice', 500, 'credit');
    await bill('invoice', 60, 'cash');
    await bill('return', 100, 'credit');
    await caller.paymentVouchers.create({ voucherDate: new Date('2026-12-05'), amount: '150', accountId: cash, contraAccountId: expense, supplierId: vendor } as any);
    const owed = await caller.partyAccounts.statement({ kind: 'supplier', id: vendor });
    assert(owed.lines.map((l) => l.balance).join() === '500,400,250' && near(owed.closing, 250), `supplier statement 500 - 100 - 150, got ${JSON.stringify(owed)}`);
    await q(client, "DELETE FROM sales_invoices WHERE invoice_number LIKE 'ST-%'");
    pass('customer and supplier statements: opening, part paid, returns, vouchers, posted and live balances');

    // ── Inventory counts ──
    const item3 = Number((await q(client, `INSERT INTO products (org_id, code, name, unit, item_type) VALUES ($1, 'SKU-N', 'Counted', 'pcs', 'stock') RETURNING id`, [orgId])).rows[0].id);
    const found3 = Number((await q(client, `INSERT INTO products (org_id, code, name, unit, item_type) VALUES ($1, 'SKU-F', 'Found', 'pcs', 'stock') RETURNING id`, [orgId])).rows[0].id);
    const wh3 = Number((await q(client, `INSERT INTO warehouses (org_id, code, name) VALUES ($1, '003', 'فرع 3') RETURNING id`, [orgId])).rows[0].id);
    await q(client, "INSERT INTO inventory (org_id, product_id, warehouse_id, quantity, avg_cost) VALUES ($1, $2, $3, '20', '10')", [orgId, item3, wh3]);
    const countBook = await createJournal('inventory_count', 'IC', { inventoryAccountId: acc.get('1300'), cogsAccountId: acc.get('5100') });
    await q(client, 'UPDATE document_journals SET warehouse_id = $2 WHERE id = $1', [countBook, wh3]);
    const counted = async () => {
      const row = (await q(client, 'SELECT quantity, unposted_quantity, avg_cost FROM inventory WHERE org_id=$1 AND product_id=$2 AND warehouse_id=$3', [orgId, item3, wh3])).rows[0];
      return `${Number(row.quantity)}/${Number(row.quantity) - Number(row.unposted_quantity)}@${Number(row.avg_cost)}`;
    };
    await caller.postingEngine.setRule({ kind: 'inventory_count', mode: 'manual', allowUnpost: true });
    const countId = await caller.inventoryCount.create({ warehouseId: wh3 });
    const sheet = await caller.inventoryCount.get({ id: countId });
    assert(sheet.countNumber === 'IC0001' && sheet.items.length === 1 && Number(sheet.items[0].systemQuantity) === 20, `count sheet, got ${JSON.stringify(sheet)}`);
    await caller.inventoryCount.updateItem({ id: sheet.items[0].id, actualQuantity: '17' });
    await caller.inventoryCount.addItem({ countId, productId: found3 });
    await refused(() => caller.inventoryCount.addItem({ countId, productId: found3 }), 'موجود في الجرد', 'the same item twice');
    const other = createCallerFactory(appRouter)({ req: {} as any, res: {} as any, user: { id: userId, orgId: orgId + 1, role: 'admin', name: 'x' } as any });
    await refused(() => other.inventoryCount.updateItem({ id: sheet.items[0].id, actualQuantity: '1' }), 'غير موجود', "another organization's count");
    await refused(() => callerAs('cashier', null).inventoryCount.confirm({ id: countId }), 'صلاحية', 'a cashier confirming a count');
    // Five are sold while counting: the count found 3 missing, so 12 remain, not 17.
    await q(client, 'UPDATE inventory SET quantity = quantity - 5 WHERE org_id=$1 AND product_id=$2 AND warehouse_id=$3', [orgId, item3, wh3]);
    await caller.inventoryCount.confirm({ id: countId });
    assert(await counted() === '12/15@10', `the count moves the live stock by the difference, got ${await counted()}`);
    await refused(() => caller.inventoryCount.updateItem({ id: sheet.items[0].id, actualQuantity: '9' }), 'معتمد', 'editing a confirmed count');
    await caller.inventoryCount.reopen({ id: countId });
    assert(await counted() === '15/15@10', 'reopening takes the difference back');
    await caller.inventoryCount.confirm({ id: countId });
    await caller.inventoryCount.post({ id: countId });
    const countEntry = (await q(client, 'SELECT l.account_id, l.debit FROM inventory_counts c JOIN journal_entry_lines l ON l.entry_id = c.generated_journal_entry_id WHERE c.id = $1 ORDER BY l.id', [countId])).rows;
    assert(await counted() === '12/12@10' && Number(countEntry[0].debit) === 30 && countEntry[0].account_id === acc.get('5100'), `shortage 3 x 10 costs 30, got ${await counted()} ${JSON.stringify(countEntry)}`);
    await refused(() => caller.inventoryCount.reopen({ id: countId }), 'فك الترحيل', 'reopening a posted count');
    await caller.inventoryCount.unpost({ id: countId });
    assert(await counted() === '12/15@10', 'unposting keeps the live stock');
    const countRun = await caller.dailyPosting.run({ fromDate: '2000-01-01', toDate: '2100-01-01', typeOrder: ['inventory_count'] });
    assert(countRun.completed && countRun.postedCount === 1, `the posting center posts the count, got ${JSON.stringify(countRun)}`);
    await caller.postingEngine.setBookAccount({ journalIds: [countBook], field: 'cost', accountId: acc.get('5000')! });
    const bookSetup = (await caller.postingEngine.bookAccounts()).types.find((t) => t.type === 'inventory_count')!.books[0];
    assert(bookSetup.accounts.cost === acc.get('5000') && bookSetup.accounts.inventory === acc.get('1300'), `book accounts are set from the posting center, got ${JSON.stringify(bookSetup)}`);
    await refused(() => cashier.postingEngine.setBookAccount({ journalIds: [countBook], field: 'cost', accountId: null }), '', 'a cashier changing accounts');
    pass('inventory counts: difference, reopen, post, unpost, permissions');

    // ── «ضبط مخزون»: a count whose book names them issues what is short as a voucher of its own ──
    {
      await caller.inventoryCount.unpost({ id: countId });
      const adjustOut = await createJournal('stock_issue_items', 'AD', { inventoryAccountId: acc.get('1300'), cogsAccountId: acc.get('5100') });
      const adjustIn = await createJournal('stock_receipt_items', 'AR', { inventoryAccountId: acc.get('1300'), purchaseAccountId: acc.get('5000') });
      await q(client, 'UPDATE document_journals SET warehouse_id = $2 WHERE id = ANY($1)', [[adjustOut, adjustIn], wh3]);
      // As any book: its «دفتر مستند المخزون» names the issue book; the receipt book is its counterpart (same warehouse, same category).
      await q(client, "UPDATE document_journals SET options_config = '{\"category\": \"ضبط مخزون\"}' WHERE id = ANY($1)", [[adjustOut, adjustIn]]);
      await q(client, 'UPDATE document_journals SET issuance_config = $2 WHERE id = $1', [countBook, JSON.stringify({ inventoryDocType: 'stock_issue_items', inventoryDocBookId: adjustOut })]);
      await caller.inventoryCount.post({ id: countId });
      const vouchers = (await q(client, "SELECT v.id, v.type, v.voucher_number, v.source_journal_id, v.total_cost, v.generated_journal_entry_id FROM stock_vouchers v WHERE v.source_doc_type = 'inventory_count' AND v.source_doc_id = $1", [countId])).rows;
      assert(vouchers.length === 1 && vouchers[0].type === 'issue' && vouchers[0].source_journal_id === adjustOut && vouchers[0].voucher_number === 'AD0001' && Number(vouchers[0].total_cost) === 30,
        'the shortage is issued on the «ضبط مخزون» book: ' + JSON.stringify(vouchers));
      const lines = (await q(client, 'SELECT account_id, debit, credit FROM journal_entry_lines WHERE entry_id = $1 ORDER BY id', [vouchers[0].generated_journal_entry_id])).rows;
      assert(lines[0].account_id === acc.get('5100') && Number(lines[0].debit) === 30 && lines[1].account_id === acc.get('1300') && Number(lines[1].credit) === 30, 'its entry, by its book: ' + JSON.stringify(lines));
      const count = (await q(client, 'SELECT generated_journal_entry_id FROM inventory_counts WHERE id = $1', [countId])).rows[0];
      assert(count.generated_journal_entry_id === null && await counted() === '12/12@10', 'no entry of the count itself; the stock is posted');
      await caller.inventoryCount.unpost({ id: countId });
      const left = (await q(client, "SELECT (SELECT count(*) FROM stock_vouchers WHERE source_doc_type = 'inventory_count' AND source_doc_id = $1) AS v, (SELECT count(*) FROM journal_entries WHERE id = $2) AS e", [countId, vouchers[0].generated_journal_entry_id])).rows[0];
      assert(Number(left.v) === 0 && Number(left.e) === 0 && await counted() === '12/15@10', 'unposting takes the voucher and its entry away: ' + JSON.stringify(left));
      await q(client, 'UPDATE document_journals SET warehouse_id = NULL WHERE id = $1', [adjustOut]);
      await refused(() => caller.inventoryCount.post({ id: countId }), 'ليس لمخزن الجرد', 'a «ضبط مخزون» book of another warehouse');
      await q(client, 'UPDATE document_journals SET warehouse_id = $2 WHERE id = $1', [adjustOut, wh3]);
      const books = await caller.stockVouchers.books({ type: 'issue' });
      // Every stock book may be chosen by its category (the user's choice), the ordinary ones first.
      const offered = books.find((b) => b.id === adjustOut);
      assert(offered && offered.category === 'ضبط مخزون', 'a «ضبط مخزون» book is offered under its category: ' + JSON.stringify(offered));
      await caller.inventoryCount.post({ id: countId });
    }
    pass('a count issues its shortage on its «ضبط مخزون» book, and unposting takes it back');

    // ── «تقييم المخزون»: the posted quantity's average set to a new cost, the difference entered ──
    {
      const evBook = await createJournal('inventory_revaluation', 'EV', { inventoryAccountId: acc.get('1300'), purchaseAccountId: acc.get('5000') });
      await q(client, 'UPDATE document_journals SET warehouse_id = $2 WHERE id = $1', [evBook, wh3]);
      const avg = async () => Number((await q(client, 'SELECT avg_cost FROM inventory WHERE org_id=$1 AND product_id=$2 AND warehouse_id=$3', [orgId, item3, wh3])).rows[0].avg_cost);
      const revalue = (cost: string) => caller.stockVouchers.create({ type: 'revaluation', warehouseId: wh3, items: [{ productId: item3, quantity: '0', unitCost: cost, totalCost: '0' }] } as any);
      const entryOf = async (id: number) => (await q(client, 'SELECT l.account_id, l.debit, l.credit FROM stock_vouchers v JOIN journal_entry_lines l ON l.entry_id = v.generated_journal_entry_id WHERE v.id = $1 ORDER BY l.id', [id])).rows;
      assert(await counted() === '12/12@10', 'twelve posted at ten: ' + await counted());
      const up = await revalue('12');
      const upRow = (await q(client, 'SELECT is_posted, voucher_number, total_cost FROM stock_vouchers WHERE id = $1', [up.id])).rows[0];
      assert(upRow.is_posted && upRow.voucher_number === 'EV0001' && Number(upRow.total_cost) === 24 && await avg() === 12, 'posted on its book, the average now 12, worth 12 x 2: ' + JSON.stringify(upRow));
      const upEntry = await entryOf(up.id);
      assert(upEntry[0].account_id === acc.get('1300') && Number(upEntry[0].debit) === 24 && upEntry[1].account_id === acc.get('5000') && Number(upEntry[1].credit) === 24, 'a rise: stock debited: ' + JSON.stringify(upEntry));
      assert(await counted() === '12/12@12', 'no quantity moved');
      await caller.stockVouchers.unpost({ id: up.id });
      assert(await avg() === 10, 'unposting puts the old cost back');
      await caller.stockVouchers.delete({ id: up.id });
      const down = await revalue('8');
      const downEntry = await entryOf(down.id);
      assert(await avg() === 8 && downEntry[0].account_id === acc.get('5000') && Number(downEntry[0].debit) === 24 && downEntry[1].account_id === acc.get('1300'), 'a fall: stock credited: ' + JSON.stringify(downEntry));
      await refused(() => caller.stockVouchers.create({ type: 'revaluation', warehouseId: wh3, items: [{ productId: item3, quantity: '0', unitCost: '9', totalCost: '0' }, { productId: item3, quantity: '0', unitCost: '7', totalCost: '0' }] } as any), 'مكرر', 'one item twice');
      await q(client, 'UPDATE inventory SET avg_cost = 9 WHERE org_id=$1 AND product_id=$2 AND warehouse_id=$3', [orgId, item3, wh3]);
      await refused(() => caller.stockVouchers.unpost({ id: down.id }), 'رُحّلت بعده', 'unposting after the cost changed since');
      await q(client, 'UPDATE inventory SET avg_cost = 8 WHERE org_id=$1 AND product_id=$2 AND warehouse_id=$3', [orgId, item3, wh3]);
      await caller.stockVouchers.unpost({ id: down.id });
      await caller.stockVouchers.delete({ id: down.id });
      assert(await avg() === 10 && (await caller.stockVouchers.books({ type: 'revaluation' })).some((b) => b.id === evBook && b.category === 'تقييم'), 'back to ten; the book offered, its category «تقييم»');
    }
    pass('stock revaluation: the average set to a new cost, rise and fall entered, unposting puts it back');

    // ── «تاريخ الجرد»: the book balance at the end of the day; documents not posted up to it hold the count ──
    {
      const yesterday = new Date(Date.now() - 86400000).toLocaleDateString('en-CA');
      // Five came in today, recorded as a posted movement of today.
      await q(client, 'UPDATE inventory SET quantity = quantity + 5 WHERE org_id=$1 AND product_id=$2 AND warehouse_id=$3', [orgId, item3, wh3]);
      const moved = Number((await q(client, "INSERT INTO pending_stock_movements (org_id, source_doc_type, source_doc_id, source_doc_number, movement_date, product_id, warehouse_id, quantity, unit_cost, status) VALUES ($1, 'stock_voucher', 999999, 'TODAY-IN', now(), $2, $3, 5, 10, 'linked') RETURNING id", [orgId, item3, wh3])).rows[0].id);
      const live = Number((await q(client, 'SELECT quantity FROM inventory WHERE org_id=$1 AND product_id=$2 AND warehouse_id=$3', [orgId, item3, wh3])).rows[0].quantity);
      const dated = await caller.inventoryCount.create({ warehouseId: wh3, countDate: yesterday });
      const line = async () => (await caller.inventoryCount.get({ id: dated })).items.find((i) => i.productId === item3)!;
      // Today also has the earlier count's shortage of 3: yesterday ended with 3 more and 5 fewer.
      assert(Number((await line()).systemQuantity) === live - 5 + 3 && (await line()).liveQuantity === live, 'the balance at the end of yesterday leaves out today: ' + JSON.stringify(await line()));
      await caller.inventoryCount.changeDate({ id: dated, countDate: new Date().toLocaleDateString('en-CA') });
      assert(Number((await line()).systemQuantity) === live, 'a count of today takes it in');
      await caller.inventoryCount.changeDate({ id: dated, countDate: yesterday });
      await refused(() => caller.inventoryCount.changeDate({ id: dated, countDate: '2999-01-01' }), 'بعد اليوم', 'a count of a day to come');
      await caller.inventoryCount.updateItem({ id: (await line()).id, actualQuantity: String(live - 5 + 3 - 1), note: 'رف 3' });
      assert(Number((await line()).difference) === -1 && (await line()).note === 'رف 3', 'counted one short, with its note');
      const added = await caller.inventoryCount.addMissing({ id: dated });
      assert(added.added >= 1 && (await caller.inventoryCount.get({ id: dated })).items.some((i) => i.productId === found3), 'items without stock are added: ' + JSON.stringify(added));
      await q(client, "UPDATE pending_stock_movements SET status = 'unposted', movement_date = now() - interval '2 days' WHERE id = $1", [moved]);
      assert((await caller.inventoryCount.get({ id: dated })).unposted.includes('TODAY-IN'), 'the screen names what is not posted');
      await refused(() => caller.inventoryCount.confirm({ id: dated }), 'لم يُرحَّل', 'confirming with a document not posted up to the count date');
      // Against the posted balance: what is not posted is left out, and holds nothing.
      await caller.inventoryCount.changeDate({ id: dated, countDate: yesterday, basis: 'posted' });
      const againstPosted = await line();
      // The five, moved before yesterday and not posted, are in the live balance at its end (20) but not in the posted one.
      assert(Number(againstPosted.systemQuantity) === live + 3 - 5 && (await caller.inventoryCount.get({ id: dated })).basis === 'posted', 'the posted balance leaves out the five not posted: ' + JSON.stringify(againstPosted));
      await caller.inventoryCount.changeDate({ id: dated, countDate: yesterday, basis: 'live' });
      await q(client, 'DELETE FROM pending_stock_movements WHERE id = $1', [moved]);
      await q(client, 'UPDATE inventory SET quantity = quantity - 5 WHERE org_id=$1 AND product_id=$2 AND warehouse_id=$3', [orgId, item3, wh3]);
      await caller.inventoryCount.delete({ id: dated });
    }
    pass('count date: the balance at its end, notes, items without stock, documents not posted hold it');

    // ── The count sheet's places, the sale price valuation, the result and the item's movements ──
    {
      await caller.inventoryCount.changePlace({ productId: item3, warehouseId: wh3, shelf: 'رف 7', order: 2 });
      await q(client, 'UPDATE products SET sale_price = 15 WHERE id = $1', [item3]);
      const priceAccount = acc.get('4100')!;
      const config = (await q(client, 'SELECT issuance_config FROM document_journals WHERE id = $1', [countBook])).rows[0].issuance_config;
      // The sale price values the count when its book has the link «فرق تسعير الجرد».
      await q(client, 'UPDATE document_journals SET payment_types_config = $2 WHERE id = $1', [countBook, JSON.stringify({ accountLinks: [{ postingName: 'COUNT_PRICE_DIFF', postingSide: 'credit', accountId: priceAccount }] })]);
      const sheet2 = await caller.inventoryCount.create({ warehouseId: wh3 });
      const got = await caller.inventoryCount.get({ id: sheet2 });
      const mine = got.items.find((i) => i.productId === item3)!;
      assert(mine.shelf === 'رف 7' && mine.turn === 2 && got.items[0].productId === item3 && mine.salePrice === 15 && got.issued.atSale && got.issued.out?.numberPrefix === 'AD', 'its place first, its price, and what it will issue: ' + JSON.stringify({ mine, issued: got.issued }));
      await caller.inventoryCount.updateItem({ id: mine.id, actualQuantity: String(Number(mine.systemQuantity) - 1) });
      await caller.inventoryCount.confirm({ id: sheet2 });
      await caller.inventoryCount.post({ id: sheet2 });
      const posted = await caller.inventoryCount.get({ id: sheet2 });
      const issue = posted.vouchers.find((v) => v.type === 'issue')!;
      const lines = (await q(client, "SELECT l.account_id, l.debit, l.credit FROM stock_vouchers v JOIN journal_entry_lines l ON l.entry_id = v.generated_journal_entry_id WHERE v.id = $1 ORDER BY l.id", [issue.id])).rows;
      assert(lines.length === 4 && Number(lines[2].debit) === 5 && lines[2].account_id === acc.get('5100') && lines[3].account_id === priceAccount && Number(lines[3].credit) === 5,
        'a shortage of one at cost 10 and price 15 adds 5 against the price account: ' + JSON.stringify(lines));
      const result = (await caller.inventoryCount.results({ warehouseId: wh3 })).find((r) => r.id === sheet2)!;
      assert(result.shortQty === 1 && result.shortCost === 10 && result.shortSale === 15 && result.vouchers.includes('AD'), 'the result: ' + JSON.stringify(result));
      const moves = await caller.inventoryCount.movements({ productId: item3, warehouseId: wh3 });
      assert(moves.lines.length > 0 && Math.abs(moves.lines[moves.lines.length - 1].balance - moves.live) < 0.0001, 'the movements end at the live balance: ' + JSON.stringify(moves).slice(0, 300));
      await caller.inventoryCount.unpost({ id: sheet2 });
      await caller.inventoryCount.reopen({ id: sheet2 });
      await caller.inventoryCount.delete({ id: sheet2 });
      await q(client, 'UPDATE document_journals SET issuance_config = $2, payment_types_config = NULL WHERE id = $1', [countBook, JSON.stringify(config)]);
    }
    pass('count sheet places, sale price valuation, count result and item movements');

    // ── Old phase-two entries cannot duplicate what posting already entered ──
    const cogsAgain = await caller.posting.previewPostSalesCOGS({});
    const inventoryAgain = await caller.posting.previewPostPurchasesToInventory({});
    assert(cogsAgain.count === 0 && inventoryAgain.count === 0, `phase two must find nothing to enter again, got ${cogsAgain.count}/${inventoryAgain.count}`);
    pass('phase-two screens do not enter cost or stock twice');

    // ── Currencies: documents keep theirs, the books are in the base currency ──
    await caller.currencies.seedDefaults();
    const currency = async (code: string) => (await caller.currencies.list()).find((c) => c.code === code)!;
    const usd = await currency('USD');
    const sar = await currency('SAR');
    await refused(() => caller.currencies.update({ id: usd.id, isBase: true }), 'لا يمكن تغيير العملة الأساسية', 'changing the base under recorded documents');
    await refused(() => caller.currencies.update({ id: sar.id, isBase: false }), 'عملة أساسية', 'leaving no base currency');
    await refused(() => caller.currencies.setActive({ id: sar.id, isActive: false }), 'لا يمكن إيقاف', 'stopping the base');
    await refused(() => caller.currencies.update({ id: usd.id, exchangeRate: '0' }), 'أكبر من صفر', 'a zero rate');
    await refused(() => cashier.currencies.update({ id: usd.id, exchangeRate: '9' }), '', 'a cashier changing a rate');
    const usdItem = Number((await q(client, `INSERT INTO products (org_id, code, name, unit, item_type) VALUES ($1, 'USD-IT', 'Dollar Item', 'pcs', 'stock') RETURNING id`, [orgId])).rows[0].id);
    const usdSupplier = Number((await q(client, `INSERT INTO suppliers (org_id, code, name) VALUES ($1, 'S-USD', 'Dollar Supplier') RETURNING id`, [orgId])).rows[0].id);
    const dollars = { currency: 'USD', warehouseId, status: 'confirmed', subtotal: '100', total: '100', paidAmount: '100',
      paymentMethod: 'cash', items: [{ productId: usdItem, productName: 'Dollar Item', unit: 'pcs', quantity: '10', unitPrice: '10', total: '100' }] };
    const usdBuy = await caller.purchases.create({ ...dollars, invoiceNumber: 'USD-P', invoiceDate: '2026-12-07', supplierId: usdSupplier, journalId: purchaseBook } as any);
    assert(Number(usdBuy.baseRate) === 3.75 && Number(usdBuy.total) === 100, `the listed rate is kept with the invoice, got ${usdBuy.baseRate}`);
    if (!usdBuy.isPosted) await caller.posting.postPurchaseInvoice({ invoiceId: usdBuy.id });
    const entryDebit = async (table: string, id: number) => Number((await q(client, `SELECT sum(l.debit) AS d FROM ${table} d JOIN journal_entry_lines l ON l.entry_id = d.posted_journal_entry_id WHERE d.id = $1`, [id])).rows[0].d);
    const usdStock = (await q(client, 'SELECT avg_cost FROM inventory WHERE product_id = $1', [usdItem])).rows[0];
    assert(await entryDebit('purchase_invoices', usdBuy.id) === 375 && Number(usdStock.avg_cost) === 37.5, `100 dollars are entered as 375 and cost 37.5 each, got ${usdStock.avg_cost}`);
    const usdAccount = await caller.partyAccounts.statement({ kind: 'supplier', id: usdSupplier, includeCash: true });
    assert(JSON.stringify(usdAccount).includes('375'), 'the supplier statement is in the base currency');
    const usdSale = await caller.salesInvoices.create({ ...dollars, exchangeRate: '3.8', paymentBreakdown: { CASH: 100 }, invoiceNumber: 'x', invoiceType: 'sale', invoiceDate: '2026-12-07', customerId, customerName: 'Cost Customer', journalId: salesBook } as any);
    if (!usdSale.isPosted) await caller.posting.postSalesInvoice({ invoiceId: usdSale.id });
    assert(await entryDebit('sales_invoices', usdSale.id) === 380, 'a typed rate is the one applied');
    await refused(() => caller.currencies.delete({ id: usd.id }), 'مستخدمة', 'deleting a used currency');
    const gbp = await currency('GBP');
    await caller.currencies.setActive({ id: gbp.id, isActive: false });
    await refused(() => caller.purchases.create({ ...dollars, currency: 'GBP', invoiceNumber: 'GBP-P', invoiceDate: '2026-12-07', journalId: purchaseBook } as any), 'موقوفة', 'a stopped currency on a new invoice');
    await caller.currencies.delete({ id: gbp.id });
    assert(!await currency('GBP'), 'an unused currency is deleted');
    // ── A branch in its own currency ──
    const gulf = Number((await q(client, `INSERT INTO warehouses (org_id, code, name) VALUES ($1, '009', 'Dollar Branch') RETURNING id`, [orgId])).rows[0].id);
    const receivable = Number((await q(client, `INSERT INTO chart_of_accounts (org_id, code, name, account_type) VALUES ($1, '1200', 'Receivable', 'asset') RETURNING id`, [orgId])).rows[0].id);
    const fxAccount = Number((await q(client, `INSERT INTO chart_of_accounts (org_id, code, name, account_type) VALUES ($1, '4900', 'Exchange', 'income') RETURNING id`, [orgId])).rows[0].id);
    const gulfSales = await createJournal('sales_invoice', 'GS', {
      paymentTypesConfig: { types: [{ id: 'credit', codeEn: 'credit' }], accountLinks: [
        { accountId: receivable, postingName: 'CUSTOMER_RECEIVABLE', postingSide: 'debit', description: 'AR' },
        { accountId: acc.get('4100'), postingName: 'NETSALES', postingSide: 'credit', description: 'Sales' },
      ] },
      issuanceConfig: { journalEntryType: 'journal_entry', journalBookId: salesEntryBook, inventoryDocType: 'stock_issue_items', inventoryDocBookId: issueBook },
    });
    const gulfReceipts = await createJournal('receipt_voucher', 'GR');
    await q(client, 'UPDATE document_journals SET warehouse_id = $1 WHERE id = ANY($2)', [gulf, [gulfSales, gulfReceipts]]);
    await caller.currencies.setBranches({ id: usd.id, warehouseIds: [gulf] });
    const gulfBook = async () => (await q(client, 'SELECT default_currency FROM document_journals WHERE id = $1', [gulfReceipts])).rows[0].default_currency;
    assert(await gulfBook() === 'USD', "the branch's books take its currency");
    await caller.documentJournals.update({ id: gulfReceipts, name: 'Gulf receipts' } as any);
    assert(await gulfBook() === 'USD', 'saving a book keeps its currency');
    await refused(() => caller.currencies.setActive({ id: usd.id, isActive: false }), 'عملة', "stopping a branch's currency");
    const service = Number((await q(client, `INSERT INTO products (org_id, code, name, unit, item_type) VALUES ($1, 'SRV-1', 'Service', 'pcs', 'service') RETURNING id`, [orgId])).rows[0].id);
    const gulfCustomer = Number((await q(client, `INSERT INTO customers (org_id, code, name) VALUES ($1, 'C-GULF', 'Gulf Customer') RETURNING id`, [orgId])).rows[0].id);
    const gulfSale = await caller.salesInvoices.create({ currency: 'USD', warehouseId: gulf, journalId: gulfSales, invoiceNumber: 'x', invoiceType: 'sale', invoiceDate: '2026-12-07',
      customerId: gulfCustomer, customerName: 'Gulf Customer', subtotal: '100', total: '100', paidAmount: '0', remainingAmount: '100', paymentMethod: 'credit', status: 'confirmed',
      items: [{ productId: service, productName: 'Service', unit: 'pcs', quantity: '1', unitPrice: '100', total: '100' }] } as any);
    if (!gulfSale.isPosted) await caller.posting.postSalesInvoice({ invoiceId: gulfSale.id });
    // The rate rises to 4 before the customer pays 60, then 40.
    await caller.currencies.update({ id: usd.id, exchangeRate: '4' });
    await caller.postingEngine.setRule({ kind: 'receipt_voucher', mode: 'manual', allowUnpost: true });
    const collect = (amount: string) => caller.receiptVouchers.create({ voucherDate: new Date('2026-12-07'), amount, accountId: acc.get('1100')!, contraAccountId: receivable, customerId: gulfCustomer, journalId: gulfReceipts } as any);
    const paid = await collect('60');
    assert(paid.currency === 'USD' && Number(paid.baseRate) === 4, `a voucher takes its branch's currency and today's rate, got ${paid.currency} ${paid.baseRate}`);
    await refused(() => caller.receiptVouchers.post({ id: paid.id }), 'حساب فروق العملة', 'posting a difference with no account');
    await caller.postingEngine.setFxAccount({ accountId: fxAccount });
    await caller.receiptVouchers.post({ id: paid.id });
    await caller.receiptVouchers.post({ id: (await collect('40')).id });
    const balanceOf = async (accountId: number, view: { warehouseId?: number; currency?: string }) => {
      const row = (await caller.accounting.trialBalance(view)).find((r) => r.accountId === accountId)!;
      return Number(((row.closingBalanceType === 'debit' ? 1 : -1) * row.closingBalance).toFixed(2));
    };
    const books = { warehouseId: gulf };
    const own = { warehouseId: gulf, currency: 'USD' };
    assert(await balanceOf(receivable, books) === 0 && await balanceOf(fxAccount, books) === -25 && await balanceOf(acc.get('1100')!, books) === 400,
      `100 dollars sold at 3.75 and collected at 4 gain 25, got ${await balanceOf(receivable, books)} ${await balanceOf(fxAccount, books)}`);
    assert(await balanceOf(receivable, own) === 0 && await balanceOf(fxAccount, own) === 0 && await balanceOf(acc.get('1100')!, own) === 100 && await balanceOf(acc.get('4100')!, own) === -100,
      `the branch itself sees 100 dollars, got ${await balanceOf(acc.get('1100')!, own)} ${await balanceOf(acc.get('4100')!, own)}`);
    assert(await balanceOf(fxAccount, { currency: 'USD' }) === -6.25, 'the whole organization can be shown in another currency');
    const gulfStatement = (await caller.partyAccounts.balances({ kind: 'customer' })).find((r) => r.id === gulfCustomer)!;
    assert(Math.abs(gulfStatement.balance) < 0.005, `the customer is settled, got ${gulfStatement.balance}`);
    await caller.receiptVouchers.unpost({ id: paid.id });
    assert(await balanceOf(fxAccount, books) === -10, 'unposting takes its difference back');
    await caller.receiptVouchers.post({ id: paid.id });
    await caller.products.setBranchPrice({ id: service, warehouseId: gulf, price: '30' });
    assert((await caller.products.list()).find((p) => p.id === service)!.branchPrices[String(gulf)] === '30', 'a branch has its own price');
    await caller.currencies.update({ id: usd.id, exchangeRate: '3.75' });
    pass('branch currency: books, vouchers, exchange differences, trial balance, prices');
    // A new organization can still choose its base; the rates follow it.
    const freshOrg = Number((await q(client, `INSERT INTO organizations (code, name, status) VALUES ('CUR-ORG', 'Cur', 'trial') RETURNING id`)).rows[0].id);
    const fresh = createCallerFactory(appRouter)({ req: {} as any, res: {} as any, user: { id: userId, orgId: freshOrg, role: 'admin', name: 'x' } as any });
    await fresh.currencies.seedDefaults();
    await fresh.currencies.update({ id: (await fresh.currencies.list()).find((c) => c.code === 'USD')!.id, isBase: true });
    const rates = Object.fromEntries((await fresh.currencies.list()).map((c) => [c.code + (c.isBase ? '*' : ''), Number(c.exchangeRate)]));
    assert(rates['USD*'] === 1 && rates.SAR === 0.266667 && rates.EUR === 1.093333, `rates follow the new base, got ${JSON.stringify(rates)}`);
    // Choosing the country sets the currency, until amounts are recorded.
    const uaeOrg = Number((await q(client, `INSERT INTO organizations (code, name, status) VALUES ('UAE-ORG', 'Uae', 'trial') RETURNING id`)).rows[0].id);
    const uae = createCallerFactory(appRouter)({ req: {} as any, res: {} as any, user: { id: userId, orgId: uaeOrg, role: 'admin', name: 'x' } as any });
    const inUae = await uae.orgs.updateCurrent({ legalName: 'Uae', country: 'الإمارات العربية المتحدة' });
    const uaeRates = Object.fromEntries((await uae.currencies.list()).map((c) => [c.code + (c.isBase ? '*' : ''), Number(Number(c.exchangeRate).toFixed(4))]));
    assert(inUae.currency?.changed && uaeRates['AED*'] === 1 && uaeRates.USD === 3.6725, `the UAE uses the dirham, got ${JSON.stringify(uaeRates)}`);
    await uae.orgs.updateCurrent({ legalName: 'Uae', country: 'الكويت' });
    assert((await uae.currencies.getBase())?.code === 'KWD' && (await uae.currencies.list()).filter((c) => c.isBase).length === 1, 'a currency not listed yet is added');
    const moved = await caller.orgs.updateCurrent({ legalName: 'Cost Test', country: 'الكويت' });
    assert(moved.currency?.changed === false && (await caller.currencies.getBase())?.code === 'SAR', 'recorded amounts keep their base currency');
    pass('currencies: rules, conversion in entries, cost and statements');

    // ── Fiscal years ──
    const fyOrg = Number((await q(client, `INSERT INTO organizations (code, name, status) VALUES ('FY-ORG', 'Fy', 'trial') RETURNING id`)).rows[0].id);
    const fyAccounts = new Map((await q(client, `INSERT INTO chart_of_accounts (org_id, code, name, account_type) VALUES
      ($1, 'C', 'Cash', 'assets'), ($1, 'R', 'Revenue', 'revenue'), ($1, 'E', 'Rent', 'expenses'), ($1, 'Q', 'Retained', 'equity') RETURNING id, code`, [fyOrg])).rows.map((r) => [r.code, Number(r.id)]));
    const fyUser = (role: string) => createCallerFactory(appRouter)({ req: {} as any, res: {} as any, user: { id: userId, orgId: fyOrg, role, name: 'x' } as any });
    const fy = fyUser('admin');
    await fy.postingEngine.setRule({ kind: 'journal_entry', mode: 'manual', allowUnpost: true });
    const book = async (day: string, debit: string, credit: string, amount: string) => fy.journal.create({ entryDate: day, totalDebit: amount, totalCredit: amount, status: 'posted',
      lines: [{ accountId: fyAccounts.get(debit)!, debit: amount }, { accountId: fyAccounts.get(credit)!, credit: amount }] });
    const thisYear = new Date().getFullYear();
    const [y1, y2] = [thisYear - 2, thisYear - 1];
    for (const [day, debit, credit, amount] of [[`${y1}-03-01`, 'C', 'R', '1000'], [`${y1}-12-31`, 'E', 'C', '400'], [`${y2}-05-01`, 'C', 'R', '300']]) {
      await fy.journal.post({ id: (await book(day, debit, credit, amount)).id });
    }
    const late = await book(`${y1}-06-01`, 'E', 'C', '100');
    const yearOf = async (value: number) => Object.fromEntries((await fy.accounting.trialBalance({ fromDate: new Date(`${value}-01-01`), toDate: new Date(`${value}-12-31`) }))
      .map((r) => [r.code, `${(r.openingBalanceType === 'debit' ? 1 : -1) * r.openingBalance}/${(r.closingBalanceType === 'debit' ? 1 : -1) * r.closingBalance}`]));
    const retainedAccountId = fyAccounts.get('Q')!;
    await refused(() => fy.fiscalPeriods.closeYear({ end: `${y2}-12-31`, retainedAccountId }), `أقفل سنة ${y1}`, 'closing years out of order');
    await refused(() => fy.fiscalPeriods.closeYear({ end: `${thisYear}-12-31`, retainedAccountId }), 'لم تنتهِ', 'closing the running year');
    await refused(() => fy.fiscalPeriods.closeYear({ end: `${y1}-12-31`, retainedAccountId }), '1 مستند غير مرحَّل', 'closing a year with unposted documents');
    await refused(() => fy.fiscalPeriods.closeMonth({ month: `${y1}-06` }), 'غير مرحَّل', 'closing a month with unposted documents');
    assert((await fy.postingEngine.rules()).settings.closedUntil === null, 'a refused closing locks nothing');
    await fy.journal.post({ id: late.id });
    assert((await fy.fiscalPeriods.preview({ end: `${y1}-12-31` })).retainedAccountId === null, 'no retained account chosen yet');
    await refused(() => fy.fiscalPeriods.setRetainedAccount({ accountId: fyAccounts.get('C')! }), 'حقوق الملكية', 'retained earnings in a cash account');
    await fy.fiscalPeriods.setRetainedAccount({ accountId: retainedAccountId });
    const seen = await fy.fiscalPeriods.preview({ end: `${y1}-12-31` });
    assert(seen.retainedAccountId === retainedAccountId, 'the closing uses the chosen retained account');
    assert(seen.revenue === 1000 && seen.expenses === 500 && seen.netProfit === 500 && seen.waitingCount === 0, `preview, got ${JSON.stringify(seen)}`);
    await fy.fiscalPeriods.closeMonth({ month: `${y1}-02` });
    await refused(() => book(`${y1}-02-10`, 'E', 'C', '1'), 'الفترة مقفولة', 'saving in a closed month');
    await fy.fiscalPeriods.openMonth({ month: `${y1}-02` });
    await refused(() => fyUser('cashier').fiscalPeriods.closeYear({ end: `${y1}-12-31`, retainedAccountId }), '', 'a cashier closing a year');
    await fy.fiscalPeriods.closeYear({ end: `${y1}-12-31`, retainedAccountId });
    const closedYear = await yearOf(y1);
    const nextYear = await yearOf(y2);
    assert(closedYear.R === '0/-1000' && closedYear.E === '0/500', `a closed year still shows its revenue and expenses, got ${JSON.stringify(closedYear)}`);
    assert(nextYear.R === '0/-300' && nextYear.E === '0/0' && nextYear.Q === '-500/-500' && nextYear.C === '500/800', `balances carry over, revenue and expenses start at zero, got ${JSON.stringify(nextYear)}`);
    await refused(() => book(`${y1}-12-31`, 'E', 'C', '1'), 'الفترة مقفولة', 'saving in a closed year');
    await refused(() => fy.journal.unpost({ id: late.id }), 'الفترة مقفولة', 'unposting in a closed year');
    await refused(() => fy.fiscalPeriods.openMonth({ month: `${y1}-12` }), 'افتح السنة', 'opening a month of a closed year');
    await refused(() => fy.postingEngine.setSettings({ closedUntil: null, requirePostedStock: false }), 'مقفولة', 'unlocking a closed year from the posting rules');
    await fy.fiscalPeriods.closeYear({ end: `${y2}-12-31`, retainedAccountId });
    await refused(() => fy.fiscalPeriods.reopenYear({ end: `${y1}-12-31` }), `افتح سنة ${y2}`, 'reopening an earlier year first');
    await fy.fiscalPeriods.reopenYear({ end: `${y2}-12-31` });
    await fy.fiscalPeriods.reopenYear({ end: `${y1}-12-31` });
    await fy.journal.post({ id: (await book(`${y1}-07-01`, 'E', 'C', '50')).id });
    await fy.fiscalPeriods.closeYear({ end: `${y1}-12-31`, retainedAccountId });
    const corrected = await yearOf(y2);
    assert(corrected.Q === '-450/-450' && corrected.C === '450/750', `correcting a reopened year corrects the next one, got ${JSON.stringify(corrected)}`);
    pass('fiscal years: checks, months, closing entry, carried balances, reopening');

    // ── Income statement and balance sheet ──
    const { balanceSheet, incomeStatement } = await import('../../client-app/src/modules/accounting/pages/financialStatements.js');
    const rowsOfYear = (value: number, postedOnly = true) => fy.accounting.trialBalance({ fromDate: new Date(`${value}-01-01`), toDate: new Date(`${value}-12-31`), postedOnly });
    const amountOf = (lines: Array<{ label: string; value?: number }>, label: string) => lines.find((l) => l.label === label)?.value;
    const waitingEntry = await book(`${y2}-08-01`, 'E', 'C', '20');
    const [closedRows, openRows] = [await rowsOfYear(y1), await rowsOfYear(y2)];
    const compared = incomeStatement(openRows, closedRows, true);
    assert(compared.net[0] === 300 && compared.net[1] === 450, `net profit and the year before, got ${compared.net}`);
    assert(incomeStatement(await rowsOfYear(y2, false), [], false).net[0] === 280, 'unposted documents count only when asked for');
    assert(await fy.accounting.unpostedCount({ toDate: new Date(`${y2}-12-31`) }) === 1, 'unposted documents are counted');
    const atClosed = balanceSheet(closedRows, [], false);
    assert(atClosed.difference === 0 && amountOf(atClosed.funding, 'أرباح (خسائر) السنة') === 450, `a closed year balances with its own profit, got ${JSON.stringify(atClosed)}`);
    const atOpen = balanceSheet(openRows, [], false);
    assert(atOpen.difference === 0 && amountOf(atOpen.assets, 'إجمالي الأصول') === 750 && amountOf(atOpen.funding, 'Retained') === 450, `the next year carries it, got ${JSON.stringify(atOpen)}`);
    const { cashFlows } = await import('../../client-app/src/modules/accounting/pages/financialStatements.js');
    const flowLines = cashFlows(openRows, closedRows, true).lines;
    const cashOf = (label: string) => { const line = flowLines.find((l) => l.label === label); return line && `${line.value}/${line.previous}`; };
    assert(cashOf('المحصّل من العملاء والمبيعات') === '300/1000' && cashOf('المصروفات المدفوعة') === '0/-550'
      && cashOf('صافي التغير في النقدية') === '300/450' && cashOf('رصيد النقدية أول الفترة') === '450/0' && cashOf('رصيد النقدية آخر الفترة') === '750/450'
      && !flowLines.some((l) => l.label.startsWith('قيود')), `cash flows, got ${JSON.stringify(flowLines.map((l) => [l.label, l.value, l.previous]))}`);
    await fy.fiscalPeriods.reopenYear({ end: `${y1}-12-31` });
    const unclosed = balanceSheet(await rowsOfYear(y2), [], false);
    assert(unclosed.difference === 0 && amountOf(unclosed.funding, 'أرباح (خسائر) سنوات لم تُقفل') === 450, 'profit of a year not closed yet is shown apart');
    await fy.journal.post({ id: waitingEntry.id });
    await q(client, `UPDATE chart_of_accounts SET is_active = false WHERE org_id = $1 AND code = 'C'`, [fyOrg]);
    assert(balanceSheet(await rowsOfYear(y2), [], false).difference === 0, 'a stopped account with a balance still counts');

    // ── A fiscal year from July to June ──
    await q(client, `UPDATE chart_of_accounts SET is_active = true WHERE org_id = $1`, [fyOrg]);
    await fy.fiscalPeriods.setYearDates({ end: `${y1}-12-31`, from: `${y1 - 1}-07-01`, to: `${y1}-06-30` });
    const julyYears = (await fy.fiscalPeriods.list()).years;
    const oldest = julyYears.at(-1)!;
    assert(oldest.label === `${y1 - 1}/${y1}` && oldest.from === `${y1 - 1}-07-01` && oldest.to === `${y1}-06-30` && oldest.canClose, `July years, got ${JSON.stringify(oldest)}`);
    const branchId = Number((await q(client, `INSERT INTO warehouses (org_id, code, name) VALUES ($1, 'FYB', 'Branch') RETURNING id`, [fyOrg])).rows[0].id);
    const closingBooks = (await q(client, `INSERT INTO document_journals (org_id, code, name, doc_type, number_prefix, warehouse_id) VALUES
      ($1, 'MJ1', 'Entries', 'journal_entry', 'MJ1-', $2), ($1, 'S1', 'Sales', 'sales_invoice', 'S1-', $2) RETURNING id`, [fyOrg, branchId])).rows.map((r) => Number(r.id));
    await refused(() => fy.fiscalPeriods.closeYear({ end: `${y1}-06-30`, retainedAccountId, journalId: closingBooks[1] }), 'دفتر القيد', 'numbering the closing entry from a sales book');
    const closing = await fy.fiscalPeriods.closeYear({ end: `${y1}-06-30`, retainedAccountId, journalId: closingBooks[0], description: 'My note' });
    const closingEntry = await fy.journal.getByNumber({ entryNumber: closing.entryNumber! });
    assert(closing.entryNumber!.startsWith('MJ1-') && closingEntry?.description === 'My note', `closing entry numbered by its book, got ${closing.entryNumber}`);
    assert((await fy.accounting.trialBalance({ warehouseId: branchId })).every((r) => !r.closingBalance), 'the closing entry belongs to no branch');
    await refused(() => fy.fiscalPeriods.setYearDates({ end: `${y2}-06-30`, from: `${y1}-08-01`, to: `${y2}-06-30` }), 'يجب أن تبدأ', 'a gap after a closed year');
    await refused(() => book(`${y1}-06-30`, 'E', 'C', '1'), 'الفترة مقفولة', 'saving on the last day of a closed July year');
    await book(`${y1}-07-01`, 'E', 'C', '1');
    const span = async (from: string, to: string) => fy.accounting.trialBalance({ fromDate: new Date(from), toDate: new Date(to), postedOnly: true });
    const firstHalf = balanceSheet(await span(oldest.from, oldest.to), [], false);
    const secondYear = incomeStatement(await span(`${y1}-07-01`, `${y1 + 1}-06-30`), [], false);
    const afterClosing = balanceSheet(await span(`${y1}-07-01`, `${y1 + 1}-06-30`), [], false);
    assert(firstHalf.difference === 0 && amountOf(firstHalf.funding, 'أرباح (خسائر) السنة') === 900, `closed July year, got ${JSON.stringify(firstHalf.funding)}`);
    assert(secondYear.net[0] === -150 && afterClosing.difference === 0 && amountOf(afterClosing.funding, 'Retained') === 900, `next July year, got ${secondYear.net} ${JSON.stringify(afterClosing.funding)}`);
    await refused(() => fy.postingEngine.setSettings({ closedUntil: `${y1}-06-29`, requirePostedStock: false }), 'مقفولة', 'unlocking part of a closed July year');
    await fy.fiscalPeriods.reopenYear({ end: `${y1}-06-30` });
    assert((await fy.fiscalPeriods.list()).closedUntil === null, 'reopening a July year unlocks it');
    // A short year, then one back to the calendar: two closings ending in one year.
    const refusedDates: Array<[string, string, string]> = [[`${y1}-04-01`, `${y1}-12-31`, 'قبل بداية'], [`${y1}-01-01`, `${y1}-01-01`, 'بعد بدايتها'], [`${y1}-01-01`, `${y2}-12-31`, '18 شهر']];
    for (const [from, to, message] of refusedDates) await refused(() => fy.fiscalPeriods.setYearDates({ end: `${y1}-06-30`, from, to }), message, `year ${from} to ${to}`);
    const firstEntry = await fy.journal.list();
    for (const e of firstEntry.filter((e) => e.status === 'unposted')) await fy.journal.post({ id: e.id });
    await fy.fiscalPeriods.setYearDates({ end: `${y1}-06-30`, from: `${y1}-01-01`, to: `${y1}-06-15` });
    // Each open year has its own length, kept through closing.
    await fy.fiscalPeriods.setYearDates({ end: `${y2}-06-15`, from: `${y1}-06-16`, to: `${y1}-12-31` });
    await refused(() => fy.fiscalPeriods.setYearDates({ end: `${y1}-06-15`, from: `${y1}-01-01`, to: `${y1}-12-31` }), 'التالية', 'a year swallowing the next');
    await fy.fiscalPeriods.addYear();
    const added = (await fy.fiscalPeriods.list()).years[0];
    await refused(() => book(`${thisYear + 2}-01-01`, 'E', 'C', '1'), 'بعد آخر سنة مالية', 'an entry after the last year');
    await refused(() => fy.receiptVouchers.create({ amount: '1', voucherDate: new Date(`${thisYear + 5}-01-01`), accountId: fyAccounts.get('C')!, contraAccountId: fyAccounts.get('R')! }), 'بعد آخر سنة مالية', 'a voucher after the last year');
    await refused(() => book(`${y1 - 1}-12-31`, 'E', 'C', '1'), 'قبل بداية أول سنة', 'an entry before the first year');
    const ahead = await book(`${thisYear + 1}-12-31`, 'E', 'C', '1');
    await refused(() => fy.fiscalPeriods.removeYear({ end: added.to }), 'حركات مسجلة', 'removing a year with movements');
    await refused(() => fy.fiscalPeriods.setYearDates({ end: added.to, from: added.from, to: `${thisYear + 1}-03-31` }), 'حركات مسجلة', 'shortening a year before its movements');
    await fy.journal.delete({ id: ahead.id });
    assert(added.from === `${thisYear + 1}-01-01` && added.canRemove, `added year, got ${JSON.stringify(added)}`);
    await fy.fiscalPeriods.setYearDates({ end: added.to, from: added.from, to: `${thisYear + 1}-03-31` });
    assert((await fy.fiscalPeriods.list()).years[0].to === `${thisYear + 1}-03-31`, 'a coming year can be shorter');
    await fy.fiscalPeriods.removeYear({ end: `${thisYear + 1}-03-31` });
    await refused(() => savePurchase('FUTURE', 1, 1, `${thisYear + 5}-01-01`), 'بعد آخر سنة مالية', 'a purchase after the last year');
    await refused(() => fy.fiscalPeriods.removeYear({ end: `${thisYear}-12-31` }), 'وقبل بدايتها', 'removing the running year');
    await fy.fiscalPeriods.closeYear({ end: `${y1}-06-15`, retainedAccountId });
    const shortYears = (await fy.fiscalPeriods.list()).years.slice(-3).map((r) => r.label);
    assert(JSON.stringify(shortYears) === JSON.stringify([String(y2), `${y1} (حتى ${y1}-12-31)`, `${y1} (حتى ${y1}-06-15)`]), `short years, got ${JSON.stringify(shortYears)}`);
    await fy.fiscalPeriods.closeMonth({ month: `${y1}-07` });
    await fy.fiscalPeriods.openMonth({ month: `${y1}-06` });
    assert((await fy.fiscalPeriods.list()).closedUntil === `${y1}-06-15`, 'opening a month keeps the closed year inside it closed');
    await fy.fiscalPeriods.closeYear({ end: `${y1}-12-31`, retainedAccountId });
    const afterShort = balanceSheet(await rowsOfYear(y2), [], false);
    assert(afterShort.difference === 0 && amountOf(afterShort.funding, 'Retained') === 449, `two short years carried, got ${JSON.stringify(afterShort.funding)}`);
    await fy.fiscalPeriods.reopenYear({ end: `${y1}-12-31` });
    assert((await fy.fiscalPeriods.list()).years.find((r) => r.canClose)!.from === `${y1}-06-16`, 'a reopened year keeps its dates');
    await fy.fiscalPeriods.reopenYear({ end: `${y1}-06-15` });
    pass('fiscal years between any dates: July to June, short years');
    const openingBook = Number((await q(client, `INSERT INTO document_journals (org_id, code, name, doc_type, number_prefix) VALUES ($1, 'OP', 'Opening', 'opening_entry', 'OP-') RETURNING id`, [fyOrg])).rows[0].id);
    const openingEntry = await fy.journal.create({ journalId: openingBook, entryDate: `${y2}-12-01`, totalDebit: '70', totalCredit: '70', status: 'posted',
      lines: [{ accountId: fyAccounts.get('C')!, debit: '70' }, { accountId: fyAccounts.get('Q')!, credit: '70' }] });
    const cashRows = async () => (await fy.accounting.accountStatement({ accountId: fyAccounts.get('C')!, fromDate: new Date(`${y2}-01-01`), toDate: new Date(`${y2}-12-31`) }));
    const unpostedRows = await cashRows();
    await fy.journal.post({ id: openingEntry.id });
    const cashClosing = (await rowsOfYear(y2, false)).find((r) => r.code === 'C')!.closingBalance;
    for (const rows of [unpostedRows, await cashRows()]) {
      assert(openingEntry.entryNumber.startsWith('OP-') && rows[0].voucherType === 'رصيد أول المدة' && Number(rows[0].debit) === 449
        && rows[1].voucherType === 'قيد افتتاحي' && Number(rows[1].debit) === 70, `opening first, got ${JSON.stringify(rows.slice(0, 3))}`);
      assert(rows.reduce((sum, r) => sum + Number(r.debit) - Number(r.credit), 0) === cashClosing, `the statement ends at the trial balance, got ${cashClosing}`);
    }
    pass('account statement: balance brought forward, opening entries first');
    pass('income statement, balance sheet and cash flows: posted, compared, balanced');

    const codeOf = async (username: string, code?: string) => (await fy.users.create({ username, name: username, password: 'x1', role: 'cashier', code })).code;
    assert(await codeOf('u-one') === '001' && await codeOf('u-two', 'CA-07') === 'CA-07' && await codeOf('u-three', '41') === '41' && await codeOf('u-four') === '042', 'user codes number themselves');
    pass('user codes');

    // ── Permissions ──
    const { assertBook, ruleOf } = await import('../src/lib/permissions.js');
    const procedures = (appRouter as any)._def.procedures as Record<string, any>;
    const adminOnly = Object.keys(procedures).filter((path) => procedures[path]._def.type === 'mutation' && !ruleOf(path)).map((path) => path.split('.')[0]);
    // A new router's changes are refused to everyone but administrators until it is given a rule here or in permissions.ts.
    assert([...new Set(adminOnly)].sort().join() === 'appSettings,apps,backup,databases,documentJournals,fiscalPeriods,foundationAdmin,groupMembers,lanAccess,licenseCenter,maintenance,orgs,permissions,postingEngine,setup,sourceCode,sync,uiPrefs,updates,userGroups,users'.split(',').filter((r) => adminOnly.includes(r)).join(), `administrators only: ${[...new Set(adminOnly)].sort()}`);
    const member = async (role: string, name: string) => { const u = (await q(client, `INSERT INTO users (org_id, username, name, password_hash, role) VALUES ($1, $2, $2, 'x', $3) RETURNING *`, [orgId, name, role])).rows[0];
      return { id: Number(u.id), call: createCallerFactory(appRouter)({ req: { headers: {}, socket: {} } as any, res: {} as any, user: { id: Number(u.id), orgId, role, name, passwordStatus: 'set' } as any }) }; };
    const day = new Date().toLocaleDateString('en-CA');
    const entryBy = (who: typeof caller, at = day) => who.journal.create({ entryDate: at, totalDebit: '1', totalCredit: '1', status: 'posted', lines: [{ accountId: acc.get('1100')!, debit: '1' }, { accountId: acc.get('4100')!, credit: '1' }] });
    const viewer = await member('viewer', 'p-viewer'); const seller = await member('cashier', 'p-seller'); const clerk = await member('viewer', 'p-clerk');
    await viewer.call.journal.list();
    for (const [what, run] of Object.entries({
      'an entry': () => entryBy(viewer.call), 'a customer': () => viewer.call.customers.create({ name: 'x' }), 'an account': () => viewer.call.accounts.create({ code: 'z', name: 'z', accountType: 'assets' } as any),
      'a group': () => viewer.call.userGroups.create({ code: 'z', name: 'z' }), 'numbering': () => viewer.call.documentJournals.resetNumbering({ journalId: 1 }),
      'the posting run': () => viewer.call.dailyPosting.run({ } as any), 'its own password': () => viewer.call.users.setAdminPassword({ password: 'a', confirmPassword: 'a' }),
    })) await refused(run, '', `a viewer changing ${what}`);
    await refused(() => seller.call.accounting.trialBalance({}), 'صلاحية عرض', 'a seller reading the trial balance');
    const product = (await q(client, 'SELECT id, sale_price FROM products WHERE org_id = $1 AND sale_price > 0 ORDER BY id LIMIT 1', [orgId])).rows[0] ?? (await q(client, "INSERT INTO products (org_id, name, code, sale_price) VALUES ($1, 'Perm', 'PERM', 100) RETURNING id, sale_price", [orgId])).rows[0];
    const price = Number(product.sale_price);
    const sell = (over: Record<string, unknown> = {}, line: Record<string, unknown> = {}) => seller.call.sales.create({ invoiceNumber: 'PQ', invoiceType: 'quote', invoiceDate: day, warehouseId, subtotal: String(price), total: String(price), status: 'draft',
      items: [{ productId: Number(product.id), productName: 'Perm', quantity: '1', unitPrice: String(price), total: String(price), ...line }], ...over } as any);
    await sell(); await sell({ discountAmount: String(price * 0.1) }, { discountPercent: '10' });
    await refused(() => sell({}, { discountPercent: '11' }), 'أكبر من المسموح', 'a line discount over the limit');
    await refused(() => sell({ discountAmount: String(price * 0.2) }), 'إجمالي الخصم', 'a document discount over the limit');
    await refused(() => sell({}, { unitPrice: String(price * 2) }), 'تعديل السعر', 'another price');
    await refused(() => sell({ invoiceDate: '2026-12-01' }), 'تغيير التاريخ', 'another date');
    // Costs stay on the server for those who may not see them, and survive their edits.
    await q(client, "UPDATE products SET purchase_price = 60 WHERE id = $1", [product.id]);
    const costSeen = async (who: typeof caller) => Number(((await who.products.list({} as any)) as any[]).find((p) => Number(p.id) === Number(product.id))?.purchasePrice);
    assert(await costSeen(caller) === 60 && await costSeen(seller.call) === 0, 'a seller is not sent the cost');
    await caller.permissions.save({ kind: 'user', id: seller.id, rights: { screens: { products: ['view', 'edit'] }, actions: [], approval: [], maxLineDiscount: 0, maxDocDiscount: 0, tiers: [], branches: [], books: [], hidden: [] } });
    const stored = (await q(client, 'SELECT name, code FROM products WHERE id = $1', [product.id])).rows[0];
    await seller.call.products.update({ id: Number(product.id), name: stored.name, sku: stored.code, costPrice: '0', purchasePrice: '0' } as any);
    assert(await costSeen(caller) === 60, 'an edit without the cost keeps it');
    // A group inside a group gives its rights; personal rights are added; approval holds the entry back.
    const rights = { screens: { journal_entry: ['view', 'add'] }, actions: [], approval: ['journal_entry'], maxLineDiscount: 0, maxDocDiscount: 0, tiers: [], branches: [warehouseId], books: [] } as any;
    const outer = await caller.userGroups.create({ code: 'OUT', name: 'Outer' }); const inner = await caller.userGroups.create({ code: 'INN', name: 'Inner' });
    await caller.userGroups.addMember({ groupId: inner.id, memberType: 'user', memberUserId: clerk.id }); await caller.userGroups.addMember({ groupId: outer.id, memberType: 'group', memberGroupId: inner.id });
    await caller.permissions.save({ kind: 'group', id: outer.id, rights });
    await caller.postingEngine.setRule({ kind: 'journal_entry', mode: 'auto', allowUnpost: true });
    const held = await entryBy(clerk.call);
    const liveOf = async (type: string, id: number) => Number((await q(client, 'SELECT count(*) FROM pending_account_movements WHERE source_doc_type = $1 AND source_doc_id = $2', [type, id])).rows[0].count);
    assert(await liveOf('journal_entry', held.id) === 0, 'a waiting entry does not touch the accounts');
    assert(!held.isPosted && (held as any).needsApproval, 'an entry that waits for approval is saved, not posted');
    await refused(() => clerk.call.journal.post({ id: held.id }), 'اعتماد وترحيل', 'approving one\'s own entry');
    assert((await clerk.call.warehouses.list()).length === 1, 'a branch user sees the branch');
    await caller.permissions.save({ kind: 'user', id: clerk.id, rights: { ...rights, screens: { journal_entry: ['post'] }, approval: [], branches: [] } });
    await refused(() => clerk.call.journal.post({ id: held.id }), 'بانتظار الاعتماد', 'posting around the approval');
    const waiting = async (who: typeof caller, id: number) => (await who.approvals.list({ view: 'waiting' })).find((a) => a.documentId === id);
    const asked = (await waiting(caller, held.id))!;
    assert(!await waiting(clerk.call, held.id), 'nobody is asked to approve their own document');
    await refused(() => clerk.call.approvals.approve({ id: asked.id, revision: asked.revision }), 'أنشأته بنفسك', 'approving one\'s own document');
    await refused(() => viewer.call.approvals.approve({ id: asked.id, revision: asked.revision }), 'صلاحية اعتماد', 'approving without the right');
    await refused(() => viewer.call.approvals.details({ id: asked.id }), 'صلاحية عرض', 'reading someone else\'s document');
    assert((await caller.approvals.details({ id: asked.id })).lines.length === 2, 'the approver sees the lines');
    // Sent back with a reason, edited, sent again; a stale approval is refused.
    await caller.approvals.reject({ id: asked.id, revision: asked.revision, reason: 'wrong account' });
    assert((await clerk.call.approvals.count()).returned === 1, 'it comes back to its maker');
    await refused(() => caller.journal.post({ id: held.id }), 'مرفوض', 'posting a rejected entry');
    await caller.permissions.save({ kind: 'user', id: clerk.id, rights: { ...rights, approvalFrom: 0 } });
    const resend = (amount: string) => clerk.call.journal.create({ id: held.id, entryDate: day, totalDebit: amount, totalCredit: amount, status: 'posted', lines: [{ accountId: acc.get('1100')!, debit: amount }, { accountId: acc.get('4100')!, credit: amount }] });
    await resend('2'); const second = (await waiting(caller, held.id))!; await resend('3');
    await refused(() => caller.approvals.approve({ id: second.id, revision: second.revision }), 'اتعدّل', 'approving what was not read');
    const third = (await waiting(caller, held.id))!;
    assert((await caller.approvals.approve({ id: third.id, revision: third.revision })).isPosted, 'approving posts it');
    assert((await q(client, 'SELECT status, total_debit FROM journal_entries WHERE id = $1', [held.id])).rows[0].status === 'posted', 'posted entry');
    await refused(() => caller.approvals.approve({ id: third.id, revision: third.revision }), 'بالفعل', 'approving twice');
    // Only from an amount; vouchers and transfers too.
    const every = { screens: { journal_entry: ['view', 'add'], receipt_voucher: ['view', 'add'], stock_receipt: ['view', 'add'], stock_transfer: ['view', 'add'], purchase_invoice: ['view', 'add'] }, actions: [], approval: ['journal_entry', 'receipt_voucher', 'stock_receipt', 'purchase_invoice'], approvalFrom: 100, maxLineDiscount: 0, maxDocDiscount: 0, tiers: [], branches: [], books: [], hidden: [], off: [] } as any;
    await caller.permissions.save({ kind: 'user', id: clerk.id, rights: every }); await caller.permissions.save({ kind: 'group', id: outer.id, rights: every });
    assert((await entryBy(clerk.call)).isPosted, 'below the amount it posts');
    const receipt = (amount: string, replacedId?: number) => clerk.call.receiptVouchers.create({ voucherDate: new Date(), amount, accountId: acc.get('1100')!, contraAccountId: acc.get('4100')!, replacedId });
    const rv = await receipt('150');
    assert(rv.needsApproval && await liveOf('receipt_voucher', rv.id) === 0, 'a waiting voucher does not touch the accounts');
    assert((await clerk.call.receiptVouchers.list()).find((v) => v.id === rv.id)!.approval === 'pending', 'the list says it waits');
    const changed = await receipt('200', rv.id);
    assert(changed.id === rv.id && changed.voucherNumber === rv.voucherNumber && Number((await waiting(caller, rv.id))!.amount) === 200, 'an edited voucher keeps its number');
    const heldItem = (await q(client, "INSERT INTO products (org_id, name, code, unit, sale_price, purchase_price) VALUES ($1, 'Held', 'HELD', 'pc', 10, 50) RETURNING id", [orgId])).rows[0].id;
    const onHand = async () => Number((await q(client, 'SELECT COALESCE(sum(quantity), 0) AS n FROM inventory WHERE product_id = $1', [heldItem])).rows[0].n);
    const supply = (quantity: string, replacedId?: number) => clerk.call.stockVouchers.create({ type: 'receipt', warehouseId, voucherDate: day, replacedId, items: [{ productId: Number(heldItem), quantity, unitCost: '50', totalCost: '0' }] });
    const sv = await supply('4');
    assert(sv.needsApproval && await onHand() === 0, 'waiting goods are not in stock');
    await supply('5', sv.id);
    const goods = (await caller.approvals.list({ view: 'waiting' })).find((a) => a.table === 'stock' && a.documentId === sv.id)!;
    await caller.approvals.approve({ id: goods.id, revision: goods.revision });
    assert(await onHand() === 5, 'approved goods are, once');
    const pi = await clerk.call.purchases.create({ invoiceNumber: 'P-HELD', invoiceType: 'invoice', invoiceDate: day, warehouseId, journalId: purchaseBook, subtotal: '200', total: '200', status: 'confirmed', items: [{ productId: Number(heldItem), productName: 'Held', quantity: '4', unitPrice: '50', total: '200' }] } as any);
    assert(pi.needsApproval && await onHand() === 5, 'a waiting purchase is not in stock');
    const bought = (await caller.approvals.list({ view: 'waiting' })).find((a) => a.table === 'purchase' && a.documentId === pi.id)!;
    await caller.approvals.approve({ id: bought.id, revision: bought.revision });
    assert(await onHand() === 9, 'an approved purchase is');
    const gone = await receipt('500'); await caller.receiptVouchers.delete({ id: gone.id });
    assert(!(await caller.approvals.list({ view: 'waiting' })).some((a) => a.table === 'receipt' && a.documentId === gone.id), 'a deleted document asks for nothing');
    await caller.permissions.clear({ kind: 'group', id: outer.id }); await caller.permissions.clear({ kind: 'user', id: clerk.id });
    await refused(() => entryBy(clerk.call), 'ليس لديك صلاحية', 'the role again after clearing');
    // A book belongs to whoever it is given to, in itself or on the permissions screen.
    const bookId = Number((await q(client, "INSERT INTO document_journals (org_id, code, name, doc_type, warehouse_id) VALUES ($1, 'LIM', 'Limited', 'journal_entry', $2) RETURNING id", [orgId, warehouseId])).rows[0].id);
    const sees = async (who: typeof caller) => (await who.documentJournals.list({ docType: 'journal_entry' })).some((b) => b.id === bookId);
    const limit = (group: string | null, user: number | null) => q(client, 'UPDATE document_journals SET allowed_user_group = $2, allowed_user_id = $3 WHERE id = $1', [bookId, group, user]);
    assert(await sees(clerk.call) && await sees(seller.call), 'an open book is seen by all');
    await limit(String(inner.id), null);
    assert(await sees(clerk.call) && !await sees(seller.call) && await sees(caller), 'a group book is seen by its members and the administrator');
    await limit(String(outer.id), seller.id);
    assert(await sees(clerk.call) && await sees(seller.call) && !await sees(viewer.call), 'its user or its group, nested ones too');
    await limit(null, null);
    await caller.permissions.save({ kind: 'user', id: clerk.id, rights: { ...rights, approval: [], branches: [], books: [bookId], hidden: [] } });
    assert(await sees(clerk.call) && !await sees(seller.call), 'a book ticked for one user is theirs');
    assert((await caller.documentJournals.givenTo({ journalId: bookId }))[0] === 'p-clerk', 'the book says who it is given to');
    const inBook = (who: typeof caller) => who.journal.create({ journalId: bookId, entryDate: day, totalDebit: '1', totalCredit: '1', status: 'posted', lines: [{ accountId: acc.get('1100')!, debit: '1' }, { accountId: acc.get('4100')!, credit: '1' }] });
    await inBook(clerk.call);
    await refused(() => inBook(seller.call), '', 'saving in a book given to someone else');
    await refused(() => assertBook({ id: seller.id, orgId, role: 'cashier' }, bookId), 'خارج صلاحياتك', 'a book given to someone else');
    // The branch's database owns it: elsewhere it is neither seen nor saved in, whatever the rights.
    await q(client, "UPDATE sync_node SET role = 'center' WHERE id = 1");
    await q(client, "INSERT INTO sync_sites (id, code, name, node_id) VALUES (19, 'B19', 'Branch server', gen_random_uuid())");
    await q(client, 'UPDATE warehouses SET site_id = 19 WHERE id = $1', [warehouseId]);
    assert(!await sees(clerk.call), 'a branch book is not offered at the center');
    await refused(() => inBook(clerk.call), 'تابع لموقع', 'a user saving in a branch book at the center');
    await refused(() => inBook(caller), 'تابع لموقع', 'an administrator saving in a branch book at the center');
    await q(client, 'UPDATE warehouses SET site_id = NULL'); await q(client, 'DELETE FROM sync_sites WHERE id <> 0'); await q(client, "UPDATE sync_node SET role = 'standalone' WHERE id = 1");
    await caller.permissions.clear({ kind: 'user', id: clerk.id });
    // A screen taken away from one user is closed to them, whatever the role gives.
    await viewer.call.journal.list();
    await caller.permissions.save({ kind: 'user', id: viewer.id, rights: { screens: {}, actions: [], approval: [], maxLineDiscount: 0, maxDocDiscount: 0, tiers: [], branches: [], books: [], off: ['journal_entry', 'reports'] } });
    await refused(() => viewer.call.journal.list(), 'صلاحية عرض', 'a screen taken away');
    const of = await caller.permissions.get({ kind: 'user', id: viewer.id });
    assert(!of.effective!.screens.reports && of.inherited.reports?.includes('view') && of.effective!.screens.customers, 'only what was taken away is closed');
    await caller.permissions.clear({ kind: 'user', id: viewer.id });
    // Help services, the assistant and branding read the same rights.
    const { servicePermissions } = await import('../src/lib/permissions.js');
    const servicesOf = (id: number, role: string) => servicePermissions({ id, orgId, role });
    assert(!Object.keys(await servicesOf(viewer.id, 'viewer')).length, 'a role opens no services by itself');
    await caller.permissions.save({ kind: 'user', id: viewer.id, rights: { screens: { hs_gov_links: ['view', 'add'], ai_view_history: ['view'] }, actions: [], approval: [], maxLineDiscount: 0, maxDocDiscount: 0, tiers: [], branches: [], books: [] } });
    const services = await servicesOf(viewer.id, 'viewer');
    assert(services.help_services && services.hs_gov_links && services.hs_links_add && !services.hs_links_delete && services.ai_use && services.ai_view_history && !services.manage_branding, 'services follow the permissions screen');
    // Switches saved by the old user form come over, without losing personal rights.
    await q(client, `UPDATE users SET extra_permissions = '{"help_services":true,"hs_notes":true,"hs_tasks":false,"ai_ask_tasks":true}' WHERE id = ANY($1)`, [[viewer.id, seller.id]]);
    await caller.permissions.clear({ kind: 'user', id: seller.id });
    const oldSwitches = (await import('node:fs')).readFileSync(new URL('../drizzle/0115_service_permissions.sql', import.meta.url), 'utf8');
    await client.query(oldSwitches); await client.query(oldSwitches);
    const [kept, brought] = [await servicesOf(viewer.id, 'viewer'), await servicesOf(seller.id, 'cashier')];
    assert(kept.hs_links_add && kept.hs_notes && brought.hs_notes && !brought.hs_tasks && !brought.ai_use, 'old switches are kept');
    await caller.permissions.clear({ kind: 'user', id: viewer.id }); await caller.permissions.clear({ kind: 'user', id: seller.id });
    // ── Discounts ──
    const dGroup = Number((await q(client, "INSERT INTO product_groups (org_id, name) VALUES ($1, 'D group') RETURNING id", [orgId])).rows[0].id);
    const dProduct = async (code: string, groupId: number | null) => Number((await q(client, 'INSERT INTO products (org_id, name, code, sale_price, group_id) VALUES ($1, $2, $2, 100, $3) RETURNING id', [orgId, code, groupId])).rows[0].id);
    const [dA, dB] = [await dProduct('D-A', dGroup), await dProduct('D-B', null)];
    const dCustomer = Number((await q(client, "INSERT INTO customers (org_id, name) VALUES ($1, 'D customer') RETURNING id", [orgId])).rows[0].id);
    const rule = async (kind: string, terms: Record<string, unknown>) => (await caller.discounts.save({ name: kind, kind: kind as any, state: 'active', terms } as any)).id;
    const off = async (over: Record<string, unknown> = {}, quantity = 1) => (await caller.discounts.calculate({ date: day, warehouseId, customerId: dCustomer, coupon: null, rate: 1, invoiceId: null,
      lines: [{ productId: dA, quantity, price: 100 }, { productId: dB, quantity: 1, price: 100 }], ...over } as any));
    const pct = (r: Awaited<ReturnType<typeof off>>) => r.lines.map((l) => Number(l.percent.toFixed(4))).join();
    assert(pct(await off()) === '0,0', 'no rules, no discount');
    const byCustomer = await rule('customer', { value: 10, customers: [dCustomer] });
    const byGroup = await rule('product', { value: 5, groups: [dGroup] });
    assert(pct(await off()) === '14.5,10', 'one after the other');
    assert(pct(await off({ customerId: null })) === '5,0', 'only for its customer');
    await caller.discounts.saveSettings({ policy: 'highest', cap: 100, belowCost: false, minMargin: 0 }); assert(pct(await off()) === '10,10', 'the highest only');
    await caller.discounts.saveSettings({ policy: 'sequential', cap: 12, belowCost: false, minMargin: 0 }); assert(pct(await off()) === '12,10', 'the cap');
    await caller.discounts.saveSettings({ policy: 'sequential', cap: 100, belowCost: false, minMargin: 0 });
    const byOffer = await rule('offer', { products: [dA], buy: 2, free: 1, exclusive: true });
    const [one, two, five] = [await off({}, 1), await off({}, 2), await off({}, 5)];
    assert(pct(one) === '14.5,10' && !one.free.length && pct(two) === '0,10' && two.free[0].quantity === 1 && five.free[0].quantity === 2, 'buy two, one free, alone on its line');
    for (const id of [byCustomer, byGroup, byOffer]) await caller.discounts.remove({ id });
    const whole = await rule('invoice', { valueType: 'fixed', value: 50, minAmount: 150 });
    assert(pct(await off()) === '25,25' && pct(await off({ lines: [{ productId: dA, quantity: 1, price: 100 }] })) === '0', 'an amount off the invoice, from its minimum');
    assert(pct(await off({ rate: 2, lines: [{ productId: dA, quantity: 1, price: 100 }] })) === '25', 'in the base currency');
    await caller.discounts.remove({ id: whole });
    await refused(() => rule('coupon', { valueType: 'percent', value: 120, code: 'BAD' }), '100%', 'a coupon over 100%');
    await refused(() => rule('product', { value: 5 }), 'اختر صنف', 'a product rule without products');
    const coupon = await rule('coupon', { valueType: 'percent', value: 20, code: 'Save20', maxUses: 1 });
    await refused(() => rule('coupon', { valueType: 'percent', value: 5, code: 'SAVE20' }), 'مستخدم', 'the same code twice');
    assert(pct(await off({ coupon: 'save20' })) === '20,20' && (await off({ coupon: 'nope' })).couponError === 'الكوبون غير موجود', 'a coupon by its code');
    // The seller may give 10%: the rules' 20% passes, a typed 20% does not, and the coupon is used once.
    const dSell = (percent: string, couponCode?: string) => seller.call.sales.create({ invoiceNumber: 'DQ', invoiceType: 'sale', journalId: fullBook, invoiceDate: day, warehouseId, customerId: dCustomer, subtotal: '100', discountAmount: String(percent), total: String(100 - Number(percent)), paidAmount: String(100 - Number(percent)), status: 'paid', couponCode,
      items: [{ productId: dB, productName: 'D-B', quantity: '1', unitPrice: '100', discountPercent: percent, discountAmount: percent, total: String(100 - Number(percent)) }] } as any);
    await q(client, 'INSERT INTO inventory (org_id, product_id, warehouse_id, quantity, avg_cost) VALUES ($1, $2, $3, 10, 30)', [orgId, dB, warehouseId]);
    await refused(() => dSell('20'), 'أكبر من المسموح', 'a typed discount over the limit');
    await refused(() => dSell('30', 'SAVE20'), 'فوق الخصم التلقائي', 'more than the limit above the coupon');
    await dSell('20', 'SAVE20');
    const [dUsed] = await caller.discounts.log();
    assert(Number(dUsed.amount) === 20 && dUsed.name === 'coupon', 'what a rule gave is recorded');
    await refused(() => dSell('20', 'SAVE20'), 'العدد المسموح', 'a coupon used up');
    // A discount agreed in a quotation holds in its invoice, and nothing above it.
    const dQuote = await caller.sales.create({ invoiceNumber: 'DQT', invoiceType: 'quote', invoiceDate: day, warehouseId, customerId: dCustomer, subtotal: '100', discountAmount: '30', total: '70', status: 'confirmed',
      items: [{ productId: dB, productName: 'D-B', quantity: '1', unitPrice: '100', discountPercent: '30', discountAmount: '30', total: '70' }] } as any);
    const fromQuote = (percent: string) => seller.call.sales.create({ invoiceNumber: 'DQI', invoiceType: 'sale', journalId: fullBook, invoiceDate: day, warehouseId, customerId: dCustomer, sourceDocumentId: dQuote.id, subtotal: '100', discountAmount: percent, total: String(100 - Number(percent)), paidAmount: String(100 - Number(percent)), status: 'paid',
      items: [{ productId: dB, productName: 'D-B', quantity: '1', unitPrice: '100', discountPercent: percent, discountAmount: percent, total: String(100 - Number(percent)) }] } as any);
    await refused(() => fromQuote('45'), 'أكبر من المسموح', 'more than the quotation gave'); await fromQuote('30');
    const sold = Number((await q(client, "SELECT sum((total - COALESCE(tax_amount, 0)) * base_rate) AS n FROM sales_invoices WHERE customer_id = $1 AND invoice_type = 'sale'", [dCustomer])).rows[0].n);
    const byTier = await rule('tier', { period: 'year', tiers: [{ name: 'a', minAmount: sold, value: 3 }, { name: 'b', minAmount: sold + 150, value: 6 }] });
    assert(pct(await off()) === '3,3', 'the tier reached by past purchases');
    await caller.discounts.save({ id: byTier, name: 'tier', kind: 'tier', state: 'active', terms: { period: 'year', includeCurrent: true, tiers: [{ name: 'a', minAmount: sold, value: 3 }, { name: 'b', minAmount: sold + 150, value: 6 }] } });
    assert(pct(await off()) === '6,6', 'with this invoice counted');
    await caller.discounts.save({ id: byTier, name: 'tier', kind: 'customer', state: 'active', terms: { value: 90 } }).then(() => assert(false, 'a rule keeps its kind'), () => undefined);
    await rule('customer', { value: 90 });
    assert(pct(await off()) === '90,70', 'never below cost');
    await refused(() => seller.call.discounts.list(), 'صلاحية عرض', 'a seller reading the rules'); await refused(() => seller.call.discounts.remove({ id: coupon }), 'ليس لديك', 'a seller removing a rule');
    await q(client, 'DELETE FROM discount_rules');
    // Customer groups, the product's own discount and limits, drafts, priority, rule caps.
    const gold = await caller.customerGroups.save({ name: 'Gold', customers: [dCustomer] });
    const toGold = await rule('customer', { value: 8, customerGroups: [gold.id] });
    assert(pct(await off()) === '8,8' && pct(await off({ customerId: null })) === '0,0', 'a group discount');
    await refused(() => caller.customerGroups.remove({ id: gold.id }), 'مستخدمة', 'removing a group a rule needs');
    await caller.discounts.save({ id: toGold, name: 'x', kind: 'customer', state: 'draft', terms: { value: 8, customerGroups: [gold.id] } }); assert(pct(await off()) === '0,0', 'a draft gives nothing');
    await caller.discounts.save({ id: toGold, name: 'x', kind: 'customer', state: 'active', terms: { value: 8, maxPct: 4, customerGroups: [gold.id] } }); assert(pct(await off()) === '4,4', 'the rule cap');
    const setOwn = (defaultDiscount: number, maxDiscount: number | null, noPromotions = false) => caller.products.setDiscount({ id: dA, defaultDiscount, maxDiscount, noPromotions });
    await setOwn(10, null); assert(pct(await off()) === '13.6,4', 'the product own discount adds to the customer one');
    await setOwn(5, 6); assert(pct(await off()) === '6,4', 'the product limit');
    await refused(() => setOwn(10, 5), 'أكبر من أقصى', 'a discount over its own limit');
    await setOwn(5, null, true); assert(pct(await off()) === '0,4', 'left out of promotions'); await setOwn(0, null);
    await caller.discounts.remove({ id: toGold });
    // A full line passes its part of a fixed amount on to the others.
    await setOwn(0, 10); const fixed = await rule('invoice', { valueType: 'fixed', value: 50 }); assert(pct(await off()) === '10,40', 'a fixed amount around a limited line'); await caller.discounts.remove({ id: fixed }); await setOwn(0, null);
    // A tier once reached is kept when the rule says so.
    const keeps = (allowDowngrade: boolean) => ({ period: 'all', allowDowngrade, tiers: [{ name: 'low', minAmount: 1, value: 2 }, { name: 'high', minAmount: sold, value: 7 }] });
    const keptRule = await rule('tier', keeps(false)); const { refreshTiers } = await import('../src/services/discounts.js'); await refreshTiers(orgId, dCustomer);
    assert(pct(await off()) === '7,7' && (await caller.discounts.tiers()).find((t) => t.customerId === dCustomer)!.tier!.name === 'high', 'the tier report');
    await q(client, "UPDATE sales_invoices SET total = 5, tax_amount = 0 WHERE customer_id = $1", [dCustomer]); await refreshTiers(orgId, dCustomer);
    assert(pct(await off()) === '7,7', 'the tier is kept');
    await caller.discounts.save({ id: keptRule, name: 'tier', kind: 'tier', state: 'active', terms: keeps(true) }); assert(pct(await off()) === '2,2', 'or goes down with the purchases');
    await q(client, 'DELETE FROM discount_rules');
    // Only for whom it is given, and the free goods of an offer on their own line.
    const forSeller = await rule('customer', { value: 5, users: [seller.id] });
    assert(pct(await off()) === '0,0' && (await seller.call.discounts.calculate({ date: day, warehouseId, customerId: dCustomer, coupon: null, rate: 1, invoiceId: null, lines: [{ productId: dB, quantity: 1, price: 100 }] })).lines[0].percent === 5, 'a discount of one seller');
    await caller.discounts.remove({ id: forSeller });
    await q(client, 'UPDATE inventory SET quantity = 100 WHERE product_id = $1', [dB]);
    const onLine = await rule('offer', { products: [dA], buy: 2, free: 1, asDiscount: true }); const three = await off({}, 3);
    assert(pct(three) === '33.3333,0' && !three.free.length, 'or as a discount on the line'); await caller.discounts.remove({ id: onLine });
    await rule('offer', { products: [dB], buy: 5, free: 1 });
    const sellFree = (free: string, price = '0') => seller.call.sales.create({ invoiceNumber: 'DF', invoiceType: 'sale', journalId: fullBook, invoiceDate: day, warehouseId, customerId: dCustomer, subtotal: '500', total: '500', paidAmount: '500', status: 'paid',
      items: [{ productId: dB, productName: 'D-B', quantity: '5', unitPrice: '100', total: '500' }, { productId: dB, productName: 'D-B free', quantity: free, unitPrice: price, total: '0', isFree: true }] } as any);
    await refused(() => sellFree('2'), 'أكتر من العرض', 'more free goods than the offer'); await refused(() => sellFree('1', '1'), 'من غير سعر', 'a priced free line');
    await sellFree('1');
    assert(Number((await q(client, 'SELECT quantity FROM inventory WHERE product_id = $1', [dB])).rows[0].quantity) === 94, 'free goods leave the stock');
    await q(client, 'DELETE FROM discount_rules');
    // ── Over the limit by approval ──
    const ask = { invoiceDate: day, warehouseId, customerId: dCustomer, discountAmount: '25', reason: 'big customer', items: [{ productId: dB, productName: 'D-B', quantity: '1', unitPrice: '100', discountPercent: '25', discountAmount: '25' }] };
    await refused(() => dSell('25'), 'اطلب موافقة', 'over the limit'); await refused(() => seller.call.sales.requestDiscount({ ...ask, discountAmount: '5', items: [{ ...ask.items[0], discountPercent: '5', discountAmount: '5' }] }), 'في حدود', 'asking for nothing');
    await seller.call.sales.requestDiscount(ask);
    const [request] = await caller.approvals.discountRequests();
    await refused(() => seller.call.approvals.decideDiscount({ id: request.id, approve: true }), 'بنفسك', 'a seller approving');
    assert((await caller.approvals.count()).discounts === 1, 'the approver is told'); await caller.approvals.decideDiscount({ id: request.id, approve: true });
    assert((await seller.call.approvals.count()).ready === 1, 'and the seller after'); await refused(() => dSell('26'), 'اطلب موافقة', 'more than approved');
    await dSell('25'); await refused(() => dSell('25'), 'اطلب موافقة', 'an approval used twice');
    // ── Points ──
    const lSettings = { pointsOn: true, amountPerPoint: 10, pointValue: 0.5, minPoints: 5, cardsOn: false, cardAccountId: null };
    await caller.loyalty.saveSettings(lSettings);
    const lCustomer = Number((await q(client, "INSERT INTO customers (org_id, name) VALUES ($1, 'L customer') RETURNING id", [orgId])).rows[0].id);
    const lSell = (over: Record<string, unknown> = {}, percent = '0', type = 'sale') => caller.sales.create({ invoiceNumber: 'L', invoiceType: type, journalId: fullBook, invoiceDate: day, warehouseId, customerId: lCustomer, subtotal: '200', discountAmount: String(2 * Number(percent)), total: String(200 - 2 * Number(percent)), paidAmount: String(200 - 2 * Number(percent)), status: 'paid',
      items: [{ productId: dB, productName: 'D-B', quantity: '2', unitPrice: '100', discountPercent: percent, discountAmount: String(2 * Number(percent)), total: String(200 - 2 * Number(percent)) }], ...over } as any);
    const points = async () => (await caller.loyalty.customer({ customerId: lCustomer })).points;
    const first = await lSell(); assert(await points() === 20, 'a point for each ten');
    await refused(() => lSell({ redeemPoints: 21 }, '5'), 'بس', 'more points than there are'); await refused(() => lSell({ redeemPoints: 4 }, '1'), 'أقل استبدال', 'under the minimum');
    const withPoints = await caller.discounts.calculate({ date: day, warehouseId, customerId: lCustomer, coupon: null, rate: 1, invoiceId: null, points: 20, lines: [{ productId: dB, quantity: 2, price: 100 }] });
    assert(withPoints.lines[0].percent === 5, 'twenty points are ten off two hundred');
    const spent = await lSell({ redeemPoints: 20 }, '5'); assert(await points() === 19, 'spent, and earned on what was paid');
    await caller.sales.delete({ id: spent.id }); assert(await points() === 20, 'a deleted sale gives them back');
    await caller.loyalty.adjustPoints({ customerId: lCustomer, amount: -5, reason: 'test' }); await refused(() => caller.loyalty.adjustPoints({ customerId: lCustomer, amount: -50, reason: 'test' }), 'أقل', 'below zero'); assert(await points() === 15, 'a correction');
    // ── Gift cards ──
    const cardAccount = Number((await q(client, "INSERT INTO chart_of_accounts (org_id, code, name, account_type, allow_posting, is_parent, is_active) VALUES ($1, '2999', 'Cards', 'liabilities', true, false, true) RETURNING id", [orgId])).rows[0].id);
    await refused(() => caller.loyalty.saveSettings({ ...lSettings, cardsOn: true }), 'حساب', 'cards without an account'); await caller.loyalty.saveSettings({ ...lSettings, cardsOn: true, cardAccountId: cardAccount });
    const card = await caller.loyalty.addCharge({ amount: 150, cashAccountId: acc.get('1100')! });
    const cardBalance = async () => (await caller.loyalty.card({ code: card.code.toLowerCase() }))!.balance; assert(await cardBalance() === 150, 'a charged card');
    const cardOwed = async () => Number((await q(client, 'SELECT COALESCE(sum(l.credit - l.debit), 0) AS n FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_id = $1', [cardAccount])).rows[0].n);
    if (!card.isPosted) await caller.receiptVouchers.post({ id: card.receiptId });
    assert(await cardOwed() === 150, 'the charge is owed, not a sale');
    const payGift = (GIFT: number, giftCard?: string) => lSell({ giftCard, paymentBreakdown: { GIFT, CASH: 200 - GIFT } });
    await refused(() => payGift(100), 'كود', 'a card payment without its code'); await refused(() => payGift(160, card.code), 'رصيد', 'more than the card has');
    const paidByCard = await payGift(100, card.code); assert(await cardBalance() === 50, 'spent from the card');
    await refused(() => caller.receiptVouchers.unpost({ id: card.receiptId }).then(() => caller.receiptVouchers.delete({ id: card.receiptId })), 'اتصرف منه', 'deleting a spent charge');
    const { buildSalesPostingLines } = await import('../src/services/PostingEngine.js');
    const { db: appDb } = await import('../src/db.js'); const { salesInvoices: si } = await import('../src/schema.js'); const { eq: eqq } = await import('drizzle-orm');
    const giftLine = (await buildSalesPostingLines((await appDb.select().from(si).where(eqq(si.id, paidByCard.id)))[0], null, orgId)).lines.find((l) => l.accountId === cardAccount);
    assert(Number(giftLine?.debit) === 100, 'the card account pays its part');
    await caller.sales.delete({ id: paidByCard.id }); assert(await cardBalance() === 150, 'a deleted sale puts it back');
    const wallet = await caller.loyalty.addCharge({ kind: 'wallet', customerId: lCustomer, amount: 10, cashAccountId: acc.get('1100')! });
    await refused(() => caller.loyalty.addCharge({ kind: 'wallet', customerId: lCustomer, amount: 10, cashAccountId: acc.get('1100')! }), 'له محفظة', 'a second wallet');
    await refused(() => lSell({ customerId: dCustomer, giftCard: wallet.code, paymentBreakdown: { GIFT: 5, CASH: 195 } }), 'لعميل تاني', 'another customer wallet');
    void first;
    pass('loyalty: requests, points, cards');
    { // ── Apps ──
      const { APPS, appOfPath, closedApps } = await import('../../client-app/src/shared/lib/apps.js'); const shut = (modules: string[] | null, hidden: string[] = []) => closedApps(modules, hidden); const soon = APPS.filter((a) => a.soon).map((a) => a.id);
      assert(shut(null).join() === soon.join() && shut(['sales']).join() === soon.join(), 'a trial and an old license keep everything'); assert(!shut(['sales', 'pos', 'apps_only']).includes('pos') && shut(['sales', 'pos', 'apps_only']).includes('hr') && !shut(['sales', 'apps_only']).includes('help_services'), 'a listed license'); assert(shut(null, ['sales']).includes('pos'), 'no till without sales'); assert(appOfPath('/sales/pos')?.id === 'pos' && appOfPath('/sales/invoice')?.id === 'sales' && !appOfPath('/cfg/apps') && !appOfPath('/position'), 'paths');
      await caller.apps.setShown({ id: 'pos', shown: false }); assert((await caller.apps.list()).find((a) => a.id === 'pos')!.open === false && (await caller.auth.me() as any).rights.closedApps.includes('pos'), 'hidden'); await refused(() => caller.pos.open({ registerId: 1, cash: 0 }), 'غير مفعّل', 'saving in a hidden app'); await caller.apps.setShown({ id: 'pos', shown: true }); await refused(() => caller.apps.setShown({ id: 'law', shown: true }), 'غير مشمول', 'an app not licensed');
      pass('apps: license, hiding, closed routers');
    }
    { // ── Point of sale ──
      const { posTick } = await import('../src/services/pos.js'); const uuid = () => crypto.randomUUID(); const dayNow = new Date().toLocaleDateString('en-CA'); const psBook = async (type: string, code: string) => Number((await q(client, 'INSERT INTO document_journals (org_id, code, name, doc_type, warehouse_id) VALUES ($1, $2, $2, $3, $4) RETURNING id', [orgId, code, type, warehouseId])).rows[0].id); const book = salesBook; const back = await psBook('sales_return', 'PSR'); await q(client, 'UPDATE document_journals SET payment_types_config = (SELECT payment_types_config FROM document_journals WHERE id = $1) WHERE id = $2', [salesBook, back]);
      for (let i = 0; i < 5; i++) await refused(() => caller.pos.unlock({ password: 'wrong' }), 'غير صحيحة', 'a wrong password'); await refused(() => caller.pos.unlock({ password: 'wrong' }), 'انتظر دقيقة', 'too many');
      const register = { name: 'Till', warehouseId, journalId: book, returnJournalId: back, active: true, settings: { columns: '5', numpad: 'x' } }; await refused(() => caller.pos.saveRegister({ ...register, journalId: back }), 'دفترًا مناسبًا', 'a return book for sales'); const till = (await caller.pos.saveRegister(register)).id; const kept = (await caller.pos.registers()).find((r) => r.id === till)!; assert(kept.settings.columns === '5' && kept.settings.numpad === true && kept.last === null, 'a register, its settings checked');
      const { id: sessionId } = await caller.pos.open({ registerId: till, cash: 100 }); assert((await caller.pos.open({ registerId: till, cash: 5 })).id === sessionId, 'one open session'); const goods = (await caller.pos.till({ sessionId })).products.find((p) => p.stock === null || p.stock >= 0)!;
      await q(client, "INSERT INTO payment_methods (org_id, code, name_ar) SELECT $1, c, c FROM unnest(ARRAY['CASH','CARD','ACCOUNT']) c WHERE NOT EXISTS (SELECT 1 FROM payment_methods WHERE org_id = $1 AND code = c)", [orgId]);
      { // The product card keeps all it shows.
        const made = await caller.products.create({ name: 'Card', sku: 'CARD-1', barcode: 'CARD-BC', itemType: 'خدمة', more: { weight: '5', extDesc1: 'E', price1Tax: true, evil: 'x' } } as any); const row = (await q(client, 'SELECT item_type, notes FROM products WHERE id = $1', [made.id])).rows[0]; const extra = JSON.parse(row.notes); assert(row.item_type === 'service' && extra.weight === '5' && extra.extDesc1 === 'E' && extra.price1Tax === true && !extra.evil, 'the card'); await refused(() => caller.products.create({ name: 'Two', sku: 'CARD-2', barcode: 'CARD-BC' } as any), 'الباركود مسجل', 'a barcode twice'); await caller.products.update({ id: made.id, name: 'Card', sku: 'CARD-1', barcode: 'CARD-BC', itemType: 'مخزون', more: { weight: '6' } } as any); assert((await q(client, 'SELECT item_type FROM products WHERE id = $1', [made.id])).rows[0].item_type === 'stock', 'its type changed'); await caller.products.delete({ id: made.id }); }
      { const dot = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='; const { savePicture } = await import('../src/lib/pictures.js'); const { db: picDb } = await import('../src/db.js'); const put = (image: string | null) => savePicture(picDb, 'product', orgId, goods.id, image); const shown = async () => (await caller.pos.till({ sessionId })).products.find((p) => p.id === goods.id)?.image; await put(dot); const url = await shown(); assert(url?.startsWith(`/api/pictures/product/${goods.id}?v=`), 'a picture'); await put(url!); assert(await shown() === url, 'kept'); const now = await caller.products.setPicture({ id: goods.id, image: dot }); assert(now.image === await shown(), 'kept as chosen'); await refused(() => caller.products.setPicture({ id: 2_000_000_000, image: dot }), 'غير موجود', 'no such product'); await refused(() => put('data:image/svg+xml;base64,AAAA'), 'صورة صالحة', 'not a picture'); await caller.pos.saveCategories([{ name: 'Pic', color: '', groupId: null, image: url }]); assert(!!(await caller.pos.categories())[0].image, 'copied to a category'); await caller.pos.saveCategories([]); await put(null); assert(await shown() === null && Number((await q(client, 'SELECT count(*) AS n FROM pictures WHERE kind = $1', ['product'])).rows[0].n) === 0, 'taken off'); }
      { const there = async () => (await caller.pos.till({ sessionId })).products.find((p) => p.id === goods.id); await caller.pos.saveCategories([{ name: 'Drinks', color: '#112233', groupId: null }, { name: 'Food', color: '', groupId: null }]); const [drinks, food] = await caller.pos.categories(); await caller.pos.setProduct({ id: goods.id, visible: true, categoryId: drinks.id }); assert((await there())?.groupId === drinks.id && (await caller.pos.till({ sessionId })).groups.map((g) => g.name).join() === 'Drinks,Food', 'till categories'); await caller.pos.setProduct({ id: goods.id, visible: false, categoryId: null }); assert(!(await there()), 'off the till');
        const group = Number((await q(client, "INSERT INTO product_groups (org_id, name) VALUES ($1, 'G') RETURNING id", [orgId])).rows[0].id); const was = (await q(client, 'SELECT group_id FROM products WHERE id = $1', [goods.id])).rows[0].group_id; await q(client, 'UPDATE products SET group_id = $2 WHERE id = $1', [goods.id, group]); await caller.pos.setProduct({ id: goods.id, visible: true, categoryId: null }); await caller.pos.saveCategories([{ id: food.id, name: 'Food', color: '', groupId: group }]); assert((await there())?.groupId === food.id, "its group's category"); await refused(() => caller.pos.setProduct({ id: goods.id, visible: true, categoryId: drinks.id }), 'غير موجودة', 'a deleted category'); await q(client, 'UPDATE products SET group_id = $2 WHERE id = $1', [goods.id, was]); await caller.pos.saveCategories([]); }
      const line = { productId: goods.id, name: goods.name, quantity: 2, price: 50, discount: 0, tax: goods.tax }; const total = Math.round(100 * (100 + goods.tax)) / 100; const { posTotals } = await import('../../client-app/src/shared/lib/posSettings.js'); for (let i = 1; i < 300; i++) { const t = posTotals([{ quantity: i, price: i / 11.5, discount: i % 33, tax: 15 }]); assert(Math.abs(t.subtotal - t.discount + t.tax - t.total) < 1e-9, 'the parts add up'); } const order = (more = {}) => ({ uuid: uuid(), sessionId, lines: [line], customerId: null, payments: { CASH: total }, ...more }) as any;
      await refused(() => caller.pos.pay(order({ payments: { CASH: 1 } })), 'لا يساوي', 'paid short'); await refused(() => caller.pos.pay(order({ payments: { ACCOUNT: total } })), 'اختر العميل', 'credit to nobody');
      const first = order({ orderType: 'سفري' }); const [a, b] = await Promise.all([caller.pos.pay(first), caller.pos.pay(first)]); assert(a.id === b.id && (await caller.pos.pay(first)).id === a.id && Number((await q(client, 'SELECT total FROM sales_invoices WHERE id = $1', [a.id])).rows[0].total) === total, 'an order sent again is one invoice');
      const held = order(); const { payments: _p, ...heldOrder } = held; await caller.pos.hold(heldOrder); assert((await caller.pos.held({ sessionId })).length === 1, 'held'); await refused(() => caller.pos.close({ sessionId, counted: 0 }), 'طلبات معلقة', 'closing over a held order'); await caller.pos.pay({ ...held, rev: 1, payments: { CARD: total } }); assert(!(await caller.pos.held({ sessionId })).length, 'held, then paid');
      if (!(await q(client, 'SELECT is_posted FROM sales_invoices WHERE id = $1', [a.id])).rows[0].is_posted) await caller.posting.postSalesInvoice({ invoiceId: a.id } as any); const item = (await caller.pos.returnable({ invoiceId: a.id }))[0]; const ret = (quantity: number) => ({ uuid: uuid(), sessionId, invoiceId: a.id, lines: [{ id: item.id, quantity }], reason: 'x', method: 'CASH' }); await refused(() => caller.pos.refund(ret(3)), 'أكبر من المتبقي', 'more than was sold'); await caller.pos.refund(ret(1)); assert((await caller.pos.returnable({ invoiceId: a.id }))[0].quantity === 1, 'one came back');
      const now = await caller.pos.session({ sessionId }); assert(Math.abs(now.expected - 100 - total / 2) < 0.011 && now.totals.orders === 2 && now.totals.returns === 1, 'the cash there should be'); assert((await caller.pos.orders({ sessionId })).length === 3 && (await caller.pos.report({ from: '2000-01-01', to: '2100-01-01' })).types.some((x) => x.name === 'سفري'), 'orders and report');
      { // Tables and the kitchen: only what is new goes there, and tills do not write over each other.
        await caller.pos.saveTables({ warehouseId, tables: [{ area: 'A', name: '1', seats: 4 }, { area: 'A', name: '2', seats: 2 }] }); const tables = () => caller.pos.tables({ warehouseId }); const [one, two] = await tables(); const { payments: _t, ...base } = order({ tableId: one.id, rev: 0 }); const sentOnce = await caller.pos.kitchen(base); assert(sentOnce.rev === 1 && sentOnce.ticket!.number > 0 && sentOnce.ticket!.lines[0].quantity === 2 && sentOnce.ticket!.title.includes('طاولة 1') && (await tables())[0].cooking === 1, 'a table and its ticket');
        const more = { ...base, rev: 1, lines: [{ ...line, quantity: 3 }] }; assert((await caller.pos.kitchen(more)).ticket!.lines[0].quantity === 1 && (await caller.pos.kitchen({ ...more, rev: 2 })).ticket === null, 'then only what is new'); await refused(() => caller.pos.hold(more), 'من جهاز آخر', 'an old copy'); await refused(() => caller.pos.hold({ ...base, uuid: uuid(), rev: 0 }), 'طلب آخر', 'two orders on a table'); await refused(() => caller.pos.saveTables({ warehouseId, tables: [{ id: two.id, area: 'A', name: '2', seats: 2 }] }), 'طلب مفتوح', 'removing a busy table');
        await refused(() => caller.pos.pay({ ...more, rev: 3, payments: { NOPE: total * 1.5 } } as any), 'غير مفعّلة', 'a refused payment'); assert((await tables())[0].order?.rev === 3, 'leaves the order there'); const ticketId = (await caller.pos.tickets({ warehouseId }))[0].id; await caller.pos.moveTicket({ id: ticketId, state: 'ready' }); assert((await tables())[0].ready === 1, 'ready'); await caller.pos.hold({ ...more, rev: 3, tableId: two.id }); assert(!(await tables())[0].order && !!(await tables())[1].order, 'moved to another table');
        { // Split and merged, with the kitchen told nothing twice.
          const { payments: _s, ...six } = order({ tableId: one.id, rev: 0, lines: [{ ...line, quantity: 6 }] }); await caller.pos.kitchen(six); const part = await caller.pos.split({ ...six, rev: 1, part: uuid(), take: [{ line: 0, quantity: 2 }] }); const stays = (await tables())[0].order!; assert(part.cart.lines[0].quantity === 2 && part.tableId === null && stays.cart.lines[0].quantity === 4 && stays.rev === 2, 'a part of an order'); const again = (h: typeof part, tableId: number | null) => caller.pos.kitchen({ uuid: h.uuid, sessionId, customerId: null, lines: h.cart.lines, tableId, rev: h.rev } as any); const a1 = await again(part, null); const a2 = await again(stays, one.id); assert(a1.ticket === null && a2.ticket === null, 'already cooked'); await refused(() => caller.pos.split({ ...six, lines: stays.cart.lines, rev: a2.rev, part: uuid(), take: [{ line: 0, quantity: 4 }] }), 'اترك صنفًا', 'taking it all');
          const whole = await caller.pos.merge({ uuid: part.uuid, sessionId, customerId: null, lines: part.cart.lines, rev: a1.rev, into: stays.uuid, intoRev: a2.rev } as any); assert(whole.cart.lines.length === 1 && whole.cart.lines[0].quantity === 6 && (await again(whole, one.id)).ticket === null && !(await caller.pos.held({ sessionId })).some((h) => h.uuid === part.uuid), 'together again'); assert((await caller.pos.cancelHeld({ uuid: whole.uuid })).ticket!.lines[0].quantity === -6, 'and taken back whole'); }
        const back2 = await caller.pos.cancelHeld({ uuid: base.uuid }); assert(back2.ticket!.lines[0].quantity === -3 && !(await tables())[1].order, 'cancelled, and the kitchen told'); await caller.pos.saveTables({ warehouseId, tables: [] });
      }
      { // Money back before the sale is posted: only at the till, and posted after it.
        const early = await caller.pos.pay(order()); if ((await q(client, 'SELECT is_posted FROM sales_invoices WHERE id = $1', [early.id])).rows[0].is_posted) await caller.posting.unpostSalesInvoice({ invoiceId: early.id } as any); const it = (await caller.pos.returnable({ invoiceId: early.id }))[0]; const gave = await caller.pos.refund({ uuid: uuid(), sessionId, invoiceId: early.id, lines: [{ id: it.id, quantity: 2 }], reason: 'x', method: 'CASH' }); assert((await q(client, 'SELECT is_posted FROM sales_invoices WHERE id = $1', [gave.id])).rows[0].is_posted === false, 'given back, not posted');
        await refused(() => caller.posting.postSalesInvoice({ invoiceId: gave.id } as any), 'رحّل فاتورة المبيعات', 'the return first'); await refused(() => caller.salesInvoices.update({ id: early.id, notes: 'z' } as any), 'مردود مرتبط', 'editing a sale with a return'); await refused(() => caller.salesInvoices.create({ invoiceNumber: 'x', invoiceType: 'return', invoiceDate: dayNow, sourceDocumentId: early.id, notes: 'x', warehouseId, journalId: back, items: [{ productId: goods.id, productName: 'x', quantity: '1', unitPrice: '50', total: '50' }] } as any), 'مرحّلة', 'the invoice screen waits for posting'); }
      { // Selling what is not there yet, where the branch allows it.
        const gone = Number((await q(client, "INSERT INTO products (org_id, code, name, sale_price, purchase_price, item_type) VALUES ($1, 'NEG', 'Neg', 10, 6, 'stock') RETURNING id", [orgId])).rows[0].id); const sell3 = () => order({ lines: [{ productId: gone, name: 'Neg', quantity: 3, price: 10, discount: 0, tax: 0 }], payments: { CASH: 30 } }); const left = async () => Number((await q(client, 'SELECT quantity FROM inventory WHERE product_id = $1 AND warehouse_id = $2', [gone, warehouseId])).rows[0]?.quantity ?? 0);
        await refused(() => caller.pos.pay(sell3()), 'أقل من الكمية', 'no stock'); await refused(() => caller.warehouses.saveStockRule({ branches: [], allowed: [gone], refused: [gone] }), 'معًا', 'both'); await caller.warehouses.saveStockRule({ branches: [warehouseId], allowed: [], refused: [gone] }); { const rule = await caller.warehouses.stockRule(); assert(rule.branches.find((b) => b.id === warehouseId)!.allowed && rule.products.find((p) => p.id === gone)!.own === false, 'the rule'); } await caller.pos.setProduct({ id: gone, visible: true, categoryId: null, negative: false }); await refused(() => caller.pos.pay(sell3()), 'أقل من الكمية', 'a product that may not'); await caller.pos.setProduct({ id: gone, visible: true, categoryId: null, negative: true }); await q(client, 'UPDATE warehouses SET allow_negative_stock = false WHERE id = $1', [warehouseId]); const sold = await caller.pos.pay(sell3()); await caller.pos.setProduct({ id: gone, visible: true, categoryId: null, negative: null }); assert(await left() === -3, 'three owed'); if (!(await q(client, 'SELECT is_posted FROM sales_invoices WHERE id = $1', [sold.id])).rows[0].is_posted) await caller.posting.postSalesInvoice({ invoiceId: sold.id } as any); const cost = (await q(client, "SELECT unit_cost FROM pending_stock_movements WHERE product_id = $1 UNION ALL SELECT unit_cost FROM stock_voucher_items WHERE product_id = $1", [gone])).rows; assert(cost.length > 0 && cost.every((c) => Number(c.unit_cost) === 6), `at its purchase price: ${JSON.stringify(cost)}`);
        const { moveQuantity } = await import('../src/services/stockVoucherPosting.js'); const { db: rawDb } = await import('../src/db.js'); await q(client, 'UPDATE warehouses SET allow_negative_stock = false WHERE id = $1', [warehouseId]); await rawDb.transaction((tx) => moveQuantity(tx as any, orgId, gone, warehouseId, 1, 6)); assert(await left() === -2, 'goods come in below zero, allowed or not'); await caller.pos.refund({ uuid: uuid(), sessionId, invoiceId: sold.id, lines: [{ id: (await caller.pos.returnable({ invoiceId: sold.id }))[0].id, quantity: 3 }], reason: 'x', method: 'CASH' }); }
      await refused(() => caller.pos.saveRegister({ ...register, id: till, active: false }), 'أغلق جلسة', 'stopping an open register'); await refused(() => caller.pos.saveRegister({ ...register, id: till, settings: { difference: true } }), 'اختر حساب العجز', 'no accounts'); const psDiff = { difference: true, shortAccount: acc.get('5100'), overAccount: acc.get('4100') }; await caller.pos.saveRegister({ ...register, id: till, settings: psDiff });
      const closed = await caller.pos.close({ sessionId, counted: now.expected - 5 }); assert(Math.abs(closed.difference + 5) < 0.011 && !!closed.entryNumber, `five short, entered: ${closed.entryError}`); const psLines = (await q(client, 'SELECT l.account_id, l.debit, l.credit FROM journal_entry_lines l JOIN pos_sessions s ON s.entry_id = l.entry_id WHERE s.id = $1 ORDER BY l.sort_order', [sessionId])).rows; assert(psLines.length === 2 && Number(psLines[0].account_id) === acc.get('5100') && Number(psLines[0].debit) === 5 && Number(psLines[1].account_id) === acc.get('1100') && Number(psLines[1].credit) === 5, 'the loss against the cash'); await caller.pos.enterDifference({ sessionId }); assert(Number((await q(client, 'SELECT count(*) AS n FROM journal_entries WHERE org_id = $1 AND reference = $2', [orgId, `POS-${sessionId}`])).rows[0].n) === 1, 'once'); await refused(() => caller.pos.pay(order()), 'تم إغلاق', 'selling after closing'); await refused(() => caller.pos.removeRegister({ id: till }), 'جلسات محفوظة', 'deleting a used register');
      { // Sold without a connection, saved later.
        const lateTill = (await caller.pos.saveRegister({ ...register, name: 'Late' })).id; const lateSession = (await caller.pos.open({ registerId: lateTill, cash: 0 })).id; const mk = (more = {}) => order({ sessionId: lateSession, ...more }); const typeWas = (await q(client, 'SELECT item_type, negative_stock FROM products WHERE id = $1', [goods.id])).rows[0]; const stockWas = (await q(client, 'SELECT id, quantity, unposted_quantity FROM inventory WHERE product_id = $1', [goods.id])).rows; const allowWas = (await q(client, 'SELECT allow_negative_stock FROM warehouses WHERE id = $1', [warehouseId])).rows[0].allow_negative_stock; const at = new Date(Date.now() - 86_400_000); const day = at.toLocaleDateString('en-CA'); await q(client, 'UPDATE warehouses SET allow_negative_stock = false WHERE id = $1', [warehouseId]); await q(client, "UPDATE products SET item_type = 'stock', negative_stock = false WHERE id = $1", [goods.id]);
        const one = mk(); const many = 1_000_000 - 1; const big = { ...one, lines: [{ ...one.lines[0], quantity: many }] }; const { posTotals } = await import('../../client-app/src/shared/lib/posSettings.js'); const sum = posTotals(big.lines as any).total; const late = { at, receipt: 'T-ABC', cashier: 'Ali' };
        await refused(() => caller.pos.pay({ ...big, payments: { CASH: sum } }), '', 'no such stock'); const sold = await caller.pos.pay({ ...big, payments: { CASH: sum }, late }); const again = await caller.pos.pay({ ...big, payments: { CASH: sum }, late }); assert(sold.id === again.id, 'the same sale sent twice is one'); const row = (await q(client, "SELECT to_char(invoice_date, 'YYYY-MM-DD') AS day, notes FROM sales_invoices WHERE id = $1", [sold.id])).rows[0]; assert(row.day === day && row.notes.includes('T-ABC') && row.notes.includes('Ali'), 'on its own day, and it says so');
        const held = mk(); const { payments: _h, ...open } = held; await caller.pos.hold(open); await caller.pos.cancelHeld({ uuid: held.uuid }); await refused(() => caller.pos.pay({ ...held, rev: 1 }), 'من جهاز آخر', 'a cancelled order'); assert(!!(await caller.pos.pay({ ...held, rev: 1, late })).id, 'but not when it was paid already'); await refused(() => caller.pos.pay({ ...mk(), payments: { ACCOUNT: 1 }, late } as any), 'تحتاج إلى اتصال', 'credit without a connection'); await refused(() => caller.pos.pay({ ...mk(), late: { ...late, at: new Date(Date.now() + 86_400_000) } }), 'وقت البيع', 'a wrong clock');
        const offers = await caller.pos.offers(); assert(offers.products.some((p) => p.productId === goods.id) && !JSON.stringify(offers.products).includes('cost'), 'the rules, without costs'); await q(client, 'UPDATE products SET item_type = $1, negative_stock = $2 WHERE id = $3', [typeWas.item_type, typeWas.negative_stock, goods.id]); await q(client, 'UPDATE warehouses SET allow_negative_stock = $1 WHERE id = $2', [allowWas, warehouseId]); for (const was of stockWas) await q(client, 'UPDATE inventory SET quantity = $1, unposted_quantity = $2 WHERE id = $3', [was.quantity, was.unposted_quantity, was.id]); await caller.pos.close({ sessionId: lateSession, counted: 0 }); await caller.pos.saveRegister({ ...register, name: 'Late', id: lateTill, active: false }); }
      { // Order numbers: one for an order, and from the first again after the last.
        const set = { kitchen: true, orderFrom: 998, orderTo: 1000, orderReset: 'last' }; await refused(() => caller.pos.saveRegister({ ...register, name: 'No', settings: { orderFrom: 5, orderTo: 5 } }), 'أكبر من أول رقم', 'no range'); const shop = (await caller.pos.saveRegister({ ...register, name: 'No', settings: set })).id; const at = (await caller.pos.open({ registerId: shop, cash: 0 })).id; await q(client, 'UPDATE pos_orders SET number = NULL, numbered_at = NULL');
        const made: number[] = []; for (let i = 0; i < 4; i++) { const one = order({ sessionId: at }); const { payments: _n, ...rest } = one; const first = (await caller.pos.kitchen(rest)).ticket!; const added = (await caller.pos.kitchen({ ...rest, rev: 1, lines: [{ ...rest.lines[0], quantity: 3 }] })).ticket!; assert(added.number === first.number && added.title.includes('إضافة'), 'an addition keeps its number'); made.push(first.number); await caller.pos.cancelHeld({ uuid: one.uuid }); } assert(made.join() === '998,999,1000,998', 'round: ' + made);
        await caller.pos.saveRegister({ ...register, name: 'No', id: shop, settings: { ...set, orderFrom: 1, orderReset: 'day' } }); await q(client, "UPDATE pos_orders SET numbered_at = numbered_at - interval '1 day'"); const { payments: _m, ...today } = order({ sessionId: at }); assert((await caller.pos.kitchen(today)).ticket!.number === 1, 'a new day'); await caller.pos.cancelHeld({ uuid: today.uuid }); await caller.pos.close({ sessionId: at, counted: 0 }); await caller.pos.saveRegister({ ...register, name: 'No', id: shop, active: false }); await q(client, 'UPDATE pos_orders SET number = NULL, numbered_at = NULL'); }
      { // The till's sales summary and details: one basis, and everything adds up.
        const shop = (await caller.pos.saveRegister({ ...register, name: 'Rep', settings: { orderTypes: true } })).id; const at = (await caller.pos.open({ registerId: shop, cash: 0 })).id; const a = await caller.pos.pay(order({ sessionId: at, orderType: 'سفري' })); await caller.pos.pay(order({ sessionId: at, payments: { CARD: total } })); const held = order({ sessionId: at }); const { payments: _r, ...open } = held; await caller.pos.hold(open); await caller.pos.cancelHeld({ uuid: held.uuid }); const [back] = await caller.pos.returnable({ invoiceId: a.id }); await caller.pos.refund({ uuid: uuid(), sessionId: at, invoiceId: a.id, lines: [{ id: back.id, quantity: 1 }], reason: 'x', method: 'CASH' });
        const ask = { registerId: shop, from: dayNow, to: dayNow, includeTax: true, includeReturns: true, includeCancelled: true, showCustomers: true, showInvoices: true, showProducts: true, showCategories: true }; const r = await caller.pos.salesReport(ask); const near = (x: number, y: number) => Math.abs(x - y) < 0.02; const add = (list: Array<{ amount: number }>) => list.reduce((sum, one) => sum + one.amount, 0);
        assert(r.summary.orders === 3 && r.summary.refunds === 1 && r.summary.cancelled === 1 && near(r.summary.gross, total * 2) && near(r.summary.returns, total / 2) && near(r.summary.net, total * 1.5) && near(r.summary.average, total) && near(add(r.payments), r.summary.net) && near(add(r.types), r.summary.net) && r.details.length === 4 && near(r.customers.reduce((sum, c) => sum + c.cash + c.bank + c.credit, 0), r.summary.net), 'the report adds up');
        const bare = await caller.pos.salesReport({ ...ask, includeTax: false }); assert(near(bare.summary.net, 150) && near(add(bare.payments), 150) && near(add(bare.products), 150), 'without tax too'); assert(near(add(r.products), r.summary.net) && near(add(r.categories), r.summary.net) && near(r.products.reduce((sum, g) => sum + g.quantity, 0), 3), 'the goods add up: ' + JSON.stringify(r.products)); assert((await caller.pos.salesReport({ ...ask, includeReturns: false, includeCancelled: false, showInvoices: false })).summary.orders === 2 && (await caller.pos.salesReport({ ...ask, timeFrom: '00:00', timeTo: '23:59', session: String(at) })).summary.orders === 3, 'its filters'); await refused(() => caller.pos.salesReport({ ...ask, session: '999999' }), 'لا توجد جلسة', 'no such session'); await refused(() => caller.pos.salesReport({ ...ask, from: '2099-01-01' }), 'تاريخ النهاية', 'a wrong period'); await caller.pos.close({ sessionId: at, counted: 0 }); await caller.pos.saveRegister({ ...register, name: 'Rep', id: shop, active: false }); }
      { // Closing put off, orders shared in the branch, the order's number, and preparation printers.
        const { closingOf, findRegister } = await import('../src/services/pos.js'); const auto = { noOpening: true, noCounting: true, autoClose: true, autoCloseAt: '23:59', autoCloseMode: 'force', shareOrders: true, receiptOrderNo: true }; const one = (await caller.pos.saveRegister({ ...register, name: 'One', settings: auto })).id; const two = (await caller.pos.saveRegister({ ...register, name: 'Two', settings: { shareOrders: true } })).id; const a = (await caller.pos.open({ registerId: one, cash: 0 })).id; const b = (await caller.pos.open({ registerId: two, cash: 0 })).id;
        const { payments: _s, ...shared } = order({ sessionId: a }); await caller.pos.hold(shared); const seen = await caller.pos.held({ sessionId: b }); assert(seen.length === 1 && seen[0].from === 'One', 'an order of the next till'); const sold = await caller.pos.pay({ ...order({ sessionId: b }), uuid: shared.uuid, rev: 1 }); assert(!(await caller.pos.held({ sessionId: a })).length, 'paid at the other till'); const own = await caller.pos.pay(order({ sessionId: a })); const paper = async (id: number) => (await caller.printLibrary.document({ kind: 'sale', id, receipt: true }))!.html; const called = /class="osr-order">[0-9]|padding:4px">[0-9]/; assert(called.test(await paper(own.id)) && !called.test(await paper(sold.id)), 'the number called out'); // the number alone, no label (asked away)
        const soon = (await caller.pos.closing({ sessionId: a }))!; assert(soon.seconds >= 0 && (await caller.pos.closing({ sessionId: b })) === null, 'closing soon'); await caller.pos.postpone({ sessionId: a, minutes: 60 }); const hold = closingOf(await findRegister(orgId, one))!; assert(Math.abs(hold.at.getTime() - Date.now() - 3_600_000) < 10_000, 'an hour later'); await posTick(new Date(hold.at.getTime() - 60_000)); assert((await caller.pos.registers()).find((r) => r.id === one)!.last!.open, 'not before'); await posTick(new Date(hold.at.getTime() + 60_000)); const ended = (await caller.pos.registers()).find((r) => r.id === one)!; assert(!ended.last!.open && !ended.status.closeHold && ended.status.closeDay === dayNow, 'then closed, once');
        await caller.pos.saveRegister({ ...register, name: 'Two', id: two, settings: { kitchen: true, kitchenGroups: [999999], kitchenStations: [{ name: 'Grill', onDevice: 1, windowsName: 'IP 10.0.0.1:9100', groups: [], products: [goods.id] }, { windowsName: '' }] } }); assert((await findRegister(orgId, two)).settings.kitchenStations.length === 1, 'a printer without a name is dropped'); const { payments: _k, ...grill } = order({ sessionId: b }); assert((await caller.pos.kitchen(grill)).ticket?.lines.length === 1, 'its product is made'); await caller.pos.cancelHeld({ uuid: grill.uuid }); await caller.pos.close({ sessionId: b, counted: 0 }); for (const id of [one, two]) await caller.pos.saveRegister({ ...register, name: 'x', id, active: false, settings: {} }); }
      await caller.pos.saveRegister({ ...register, id: till, settings: { noOpening: true, autoClose: true, autoCloseAt: '00:00', autoCloseMode: 'force', autoCloseHeld: 'cancel' } }); const next = (await caller.pos.open({ registerId: till, cash: 50 })).id; const { payments: _q, ...left } = order({ sessionId: next }); await caller.pos.hold(left); await posTick(new Date(Date.now() + 86_400_000)); const last = (await caller.pos.registers()).find((r) => r.id === till)!; assert(last.last!.id === next && !last.last!.open && last.last!.opening === 0 && last.status.closeResult === 'تم الإغلاق', 'closed by itself'); await caller.pos.saveRegister({ ...register, id: till, active: false }); await refused(() => caller.pos.sendReport({ id: till }), 'عنوان بريد', 'a report to nobody');
      pass('point of sale: registers, sessions, orders, returns, closing');
    }
    // ── Alerts ──
    const aCustomer = Number((await q(client, "INSERT INTO customers (org_id, name, credit_limit) VALUES ($1, 'A customer', 100) RETURNING id", [orgId])).rows[0].id);
    const aInvoice = async (number: string, total: number, due: string) => q(client, `INSERT INTO sales_invoices (org_id, invoice_number, invoice_type, invoice_date, due_date, customer_id, customer_name, warehouse_id, subtotal, total, payment_method, status, is_posted)
      VALUES ($1, $2, 'sale', current_date - 40, current_date + $3::int, $4, 'A customer', $5, $6, $6, 'credit', 'confirmed', false)`, [orgId, number, due, aCustomer, warehouseId, total]);
    await aInvoice('AL-1', 60, '-30'); await aInvoice('AL-2', 70, '-10'); await aInvoice('AL-3', 20, '20');
    const alertsOf = async (who: typeof caller, kind: string) => (await who.alerts.list()).filter((a) => a.kind === kind && (a.title.includes('A customer') || a.title.includes('D-A')));
    assert((await alertsOf(caller, 'receivable')).length === 2 && (await alertsOf(caller, 'credit'))[0].urgent, 'late invoices and a customer over the limit');
    // Eighty paid settles the first and twenty of the second.
    await q(client, "INSERT INTO receipt_vouchers (org_id, voucher_number, voucher_date, amount, customer_id, status, is_posted) VALUES ($1, 'AL-RV', now(), 80, $2, 'unposted', false)", [orgId, aCustomer]);
    const [lateOne] = await alertsOf(caller, 'receivable'); assert((await alertsOf(caller, 'receivable')).length === 1 && lateOne.title.endsWith('50') && lateOne.detail.includes('AL-2') && !(await alertsOf(caller, 'credit')).length, 'payments settle the oldest first');
    await q(client, 'UPDATE products SET min_stock = 5 WHERE id = $1', [dA]); assert((await alertsOf(caller, 'stock')).length === 1, 'a product at its minimum');
    await q(client, "INSERT INTO stock_vouchers (org_id, voucher_number, type, warehouse_id, status) VALUES ($1, 'AL-SV', 'receipt', $2, 'confirmed')", [orgId, warehouseId]);
    await q(client, "INSERT INTO stock_voucher_items (org_id, voucher_id, product_id, product_name, quantity, expiry_date) SELECT org_id, id, $1, 'D-A', 1, to_char(current_date + 10, 'YYYY-MM-DD') FROM stock_vouchers WHERE voucher_number = 'AL-SV'", [dA]);
    assert(!(await alertsOf(caller, 'expiry')).length, 'nothing left, nothing to expire'); await q(client, 'INSERT INTO inventory (org_id, product_id, warehouse_id, quantity) VALUES ($1, $2, $3, 3)', [orgId, dA, warehouseId]); assert((await alertsOf(caller, 'expiry')).length === 1, 'goods about to expire');
    const otherBranch = Number((await q(client, "INSERT INTO warehouses (org_id, name, code) VALUES ($1, 'Other', 'OTH') RETURNING id", [orgId])).rows[0].id);
    await caller.permissions.save({ kind: 'user', id: viewer.id, rights: { screens: {}, actions: [], approval: [], maxLineDiscount: 0, maxDocDiscount: 0, tiers: [], branches: [otherBranch], books: [] } });
    assert(!(await alertsOf(viewer.call, 'receivable')).length && !(await alertsOf(viewer.call, 'expiry')).length, 'another branch is not told'); await caller.permissions.clear({ kind: 'user', id: viewer.id });
    await caller.alerts.save({ ...(await caller.alerts.settings()), stock: false }); assert(!(await alertsOf(caller, 'stock')).length, 'an alert switched off');
    pass('alerts');

    // ── Reminders ──
    const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString('en-CA'); const told = async (who: typeof caller) => (await who.alerts.list()).filter((a) => a.kind === 'reminder').map((a) => a.title);
    const rCustomer = Number((await q(client, "INSERT INTO customers (org_id, name, phone) VALUES ($1, 'R customer', '0551112223') RETURNING id", [orgId])).rows[0].id);
    await refused(() => caller.reminders.save({ kind: 'promise', dueOn: inDays(0) }), 'العميل', 'a promise of no one'); await refused(() => caller.reminders.save({ kind: 'task', dueOn: inDays(0) }), 'اكتب', 'a reminder of nothing');
    await caller.reminders.save({ kind: 'promise', customerId: rCustomer, amount: 100, dueOn: inDays(0) }); await caller.reminders.save({ kind: 'task', title: 'later', dueOn: inDays(5), daysBefore: 2 });
    const monthly = await caller.reminders.save({ kind: 'task', title: 'rent', dueOn: inDays(-40), repeat: 'month' }); await caller.reminders.save({ kind: 'task', title: 'private', dueOn: inDays(-1), forUserId: clerk.id });
    assert((await told(caller)).sort().join() === 'private,rent,مطالبة R customer بمبلغ 100', 'what is due, not what is later'); assert((await told(seller.call)).join() === 'rent,مطالبة R customer بمبلغ 100', 'not what is for another user');
    const rPay = (amount: number) => q(client, "INSERT INTO receipt_vouchers (org_id, voucher_number, voucher_date, amount, customer_id, status, is_posted) VALUES ($1, 'RM-' || ($2::numeric)::text, now(), $2::numeric, $3, 'unposted', false)", [orgId, amount, rCustomer]);
    await rPay(30); assert((await told(caller)).includes('مطالبة R customer بمبلغ 70'), 'a part payment lowers it'); assert((await caller.reminders.list()).find((r) => r.kind === 'promise')!.whatsappUrl.startsWith('https://wa.me/966551112223'), 'a claim by WhatsApp');
    await rPay(70); assert(!(await told(caller)).some((t) => t.includes('R customer')), 'paid, the promise is kept');
    await caller.reminders.setDone({ id: monthly.id, done: true }); const next = (await caller.reminders.list()).find((r) => r.id === monthly.id)!; assert(!next.done && next.days > 0 && next.days <= 31, 'a monthly one moves on'); await refused(() => seller.call.reminders.remove({ id: monthly.id }), 'الحذف', 'deleting another user reminder');
    pass('reminders: promises to pay, work, repeats');

    // ── The print library ──
    const { DESIGNS } = await import('../src/print/library.js'); const { amountInWords } = await import('../src/print/words.js');
    assert(DESIGNS.length === 198 && /* pos21, pos22 */ amountInWords(2417.23, 'SAR').ar === 'فقط ألفان وأربعمائة وسبعة عشر ريال سعودي وثلاث وعشرون هللة لا غير' && amountInWords(11000000, 'EGP').ar.includes('أحد عشر مليونًا جنيه'), 'the designs, and amounts in words');
    for (const one of DESIGNS) for (const type of one.types) if (!['rfq', 'picking_return'].includes(type)) assert((await caller.printLibrary.preview({ design: one.code, type: type as any })).html.length > 1000, `${one.code} as ${type}`);
    const printed = async (who: typeof caller, ref: any) => (await who.printLibrary.document(ref))?.html ?? null; const prSale = Number((await q(client, "SELECT id FROM sales_invoices WHERE org_id = $1 AND invoice_number = 'AL-1'", [orgId])).rows[0].id);
    const prDesign = async () => (await caller.printLibrary.document({ kind: 'sale', id: prSale }))?.design ?? null; await q(client, 'DELETE FROM document_templates WHERE org_id = $1', [orgId]); await caller.documentTemplates.getDefault({ docType: 'sales_invoice' }); assert(await prDesign() === 'std-gold', 'the standard set, where the template is as it came');
    await q(client, "UPDATE document_templates SET layout_json = '{\"type\":\"config_v1\",\"renderer\":\"x\"}', updated_at = created_at + interval '1 day' WHERE org_id = $1", [orgId]); assert(await prDesign() === null && (await caller.printLibrary.settings()).designs.out_refund === 'std-gold', 'a template changed by hand stays'); await caller.printLibrary.saveDesigns({ payment_in: 'voucher2' }); assert(await prDesign() === null, 'choosing for another document leaves it'); await caller.printLibrary.saveDesigns({ out_invoice: 'os5' }); assert(await prDesign() === 'os5', 'until a design is chosen');
    await q(client, 'DELETE FROM document_templates WHERE org_id = $1', [orgId]); await caller.printLibrary.saveDesigns({ out_invoice: '' }); assert(await printed(caller, { kind: 'sale', id: prSale }) === null, 'or the designer is'); await refused(() => caller.printLibrary.saveDesigns({ out_invoice: 'voucher1' }), 'غير مخصص', 'a voucher design for invoices');
    await q(client, "UPDATE sales_invoices SET customer_name = '<b>A & B</b>' WHERE id = $1", [prSale]); await caller.printLibrary.saveDesigns({ out_invoice: 'os53', payment_in: 'voucher1', journal_entry: 'journal1' }); await caller.printLibrary.saveOptions({ noFill: true, digits: 'arabic', watermark: 'نسخة', texts: [{ source: 'فاتورة ضريبية مبسطة', replacement: 'فاتورتنا' }], extras: [{ text: 'IBAN <a>' }], positions: [{ design: 'os53', element: 'qr', left: 5 }] });
    const prHtml = (await printed(caller, { kind: 'sale', id: prSale }))!; assert(prHtml.includes('&lt;b&gt;A &amp; B&lt;/b&gt;') && prHtml.includes('AL-1') && prHtml.includes('٦٠٫٠٠') && prHtml.includes('نسخة') && prHtml.includes('IBAN &lt;a&gt;') && !prHtml.includes('>undefined<'), 'the invoice with the print options, its text escaped');
    await refused(() => caller.printLibrary.saveOptions({ outerColor: 'red;}' }), '', 'a colour that is not one'); await refused(() => caller.printLibrary.saveOptions({ background: 'data:image/png;base64,x" onerror="' }), '', 'a picture that is not one');
    assert((await printed(caller, { kind: 'sale', id: prSale, receipt: true }))!.includes('size:72mm') && (await printed(caller, { kind: 'customer', id: aCustomer }))!.includes('A customer'), 'a receipt and a balance confirmation'); const prOf = async (kind: string, table: string, text: string) => { const id = Number((await q(client, `SELECT id FROM ${table} WHERE org_id = $1 ORDER BY id DESC LIMIT 1`, [orgId])).rows[0].id); assert((await printed(caller, { kind, id }))!.includes(text), `printing ${kind}`); };
    await prOf('receipt', 'receipt_vouchers', 'سند قبض'); await prOf('journal', 'journal_entries', 'سند قيد'); await prOf('stock', 'stock_vouchers', 'إجمالي الكميات'); await caller.printLibrary.saveOptions({});
    const prRights = (screens: object, branches: number[] = []) => caller.permissions.save({ kind: 'user', id: clerk.id, rights: { screens, actions: [], approval: [], maxLineDiscount: 0, maxDocDiscount: 0, tiers: [], branches, books: [], off: ['sales_invoice', ...(branches.length ? [] : [])] } as any });
    await prRights({}); await refused(() => printed(clerk.call, { kind: 'sale', id: prSale }), 'طباعة', 'printing without the right'); await prRights({}, [otherBranch]); await refused(() => printed(clerk.call, { kind: 'sale', id: prSale }), 'غير موجود', 'printing another branch'); await caller.permissions.clear({ kind: 'user', id: clerk.id });
    assert((await caller.printLibrary.preview({ design: 'os5', options: { texts: [{ source: 'بيانات العميل', replacement: 'العميل الكريم' }] } as any })).html.includes('العميل الكريم'), 'a title drawn in pieces changes as one');
    const pic = 'data:image/png;base64,iVBORw0KGgo='; const sign = (code: string, places: any[], more = {}) => ({ code, label: code, name: 'Signer <' + code + '>', jobTitle: '', image: pic, active: true, places, ...more }); const store = (value: object) => caller.appSettings.set({ key: 'signature_settings', value }); const htmlOf = async (kind: string, id: number) => (await printed(caller, { kind, id }))!; const prVoucher = Number((await q(client, 'SELECT id FROM receipt_vouchers WHERE org_id = $1 ORDER BY id DESC LIMIT 1', [orgId])).rows[0].id); await caller.printLibrary.saveDesigns({ out_invoice: 'os53', payment_in: 'voucher1' });
    await store({ list: [sign('A1', [{ doc: 'vouchers', side: 'right', width: 40, left: 5, down: -3 }]), sign('B2', [{ doc: 'all', side: 'left', width: 20 }, { doc: 'payment_in', side: 'center', width: 50 }]), sign('C3', [{ doc: 'all' }], { active: false }), sign('D4', [{ doc: 'all' }], { image: 'x" onerror="1' }), sign('E5', [])] });
    const vHtml = await htmlOf('receipt', prVoucher); const iHtml = await htmlOf('sale', prSale); assert(vHtml.includes('left:-5mm;top:-3mm') && vHtml.includes('width:40mm') && vHtml.includes('width:50mm') && vHtml.includes('Signer &lt;A1&gt;') && !vHtml.includes('C3') && !vHtml.includes('D4') && !vHtml.includes('E5') && !vHtml.includes('onerror'), 'signatures in their places on a voucher'); assert(iHtml.includes('Signer &lt;B2&gt;') && iHtml.includes('width:20mm') && !iHtml.includes('A1&gt;'), 'and only the linked ones on an invoice');
    await store({ director: { image: pic, name: 'Boss' }, accountant: { image: pic, name: 'Acc', showOnSales: true } }); assert((await htmlOf('receipt', prVoucher)).includes('Boss') && !(await htmlOf('receipt', prVoucher)).includes('Acc<') && (await htmlOf('sale', prSale)).includes('Acc<') && !(await htmlOf('sale', prSale)).includes('Boss'), 'the four fixed ones of before still print'); assert((await caller.printLibrary.preview({ type: 'picking_in', signatures: { list: [sign('Z9', [{ doc: 'stock' }])] } })).html.includes('Z9'), 'a preview before saving'); await store({ list: [] });
    const { STARTERS } = await import('../../client-app/src/shared/lib/freeDesignStarters.js'); const { arrange, isShown, designPage: fdPage } = await import('../../client-app/src/shared/lib/freeDesign.js');
    for (const one of STARTERS) { const data = await caller.printDesigns.sample({ group: one.group }); const { html } = fdPage(one.design, data, { title: 't' }); assert(!/undefined|NaN|\{\w+\}/.test(html.replace(/<style>.*?<\/style>/s, '')) && one.design.pieces.every((p) => [...(p.text ?? '').matchAll(/\{(\w+)\}/g)].every((m) => m[1] in (p.band === 'line' ? data.lines[0] : data.fields))), `starter ${one.id}`); }
    const fdOf = (id: string) => STARTERS.find((one) => one.id === id)!; const fdMade = (await caller.printDesigns.save({ group: 'commercial', name: 'Mine', design: fdOf('ruled').design })).id; await caller.printLibrary.saveDesigns({ out_invoice: `my-${fdMade}` }); const fdSale = (await caller.printLibrary.document({ kind: 'sale', id: prSale }))!;
    assert(fdSale.design === `my-${fdMade}` && fdSale.html.includes('AL-1') && fdSale.html.includes('A &#38; B') && !fdSale.html.includes('<b>A & B</b>') && (await caller.printLibrary.preview({ type: 'out_invoice' })).html.includes('class="fd"'), 'an invoice in a design of the user'); await refused(() => caller.printLibrary.saveDesigns({ payment_in: `my-${fdMade}` }), 'لا يناسب', 'on another kind of document'); await refused(() => clerk.call.printDesigns.save({ group: 'commercial', name: 'x', design: fdOf('ruled').design }), '', 'drawing without the right'); await refused(() => caller.printDesigns.save({ group: 'commercial', name: 'x', design: { ...fdOf('ruled').design, color: 'red;}' } }), '', 'a colour that is not one');
    const fdV = (await caller.printDesigns.save({ group: 'voucher', name: 'V', design: fdOf('voucher').design })).id; const fdJ = (await caller.printDesigns.save({ group: 'journal', name: 'J', design: fdOf('journal').design })).id; const fdS = (await caller.printDesigns.save({ group: 'stock', name: 'S', design: fdOf('stock').design })).id; await caller.printLibrary.saveDesigns({ payment_in: `my-${fdV}`, journal_entry: `my-${fdJ}`, picking_in: `my-${fdS}`, picking_out: `my-${fdS}`, picking_int: `my-${fdS}` }); assert((await htmlOf('receipt', prVoucher)).includes('class="fd"'), 'a voucher'); await prOf('journal', 'journal_entries', 'class="fd"'); await prOf('stock', 'stock_vouchers', 'class="fd"');
    await caller.printDesigns.remove({ id: fdMade }); assert((await caller.printLibrary.document({ kind: 'sale', id: prSale }))!.design === 'std-gold', 'deleted: back to the usual design'); await caller.printLibrary.saveDesigns({ out_invoice: 'os53', payment_in: 'voucher1', journal_entry: 'journal1', picking_in: 'stin1', picking_out: 'stout1', picking_int: 'stint1' });
    await q(client, "DELETE FROM field_dictionary WHERE org_id = $1", [orgId]); await caller.fieldDictionary.seedDefaults(); await caller.fieldDictionary.create({ code: 'IBAN', nameAr: 'ايبان', nameEn: 'IBAN', fieldType: 'Text', category: 'Custom Fields', value: 'SA<1> {COMPANY_NAME} {IBAN}' } as any); const fcBase = fdOf('ruled').design; const fcText = (text: string, band = 'header') => ({ id: text.slice(0, 30), band, kind: 'text', x: 1, y: 1, w: 50, h: 5, text });
    const fcId = (await caller.printDesigns.save({ group: 'commercial', name: 'C', design: { ...fcBase, pieces: [fcText('#{INVOICE_NO}#{CUSTOMER_NAME}#{VENDOR_NAME}#{TOTAL}#{IBAN}#{COST}#'), fcText('={ITEM_NAME}={QTY}={DOCUMENT_NO}=', 'line')] } as any })).id; const fcHtml = (await caller.printLibrary.document({ kind: 'sale', id: prSale, design: `my-${fcId}` }))!.html; assert(fcHtml.includes('#AL-1#&#60;b&#62;A &#38; B&#60;/b&#62;##') && /#SA&#60;1&#62; [^#{}]+ ##/.test(fcHtml) && (await caller.printLibrary.preview({ design: `my-${fcId}` })).html.includes('=صنف تجريبي أول=2.00=INV-00001='), 'the dictionary codes: system fields, one of the user, and cost left out');
    const fcFields = await caller.printDesigns.fields({ group: 'commercial' }); assert(fcFields.page[0].code === 'IBAN' && fcFields.page.some((f) => f.code === 'CUSTOMER_NAME') && fcFields.page.some((f) => f.code === 'CASH_AMOUNT') && !fcFields.page.some((f) => f.code === 'PROFIT') && fcFields.line.some((f) => f.code === 'ITEM_BARCODE') && STARTERS.every((one) => one.design.pieces.every((p) => !/\{[a-z]/.test(p.text ?? ''))), 'the list to choose from'); await caller.printLibrary.saveOptions({ extras: [{ text: 'B: {IBAN} {NOTHING}' }] } as any); assert((await htmlOf('sale', prSale)).includes('B: SA&#60;1&#62;') && (await htmlOf('sale', prSale)).includes('{NOTHING}'), 'codes in the print options'); await caller.printLibrary.saveOptions({});
    { // The designer's tables and looks.
      const { gridPieces, itemsPieces, mergeCells, moveEdge, readTable, splitCell } = await import('../../client-app/src/shared/lib/designTables.js'); const dtRead = readTable(fdOf('ruled').design); assert(dtRead.columns.length === 7 && dtRead.columns[0].field === 'ITEM_CODE' && dtRead.columns[1].title.startsWith('البيان') && dtRead.rules === 'grid' && readTable(fdOf('gold').design).rules === 'rows', 'a table as it is');
      const dtItems = itemsPieces(dtRead, 210).map((p, i) => ({ ...p, id: `p${i}` })); assert(JSON.stringify(readTable({ ...fdOf('ruled').design, pieces: dtItems }).columns) === JSON.stringify(dtRead.columns), 'drawn again, the same');
      const dtGrid = gridPieces({ rows: 3, cols: 4, width: 100, row: 8, head: true, fill: '#eeeeee', line: 0.2, color: '#111111' }, 'header', 10, 5, 'table').map((p, i) => ({ ...p, id: `g${i}` })); assert(dtGrid.filter((p) => p.kind === 'text').length === 12 && dtGrid.find((p) => p.kind === 'text')!.x === 84.85, 'an empty table');
      const dtRight = dtGrid[0]; const dtHalves = splitCell(dtRight, 2).map((p, i) => ({ ...p, id: `h${i}` })); const dtBack = mergeCells(dtHalves); assert(dtHalves[0].text === 'عنوان 1' && dtHalves[1].text === '' && Math.abs(dtBack.w - dtRight.w) < 0.05 && Math.abs(dtBack.x - dtRight.x) < 0.05, 'a cell split, and whole again');
      const dtMoved = moveEdge(dtGrid, dtGrid[1], 5, 0); assert(dtMoved.filter((p, i) => p.w > dtGrid[i].w).length === 3 && dtMoved.filter((p, i) => p.w < dtGrid[i].w).length === 3 && moveEdge(dtGrid, dtGrid[1], 500, 0).every((p) => p.w >= 1.99), 'a column of cells stretches, and its neighbour gives way');
      const dtId = (await caller.printDesigns.save({ group: 'commercial', name: 'T', design: { ...fdOf('ruled').design, pieces: [...dtItems, ...dtGrid, { id: 'l', band: 'header', kind: 'line', x: 1, y: 1, w: 50, h: 0.3, dash: 'double', angle: 45, opacity: 50 }, { id: 't', band: 'header', kind: 'text', x: 1, y: 1, w: 50, h: 9, text: 'x', bold: true, font: 'naskh', italic: true }] } as any })).id; const dtHtml = (await caller.printLibrary.document({ kind: 'sale', id: prSale, design: `my-${dtId}` }))!.html; assert(dtHtml.includes('border-top:0.8mm double') && dtHtml.includes('rotate(45deg)') && dtHtml.includes('opacity:0.5') && dtHtml.includes('OS Naskh B') && dtHtml.includes('font-style:italic'), 'lines, fonts and turns print'); await caller.printDesigns.remove({ id: dtId });
    }
    { // Lining up in the designer.
      const { lineUp, snap } = await import('../../client-app/src/shared/lib/designAlign.js'); const laThree = [{ x: 0, y: 0, w: 10, h: 5 }, { x: 50, y: 3, w: 30, h: 5 }, { x: 12, y: 8, w: 20, h: 5 }];
      assert(lineUp(laThree, 'right').map((p) => p.x).join() === '70,50,60' && lineUp(laThree, 'top').every((p) => p.y === 0) && lineUp(laThree, 'across').map((p) => p.x).join() === '0,50,20' && lineUp([laThree[0]], 'center', { x: 0, y: 0, w: 210, h: 50 })[0].x === 100 && snap([10, 20], 4.6, [25, 60], 1).at === 25 && snap([10, 20], 3, [25], 1).by === 3, 'pieces line up');
    }
    { // Conditions: what prints, and what moves up in its place.
      const cdOf = (value: string, is: any, wanted?: string) => isShown({ field: 'A', is, value: wanted }, { A: value }); assert(!cdOf('0.00', 'filled') && cdOf('1,250.00', 'more', '١٢٠٠') && cdOf('', 'empty') && cdOf('0', 'empty') && cdOf('5.00', 'equals', '5') && cdOf('نقدي', 'not', 'آجل') && !cdOf('', 'less', '5') && cdOf('2026-01-01', 'filled'), 'conditions');
      const cdAt = (discount: string) => arrange(fdOf('gold').design, 'footer', { DISCOUNT: discount }); const cdY = (d: ReturnType<typeof cdAt>, text: string) => Math.round(d.pieces.find((p) => p.text?.includes(text))!.y * 10) / 10; const cdFull = cdAt('20.00'); const cdNone = cdAt('0.00');
      assert(cdNone.pieces.length === cdFull.pieces.length - 3 && cdY(cdFull, 'Total Due') === 32.2 && cdY(cdNone, 'Total Due') === 24.9 && cdY(cdNone, 'AMOUNT_WORDS') === cdY(cdFull, 'AMOUNT_WORDS') && Math.round(cdNone.pieces.find((p) => p.kind === 'box')!.h * 10) === 302 && cdNone.height === cdFull.height, 'no discount, no row, and the totals close up');
      const cdRow = (id: string, y: number, more = {}) => ({ id, band: 'header', kind: 'text', x: 10, y, w: 190, h: 10, text: id, ...more }); const cdWide = arrange({ ...fdOf('gold').design, bands: { header: 60, columns: 0, line: 0, footer: 0 }, pieces: [cdRow('a', 0), cdRow('b', 10, { when: { field: 'X', is: 'filled', close: true } }), cdRow('c', 20, { when: { field: 'X', is: 'filled', close: true } }), cdRow('d', 45)] as any }, 'header', {}); assert(cdWide.height === 40 && cdWide.pieces.map((p) => p.y).join() === '0,25', 'rows across the page shorten it');
      assert((await caller.printDesigns.sample({ group: 'commercial' })).fields.PAYMENT_STATUS === 'مدفوعة' && !(await caller.printDesigns.sample({ group: 'journal' })).fields.PAYMENT_STATUS, 'paid when issued');
    }
    { // Designs as a file: the user's fields come without their values, and nothing here is lost unless asked.
      const dfCount = async () => Number((await q(client, 'SELECT count(*)::int AS n FROM print_designs WHERE org_id = $1', [orgId])).rows[0].n);
      const dfFile = await caller.printDesigns.exportFile({ code: `my-${fcId}` }); const dfItem = dfFile.designs[0]; assert(dfFile.designs.length === 1 && dfItem.name === 'C' && dfItem.fields.some((f) => f.code === 'IBAN') && !JSON.stringify(dfItem.fields).includes('value'), 'a design as a file');
      const dfSend = (item: unknown, replace = false, approve = false) => caller.printDesigns.importOne({ item, replace, approve }); const dfStart = await dfCount(); assert((await dfSend(dfItem)).code === `my-${fcId}` && await dfCount() === dfStart, 'the same again adds nothing');
      const dfOther = { ...dfItem, design: { ...dfItem.design, color: '#010203' }, uses: ['out_invoice', 'payment_in', 'x'], fields: [{ code: 'DF_NEW', nameAr: 'حقل', nameEn: 'F', fieldType: 'Text', category: 'Custom Fields' }] };
      const dfBefore = (await caller.printLibrary.settings()).designs; const dfCopy = await dfSend(dfOther, false, true); const dfAfter = (await caller.printLibrary.settings()).designs; assert(dfCopy.code !== `my-${fcId}` && dfCopy.blank[0] === 'حقل' && dfAfter.out_invoice === dfCopy.code && dfAfter.payment_in === dfBefore.payment_in && (await dfSend(dfOther)).code === dfCopy.code && await dfCount() === dfStart + 1, 'another of that name is kept beside it, and prints only its own documents');
      assert((await dfSend({ ...dfOther, design: { ...dfItem.design, color: '#040506' } }, true)).code === `my-${fcId}` && await dfCount() === dfStart + 1, 'or takes its place');
      const dfStd = { ...dfOther, base: 'ruled', uses: [], fields: [] }; assert((await dfSend(dfStd)).code === 'std-ruled' && (await dfSend({ ...dfStd, name: 'R', design: { ...dfItem.design, color: '#070809' } })).code.startsWith('my-') && (await dfSend({ ...dfStd, design: fdOf('ruled').design }, true)).code === 'std-ruled' && !(await caller.printDesigns.exportFile({})).designs.some((d) => d.base), "the program's design, changed here or not");
      await refused(() => dfSend({ ...dfOther, design: { ...dfItem.design, pieces: [{ id: 'p', band: 'header', kind: 'text', x: '0;}<script>', y: 0, w: 1, h: 1 }] } }), 'غير صالح', 'a broken file'); await caller.printLibrary.saveDesigns({ out_invoice: dfBefore.out_invoice });
    }
    const sdSave = (base: string, group: any, color: string) => caller.printDesigns.save({ group, base, name: 'x', design: { ...fdOf('ruled').design, color, pieces: [{ id: 'p1', band: 'header', kind: 'text', x: 1, y: 1, w: 50, h: 5, text: 'CHANGED {TOTAL}', color: 'main' }] } as any }); await caller.printLibrary.saveDesigns({ out_invoice: 'std-ruled' }); await sdSave('ruled', 'commercial', '#123456'); await sdSave('ruled', 'commercial', '#654321'); const sdHtml = await htmlOf('sale', prSale); assert(sdHtml.includes('CHANGED') && sdHtml.includes('#654321') && (await caller.printLibrary.catalogue()).designs.filter((d) => d.changed).length === 1 && !(await caller.printLibrary.catalogue()).designs.some((d) => d.category === 'mine' && d.name === 'x'), 'a program design, changed'); await refused(() => sdSave('ruled', 'voucher', '#123456'), 'غير موجود', 'as another kind'); await caller.printDesigns.restore({ base: 'ruled' }); assert(!(await htmlOf('sale', prSale)).includes('CHANGED'), 'and back as it came');
    pass('print library: every design, options, documents, rights');

    // ── The print center ──
    const pcKey = '6f9619ff-8b86-4d01-b42d-00cf4fc964ff'; const pcKey2 = '6f9619ff-8b86-4d01-b42d-00cf4fc964fe'; const pcExpress = (await import('express')).default; const { hubApi } = await import('../src/services/printCenter.js');
    const pcApp = pcExpress(); pcApp.use(pcExpress.json()); pcApp.use(hubApi); const pcServer = pcApp.listen(0); const pcUrl = `http://127.0.0.1:${(pcServer.address() as any).port}`;
    const hub = async (path: string, body: object, token = '') => { const r = await fetch(pcUrl + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json() as any) }; };
    try {
      const pc = caller.printCenter; const desk = (await pc.hello({ key: pcKey, name: 'PC-1', printers: ['HP', 'Roll'] })).deviceId;
      assert((await pc.hello({ key: pcKey, name: 'PC-1', printers: ['HP', 'Roll'] })).deviceId === desk && (await pc.route({ kind: 'sales' })) === null, 'a computer is known once; no rule, no printer');
      const { code } = await pc.pairingCode(); const paired = await hub('/agent/register', { pairing_code: code.toLowerCase(), os: 'windows', hostname: 'PC-2' }); assert(paired.status === 201 && (await hub('/agent/register', { pairing_code: code, os: 'windows' })).status === 400 && (await hub('/agent/heartbeat', {}, 'x')).status === 401, 'a code pairs once');
      const T = paired.agent_token; const hubId = (await pc.overview()).devices.find((d) => d.name === 'PC-2')!.id; await pc.addPrinter({ deviceId: hubId, windowsName: 'Epson' });
      const line = (kind: any, onDevice: number, windowsName: string, more = {}) => ({ kind, branchId: null, deviceId: null, onDevice, windowsName, copies: 1, preview: true, ...more });
      await pc.saveRules([line('document', desk, 'HP'), line('sales', hubId, 'Epson', { copies: 2 }), line('sales', desk, 'Roll', { branchId: otherBranch }), line('document', desk, 'Roll', { deviceId: hubId })]);
      const to = async (input: any) => (await clerk.call.printCenter.route(input))?.printer ?? null;
      assert(await to({ kind: 'stock' }) === 'HP' && await to({ kind: 'sales' }) === 'Epson' && await to({ kind: 'sales', branchId: otherBranch }) === 'Roll' && await to({ kind: 'sales', branchId: otherBranch, deviceId: hubId }) === 'Roll' && await to({ kind: 'receipt' }) === null && await to({ kind: 'sales', key: pcKey }) === 'Epson', 'computer, then branch, then kind');
      { // Thermal printers by address, and one branch's printer.
        const before = (await pc.overview()).rules; const ip = 'IP 192.168.1.50:9100'; const [{ id: branchId }] = (await q(client, 'SELECT id FROM warehouses WHERE org_id = $1 ORDER BY id LIMIT 1', [orgId])).rows;
        await refused(() => pc.addPrinter({ deviceId: desk, windowsName: 'IP 192.168.1.500:9100' }), 'غير صحيح', 'a wrong address'); await refused(() => pc.addPrinter({ deviceId: desk, windowsName: 'IP 8.8.8.8:9100' }), 'الداخلية', 'an address outside'); await refused(() => pc.addPrinter({ deviceId: desk, windowsName: 'IP 192.168.1.50:22' }), 'غير صحيح', 'not a printer port'); await refused(() => pc.saveRules([line('sales', desk, ip)]), 'الإيصالات', 'A4 to a receipt printer');
        await pc.setRule({ kind: 'kitchen', branchId, printer: { onDevice: desk, windowsName: ip } }); await pc.setRule({ kind: 'kitchen', branchId, printer: { onDevice: desk, windowsName: ip + ' 58mm' } }); assert((await pc.route({ kind: 'kitchen', branchId }))?.printer === ip + ' 58mm' && (await pc.overview()).rules.length === before.length + 1, 'the branch kitchen printer'); await pc.setRule({ kind: 'kitchen', branchId, printer: null }); assert(JSON.stringify((await pc.overview()).rules) === JSON.stringify(before), 'the other rules stay'); await pc.removePrinter({ deviceId: desk, windowsName: ip }); await pc.removePrinter({ deviceId: desk, windowsName: ip + ' 58mm' }); }
      await refused(() => pc.saveRules([line('sales', desk, 'HP'), line('sales', desk, 'Roll')]), 'مكرر', 'two rules for one thing'); await refused(() => pc.saveRules([line('sales', 999999, 'HP')]), 'غير موجود', 'a computer of no one'); await refused(() => clerk.call.printCenter.saveRules([]), '', 'rules without the right'); await refused(() => clerk.call.printCenter.jobs(), '', 'the log without the right');
      const { printerId: hp } = await pc.addPrinter({ deviceId: desk, windowsName: 'HP' }); const { printerId: epson } = await pc.addPrinter({ deviceId: hubId, windowsName: 'Epson' }); const uid = () => crypto.randomUUID(); const last = async () => (await pc.jobs())[0];
      const own = uid(); assert((await pc.submit({ uuid: own, printerId: hp, html: '<p>1</p>', key: pcKey })).html === '<p>1</p>' && (await pc.submit({ uuid: own, printerId: hp, html: '<p>1</p>', key: pcKey })).html === null && (await pc.claim({ key: pcKey })).length === 0, 'its own printer: printed at once, and once'); await pc.report({ key: pcKey, uuid: own, error: 'no paper' }); assert((await last()).status === 'failed' && (await last()).error === 'no paper', 'a failure is kept');
      await clerk.call.printCenter.submit({ uuid: uid(), printerId: hp, html: '<p>2</p>', copies: 3, key: pcKey2 }); assert((await pc.claim({ key: pcKey2 })).length === 0, 'another computer does not take it'); const got = await pc.claim({ key: pcKey }); assert(got.length === 1 && got[0].copies === 3 && (await pc.claim({ key: pcKey })).length === 0, 'from another computer: taken once'); await pc.report({ key: pcKey, uuid: got[0].uuid }); assert((await last()).status === 'sent', 'and reported');
      // Device Hub, as its own client speaks
      const beat = await hub('/agent/heartbeat', { printers: [] }, T); assert(beat.assigned_printers.length === 1 && beat.assigned_printers[0].odoo_printer_id === epson && epson > 500000 && beat.server_capabilities.includes('execution_fencing_v2'), 'its printers');
      const send = async () => { const uuid = uid(); await q(client, "INSERT INTO print_jobs (org_id, uuid, printer_id, device_id, printer_name, name, pdf, copies) VALUES ($1, $2, $3, $4, 'Epson', 'INV', '%PDF-x', 2)", [orgId, uuid, epson, hubId]); }; let seq = 0; const ask = (more = {}) => hub('/jobs/claim', { protocol_version: 2, request_seq: ++seq, max: 5, printers: [{ printer_id: epson, available_slots: 1 }], ...more }, T);
      await send(); await send(); const first = await ask(); assert(first.jobs.length === 1 && first.jobs[0].copies === 2 && Buffer.from(first.jobs[0].pdf_data_base64, 'base64').toString() === '%PDF-x', 'as many as it has room for'); seq--; assert((await ask()).jobs[0].id === first.jobs[0].id && (await ask({ request_seq: 1, max: 4 })).status === 409 && (await ask({ printers: [{ printer_id: hp, available_slots: 1 }] })).unauthorized_printer_ids[0] === hp, 'a repeat gets the same job; not the printers of others');
      const job = first.jobs[0]; const at = `/jobs/${job.id}`; const say = (status: string, token: string, more = {}) => hub(`${at}/status`, { status, execution_token: token, ...more }, T); const started = await hub(`${at}/execution/begin`, { expected_execution_token: job.server_execution_token, attempt_id: 'a1' }, T); const tk = started.server_execution_token;
      assert(tk !== job.server_execution_token && (await hub(`${at}/execution/begin`, { expected_execution_token: 'x', attempt_id: 'a2' }, T)).error === 'stale_execution' && (await say('sending', job.server_execution_token)).error === 'stale_execution' && (await say('confirmed', tk)).error === 'invalid_transition', 'only the current attempt, in order');
      const sendingAck = await say('sending', tk); assert(sendingAck.ok && sendingAck.job_id === job.id && sendingAck.attempt_id === 'a1' && sendingAck.execution_token === tk && (await say('sending', tk)).idempotent, 'allowed to send'); await say('accepted_by_transport', tk); assert((await say('confirmed', tk)).ok && (await pc.jobs()).some((j) => j.id === job.id && j.status === 'confirmed'), 'printed');
      const second = (await ask()).jobs[0]; await q(client, "UPDATE print_jobs SET expires_at = now() - interval '1 minute' WHERE id = $1", [second.id]); assert((await hub(`/jobs/${second.id}/execution/begin`, { expected_execution_token: second.server_execution_token, attempt_id: 'b' }, T)).error === 'job_expired', 'too late does not print');
      await pc.reprint({ id: job.id }); const waiting = await last(); assert(waiting.status === 'queued' && waiting.copies === 2, 'again'); await pc.cancel({ id: waiting.id }); assert((await ask()).jobs.length === 0, 'cancelled does not print');
      const { code: next } = await pc.pairingCode(); const renewed = await hub('/agent/register', { pairing_code: next, os: 'windows', hostname: 'PC-2b' }); assert((await hub('/agent/retire', { reassign_to_agent_uuid: renewed.agent_uuid }, T)).reassigned_printers === 1 && (await hub('/agent/heartbeat', {}, T)).status === 401 && (await pc.overview()).rules.length === 4, 'paired again: printers and rules move'); await pc.removeDevice({ id: desk }); assert((await pc.overview()).rules.length === 1, 'a removed computer takes its rules'); await pc.saveRules([]);
    } finally { pcServer.close(); }
    pass('print center: rules, desktop, Device Hub, log');

    // ── Support drafts ──
    const owner = await member('superadmin', 'p-owner'); const lc = (who: any) => who.licenseCenter;
    const sTicket = Number((await q(client, "INSERT INTO lc_support_tickets (ticket_number, org_name, subject, description, status, submitter_name) VALUES ('SUP-T1', 'Secret Co', 'printing', 'x', 'open', 'Secret Name') RETURNING id")).rows[0].id);
    const say = (from: string, body: string, hours: number) => q(client, "INSERT INTO lc_support_ticket_messages (ticket_id, sender_type, body, created_at) VALUES ($1, $2, $3, now() - make_interval(hours => $4::int))", [sTicket, from, body, hours]);
    const waitingFor = async (who: typeof caller) => (await who.alerts.list()).filter((a) => a.kind === 'support').length;
    await say('client', 'invoice does not print', 1); assert(await waitingFor(owner.call) === 0, 'not late yet'); await q(client, "UPDATE lc_support_ticket_messages SET created_at = now() - interval '3 hours' WHERE ticket_id = $1", [sTicket]);
    assert(await waitingFor(owner.call) === 1 && await waitingFor(caller) === 0, 'support is reminded, others are not');
    await refused(() => lc(owner.call).draftReply({ ticketId: sTicket }), 'غير مهيأ', 'a draft without a key'); await refused(() => lc(caller).draftReply({ ticketId: sTicket }), '', 'a draft for who is not the owner');
    await q(client, "INSERT INTO ai_settings (org_id, enabled, provider, base_url, model, api_key_enc, max_tokens, temperature) VALUES ($1, true, 'openai', 'http://ai.test/v1', 'm', 'k', 500, 0.3)", [orgId]);
    const aiFetch = globalThis.fetch; let sentAi = ''; globalThis.fetch = (async (_url: any, init: any) => { sentAi = init.body; return new Response(JSON.stringify({ choices: [{ message: { content: 'try this' } }] })); }) as typeof fetch;
    try { assert((await lc(owner.call).draftReply({ ticketId: sTicket })).draft === 'try this' && sentAi.includes('does not print') && !sentAi.includes('Secret'), 'a draft from the conversation, without who it is'); } finally { globalThis.fetch = aiFetch; }
    assert((await q(client, "SELECT count(*)::int n FROM lc_support_ticket_messages WHERE ticket_id = $1 AND sender_type = 'support'", [sTicket])).rows[0].n === 0, 'nothing is sent'); await say('support', 'answer', 0); assert(await waitingFor(owner.call) === 0, 'answered');
    pass('support: drafts to review, reminders');

    // ── Messages: nothing leaves, every provider is played here ──
    const msg = await import('../src/services/messaging.js'); const { dueTurn, reportSettings } = await import('../src/services/messageReports.js');
    const realFetch = globalThis.fetch; const calls: Array<{ url: string; body: any }> = []; let answer: (url: string) => { status?: number; body: unknown } = () => ({ body: { ok: true, result: { message_id: 7, username: 'shop_bot' } } });
    globalThis.fetch = (async (url: any, init: any) => { calls.push({ url: String(url), body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body }); const a = answer(String(url)); return new Response(JSON.stringify(a.body), { status: a.status ?? 200 }); }) as typeof fetch;
    try {
      await refused(() => caller.messaging.saveChannel({ channel: 'telegram', name: 'Bot', enabled: true, settings: {} }), 'التوكن', 'a channel on without a key');
      const bot = (await caller.messaging.saveChannel({ channel: 'telegram', name: 'Bot', enabled: true, settings: { welcome: 'hello' }, secret: '123:SECRET' })).id;
      await refused(() => caller.messaging.saveChannel({ channel: 'telegram', name: 'Again', enabled: true, settings: {}, secret: '123:SECRET' }), 'مضاف', 'the same bot twice'); await refused(() => caller.messaging.saveChannel({ channel: 'telegram', name: 'Bot', enabled: true, settings: {}, secret: '9:OTHER' }), 'بنفس الاسم', 'the same name twice');
      const kept = (await q(client, "SELECT secret FROM message_channels WHERE org_id = $1 AND channel = 'telegram'", [orgId])).rows[0].secret;
      assert(kept.startsWith('ENC:') && !JSON.stringify(await caller.messaging.channels()).includes('SECRET'), 'the key is encrypted and never answered');
      assert((await caller.messaging.checkChannel({ id: bot })).message.includes('@shop_bot'), 'a working bot says its name');
      await refused(() => seller.call.messaging.channels(), 'صلاحية', 'a seller reading the channels'); await refused(() => seller.call.messaging.launchCampaign({ id: 1, test: false }), 'صلاحية', 'a seller sending a campaign');
      // People who pressed Start
      const chat = (id: number, first_name: string) => ({ id, type: 'private', first_name });
      answer = (url) => ({ body: { ok: true, result: url.endsWith('getUpdates') ? [{ update_id: 5, message: { text: '/start', chat: chat(1001, 'Boss') } }, { update_id: 6, message: { text: '/start', chat: chat(1002, 'Buyer') } }, { update_id: 7, message: { text: '/start', chat: chat(1003, 'Gone') } }, { update_id: 8, message: { text: '/stop', chat: chat(1003, 'Gone') } }] : { message_id: 1 } } });
      assert((await caller.messaging.refreshSubscribers()).added === 3 && calls.filter((c) => c.body?.text === 'hello').length === 3, 'subscribers are added and welcomed');
      answer = () => ({ body: { ok: true, result: [] } }); await caller.messaging.refreshSubscribers(); assert(calls.at(-1)!.body.offset === 9, 'each update is read once');
      answer = () => ({ body: { ok: true, result: { message_id: 9 } } });
      const people = await caller.messaging.recipients(); const mBoss = people.find((p) => p.name === 'Boss')!; const mBuyer = people.find((p) => p.name === 'Buyer')!; assert(!people.find((p) => p.name === 'Gone')!.isActive, '/stop stops');
      await caller.messaging.saveRecipient({ ...mBoss, isInternal: true }); await caller.messaging.saveRecipient({ ...mBuyer, customerId: aCustomer });
      assert((await q(client, 'SELECT telegram_id FROM customers WHERE id = $1', [aCustomer])).rows[0].telegram_id === '1002', 'the customer card gets the chat');
      const phone = await caller.messaging.saveRecipient({ channelId: (await caller.messaging.saveChannel({ channel: 'whatsapp', name: 'WA off', enabled: false, settings: {} })).id, address: '٠٥٠ 123 4567', name: 'W', customerId: null, isInternal: false, isActive: false });
      assert((await caller.messaging.recipients()).find((p) => p.id === phone.id)!.address === '966501234567', 'a local mobile becomes international');
      // Campaigns
      const campaign = await caller.messaging.saveCampaign({ name: 'Sale', settings: { channelId: bot, body: 'Hi {name}' } });
      assert((await caller.messaging.audience({ id: campaign.id })).names.join() === 'A customer', 'neither the company nor who stopped');
      const second = (await caller.messaging.saveChannel({ channel: 'telegram', name: 'Second', enabled: false, settings: {}, secret: '8:SECOND' })).id; assert(!(await caller.messaging.audience({ id: (await caller.messaging.saveCampaign({ name: 'Two', settings: { channelId: second, body: 'x' } })).id })).count, 'a second bot has its own people'); await caller.messaging.removeChannel({ id: second });
      await caller.messaging.launchCampaign({ id: campaign.id, test: false }); await refused(() => caller.messaging.launchCampaign({ id: campaign.id, test: false }), 'اتبعتت', 'the same campaign twice');
      answer = () => ({ status: 429, body: { ok: false, parameters: { retry_after: 30 } } }); assert((await msg.sendNext())!.status === 'queued', 'a busy provider is tried again later');
      assert(await msg.sendNext() === null, 'and not before its time'); await q(client, "UPDATE document_send_logs SET next_at = now() WHERE status = 'queued'");
      answer = () => ({ body: { ok: true, result: { message_id: 9 } } }); assert((await msg.sendNext())!.status === 'sent' && calls.at(-1)!.body.text === 'Hi A customer', 'then it goes');
      const done = (await caller.messaging.campaigns()).find((c) => c.id === campaign.id)!; assert(done.sent === 1 && !done.waiting && !done.failed, 'the campaign counts what happened');
      // Reports
      const at = (time: string) => new Date(`2026-12-08T${time}`); const daily = reportSettings.parse({ kind: 'sales', channelId: bot, recipients: [mBoss.id], hour: 8, minute: 30 });
      assert(dueTurn(daily, at('08:29:00')) === null && dueTurn(daily, at('12:00:00')) === 'D2026-12-08' && dueTurn({ ...daily, every: 'week', weekday: 3 }, at('12:00:00')) === null, 'daily and weekly turns');
      assert(dueTurn({ ...daily, every: 'minutes', minutes: 30, fromHour: 8 }, at('08:45:00')) === 'T2026-12-08/1' && dueTurn({ ...daily, every: 'minutes', fromHour: 9 }, at('08:45:00')) === null && dueTurn({ ...daily, every: 'month', monthDay: 9 }, at('12:00:00')) === null, 'within the hours, and monthly');
      const report = await caller.messaging.saveReport({ name: 'Daily', isActive: true, settings: { ...daily, period: 'today', profit: true, excel: true, hour: 0, minute: 0 } });
      await refused(() => caller.messaging.removeChannel({ id: bot }), 'Daily', 'a channel a report uses'); await msg.runDueReports(); assert(await msg.sendNext() === null, 'a time already passed waits for tomorrow');
      await q(client, 'UPDATE message_reports SET last_turn = NULL WHERE id = $1', [report.id]); await msg.runDueReports(); await msg.runDueReports();
      assert((await msg.sendNext())!.status === 'sent' && await msg.sendNext() === null && calls.at(-1)!.url.endsWith('sendDocument') && calls.at(-1)!.body.get('caption').includes('الربح'), 'the report goes once, with its sheet');
      const net = (await q(client, "SELECT sum((CASE WHEN invoice_type IN ('return','credit_note') THEN -1 ELSE 1 END) * (total - tax_amount) * base_rate) n FROM sales_invoices WHERE org_id = $1 AND status NOT IN ('draft','cancelled') AND invoice_type IN ('sale','return','credit_note','debit_note') AND invoice_date::date = current_date", [orgId])).rows[0].n;
      const text = (kind: 'sales' | 'products' | 'alerts') => caller.messaging.previewReport({ name: 'x', settings: { ...daily, kind, period: 'today' } }).then((r) => r.body);
      const shownNet = Number(net).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); assert((await text('sales')).includes(shownNet) && (await text('products')).includes(shownNet), 'sales and products add up to the invoices'); assert((await text('alerts')).includes('A customer'), 'what needs attention');
      const clerkRights = (screens: object, hidden: string[] = []) => caller.permissions.save({ kind: 'user', id: clerk.id, rights: { screens, actions: [], approval: [], maxLineDiscount: 0, maxDocDiscount: 0, tiers: [], branches: [otherBranch], books: [], hidden } as any });
      await clerkRights({ messaging: ['view', 'edit'], stock_reports: ['view'] }, ['prod_cost']);
      await refused(() => clerk.call.messaging.previewReport({ name: 'x', settings: { ...daily, profit: true } }), 'التكلفة', 'profit for who may not see cost'); await refused(() => clerk.call.messaging.previewReport({ name: 'x', settings: { ...daily, branches: [warehouseId] } }), 'بره صلاحيات', 'another branch');
      await refused(() => clerk.call.messaging.saveChannel({ channel: 'telegram', name: 'x', enabled: false, settings: {} }), 'الإعدادات', 'channels are for the settings'); await caller.permissions.clear({ kind: 'user', id: clerk.id });
      // Each new invoice
      await caller.messaging.saveReport({ name: 'New', isActive: true, settings: { ...daily, kind: 'invoice' } }); await msg.runDueReports(); assert(await msg.sendNext() === null, 'older invoices are not news');
      const fresh = await lSell(); await msg.runDueReports(); await msg.runDueReports(); assert((await msg.sendNext())!.status === 'sent' && await msg.sendNext() === null && calls.at(-1)!.body.text.includes('فاتورة جديدة'), 'a new invoice is told once');
      // A document
      const ready = await caller.messaging.forDocument({ invoiceId: fresh.id }); assert(ready.body.includes('فاتورة مبيعات رقم') && !ready.body.includes('{') && ready.channels.length === 1 && ready.channels[0].id === bot, 'the message is filled in');
      const viaLink = await caller.messaging.sendDocument({ invoiceId: fresh.id, channel: 'whatsapp', channelId: null, to: '0501234567', body: 'x' }); assert(viaLink.url?.startsWith('https://wa.me/966501234567') && (await caller.messaging.forDocument({ invoiceId: fresh.id })).log[0].status === 'opened', 'without the API it is opened, not sent');
      answer = () => ({ status: 403, body: { ok: false } }); assert((await caller.messaging.sendDocument({ invoiceId: fresh.id, channel: 'telegram', channelId: bot, to: '1002', body: 'x' })).status === 'failed' && !(await caller.messaging.recipients()).find((p) => p.id === mBuyer.id)!.isActive, 'who blocked the bot is stopped');
      await refused(() => viewer.call.messaging.sendDocument({ invoiceId: 99999999, channel: 'telegram', channelId: bot, to: '1002', body: 'x' }), 'غير موجود', 'a document that is not there');
      // WhatsApp templates, and Resend with a file
      const waId = (await caller.messaging.saveChannel({ channel: 'whatsapp', name: 'WA', enabled: true, settings: { phoneNumberId: '55', template: 'news' }, secret: 'WKEY' })).id; answer = () => ({ body: { messages: [{ id: 'wamid' }] } });
      const wa = await caller.messaging.sendDocument({ invoiceId: fresh.id, channel: 'whatsapp', channelId: waId, to: '0501234567', body: 'a\nb' }); const sentWa = calls.at(-1)!.body; assert(wa.status === 'sent' && sentWa.template.name === 'news' && sentWa.template.components[0].parameters[0].text === 'a | b', 'an approved template, on one line');
      const mailId = (await caller.messaging.saveChannel({ channel: 'email', name: 'Mail', enabled: true, settings: { provider: 'resend', fromEmail: 'a@b.co' }, secret: 'RKEY' })).id; await refused(() => caller.messaging.saveChannel({ id: mailId, channel: 'email', name: 'Mail', enabled: true, settings: { provider: 'smtp', host: 'evil.test' } }), 'كلمة المرور', 'the password does not follow to another server');
      answer = () => ({ body: { id: 'r1' } }); const mail = await caller.messaging.sendDocument({ invoiceId: fresh.id, channel: 'email', channelId: mailId, to: 'c@d.co', body: '<b>', html: '<html><body>فاتورة<script>document.body.innerHTML=""</script></body></html>' });
      assert(mail.status === 'sent' && Buffer.from(calls.at(-1)!.body.attachments[0].content, 'base64').subarray(0, 4).toString() === '%PDF' && calls.at(-1)!.body.html.includes('&lt;b&gt;'), 'the invoice goes as a PDF');
      assert((await q(client, "SELECT count(*)::int n FROM document_send_logs WHERE file IS NOT NULL AND status <> 'queued'")).rows[0].n === 0, 'files are not kept after sending');
      await q(client, 'UPDATE message_reports SET is_active = false');
    } finally { globalThis.fetch = realFetch; }
    pass('messages: channels, subscribers, campaigns, reports, documents');

    // ── The customer's own page ──
    const portal = await import('../src/services/customerPortal.js');
    const pPort = 20000 + Math.floor(Math.random() * 20000);
    try {
      await q(client, "UPDATE customers SET phone = '0551234567' WHERE id = $1", [aCustomer]);
      await q(client, "UPDATE sales_invoices SET seller_legal_name = 'Shop', seller_tax_number = '300000000000003' WHERE invoice_number IN ('AL-1', 'AL-2')");
      const pInvoice = async (number: string) => Number((await q(client, 'SELECT id FROM sales_invoices WHERE org_id = $1 AND invoice_number = $2', [orgId, number])).rows[0].id);
      const token = (await caller.portal.makeLink({ customerId: aCustomer })).url.split('/c/')[1]; assert(token.length === 32 && !JSON.stringify((await q(client, 'SELECT * FROM customer_portal_links')).rows).includes(token), 'the link is not kept readable');
      await refused(() => viewer.call.portal.makeLink({ customerId: aCustomer }), 'صلاحية', 'a viewer opening an account to the outside'); await refused(() => caller.portal.saveSettings({ enabled: true, publicUrl: 'javascript:1' }), '', 'a link that is not one');
      await caller.portal.saveSettings({ enabled: true, port: pPort, publicUrl: 'https://shop.test/', askPhone: true }); assert((await caller.portal.link({ customerId: aCustomer })).url === `https://shop.test/c/${token}`, 'the address from outside');
      const get = (path: string, init?: RequestInit) => fetch(`http://127.0.0.1:${pPort}${path}`, { redirect: 'manual', ...init }); const at = `/c/${token}`;
      assert((await get('/')).status === 404 && (await get('/api/health')).status === 404 && (await get('/c/wrong')).status === 404, 'nothing else answers there');
      const locked = await get(at); assert(!(await locked.text()).includes('A customer') && (await get(`${at}?invoice=${await pInvoice('AL-1')}`)).headers.get('content-type')!.includes('html'), 'nothing before the phone digits');
      const enter = (code: string) => get(at, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `code=${code}` });
      assert((await enter('1111')).status === 403, 'wrong digits'); const inside = await enter('4567'); const cookie = inside.headers.get('set-cookie')!.split(';')[0]; assert(inside.status === 303, 'the right ones');
      const see = (query = '') => get(at + query, { headers: { cookie } }); const home = await (await see('?from=2000-01-01')).text();
      assert(home.includes('A customer') && home.includes('>70.00<') && home.includes('AL-3') && (home.match(/طباعة PDF/g) ?? []).length === 2, 'the statement, and print for invoices with seller details');
      const pdf = Buffer.from(await (await see(`?invoice=${await pInvoice('AL-1')}`)).arrayBuffer()); assert(pdf.subarray(0, 4).toString() === '%PDF' && Buffer.from(await (await see('?pdf=1')).arrayBuffer()).subarray(0, 4).toString() === '%PDF', 'the invoice and the statement as PDF');
      await q(client, "UPDATE sales_invoices SET seller_legal_name = 'Shop', seller_tax_number = '300000000000003' WHERE id = $1", [first.id]); assert((await see(`?invoice=${first.id}`)).status === 404, 'not another customer invoice');
      const other = (await caller.portal.makeLink({ customerId: lCustomer })).url.split('/c/')[1]; assert(!(await (await get(`/c/${other}`, { headers: { cookie } })).text()).includes('رصيدك'), 'one entry does not open another customer');
      for (let i = 0; i < 5; i++) await enter('0000'); assert((await enter('4567')).status === 429, 'guessing is stopped');
      await caller.portal.closeLink({ customerId: aCustomer }); assert((await see()).status === 404, 'a closed link');
    } finally { await caller.portal.saveSettings({ enabled: false, port: pPort }); }
    assert(!portal.isListening(pPort), 'switched off, the port is closed'); pass('customer portal: link, phone digits, statement, invoices');
    pass('discounts: rules, stacking, caps, coupons, tiers, seller limits');
    // Accounts
    const boss = await member('superadmin', 'p-boss');
    await refused(() => caller.users.update({ id: boss.id, newPassword: 'x1' }), 'المدير العام', 'a manager changing the general manager');
    const alone = fyUser('admin'); const only = await alone.users.create({ username: 'only-admin', name: 'Only', password: 'x1', role: 'admin' });
    await refused(() => alone.users.updateRole({ userId: only.id, role: 'viewer' }), 'آخر مدير', 'demoting the last manager');
    pass('permissions: screens, groups, selling limits, approval, accounts');

    // Fixed assets: a year's machine, worn down by the day, made dearer, sold.
    {
      const fa = caller.fixedAssets; const near = (x: number, y: number) => Math.abs(x - y) < 0.011;
      // Here the assets post to their group accounts; their own accounts are tested with the others below.
      await q(client, 'INSERT INTO own_account_settings (org_id, open_on_save) VALUES ($1, false) ON CONFLICT (org_id) DO UPDATE SET open_on_save = false', [orgId]);
      const account = async (code: string, name: string, type: string) => Number((await q(client, "INSERT INTO chart_of_accounts (org_id, code, name, account_type, allow_posting, is_parent, is_active) VALUES ($1, $2, $3, $4, true, false, true) RETURNING id", [orgId, code, name, type])).rows[0].id);
      const [machines, wear, wearCost, result] = [await account('1700', 'Machines', 'asset'), await account('1790', 'Accumulated', 'asset'), await account('5700', 'Depreciation', 'expense'), await account('4700', 'Disposal', 'income')];
      const cash = acc.get('1100')!; const fyClosed = await q(client, 'SELECT closed_until FROM posting_settings WHERE org_id = $1', [orgId]); void fyClosed;
      const group = await fa.saveGroup({ code: 'MCH', name: 'Machines', lifeMonths: 12, salvagePercent: 0, assetAccountId: machines, accumulatedAccountId: wear, expenseAccountId: wearCost, resultAccountId: result, isActive: true });
      await refused(() => fa.saveGroup({ code: 'MCH', name: 'Again', lifeMonths: 12, salvagePercent: 0, assetAccountId: null, accumulatedAccountId: null, expenseAccountId: null, resultAccountId: null, isActive: true }), 'مستخدم', 'a group code twice');
      const base = { code: '', groupId: group.id, warehouseId, costCenter: '', serialNo: '', location: '', custodian: '', supplier: '', purchaseRef: '', notes: '' };
      const press = await fa.saveAsset({ ...base, name: 'Press', purchaseDate: '2030-01-01', startDate: '2030-01-01', cost: 12000, salvage: 0, lifeMonths: 12 });
      assert(press.code === '00001', 'an asset takes the next number of its group: ' + press.code);
      const sub = await fa.saveGroup({ code: 'MCH-P', name: 'Presses', parentId: group.id, firstNumber: 5000, lastNumber: 5001, increment: 1, digits: 4, lifeMonths: 12, salvagePercent: 0, assetAccountId: null, accumulatedAccountId: null, expenseAccountId: null, resultAccountId: null, isActive: true });
      assert((await fa.groups()).find((g) => g.id === sub.id)!.level === 2, 'a group under another is a level down');
      await refused(() => fa.saveGroup({ code: 'MCH', name: 'Machines', id: group.id, parentId: sub.id, lifeMonths: 12, salvagePercent: 0, assetAccountId: null, accumulatedAccountId: null, expenseAccountId: null, resultAccountId: null, isActive: true }), 'نفسها', 'a group under its own');
      // Its own expense account and center, over the group ones.
      const ownWear = await account('5701', 'Press wear', 'expense');
      assert((await fa.nextCode({ groupId: sub.id })).code === '5000', 'the group shows its next number');
      const small = await fa.saveAsset({ ...base, groupId: sub.id, name: 'Small press', expenseAccountId: ownWear, expenseCostCenter: 'CC-7', purchaseDate: '2030-01-01', startDate: '2030-01-01', cost: 1200, salvage: 0, lifeMonths: 12 });
      assert(small.code === '5000', 'the range of the sub-group: ' + small.code);
      // The number shown, saved as typed, still moves the group on.
      const shown = (await fa.nextCode({ groupId: sub.id })).code; assert(shown === '5001', 'the next one after it: ' + shown);
      await fa.saveAsset({ ...base, code: shown, groupId: sub.id, name: 'Second', purchaseDate: '2030-01-01', startDate: '2030-01-01', cost: 1, salvage: 0, lifeMonths: 12 });
      await refused(() => fa.saveAsset({ ...base, groupId: sub.id, name: 'Third', purchaseDate: '2030-01-01', startDate: '2030-01-01', cost: 1, salvage: 0, lifeMonths: 12 }), 'انتهت أرقام', 'past the last number');
      await refused(() => fa.saveAsset({ ...base, name: 'Bad', purchaseDate: '2030-02-01', startDate: '2030-01-01', cost: 10, salvage: 0, lifeMonths: 12 }), 'تاريخ بدء', 'depreciating before buying');
      const january = await fa.issueDepreciation({ to: '2030-01-31', post: true, fromCode: '', toCode: '', description: '' });
      assert(january.assets === 3 && Math.abs(january.total - 13201 * 31 / 365) < 0.03 && !!january.entryNumber, 'a month by the day: ' + january.total);
      await refused(() => fa.issueDepreciation({ to: '2030-01-31', post: false }), 'لا يوجد إهلاك', 'the same month twice');
      const [wearLine] = (await q(client, "SELECT l.debit::float AS d, l.cost_center FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.source_doc_type = 'fixed_asset' AND l.account_id = $1", [ownWear])).rows as Array<{ d: number; cost_center: string }>;
      assert(!!wearLine && near(wearLine.d, 1200 * 31 / 365) && wearLine.cost_center === 'CC-7', 'the own account and center of an asset: ' + JSON.stringify(wearLine));
      await refused(() => fa.saveAsset({ ...base, id: press.id, code: press.code, name: 'Press', purchaseDate: '2030-01-01', startDate: '2030-01-01', cost: 15000, salvage: 0, lifeMonths: 12 }), 'مستند خصائص', 'a posted asset changes cost only by a document');
      const dearer = await fa.saveDocument({ kind: 'properties', date: '2030-02-01', warehouseId, description: '', counterAccountId: cash, proceeds: 0, lines: [{ assetId: press.id, amount: 1000, newLifeMonths: null, newSalvage: null, note: '' }] });
      await fa.post({ id: dearer.id });
      const rest = await fa.issueDepreciation({ to: '2031-06-30', post: true });
      const [after] = (await fa.list({})).filter((a) => a.id === press.id);
      assert(near(rest.total, 13000 + 1201 - january.total) && rest.documents === 11 && near(after.accumulated, 13000) && near(after.bookValue, 0), 'the life ends at the cost, no more, a document a month: ' + JSON.stringify({ rest, after }));
      await refused(() => fa.unpost({ id: dearer.id, reason: '' }), 'فك ترحيل', 'a change under a later depreciation');
      const sold = await fa.saveDocument({ kind: 'disposal', date: '2031-07-15', warehouseId, description: '', counterAccountId: cash, proceeds: 500, lines: [{ assetId: press.id, amount: 0, newLifeMonths: null, newSalvage: null, note: '' }] });
      await fa.post({ id: sold.id });
      const lines = async (docId: number) => (await q(client, "SELECT a.code, l.debit::float AS debit, l.credit::float AS credit FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN chart_of_accounts a ON a.id = l.account_id WHERE e.source_doc_type = 'fixed_asset' AND e.source_doc_id = $1 ORDER BY a.code", [docId])).rows as Array<{ code: string; debit: number; credit: number }>;
      const sale = await lines(sold.id); const side = (code: string) => sale.filter((l) => l.code === code).reduce((sum, l) => sum + l.debit - l.credit, 0);
      assert(near(side('1790'), 13000) && near(side('1100'), 500) && near(side('1700'), -13000) && near(side('4700'), -500), 'a sale: the asset out, the price in, the gain: ' + JSON.stringify(sale));
      assert((await fa.list({})).find((a) => a.id === press.id)!.status === 'disposed', 'sold is gone');
      await refused(() => fa.issueDepreciation({ to: '2031-12-31', post: false }), 'لا يوجد إهلاك', 'nothing to depreciate once sold');
      const all = (await q(client, "SELECT sum(l.debit)::float AS d, sum(l.credit)::float AS c FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.org_id = $1 AND e.source_doc_type = 'fixed_asset'", [orgId])).rows[0];
      assert(near(all.d, all.c), 'every asset entry balances');
      await fa.unpost({ id: sold.id, reason: 'test' }); assert((await fa.list({})).find((a) => a.id === press.id)!.status === 'active' && (await lines(sold.id)).length === 0, 'unposted, the sale and its entry are gone');
      await fa.removeDocument({ id: sold.id });
      // An asset bought before the program, half worn down.
      const van = await fa.saveAsset({ ...base, name: 'Van', purchaseDate: '2028-01-01', startDate: '2028-01-01', cost: 24000, salvage: 0, lifeMonths: 48 });
      await fa.saveOpening({ date: '2029-12-31', rows: [{ assetId: van.id, accumulated: 12000 }] });
      const due = await fa.dueDepreciation({ to: '2030-12-31', assetIds: [van.id] });
      assert(due.length === 1 && due[0].from === '2030-01-01' && near(due[0].amount, 6000), 'opening balances: the rest goes on from there: ' + JSON.stringify(due));
      const vanYear = await fa.saveDocument({ kind: 'depreciation', date: '2030-12-31', warehouseId, description: '', counterAccountId: null, proceeds: 0, lines: [{ assetId: van.id, amount: 0, newLifeMonths: null, newSalvage: null, note: '' }] });
      await refused(() => fa.saveOpening({ date: '2029-12-31', rows: [{ assetId: van.id, accumulated: 1000 }] }), 'مستند إهلاك', 'opening balances once depreciated');
      await refused(() => fa.removeAsset({ id: van.id }), 'المستند', 'an asset in a document stays');
      await refused(() => fa.removeGroup({ id: group.id }), 'أصول', 'a group with assets stays');
      await fa.removeDocument({ id: vanYear.id });
      // A production machine, worn down by the hours it worked: 8 hours a day over a year are 2,920 hours.
      await refused(() => fa.saveAsset({ ...base, name: 'No rate', purchaseDate: '2030-01-01', startDate: '2030-01-01', cost: 100, salvage: 0, lifeMonths: 12, basis: 'usage' }), 'معدل عمل', 'a machine without its rate');
      const loom = await fa.saveAsset({ ...base, name: 'Loom', purchaseDate: '2030-01-01', startDate: '2030-01-01', cost: 12000, salvage: 0, lifeMonths: 12, basis: 'usage', usageRate: 8, usageMax: 10 });
      await refused(() => fa.issueDepreciation({ to: '2030-01-31', post: false, fromCode: loom.code, toCode: loom.code }), 'آلة إنتاج', 'the monthly run leaves machines to a document with their hours');
      const loomDoc = (hours: number | null, date: string) => ({ kind: 'depreciation' as const, date, warehouseId, description: '', counterAccountId: null, proceeds: 0, lines: [{ assetId: loom.id, amount: 0, newLifeMonths: null, newSalvage: null, hours, note: '' }] });
      await refused(() => fa.saveDocument(loomDoc(null, '2030-01-31')), 'ساعات تشغيل', 'a machine needs its hours');
      await refused(() => fa.saveDocument(loomDoc(311, '2030-01-31')), 'أقصى', 'no more than its most hours (10 a day)');
      const jan = await fa.saveDocument(loomDoc(200, '2030-01-31')); await fa.post({ id: jan.id });
      const loomNow = async () => (await fa.list({})).find((a) => a.id === loom.id)!;
      assert(near((await loomNow()).accumulated, 821.92), 'January: 200 of 2,920 hours: ' + (await loomNow()).accumulated);
      const feb = await fa.saveDocument(loomDoc(0, '2030-02-28')); await fa.post({ id: feb.id });
      const stopped = await loomNow(); assert(near(stopped.accumulated, 821.92) && stopped.depreciatedTo === '2030-02-28', 'February stopped: nothing, the month covered: ' + JSON.stringify(stopped));
      const mar = await fa.dueDepreciation({ to: '2030-03-31', assetIds: [loom.id] });
      assert(mar[0].usage?.normal === 248 && near(mar[0].usage!.normalLeft, 8 * 306), 'March: 248 normal hours, 2,448 left: ' + JSON.stringify(mar[0].usage));
      const march = await fa.saveDocument(loomDoc(300, '2030-03-31')); await fa.post({ id: march.id });
      assert(near((await loomNow()).accumulated, 821.92 + 1369.86), 'March: what is left over the hours left: ' + (await loomNow()).accumulated);
      for (const d of [march, feb, jan]) { await fa.unpost({ id: d.id, reason: 'test' }); await fa.removeDocument({ id: d.id }); }
      // An addition worn down on its own: 3,650 over 12 months from 2030-07-01, inside a year's asset of 12,000.
      const lathe = await fa.saveAsset({ ...base, name: 'Lathe', purchaseDate: '2030-01-01', startDate: '2030-01-01', cost: 12000, salvage: 0, lifeMonths: 12 });
      const latheDoc = (date: string) => ({ kind: 'depreciation' as const, date, warehouseId, description: '', counterAccountId: null, proceeds: 0, lines: [{ assetId: lathe.id, amount: 0, newLifeMonths: null, newSalvage: null, note: '' }] });
      const half = await fa.saveDocument(latheDoc('2030-06-30')); await fa.post({ id: half.id });
      await refused(() => fa.saveDocument({ kind: 'properties', date: '2030-07-01', warehouseId, description: '', counterAccountId: cash, proceeds: 0, lines: [{ assetId: lathe.id, amount: -100, newLifeMonths: null, newSalvage: null, additionLifeMonths: 12, note: '' }] }), 'لزيادة', 'a life of its own only for an addition');
      const added = await fa.saveDocument({ kind: 'properties', date: '2030-07-01', warehouseId, description: '', counterAccountId: cash, proceeds: 0, lines: [{ assetId: lathe.id, amount: 3650, newLifeMonths: null, newSalvage: null, additionLifeMonths: 12, note: '' }] }); await fa.post({ id: added.id });
      const july = await fa.dueDepreciation({ to: '2030-07-31', assetIds: [lathe.id] });
      assert(near(july[0].amount, 1019.18 + 310), 'July: the asset by its own rest, the addition by its own life: ' + JSON.stringify(july));
      const julyDoc = await fa.saveDocument(latheDoc('2030-07-31')); await fa.post({ id: julyDoc.id });
      const [parts] = (await q(client, "SELECT parts FROM asset_document_lines WHERE document_id = $1", [julyDoc.id])).rows as Array<{ parts: { main: number; additions: Record<string, number> } }>;
      assert(!!parts?.parts && near(parts.parts.main, 1019.18) && near(Object.values(parts.parts.additions)[0], 310), 'the line keeps what went to each: ' + JSON.stringify(parts));
      const toEnd = await fa.saveDocument(latheDoc('2031-06-30')); await fa.post({ id: toEnd.id });
      const done = (await fa.list({})).find((a) => a.id === lathe.id)!;
      assert(near(done.accumulated, 15650) && near(done.bookValue, 0), 'both worn down to nothing, each at its own end: ' + JSON.stringify({ acc: done.accumulated, book: done.bookValue }));
      for (const d of [toEnd, julyDoc, added, half]) { await fa.unpost({ id: d.id, reason: 'test' }); await fa.removeDocument({ id: d.id }); }
    }
    pass('fixed assets: groups, file, opening balances, depreciation, changes, disposal');

    // Human resources: a month's pay with leave, a reward, a penalty and an advance; insurance; end of service.
    {
      const hr = caller.hr; const near = (x: number, y: number) => Math.abs(x - y) < 0.011;
      const account = async (code: string, name: string, type: string) => Number((await q(client, "INSERT INTO chart_of_accounts (org_id, code, name, account_type, allow_posting, is_parent, is_active) VALUES ($1, $2, $3, $4, true, false, true) RETURNING id", [orgId, code, name, type])).rows[0].id);
      const ids = { salaryExpense: await account('5810', 'Salaries', 'expense'), salaryPayable: await account('2810', 'Salaries due', 'liability'), advance: await account('1810', 'Advances', 'asset'), gosiExpense: await account('5820', 'GOSI cost', 'expense'), gosiPayable: await account('2820', 'GOSI due', 'liability'), eosExpense: await account('5830', 'EOS cost', 'expense'), eosPayable: await account('2830', 'EOS due', 'liability'), deduction: await account('4810', 'Penalties', 'income') };
      const staffParent = Number((await q(client, "INSERT INTO chart_of_accounts (org_id, code, name, account_type, allow_posting, is_parent, is_active) VALUES ($1, '1820', 'Staff', 'asset', false, true, true) RETURNING id", [orgId])).rows[0].id);
      await q(client, 'INSERT INTO own_account_settings (org_id, open_on_save) VALUES ($1, false) ON CONFLICT (org_id) DO UPDATE SET open_on_save = false', [orgId]);
      await hr.saveSettings({ ...ids, employeeParent: staffParent, gosiSaudiEmployee: 9.75, gosiSaudiEmployer: 11.75, gosiForeignEmployer: 2, gosiCeiling: 45000, monthDays: 30 });
      const team = await hr.saveGroup({ code: 'ADM', name: 'Admin', expenseAccountId: null, isActive: true });
      const base = { code: '', nameEn: '', groupId: team.id, jobId: null, warehouseId, nationality: '', idNumber: '', idExpiry: null, passport: '', passportExpiry: null, phone: '', email: '', birthDate: null, contractEnd: null, gosi: true, bank: '', iban: '', annualLeaveDays: 30, notes: '' };
      const sami = await hr.saveEmployee({ ...base, name: 'Sami', isSaudi: true, hireDate: '2030-01-01', basic: 6000, housing: 1500, transport: 500, otherAllowance: 0 });
      const ravi = await hr.saveEmployee({ ...base, name: 'Ravi', isSaudi: false, hireDate: '2030-03-16', basic: 3000, housing: 0, transport: 0, otherAllowance: 0 });
      assert(/^EMP-\d{5}$/.test(sami.code), 'an employee is numbered');
      await refused(() => hr.saveEmployee({ ...base, name: 'Bad', isSaudi: false, hireDate: '2030-01-01', basic: 1, housing: 0, transport: 0, otherAllowance: 0, iban: 'XX12' }), 'الآيبان', 'a wrong IBAN');
      const doc = (input: Record<string, unknown>) => hr.saveDocument({ month: null, amount: 0, installment: 0, leaveType: null, fromDate: null, toDate: null, counterAccountId: null, reason: null, description: '', opening: false, ...input } as Parameters<typeof hr.saveDocument>[0]);
      // An advance is paid by an ordinary entry on the employee's own account; its plan only schedules what pay takes back.
      const own = await hr.createEmployeeAccount({ employeeId: sami.id }); const ownCode = String((await q(client, 'SELECT code FROM chart_of_accounts WHERE id = $1', [own.accountId])).rows[0].code);
      // A new employee opens his account on save, under the HR settings' gathering account.
      assert(!own.created && ownCode === '1820-0001', 'an account of his own under the parent, opened on save: ' + ownCode);
      const { insertJournalEntry } = await import('../src/services/PostingEngine.js');
      await insertJournalEntry({ orgId, userId, date: new Date('2030-03-05T12:00:00'), description: 'Advance and custody', reference: 'T', sourceDocType: 'manual', sourceDocId: 0, sourceDocNumber: 'T', lines: [
        { accountId: own.accountId, accountCode: '', accountName: '', debit: '5000.0000', credit: '0.0000', description: 'advance 3000 + custody 2000' },
        { accountId: acc.get('1100')!, accountCode: '', accountName: '', debit: '0.0000', credit: '5000.0000', description: '' }] });
      const owed = await hr.employeeAccount({ employeeId: sami.id }); assert(near(owed.balance, 5000) && near(owed.free, 5000) && owed.movements.length === 1, 'the account and what it owes');
      const planBook = await createJournal('hr_advance_plan', 'ADV');
      const loan = await doc({ kind: 'plan', date: '2030-03-05', employeeId: sami.id, journalId: planBook, month: '2030-03', amount: 3000, installment: 1000 }); await hr.post({ id: loan.id });
      assert((await hr.documents({ kind: 'plan' }))[0].number.startsWith('ADV'), 'a plan numbered by its book');
      await refused(() => doc({ kind: 'plan', date: '2030-03-05', employeeId: sami.id, month: '2030-03', amount: 2500, installment: 500 }), 'المتاح للجدولة', 'more than the account has free');
      await refused(() => doc({ kind: 'plan', date: '2030-03-05', employeeId: sami.id, month: '2030-03', amount: 1000, schedule: [{ month: '2030-03', amount: 600 }] }), 'لا يساوي', 'a schedule not adding up');
      const off = await doc({ kind: 'leave', date: '2030-03-01', employeeId: sami.id, leaveType: 'unpaid', fromDate: '2030-03-10', toDate: '2030-03-12' }); await hr.post({ id: off.id });
      await refused(() => doc({ kind: 'leave', date: '2030-03-01', employeeId: sami.id, leaveType: 'sick', fromDate: '2030-03-12', toDate: '2030-03-13' }), 'تتداخل', 'two leaves on a day');
      const prize = await doc({ kind: 'reward', date: '2030-03-20', employeeId: sami.id, month: '2030-03', amount: 500 }); await hr.post({ id: prize.id });
      const fine = await doc({ kind: 'penalty', date: '2030-03-20', employeeId: ravi.id, month: '2030-03', amount: 100 }); await hr.post({ id: fine.id });
      const due = await hr.duePayroll({ month: '2030-03' }); const s1 = due.find((l) => l.employeeId === sami.id)!; const r1 = due.find((l) => l.employeeId === ravi.id)!;
      // Sami: 8000 a month, 3 unpaid days = 800, 500 reward, insurance 9.75% of 7500, an instalment of 1000.
      assert(s1.days === 30 && near(s1.absence, 800) && near(s1.rewards, 500) && near(s1.gosiEmployee, 731.25) && near(s1.gosiEmployer, 881.25) && near(s1.advance, 1000) && near(s1.net, 8000 + 500 - 800 - 731.25 - 1000), 'a month of pay: ' + JSON.stringify(s1));
      // Ravi joined on the 16th: 16 days of 30; no insurance share, 2% on the employer.
      assert(r1.days === 16 && near(r1.basic, 1600) && r1.gosiEmployee === 0 && near(r1.gosiEmployer, 32) && near(r1.net, 1500), 'joined mid-month: ' + JSON.stringify(r1));
      const pay = await hr.issuePayroll({ month: '2030-03', post: true, description: '' });
      assert(pay.employees === 2 && !!pay.entryNumber, 'the payroll posts');
      await refused(() => hr.issuePayroll({ month: '2030-03', post: false, description: '' }), 'لا يوجد موظفون', 'a month paid once');
      const lines = (await q(client, "SELECT a.code, sum(l.debit)::float AS d, sum(l.credit)::float AS c FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN chart_of_accounts a ON a.id = l.account_id WHERE e.source_doc_type = 'hr' AND e.source_doc_id = $1 GROUP BY a.code", [pay.id])).rows as Array<{ code: string; d: number; c: number }>;
      const side = (code: string) => { const one = lines.find((l) => l.code === code); return one ? one.d - one.c : 0; };
      assert(near(side('5810'), 7700 + 1600) && near(side('5820'), 913.25) && near(side('2820'), -(731.25 + 913.25)) && near(side(ownCode), -1000) && near(side('4810'), -100) && near(side('2810'), -(s1.net + r1.net)), 'the payroll entry: ' + JSON.stringify(lines));
      assert(near(lines.reduce((sum, l) => sum + l.d - l.c, 0), 0), 'it balances');
      await refused(() => hr.unpost({ id: prize.id, reason: '' }), 'راتب الشهر مرحّل', 'a reward under a posted payroll');
      // Made again from April: 500, then 400, then the rest.
      const again = await doc({ kind: 'plan', date: '2030-03-31', employeeId: sami.id, replacesId: loan.id, month: '2030-04', amount: 2000, schedule: [{ month: '2030-04', amount: 500 }, { month: '2030-05', amount: 400 }, { month: '2030-06', amount: 1100 }] }); await hr.post({ id: again.id });
      await refused(() => doc({ kind: 'plan', date: '2030-03-31', employeeId: sami.id, replacesId: loan.id, month: '2030-05', amount: 100, installment: 100 }), 'من قبل', 'a plan made again twice');
      const april = (await hr.duePayroll({ month: '2030-04' })).find((l) => l.employeeId === sami.id)!; const may = (await hr.duePayroll({ month: '2030-05' })).find((l) => l.employeeId === sami.id)!;
      assert(near(april.advance, 500) && april.repayments.length === 1 && april.repayments[0].advanceId === again.id && near(may.advance, 400), 'the new schedule from its month, the old one ended: ' + JSON.stringify([april.repayments, may.advance]));
      const left = (await hr.advances()).find((a) => a.id === loan.id)!; assert(near(left.remaining, 2000), 'the advance went down by its instalment');
      // End of service: seven years and a half, let go by the employer: 5 x half a month + 2.5 months.
      const quote = await hr.endOfService({ employeeId: sami.id, date: '2037-06-30', reason: 'employer' });
      assert(near(quote.years, 7.5) || Math.abs(quote.years - 7.5) < 0.01, 'service years: ' + quote.years);
      assert(Math.abs(quote.amount - (5 * 4000 + (quote.years - 5) * 8000)) < 10 && quote.part === 1, 'end of service by the law: ' + JSON.stringify(quote));
      const quit = await hr.endOfService({ employeeId: sami.id, date: '2033-06-30', reason: 'resignation' }); assert(Math.abs(quit.amount - quit.full / 3) < 0.02, 'a resignation after three years gets a third');
      const leaving = await doc({ kind: 'termination', date: '2033-06-30', employeeId: sami.id, reason: 'resignation' }); await hr.post({ id: leaving.id });
      assert((await hr.employees({})).find((e) => e.id === sami.id)!.status === 'terminated', 'the end of service ends the employment');
      await hr.unpost({ id: leaving.id, reason: 'test' }); assert((await hr.employees({})).find((e) => e.id === sami.id)!.status === 'active', 'unposting it gives the job back');
      await refused(() => hr.removeEmployee({ id: sami.id }), 'سندات', 'an employee with documents stays');
      await hr.unpost({ id: pay.id, reason: 'test' }); await hr.removeDocument({ id: pay.id });
      assert(near((await hr.advances()).find((a) => a.id === loan.id)!.remaining, 3000), 'a removed payroll gives the instalment back');
    }
    pass('human resources: employees, advances, leave, rewards, penalties, payroll, insurance, end of service');

    // Own accounts: each customer and supplier opens its account under a gathering account no entry may name.
    {
      const own = caller.ownAccounts; const { validateAccounts, buildSalesPostingLines, buildPurchaseInvoiceLines } = await import('../src/services/PostingEngine.js');
      const heading = async (code: string, name: string, type: string) => Number((await q(client, "INSERT INTO chart_of_accounts (org_id, code, name, account_type, allow_posting, is_parent, is_active, level) VALUES ($1, $2, $3, $4, true, false, true, 2) RETURNING id", [orgId, code, name, type])).rows[0].id);
      const clients = await heading('1130', 'Customers', 'asset'); const vendors = await heading('2130', 'Suppliers', 'liability'); const staff = (await own.settings()).employeeParent;
      // A heading that already has entries of its own cannot gather; nor can one account gather two kinds.
      const used = await heading('1140', 'Used', 'asset');
      await q(client, "INSERT INTO journal_entry_lines (entry_id, org_id, account_id, debit, credit, sort_order) SELECT id, $1, $2, 1, 0, 0 FROM journal_entries WHERE org_id = $1 LIMIT 1", [orgId, used]);
      await refused(() => own.saveSettings({ customerParent: used, supplierParent: vendors, employeeParent: staff, digits: 4, openOnSave: true }), 'عليه قيود', 'a gathering account with entries');
      await refused(() => own.saveSettings({ customerParent: clients, supplierParent: clients, employeeParent: staff, digits: 4, openOnSave: true }), 'نوعين', 'one account gathering two kinds');
      await own.saveSettings({ customerParent: clients, supplierParent: vendors, employeeParent: staff, digits: 4, openOnSave: true });
      await refused(() => validateAccounts([clients]), 'تجميعي', 'nothing posts to the gathering account');
      // Saving the file opens its account: the parent's code and a serial, named as the party.
      const nour = await caller.customers.create({ name: 'Al Nour', code: 'C-1' } as any); const second = await caller.customers.create({ name: 'Second', code: 'C-2' } as any);
      const codeOf = async (id: number | null) => (await q(client, 'SELECT code, name FROM chart_of_accounts WHERE id = $1', [id])).rows[0];
      assert((await codeOf(nour.accountId)).code === '1130-0001' && (await codeOf(second.accountId)).code === '1130-0002', 'customer accounts in turn under the parent');
      const vendor = await caller.suppliers.create({ name: 'Al Waha' } as any); assert((await codeOf(vendor.accountId)).code === '2130-0001', 'a supplier account under its parent');
      await caller.customers.update({ id: nour.id, name: 'Al Nour Trading' } as any); assert((await codeOf(nour.accountId)).name === 'Al Nour Trading', 'the account follows a new name');
      const owners = await own.owners(); assert(owners.some((o) => o.accountId === nour.accountId && o.label === 'عميل') && owners.some((o) => o.accountId === vendor.accountId && o.label === 'مورد'), 'the search knows who owns each account');
      // A credit sale and a credit purchase name the party's own account, not the book's.
      const book = { creditAccountId: clients, cashAccountId: null, salesAccountId: clients, taxAccountId: null, discountAccountId: null, paymentTypesConfig: null } as any;
      const sale = await buildSalesPostingLines({ id: 0, invoiceNumber: 'OWN-1', invoiceType: 'sale', customerId: nour.id, paymentMethod: 'credit', paymentBreakdown: null, total: '500', subtotal: '500', taxAmount: '0', discountAmount: '0', currency: 'SAR', exchangeRate: '1' } as any, book, orgId);
      assert(sale.lines.some((l) => l.accountId === nour.accountId && Number(l.debit) === 500), 'a credit sale owes on the customer account: ' + JSON.stringify(sale.lines.map((l) => [l.accountId, l.debit])));
      const buy = await buildPurchaseInvoiceLines({ id: 0, invoiceNumber: 'OWN-P', invoiceType: 'purchase', supplierId: vendor.id, supplierName: 'Al Waha', paymentMethod: 'credit', total: '300', subtotal: '300', taxAmount: '0', discountAmount: '0', currency: 'SAR', exchangeRate: '1' } as any, { purchaseAccountId: vendors, supplierAccountId: vendors } as any, orgId);
      assert(buy.lines.some((l) => l.accountId === vendor.accountId && Number(l.credit) === 300), 'a credit purchase is owed on the supplier account');
      // An entry made by hand on the customer's account is part of its statement.
      const { insertJournalEntry } = await import('../src/services/PostingEngine.js');
      await insertJournalEntry({ orgId, userId, date: new Date('2030-06-01T12:00:00'), description: 'Settlement by entry', reference: 'OWN', sourceDocType: 'manual', sourceDocId: 0, sourceDocNumber: 'OWN', lines: [
        { accountId: nour.accountId!, accountCode: '', accountName: '', debit: '250.0000', credit: '0.0000', description: 'by entry' },
        { accountId: acc.get('1100')!, accountCode: '', accountName: '', debit: '0.0000', credit: '250.0000', description: '' }] });
      const statement = await caller.partyAccounts.statement({ kind: 'customer', id: nour.id } as any);
      assert(statement.lines.some((l: { type: string; debit: number }) => l.type === 'journal_entry' && l.debit === 250) && Math.abs(statement.closing - 250) < 0.01, 'an entry on the account reaches the statement: ' + JSON.stringify(statement.lines));
      // Assets: the group's cost account gathers once an asset opens its own; the other assets of the group open theirs with it.
      const vans = await heading('1250', 'Vans', 'asset');
      const vanGroup = Number((await q(client, "INSERT INTO asset_groups (org_id, code, name, asset_account_id) VALUES ($1, 'VAN', 'Vans', $2) RETURNING id", [orgId, vans])).rows[0].id);
      const van = async (code: string, name: string) => Number((await q(client, "INSERT INTO fixed_assets (org_id, code, name, group_id, purchase_date, start_date, cost, life_months, asset_account_id) VALUES ($1, $2, $3, $4, '2030-01-01', '2030-01-01', 1000, 60, $5) RETURNING id", [orgId, code, name, vanGroup, vans])).rows[0].id);
      const van1 = await van('V1', 'Van one'); const van2 = await van('V2', 'Van two');
      const opened = await own.open({ kind: 'asset', id: van1 });
      const vanCodes = (await q(client, 'SELECT a.code FROM fixed_assets f JOIN chart_of_accounts a ON a.id = f.asset_account_id WHERE f.id = ANY($1) ORDER BY f.code', [[van1, van2]])).rows.map((r) => r.code);
      assert(opened.created && vanCodes.join() === '1250-0001,1250-0002', 'each asset its cost account under the group: ' + vanCodes.join());
      await refused(() => validateAccounts([vans]), 'تجميعي', 'nothing posts to the group account once it gathers');
      assert((await own.owners()).some((o) => o.kind === 'asset' && o.partyId === van2 && o.label === 'أصل - تكلفة'), 'the search knows the asset account');
      // A group account that already has entries stays as it is: its assets keep posting to it.
      const trucks = await heading('1260', 'Trucks', 'asset'); await q(client, "INSERT INTO journal_entry_lines (entry_id, org_id, account_id, debit, credit, sort_order) SELECT id, $1, $2, 1, 0, 0 FROM journal_entries WHERE org_id = $1 LIMIT 1", [orgId, trucks]);
      const truckGroup = Number((await q(client, "INSERT INTO asset_groups (org_id, code, name, asset_account_id) VALUES ($1, 'TRK', 'Trucks', $2) RETURNING id", [orgId, trucks])).rows[0].id);
      const truck = Number((await q(client, "INSERT INTO fixed_assets (org_id, code, name, group_id, purchase_date, start_date, cost, life_months) VALUES ($1, 'T1', 'Truck', $2, '2030-01-01', '2030-01-01', 1000, 60) RETURNING id", [orgId, truckGroup])).rows[0].id);
      await refused(() => own.open({ kind: 'asset', id: truck }), 'عليه قيود', 'a group account with entries does not gather');
      assert((await own.openAll({ kind: 'asset' })).opened === 0, 'opening all skips what cannot open');
      // Its cost by an entry, its accumulated depreciation by an opening entry; then declining by a properties document from its book.
      const laptops = await heading('1270', 'Laptops', 'asset'); const worn = await heading('1271', 'Laptops worn', 'asset');
      const lapGroup = Number((await q(client, "INSERT INTO asset_groups (org_id, code, name, asset_account_id, accumulated_account_id, expense_account_id) VALUES ($1, 'LAP', 'Laptops', $2, $3, $4) RETURNING id", [orgId, laptops, worn, acc.get('5000')])).rows[0].id);
      const lap = Number((await q(client, "INSERT INTO fixed_assets (org_id, code, name, group_id, purchase_date, start_date, cost, life_months) VALUES ($1, 'L1', 'Laptop', $2, '2030-01-01', '2030-01-01', 0, 60) RETURNING id", [orgId, lapGroup])).rows[0].id);
      await own.open({ kind: 'asset', id: lap });
      const [lapCost, lapWorn] = (await q(client, 'SELECT asset_account_id, accumulated_account_id FROM fixed_assets WHERE id = $1', [lap])).rows.map((r) => [Number(r.asset_account_id), Number(r.accumulated_account_id)])[0];
      assert(lapCost && lapWorn && (await codeOf(lapWorn)).code === '1271-0001', 'an asset opens its accumulated account too');
      const line = (account: number, debit: number, credit: number) => ({ accountId: account, accountCode: '', accountName: '', debit: debit.toFixed(4), credit: credit.toFixed(4), description: '' });
      await insertJournalEntry({ orgId, userId, date: new Date('2030-01-01T12:00:00'), description: 'Laptop bought', reference: 'L', sourceDocType: 'manual', sourceDocId: 0, sourceDocNumber: 'L', lines: [line(lapCost, 3600, 0), line(acc.get('1100')!, 0, 3600)] });
      await insertJournalEntry({ orgId, userId, date: new Date('2030-01-31T12:00:00'), description: 'Opening wear', reference: 'L2', sourceDocType: 'manual', sourceDocId: 0, sourceDocNumber: 'L2', lines: [line(acc.get('1100')!, 600, 0), line(lapWorn, 0, 600)] });
      const lapNow = (await caller.fixedAssets.list({ asOf: '2030-02-01' })).find((x) => x.id === lap)!;
      assert(Math.abs(lapNow.cost - 3600) < 0.01 && Math.abs(lapNow.accumulated - 600) < 0.01 && lapNow.depreciatedTo === '2030-01-31', 'cost and accumulated from the entries: ' + JSON.stringify(lapNow));
      const propBook = await createJournal('asset_properties', 'AP');
      const prop = await caller.fixedAssets.saveDocument({ kind: 'properties', date: '2030-01-31', journalId: propBook, description: '', lines: [{ assetId: lap, newMethod: 'declining', newRate: 20, note: '' }] } as any);
      await caller.fixedAssets.post({ id: prop.id });
      assert((await caller.fixedAssets.document({ id: prop.id })).number.startsWith('AP'), 'a properties document numbered by its book');
      // The entry that bought it holds while the asset has documents: no unposting, no deleting.
      const bought = Number((await q(client, "SELECT id FROM journal_entries WHERE org_id = $1 AND reference = 'L'", [orgId])).rows[0].id);
      await refused(() => caller.journal.unpost({ id: bought }), 'مستندات الأصل', 'the buying entry of an asset with documents');
      const due = (await caller.fixedAssets.dueDepreciation({ to: '2030-12-31', assetIds: [lap] }))[0];
      assert(due && Math.abs(due.amount - Math.round(3000 * 20 * 334 / 36500 * 100) / 100) < 0.02, 'declining: a yearly fifth of the book value: ' + JSON.stringify(due));
      await refused(() => own.open({ kind: 'customer', id: nour.id }).then((r) => { if (r.created) throw new Error('opened twice'); throw new Error('ok-once'); }), 'ok-once', 'an account opens once');
    }
    pass('own accounts: opened with the file under a gathering account, posted to by invoices');

    // ── A book's links: the instant layer at saving, then the entries at posting ──
    {
      const account = async (code: string, name: string, type: string) => Number((await q(client, 'INSERT INTO chart_of_accounts (org_id, code, name, account_type) VALUES ($1, $2, $3, $4) RETURNING id', [orgId, code, name, type])).rows[0].id);
      const [stockAcc, buyAcc, vatAcc, discountAcc, vendorAcc, boxAcc, costAcc, tabbyAcc, salesAcc] = [
        await account('L1300', 'L stock', 'asset'), await account('L5000', 'L purchases', 'expense'), await account('L1400', 'L vat', 'asset'),
        await account('L5900', 'L discount', 'income'), await account('L2100', 'L vendors', 'liability'), await account('L1100', 'L box', 'asset'),
        await account('L5100', 'L cost', 'expense'), await account('L1190', 'L tabby', 'asset'), await account('L4100', 'L sales', 'income')];
      const product = async (code: string, type: string) => Number((await q(client, "INSERT INTO products (org_id, code, name, unit, item_type, sale_price, purchase_price) VALUES ($1, $2, $2, 'pcs', $3, '50', '10') RETURNING id", [orgId, code, type])).rows[0].id);
      const good = await product('L-GOOD', 'stock'); const service = await product('L-SERVICE', 'service');
      const link = (postingName: string, postingSide: string, accountId: number | null) => ({ id: postingName, description: postingName, postingName, postingSide, accountId });
      const types = [{ id: '1', codeEn: 'cash', codeAr: 'نقدا', nameAr: 'نقدا', nameEn: 'Cash' }, { id: '2', codeEn: 'cridt', codeAr: 'آجل', nameAr: 'آجل', nameEn: 'Credit' }];
      const blank = [{ id: 'default-1', description: '', postingName: '', accountId: null, postingSide: '' }];
      const entryBook = await createJournal('journal_entry', 'LJ');
      const inBook = await createJournal('stock_receipt_items', 'LSR', { paymentTypesConfig: { types, accountLinks: blank, accountLinksByType: {
        1: [link('COST', 'debit', stockAcc), link('PURCHASE_COST', 'credit', buyAcc), link('SALES_COST', 'credit', costAcc)], 2: blank } } });
      const outBook = await createJournal('stock_issue_items', 'LSI', { issuanceConfig: { journalEntryType: 'journal_entry', journalBookId: entryBook }, paymentTypesConfig: { types, accountLinks: blank, accountLinksByType: {
        1: [link('SALES_COST', 'debit', costAcc), link('PURCHASE_COST', 'debit', buyAcc), link('COST', 'credit', stockAcc)] } } });
      const buying = (total: number) => [link('PURCHASES', 'debit', buyAcc), link('TAX', 'debit', vatAcc), link('DISCOUNT', 'credit', discountAcc), link('TOTAL', 'credit', total)];
      const issuance = (book: number, type: string) => ({ journalEntryType: 'journal_entry', journalBookId: entryBook, inventoryDocType: type, inventoryDocBookId: book });
      const buyBook = await createJournal('purchase_invoice', 'LPI', { issuanceConfig: issuance(inBook, 'stock_receipt_items'),
        paymentTypesConfig: { types, accountLinks: buying(boxAcc), accountLinksByType: { 1: buying(boxAcc) } } });
      const backBook = await createJournal('purchase_return', 'LPR', { issuanceConfig: issuance(outBook, 'stock_issue_items'),
        paymentTypesConfig: { types, accountLinks: buying(boxAcc), accountLinksByType: { 1: buying(boxAcc).map((l) => ({ ...l, postingSide: l.postingSide === 'debit' ? 'credit' : 'debit' })) } } });
      // Each line carries its 15% from a tax definition, as the invoice screen sends it; the invoice's tax is theirs added up.
      const vat15 = Number((await q(client, `INSERT INTO tax_definitions (org_id, name, code, value) VALUES ($1, 'VAT 15 L', 'VAT15L', 15) RETURNING id`, [orgId])).rows[0].id);
      const buy = async (number: string, extra: Record<string, unknown>, lines: Array<[number | null, number, number]>) => {
        const [subtotal, discount] = [lines.reduce((sum, [, qty, price]) => sum + qty * price, 0), Number(extra.discount ?? 0)];
        const tax = (subtotal - discount) * 0.15;
        const saved: any = await caller.purchases.create({ invoiceNumber: number, invoiceDate: '2026-12-05', warehouseId, journalId: buyBook, subtotal: String(subtotal), discountAmount: String(discount),
          taxAmount: String(tax), total: String(subtotal - discount + tax), paidAmount: '0', paymentMethod: 'cash', status: 'confirmed', ...extra,
          items: lines.map(([id, quantity, price], i) => ({ productId: id ?? undefined, productName: 'L' + i, unit: 'pcs', quantity: String(quantity), unitPrice: String(price),
            discountAmount: i ? '0' : String(discount), discountPercent: i ? '0' : String(discount / (quantity * price) * 100), taxId: vat15,
            taxAmount: String((quantity * price - (i ? 0 : discount)) * 0.15), total: String((quantity * price - (i ? 0 : discount)) * 1.15) })) } as any);
        const id = Number(saved.id ?? saved.invoice?.id);
        await q(client, 'UPDATE purchase_invoices SET invoice_number = $2 WHERE id = $1', [id, number]); // the book numbered it; the checks use the short name
        return id;
      };
      /** Net balance of each account, before posting (the instant layer) and after (the entries). */
      const balance = async (id: number) => {
        const { rows: [r] } = await q(client, "SELECT (SELECT COALESCE(sum(debit - credit), 0) FROM pending_account_movements WHERE account_id = $1 AND status = 'unposted') AS instant, (SELECT COALESCE(sum(debit - credit), 0) FROM journal_entry_lines WHERE account_id = $1) AS posted", [id]);
        return { instant: Number(r.instant), posted: Number(r.posted) };
      };
      const is = async (id: number, instant: number, posted: number, what: string) => { const b = await balance(id); assert(near(b.instant, instant) && near(b.posted, posted), `${what}: expected ${instant}/${posted}, got ${b.instant}/${b.posted}`); };

      // A credit purchase in a book that links cash only is not saved at all, and leaves nothing behind.
      const count = async (table: string) => Number((await q(client, `SELECT count(*) AS n FROM ${table}`)).rows[0].n);
      const before = [await count('purchase_invoices'), await count('pending_account_movements'), await count('pending_stock_movements')];
      const onCredit = () => buy('LP1', { paymentMethod: 'credit' }, [[good, 10, 100]]);
      await refused(onCredit, 'لا يمكن حفظ المستند', 'a credit purchase with no credit links');
      await refused(onCredit, 'حساب المورد (آجل)', 'a credit purchase never takes the cash links');
      const withCredit = (credit: unknown[]) => ({ types, accountLinks: buying(boxAcc), accountLinksByType: { 1: buying(boxAcc), 2: credit } });
      const setLinks = (id: number, config: unknown, refreshUnposted?: boolean) => caller.documentJournals.update({ id, paymentTypesConfig: config, refreshUnposted } as any) as Promise<any>;
      const noTax = { types, accountLinks: [], accountLinksByType: Object.fromEntries(Object.entries(withCredit(buying(vendorAcc)).accountLinksByType).map(([id, set]: any) => [id, set.filter((l: any) => l.postingName !== 'TAX')])) };
      await setLinks(buyBook, noTax);
      await refused(onCredit, 'الروابط الناقصة: الضريبة', 'the missing link is named');
      assert(JSON.stringify(before) === JSON.stringify([await count('purchase_invoices'), await count('pending_account_movements'), await count('pending_stock_movements')]), 'a refused purchase leaves nothing');
      await setLinks(buyBook, withCredit(buying(vendorAcc)));
      const p = await onCredit();
      // Changing the links asks first, by the number; agreed, the unposted invoices follow at once, and those left short are named.
      assert((await caller.documentJournals.linksImpact({ id: buyBook, paymentTypesConfig: noTax as any })).count === 1, 'one invoice would move');
      assert((await caller.documentJournals.linksImpact({ id: buyBook, paymentTypesConfig: withCredit(buying(vendorAcc)) as any })).count === 0, 'the same links move nothing');
      await refused(() => setLinks(buyBook, noTax), '1 فاتورة غير مرحّلة', 'links changed without agreeing');
      await is(buyAcc, 1000, 0, 'not agreed: nothing moved');
      const short = await setLinks(buyBook, noTax, true);
      assert(short.refreshed.updated === 1 && short.refreshed.incomplete.join() === 'LP1', 'the invoice left short is named: ' + JSON.stringify(short.refreshed));
      await refused(() => caller.posting.postPurchaseInvoice({ invoiceId: p }), 'الروابط الناقصة: الضريبة', 'posting names the missing link');
      const whole = await setLinks(buyBook, withCredit(buying(vendorAcc)), true);
      assert(whole.refreshed.updated === 1 && !whole.refreshed.incomplete.length, 'complete again');
      await is(buyAcc, 1000, 0, 'before posting: purchases'); await is(vatAcc, 150, 0, 'before posting: VAT'); await is(vendorAcc, -1150, 0, 'before posting: vendor'); await is(stockAcc, 0, 0, 'before posting: stock');
      const shown = await caller.posting.previewPurchaseInvoice({ invoiceId: p });
      assert(shown.isBalanced && !shown.warnings.length && shown.lines.length === 3, 'the preview shows the entry before posting: ' + JSON.stringify(shown));
      await caller.posting.postPurchaseInvoice({ invoiceId: p });
      await is(buyAcc, 0, 0, 'after posting: purchases close'); await is(stockAcc, 0, 1000, 'after posting: stock rises'); await is(vendorAcc, 0, -1150, 'after posting: vendor'); await is(vatAcc, 0, 150, 'after posting: VAT');
      await caller.posting.unpostPurchaseInvoice({ invoiceId: p });
      await is(buyAcc, 1000, 0, 'unposted again: purchases'); await is(stockAcc, 0, 0, 'unposted again: stock'); await is(vendorAcc, -1150, 0, 'unposted again: vendor');
      await caller.posting.postPurchaseInvoice({ invoiceId: p });

      // A service stays in purchases; with a stock item beside it only the item enters the stock.
      const s = await buy('LP2', {}, [[service, 1, 300]]);
      const bare: any = await caller.posting.postPurchaseInvoice({ invoiceId: s });
      assert(bare.stockVoucherId === null, 'no stock voucher for a service'); await is(buyAcc, 0, 300, 'a service stays in purchases');
      await caller.posting.unpostPurchaseInvoice({ invoiceId: s }); await is(buyAcc, 300, 0, 'a service unposts'); await caller.posting.postPurchaseInvoice({ invoiceId: s });
      await caller.posting.postPurchaseInvoice({ invoiceId: await buy('LP3', { discount: 50 }, [[good, 5, 100], [service, 1, 200]]) });
      await is(stockAcc, 0, 1450, 'stock takes the item net of its discount'); await is(buyAcc, 0, 550, 'purchases keep the services and the discount'); await is(discountAcc, 0, -50, 'the earned discount');

      const closed = await setLinks(buyBook, { types, accountLinks: buying(boxAcc), accountLinksByType: { 1: buying(boxAcc), 2: buying(boxAcc) } });
      assert(closed.refreshed === null, 'posted invoices neither ask nor move'); await is(vendorAcc, 0, -1150, 'a posted invoice keeps its accounts');

      // A return by an issues book, its lines written in their own direction.
      const back = await buy('LP4', { invoiceType: 'return', journalId: backBook }, [[good, 3, 100]]);
      await is(buyAcc, -300, 550, 'a return before posting'); const avg = 1450 / 15;
      await caller.posting.postPurchaseInvoice({ invoiceId: back });
      await is(stockAcc, 0, 1450 - 3 * avg, 'a return takes the stock out at its average'); await is(buyAcc, 0, 550 - 300 + 3 * avg, 'and closes purchases by it');

      // A sale paid by Tabby: its own line, before posting and after; then its cost, and its return into the same receipts book.
      const cashOnly = [link('CASH_AMOUNT', 'debit', boxAcc), link('NETSALES', 'credit', salesAcc)];
      const selling = [link('CASH_AMOUNT', 'debit', boxAcc), link('TABBY_AMOUNT', 'debit', tabbyAcc), link('NETSALES', 'credit', salesAcc)];
      const sellBook = await createJournal('sales_invoice', 'LSA', { issuanceConfig: issuance(outBook, 'stock_issue_items'), cashAccountId: boxAcc, paymentTypesConfig: { types: types.slice(0, 1), accountLinks: cashOnly, accountLinksByType: { 1: cashOnly } } });
      const box = await balance(boxAcc); const stockNow = (await balance(stockAcc)).posted;
      const sell = (extra: Record<string, unknown> = {}) => caller.salesInvoices.create({ invoiceNumber: 'LS1', invoiceType: 'sale', invoiceDate: '2026-12-06', customerId, customerName: 'Cost Customer', warehouseId, journalId: sellBook, currency: 'SAR', exchangeRate: '1',
        subtotal: '500', discountPercent: '0', discountAmount: '0', taxAmount: '0', total: '500', paidAmount: '500', remainingAmount: '0', paymentMethod: 'cash', paymentBreakdown: { CASH: 120, TABBY: 380 }, status: 'confirmed',
        items: [{ productId: good, productCode: 'L-GOOD', productName: 'L good', unit: 'pcs', quantity: '2', unitPrice: '250', discountPercent: '0', discountAmount: '0', taxPercent: '0', taxAmount: '0', total: '500' }], ...extra } as any);
      // Tabby has no account in the book: the sale is not saved, nor is its money put in the box; the payment screen knows it.
      await refused(() => sell(), 'طريقة السداد', 'a payment method with no account');
      await is(boxAcc, box.instant, box.posted, 'nothing of it in the box');
      await q(client, "INSERT INTO payment_methods (org_id, code, name_ar) SELECT $1, c, c FROM unnest(ARRAY['CASH', 'TABBY']) c WHERE NOT EXISTS (SELECT 1 FROM payment_methods WHERE org_id = $1 AND code = c)", [orgId]);
      const closedMethods = await caller.documentJournals.unlinkedMethods({ journalId: sellBook, partyId: null });
      assert(closedMethods.includes('TABBY') && !closedMethods.includes('CASH'), 'Tabby shows closed, cash open: ' + closedMethods);
      await setLinks(sellBook, { types: types.slice(0, 1), accountLinks: selling, accountLinksByType: { 1: selling } });
      assert(!(await caller.documentJournals.unlinkedMethods({ journalId: sellBook })).includes('TABBY'), 'linked, Tabby opens');
      // An order is not in the accounts.
      const order: any = await sell({ invoiceType: 'order' }); await is(salesAcc, 0, 0, 'an order shows on no account'); await caller.salesInvoices.delete({ id: Number(order.id) });
      const sold: any = await sell();
      // Its links and its payment change before posting: the accounts follow each.
      const moved = selling.map((l) => (l.postingName === 'TABBY_AMOUNT' ? { ...l, accountId: discountAcc } : l)); const gained = await balance(discountAcc);
      const toOther = await setLinks(sellBook, { types: types.slice(0, 1), accountLinks: moved, accountLinksByType: { 1: moved } }, true);
      assert(toOther.refreshed.updated === 1, 'the unposted sale moved'); await is(tabbyAcc, 0, 0, 'Tabby left its old account'); await is(discountAcc, gained.instant + 380, gained.posted, 'and shows on the new one');
      await setLinks(sellBook, { types: types.slice(0, 1), accountLinks: selling, accountLinksByType: { 1: selling } }, true);
      await caller.salesInvoices.updatePayment({ id: Number(sold.id), paymentBreakdown: { CASH: 500 }, paidAmount: '500', remainingAmount: '0' }); await is(boxAcc, box.instant + 500, box.posted, 'paid all in cash'); await is(tabbyAcc, 0, 0, 'and nothing by Tabby');
      await caller.salesInvoices.updatePayment({ id: Number(sold.id), paymentBreakdown: { CASH: 120, TABBY: 380 }, paidAmount: '500', remainingAmount: '0' });
      assert((await caller.documentTools.related({ kind: 'sales', id: Number(sold.id) })).length === 0, 'nothing related before posting');
      await is(tabbyAcc, 380, 0, 'Tabby before posting'); await is(boxAcc, box.instant + 120, box.posted, 'the box takes the cash part only'); await is(costAcc, 0, 0, 'no cost before posting');
      await caller.posting.postSalesInvoice({ invoiceId: Number(sold.id) });
      await is(tabbyAcc, 0, 380, 'Tabby after posting'); await is(boxAcc, box.instant, box.posted + 120, 'the box after posting');
      // Entries are kept to the halala: the cost of 2 × 96.6667 is 193.33.
      const costPosted = Math.round(2 * avg * 100) / 100;
      await is(costAcc, 0, costPosted, 'cost of sales after posting'); await is(stockAcc, 0, stockNow - costPosted, 'stock goes down by the cost');

      // The family reads the same from any of its documents: the invoice, its entry, its voucher and the cost entry.
      const family = await caller.documentTools.related({ kind: 'sales', id: Number(sold.id) });
      assert(family.map((d) => d.kind).join() === 'entry,stock,entry' && family[2].type === 'قيد تكلفة' && family[2].basedOn === family[1].number, 'the invoice names its entry, voucher and cost entry: ' + JSON.stringify(family));
      for (const one of family) {
        const others = await caller.documentTools.related({ kind: one.kind, id: one.id });
        assert(others.length === 3 && others.some((d) => d.kind === 'sales' && d.id === Number(sold.id)), `${one.type} opens the invoice and the rest: ` + JSON.stringify(others));
        const view = await caller.documentTools.view({ kind: one.kind, id: one.id });
        assert(view!.number === one.number && (one.kind === 'entry' ? view!.accounts.length >= 2 : view!.items.length === 1), `${one.type} reads in place`);
      }
      assert((await caller.documentTools.related({ kind: 'purchase', id: p })).map((d) => d.kind).join() === 'entry,stock,entry', 'a purchase names its own');
      await caller.posting.unpostSalesInvoice({ invoiceId: Number(sold.id) });
      await is(tabbyAcc, 380, 0, 'unposted: Tabby is instant again'); assert((await caller.documentTools.related({ kind: 'sales', id: Number(sold.id) })).length === 0, 'and nothing is left related');
      // Part on account in a book that links cash and credit apart: the cash goes where cash goes.
      const owing = [link('ACCOUNT', 'debit', vendorAcc), link('NETSALES', 'credit', salesAcc)]; const was = [await balance(boxAcc), await balance(vendorAcc)];
      await setLinks(sellBook, { types, accountLinks: selling, accountLinksByType: { 1: selling, 2: owing } }, true);
      await sell({ paymentMethod: 'credit', paidAmount: '200', remainingAmount: '300', paymentBreakdown: { CASH: 200, ACCOUNT: 300 } });
      await is(boxAcc, was[0].instant + 200, was[0].posted, 'the part paid in cash'); await is(vendorAcc, was[1].instant + 300, was[1].posted, 'the part on account');

      // One table, with a line for each amount: a purchase paid in cash, by the bank, by cheque and the rest owed takes each from its own line.
      const { bookTable } = await import('../../client-app/src/shared/lib/bookLinks.js');
      const merged = bookTable({ types, accountLinks: buying(boxAcc), accountLinksByType: { 1: buying(boxAcc), 2: buying(vendorAcc) } }, 'purchase_invoice');
      assert(!merged.conflicts.length && merged.links.map((l) => l.postingName + ':' + l.accountId).join() === `PURCHASES:${buyAcc},TAX:${vatAcc},DISCOUNT:${discountAcc},CASH_AMOUNT:${boxAcc},ACCOUNT_AMOUNT:${vendorAcc}`, 'the two older tables read as one: ' + JSON.stringify(merged));
      assert(bookTable({ types, accountLinks: [], accountLinksByType: { 1: [link('NETSALES', 'credit', salesAcc)], 2: [link('NETSALES', 'credit', costAcc)] } }, 'sales_invoice').conflicts.length === 1, 'tables that disagree say so');
      const oneTable = (links: unknown[]) => ({ types: [], accountLinks: links, accountLinksByType: {} });
      const paidBy = [link('PURCHASES', 'debit', buyAcc), link('TAX', 'debit', vatAcc), link('DISCOUNT', 'credit', discountAcc), link('CASH_AMOUNT', 'credit', boxAcc), link('BANK_AMOUNT', 'credit', tabbyAcc), link('ACCOUNT_AMOUNT', 'credit', vendorAcc)];
      const mixBook = await createJournal('purchase_invoice', 'LMX', { issuanceConfig: issuance(inBook, 'stock_receipt_items'), paymentTypesConfig: oneTable(paidBy) });
      const vendor = Number((await q(client, "INSERT INTO suppliers (org_id, code, name) VALUES ($1, 'L-V', 'L vendor') RETURNING id", [orgId])).rows[0].id);
      const mix = (number: string, paymentBreakdown: Record<string, number>, extra: Record<string, unknown> = {}) => buy(number, { journalId: mixBook, supplierId: vendor, paymentBreakdown, ...extra }, [[good, 10, 100]]);
      await refused(() => mix('LM0', { CASH: 150, CHECK: 1000 }), 'طريقة السداد «شيك»', 'a cheque with no line');
      await refused(() => mix('LM0', { CASH: 150, BANK: 900 }), 'لا يساوي إجمالي', 'payments short of the total');
      await refused(() => mix('LM0', { ACCOUNT: 1150 }, { supplierId: undefined }), 'اختيار المورد', 'owed to nobody');
      const closedHere = await caller.documentJournals.unlinkedMethods({ journalId: mixBook, partyId: vendor });
      assert(closedHere.includes('CHECK') && !closedHere.some((c: string) => ['CASH', 'BANK', 'ACCOUNT'].includes(c)), 'the cheque shows closed: ' + closedHere);
      const at = async () => ({ box: await balance(boxAcc), bank: await balance(tabbyAcc), vendor: await balance(vendorAcc), buy: await balance(buyAcc), stock: await balance(stockAcc) }); const b0 = await at();
      const m1 = await mix('LM1', { CASH: 150, BANK: 600, ACCOUNT: 400 });
      const row = (await q(client, 'SELECT payment_method, paid_amount, remaining_amount FROM purchase_invoices WHERE id = $1', [m1])).rows[0];
      assert(row.payment_method === 'credit' && near(Number(row.paid_amount), 750) && near(Number(row.remaining_amount), 400), 'the invoice says what is paid and what is owed: ' + JSON.stringify(row));
      const b1 = await at();
      assert(near(b1.box.instant, b0.box.instant - 150) && near(b1.bank.instant, b0.bank.instant - 600) && near(b1.vendor.instant, b0.vendor.instant - 400) && near(b1.buy.instant, b0.buy.instant + 1000), 'each payment on its own account before posting: ' + JSON.stringify([b0, b1]));
      await caller.posting.postPurchaseInvoice({ invoiceId: m1 }); const b2 = await at();
      assert(near(b2.box.posted, b0.box.posted - 150) && near(b2.bank.posted, b0.bank.posted - 600) && near(b2.vendor.posted, b0.vendor.posted - 400) && near(b2.box.instant, b0.box.instant) && near(b2.stock.posted, b0.stock.posted + 1000), 'and the same after it: ' + JSON.stringify(b2));
      // Two methods on one account are one instant row; the same links stored either way move nothing.
      await setLinks(mixBook, oneTable([...paidBy, link('CARD_AMOUNT', 'credit', tabbyAcc)])); await mix('LM2', { CARD: 150, BANK: 1000 }); const b3 = await at();
      assert(near(b3.bank.instant, b2.bank.instant - 1150), 'card and bank on one account: ' + b3.bank.instant);
      const asTypes = { types, accountLinks: [], accountLinksByType: { 1: [...paidBy, link('CARD_AMOUNT', 'credit', tabbyAcc)], 2: [link('ACCOUNT_AMOUNT', 'credit', vendorAcc)] } };
      assert((await caller.documentJournals.linksImpact({ id: mixBook, paymentTypesConfig: asTypes as any })).count === 0, 'the same links as types ask nothing');
      const mixBack = await createJournal('purchase_return', 'LMB', { issuanceConfig: issuance(outBook, 'stock_issue_items'), paymentTypesConfig: oneTable(paidBy) });
      const r1 = await mix('LM3', { CASH: 150, ACCOUNT: 1000 }, { invoiceType: 'return', journalId: mixBack }); await caller.posting.postPurchaseInvoice({ invoiceId: r1 }); const b4 = await at();
      assert(near(b4.box.posted, b2.box.posted + 150) && near(b4.vendor.posted, b2.vendor.posted + 1000), 'a return gives back part in cash and takes the rest off what is owed: ' + JSON.stringify(b4));

      // Manual vouchers need the other side by COST itself; a book with no links moves stock without an entry, as before.
      const { stockAccounts } = await import('../src/services/bookLinks.js'); const { db: testDb_ } = await import('../src/db.js');
      const bookRow = (id: number) => testDb_.query.documentJournals.findFirst({ where: (b, { eq }) => eq(b.id, id) }) as any;
      assert((await stockAccounts(testDb_, orgId, await bookRow(inBook), 'sale', 'in'))?.other === costAcc, 'a sales return in the receipts book goes to cost of sales');
      await refused(async () => stockAccounts(testDb_, orgId, await bookRow(inBook), 'manual', 'in'), 'الحساب المقابل للمخزون', 'a manual voucher in a book without its other side');
      const plain = await createJournal('stock_receipt_items', 'LMR', { paymentTypesConfig: { types, accountLinks: blank, accountLinksByType: { 1: blank } } });
      assert(await stockAccounts(testDb_, orgId, await bookRow(plain), 'manual', 'in') === null, 'no links, no entry');
    }
    pass('book links: the instant layer, posting, unposting, returns, services, Tabby; a missing link is refused by name');

    // ── The chart: an account's code and place change, and the whole chart for another ──
    {
      const find = async (code: string) => (await q(client, 'SELECT * FROM chart_of_accounts WHERE org_id = $1 AND code = $2', [orgId, code])).rows[0];
      const top: any = await caller.accounts.create({ code: '7', name: 'K top', accountType: 'expenses', nature: 'debit', isParent: true, allowPosting: false });
      const mid: any = await caller.accounts.create({ code: '71', name: 'K mid', accountType: 'assets', nature: 'debit', parentId: top.id, isParent: true });
      const leaf: any = await caller.accounts.create({ code: '7101', name: 'K leaf', nature: 'debit', parentId: mid.id }); const odd: any = await caller.accounts.create({ code: '9-X', name: 'K odd', nature: 'debit', parentId: mid.id });
      assert(mid.accountType === 'expenses' && mid.allowPosting === false && leaf.level === 3, 'an account takes the type and the level of its place');
      await refused(() => caller.accounts.update({ id: mid.id, code: '1100' }), 'مستخدم في', 'a code taken'); await refused(() => caller.accounts.update({ id: leaf.id, code: 'a b' }), 'حروف وأرقام', 'a code with a space');
      await caller.accounts.update({ id: mid.id, code: '72', withChildren: true, name: 'K middle' });
      assert((await find('7201')).id === leaf.id && (await find('9-X')).id === odd.id && (await find('72')).name === 'K middle', 'the codes under it follow, where they start with its own');
      await refused(() => caller.accounts.update({ id: top.id, parentId: mid.id }), 'تحت نفسه', 'an account under itself'); await refused(() => caller.accounts.update({ id: mid.id, isParent: false }), 'تحت الحساب', 'a group with accounts made a leaf'); await refused(() => caller.accounts.update({ id: mid.id, parentId: acc.get('1100') }), 'لا يقبل', 'under a leaf');
      const other: any = await caller.accounts.create({ code: '8', name: 'K other', accountType: 'revenue', nature: 'credit', isParent: true, allowPosting: false });
      await caller.accounts.update({ id: mid.id, parentId: other.id }); assert((await find('7201')).account_type === 'revenue' && (await find('7201')).level === 3, 'what is under it moves with it');
      // An entry reads with the account's code of today.
      const cash = acc.get('1100')!; const line = (await q(client, 'SELECT entry_id FROM journal_entry_lines WHERE account_id = $1 LIMIT 1', [cash])).rows[0];
      await caller.accounts.update({ id: cash, code: '1100-NEW' }); assert((await caller.journal.get({ id: Number(line.entry_id) })).lines.some((l: any) => l.accountId === cash && l.accountCode === '1100-NEW'), 'an old entry shows the new code'); await caller.accounts.update({ id: cash, code: '1100' });

      // An account with movements is deleted only after another takes them.
      const using = (await caller.accounts.usage({ id: cash })); assert(using.entries > 0 && !using.refused, 'what stands on an account is told');
      const spare: any = await caller.accounts.create({ code: '1100-B', name: 'K spare', nature: 'debit', parentId: (await find('1100')).parent_id ?? undefined, accountType: 'assets' });
      await refused(() => caller.accounts.delete({ id: cash }), 'يحل محله أولًا', 'an account with movements and no other in its place');
      await refused(() => caller.accounts.delete({ id: cash, moveTo: mid.id }), 'لا يقبل القيود', 'a group in its place'); await refused(() => caller.accounts.delete({ id: cash, moveTo: cash }), 'غير موجود', 'itself in its place'); await refused(() => caller.accounts.delete({ id: mid.id }), 'حسابات أخرى', 'an account with others under it');
      assert((await caller.accounts.delete({ id: odd.id })).moved === false && !(await find('9-X')), 'one nothing uses goes at once');
      {
        const { deleteAccount } = await import('../src/services/replaceChart.js'); const { db: one } = await import('../src/db.js'); const { sql: text } = await import('drizzle-orm');
        await one.transaction(async (tx) => {
          const on = async (id: number) => Number(((await tx.execute(text`SELECT count(*) AS n FROM journal_entry_lines WHERE account_id = ${id}`)) as any).rows[0].n); const had = await on(cash);
          await deleteAccount(tx as never, orgId, cash, spare.id); assert(had > 0 && await on(spare.id) === had && await on(cash) === 0, 'its entries stand on the other');
          throw new Error('undo');
        }).catch((e: Error) => { if (e.message !== 'undo') throw e; });
      }
      await caller.accounts.delete({ id: spare.id });

      const { chartPlan, replaceChart } = await import('../src/services/replaceChart.js'); const { buildChart, chartRowsOf } = await import('../../client-app/src/shared/lib/chartOfAccounts.js'); const { db: chartDb } = await import('../src/db.js');
      const sheet = chartRowsOf([['بداية بادئة الكود', 'نهاية بادئة الكود', 'الاسم'], ['1', '1', 'الأصول'], ['1101', '1101', 'النقدية'], ['530100', '530199', 'أجور'], ['5', '5', 'مصروفات']])!;
      const listed = chartRowsOf([['رمز', 'اسم الحساب'], ['110101', 'الصندوق'], ['', ''], ['530101', 'رواتب']])!; const small = buildChart([...sheet, ...listed]);
      assert(small.map((a) => `${a.code}<${a.parentCode}`).join() === '1<null,5<null,1101<1,5301<5,110101<1101,530101<5301' && small.find((a) => a.code === '1101')!.isParent, 'a chart read from two sheets: ' + small.map((a) => a.code).join());
      let wrong = ''; try { buildChart([{ code: '1', name: 'a' }, { code: '1', name: 'b' }]); } catch (e) { wrong = (e as Error).message; } assert(wrong.includes('مكرر'), 'a code twice in the list');
      const full = buildChart([...['1 Assets', '2 Debts', '3 Owners', '4 Income', '5 Costs'].map((r) => ({ code: r[0], name: r.slice(2), isGroup: true })), { code: '10', name: 'Everything' }, { code: '40', name: 'All income' }, { code: '50', name: 'All costs' }]);
      const plan = await chartPlan(chartDb as never, orgId, full); assert(plan.used.length > 5 && plan.used.some((u) => u.id === cash && u.entries > 0), 'the plan lists the used accounts');
      const sums = async () => (await q(client, 'SELECT count(*) AS n, count(account_id) AS a, sum(debit) AS d, sum(credit) AS c FROM journal_entry_lines WHERE org_id = $1', [orgId])).rows[0]; const was = JSON.stringify(await sums()); const instantWas = (await q(client, 'SELECT sum(debit) AS d, sum(credit) AS c FROM pending_account_movements WHERE org_id = $1 AND account_id IS NOT NULL', [orgId])).rows[0];
      await refused(() => chartDb.transaction((tx) => replaceChart(tx as never, orgId, full, {})), 'اختر مقابلًا', 'used accounts with no place');
      await refused(() => chartDb.transaction((tx) => replaceChart(tx as never, orgId, [], {})), 'اختر مقابلًا', 'an empty chart under entries');
      for (const none of ['empty', []]) { let bad = false; try { await caller.accounts.removeChart({ chart: none as never, places: {} }); } catch (e) { bad = (e as { code?: string }).code === 'BAD_REQUEST'; } assert(bad, 'a chart is not deleted with none in its place'); }
      // Parents of own accounts go to a group, the rest to one account: the hardest case, all of them meeting. Undone after.
      await chartDb.transaction(async (tx) => {
        const places = Object.fromEntries(plan.used.map((u) => [u.id, u.uses.includes('الحسابات التجميعية') ? '1' : u.code.startsWith('4') ? '40' : '10']));
        const done = await replaceChart(tx as never, orgId, full, places); const rows = async (t: string) => ((await tx.execute(t as never)) as any).rows;
        const left = await rows(`SELECT count(*)::int AS n, count(*) FILTER (WHERE code LIKE 'old-%')::int AS old FROM chart_of_accounts WHERE org_id = ${orgId}`); assert(left[0].n === done.accounts && left[0].old === 0, 'only the new chart is left: ' + JSON.stringify([left, done]));
        assert(JSON.stringify((await rows(`SELECT count(*) AS n, count(account_id) AS a, sum(debit) AS d, sum(credit) AS c FROM journal_entry_lines WHERE org_id = ${orgId}`))[0]) === was, 'the entries keep their amounts');
        const instant = (await rows(`SELECT sum(debit) AS d, sum(credit) AS c FROM pending_account_movements WHERE org_id = ${orgId} AND account_id IS NOT NULL`))[0]; assert(near(Number(instant.d), Number(instantWas.d)) && near(Number(instant.c), Number(instantWas.c)), 'and so do the instant rows');
        const dead = await rows(`SELECT count(*)::int AS n FROM document_journals j, jsonb_array_elements(COALESCE(j.payment_types_config->'accountLinks', '[]'::jsonb)) l WHERE j.org_id = ${orgId} AND l->>'accountId' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM chart_of_accounts a WHERE a.id = (l->>'accountId')::int)`); assert(dead[0].n === 0, 'the books link to the new accounts');
        throw new Error('undo');
      }).catch((e: Error) => { if (e.message !== 'undo') throw e; });
    }
    pass('the chart: codes and places change, entries follow; another chart takes its place with every entry on it');

    // ── «نوع السند»: a warehouse's manual books for one type of voucher ──
    {
      const wh = Number((await q(client, "INSERT INTO warehouses (org_id, name, code) VALUES ($1, 'Books WH', 'BWH') RETURNING id", [orgId])).rows[0].id);
      const book = async (name: string, prefix: string) => Number((await q(client, "INSERT INTO document_journals (org_id, doc_type, code, name, number_prefix, warehouse_id, sort_order) VALUES ($1, 'stock_issue_items', $2, $3, $2, $4, $5) RETURNING id", [orgId, prefix, name, wh, prefix === 'BI' ? 0 : 1])).rows[0].id);
      const usual = await book('Usual issue', 'BI'); const damaged = await book('Damaged issue', 'BD'); const other = Number((await q(client, "SELECT id FROM document_journals WHERE org_id = $1 AND doc_type = 'stock_issue_items' AND (warehouse_id IS DISTINCT FROM $2) LIMIT 1", [orgId, wh])).rows[0]?.id ?? 0);
      await q(client, "UPDATE document_journals SET options_config = '{\"category\": \"توالف\"}' WHERE id = $1", [damaged]);
      const books = (await caller.stockVouchers.books({ type: 'issue' })).filter((b) => b.warehouseId === wh); assert(books.map((b) => `${b.id}:${b.category}`).join() === `${usual}:صرف عام,${damaged}:توالف`, 'the warehouse\'s issue books, the usual first, by category: ' + JSON.stringify(books));
      assert((await caller.stockVouchers.reserveNumber({ warehouseId: wh, type: 'issue' })).journalId === usual && (await caller.stockVouchers.reserveNumber({ warehouseId: wh, type: 'issue', journalId: damaged })).journalId === damaged, 'a number from the book chosen');
      if (other) await refused(() => caller.stockVouchers.reserveNumber({ warehouseId: wh, type: 'issue', journalId: other }), 'ليس من دفاتر', 'another warehouse\'s book');
      await refused(() => caller.stockVouchers.reserveNumber({ warehouseId: wh, type: 'issue', journalId: salesBook }), 'ليس من دفاتر', 'a book of another kind');
    }
    pass('the type of a stock voucher is one of its warehouse\'s books');

    // ── «التصنيفات»: kept per type; renamed on their books; not removed while a book is on one ──
    {
      const list = async () => (await caller.documentJournals.categories())['stock_issue_items'] ?? [];
      assert((await list()).includes('توالف') && (await list()).includes('صرف عام'), 'the list has the suggested and the used: ' + JSON.stringify(await list()));
      await caller.documentJournals.addCategory({ docType: 'stock_issue_items', name: '  استهلاك   مكتبي ' });
      assert((await list()).includes('استهلاك مكتبي'), 'a category added, its spaces tidied');
      await refused(() => caller.documentJournals.addCategory({ docType: 'stock_issue_items', name: 'توالف' }), 'موجود بالفعل', 'a category twice');
      await refused(() => caller.documentJournals.removeCategory({ docType: 'stock_issue_items', name: 'توالف' }), 'لا يمكن حذف', 'a category a book is on');
      await caller.documentJournals.renameCategory({ docType: 'stock_issue_items', from: 'توالف', to: 'بضاعة تالفة' });
      const renamed = (await caller.stockVouchers.books({ type: 'issue' })).find((b) => b.category === 'بضاعة تالفة');
      assert(renamed && !(await list()).includes('توالف') && (await list()).includes('بضاعة تالفة'), 'a rename goes to its books and the list');
      await caller.documentJournals.removeCategory({ docType: 'stock_issue_items', name: 'استهلاك مكتبي' });
      assert(!(await list()).includes('استهلاك مكتبي'), 'a category no book is on is removed');
      assert(!((await caller.documentJournals.categories())['sales_invoice'] ?? []).includes('بضاعة تالفة'), 'each type keeps its own list');
    }
    pass('book categories are added, renamed with their books, and removed only when unused');

    // ── «تعليق الترحيل»: one document left out until it is released ──
    {
      const first = await saveSale('HOLD-1', 1, '2026-01-20'); const second = await saveSale('HOLD-2', 1, '2026-01-20'); const doc = { table: 'sale' as const, id: first };
      const period = { fromDate: '2026-01-20', toDate: '2026-01-20', typeOrder: ['sale' as const] };
      await caller.dailyPosting.postHold({ ...doc, held: true, reason: 'مراجعة السعر' }); assert((await caller.dailyPosting.holdOf(doc))?.reason === 'مراجعة السعر', 'the hold is told, with its reason');
      const seen = await caller.dailyPosting.preview(period); const left = seen.excluded.find((d) => d.id === first);
      assert(left?.onHold && left.reason.includes('الترحيل معلّق: مراجعة السعر') && !seen.documents.some((d) => d.id === first) && seen.documents.some((d) => d.id === second), 'the held one is left out, the other waits');
      await refused(() => caller.posting.postSalesInvoice({ invoiceId: first }), 'الترحيل معلّق: مراجعة السعر', 'the document\'s own button');
      const run = await caller.dailyPosting.run({ ...period, only: [{ table: 'sale', id: first }, { table: 'sale', id: second }] }); assert(run.completed && run.posted.length === 1 && run.posted[0].id === second, 'a run posts the other and is not stopped');
      await refused(() => caller.dailyPosting.postHold({ table: 'sale', id: second, held: true }), 'مرحَّل بالفعل', 'holding a posted document');
      await caller.dailyPosting.postHold({ ...doc, held: false }); assert(await caller.dailyPosting.holdOf(doc) === null, 'released'); await caller.posting.postSalesInvoice({ invoiceId: first });
      const back = await caller.dailyPosting.unpostPreview({ kind: 'sale', number: (await q(client, 'SELECT invoice_number FROM sales_invoices WHERE id = $1', [second])).rows[0].invoice_number, sameWarehouse: true }); assert(back.documents.length === 2 && back.documents[0].id === first && back.documents[1].id === second, 'unposting the earlier one shows the later one with it');
      for (const id of [first, second]) await caller.posting.unpostSalesInvoice({ invoiceId: id });
      for (const id of [first, second]) await caller.salesInvoices.delete({ id });
    }
    pass('posting on hold: the document is passed over until it is released');

    // ── «توقيف وإخفاء الأصناف»: for everyone, a user or a branch ──
    {
      const { assertInUse, limitsFor } = await import('../src/lib/productLimits.js'); const { asLateSale } = await import('../src/lib/lateSale.js'); const { db: stopDb } = await import('../src/db.js');
      const one: any = await caller.products.create({ name: 'Limited one', sku: 'LIMIT-1', salePrice: '10' } as any); const pid = Number(one.id); const ids = [pid];
      const cashierId = Number((await q(client, "INSERT INTO users (org_id, username, name, password_hash, role) VALUES ($1, 'limit_cashier', 'Limit cashier', 'x', 'cashier') RETURNING id", [orgId])).rows[0].id);
      const cashier = createCallerFactory(appRouter)({ req: {} as any, res: {} as any, user: { id: cashierId, orgId, role: 'cashier', username: 'limit_cashier', name: 'Limit cashier', extraPermissions: null } as any });
      const seller = { id: cashierId, orgId, role: 'cashier' }; const boss = { id: userId, orgId, role: 'admin' };
      const check = (who: { id: number; orgId: number }, branch: number | null, type = 'sale', kind: 'sales' | 'purchase' = 'sales', saved?: number[]) => assertInUse(stopDb, who, kind, type, branch, [pid, null], saved);
      const set = (kind: 'stop' | 'hide', to: { userIds?: number[]; warehouseIds?: number[] } = {}, reason = '') => caller.products.setLimits({ ids, kind, reason, ...to }); const clear = () => caller.products.clearLimits({ ids });

      await check(seller, warehouseId); assert((await set('stop', {}, 'تالف')).count === 1, 'one product is stopped');
      for (const [kind, type] of [['sales', 'sale'], ['sales', 'quote'], ['sales', 'order'], ['purchase', 'invoice'], ['purchase', 'order']] as const) await refused(() => check(boss, null, type, kind), 'الصنف «Limited one» موقوف عن الاستخدام: تالف', `a stopped product on a new ${kind} ${type}`);
      await check(boss, null, 'return'); await check(boss, null, 'return', 'purchase'); await check(boss, null, 'sale', 'sales', [pid]); await asLateSale(() => check(boss, null));
      const line = { productId: pid, productName: 'Limited one', quantity: '1', unitPrice: '10', total: '10' };
      const sale = { invoiceNumber: 'x', invoiceType: 'sale' as const, invoiceDate: '2026-01-15', journalId: salesBook, subtotal: '10', total: '10', paidAmount: '10', status: 'paid' as const, warehouseId, items: [line] };
      await refused(() => caller.salesInvoices.create(sale as any), 'موقوف عن الاستخدام', 'a sale of it is refused by the program itself'); await refused(() => caller.salesInvoices.create({ ...sale, status: 'draft' } as any), 'موقوف عن الاستخدام', 'and so is a draft');
      assert((await caller.products.list()).find((p) => p.id === pid)?.useLimits[0].reason === 'تالف', 'it stays in the list, with why');
      await clear(); await check(seller, warehouseId); assert(!(await caller.products.list()).find((p) => p.id === pid)!.useLimits.length, 'and comes back into use');
      const draft: any = await caller.salesInvoices.create({ ...sale, status: 'draft' } as any); await set('stop');
      await refused(() => caller.salesInvoices.update({ id: draft.id, status: 'paid' }), 'موقوف عن الاستخدام', 'a draft made before does not become a sale'); await caller.salesInvoices.update({ id: draft.id, status: 'draft', notes: 'still a draft', items: [line] } as any); await clear();

      // One seller: stopped is seen and not sold, hidden is not seen; the others go on.
      await set('stop', { userIds: [cashierId] }); await refused(() => check(seller, warehouseId), 'موقوف', 'stopped for this seller'); await check(boss, warehouseId); assert(!(await limitsFor(seller)).hidden.has(pid) && (await limitsFor(seller)).mine(pid).length === 1 && (await limitsFor(boss)).mine(pid).length === 0, 'seen, and marked for that seller only');
      await set('hide', { userIds: [cashierId] }); assert((await caller.products.limits()).find((p) => p.productId === pid)!.limits.length === 1, 'hiding takes the place of stopping for the same seller');
      assert((await limitsFor(seller)).hidden.has(pid) && !(await limitsFor(boss)).hidden.has(pid), 'hidden from that seller only'); await refused(() => check(seller, warehouseId), 'غير متاح لك', 'nor sold by its code');
      assert(!(await cashier.products.list()).some((p) => p.id === pid) && !(await cashier.products.search({ q: 'Limited' })).length && !(await cashier.salesInvoices.searchProducts({ q: 'Limited' })).length && !(await cashier.products.getById({ id: pid })), 'not in the list, a search, or by its number'); assert((await caller.products.search({ q: 'Limited' })).length === 1, 'others find it'); await clear();

      // One branch: on its documents, whoever makes them.
      await set('stop', { warehouseIds: [warehouseId] }); await refused(() => check(boss, warehouseId), 'موقوف', 'stopped in this branch'); await check(boss, warehouseId + 1); await check(seller, null);
      await set('hide', { warehouseIds: [warehouseId] }); await set('stop'); await refused(() => check(seller, warehouseId), 'غير متاح', 'the stricter of two limits'); await caller.products.clearLimits({ ids, target: { userId: null, warehouseId: null } }); await check(seller, warehouseId + 1);
      assert((await caller.products.limits()).find((p) => p.productId === pid)!.limits[0].warehouseId === warehouseId, 'one limit is taken off, the other stays'); await clear();
      await refused(() => cashier.products.setLimits({ ids, kind: 'hide' }), 'ليس لديك صلاحية', 'a cashier sets no limits'); assert(!(await cashier.products.limits()).length, 'nor reads them');
      await caller.salesInvoices.delete({ id: draft.id }).catch(() => undefined); await caller.products.delete({ id: pid });
    }
    pass('products stopped and hidden, for everyone, a seller or a branch');

    // ── Branch server: saves, never posts ──
    await caller.postingEngine.setRule({ kind: 'purchase', mode: 'auto', allowUnpost: true });
    await q(client, "INSERT INTO sync_sites (id, code, name) VALUES (18, 'B18', 'This branch')");
    await q(client, 'UPDATE warehouses SET site_id = 18 WHERE id = $1', [warehouseId]);
    await caller.sync.setRole({ role: 'branch', centerUrl: 'http://center.test', siteId: 18 });
    const logsBefore = await logCount();
    const p7 = await savePurchase('P7', 1, 75, '2026-12-07');
    assert(!(await invoice('purchase_invoices', p7)).is_posted && await logCount() === logsBefore, 'a branch saves without trying to post');
    await refused(() => caller.posting.postPurchaseInvoice({ invoiceId: p7 }), 'المركز الرئيسي فقط', 'posting on a branch');
    pass('branch server saves only');

    const history = await caller.postingEngine.log({ failedOnly: true });
    assert(history.entries.length > 5 && history.entries.every((e) => !e.succeeded && e.error), 'the log lists refusals with reasons');
    pass('log query');

    console.log('[posting-engine] POSTING ENGINE ACCEPTANCE = PASS');
  } finally {
    await client.end();
    if (activePool) await activePool.end();
    const cleanup = new Client({ connectionString: adminUrl });
    await cleanup.connect();
    await q(cleanup, `DROP DATABASE IF EXISTS ${quote(testDb)}`);
    await cleanup.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
