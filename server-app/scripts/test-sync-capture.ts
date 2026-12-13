/**
 * Sync foundation acceptance (migration 0100_sync_foundation).
 *
 * Runs the real sales save / post / unpost path through the tRPC caller on an
 * isolated database and proves that:
 *   1. a standalone database records nothing in sync_outbox (no behaviour change),
 *   2. on a branch node every row the cycle writes is recorded once, with the
 *      row's own global_id, grouped by the transaction that wrote it,
 *   3. Unpost deletions are recorded as DELETE changes,
 *   4. changes applied by the sync service (onesoft.sync_applying = on) are not
 *      echoed back into the outbox,
 *   5. every synced table has a unique, non-null global_id.
 *
 * Usage: DATABASE_URL=<admin url> pnpm test:sync-capture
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
const testDb = `onesoft_sync_capture_${process.pid}`;
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const testUrl = new URL(adminUrl);
testUrl.pathname = `/${testDb}`;

const SYNCED_TABLES = [
  'sales_invoices',
  'sales_invoice_items',
  'sales_invoice_payments',
  'purchase_invoices',
  'purchase_invoice_items',
  'document_relations',
  'stock_vouchers',
  'stock_voucher_items',
  'journal_entries',
  'journal_entry_lines',
  'pending_account_movements',
  'pending_stock_movements',
  'unpost_audit',
] as const;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`SYNC CAPTURE FAIL: ${message}`);
}

function pass(message: string) {
  console.log(`[sync-capture] ${message}: PASS`);
}

async function q(client: pg.Client, text: string, values: unknown[] = []) {
  return client.query(text, values);
}

async function outboxSince(client: pg.Client, afterId: number) {
  const result = await q(client, `SELECT id, table_name, global_id, operation, row_data, tx_id
    FROM sync_outbox WHERE id > $1 ORDER BY id`, [afterId]);
  return result.rows as Array<{
    id: string; table_name: string; global_id: string; operation: string;
    row_data: Record<string, unknown>; tx_id: string;
  }>;
}

async function lastOutboxId(client: pg.Client): Promise<number> {
  const result = await q(client, `SELECT COALESCE(MAX(id), 0)::bigint AS id FROM sync_outbox`);
  return Number(result.rows[0].id);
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

    // ── fixture: the same minimal sales setup as test-sales-flow.ts ──────────
    const org = await q(client, `INSERT INTO organizations (code, name, status) VALUES ('SYNC-TEST', 'Sync Test', 'trial') RETURNING id`);
    const orgId = Number(org.rows[0].id);
    const user = await q(client, `INSERT INTO users (org_id, username, password_hash, name, role) VALUES ($1, 'sync_admin', 'test', 'Sync Admin', 'admin') RETURNING id`, [orgId]);
    const userId = Number(user.rows[0].id);
    const warehouse = await q(client, `INSERT INTO warehouses (org_id, code, name) VALUES ($1, 'WH-SYNC', 'Sync Warehouse') RETURNING id`, [orgId]);
    const warehouseId = Number(warehouse.rows[0].id);
    const accounts = await q(client, `INSERT INTO chart_of_accounts (org_id, code, name, account_type) VALUES
      ($1, '1100', 'Cash', 'asset'), ($1, '4100', 'Sales', 'income'),
      ($1, '2200', 'VAT', 'liability'), ($1, '5100', 'COGS', 'expense'),
      ($1, '1300', 'Inventory', 'asset') RETURNING id, code`, [orgId]);
    const byCode = new Map(accounts.rows.map((row: { id: number; code: string }) => [row.code, Number(row.id)]));
    const customer = await q(client, `INSERT INTO customers (org_id, code, name) VALUES ($1, 'CUS-SYNC', 'Sync Customer') RETURNING id`, [orgId]);
    const customerId = Number(customer.rows[0].id);
    const product = await q(client, `INSERT INTO products (org_id, code, name, unit, item_type, sale_price, purchase_price) VALUES ($1, 'SKU-SYNC', 'Sync Item', 'pcs', 'stock', '100', '60') RETURNING id`, [orgId]);
    const productId = Number(product.rows[0].id);
    await q(client, `INSERT INTO inventory (org_id, product_id, warehouse_id, quantity, avg_cost) VALUES ($1, $2, $3, '10', '60')`, [orgId, productId, warehouseId]);

    const createJournal = async (docType: string, code: string, name: string, extra: Record<string, unknown> = {}) => {
      const result = await q(client, `INSERT INTO document_journals
        (org_id, doc_type, code, name, warehouse_id, number_prefix, first_number, last_number, num_digits, include_year,
         auto_serial, current_seq, payment_types_config, issuance_config, inventory_account_id, cogs_account_id)
        VALUES ($1,$2,$3,$4,$5,$6,1,999999,4,false,true,0,$7,$8,$9,$10) RETURNING id`,
        [orgId, docType, code, name, warehouseId, code, JSON.stringify(extra.paymentTypesConfig ?? null),
          JSON.stringify(extra.issuanceConfig ?? null), extra.inventoryAccountId ?? null, extra.cogsAccountId ?? null]);
      return Number(result.rows[0].id);
    };
    const salesSource = await createJournal('sales_invoice', 'SI-SYNC', 'Sales Invoice Sync', {
      paymentTypesConfig: { types: [{ id: 'cash', codeEn: 'cash' }], accountLinks: [
        { accountId: byCode.get('1100'), postingName: 'CASH_AMOUNT', postingSide: 'debit', description: 'Cash' },
        { accountId: byCode.get('4100'), postingName: 'NETSALES', postingSide: 'credit', description: 'Sales' },
        { accountId: byCode.get('2200'), postingName: 'TAX', postingSide: 'credit', description: 'VAT' },
      ] },
    });
    const salesTarget = await createJournal('journal_entry', 'SJ-SYNC', 'Sales Target Sync');
    const cogsTarget = await createJournal('journal_entry', 'CG-SYNC', 'COGS Target Sync');
    const stockIssue = await createJournal('stock_issue_items', 'ST-SYNC', 'Stock Issue Sync', {
      issuanceConfig: { journalEntryType: 'journal_entry', journalBookId: cogsTarget },
      inventoryAccountId: byCode.get('1300'), cogsAccountId: byCode.get('5100'),
    });
    await q(client, `UPDATE document_journals SET issuance_config = $1 WHERE id = $2`, [
      JSON.stringify({ journalEntryType: 'journal_entry', journalBookId: salesTarget, inventoryDocType: 'stock_issue_items', inventoryDocBookId: stockIssue }),
      salesSource,
    ]);

    process.env.DATABASE_URL = testUrl.toString();
    const [{ appRouter }, { createCallerFactory }, dbModule] = await Promise.all([
      import('../src/routers/index.js'),
      import('../src/trpc.js'),
      import('../src/db.js'),
    ]);
    activePool = dbModule.pool;
    const caller = createCallerFactory(appRouter)({ req: {} as any, res: {} as any, user: {
      id: userId, orgId, role: 'admin', username: 'sync_admin', name: 'Sync Admin',
      extraPermissions: null,
    } as any });

    const input = {
      invoiceNumber: 'IGNORED', invoiceType: 'sale' as const, invoiceDate: '2026-12-06',
      customerId, customerName: 'Sync Customer', warehouseId, journalId: salesSource,
      currency: 'SAR', exchangeRate: '1', subtotal: '100', discountPercent: '0',
      discountAmount: '0', taxAmount: '15', total: '115', paidAmount: '115',
      remainingAmount: '0', paymentMethod: 'cash' as const, paymentBreakdown: { CASH: 115 },
      status: 'confirmed' as const, items: [{ productId, productCode: 'SKU-SYNC', productName: 'Sync Item',
        unit: 'pcs', quantity: '1', unitPrice: '100', discountPercent: '0', discountAmount: '0',
        taxPercent: '15', taxAmount: '15', total: '115' }],
    };

    // ── 1. standalone node: nothing recorded ─────────────────────────────────
    const node = await q(client, `SELECT role, node_id FROM sync_node WHERE id = 1`);
    assert(node.rows[0]?.role === 'standalone', `new database should be standalone, got ${node.rows[0]?.role}`);
    const standaloneInvoice = await caller.salesInvoices.create({ ...input, invoiceNumber: 'STANDALONE' });
    await caller.posting.postSalesInvoice({ invoiceId: Number(standaloneInvoice.id) });
    assert((await lastOutboxId(client)) === 0, 'standalone save/post wrote to sync_outbox');
    pass('standalone save + post records nothing');

    // ── 2. branch node: save + post recorded completely ──────────────────────
    // This database is the branch of site 1, which its warehouse belongs to, so it may
    // write in that warehouse's journals (migrations 0101 and 0163).
    await q(client, `INSERT INTO sync_sites (id, code, name, node_id) SELECT 1, 'B01', 'Sync Warehouse', node_id FROM sync_node WHERE id = 1`);
    await q(client, `UPDATE warehouses SET site_id = 1 WHERE id = $1`, [warehouseId]);
    await q(client, `UPDATE sync_node SET role = 'branch', site_id = 1 WHERE id = 1`);
    const beforeSave = await lastOutboxId(client);
    const saved = await caller.salesInvoices.create({ ...input, invoiceNumber: 'BRANCH-1' });
    const invoiceId = Number(saved.id);
    const saveChanges = await outboxSince(client, beforeSave);
    const saveTables = new Set(saveChanges.map((c) => c.table_name));
    for (const table of ['sales_invoices', 'sales_invoice_items', 'sales_invoice_payments', 'pending_account_movements']) {
      assert(saveChanges.some((c) => c.table_name === table && c.operation === 'INSERT'), `save did not record INSERT on ${table} (recorded: ${[...saveTables].join(', ')})`);
    }
    assert(new Set(saveChanges.map((c) => c.tx_id)).size === 1, 'save changes span more than one transaction');
    pass(`save recorded in one transaction (${saveChanges.length} changes: ${[...saveTables].sort().join(', ')})`);

    // Branches save, the center posts (decision 2026-12-06): post and unpost
    // are exercised with this database acting as the center, the warehouse
    // still owned by a branch. The center records them for the branch.
    // The branch hands the invoice over (0164); the handover itself is a recorded change.
    const beforeHandover = await lastOutboxId(client);
    await caller.sync.transferToHeadOffice({ table: 'sale', ids: [invoiceId] });
    assert((await outboxSince(client, beforeHandover)).some((c) => c.table_name === 'sales_invoices' && c.operation === 'UPDATE' && Number(c.row_data.owner_site_id) === 0), 'the handover was not recorded for the head office');
    pass('the handover to the head office is recorded');
    await q(client, `UPDATE sync_node SET role = 'center', site_id = 0 WHERE id = 1`);
    await q(client, `UPDATE sync_sites SET node_id = gen_random_uuid() WHERE id = 1`);
    const beforePost = await lastOutboxId(client);
    const posted = await caller.posting.postSalesInvoice({ invoiceId });
    const postChanges = await outboxSince(client, beforePost);
    const postTables = new Set(postChanges.map((c) => c.table_name));
    for (const table of ['journal_entries', 'journal_entry_lines', 'stock_vouchers', 'stock_voucher_items', 'document_relations']) {
      assert(postChanges.some((c) => c.table_name === table && c.operation === 'INSERT'), `post did not record INSERT on ${table} (recorded: ${[...postTables].join(', ')})`);
    }
    assert(postChanges.some((c) => c.table_name === 'sales_invoices' && c.operation === 'UPDATE'), 'post did not record the invoice status UPDATE');
    assert(new Set(postChanges.map((c) => c.tx_id)).size === 1, 'post changes span more than one transaction');
    pass(`post recorded in one transaction (${postChanges.length} changes: ${[...postTables].sort().join(', ')})`);

    // Every recorded change carries the row's own global_id and full row image.
    // Master data (0166: the book's counter, for one) has no global id; documents always do.
    for (const change of [...saveChanges, ...postChanges].filter((c) => c.table_name !== 'document_journals')) {
      assert(change.global_id && change.row_data.global_id === change.global_id, `outbox ${change.id} global_id mismatch on ${change.table_name}`);
      if (change.operation !== 'DELETE') {
        const live = await q(client, `SELECT global_id FROM ${quote(change.table_name)} WHERE id = $1`, [change.row_data.id]);
        if (live.rowCount) assert(live.rows[0].global_id === change.global_id, `live ${change.table_name} ${String(change.row_data.id)} has another global_id`);
      }
    }
    const invoiceRow = await q(client, `SELECT global_id, posted_journal_entry_id FROM sales_invoices WHERE id = $1`, [invoiceId]);
    assert(Number(invoiceRow.rows[0].posted_journal_entry_id) === Number(posted.journalEntryId), 'posted journal entry not linked');
    pass('every change carries the row global_id');

    // ── 3. unpost deletions recorded ─────────────────────────────────────────
    const beforeUnpost = await lastOutboxId(client);
    await caller.posting.unpostSalesInvoice({ invoiceId, reason: 'sync capture test' });
    const unpostChanges = await outboxSince(client, beforeUnpost);
    assert(unpostChanges.some((c) => c.table_name === 'journal_entries' && c.operation === 'DELETE'), 'unpost did not record journal entry DELETE');
    assert(unpostChanges.some((c) => c.table_name === 'stock_vouchers' && c.operation === 'DELETE'), 'unpost did not record stock voucher DELETE');
    assert(unpostChanges.some((c) => c.table_name === 'unpost_audit' && c.operation === 'INSERT'), 'unpost did not record unpost_audit INSERT');
    pass(`unpost recorded deletions (${unpostChanges.length} changes)`);

    // ── 4. remote apply is not echoed ────────────────────────────────────────
    // Back to the branch that owns the warehouse: it receives the center's
    // posting results through the sync service, and still edits locally.
    await q(client, `UPDATE sync_sites SET node_id = (SELECT node_id FROM sync_node WHERE id = 1) WHERE id = 1`);
    await q(client, `UPDATE sync_node SET role = 'branch', site_id = 1 WHERE id = 1`);
    const beforeApply = await lastOutboxId(client);
    await q(client, 'BEGIN');
    await q(client, `SELECT set_config('onesoft.sync_applying', 'on', true)`);
    await q(client, `UPDATE sales_invoices SET notes = 'applied from center' WHERE id = $1`, [invoiceId]);
    await q(client, 'COMMIT');
    assert((await lastOutboxId(client)) === beforeApply, 'a change applied with onesoft.sync_applying=on was echoed into the outbox');
    // The invoice itself was handed over (0164), so the local change is on one of its lines.
    await q(client, `UPDATE sales_invoice_items SET product_name = product_name || ' ' WHERE invoice_id = $1`, [invoiceId]);
    assert((await lastOutboxId(client)) > beforeApply, 'a normal local change after the apply transaction was not recorded');
    pass('applied remote changes are not echoed; local changes still are');

    // ── 5. purchase documents recorded on a branch ──────────────────────────
    const beforePurchase = await lastOutboxId(client);
    await q(client, 'BEGIN');
    const purchase = await q(client, `INSERT INTO purchase_invoices (org_id, invoice_number) VALUES ($1, 'PI-SYNC-1') RETURNING id, global_id`, [orgId]);
    await q(client, `INSERT INTO purchase_invoice_items (invoice_id, org_id, product_name, quantity, unit_price, total)
      VALUES ($1, $2, 'Sync Item', '2', '60', '120')`, [purchase.rows[0].id, orgId]);
    await q(client, 'COMMIT');
    const purchaseChanges = await outboxSince(client, beforePurchase);
    assert(purchaseChanges.some((c) => c.table_name === 'purchase_invoices' && c.operation === 'INSERT' && c.global_id === purchase.rows[0].global_id), 'purchase invoice INSERT not recorded with its global_id');
    assert(purchaseChanges.some((c) => c.table_name === 'purchase_invoice_items' && c.operation === 'INSERT'), 'purchase invoice item INSERT not recorded');
    assert(new Set(purchaseChanges.map((c) => c.tx_id)).size === 1, 'purchase changes span more than one transaction');
    pass('purchase invoice and items recorded in one transaction');

    // ── 6. identity columns ──────────────────────────────────────────────────
    for (const table of SYNCED_TABLES) {
      const result = await q(client, `SELECT COUNT(*)::int AS total, COUNT(global_id)::int AS with_id,
        COUNT(DISTINCT global_id)::int AS distinct_ids FROM ${quote(table)}`);
      const { total, with_id: withId, distinct_ids: distinctIds } = result.rows[0];
      assert(total === withId && withId === distinctIds, `${table}: ${total} rows, ${withId} with global_id, ${distinctIds} distinct`);
    }
    pass(`global_id present and unique on ${SYNCED_TABLES.length} tables`);

    console.log('[sync-capture] SYNC CAPTURE ACCEPTANCE = PASS');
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
