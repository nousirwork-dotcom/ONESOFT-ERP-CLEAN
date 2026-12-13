/**
 * Sync transport acceptance (migration 0166, services/syncTransport.ts): two real
 * databases and two running servers — the head office and branch 1 — exchanging
 * over HTTP.
 *
 *   1. the branch database is a restored copy of the head office's, activated by a token;
 *      its ids move to its range
 *   2. a branch customer and invoice reach the head office with the same ids
 *   3. the head office does not post until the branch hands over; then posts, and
 *      the posting reaches the branch
 *   4. a head office product reaches the branch; another branch's document does not
 *   5. resending is harmless (no duplicates)
 *   6. the head office stops the branch: the branch saves nothing
 *   7. the head office unreachable: the branch keeps working; it all arrives later
 *
 * Usage (server built first: node build.mjs --dev):
 *   DATABASE_URL=<admin url> tsx scripts/test-sync-transport.ts
 * The script runs itself as a child ("agent") to act on the branch database.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const { Client } = pg;
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const adminUrl = process.env.DATABASE_URL!;
const urlFor = (name: string) => { const u = new URL(adminUrl); u.pathname = `/${name}`; return u.toString(); };
const HQ_DB = `onesoft_sync_hq_${process.pid}`;
const BR_DB = `onesoft_sync_br_${process.pid}`;
const HQ_PORT = 3211;
const BR_PORT = 3212;
const PG_BIN = process.env.PG_BIN ?? 'C:/Program Files/PostgreSQL/18/bin';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`SYNC TRANSPORT FAIL: ${message}`);
}
const pass = (message: string) => console.log(`[sync-transport] ${message}: PASS`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until<T>(what: string, probe: () => Promise<T | null | undefined | false>, seconds = 40): Promise<T> {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const value = await probe();
    if (value) return value as T;
    if (Date.now() > end) throw new Error(`SYNC TRANSPORT FAIL: timed out waiting for ${what}`);
    await sleep(500);
  }
}

// ── the agent: acts on one database in its own process ─────────────────────
async function agent() {
  const [, , , command, ...args] = process.argv;
  const [{ appRouter }, { createCallerFactory }, dbModule] = await Promise.all([
    import('../src/routers/index.js'), import('../src/trpc.js'), import('../src/db.js'),
  ]);
  const fixture = JSON.parse(args[0] ?? '{}');
  const caller = createCallerFactory(appRouter)({ req: { headers: {}, socket: {} } as any, res: {} as any, user: { id: fixture.userId, orgId: fixture.orgId, role: 'admin', name: 'Admin' } as any });
  let out: unknown = null;
  if (command === 'activate') out = await caller.sync.activateBranch({ token: fixture.token });
  if (command === 'customer') out = await caller.customers.create({ name: fixture.name, code: fixture.name } as any);
  if (command === 'invoice') out = await caller.salesInvoices.create(fixture.invoice);
  if (command === 'handover') out = await caller.sync.transferToHeadOffice({ table: 'sale', ids: [fixture.id] });
  if (command === 'sync') out = await caller.sync.syncNow();
  console.log(`AGENT-RESULT ${JSON.stringify(out)}`);
  await dbModule.pool.end();
}

function runAgent(dbName: string, command: string, fixture: unknown): any {
  const result = spawnSync(process.execPath, [path.join(root, 'node_modules/tsx/dist/cli.mjs'), fileURLToPath(import.meta.url), 'agent', command, JSON.stringify(fixture)], {
    cwd: root, env: { ...process.env, DATABASE_URL: urlFor(dbName), NODE_ENV: 'development' }, encoding: 'utf8', timeout: 120_000,
  });
  const line = (result.stdout ?? '').split('\n').find((l) => l.startsWith('AGENT-RESULT '));
  if (!line) throw new Error(`agent ${command} failed:\n${result.stderr || result.stdout || ''}`);
  return JSON.parse(line.slice('AGENT-RESULT '.length));
}

function startServer(dbName: string, port: number, dir: string): ChildProcess {
  for (const sub of ['data', 'uploads', 'backups', 'logs']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  const child = spawn(process.execPath, ['dist/index.mjs'], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NODE_ENV: 'development', PORT: String(port), DATABASE_URL: urlFor(dbName), ONESOFT_SYNC_INTERVAL_MS: '1000',
      ONESOFT_CONFIG: path.join(dir, 'config.json'), ONESOFT_DATA_DIR: path.join(dir, 'data'), UPLOADS_DIR: path.join(dir, 'uploads'),
      BACKUP_DIR: path.join(dir, 'backups'), LOG_DIR: path.join(dir, 'logs') },
  });
  const log = fs.createWriteStream(path.join(dir, 'server.log'), { flags: 'a' });
  child.stdout?.pipe(log); child.stderr?.pipe(log);
  logs.set(port, path.join(dir, 'server.log'));
  return child;
}
const logs = new Map<number, string>();
async function ready(port: number) {
  const up = async () => {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/health`); const j = await r.json() as { ready?: boolean }; return j.ready === true; } catch { return false; }
  };
  try {
    await until(`server on ${port}`, up, 120);
  } catch (error) {
    const log = logs.get(port);
    const tail = log && fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').slice(-25).join('\n') : '(no log)';
    throw new Error(`${(error as Error).message}\n--- server log ---\n${tail}`);
  }
}
const stop = (child: ChildProcess | null) => { if (child && !child.killed) { child.kill(); } };

async function main() {
  if (process.argv[2] === 'agent') return agent();
  const dist = path.join(root, 'dist/index.mjs');
  assert(fs.existsSync(dist), 'build the server first: node build.mjs --dev');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'onesoft-sync-'));
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  for (const name of [HQ_DB, BR_DB]) await admin.query(`DROP DATABASE IF EXISTS ${name}`);
  await admin.query(`CREATE DATABASE ${HQ_DB}`);
  let hqServer: ChildProcess | null = null;
  let brServer: ChildProcess | null = null;
  const hq = new Client({ connectionString: urlFor(HQ_DB) });
  const br = new Client({ connectionString: urlFor(BR_DB) });
  let brConnected = false;
  try {
    // ── the head office database, migrated by its server ──
    hqServer = startServer(HQ_DB, HQ_PORT, path.join(work, 'hq'));
    await ready(HQ_PORT);
    await hq.connect();
    const q = (c: pg.Client, text: string, values: unknown[] = []) => c.query(text, values);
    // The company a fresh install seeds (a bare one would fail the startup seeding and stop the server).
    const orgId = Number((await q(hq, `SELECT id FROM organizations ORDER BY id LIMIT 1`)).rows[0].id);
    const userId = Number((await q(hq, `INSERT INTO users (org_id, username, password_hash, name, role) VALUES ($1, 'sync_test_admin', 'x', 'Sync Admin', 'admin') RETURNING id`, [orgId])).rows[0].id);
    const branchWh = Number((await q(hq, `INSERT INTO warehouses (org_id, code, name) VALUES ($1, 'SYNC1', 'Branch 1') RETURNING id`, [orgId])).rows[0].id);
    const otherWh = Number((await q(hq, `INSERT INTO warehouses (org_id, code, name) VALUES ($1, 'SYNC2', 'Branch 2') RETURNING id`, [orgId])).rows[0].id);
    const acc = new Map((await q(hq, `INSERT INTO chart_of_accounts (org_id, code, name, account_type) VALUES
      ($1, 'T1100', 'Cash', 'asset'), ($1, 'T4100', 'Sales', 'income'), ($1, 'T2200', 'VAT', 'liability'),
      ($1, 'T5100', 'COGS', 'expense'), ($1, 'T1300', 'Inventory', 'asset') RETURNING id, code`, [orgId])).rows.map((r: any) => [r.code, Number(r.id)]));
    const productId = Number((await q(hq, `INSERT INTO products (org_id, code, name, unit, item_type, sale_price, purchase_price) VALUES ($1, 'SYNC-SKU-1', 'Item 1', 'pcs', 'stock', '100', '60') RETURNING id`, [orgId])).rows[0].id);
    for (const wh of [branchWh, otherWh]) await q(hq, `INSERT INTO inventory (org_id, product_id, warehouse_id, quantity, avg_cost) VALUES ($1, $2, $3, '50', '60')`, [orgId, productId, wh]);
    const book = async (wh: number, type: string, code: string, extra: Record<string, unknown> = {}) => Number((await q(hq, `INSERT INTO document_journals
      (org_id, doc_type, code, name, warehouse_id, number_prefix, first_number, last_number, num_digits, include_year, auto_serial, current_seq, payment_types_config, issuance_config, inventory_account_id, cogs_account_id)
      VALUES ($1,$2,$3,$3,$4,$3,1,999999,4,false,true,0,$5,$6,$7,$8) RETURNING id`,
      [orgId, type, code, wh, JSON.stringify(extra.pt ?? null), JSON.stringify(extra.issuance ?? null), extra.inv ?? null, extra.cogs ?? null])).rows[0].id);
    const pt = { types: [{ id: 'cash', codeEn: 'cash' }], accountLinks: [
      { accountId: acc.get('T1100'), postingName: 'CASH_AMOUNT', postingSide: 'debit' },
      { accountId: acc.get('T4100'), postingName: 'NETSALES', postingSide: 'credit' },
      { accountId: acc.get('T2200'), postingName: 'TAX', postingSide: 'credit' }] };
    const salesBook = async (wh: number, s: string) => {
      const sales = await book(wh, 'sales_invoice', `SI${s}`, { pt });
      const entry = await book(wh, 'journal_entry', `SJ${s}`);
      const cogs = await book(wh, 'journal_entry', `CG${s}`);
      const issue = await book(wh, 'stock_issue_items', `ST${s}`, { issuance: { journalEntryType: 'journal_entry', journalBookId: cogs }, inv: acc.get('T1300'), cogs: acc.get('T5100') });
      await q(hq, `UPDATE document_journals SET issuance_config = $1 WHERE id = $2`, [JSON.stringify({ journalEntryType: 'journal_entry', journalBookId: entry, inventoryDocType: 'stock_issue_items', inventoryDocBookId: issue }), sales]);
      return sales;
    };
    const branchBook = await salesBook(branchWh, 'B1');
    const otherBook = await salesBook(otherWh, 'B2');
    const customerId = Number((await q(hq, `INSERT INTO customers (org_id, code, name) VALUES ($1, 'SYNC-C1', 'Customer 1') RETURNING id`, [orgId])).rows[0].id);
    await q(hq, `INSERT INTO sync_sites (id, code, name) VALUES (1, 'B01', 'Branch 1'), (2, 'B02', 'Branch 2')`);
    await q(hq, `UPDATE warehouses SET site_id = 1 WHERE id = $1`, [branchWh]);
    await q(hq, `UPDATE warehouses SET site_id = 2 WHERE id = $1`, [otherWh]);

    process.env.DATABASE_URL = urlFor(HQ_DB);
    const [{ appRouter }, { createCallerFactory }, dbModule] = await Promise.all([import('../src/routers/index.js'), import('../src/trpc.js'), import('../src/db.js')]);
    const caller = createCallerFactory(appRouter)({ req: { headers: {}, socket: {} } as any, res: {} as any, user: { id: userId, orgId, role: 'admin', name: 'Sync Admin' } as any });
    const invoice = (journalId: number, warehouseId: number, number: string, customer = customerId) => ({
      invoiceNumber: number, invoiceType: 'sale', invoiceDate: new Date().toISOString().slice(0, 10), customerId: customer, customerName: 'Customer', warehouseId, journalId,
      currency: 'SAR', exchangeRate: '1', subtotal: '100', discountPercent: '0', discountAmount: '0', taxAmount: '15', total: '115', paidAmount: '115',
      remainingAmount: '0', paymentMethod: 'cash', paymentBreakdown: { CASH: 115 }, status: 'confirmed',
      items: [{ productId, productCode: 'SYNC-SKU-1', productName: 'Item 1', unit: 'pcs', quantity: '1', unitPrice: '100', discountPercent: '0', discountAmount: '0', taxPercent: '15', taxAmount: '15', total: '115' }],
    });

    // ── 1. the branch: a restored copy, activated by its token ──
    const { token } = await caller.sync.issueBranchToken({ siteId: 1, centerUrl: `http://127.0.0.1:${HQ_PORT}` });
    assert(token.startsWith('ONESOFT-BRANCH:'), 'no branch token');
    const dump = path.join(work, 'hq.dump');
    const d = spawnSync(path.join(PG_BIN, 'pg_dump.exe'), ['-Fc', '-f', dump, urlFor(HQ_DB)], { encoding: 'utf8' });
    assert(d.status === 0, `pg_dump failed: ${d.stderr}`);
    await admin.query(`CREATE DATABASE ${BR_DB}`);
    const r = spawnSync(path.join(PG_BIN, 'pg_restore.exe'), ['--no-owner', '-d', urlFor(BR_DB), dump], { encoding: 'utf8' });
    assert(r.status === 0 || !/error/i.test(r.stderr ?? ''), `pg_restore failed: ${r.stderr}`);
    const activated = runAgent(BR_DB, 'activate', { userId, orgId, token });
    assert(activated.site === 1 && activated.ranges > 10, `activation: ${JSON.stringify(activated)}`);
    await br.connect(); brConnected = true;
    const node = (await q(br, `SELECT role, site_id FROM sync_node`)).rows[0];
    assert(node.role === 'branch' && Number(node.site_id) === 1, 'the copy is not branch 1');
    brServer = startServer(BR_DB, BR_PORT, path.join(work, 'br'));
    await ready(BR_PORT);
    await until('the branch registering at the head office', async () => (await q(hq, `SELECT node_id FROM sync_sites WHERE id = 1`)).rows[0].node_id);
    pass('a restored copy becomes branch 1 by its token, and registers');

    // ── 2. a branch customer and invoice reach the head office, same ids ──
    const brCustomer = runAgent(BR_DB, 'customer', { userId, orgId, name: 'Branch Customer' });
    const seqState = (await q(br, `SELECT last_value, is_called FROM customers_id_seq`)).rows[0];
    const seqDefault = (await q(br, `SELECT pg_get_expr(d.adbin, d.adrelid) AS def FROM pg_attrdef d JOIN pg_class c ON c.oid = d.adrelid JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum WHERE c.relname = 'customers' AND a.attname = 'id'`)).rows[0];
    assert(Number(brCustomer.id) >= 100_000_000, `the branch customer's id is not in its range: ${brCustomer.id} (sequence ${JSON.stringify(seqState)}, default ${JSON.stringify(seqDefault)})`);
    const brInvoice = runAgent(BR_DB, 'invoice', { userId, orgId, invoice: invoice(branchBook, branchWh, 'AUTO', Number(brCustomer.id)) });
    const invoiceId = Number(brInvoice.id);
    assert(invoiceId >= 100_000_000, `the branch invoice id is not in its range: ${invoiceId}`);
    const atHq = await until('the branch invoice at the head office', async () =>
      (await q(hq, `SELECT id, owner_site_id, customer_id FROM sales_invoices WHERE id = $1`, [invoiceId])).rows[0]);
    assert(Number(atHq.owner_site_id) === 1 && Number(atHq.customer_id) === Number(brCustomer.id), 'the invoice arrived with another owner or customer');
    const items = (await q(hq, `SELECT count(*) AS n FROM sales_invoice_items WHERE invoice_id = $1`, [invoiceId])).rows[0];
    assert(Number(items.n) === 1, 'the invoice lines did not arrive with it');
    const relayed = (await q(hq, `SELECT origin_site FROM sync_outbox WHERE table_name = 'customers' AND (row_data ->> 'id')::int = $1`, [brCustomer.id])).rows;
    assert(relayed.length && relayed.every((row: any) => Number(row.origin_site) === 1), 'the branch customer is not relayed for the other branches');
    pass('a branch customer and invoice reach the head office with the same ids; the customer is relayed');

    // ── 3. no posting before the handover; then posting reaches the branch ──
    let refused = '';
    try { await caller.posting.postSalesInvoice({ invoiceId }); } catch (e) { refused = (e as Error).message; }
    assert(refused.includes('لم يُسلَّم'), `the head office posted before the handover: ${refused}`);
    runAgent(BR_DB, 'handover', { userId, orgId, id: invoiceId });
    await until('the handover at the head office', async () => Number((await q(hq, `SELECT owner_site_id FROM sales_invoices WHERE id = $1`, [invoiceId])).rows[0].owner_site_id) === 0);
    await caller.posting.postSalesInvoice({ invoiceId });
    const posted = await until('the posting at the branch', async () =>
      (await q(br, `SELECT is_posted, posted_journal_entry_id FROM sales_invoices WHERE id = $1 AND is_posted`, [invoiceId])).rows[0]);
    const entry = (await q(br, `SELECT count(*) AS n FROM journal_entry_lines WHERE entry_id = $1`, [posted.posted_journal_entry_id])).rows[0];
    assert(Number(entry.n) >= 2, 'the posting entry did not reach the branch');
    pass('posting waits for the handover; the posting and its entry reach the branch');

    // ── 4. master data flows down; another branch's document does not ──
    const newProduct = Number((await q(hq, `INSERT INTO products (org_id, code, name, unit, item_type, sale_price, purchase_price) VALUES ($1, 'SYNC-SKU-2', 'Item 2', 'pcs', 'stock', '50', '30') RETURNING id`, [orgId])).rows[0].id);
    await until('the new product at the branch', async () => (await q(br, `SELECT 1 FROM products WHERE id = $1`, [newProduct])).rows[0]);
    const other = await caller.salesInvoices.create(invoice(otherBook, otherWh, 'OTHER-1') as any);
    await sleep(4000);
    const leaked = (await q(br, `SELECT 1 FROM sales_invoices WHERE id = $1`, [other.id])).rows;
    assert(!leaked.length, 'branch 2\'s invoice reached branch 1');
    pass('a head office product reaches the branch; branch 2\'s invoice does not');

    // ── 5. resending is harmless ──
    const before = (await q(hq, `SELECT count(*) AS n FROM sync_inbox`)).rows[0];
    await q(br, `UPDATE sync_outbox SET sent_at = NULL`);
    runAgent(BR_DB, 'sync', { userId, orgId });
    const after = (await q(hq, `SELECT count(*) AS n FROM sync_inbox`)).rows[0];
    const copies = (await q(hq, `SELECT count(*) AS n FROM sales_invoices WHERE id = $1`, [invoiceId])).rows[0];
    assert(Number(after.n) === Number(before.n) && Number(copies.n) === 1, 'resending applied something twice');
    pass('resending everything applies nothing twice');

    // ── 6. the head office stops the branch ──
    await caller.sync.setSiteStatus({ id: 1, status: 'stopped' });
    await until('the stop order at the branch', async () => (await q(br, `SELECT 1 FROM sync_sites WHERE id = 1 AND status = 'stopped'`)).rows[0]);
    let stoppedMessage = '';
    try { runAgent(BR_DB, 'invoice', { userId, orgId, invoice: invoice(branchBook, branchWh, 'AUTO') }); } catch (e) { stoppedMessage = (e as Error).message; }
    assert(stoppedMessage.includes('أوقف المركز الرئيسي'), `a stopped branch saved: ${stoppedMessage.slice(-300)}`);
    await caller.sync.setSiteStatus({ id: 1, status: 'active' });
    await until('the branch working again', async () => (await q(br, `SELECT 1 FROM sync_sites WHERE id = 1 AND status = 'active'`)).rows[0]);
    pass('a stopped branch saves nothing; it works again when restarted');

    // ── 7. the head office unreachable: the branch keeps working ──
    stop(hqServer); hqServer = null;
    await sleep(1500);
    const offline = runAgent(BR_DB, 'invoice', { userId, orgId, invoice: invoice(branchBook, branchWh, 'AUTO') });
    await until('the branch noting the failed exchange', async () => (await q(br, `SELECT last_error FROM sync_node`)).rows[0].last_error);
    hqServer = startServer(HQ_DB, HQ_PORT, path.join(work, 'hq'));
    await ready(HQ_PORT);
    await until('the offline invoice at the head office', async () => (await q(hq, `SELECT 1 FROM sales_invoices WHERE id = $1`, [offline.id])).rows[0], 60);
    const clock = (await q(hq, `SELECT clock_skew_seconds FROM sync_sites WHERE id = 1`)).rows[0];
    assert(clock.clock_skew_seconds != null && Math.abs(Number(clock.clock_skew_seconds)) < 60, `the branch clock difference is not recorded: ${clock.clock_skew_seconds}`);
    pass('offline, the branch keeps saving; it all arrives when the head office is back; the clock difference is recorded');

    await dbModule.pool.end();
    console.log('[sync-transport] SYNC TRANSPORT ACCEPTANCE = PASS');
  } finally {
    stop(brServer); stop(hqServer);
    await sleep(1500);
    await hq.end().catch(() => undefined);
    if (brConnected) await br.end().catch(() => undefined);
    for (const name of [HQ_DB, BR_DB]) await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch(() => undefined);
    await admin.end();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
