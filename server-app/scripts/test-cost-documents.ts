/**
 * Average cost by document type (decision 2026-12-06, compared with Aswaq):
 *   1. a purchase enters at its net price (after line discount, before VAT),
 *   2. the same item on two lines of one purchase is combined,
 *   3. a purchase return goes out at the average and leaves it unchanged,
 *   4. a sales return comes back at the original sale's cost and moves the average,
 *   5. a purchase order has no stock effect and cannot be posted,
 *   6. a manual stock receipt moves the average with the same formula.
 *
 * Usage: DATABASE_URL=<admin url> pnpm test:cost-documents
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
const testDb = `onesoft_cost_documents_${process.pid}`;
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const testUrl = new URL(adminUrl);
testUrl.pathname = `/${testDb}`;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`COST BY DOCUMENT FAIL: ${message}`);
}
const near = (a: number, b: number) => Math.abs(a - b) < 0.0002;
function pass(message: string) {
  console.log(`[cost-documents] ${message}: PASS`);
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
      ($1, '5000', 'Purchases', 'expense'), ($1, '5100', 'COGS', 'expense'), ($1, '5900', 'Purchase Discount', 'income') RETURNING id, code`, [orgId]);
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
    await q(client, 'UPDATE document_journals SET discount_account_id = $2 WHERE id = $1', [purchaseBook, acc.get('5900')]);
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

    const branchId = Number((await q(client, `INSERT INTO branches (org_id, name) VALUES ($1, 'فرع 1') RETURNING id`, [orgId])).rows[0].id);

    // A line's tax is its item's tax definition's: the taxed lines name a 15% one.
    const vat15 = Number((await q(client, `INSERT INTO tax_definitions (org_id, name, code, value) VALUES ($1, 'VAT 15', 'VAT15', 15) RETURNING id`, [orgId])).rows[0].id);
    type Line = { quantity: number; unitPrice: number; discountPercent?: number; taxPercent?: number };
    const savePurchase = async (number: string, lines: Line[], invoiceType = 'invoice') => {
      const items = lines.map((line) => {
        const base = line.quantity * line.unitPrice;
        const discount = base * (line.discountPercent ?? 0) / 100;
        const tax = (base - discount) * (line.taxPercent ?? 0) / 100;
        return { productId, productName: 'Cost Item', unit: 'pcs', quantity: String(line.quantity),
          unitPrice: String(line.unitPrice), discountPercent: String(line.discountPercent ?? 0),
          discountAmount: discount.toFixed(4), taxPercent: String(line.taxPercent ?? 0), taxAmount: tax.toFixed(4),
          ...(line.taxPercent ? { taxId: vat15 } : {}),
          total: (base - discount + tax).toFixed(4), base, discount, tax };
      });
      const subtotal = items.reduce((sum, item) => sum + item.base, 0);
      const discount = items.reduce((sum, item) => sum + item.discount, 0);
      const tax = items.reduce((sum, item) => sum + item.tax, 0);
      const total = (subtotal - discount + tax).toFixed(4);
      const saved = await caller.purchases.create({
        invoiceNumber: number, invoiceType, invoiceDate: '2026-12-06', warehouseId, journalId: purchaseBook,
        subtotal: subtotal.toFixed(4), discountAmount: discount.toFixed(4), taxAmount: tax.toFixed(4), total,
        paidAmount: total, paymentMethod: 'cash', status: 'confirmed',
        items: items.map(({ base: _b, discount: _d, tax: _t, ...item }) => item),
      } as any);
      const id = Number((saved as any).id ?? (saved as any).invoice?.id);
      await q(client, 'UPDATE purchase_invoices SET invoice_number = $2 WHERE id = $1', [id, number]);
      return id;
    };
    const salePayload = (number: string, quantity: number, extra: Record<string, unknown> = {}) => {
      const net = quantity * 1000;
      return {
        invoiceNumber: number, invoiceType: 'sale', invoiceDate: '2026-12-06', customerId, customerName: 'Cost Customer',
        warehouseId, journalId: salesBook, currency: 'SAR', exchangeRate: '1', subtotal: String(net),
        discountPercent: '0', discountAmount: '0', taxAmount: '0', total: String(net), paidAmount: String(net),
        remainingAmount: '0', paymentMethod: 'cash', paymentBreakdown: { CASH: net }, status: 'confirmed',
        items: [{ productId, productCode: 'SKU-COST', productName: 'Cost Item', unit: 'pcs', quantity: String(quantity),
          unitPrice: '1000', discountPercent: '0', discountAmount: '0', taxPercent: '0', taxAmount: '0', total: String(net) }],
        ...extra,
      };
    };
    const stock = async () => {
      const row = (await q(client, `SELECT quantity, unposted_quantity, avg_cost FROM inventory WHERE org_id=$1 AND product_id=$2 AND warehouse_id=$3`, [orgId, productId, warehouseId])).rows[0];
      return { qty: Number(row.quantity), unposted: Number(row.unposted_quantity), posted: Number(row.quantity) - Number(row.unposted_quantity), avg: Number(row.avg_cost) };
    };
    const voucherOf = async (sourceType: string, sourceId: number) => (await q(client,
      `SELECT v.type, v.total_cost, i.unit_cost FROM stock_vouchers v JOIN stock_voucher_items i ON i.voucher_id = v.id WHERE v.source_doc_type=$1 AND v.source_doc_id=$2 AND v.status='confirmed' ORDER BY i.id LIMIT 1`,
      [sourceType, sourceId])).rows[0];
    const refusal = async (action: () => Promise<unknown>) => {
      try { await action(); return ''; } catch (error: any) { return String(error?.message ?? error); }
    };

    // 1. A purchase enters at its net price: after the line discount, before VAT.
    const p1 = await savePurchase('P1', [{ quantity: 10, unitPrice: 100, discountPercent: 10, taxPercent: 15 }]);
    await caller.posting.postPurchaseInvoice({ invoiceId: p1 });
    let s = await stock();
    const v1 = await voucherOf('purchase_invoice', p1);
    assert(near(s.avg, 90), `P1 10 @ 100 less 10% (+15% VAT) should give avg 90, got ${s.avg}`);
    assert(near(Number(v1.total_cost), 900), `P1 receipt value should be 900 (net, no VAT), got ${v1.total_cost}`);
    pass('purchase at net price: 10 @ 100 less 10%, plus VAT -> avg 90, receipt value 900');

    // 2. Two lines of the same item in one purchase are combined.
    const p2 = await savePurchase('P2', [{ quantity: 10, unitPrice: 150 }, { quantity: 10, unitPrice: 90 }]);
    await caller.posting.postPurchaseInvoice({ invoiceId: p2 });
    s = await stock();
    assert(near(s.avg, 110), `10 @ 90 posted + P2 (10 @ 150, 10 @ 90) should give avg 110, got ${s.avg}`);
    await caller.posting.unpostPurchaseInvoice({ invoiceId: p2 } as any);
    assert(near((await stock()).avg, 90), 'unposting P2 should restore avg 90');
    await caller.posting.postPurchaseInvoice({ invoiceId: p2 });
    assert(near((await stock()).avg, 110), 'reposting P2 should give avg 110 again');
    pass('same item on two lines: avg 110 (not 105); unpost restores 90');

    // 3. A purchase return goes out at the average and does not change it.
    const r1 = await savePurchase('R1', [{ quantity: 5, unitPrice: 999 }], 'return');
    s = await stock();
    assert(s.qty === 25 && s.unposted === -5, `saving R1 should take 5 out of the instant quantity, got ${JSON.stringify(s)}`);
    await caller.posting.postPurchaseInvoice({ invoiceId: r1 });
    s = await stock();
    const vr = await voucherOf('purchase_invoice', r1);
    assert(near(s.avg, 110) && s.posted === 25 && s.unposted === 0, `posting R1 should leave 25 @ 110, got ${JSON.stringify(s)}`);
    assert(vr.type === 'issue' && near(Number(vr.unit_cost), 110), `R1 should be a stock issue at 110, got ${JSON.stringify(vr)}`);
    const r1Entry = (await q(client, `SELECT l.debit, l.credit, a.code FROM purchase_invoices p JOIN journal_entry_lines l ON l.entry_id = p.posted_journal_entry_id JOIN chart_of_accounts a ON a.id = l.account_id WHERE p.id=$1`, [r1])).rows;
    const cashDebit = r1Entry.find((line: any) => line.code === '1100');
    assert(cashDebit && Number(cashDebit.debit) > 0, `R1 entry should debit cash (refund), got ${JSON.stringify(r1Entry)}`);
    const tooMuch = await refusal(() => savePurchase('R2', [{ quantity: 100, unitPrice: 1 }], 'return'));
    assert(tooMuch.includes('أقل من الكمية المرتجعة'), `returning more than in stock should be refused, got: ${tooMuch || 'allowed'}`);
    pass('purchase return: stock issue at avg 110, average unchanged, cash debited; over-return refused');

    const returnReceiptBook = await createJournal('stock_receipt_items', 'RR', {
      issuanceConfig: { journalEntryType: 'journal_entry', journalBookId: cogsBook },
      inventoryAccountId: acc.get('1300'), cogsAccountId: acc.get('5100'),
    });
    const returnBook = await createJournal('sales_return', 'RT', {
      paymentTypesConfig: { types: [{ id: 'cash', codeEn: 'cash' }], accountLinks: [
        { accountId: acc.get('1100'), postingName: 'CASH_AMOUNT', postingSide: 'credit', description: 'Cash' },
        { accountId: acc.get('4100'), postingName: 'NETSALES', postingSide: 'debit', description: 'Sales' },
        { accountId: acc.get('2200'), postingName: 'TAX', postingSide: 'debit', description: 'VAT' },
      ] },
      issuanceConfig: { journalEntryType: 'journal_entry', journalBookId: salesEntryBook,
        inventoryDocType: 'stock_receipt_items', inventoryDocBookId: returnReceiptBook },
    });
    // 4. A sales return comes back at the original sale's cost and moves the average.
    const s1 = Number((await caller.salesInvoices.create(salePayload('S1', 5) as any)).id);
    await caller.posting.postSalesInvoice({ invoiceId: s1 });
    const p3 = await savePurchase('P3', [{ quantity: 10, unitPrice: 230 }]);
    await caller.posting.postPurchaseInvoice({ invoiceId: p3 });
    assert(near((await stock()).avg, 150), `20 @ 110 + 10 @ 230 should give 150, got ${(await stock()).avg}`);
    const sr1 = Number((await caller.salesInvoices.create(salePayload('SR1', 5, {
      invoiceType: 'return', sourceDocumentId: s1, journalId: returnBook, notes: 'cost test return',
    }) as any)).id);
    await caller.posting.postSalesInvoice({ invoiceId: sr1 });
    const vs = await voucherOf('sales_return', sr1);
    s = await stock();
    const expectedAfterReturn = (30 * 150 + 5 * 110) / 35;
    assert(vs && vs.type === 'receipt' && near(Number(vs.unit_cost), 110), `SR1 should come back at S1's cost 110, got ${JSON.stringify(vs)}`);
    assert(near(s.avg, Number(expectedAfterReturn.toFixed(4))), `SR1 should move avg to ${expectedAfterReturn.toFixed(4)}, got ${s.avg}`);
    await caller.posting.unpostSalesInvoice({ invoiceId: sr1, reason: 'cost test' });
    assert(near((await stock()).avg, 150), `unposting SR1 should restore 150, got ${(await stock()).avg}`);
    pass(`sales return at original cost 110: avg 150 -> ${expectedAfterReturn.toFixed(4)}; unpost restores 150`);

    // 5. A purchase order moves nothing; it posts as every document does, still moving nothing,
    //    and an invoice made from it waits for it.
    const before = await stock();
    const o1 = await savePurchase('O1', [{ quantity: 10, unitPrice: 1 }], 'order');
    s = await stock();
    assert(s.qty === before.qty && s.unposted === before.unposted, `a purchase order must not move stock, got ${JSON.stringify(s)}`);
    const fromOrder = await savePurchase('I-O1', [{ quantity: 1, unitPrice: 1 }]);
    await q(client, "UPDATE purchase_invoices SET based_on_type = 'purchase_order', based_on_number = 'O1' WHERE id = $1", [fromOrder]);
    const early = await refusal(() => caller.posting.postPurchaseInvoice({ invoiceId: fromOrder }));
    assert(early.includes('رحّل أمر الشراء O1'), `an invoice from an unposted order should wait for it, got: ${early || 'posted'}`);
    await caller.purchases.delete({ id: fromOrder });
    await caller.posting.postPurchaseInvoice({ invoiceId: o1 });
    const [orderRow] = (await q(client, 'SELECT is_posted, posted_journal_entry_id FROM purchase_invoices WHERE id = $1', [o1])).rows;
    s = await stock();
    assert(orderRow.is_posted === true && orderRow.posted_journal_entry_id === null && s.qty === before.qty && s.unposted === before.unposted,
      `a posted order should move nothing, got ${JSON.stringify({ orderRow, s })}`);
    await caller.posting.unpostPurchaseInvoice({ invoiceId: o1, reason: 'cost test' });
    pass('purchase order: no stock effect; posts and unposts with no entry; an invoice from it waits for it');

    // 5b. The same in sales: a sales order (and quotation) moves neither stock nor cost, posts with no entry,
    //     and a sale made from it waits for it.
    const beforeSale = await stock();
    const so1 = Number((await caller.salesInvoices.create(salePayload('SO1', 3, { invoiceType: 'order', paidAmount: '0', remainingAmount: '3000', paymentMethod: 'credit', paymentBreakdown: undefined }) as any)).id);
    s = await stock();
    assert(s.qty === beforeSale.qty && near(s.avg, beforeSale.avg), `a sales order must not move stock, got ${JSON.stringify(s)}`);
    const fromSalesOrder = Number((await caller.salesInvoices.create(salePayload('S-SO1', 1) as any)).id);
    // The order's number is its book's, whatever the payload said.
    const soNumber = String((await q(client, 'SELECT invoice_number FROM sales_invoices WHERE id = $1', [so1])).rows[0].invoice_number);
    await q(client, "UPDATE sales_invoices SET based_on_type = 'order', based_on_number = $2 WHERE id = $1", [fromSalesOrder, soNumber]);
    const earlySale = await refusal(() => caller.posting.postSalesInvoice({ invoiceId: fromSalesOrder }));
    assert(earlySale.includes(`رحّل أمر البيع ${soNumber}`), `a sale from an unposted order should wait for it, got: ${earlySale || 'posted'}`);
    // The sale from it is saved, so it counts in the saved stock: the order's posting is measured from here.
    const withSale = await stock();
    await caller.posting.postSalesInvoice({ invoiceId: so1 });
    const [salesOrderRow] = (await q(client, 'SELECT is_posted, posted_journal_entry_id FROM sales_invoices WHERE id = $1', [so1])).rows;
    s = await stock();
    assert(salesOrderRow.is_posted === true && salesOrderRow.posted_journal_entry_id === null && s.qty === withSale.qty && s.posted === withSale.posted && near(s.avg, withSale.avg),
      `a posted sales order should move nothing, got ${JSON.stringify({ salesOrderRow, s })}`);
    await caller.posting.postSalesInvoice({ invoiceId: fromSalesOrder });
    const heldOrder = await refusal(() => caller.posting.unpostSalesInvoice({ invoiceId: so1, reason: 'cost test' }));
    assert(heldOrder.includes('فك ترحيل') && heldOrder.includes('مبني على هذا المستند'), `an order a posted sale was made from should stay posted, got: ${heldOrder || 'unposted'}`);
    await caller.posting.unpostSalesInvoice({ invoiceId: fromSalesOrder, reason: 'cost test' });
    await caller.posting.unpostSalesInvoice({ invoiceId: so1, reason: 'cost test' });
    await caller.salesInvoices.delete({ id: fromSalesOrder });
    pass('sales order: no stock or cost effect; posts and unposts with no entry; a sale from it waits for it, and holds it posted');

    // 6. A manual stock receipt moves the average with the same formula.
    s = await stock();
    await caller.stockVouchers.create({ type: 'receipt', warehouseId, branchId,
      items: [{ productId, productName: 'Cost Item', quantity: '10', unitCost: '300', totalCost: '3000' }] } as any);
    const after = await stock();
    const expectedManual = (s.posted * s.avg + 10 * 300) / (s.posted + 10);
    assert(near(after.avg, Number(expectedManual.toFixed(4))), `manual receipt 10 @ 300 on ${s.posted} @ ${s.avg} should give ${expectedManual.toFixed(4)}, got ${after.avg}`);
    pass(`manual receipt 10 @ 300: avg ${s.avg} -> ${after.avg}`);

    // 7. «خصم المخزون عند السند المخزني» (0184): the sales book moves stock by the vouchers made from its invoices.
    await q(client, "UPDATE document_journals SET stock_at = 'voucher' WHERE id = $1", [salesBook]);
    let before7 = await stock();
    const s7 = Number((await caller.salesInvoices.create(salePayload('S7', 4) as any)).id);
    s = await stock();
    assert(s.qty === before7.qty && s.unposted === before7.unposted, `a sale on a voucher book must not move stock when saved, got ${JSON.stringify(s)}`);
    await caller.posting.postSalesInvoice({ invoiceId: s7 });
    s = await stock();
    assert(s.qty === before7.qty && s.posted === before7.posted && !(await voucherOf('sales_invoice', s7)), `posting it must move nothing, got ${JSON.stringify(s)}`);
    const left = await caller.stockVouchers.documentStock({ table: 'sales', id: s7 });
    assert(left.lines.length === 1 && left.lines[0].remaining === 4 && left.voucherType === 'issue', `it should have 4 left to deliver, got ${JSON.stringify(left)}`);
    const d1 = await caller.stockVouchers.createFromDocument({ table: 'sales', id: s7, date: '2026-12-06', lines: [{ productId, quantity: 3 }] });
    const over = await refusal(() => caller.stockVouchers.createFromDocument({ table: 'sales', id: s7, date: '2026-12-06', lines: [{ productId, quantity: 2 }] }));
    assert(over.includes('المتبقي 1'), `delivering more than is left should be refused, got: ${over || 'saved'}`);
    if (!d1.isPosted) await caller.stockVouchers.post({ id: d1.id });
    s = await stock();
    const [d1Row] = (await q(client, 'SELECT v.is_posted, v.generated_journal_entry_id, i.unit_cost FROM stock_vouchers v JOIN stock_voucher_items i ON i.voucher_id = v.id WHERE v.id = $1', [d1.id])).rows;
    assert(s.qty === before7.qty - 3 && s.posted === before7.posted - 3 && near(s.avg, before7.avg), `the delivery of 3 should take 3 out at the average, got ${JSON.stringify(s)}`);
    assert(d1Row.is_posted && d1Row.generated_journal_entry_id && near(Number(d1Row.unit_cost), before7.avg), `the delivery should post at the average with its cost entry, got ${JSON.stringify(d1Row)}`);
    const [cogs] = (await q(client, "SELECT SUM(debit) AS d FROM journal_entry_lines WHERE entry_id = $1 AND account_id = $2", [d1Row.generated_journal_entry_id, acc.get('5100')])).rows;
    assert(near(Number(cogs.d), 3 * before7.avg), `its entry should debit cost of sales 3 x avg, got ${cogs.d}`);
    const heldSale = await refusal(() => caller.posting.unpostSalesInvoice({ invoiceId: s7, reason: 'cost test' }));
    assert(heldSale.includes('فك ترحيل السند المخزني'), `the sale should stay posted while its delivery is, got: ${heldSale || 'unposted'}`);
    assert((await caller.stockVouchers.documentStock({ table: 'sales', id: s7 })).lines[0].remaining === 1, 'one should be left after delivering 3');
    await caller.stockVouchers.unpost({ id: d1.id });
    await caller.stockVouchers.delete({ id: d1.id });
    assert((await stock()).qty === before7.qty, 'deleting the delivery should give the 3 back');
    await caller.posting.unpostSalesInvoice({ invoiceId: s7, reason: 'cost test' });
    await caller.salesInvoices.delete({ id: s7 });
    await q(client, "UPDATE document_journals SET stock_at = 'invoice' WHERE id = $1", [salesBook]);
    pass('sales by stock vouchers: the invoice moves nothing; a delivery up to what is left takes the stock out at the average with its cost entry; the sale waits for it');

    // 8. The same for purchases: the purchase comes in by its «سند توريد مخزني», at its net price.
    await q(client, "UPDATE document_journals SET stock_at = 'voucher' WHERE id = $1", [purchaseBook]);
    before7 = await stock();
    const p8 = await savePurchase('P8', [{ quantity: 10, unitPrice: 200 }]);
    await caller.posting.postPurchaseInvoice({ invoiceId: p8 });
    s = await stock();
    assert(s.qty === before7.qty && s.posted === before7.posted && near(s.avg, before7.avg) && !(await voucherOf('purchase_invoice', p8)), `a purchase on a voucher book must move nothing, got ${JSON.stringify(s)}`);
    const rv8 = await caller.stockVouchers.createFromDocument({ table: 'purchase', id: p8, date: '2026-12-06', lines: [{ productId, quantity: 10 }] });
    if (!rv8.isPosted) await caller.stockVouchers.post({ id: rv8.id });
    s = await stock();
    const expected8 = (before7.posted * before7.avg + 10 * 200) / (before7.posted + 10);
    assert(s.posted === before7.posted + 10 && near(s.avg, Number(expected8.toFixed(4))), `the receipt should bring 10 in at 200: avg ${expected8.toFixed(4)}, got ${JSON.stringify(s)}`);
    const editRefused = await refusal(() => caller.purchases.delete({ id: p8 }));
    assert(editRefused.includes('صدر منه السند المخزني') || editRefused.includes('مرحَّل'), `a purchase with a receipt made from it keeps its lines, got: ${editRefused || 'deleted'}`);
    await caller.stockVouchers.unpost({ id: rv8.id });
    await caller.stockVouchers.delete({ id: rv8.id });
    await caller.posting.unpostPurchaseInvoice({ invoiceId: p8, reason: 'cost test' });
    await caller.purchases.delete({ id: p8 });
    assert(near((await stock()).avg, before7.avg), 'all undone, the average is back');
    await q(client, "UPDATE document_journals SET stock_at = 'invoice' WHERE id = $1", [purchaseBook]);
    pass('purchases by stock vouchers: the invoice moves nothing; its receipt brings the stock in at the net price and moves the average');

    console.log('[cost-documents] COST BY DOCUMENT TYPE ACCEPTANCE = PASS');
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
