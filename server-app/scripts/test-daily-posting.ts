/**
 * Periodic posting acceptance (routers/dailyPosting.ts): by day and by type.
 *
 * Opening stock 10 @ 50. Day 1: a sale is saved BEFORE the purchase; day 2:
 * purchase then sale. The daily run must post day by day, purchases first,
 * then sales, in save order, so each sale takes the cost of that day's
 * purchases.
 *
 * Usage: DATABASE_URL=<admin url> pnpm test:daily-posting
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
const testDb = `onesoft_daily_posting_${process.pid}`;
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const testUrl = new URL(adminUrl);
testUrl.pathname = `/${testDb}`;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`DAILY POSTING FAIL: ${message}`);
}
const near = (a: number, b: number) => Math.abs(a - b) < 0.0002;
function pass(message: string) {
  console.log(`[daily-posting] ${message}: PASS`);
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

    const savePurchase = async (number: string, quantity: number, unitPrice: number, invoiceDate: string) => {
      const total = (quantity * unitPrice).toFixed(4);
      const saved = await caller.purchases.create({
        invoiceNumber: number, invoiceDate, warehouseId, journalId: purchaseBook,
        subtotal: total, total, paidAmount: total, paymentMethod: 'cash', status: 'confirmed',
        items: [{ productId, productName: 'Cost Item', unit: 'pcs', quantity: String(quantity),
          unitPrice: String(unitPrice), total }],
      } as any);
      return Number((saved as any).id ?? (saved as any).invoice?.id);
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

    // Opening stock: 10 @ 50, already posted (not from a saved document).
    await q(client, `INSERT INTO inventory (org_id, product_id, warehouse_id, quantity, avg_cost) VALUES ($1, $2, $3, '10', '50')`, [orgId, productId, warehouseId]);

    // Day 1: the SALE is saved before the PURCHASE.
    const s1 = await saveSale('S1', 5, '2026-12-01');
    await savePurchase('P1', 10, 100, '2026-12-01');
    // Day 2: purchase then sale.
    await savePurchase('P2', 10, 200, '2026-12-02');
    const s2 = await saveSale('S2', 3, '2026-12-02');

    const preview = await caller.dailyPosting.preview({ fromDate: '2026-12-01', toDate: '2026-12-02' });
    const order = preview.documents.map((d: any) => (d.type === 'purchase' ? 'P' : 'S') + '@' + d.day.slice(8)).join(',');
const saleIds = preview.documents.filter((d: any) => d.type === 'sale').map((d: any) => d.id).join(',');
    assert(order === 'P@01,S@01,P@02,S@02' && saleIds === [s1, s2].join(','), `daily posting order should be P1,S1,P2,S2 (day, purchases first, save order), got ${order}`);
    pass(`preview order ${order} = P1,S1,P2,S2 (S1 was saved before P1)`);

    const run = await caller.dailyPosting.run({ fromDate: '2026-12-01', toDate: '2026-12-02' });
    assert(run.completed && run.postedCount === 4, `daily run should post 4 documents, got ${JSON.stringify(run)}`);

    // Day 1: P1 first -> (10 x 50 + 10 x 100) / 20 = 75, so S1 costs 75 (not 50).
    assert(near(await saleCost(s1), 75), `S1 should cost 75 after P1 was posted first, got ${await saleCost(s1)}`);
    // Day 2: posted 15 @ 75 + P2 10 @ 200 -> 125; S2 costs 125.
    assert(near(await saleCost(s2), 125), `S2 should cost 125, got ${await saleCost(s2)}`);
    const s = await stock();
    assert(near(s.avg, 125) && s.unposted === 0 && s.qty === 22, `final stock should be 22 (10 opening + 20 bought - 8 sold) @ 125 fully posted, got ${JSON.stringify(s)}`);
    pass('day 1: P1 then S1 -> S1 cost 75; day 2: P2 then S2 -> S2 cost 125; stock 22 @ 125');

    const again = await caller.dailyPosting.run({ fromDate: '2026-12-01', toDate: '2026-12-02' });
    assert(again.completed && again.postedCount === 0, 'a second run should find nothing to post');
    pass('second run posts nothing');

    // ── By type for a period: the whole period's purchases, then its sales ──
    // Day 3: a sale of 2. Day 4: a purchase of 10 @ 300. Posting 03..04 by type
    // (purchases first) posts P3 before S3, so S3 takes (22 x 125 + 10 x 300) / 32.
    const s3 = await saveSale('S3', 2, '2026-12-03');
    await savePurchase('P3', 10, 300, '2026-12-04');
    const byTypeInput = { fromDate: '2026-12-03', toDate: '2026-12-04', grouping: 'by_type' as const, typeOrder: ['purchase', 'sale'] as Array<'purchase' | 'sale'> };
    const typePreview = await caller.dailyPosting.preview(byTypeInput);
    const typeOrder = typePreview.documents.map((d: any) => d.type + '@' + d.day.slice(8)).join(',');
    assert(typeOrder === 'purchase@04,sale@03', `by_type order should be purchase@04,sale@03, got ${typeOrder}`);
    const typeRun = await caller.dailyPosting.run(byTypeInput);
    assert(typeRun.completed && typeRun.postedCount === 2, `by_type run should post 2, got ${JSON.stringify(typeRun)}`);
    const expectedS3 = (22 * 125 + 10 * 300) / 32;
    assert(near(await saleCost(s3), Number(expectedS3.toFixed(4))), `S3 should cost the period average ${expectedS3.toFixed(4)}, got ${await saleCost(s3)}`);
    pass(`by_type 03..04: P3 (day 4) posted before S3 (day 3); S3 cost ${expectedS3.toFixed(4)} (by_day would give 125)`);

    // A type left out of typeOrder is not posted.
    await saveSale('S4', 1, '2026-12-05');
    const onlyPurchases = await caller.dailyPosting.run({ fromDate: '2026-12-05', toDate: '2026-12-05', typeOrder: ['purchase'] });
    assert(onlyPurchases.completed && onlyPurchases.postedCount === 0, 'a run limited to purchases must not post the sale');
    pass('types left out of the order are not posted');

    // By day with the user's own order inside the day: sales before purchases.
    // Day 5 has S4 (saved first) and P5 (10 @ 500). Sales first -> S4 keeps the
    // average before P5 (179.6875), not the one after it.
    await savePurchase('P5', 10, 500, '2026-12-05');
    const salesFirst = { fromDate: '2026-12-05', toDate: '2026-12-05', grouping: 'by_day' as const, typeOrder: ['sale', 'purchase'] as Array<'sale' | 'purchase'> };
    const dayPreview = await caller.dailyPosting.preview(salesFirst);
    const dayOrder = dayPreview.documents.map((d: any) => d.type).join(',');
    assert(dayOrder === 'sale,purchase', `by_day with sales first should give sale,purchase, got ${dayOrder}`);
    const dayRun = await caller.dailyPosting.run(salesFirst);
    assert(dayRun.completed && dayRun.postedCount === 2, `sales-first day run should post 2, got ${JSON.stringify(dayRun)}`);
    const s4Id = (dayRun.posted as any[]).find((d) => d.type === 'sale').id;
    assert(near(await saleCost(s4Id), Number(expectedS3.toFixed(4))), `S4 should cost ${expectedS3.toFixed(4)} (before P5), got ${await saleCost(s4Id)}`);
    pass(`by_day, user order inside the day (sales first): S4 posted before P5, cost ${expectedS3.toFixed(4)}`);

    console.log('[daily-posting] PERIODIC POSTING ACCEPTANCE = PASS');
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
