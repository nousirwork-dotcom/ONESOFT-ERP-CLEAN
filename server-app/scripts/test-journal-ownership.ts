/**
 * Branch journal ownership acceptance (migrations 0101_branch_journal_ownership and 0163_sync_sites).
 *
 * Proves, through the real tRPC caller as an ADMIN user and through raw SQL:
 *   1. the center cannot save into a branch-owned journal (API and SQL),
 *   2. the center keeps full use of its own journals,
 *   3. the sync service (onesoft.sync_applying = on) may write the branch's rows,
 *   4. a branch can save in its own journals but never post (posting is central),
 *   5. a branch cannot write into a center journal,
 *   6. a standalone database is never restricted.
 *
 * Usage: DATABASE_URL=<admin url> pnpm test:journal-ownership
 */
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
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
const testDb = `onesoft_journal_owner_${process.pid}`;
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const testUrl = new URL(adminUrl);
testUrl.pathname = `/${testDb}`;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`JOURNAL OWNERSHIP FAIL: ${message}`);
}

function pass(message: string) {
  console.log(`[journal-ownership] ${message}: PASS`);
}

async function q(client: pg.Client, text: string, values: unknown[] = []) {
  return client.query(text, values);
}

async function expectRefused(action: () => Promise<unknown>, label: string): Promise<string> {
  try {
    await action();
  } catch (error: any) {
    const message = String(error?.message ?? error);
    return message;
  }
  throw new Error(`JOURNAL OWNERSHIP FAIL: ${label} was allowed`);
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

    // ── fixture: branch warehouse "فرع 1" and a center warehouse ─────────────
    const org = await q(client, `INSERT INTO organizations (code, name, status) VALUES ('OWN-TEST', 'Ownership Test', 'trial') RETURNING id`);
    const orgId = Number(org.rows[0].id);
    const user = await q(client, `INSERT INTO users (org_id, username, password_hash, name, role) VALUES ($1, 'own_admin', 'test', 'Ownership Admin', 'admin') RETURNING id`, [orgId]);
    const userId = Number(user.rows[0].id);
    const branchWh = Number((await q(client, `INSERT INTO warehouses (org_id, code, name) VALUES ($1, '001', 'فرع 1') RETURNING id`, [orgId])).rows[0].id);
    const centerWh = Number((await q(client, `INSERT INTO warehouses (org_id, code, name) VALUES ($1, '900', 'المركز') RETURNING id`, [orgId])).rows[0].id);
    const accounts = await q(client, `INSERT INTO chart_of_accounts (org_id, code, name, account_type) VALUES
      ($1, '1100', 'Cash', 'asset'), ($1, '4100', 'Sales', 'income'),
      ($1, '2200', 'VAT', 'liability'), ($1, '5100', 'COGS', 'expense'),
      ($1, '1300', 'Inventory', 'asset') RETURNING id, code`, [orgId]);
    const byCode = new Map(accounts.rows.map((row: { id: number; code: string }) => [row.code, Number(row.id)]));
    const customerId = Number((await q(client, `INSERT INTO customers (org_id, code, name) VALUES ($1, 'CUS-OWN', 'Ownership Customer') RETURNING id`, [orgId])).rows[0].id);
    const productId = Number((await q(client, `INSERT INTO products (org_id, code, name, unit, item_type, sale_price, purchase_price) VALUES ($1, 'SKU-OWN', 'Ownership Item', 'pcs', 'stock', '100', '60') RETURNING id`, [orgId])).rows[0].id);
    for (const wh of [branchWh, centerWh]) {
      await q(client, `INSERT INTO inventory (org_id, product_id, warehouse_id, quantity, avg_cost) VALUES ($1, $2, $3, '10', '60')`, [orgId, productId, wh]);
    }

    const createJournal = async (warehouseId: number, docType: string, code: string, name: string, extra: Record<string, unknown> = {}) => {
      const result = await q(client, `INSERT INTO document_journals
        (org_id, doc_type, code, name, warehouse_id, number_prefix, first_number, last_number, num_digits, include_year,
         auto_serial, current_seq, payment_types_config, issuance_config, inventory_account_id, cogs_account_id)
        VALUES ($1,$2,$3,$4,$5,$6,1,999999,4,false,true,0,$7,$8,$9,$10) RETURNING id`,
        [orgId, docType, code, name, warehouseId, code, JSON.stringify(extra.paymentTypesConfig ?? null),
          JSON.stringify(extra.issuanceConfig ?? null), extra.inventoryAccountId ?? null, extra.cogsAccountId ?? null]);
      return Number(result.rows[0].id);
    };
    const paymentTypesConfig = { types: [{ id: 'cash', codeEn: 'cash' }], accountLinks: [
      { accountId: byCode.get('1100'), postingName: 'CASH_AMOUNT', postingSide: 'debit', description: 'Cash' },
      { accountId: byCode.get('4100'), postingName: 'NETSALES', postingSide: 'credit', description: 'Sales' },
      { accountId: byCode.get('2200'), postingName: 'TAX', postingSide: 'credit', description: 'VAT' },
    ] };
    // A complete, separately owned set of sales/posting journals per warehouse.
    const journalSet = async (warehouseId: number, suffix: string) => {
      const source = await createJournal(warehouseId, 'sales_invoice', `SI-${suffix}`, `فاتورة مبيعات ${suffix}`, { paymentTypesConfig });
      const salesTarget = await createJournal(warehouseId, 'journal_entry', `SJ-${suffix}`, `قيد نظامي ${suffix}`);
      const cogsTarget = await createJournal(warehouseId, 'journal_entry', `CG-${suffix}`, `قيد تكلفة ${suffix}`);
      const stockIssue = await createJournal(warehouseId, 'stock_issue_items', `ST-${suffix}`, `صرف نظام ${suffix}`, {
        issuanceConfig: { journalEntryType: 'journal_entry', journalBookId: cogsTarget },
        inventoryAccountId: byCode.get('1300'), cogsAccountId: byCode.get('5100'),
      });
      await q(client, `UPDATE document_journals SET issuance_config = $1 WHERE id = $2`, [
        JSON.stringify({ journalEntryType: 'journal_entry', journalBookId: salesTarget, inventoryDocType: 'stock_issue_items', inventoryDocBookId: stockIssue }),
        source,
      ]);
      return source;
    };
    const branchJournal = await journalSet(branchWh, 'B1');
    const centerJournal = await journalSet(centerWh, 'HQ');

    process.env.DATABASE_URL = testUrl.toString();
    const [{ appRouter }, { createCallerFactory }, dbModule] = await Promise.all([
      import('../src/routers/index.js'),
      import('../src/trpc.js'),
      import('../src/db.js'),
    ]);
    activePool = dbModule.pool;
    const caller = createCallerFactory(appRouter)({ req: {} as any, res: {} as any, user: {
      id: userId, orgId, role: 'admin', username: 'own_admin', name: 'Ownership Admin',
      extraPermissions: null,
    } as any });
    const invoice = (journalId: number, warehouseId: number, number: string) => ({
      invoiceNumber: number, invoiceType: 'sale' as const, invoiceDate: '2026-12-06',
      customerId, customerName: 'Ownership Customer', warehouseId, journalId,
      currency: 'SAR', exchangeRate: '1', subtotal: '100', discountPercent: '0',
      discountAmount: '0', taxAmount: '15', total: '115', paidAmount: '115',
      remainingAmount: '0', paymentMethod: 'cash' as const, paymentBreakdown: { CASH: 115 },
      status: 'confirmed' as const, items: [{ productId, productCode: 'SKU-OWN', productName: 'Ownership Item',
        unit: 'pcs', quantity: '1', unitPrice: '100', discountPercent: '0', discountAmount: '0',
        taxPercent: '15', taxAmount: '15', total: '115' }],
    });

    // ── 6. standalone: no restriction (also the default for every customer) ──
    const standalone = await caller.salesInvoices.create(invoice(branchJournal, branchWh, 'STANDALONE'));
    await caller.posting.postSalesInvoice({ invoiceId: Number(standalone.id) });
    pass('standalone database can save and post in any journal');

    // ── center role, branch warehouse registered to a branch server ──────────
    const branchNode = randomUUID();
    await q(client, `UPDATE sync_node SET role = 'center' WHERE id = 1`);
    await q(client, `INSERT INTO sync_sites (id, code, name, node_id) VALUES (1, 'B01', 'فرع 1', $1)`, [branchNode]);
    await q(client, `UPDATE warehouses SET site_id = 1 WHERE id = $1`, [branchWh]);

    // 1. center refused in a branch journal — admin user, through the API
    const apiMessage = await expectRefused(
      () => caller.salesInvoices.create(invoice(branchJournal, branchWh, 'CENTER-IN-BRANCH')),
      'center admin saving into a branch journal',
    );
    assert(apiMessage.includes('تابع لموقع') && apiMessage.includes('فرع 1'), `API refusal message is not the ownership message: ${apiMessage}`);
    pass(`center admin refused in branch journal via API ("${apiMessage.slice(0, 60)}…")`);

    // 1b. … through raw SQL, and editing/deleting the earlier invoice
    const sqlError = await expectRefused(
      () => q(client, `INSERT INTO sales_invoices (org_id, invoice_number, journal_id, warehouse_id) VALUES ($1, 'RAW-SQL', $2, $3)`, [orgId, branchJournal, branchWh]),
      'raw SQL insert into a branch journal',
    );
    assert(sqlError.includes('تابع لموقع'), `raw SQL refusal message unexpected: ${sqlError}`);
    await expectRefused(() => q(client, `UPDATE sales_invoices SET notes = 'x' WHERE id = $1`, [standalone.id]), 'raw SQL update in a branch journal');
    await expectRefused(() => caller.salesInvoices.delete({ id: Number(standalone.id) }), 'center deleting a branch invoice');
    pass('center refused in branch journal via raw SQL insert, update and delete');

    // 1c. … but the center posts and unposts the branch's documents
    await caller.posting.unpostSalesInvoice({ invoiceId: Number(standalone.id), reason: 'center unpost' });
    await caller.posting.postSalesInvoice({ invoiceId: Number(standalone.id) });
    pass('center can unpost and post a branch invoice (posting is central)');

    // 2. center keeps full use of its own journals
    const centerDoc = await caller.salesInvoices.create(invoice(centerJournal, centerWh, 'CENTER-OWN'));
    await caller.posting.postSalesInvoice({ invoiceId: Number(centerDoc.id) });
    pass('center can save and post in its own journals');

    // 2b. a book of its own site: a center book named for the branch's site is the branch's
    await q(client, `UPDATE document_journals SET site_id = 1 WHERE id = $1`, [centerJournal]);
    await expectRefused(() => caller.salesInvoices.create(invoice(centerJournal, centerWh, 'BOOK-SITE')), 'center saving in a book of a branch site');
    await q(client, `UPDATE document_journals SET site_id = NULL WHERE id = $1`, [centerJournal]);
    pass('a book named for a branch site is the branch\'s, whatever its warehouse');

    // 2c. a site no branch database is registered on yet: the head office still manages its books
    await q(client, `INSERT INTO sync_sites (id, code, name) VALUES (2, 'B02', 'فرع 2')`);
    await q(client, `UPDATE warehouses SET site_id = 2 WHERE id = $1`, [centerWh]);
    const unregistered = await caller.salesInvoices.create(invoice(centerJournal, centerWh, 'UNREGISTERED-SITE'));
    assert(unregistered.id, 'the head office could not save in a site with no registered database');
    await q(client, `UPDATE warehouses SET site_id = NULL WHERE id = $1`, [centerWh]);
    pass('a site with no registered branch database stays with the head office');

    // 3. the sync service may write the branch's rows on the center
    await q(client, 'BEGIN');
    await q(client, `SELECT set_config('onesoft.sync_applying', 'on', true)`);
    await q(client, `INSERT INTO sales_invoices (org_id, invoice_number, journal_id, warehouse_id) VALUES ($1, 'FROM-BRANCH', $2, $3)`, [orgId, branchJournal, branchWh]);
    await q(client, 'COMMIT');
    pass('sync service may apply branch documents on the center');

    // ── branch role: this database is the branch server for "فرع 1" ─────────
    const selfNode = (await q(client, `SELECT node_id FROM sync_node WHERE id = 1`)).rows[0].node_id;
    await q(client, `UPDATE sync_sites SET node_id = $1 WHERE id = 1`, [selfNode]);
    await q(client, `UPDATE sync_node SET role = 'branch', site_id = 1 WHERE id = 1`);

    // 4. branch saves in its own journals, but never posts
    const branchDoc = await caller.salesInvoices.create(invoice(branchJournal, branchWh, 'BRANCH-OWN'));
    await q(client, `UPDATE sales_invoices SET notes = 'branch edit' WHERE id = $1`, [branchDoc.id]);
    pass('branch can save and edit in its own journals');
    const postMessage = await expectRefused(
      () => caller.posting.postSalesInvoice({ invoiceId: Number(branchDoc.id) }),
      'branch posting its own invoice',
    );
    assert(postMessage.includes('المركز الرئيسي فقط'), `branch posting refusal message unexpected: ${postMessage}`);
    const postedOnBranch = await q(client, `SELECT is_posted FROM sales_invoices WHERE id = $1`, [branchDoc.id]);
    assert(postedOnBranch.rows[0].is_posted === false, 'a refused branch posting left the invoice posted');
    pass('branch refused to post ("الترحيل … في المركز فقط")');

    // 5. branch refused in a center journal
    const branchMessage = await expectRefused(
      () => caller.salesInvoices.create(invoice(centerJournal, centerWh, 'BRANCH-IN-CENTER')),
      'branch saving into a center journal',
    );
    assert(branchMessage.includes('المركز'), `branch refusal message should name the center: ${branchMessage}`);
    pass('branch refused in a center journal');

    // 5b. a branch never moves a book or a warehouse to another site
    await expectRefused(() => q(client, `UPDATE warehouses SET site_id = NULL WHERE id = $1`, [branchWh]), 'branch moving its warehouse to the head office');
    await expectRefused(() => q(client, `UPDATE document_journals SET site_id = 0 WHERE id = $1`, [branchJournal]), 'branch moving its book to the head office');
    await expectRefused(() => caller.sync.setWarehouseSite({ warehouseId: branchWh, siteId: 0 }), 'branch setting a warehouse site through the API');
    pass('branch cannot change sites');

    // 7. back on the center: the branch's saved invoice is posted centrally,
    //    while its content stays read-only for the center
    await q(client, `UPDATE sync_node SET role = 'center', site_id = 0 WHERE id = 1`);
    await q(client, `UPDATE sync_sites SET node_id = $1 WHERE id = 1`, [branchNode]);
    await caller.posting.postSalesInvoice({ invoiceId: Number(branchDoc.id) });
    const centralPost = await q(client, `SELECT is_posted, posted_journal_entry_id FROM sales_invoices WHERE id = $1`, [branchDoc.id]);
    assert(centralPost.rows[0].is_posted === true && centralPost.rows[0].posted_journal_entry_id, 'center did not post the branch invoice');
    await expectRefused(() => q(client, `UPDATE sales_invoices SET notes = 'center edit' WHERE id = $1`, [branchDoc.id]), 'center editing a posted branch invoice');
    pass('center posts the branch invoice; its content stays read-only at the center');

    console.log('[journal-ownership] JOURNAL OWNERSHIP ACCEPTANCE = PASS');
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
