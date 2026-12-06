/**
 * Average cost at posting acceptance (migration 0102_cost_at_posting).
 *
 * One warehouse, one stock item, real save/post/unpost through the tRPC caller:
 *   1. saving a purchase moves the quantity but not the average,
 *   2. posting a purchase moves the average using the posted quantity only,
 *   3. a sale's cost of goods sold is the average at POSTING, not at save,
 *   4. deleting a saved purchase leaves the average untouched,
 *   5. unposting a purchase restores the previous average, and is refused
 *      while a later posting on the same item exists,
 *   6. two purchases posted at the same moment give the same average as one
 *      after the other (row lock, no lost update).
 *
 * Usage: DATABASE_URL=<admin url> pnpm test:cost-at-posting
 */
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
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
const testDb = `onesoft_cost_posting_${process.pid}`;
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const testUrl = new URL(adminUrl);
testUrl.pathname = `/${testDb}`;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`COST AT POSTING FAIL: ${message}`);
}
const near = (a: number, b: number) => Math.abs(a - b) < 0.0002;
function pass(message: string) {
  console.log(`[cost-at-posting] ${message}: PASS`);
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
      ] },
      issuanceConfig: { journalEntryType: 'journal_entry', journalBookId: salesEntryBook,
        inventoryDocType: 'stock_issue_items', inventoryDocBookId: issueBook },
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

    const savePurchase = async (number: string, quantity: number, unitPrice: number) => {
      const total = (quantity * unitPrice).toFixed(4);
      const saved = await caller.purchases.create({
        invoiceNumber: number, invoiceDate: '2026-12-06', warehouseId, journalId: purchaseBook,
        subtotal: total, total, paidAmount: total, paymentMethod: 'cash', status: 'confirmed',
        items: [{ productId, productName: 'Cost Item', unit: 'pcs', quantity: String(quantity),
          unitPrice: String(unitPrice), total }],
      } as any);
      return Number((saved as any).id ?? (saved as any).invoice?.id);
    };
    const saveSale = async (number: string, quantity: number) => {
      const net = quantity * 1000;
      const saved = await caller.salesInvoices.create({
        invoiceNumber: number, invoiceType: 'sale', invoiceDate: '2026-12-06', customerId, customerName: 'Cost Customer',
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

    // 1. save moves quantity, not the average
    const p1 = await savePurchase('P1', 10, 100);
    const p2 = await savePurchase('P2', 10, 200);
    let s = await stock();
    assert(s.qty === 20 && s.unposted === 20 && s.posted === 0, `after saving P1+P2 expected qty 20 unposted 20, got ${JSON.stringify(s)}`);
    assert(near(s.avg, 100), `saving P2 must not move the average (expected provisional 100, got ${s.avg})`);
    pass('saving purchases moves quantity only (avg stays 100, not 150)');

    // 2. posting P1 sets the average from posted stock only
    await caller.posting.postPurchaseInvoice({ invoiceId: p1 });
    s = await stock();
    assert(near(s.avg, 100) && s.posted === 10, `after posting P1 expected avg 100 posted 10, got ${JSON.stringify(s)}`);
    pass('posting P1: posted 10, average 100');

    // 3. sales: S1 posted now costs 100; S2 saved now but posted after P2 costs the new average
    const s1 = await saveSale('S1', 5);
    await caller.posting.postSalesInvoice({ invoiceId: s1 });
    assert(near(await saleCost(s1), 100), `S1 cost should be 100, got ${await saleCost(s1)}`);
    const s2 = await saveSale('S2', 3);
    await caller.posting.postPurchaseInvoice({ invoiceId: p2 });
    s = await stock();
    const expectedAfterP2 = (5 * 100 + 10 * 200) / 15;
    assert(near(s.avg, expectedAfterP2), `after posting P2 expected avg ${expectedAfterP2.toFixed(4)} (posted 5 @100 + 10 @200), got ${s.avg}`);
    await caller.posting.postSalesInvoice({ invoiceId: s2 });
    assert(near(await saleCost(s2), Number(expectedAfterP2.toFixed(4))), `S2 cost should be the average at posting ${expectedAfterP2.toFixed(4)}, got ${await saleCost(s2)}`);
    pass(`P2 posted on 5 posted units: avg ${expectedAfterP2.toFixed(4)}; S2 saved at 100 but costed ${expectedAfterP2.toFixed(4)} at posting`);

    // 4. deleting a saved purchase leaves the average alone
    const avgBeforeP3 = (await stock()).avg;
    const p3 = await savePurchase('P3', 10, 1000);
    await caller.purchases.delete({ id: p3 } as any);
    s = await stock();
    assert(near(s.avg, avgBeforeP3), `deleting saved P3 changed the average ${avgBeforeP3} -> ${s.avg}`);
    pass('saving then deleting P3 @1000 leaves the average unchanged');

    // 5. unpost: refused while later postings exist, restores the average otherwise
    let refused = '';
    try { await caller.posting.unpostPurchaseInvoice({ invoiceId: p1 } as any); } catch (error: any) { refused = String(error?.message ?? error); }
    assert(refused.includes('ترحيل حركات لاحقة'), `unposting P1 under later postings should be refused, got: ${refused || 'allowed'}`);
    refused = '';
    try { await caller.posting.unpostPurchaseInvoice({ invoiceId: p2 } as any); } catch (error: any) { refused = String(error?.message ?? error); }
    assert(refused.includes('ترحيل حركات لاحقة'), `unposting P2 while S2 (posted after it) exists should be refused, got: ${refused || 'allowed'}`);
    await caller.posting.unpostSalesInvoice({ invoiceId: s2, reason: 'cost test' });
    await caller.posting.unpostPurchaseInvoice({ invoiceId: p2 } as any);
    s = await stock();
    assert(near(s.avg, 100), `unposting P2 should restore avg 100, got ${s.avg}`);
    pass('unpost refused under later postings; unposting S2 then P2 restores avg 100');

    // 6. two purchases posted at the same moment: same result as sequential
    const before = await stock();
    const p4 = await savePurchase('P4', 10, 300);
    const p5 = await savePurchase('P5', 10, 500);
    await Promise.all([
      caller.posting.postPurchaseInvoice({ invoiceId: p4 }),
      caller.posting.postPurchaseInvoice({ invoiceId: p5 }),
    ]);
    s = await stock();
    const expectedConcurrent = (before.posted * before.avg + 10 * 300 + 10 * 500) / (before.posted + 20);
    assert(near(s.avg, Number(expectedConcurrent.toFixed(4))) || Math.abs(s.avg - expectedConcurrent) < 0.001,
      `concurrent postings expected avg ${expectedConcurrent.toFixed(4)}, got ${s.avg}`);
    pass(`P4 @300 and P5 @500 posted concurrently: avg ${s.avg} (expected ${expectedConcurrent.toFixed(4)})`);

    console.log('[cost-at-posting] COST AT POSTING ACCEPTANCE = PASS');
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
