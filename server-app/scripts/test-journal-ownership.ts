/**
 * Branch journal and document ownership acceptance (migrations 0101, 0163_sync_sites and 0164_document_ownership).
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

    // ── 0167: customers and suppliers added from their book ──
    const gather = Number((await q(client, `INSERT INTO chart_of_accounts (org_id, code, name, account_type) VALUES ($1, '1200', 'Customers B1', 'asset') RETURNING id`, [orgId])).rows[0].id);
    const gatherHq = Number((await q(client, `INSERT INTO chart_of_accounts (org_id, code, name, account_type) VALUES ($1, '1210', 'Customers HQ', 'asset') RETURNING id`, [orgId])).rows[0].id);
    const custBook = Number((await q(client, `INSERT INTO document_journals (org_id, doc_type, code, name, warehouse_id, number_prefix, first_number, last_number, num_digits, include_year, auto_serial, current_seq, party_parent_account_id)
      VALUES ($1, 'customers_journal', 'cu.01.', 'Customers B1', $2, 'cu.01.', 1, 9999, 4, false, true, 0, $3) RETURNING id`, [orgId, branchWh, gather])).rows[0].id);
    const bare = await caller.customers.create({ name: 'From the only book' } as any);
    assert(bare.code === 'cu.01.0001' && Number((bare as any).journalId) === custBook, `the only customers' book was not used: ${bare.code}`);
    const own = (await q(client, `SELECT c.code, c.parent_id FROM customers p JOIN chart_of_accounts c ON c.id = p.account_id WHERE p.id = $1`, [bare.id])).rows[0];
    assert(own && Number(own.parent_id) === gather && own.code === '1200-0001', `the account did not open under the book's: ${JSON.stringify(own)}`);
    const second = await caller.customers.create({ name: 'Second', journalId: custBook } as any);
    assert(second.code === 'cu.01.0002', `the book's numbering did not advance: ${second.code}`);
    const typed = await caller.customers.create({ name: 'Typed code', code: 'VIP-1', journalId: custBook } as any);
    assert(typed.code === 'cu.01.0003' && Number((typed as any).journalId) === custBook, `a typed code was taken instead of the book's: ${typed.code}`);
    // A number already on a customer (typed before books) is skipped, not given twice.
    await q(client, `INSERT INTO customers (org_id, name, code) VALUES ($1, 'Typed before books', 'CU.01.0004')`, [orgId]);
    const skipped = await caller.customers.create({ name: 'After a used number', journalId: custBook } as any);
    assert(skipped.code === 'cu.01.0005', `a used number was given again: ${skipped.code}`);
    // Editing: a book's code stays; one saved without a code takes one, and cannot be saved without.
    await caller.customers.update({ id: skipped.id, name: 'After a used number', code: 'OTHER' } as any);
    const kept = (await q(client, 'SELECT code FROM customers WHERE id = $1', [skipped.id])).rows[0];
    assert(kept.code === 'cu.01.0005', `editing replaced the book's code: ${kept.code}`);
    const codeless = Number((await q(client, `INSERT INTO customers (org_id, name) VALUES ($1, 'No code yet') RETURNING id`, [orgId])).rows[0].id);
    await caller.customers.update({ id: codeless, name: 'No code yet', phone: '1' } as any);
    const numbered = (await q(client, 'SELECT code, journal_id FROM customers WHERE id = $1', [codeless])).rows[0];
    assert(numbered.code === 'cu.01.0006' && Number(numbered.journal_id) === custBook, `a customer without a code did not take one: ${JSON.stringify(numbered)}`);
    // A book that ran out of numbers refuses instead of repeating its last one.
    await q(client, 'UPDATE document_journals SET last_number = 6 WHERE id = $1', [custBook]);
    const out = await expectRefused(() => caller.customers.create({ name: 'No numbers left', journalId: custBook } as any), 'a book with no numbers left');
    assert(out.includes('انتهت أرقام'), `a finished book: ${out}`);
    await q(client, 'UPDATE document_journals SET last_number = 9999 WHERE id = $1', [custBook]);
    // With no book in use: typed, and not another's.
    await q(client, 'UPDATE document_journals SET is_active = false WHERE id = $1', [custBook]);
    const none = await expectRefused(() => caller.customers.create({ name: 'No code' } as any), 'a customer without a code');
    assert(none.includes('بدون كود'), `no book and no code: ${none}`);
    const twice = await expectRefused(() => caller.customers.create({ name: 'Same code', code: 'cu.01.0001' } as any), 'a code in use');
    assert(twice.includes('مستخدم'), `a repeated code: ${twice}`);
    const own2 = await caller.customers.create({ name: 'Typed, no books', code: 'VIP-1' } as any);
    assert(own2.code === 'VIP-1', `a typed code without books: ${own2.code}`);
    await q(client, 'UPDATE document_journals SET is_active = true WHERE id = $1', [custBook]);
    pass('a customer is never saved without a code: the book\'s number, used ones skipped, none repeated');
    const hqBook = Number((await q(client, `INSERT INTO document_journals (org_id, doc_type, code, name, warehouse_id, number_prefix, first_number, last_number, num_digits, include_year, auto_serial, current_seq)
      VALUES ($1, 'customers_journal', 'cu.00.', 'Customers HQ', $2, 'cu.00.', 1, 9999, 4, false, true, 0) RETURNING id`, [orgId, centerWh])).rows[0].id);
    const which = await expectRefused(() => caller.customers.create({ name: 'Which book?' } as any), 'adding with two books and none chosen');
    assert(which.includes('اختر دفتر العملاء'), `two books, no choice: ${which}`);
    const byBranch = await caller.customers.create({ name: 'From an invoice of branch 1', warehouseId: branchWh } as any);
    assert(byBranch.code === 'cu.01.0007', `the invoice's branch book was not used: ${byBranch.code}`);
    const noParent = await expectRefused(() => caller.customers.create({ name: 'No gathering', journalId: hqBook } as any), 'a book with no gathering account');
    assert(noParent.includes('الروابط المحاسبية'), `a book without its account: ${noParent}`);
    await caller.documentJournals.update({ id: hqBook, partyParentAccountId: gatherHq } as any);
    const gathered = (await q(client, `SELECT is_parent, allow_posting FROM chart_of_accounts WHERE id = $1`, [gatherHq])).rows[0];
    assert(gathered.is_parent === true && gathered.allow_posting === false, 'the book\'s account did not become a gathering one');
    const hqCustomer = await caller.customers.create({ name: 'Head office customer', journalId: hqBook } as any);
    assert(hqCustomer.code === 'cu.00.0001', `the head office book's numbering: ${hqCustomer.code}`);
    // The cash account has entries from the posting above: it cannot gather.
    const used = await expectRefused(() => caller.documentJournals.update({ id: hqBook, partyParentAccountId: byCode.get('1100') } as any), 'an account with entries as a book\'s gathering account');
    assert(used.includes('عليه قيود'), `an account with entries was taken: ${used}`);
    pass('customers from their book: its numbering, its gathering account; the branch\'s book by its warehouse; refusals');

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
    pass('center refused adding in a branch journal via raw SQL');

    // 1b'. a document the branch owns (arrived through sync, not handed over): the center reads only
    await q(client, 'BEGIN');
    await q(client, `SELECT set_config('onesoft.sync_applying', 'on', true)`);
    const arrived = Number((await q(client, `INSERT INTO sales_invoices (org_id, invoice_number, journal_id, warehouse_id, owner_site_id) VALUES ($1, 'ARRIVED', $2, $3, 1) RETURNING id`, [orgId, branchJournal, branchWh])).rows[0].id);
    await q(client, 'COMMIT');
    const editMessage = await expectRefused(() => q(client, `UPDATE sales_invoices SET notes = 'x' WHERE id = $1`, [arrived]), 'center editing a document the branch owns');
    assert(editMessage.includes('لم يُسلَّم'), `center edit refusal should say it is not handed over: ${editMessage}`);
    await expectRefused(() => q(client, `DELETE FROM sales_invoices WHERE id = $1`, [arrived]), 'center deleting a document the branch owns');
    await expectRefused(() => caller.sync.transferToHeadOffice({ table: 'sale', ids: [arrived] }), 'the center taking over a branch document');
    pass('center reads, never edits, deletes or takes over, a document the branch has not handed over');

    // 1c. … but the center posts and unposts the documents it owns, in a branch book too
    await caller.posting.unpostSalesInvoice({ invoiceId: Number(standalone.id), reason: 'center unpost' });
    await caller.posting.postSalesInvoice({ invoiceId: Number(standalone.id) });
    pass('center unposts and posts a document it owns in a branch book (posting is central)');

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

    // 5a'. a branch adds customers only from its site's book
    const fromHqBook = await expectRefused(() => caller.customers.create({ name: 'Not here', journalId: hqBook } as any), 'a branch adding from the head office\'s customers book');
    assert(fromHqBook.includes('تابع لموقع آخر'), `another site's customers book: ${fromHqBook}`);
    const atBranch = await caller.customers.create({ name: 'Branch customer' } as any);
    assert(atBranch.code?.startsWith('cu.01.'), `a branch's customer did not take its book: ${atBranch.code}`);
    pass('a branch adds customers only from its own book');

    // 5b. a branch never moves a book or a warehouse to another site
    await expectRefused(() => q(client, `UPDATE warehouses SET site_id = NULL WHERE id = $1`, [branchWh]), 'branch moving its warehouse to the head office');
    await expectRefused(() => q(client, `UPDATE document_journals SET site_id = 0 WHERE id = $1`, [branchJournal]), 'branch moving its book to the head office');
    await expectRefused(() => caller.sync.setWarehouseSite({ warehouseId: branchWh, siteId: 0 }), 'branch setting a warehouse site through the API');
    pass('branch cannot change sites');

    // 5b'. the review right: on a branch, another user's document needs «مراجعة في الفرع»
    const { createCallerFactory: factory } = await import('../src/trpc.js');
    const member = async (name: string) => {
      const u = (await q(client, `INSERT INTO users (org_id, username, name, password_hash, role) VALUES ($1, $2, $2, 'x', 'cashier') RETURNING id`, [orgId, name])).rows[0];
      return { id: Number(u.id), call: factory(appRouter)({ req: { headers: {}, socket: {} } as any, res: {} as any, user: { id: Number(u.id), orgId, role: 'cashier', name, passwordStatus: 'set' } as any }) };
    };
    const sellerA = await member('seller-a'); const sellerB = await member('seller-b');
    const plainRights = { actions: ['backdate'], approval: [], maxLineDiscount: 0, maxDocDiscount: 0, tiers: [], branches: [], books: [], hidden: [] };
    for (const s of [sellerA, sellerB]) await caller.permissions.save({ kind: 'user', id: s.id, rights: { ...plainRights, screens: { sales_invoice: ['view', 'add', 'edit'] } } } as any);
    const mine = await sellerA.call.salesInvoices.create(invoice(branchJournal, branchWh, 'SELLER-A'));
    await sellerA.call.salesInvoices.update({ id: Number(mine.id), notes: 'own edit' } as any);
    const reviewMessage = await expectRefused(() => sellerB.call.salesInvoices.update({ id: Number(mine.id), notes: 'not mine' } as any), 'editing another seller\'s invoice without the review right');
    assert(reviewMessage.includes('مراجعة في الفرع'), `review refusal unexpected: ${reviewMessage}`);
    await caller.permissions.save({ kind: 'user', id: sellerB.id, rights: { ...plainRights, screens: { sales_invoice: ['view', 'add', 'edit', 'review'] } } } as any);
    await sellerB.call.salesInvoices.update({ id: Number(mine.id), notes: 'reviewed' } as any);
    pass('on a branch: one\'s own documents with «تعديل», another\'s only with «مراجعة في الفرع»');

    // 5c. handover modes (0165): the time is set at the first save and never extended
    const setMode = (mode: string) => q(client, `UPDATE document_journals SET transfer_mode = $1 WHERE id = $2`, [mode, branchJournal]);
    const dueOf = async (id: unknown) => (await q(client, `SELECT transfer_due_at, owner_site_id FROM sales_invoices WHERE id = $1`, [id])).rows[0];
    const pastDue = async (id: unknown) => { // the clock moving on, as the sync service would write it
      await q(client, 'BEGIN'); await q(client, `SELECT set_config('onesoft.sync_applying', 'on', true)`);
      await q(client, `UPDATE sales_invoices SET transfer_due_at = now() - interval '1 minute' WHERE id = $1`, [id]); await q(client, 'COMMIT');
    };
    assert((await dueOf(branchDoc.id)).transfer_due_at === null, 'a manual book gave its document a handover time');
    await setMode('hour');
    const hourly = await caller.salesInvoices.create(invoice(branchJournal, branchWh, 'HOURLY'));
    const hourDue = new Date((await dueOf(hourly.id)).transfer_due_at).getTime();
    assert(Math.abs(hourDue - Date.now() - 3600_000) < 120_000, `an hourly book's document is not due in an hour: ${new Date(hourDue).toISOString()}`);
    await q(client, `UPDATE sales_invoices SET notes = 'within the hour' WHERE id = $1`, [hourly.id]);
    assert(new Date((await dueOf(hourly.id)).transfer_due_at).getTime() === hourDue, 'editing moved the handover time');
    const before = await caller.sync.ownership({ table: 'sale', id: Number(hourly.id) });
    assert(before?.here === true && before.owner === 1 && before.dueAt, 'the ownership query does not show a branch document in review');
    await pastDue(hourly.id);
    const lateMessage = await expectRefused(() => q(client, `UPDATE sales_invoices SET notes = 'too late' WHERE id = $1`, [hourly.id]), 'editing after the review time');
    assert(lateMessage.includes('انتهى وقت المراجعة'), `late edit refusal unexpected: ${lateMessage}`);
    assert((await caller.sync.ownership({ table: 'sale', id: Number(hourly.id) }))?.here === false, 'the ownership query still offers a document past its time');
    const listed = await caller.sync.pendingHandover({ table: 'sale' });
    assert(listed.some((d) => d.id === Number(hourly.id)) && listed.some((d) => d.id === Number(branchDoc.id)), 'documents waiting for the handover are not listed');
    const { transferred } = await caller.sync.transferDue();
    assert(transferred === 1 && Number((await dueOf(hourly.id)).owner_site_id) === 0, `the job handed over ${transferred}, expected the one due document`);
    assert(Number((await dueOf(branchDoc.id)).owner_site_id) === 1, 'the job handed over a manual book\'s document');
    pass('hourly: editable within the hour, locked after it, handed over by the job; manual stays');

    await setMode('immediate');
    const instant = await caller.salesInvoices.create(invoice(branchJournal, branchWh, 'IMMEDIATE'));
    await expectRefused(() => q(client, `UPDATE sales_invoices SET notes = 'after saving' WHERE id = $1`, [instant.id]), 'editing an immediate book\'s document after saving');
    assert((await caller.sync.transferDue()).transferred === 1, 'an immediate book\'s document was not handed over');
    pass('immediate: saved, then locked and handed over');

    await q(client, `UPDATE document_journals SET transfer_mode = 'weekly', transfer_weekday = 6, transfer_time = '23:30' WHERE id = $1`, [branchJournal]);
    for (const saved of ['2026-12-12 10:00+00', '2026-12-12 23:45+00', '2026-12-13 08:00+00']) {
      const at = new Date((await q(client, `SELECT onesoft_transfer_due_at($1, $2::timestamptz) AS at`, [branchJournal, saved])).rows[0].at);
      const from = new Date(saved.replace(' ', 'T').replace('+00', 'Z'));
      assert(at > from && at.getTime() - from.getTime() <= 7 * 86400_000, `weekly time for ${saved} is not within the next week: ${at.toISOString()}`);
    }
    const weeklyAt = (await q(client, `SELECT extract(dow FROM onesoft_transfer_due_at($1, now())) AS dow, to_char(onesoft_transfer_due_at($1, now()), 'HH24:MI') AS hm`, [branchJournal])).rows[0];
    assert(Number(weeklyAt.dow) === 6 && weeklyAt.hm === '23:30', `weekly time is not the book's day and hour: ${JSON.stringify(weeklyAt)}`);
    await setMode('manual');
    pass('weekly: the next book day and hour after the save');

    // 6. the branch's document is the branch's until it hands it over
    const ownerOf = async (id: unknown) => Number((await q(client, `SELECT owner_site_id FROM sales_invoices WHERE id = $1`, [id])).rows[0].owner_site_id);
    assert(await ownerOf(branchDoc.id) === 1, 'a document saved on a branch is not the branch\'s');
    const asCenter = async () => {
      await q(client, `UPDATE sync_node SET role = 'center', site_id = 0 WHERE id = 1`);
      await q(client, `UPDATE sync_sites SET node_id = $1 WHERE id = 1`, [branchNode]);
    };
    const asBranch = async () => {
      await q(client, `UPDATE sync_sites SET node_id = $1 WHERE id = 1`, [selfNode]);
      await q(client, `UPDATE sync_node SET role = 'branch', site_id = 1 WHERE id = 1`);
    };
    await asCenter();
    const earlyPost = await expectRefused(() => caller.posting.postSalesInvoice({ invoiceId: Number(branchDoc.id) }), 'center posting before the handover');
    assert(earlyPost.includes('لم يُسلَّم'), `posting before the handover should say so: ${earlyPost}`);
    assert((await q(client, `SELECT is_posted FROM sales_invoices WHERE id = $1`, [branchDoc.id])).rows[0].is_posted === false, 'a refused posting left the invoice posted');
    pass('center does not post a document the branch has not handed over');

    // 6b. only a handover changes the owner, and only by the owning branch
    await asBranch();
    const ownerMessage = await expectRefused(() => q(client, `UPDATE sales_invoices SET owner_site_id = 0 WHERE id = $1`, [branchDoc.id]), 'changing the owner by hand');
    assert(ownerMessage.includes('ملكية'), `owner change refusal unexpected: ${ownerMessage}`);
    const handed = await caller.sync.transferToHeadOffice({ table: 'sale', ids: [Number(branchDoc.id)] });
    assert(handed.transferred === 1 && await ownerOf(branchDoc.id) === 0, 'the handover did not move the document to the head office');
    const again = await caller.sync.transferToHeadOffice({ table: 'sale', ids: [Number(branchDoc.id)] });
    assert(again.transferred === 0 && again.already === 1, 'handing over twice moved something');
    const stamp = (await q(client, `SELECT transferred_at, transferred_by FROM sales_invoices WHERE id = $1`, [branchDoc.id])).rows[0];
    assert(stamp.transferred_at && Number(stamp.transferred_by) === userId, 'the handover is not stamped with its time and user');
    const lockedMessage = await expectRefused(() => q(client, `UPDATE sales_invoices SET notes = 'late branch edit' WHERE id = $1`, [branchDoc.id]), 'branch editing after the handover');
    assert(lockedMessage.includes('سُلِّم'), `branch edit after handover should say it was handed over: ${lockedMessage}`);
    await expectRefused(() => caller.salesInvoices.delete({ id: Number(branchDoc.id) }), 'branch deleting after the handover');
    pass('the owning branch hands over; then it reads only');

    // 7. the head office reviews, edits and posts what it received
    await asCenter();
    await q(client, `UPDATE sales_invoices SET notes = 'reviewed at the head office' WHERE id = $1`, [branchDoc.id]);
    await caller.posting.postSalesInvoice({ invoiceId: Number(branchDoc.id) });
    const centralPost = await q(client, `SELECT is_posted, posted_journal_entry_id, notes FROM sales_invoices WHERE id = $1`, [branchDoc.id]);
    assert(centralPost.rows[0].is_posted === true && centralPost.rows[0].posted_journal_entry_id, 'center did not post the handed-over invoice');
    assert(centralPost.rows[0].notes === 'reviewed at the head office', 'the head office edit was lost');
    pass('the head office edits and posts the handed-over invoice');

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
