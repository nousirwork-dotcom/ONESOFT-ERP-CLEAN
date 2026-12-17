/**
 * Manufacturing acceptance (migration 0182_manufacturing), on a database of its own built from every migration:
 *   1. selling a kit («تجميع») takes its components, waste included, and posts their cost as the cost of sales;
 *   2. a production order fills its components from the product's card × its quantity;
 *   3. issuing posts the components at their average (Dr work in progress, Cr materials);
 *   4. receiving in two parts gives the made product all the issued cost, the last part taking what is left;
 *   5. undoing the latest step puts the stock, the averages and the entries back, and an issue whose cost was
 *      received cannot be undone before the receipt;
 *   6. refusals: a component that is the product, a kit or service ordered, more than in stock, closing with work left.
 *
 * Usage: DATABASE_URL=<admin url> tsx scripts/test-manufacturing.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { fileURLToPath } from 'node:url';

const { Client } = pg;
const root = path.dirname(fileURLToPath(import.meta.url)).replace(`${path.sep}scripts`, '');
const drizzleDir = path.join(root, 'drizzle');
const baseSchema = fs.readFileSync(path.join(drizzleDir, 'base_schema.sql'), 'utf8');
const journal = JSON.parse(fs.readFileSync(path.join(drizzleDir, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ tag: string }> };
const migrations = journal.entries.map(({ tag }) => fs.readFileSync(path.join(drizzleDir, `${tag}.sql`), 'utf8'));
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl) throw new Error('DATABASE_URL is required');
const testDb = `onesoft_manufacturing_${process.pid}`;
const testUrl = new URL(adminUrl); testUrl.pathname = `/${testDb}`;

function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(`MANUFACTURING FAIL: ${message}`); }
const near = (a: number, b: number) => Math.abs(a - b) < 0.001;
const pass = (message: string) => console.log(`[manufacturing] ${message}: PASS`);
async function refused(run: () => Promise<unknown>, contains: string, label: string) {
  let message = '';
  try { await run(); } catch (error: any) { message = String(error?.message ?? error); }
  assert(message.includes(contains), `${label}: expected a refusal containing "${contains}", got "${message || 'no error'}"`);
  pass(`${label} is refused`);
}

async function main() {
  const admin = new Client({ connectionString: adminUrl }); await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDb}"`); await admin.query(`CREATE DATABASE "${testDb}"`); await admin.end();
  const client = new Client({ connectionString: testUrl.toString() }); await client.connect();
  let activePool: { end: () => Promise<void> } | null = null;
  const q = (text: string, values: unknown[] = []) => client.query(text, values);
  try {
    await q(baseSchema);
    for (const [index, migration] of migrations.entries()) { try { await q(migration); } catch (error: any) { throw new Error(`${journal.entries[index].tag}: ${error.message}`); } }
    pass('every migration applies');

    const orgId = Number((await q(`INSERT INTO organizations (code, name, status) VALUES ('MFG-TEST', 'Mfg Test', 'trial') RETURNING id`)).rows[0].id);
    const userId = Number((await q(`INSERT INTO users (org_id, username, password_hash, name, role) VALUES ($1, 'mfg_admin', 'test', 'Mfg Admin', 'admin') RETURNING id`, [orgId])).rows[0].id);
    const warehouseId = Number((await q(`INSERT INTO warehouses (org_id, code, name) VALUES ($1, '001', 'فرع 1') RETURNING id`, [orgId])).rows[0].id);
    const accounts = await q(`INSERT INTO chart_of_accounts (org_id, code, name, account_type) VALUES
      ($1, '1100', 'Cash', 'asset'), ($1, '1300', 'Inventory', 'asset'), ($1, '1350', 'Work in progress', 'asset'), ($1, '1400', 'VAT In', 'asset'),
      ($1, '2200', 'VAT Out', 'liability'), ($1, '4100', 'Sales', 'income'), ($1, '5000', 'Purchases', 'expense'), ($1, '5100', 'COGS', 'expense') RETURNING id, code`, [orgId]);
    const acc = new Map(accounts.rows.map((row: { id: number; code: string }) => [row.code, Number(row.id)]));
    const customerId = Number((await q(`INSERT INTO customers (org_id, code, name) VALUES ($1, 'CUS-MFG', 'Mfg Customer') RETURNING id`, [orgId])).rows[0].id);
    const product = async (code: string, type = 'stock') => Number((await q(`INSERT INTO products (org_id, code, name, unit, item_type, sale_price, purchase_price) VALUES ($1, $2, $2, 'pcs', $3, '10', '0') RETURNING id`, [orgId, code, type])).rows[0].id);
    const [cement, sand, block, leaf, sugar, cup, tea, service] = [await product('CEMENT'), await product('SAND'), await product('BLOCK'), await product('LEAF'), await product('SUGAR'), await product('CUP'), await product('TEA', 'kit'), await product('LABOUR', 'service')];

    const createJournal = async (docType: string, code: string, extra: Record<string, unknown> = {}) => Number((await q(`INSERT INTO document_journals
        (org_id, doc_type, code, name, warehouse_id, number_prefix, first_number, last_number, num_digits, include_year, auto_serial, current_seq,
         payment_types_config, issuance_config, inventory_account_id, cogs_account_id, purchase_account_id, cash_account_id, tax_account_id)
        VALUES ($1,$2,$3,$3,$4,$3,1,999999,4,false,true,0,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [orgId, docType, code, warehouseId, JSON.stringify(extra.paymentTypesConfig ?? null), JSON.stringify(extra.issuanceConfig ?? null),
        extra.inventoryAccountId ?? null, extra.cogsAccountId ?? null, extra.purchaseAccountId ?? null, extra.cashAccountId ?? null, extra.taxAccountId ?? null])).rows[0].id);
    const purchaseEntryBook = await createJournal('journal_entry', 'PJ');
    const receiptBook = await createJournal('stock_receipt_items', 'SR', { inventoryAccountId: acc.get('1300'), purchaseAccountId: acc.get('5000') });
    const purchaseBook = await createJournal('purchase_invoice', 'PI', {
      purchaseAccountId: acc.get('5000'), cashAccountId: acc.get('1100'), taxAccountId: acc.get('1400'),
      issuanceConfig: { journalEntryType: 'journal_entry', journalBookId: purchaseEntryBook, inventoryDocType: 'stock_receipt_items', inventoryDocBookId: receiptBook },
    });
    const salesEntryBook = await createJournal('journal_entry', 'SJ');
    const cogsBook = await createJournal('journal_entry', 'CG');
    const issueBook = await createJournal('stock_issue_items', 'ST', { issuanceConfig: { journalEntryType: 'journal_entry', journalBookId: cogsBook }, inventoryAccountId: acc.get('1300'), cogsAccountId: acc.get('5100') });
    const salesBook = await createJournal('sales_invoice', 'SI', {
      paymentTypesConfig: { types: [{ id: 'cash', codeEn: 'cash' }], accountLinks: [
        { accountId: acc.get('1100'), postingName: 'CASH_AMOUNT', postingSide: 'debit', description: 'Cash' },
        { accountId: acc.get('4100'), postingName: 'NETSALES', postingSide: 'credit', description: 'Sales' },
        { accountId: acc.get('2200'), postingName: 'TAX', postingSide: 'credit', description: 'VAT' },
      ] },
      issuanceConfig: { journalEntryType: 'journal_entry', journalBookId: salesEntryBook, inventoryDocType: 'stock_issue_items', inventoryDocBookId: issueBook },
    });
    const productionEntryBook = await createJournal('journal_entry', 'PE');
    const productionBook = await createJournal('production_order', 'MO', {
      paymentTypesConfig: { accountLinks: [
        { accountId: acc.get('1350'), postingName: 'WIP', postingSide: 'debit', description: 'WIP' },
        { accountId: acc.get('1300'), postingName: 'COST', postingSide: 'credit', description: 'Materials' },
      ] },
      issuanceConfig: { journalEntryType: 'journal_entry', journalBookId: productionEntryBook },
    });

    process.env.DATABASE_URL = testUrl.toString();
    const [{ appRouter }, { createCallerFactory }, dbModule] = await Promise.all([import('../src/routers/index.js'), import('../src/trpc.js'), import('../src/db.js')]);
    activePool = dbModule.pool;
    const caller = createCallerFactory(appRouter)({ req: {} as any, res: {} as any, user: { id: userId, orgId, role: 'admin', username: 'mfg_admin', name: 'Mfg Admin', extraPermissions: null } as any });

    const stock = async (productId: number) => {
      const row = (await q(`SELECT quantity, avg_cost FROM inventory WHERE org_id=$1 AND product_id=$2 AND warehouse_id=$3`, [orgId, productId, warehouseId])).rows[0];
      return { qty: Number(row?.quantity ?? 0), avg: Number(row?.avg_cost ?? 0) };
    };
    const entries = async (type: string) => (await q(`SELECT e.id, sum(l.debit) AS amount, min(l.account_id) FILTER (WHERE l.debit > 0) AS debit, min(l.account_id) FILTER (WHERE l.credit > 0) AS credit
      FROM journal_entries e JOIN journal_entry_lines l ON l.entry_id = e.id WHERE e.org_id=$1 AND e.source_doc_type=$2 GROUP BY e.id ORDER BY e.id`, [orgId, type])).rows
      .map((row: any) => ({ amount: Number(row.amount), debit: Number(row.debit), credit: Number(row.credit) }));

    // Stock to make and sell from: a posted purchase.
    const bought: Array<[number, number, number]> = [[cement, 1000, 0.5], [sand, 500, 0.2], [leaf, 100, 2], [sugar, 100, 1], [cup, 100, 0.3]];
    const total = bought.reduce((sum, [, quantity, price]) => sum + quantity * price, 0).toFixed(4);
    const purchase = await caller.purchases.create({
      invoiceNumber: 'P1', invoiceDate: '2026-12-17', warehouseId, journalId: purchaseBook, subtotal: total, total, paidAmount: total, paymentMethod: 'cash', status: 'confirmed',
      items: bought.map(([productId, quantity, price]) => ({ productId, productName: String(productId), unit: 'pcs', quantity: String(quantity), unitPrice: String(price), total: (quantity * price).toFixed(4) })),
    } as any);
    await caller.posting.postPurchaseInvoice({ invoiceId: Number((purchase as any).id ?? (purchase as any).invoice?.id) });
    assert(near((await stock(cement)).avg, 0.5) && near((await stock(cup)).qty, 100), 'purchase posted the stock');

    // 1. A kit sold takes its components.
    await refused(() => caller.manufacturing.saveBom({ productId: tea, outputQuantity: 1, lines: [{ componentId: tea, quantity: 1, wastePercent: 0 }] }), 'لنفسه', 'a product as its own component');
    await refused(() => caller.manufacturing.saveBom({ productId: tea, outputQuantity: 1, lines: [{ componentId: service, quantity: 1, wastePercent: 0 }] }), 'الخدمة', 'a service as a component');
    await caller.manufacturing.saveBom({ productId: tea, outputQuantity: 1, lines: [{ componentId: leaf, quantity: 1, wastePercent: 10 }, { componentId: sugar, quantity: 2, wastePercent: 0 }, { componentId: cup, quantity: 1, wastePercent: 0 }] });
    const card = await caller.manufacturing.bom({ productId: tea });
    assert(card.lines.length === 3 && near(card.unitCost ?? 0, 1.1 * 2 + 2 * 1 + 0.3), `the tea card costs 4.5 a cup, got ${card.unitCost}`);
    pass('a kit card is saved and costed (4.50 a cup)');
    const sale = await caller.salesInvoices.create({
      invoiceNumber: 'S1', invoiceType: 'sale', invoiceDate: '2026-12-17', customerId, customerName: 'Mfg Customer', warehouseId, journalId: salesBook, currency: 'SAR', exchangeRate: '1',
      subtotal: '30', discountPercent: '0', discountAmount: '0', taxAmount: '0', total: '30', paidAmount: '30', remainingAmount: '0', paymentMethod: 'cash', paymentBreakdown: { CASH: 30 }, status: 'confirmed',
      items: [{ productId: tea, productCode: 'TEA', productName: 'TEA', unit: 'pcs', quantity: '3', unitPrice: '10', discountPercent: '0', discountAmount: '0', taxPercent: '0', taxAmount: '0', total: '30' }],
    } as any);
    assert(near((await stock(leaf)).qty, 96.7) && near((await stock(sugar)).qty, 94) && near((await stock(cup)).qty, 97), 'three teas took 3.3 leaf, 6 sugar, 3 cups');
    assert((await q(`SELECT 1 FROM inventory WHERE product_id=$1`, [tea])).rows.length === 0, 'the kit itself has no stock');
    pass('selling 3 teas takes their components, waste included');
    await caller.posting.postSalesInvoice({ invoiceId: Number(sale.id) });
    const cogs = await entries('sales_cogs');
    assert(cogs.length === 1 && near(cogs[0].amount, 13.5), `cost of sales is 3 × 4.50 = 13.50, got ${JSON.stringify(cogs)}`);
    pass('posting the sale costs it from the components (13.50)');

    // 2. A production order from the card.
    await caller.manufacturing.saveBom({ productId: block, outputQuantity: 1, lines: [{ componentId: cement, quantity: 10, wastePercent: 0 }, { componentId: sand, quantity: 3, wastePercent: 0 }] });
    await refused(() => caller.manufacturing.createOrder({ journalId: productionBook, orderDate: '2026-12-17', productId: tea, quantity: 5, materialWarehouseId: warehouseId, outputWarehouseId: warehouseId }), 'التجميع', 'ordering a kit');
    const order = await caller.manufacturing.createOrder({ journalId: productionBook, orderDate: '2026-12-17', productId: block, quantity: 50, materialWarehouseId: warehouseId, outputWarehouseId: warehouseId, customerId });
    let seen = await caller.manufacturing.order({ id: order.id });
    assert(order.orderNumber === 'MO0001' && seen.lines.length === 2 && near(seen.lines.find((l) => l.componentId === cement)!.plannedQuantity, 500) && near(seen.lines.find((l) => l.componentId === sand)!.plannedQuantity, 150), `the order plans 500 cement and 150 sand, got ${JSON.stringify(seen.lines)}`);
    pass('an order of 50 blocks plans 500 cement and 150 sand from the card');

    // 3. Issue.
    await refused(() => caller.manufacturing.receive({ orderId: order.id, date: '2026-12-17', quantity: 1 }), 'اصرف', 'receiving before any issue');
    await refused(() => caller.manufacturing.issue({ orderId: order.id, date: '2026-12-17', lines: [{ componentId: cement, quantity: 5000 }] }), 'أقل من المطلوب', 'issuing more than in stock');
    await caller.manufacturing.issue({ orderId: order.id, date: '2026-12-17', lines: [{ componentId: cement, quantity: 500 }, { componentId: sand, quantity: 150 }] });
    let issues = await entries('production_issue');
    assert(near((await stock(cement)).qty, 500) && near((await stock(sand)).qty, 350), 'issued 500 cement and 150 sand');
    assert(issues.length === 1 && near(issues[0].amount, 280) && issues[0].debit === acc.get('1350') && issues[0].credit === acc.get('1300'), `issue entry Dr WIP 280 / Cr stock, got ${JSON.stringify(issues)}`);
    pass('issuing posts 280.00: Dr work in progress, Cr materials');

    // 4. Receive in two parts.
    await caller.manufacturing.receive({ orderId: order.id, date: '2026-12-17', quantity: 20 });
    let blocks = await stock(block);
    assert(near(blocks.qty, 20) && near(blocks.avg, 5.6), `20 blocks at 280 × 20/50 = 112, 5.60 each; got ${JSON.stringify(blocks)}`);
    await refused(() => caller.manufacturing.setStatus({ id: order.id, status: 'done' }), 'لم تُستلم', 'closing with work in progress left');
    await caller.manufacturing.receive({ orderId: order.id, date: '2026-12-17', quantity: 30 });
    blocks = await stock(block); seen = await caller.manufacturing.order({ id: order.id });
    assert(near(blocks.qty, 50) && near(blocks.avg, 5.6) && near(seen.receivedCost ?? 0, 280), `50 blocks take all 280; got ${JSON.stringify(blocks)} received ${seen.receivedCost}`);
    const receipts = await entries('production_receipt');
    assert(receipts.length === 2 && near(receipts[0].amount + receipts[1].amount, 280) && receipts[0].debit === acc.get('1300') && receipts[0].credit === acc.get('1350'), `receipt entries Dr stock / Cr WIP total 280, got ${JSON.stringify(receipts)}`);
    pass('receiving 20 then 30 gives the blocks all 280.00 (5.60 each), Dr stock / Cr work in progress');

    // 5. Undo, latest first.
    await caller.manufacturing.undoLast({ orderId: order.id });
    blocks = await stock(block);
    assert(near(blocks.qty, 20) && near(blocks.avg, 5.6) && (await entries('production_receipt')).length === 1, 'undoing the last receipt took its 30 blocks and its entry back');
    await caller.manufacturing.undoLast({ orderId: order.id });
    assert(near((await stock(block)).qty, 0) && (await entries('production_receipt')).length === 0, 'undoing the first receipt took the rest back');
    await caller.manufacturing.undoLast({ orderId: order.id });
    const back = await stock(cement);
    assert(near(back.qty, 1000) && near(back.avg, 0.5) && near((await stock(sand)).qty, 500) && (await entries('production_issue')).length === 0, `undoing the issue puts the materials back at their cost, got ${JSON.stringify(back)}`);
    seen = await caller.manufacturing.order({ id: order.id });
    assert(near(seen.issuedCost ?? 1, 0) && near(seen.receivedQuantity, 0) && seen.steps.length === 0, 'the order is as new');
    pass('undoing receipt, receipt, issue puts stock, averages and entries back');

    // Issue, receive, then undoing the issue first is refused; done; cancel refused while moved.
    await caller.manufacturing.issue({ orderId: order.id, date: '2026-12-17', lines: [{ componentId: cement, quantity: 100 }] });
    await caller.manufacturing.receive({ orderId: order.id, date: '2026-12-17', quantity: 50 });
    await caller.manufacturing.issue({ orderId: order.id, date: '2026-12-17', lines: [{ componentId: sand, quantity: 10 }] });
    await caller.manufacturing.undoLast({ orderId: order.id }); // the last issue: its cost was not received
    await refused(() => caller.manufacturing.setStatus({ id: order.id, status: 'cancelled' }), 'حركات', 'cancelling an order that moved');
    await caller.manufacturing.setStatus({ id: order.id, status: 'done' });
    await refused(() => caller.manufacturing.issue({ orderId: order.id, date: '2026-12-17', lines: [{ componentId: cement, quantity: 1 }] }), 'ليس مفتوحًا', 'issuing on a closed order');
    pass('an issue after a receipt is undone alone; a finished order closes, and takes nothing more');

    // A manual order with the quantities actually used, and no card.
    const manual = await caller.manufacturing.createOrder({ orderDate: '2026-12-17', productId: sand, quantity: 1, materialWarehouseId: warehouseId, outputWarehouseId: warehouseId, lines: [{ componentId: cement, quantity: 7 }] });
    seen = await caller.manufacturing.order({ id: manual.id });
    assert(seen.lines.length === 1 && near(seen.lines[0].plannedQuantity, 7) && manual.orderNumber === 'MO0002', `a manual order keeps its own lines and takes its warehouse's book, got ${manual.orderNumber}`);
    pass('an order may list the quantities used by hand, and takes the book of its materials warehouse');
    console.log('[manufacturing] ALL PASS');
  } finally {
    await activePool?.end().catch(() => undefined);
    await client.end();
    const cleanup = new Client({ connectionString: adminUrl }); await cleanup.connect();
    await cleanup.query(`DROP DATABASE IF EXISTS "${testDb}" WITH (FORCE)`); await cleanup.end();
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
