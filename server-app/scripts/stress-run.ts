/**
 * The program under load, as a shop over two years: items, customers and suppliers, purchases into four
 * branches, transfers (into a branch that receives by approval too), manual receipts, 30,000 sales invoices
 * of every kind (cash, card, on account, split, discounts, several lines), returns and credit notes, receipts
 * from customers and payments to suppliers, an anonymised bank statement as entries, posting by day for most of
 * the period and leaving the last weeks saved, then the year's closing. Everything goes through the program's
 * own procedures, as the screens call them; a refusal is counted with its message, not hidden.
 *
 * Usage: STRESS_URL=postgresql://onesoft_dev@127.0.0.1:5440/onesoft_dev_sync_stress
 *        node node_modules/tsx/dist/cli.mjs scripts/stress-run.ts [invoices=30000]
 * Writes its progress and its findings to C:/OneSoftDev/logs/stress-run.log and stress-report.json.
 */
import fs from 'node:fs';
import pg from 'pg';

const url = process.env.STRESS_URL;
if (!url || !/stress/.test(url)) throw new Error('STRESS_URL must name the stress database');
process.env.DATABASE_URL = url;
const TOTAL = Number(process.argv[2] ?? 30000);
const LOG = 'C:/OneSoftDev/logs/stress-run.log';
const REPORT = 'C:/OneSoftDev/logs/stress-report.json';
fs.writeFileSync(LOG, '');
const log = (...parts: unknown[]) => { const line = `[${new Date().toISOString().slice(11, 19)}] ${parts.join(' ')}`; console.log(line); fs.appendFileSync(LOG, line + '\n'); };

// A fixed seed, so a run can be repeated.
let seed = 20261219;
const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const pick = <T,>(list: T[]) => list[Math.floor(rand() * list.length)];
const int = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const day = (d: Date) => d.toISOString().slice(0, 10);

// Findings: every refusal by its message, every procedure's time.
const errors = new Map<string, { count: number; sample: string; first: string }>();
const timing = new Map<string, { n: number; ms: number; max: number }>();
async function act<T>(name: string, what: string, fn: () => Promise<T>): Promise<T | null> {
  const t = performance.now();
  try {
    const out = await fn();
    const ms = performance.now() - t;
    const s = timing.get(name) ?? { n: 0, ms: 0, max: 0 }; s.n++; s.ms += ms; s.max = Math.max(s.max, ms); timing.set(name, s);
    return out;
  } catch (e) {
    let message = (e as Error).message ?? String(e);
    try { const z = JSON.parse(message); if (Array.isArray(z)) message = z.map((x: any) => `${(x.path ?? []).join('.')}: ${x.message}`).join('؛ '); } catch { /* plain text */ }
    message = message.split('\n').slice(0, 2).join(' | ').slice(0, 300);
    const key = `${name}: ${message.replace(/\d+(\.\d+)?/g, 'N')}`;
    const entry = errors.get(key) ?? { count: 0, sample: message, first: what };
    entry.count++; errors.set(key, entry);
    if (entry.count <= 2) log('  ✗', name, what, '→', message);
    return null;
  }
}
function report(extra: Record<string, unknown> = {}) {
  fs.writeFileSync(REPORT, JSON.stringify({
    errors: [...errors.entries()].map(([k, v]) => ({ where: k, ...v })).sort((a, b) => b.count - a.count),
    timing: Object.fromEntries([...timing.entries()].map(([k, v]) => [k, { calls: v.n, avgMs: Math.round(v.ms / v.n), maxMs: Math.round(v.max), totalS: Math.round(v.ms / 1000) }])),
    ...extra,
  }, null, 2));
}

async function main() {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const q = async (text: string, values: unknown[] = []) => (await client.query(text, values)).rows;

  const [{ appRouter }, { createCallerFactory }] = await Promise.all([import('../src/routers/index.js'), import('../src/trpc.js')]);
  const caller = createCallerFactory(appRouter)({ req: {} as any, res: {} as any, user: { id: 1, orgId: 1, role: 'admin', username: 'ADMIN', name: 'المدير', extraPermissions: null } as any }) as any;
  const started = Date.now();

  // ─── 0. The year: 2025 and 2026, so 2025 can be closed ───
  log('السنة المالية:', JSON.stringify(await caller.fiscalPeriods.years()));
  const years = await caller.fiscalPeriods.years() as Array<{ from: string; to: string }>;
  const first = [...years].sort((a, b) => a.from.localeCompare(b.from))[0];
  if (first.from > '2025-01-01') {
    await act('fiscal.setYearDates', first.to, () => caller.fiscalPeriods.setYearDates({ end: first.to, from: '2025-01-01', to: '2025-12-31' }));
    const after = await caller.fiscalPeriods.years() as Array<{ from: string; to: string }>;
    if (!after.some((y) => y.to === '2026-12-31')) await act('fiscal.addYear', '', () => caller.fiscalPeriods.addYear());
    log('بعد الضبط:', JSON.stringify(await caller.fiscalPeriods.years()));
  }

  // The dev database was locked until an earlier date by earlier tests: opened from the posting settings, as an admin would.
  const settings = (await q(`SELECT closed_until, require_posted_stock FROM posting_settings WHERE org_id = 1`))[0];
  if (settings?.closed_until) { await act('postingEngine.setSettings', 'open', () => caller.postingEngine.setSettings({ closedUntil: null, requirePostedStock: !!settings.require_posted_stock })); log('فتح الفترة المقفولة حتى', day(new Date(settings.closed_until))); }

  // ─── 1. Master data ───
  const vat = (await q(`SELECT id FROM tax_definitions WHERE org_id = 1 AND value::numeric = 15 ORDER BY id LIMIT 1`))[0]?.id ?? null;
  const groups = ['مواد غذائية', 'مشروبات', 'منظفات', 'ألبان', 'معلبات', 'حلويات', 'أدوات منزلية', 'خضار وفاكهة'];
  const have = Number((await q(`SELECT count(*)::int AS n FROM products WHERE org_id = 1 AND code LIKE 'ST-%'`))[0].n);
  if (!have) {
    for (let i = 1; i <= 150; i++) {
      const cost = r2(2 + rand() * 200);
      const price = r2(cost * (1.2 + rand() * 0.5));
      await q(`INSERT INTO products (org_id, code, name, unit, item_type, sale_price, purchase_price, tax_id, is_active)
        VALUES (1, $1, $2, 'حبة', 'stock', $3, $4, $5, true)`, [`ST-${String(i).padStart(3, '0')}`, `${pick(groups)} — صنف ${i}`, price, cost, rand() < 0.85 ? vat : null]);
    }
  }
  const products = await q(`SELECT id, code, name, sale_price::float AS price, purchase_price::float AS cost, tax_id FROM products WHERE org_id = 1 AND code LIKE 'ST-%' ORDER BY id`);
  log('الأصناف:', products.length);

  const booksEarly = await q(`SELECT id, doc_type, warehouse_id FROM document_journals WHERE org_id = 1 AND doc_type IN ('customers_journal', 'suppliers_journal')`);
  const custBook = (i: number) => booksEarly.filter((b) => b.doc_type === 'customers_journal')[i % 4]?.id;
  // Only branch 1's suppliers book has its control account in this database (the others are refused, as they should be).
  const supBook = (_i: number) => booksEarly.filter((b) => b.doc_type === 'suppliers_journal').sort((a, b) => (a.warehouse_id ?? 9) - (b.warehouse_id ?? 9))[0]?.id;
  let customers = await q(`SELECT id, name FROM customers WHERE org_id = 1 AND name LIKE 'عميل اختبار%'`);
  for (let i = customers.length + 1; i <= 300; i++) await act('customers.create', String(i), () => caller.customers.create({ journalId: custBook(i), name: `عميل اختبار ${i}`, phone: `05${String(10000000 + i)}`, customerType: i % 7 ? 'individual' : 'organization' }));
  customers = await q(`SELECT id, name, account_id FROM customers WHERE org_id = 1 AND name LIKE 'عميل اختبار%' ORDER BY id`);
  const supParent = (await q(`SELECT id, code, name FROM chart_of_accounts WHERE org_id = 1 AND is_parent AND name ~ 'موردين|الموردون|موردون' ORDER BY length(code) DESC, code LIMIT 1`))[0];
  if (supParent) { const fixed = await q(`UPDATE document_journals SET party_parent_account_id = $1 WHERE org_id = 1 AND doc_type = 'suppliers_journal' AND party_parent_account_id IS NULL RETURNING id`, [supParent.id]); if (fixed.length) log('ضبط الحساب التجميعي لدفاتر الموردين:', supParent.code, supParent.name, '— دفاتر', fixed.length); }
  let suppliers = await q(`SELECT id, name FROM suppliers WHERE org_id = 1 AND name LIKE 'مورد اختبار%'`);
  for (let i = suppliers.length + 1; i <= 30; i++) await act('suppliers.create', String(i), () => caller.suppliers.create({ journalId: supBook(i), name: `مورد اختبار ${i}` }));
  suppliers = await q(`SELECT id, name FROM suppliers WHERE org_id = 1 AND name LIKE 'مورد اختبار%' ORDER BY id`);
  log('العملاء:', customers.length, 'الموردون:', suppliers.length);

  // The books of each branch.
  const books = await q(`SELECT id, doc_type, warehouse_id, code FROM document_journals WHERE org_id = 1 AND is_active IS NOT FALSE`);
  const book = (docType: string, wh: number, code?: RegExp) => books.find((b) => b.doc_type === docType && b.warehouse_id === wh && (!code || code.test(b.code)))?.id;
  const branches = [1, 2, 3, 4];
  const acc = async (code: string) => (await q(`SELECT id FROM chart_of_accounts WHERE org_id = 1 AND code = $1`, [code]))[0]?.id;
  const cashOf: Record<number, number> = { 1: await acc('110101'), 2: await acc('110102'), 3: await acc('110103'), 4: await acc('110104') };
  const bank = await acc('110201');
  const receivable = await acc('110301');
  const payables = (await q(`SELECT id FROM chart_of_accounts WHERE org_id = 1 AND code LIKE '2101%' AND NOT is_parent ORDER BY code LIMIT 1`))[0]?.id;
  const expense = async (pattern: string) => (await q(`SELECT id FROM chart_of_accounts WHERE org_id = 1 AND NOT is_parent AND name ~ $1 ORDER BY code LIMIT 1`, [pattern]))[0]?.id;
  const accounts = {
    bankFees: await expense('عمولات|مصاريف بنك|رسوم بنك') ?? await expense('مصاريف'),
    salaries: await expense('رواتب|أجور') ?? await expense('مصاريف'),
    utilities: await expense('اتصالات|كهرباء|خدمات') ?? await expense('مصاريف'),
    fuel: await expense('وقود|محروقات|سيارات') ?? await expense('مصاريف'),
    other: await expense('مصاريف عمومية|نثرية|متنوعة') ?? await expense('مصاريف'),
    cardClearing: await acc('110103'),
  };
  log('الحسابات:', JSON.stringify({ cashOf, bank, receivable, payables, ...accounts }));

  // Stock this run knows of, by branch and item, so sales ask for what is there (a refusal still counts).
  const stock = new Map<string, number>();
  const key = (wh: number, p: number) => `${wh}:${p}`;
  for (const r of await q(`SELECT warehouse_id, product_id, quantity::float AS q FROM inventory WHERE org_id = 1`)) stock.set(key(r.warehouse_id, r.product_id), r.q);
  const has = (wh: number, p: number) => stock.get(key(wh, p)) ?? 0;
  const move = (wh: number, p: number, n: number) => stock.set(key(wh, p), has(wh, p) + n);

  const lineOf = (p: any, qty: number, price: number, discPct: number) => {
    const base = r2(qty * price);
    const disc = r2(base * discPct / 100);
    const net = r2(base - disc);
    const taxPct = p.tax_id ? 15 : 0;
    const tax = r2(net * taxPct / 100);
    return { productId: p.id, ...(p.tax_id ? { taxId: p.tax_id } : {}), productCode: p.code, productName: p.name, unit: 'حبة',
      quantity: String(qty), unitPrice: String(price), discountPercent: String(discPct), discountAmount: disc.toFixed(2),
      taxPercent: String(taxPct), taxAmount: tax.toFixed(2), total: r2(net + tax).toFixed(2), _net: net, _tax: tax, _disc: disc };
  };
  const strip = (lines: any[]) => lines.map(({ _net, _tax, _disc, ...l }) => l);
  const sums = (lines: any[]) => {
    // As the screens send it: the subtotal before the discount, the discount, the tax, the total after both.
    const discount = r2(lines.reduce((s, l) => s + l._disc, 0));
    const subtotal = r2(lines.reduce((s, l) => s + l._net + l._disc, 0));
    const tax = r2(lines.reduce((s, l) => s + l._tax, 0));
    return { subtotal, tax, discount, total: r2(subtotal - discount + tax) };
  };

  // ─── 2. Two years, month by month ───
  const months: Array<{ from: Date; to: Date }> = [];
  for (let y = 2025; y <= 2026; y++) for (let m = 0; m < 12; m++) {
    const from = new Date(Date.UTC(y, m, 1)); let to = new Date(Date.UTC(y, m + 1, 0));
    if (day(to) > '2026-12-18') to = new Date(Date.UTC(2026, 11, 18));
    if (day(from) <= '2026-12-18') months.push({ from, to });
  }
  // STRESS_MONTHS: a trial over the first months only.
  months.splice(Number(process.env.STRESS_MONTHS ?? 99));
  const perMonth = Math.ceil(TOTAL / 24);
  const counts: Record<string, number> = {};
  const count = (k: string) => { counts[k] = (counts[k] ?? 0) + 1; };
  const sales: Array<{ id: number; number: string; wh: number; date: string; customerId?: number; lines: any[]; credit: number }> = [];
  let made = 0;

  for (const { from, to } of months) {
    const days = Math.round((to.getTime() - from.getTime()) / 86400000) + 1;
    const dateIn = () => day(new Date(from.getTime() + int(0, days - 1) * 86400000));
    const label = day(from).slice(0, 7);
    const t0 = Date.now();

    // Purchases: each branch buys every item about once a month, on account or in cash.
    for (const wh of branches) {
      const shuffled = [...products].sort(() => rand() - 0.5);
      for (let k = 0; k < 10; k++) {
        const chosen = shuffled.slice(k * 15, k * 15 + 15);
        const lines = chosen.map((p) => lineOf(p, int(25, 60), r2(p.cost * (0.95 + rand() * 0.1)), rand() < 0.2 ? 5 : 0));
        const s = sums(lines);
        const onAccount = rand() < 0.6;
        const sup = pick(suppliers);
        const res = await act('purchases.create', `${label} ${wh}`, () => caller.purchases.create({
          invoiceNumber: '', invoiceType: 'invoice', invoiceDate: dateIn(), warehouseId: wh, journalId: book('purchase_invoice', wh), supplierId: sup.id,
          subtotal: s.subtotal.toFixed(2), discountAmount: s.discount.toFixed(2), taxAmount: s.tax.toFixed(2), total: s.total.toFixed(2),
          paidAmount: onAccount ? '0' : s.total.toFixed(2), remainingAmount: onAccount ? s.total.toFixed(2) : '0',
          paymentMethod: onAccount ? 'credit' : 'cash', status: 'confirmed', items: strip(lines),
        }));
        if (res) { count('purchase'); for (const l of lines) move(wh, l.productId, Number(l.quantity)); }
      }
      // A purchase return now and then.
      if (rand() < 0.5) {
        const p = pick(products); const n = Math.min(5, Math.floor(has(wh, p.id)));
        if (n > 0) {
          const lines = [lineOf(p, n, p.cost, 0)]; const s = sums(lines);
          const res = await act('purchases.return', `${label} ${wh}`, () => caller.purchases.create({
            invoiceNumber: '', invoiceType: 'return', invoiceDate: dateIn(), warehouseId: wh, journalId: book('purchase_return', wh), supplierId: pick(suppliers).id,
            subtotal: s.subtotal.toFixed(2), discountAmount: '0', taxAmount: s.tax.toFixed(2), total: s.total.toFixed(2), paidAmount: s.total.toFixed(2),
            paymentMethod: 'cash', status: 'confirmed', items: strip(lines),
          }));
          if (res) { count('purchase_return'); move(wh, p.id, -n); }
        }
      }
    }

    // Manual receipts and transfers between branches (into branch 2 by approval).
    for (let k = 0; k < 8; k++) {
      const wh = pick(branches); const p = pick(products); const n = int(5, 20);
      const res = await act('stockVouchers.receipt', label, () => caller.stockVouchers.create({ type: 'receipt', warehouseId: wh, voucherDate: dateIn(), reason: 'توريد يدوي — اختبار',
        items: [{ productId: p.id, productName: p.name, quantity: String(n), unitCost: String(p.cost), totalCost: r2(n * p.cost).toFixed(2) }] }));
      if (res) { count('stock_receipt'); move(wh, p.id, n); }
    }
    // Transfers between every pair of branches, four a month each way, of one to four items (into branch 2 by approval).
    for (const fromWh of branches) for (const toWh of branches) {
      if (fromWh === toWh) continue;
      for (let k = 0; k < 4; k++) {
        const items = [...products].sort(() => rand() - 0.5).filter((x) => has(fromWh, x.id) > 20).slice(0, int(1, 4))
          .map((x) => ({ p: x, n: Math.min(int(3, 12), Math.floor(has(fromWh, x.id) - 10)) })).filter((x) => x.n > 0);
        if (!items.length) { count('transfer_no_stock'); continue; }
        const res = await act('stockVouchers.transfer', `${label} ${fromWh}→${toWh}`, () => caller.stockVouchers.create({ type: 'transfer', warehouseId: fromWh, toWarehouseId: toWh, voucherDate: dateIn(),
          reason: 'تحويل — اختبار', items: items.map(({ p, n }) => ({ productId: p.id, productName: p.name, quantity: String(n), unitCost: '0', totalCost: '0' })) })) as any;
        if (!res) continue;
        count('transfer');
        const moved = () => { for (const { p, n } of items) { move(fromWh, p.id, -n); move(toWh, p.id, n); } };
        const row = (await q(`SELECT receipt_status FROM stock_vouchers WHERE id = $1`, [res.id]))[0];
        if (row?.receipt_status === 'pending') {
          const seen = (await q(`SELECT id FROM stock_voucher_items WHERE voucher_id = $1`, [res.id])).map((r) => Number(r.id));
          if (rand() < 0.9) {
            const ok = await act('stockVouchers.acceptIncoming', String(res.id), () => caller.stockVouchers.acceptIncoming({ id: res.id, seen, note: 'استلام — اختبار' }));
            if (ok) { count('transfer_accepted'); moved(); }
          } else {
            const ok = await act('stockVouchers.rejectIncoming', String(res.id), () => caller.stockVouchers.rejectIncoming({ id: res.id, seen, reason: 'رفض — اختبار' }));
            if (ok) {
              count('transfer_rejected');
              // The sender, told why, deletes it (or would edit and send it again).
              const gone = await act('stockVouchers.delete', String(res.id), () => caller.stockVouchers.delete({ id: res.id }));
              if (gone) count('transfer_deleted_after_reject');
            }
          }
        } else moved();
      }
    }

    // Sales: the month's share of the invoices, of every kind.
    for (let k = 0; k < perMonth && made < TOTAL; k++) {
      // The four branches in turn, so each sells a quarter of the invoices.
      const wh = branches[k % 4];
      const n = rand() < 0.5 ? int(1, 2) : int(3, 7);
      const chosen = [...products].sort(() => rand() - 0.5).filter((p) => has(wh, p.id) >= 1 || wh === 1).slice(0, n);
      if (!chosen.length) continue;
      const lines = chosen.map((p) => lineOf(p, int(1, Math.min(6, Math.max(1, Math.floor(has(wh, p.id) / 2) || 1))), p.price, rand() < 0.15 ? pick([2, 5, 10]) : 0));
      const s = sums(lines);
      const kind = rand();
      // The sales books of branches 2, 3 and 4 require a customer on every invoice; branch 1 sells to walk-ins too.
      const customer = rand() < 0.55 || wh !== 1 ? pick(customers) : null;
      let payment: Record<string, unknown>;
      if (kind < 0.45 || (!customer && kind >= 0.75)) payment = { paymentMethod: 'cash', paymentBreakdown: { CASH: s.total }, paidAmount: s.total.toFixed(2), remainingAmount: '0' };
      else if (kind < 0.75) payment = { paymentMethod: 'bank', paymentBreakdown: { CARD: s.total }, paidAmount: s.total.toFixed(2), remainingAmount: '0' };
      else if (kind < 0.9) payment = { paymentMethod: 'credit', paymentBreakdown: null, paidAmount: '0', remainingAmount: s.total.toFixed(2) };
      else { const cash = r2(s.total * 0.4); payment = { paymentMethod: 'cash', paymentBreakdown: { CASH: cash, CARD: r2(s.total - cash) }, paidAmount: s.total.toFixed(2), remainingAmount: '0' }; }
      const date = dateIn();
      const res = await act('salesInvoices.create', `${label} #${made + 1} ${payment.paymentMethod}${payment.paymentBreakdown ? ' ' + Object.keys(payment.paymentBreakdown as object).join('+') : ''} فرع ${wh}`, () => caller.salesInvoices.create({
        invoiceNumber: '', invoiceType: 'sale', invoiceDate: date, warehouseId: wh, journalId: book('sales_invoice', wh),
        ...(customer ? { customerId: customer.id, customerName: customer.name } : { customerName: 'عميل نقدي' }),
        currency: 'SAR', exchangeRate: '1', subtotal: s.subtotal.toFixed(2), discountPercent: '0', discountAmount: s.discount.toFixed(2),
        taxAmount: s.tax.toFixed(2), total: s.total.toFixed(2), status: 'confirmed', items: strip(lines), ...payment,
      })) as any;
      made++;
      if (res) {
        count('sale');
        for (const l of lines) move(wh, l.productId, -Number(l.quantity));
        sales.push({ id: Number(res.id), number: String(res.invoiceNumber ?? ''), wh, date, customerId: customer?.id, lines, credit: payment.paymentMethod === 'credit' ? s.total : 0 });
      }
    }
    // The month is posted (to the end of October 2026), so its invoices can take returns, which need a posted original.
    const recent = sales.slice(-perMonth);
    const postable = day(from) <= '2026-10-31';
    if (postable) {
      const res = await act('dailyPosting.run', label, () => caller.dailyPosting.run({ fromDate: day(from), toDate: day(to) })) as any;
      if (res) counts.posted = (counts.posted ?? 0) + Number(res.postedCount ?? 0);
    }
    // Returns (about 4%) and credit notes (about 1%) on this month's invoices.
    if (postable) {
    for (let k = 0; k < Math.round(perMonth * 0.04); k++) {
      const orig = pick(recent); if (!orig) break;
      const l = orig.lines[0]; const qty = Math.max(1, Math.floor(Number(l.quantity) / 2));
      const p = products.find((x) => x.id === l.productId);
      const lines = [lineOf(p, qty, Number(l.unitPrice), Number(l.discountPercent))]; const s = sums(lines);
      const res = await act('salesInvoices.return', orig.number, () => caller.salesInvoices.create({
        invoiceNumber: '', invoiceType: 'return', invoiceDate: orig.date, warehouseId: orig.wh, journalId: book('sales_return', orig.wh),
        ...(orig.customerId ? { customerId: orig.customerId } : { customerName: 'عميل نقدي' }), basedOnType: 'sale', basedOnNumber: orig.number, sourceDocumentId: orig.id,
        currency: 'SAR', exchangeRate: '1', subtotal: s.subtotal.toFixed(2), discountAmount: s.discount.toFixed(2), taxAmount: s.tax.toFixed(2), total: s.total.toFixed(2),
        paymentMethod: 'cash', paymentBreakdown: { CASH: s.total }, paidAmount: s.total.toFixed(2), remainingAmount: '0', status: 'confirmed', notes: 'مرتجع من العميل — اختبار', items: strip(lines),
      }));
      if (res) { count('sales_return'); move(orig.wh, p.id, qty); }
    }
    for (let k = 0; k < Math.round(perMonth * 0.01); k++) {
      const orig = recent.find((x) => x.customerId && rand() < 0.3); if (!orig) break;
      const l = orig.lines[0]; const p = products.find((x) => x.id === l.productId);
      const lines = [lineOf(p, 1, r2(Number(l.unitPrice) * 0.1), 0)]; const s = sums(lines);
      const res = await act('salesInvoices.creditNote', orig.number, () => caller.salesInvoices.create({
        invoiceNumber: '', invoiceType: 'credit_note', invoiceDate: orig.date, warehouseId: orig.wh, journalId: book('credit_note', orig.wh),
        customerId: orig.customerId, basedOnType: 'sale', basedOnNumber: orig.number, sourceDocumentId: orig.id,
        currency: 'SAR', exchangeRate: '1', subtotal: s.subtotal.toFixed(2), discountAmount: '0', taxAmount: s.tax.toFixed(2), total: s.total.toFixed(2),
        paymentMethod: 'credit', paidAmount: '0', remainingAmount: s.total.toFixed(2), status: 'confirmed', notes: 'خصم سعر — اختبار', items: strip(lines),
      }));
      if (res) count('credit_note');
    }
    }

    // Receipts from customers on account, and payments to suppliers.
    const owing = recent.filter((x) => x.credit > 0);
    for (const sale of owing.filter(() => rand() < 0.7)) {
      const wh = sale.wh;
      const own = customers.find((c) => c.id === sale.customerId)?.account_id;
      if (!own) { count('receipt_no_account'); continue; }
      const res = await act('receiptVouchers.create', sale.number, () => caller.receiptVouchers.create({
        voucherDate: new Date(`${day(to)}T09:00:00Z`), amount: r2(sale.credit * (rand() < 0.8 ? 1 : 0.5)).toFixed(2), paymentMethod: rand() < 0.5 ? 'cash' : 'bank',
        description: `تحصيل ${sale.number}`, accountId: rand() < 0.5 ? cashOf[wh] : bank, contraAccountId: own, customerId: sale.customerId,
        journalId: book('receipt_voucher', wh) ?? book('receipt_voucher', 1),
      }));
      if (res) count('receipt_voucher');
    }
    for (let k = 0; k < 6 && payables; k++) {
      const res = await act('paymentVouchers.create', label, () => caller.paymentVouchers.create({
        voucherDate: new Date(`${day(to)}T10:00:00Z`), amount: String(int(2000, 15000)), paymentMethod: 'bank', description: 'سداد مورد — اختبار',
        accountId: payables, contraAccountId: bank, supplierId: pick(suppliers).id,
      }));
      if (res) count('payment_voucher');
    }

    log(`${label}: ${Math.round((Date.now() - t0) / 1000)}ث — فواتير ${counts.sale ?? 0}/${TOTAL}`, JSON.stringify(counts));
    report({ counts, progress: label });
  }

  // ─── 3. The bank statement, anonymised: its amounts and dates as entries on the bank account ───
  const bankFile = 'C:/OneSoftDev/logs/bank-lines.json';
  if (fs.existsSync(bankFile)) {
    const lines = JSON.parse(fs.readFileSync(bankFile, 'utf8')) as Array<{ date: string; kind: string; debit: number; credit: number }>;
    const counter: Record<string, number> = { pos_in: accounts.cardClearing, merchant: accounts.cardClearing, commission: accounts.bankFees, atm: cashOf[1], purchase: payables ?? accounts.other,
      transfer_out: accounts.other, transfer_in: accounts.other, sadad: accounts.utilities, payroll: accounts.salaries, fees: accounts.bankFees, internal_in: accounts.other, atm_credit: cashOf[1] };
    const names: Record<string, string> = { pos_in: 'إيداع مبيعات الشبكة', merchant: 'تسوية بطاقات', commission: 'عمولة الشبكة', atm: 'سحب صراف — إيداع بالصندوق', purchase: 'شراء بالبطاقة — مورد',
      transfer_out: 'تحويل صادر', transfer_in: 'تحويل وارد', sadad: 'سداد فواتير', payroll: 'رواتب', fees: 'رسوم بنكية', internal_in: 'تحويل داخلي وارد', atm_credit: 'إلغاء سحب صراف' };
    for (const line of lines) {
      const amount = (line.debit || line.credit).toFixed(2);
      const other = counter[line.kind] ?? accounts.other;
      const intoBank = line.credit > 0;
      const res = await act('journal.create', `${line.date} ${line.kind}`, () => caller.journal.create({
        entryDate: line.date, description: `كشف البنك — ${names[line.kind] ?? line.kind}`, reference: 'كشف بنك', totalDebit: amount, totalCredit: amount, status: 'posted',
        journalId: book('journal_entry', 1, /^MJ/) ?? undefined,
        lines: [{ accountId: intoBank ? bank : other, debit: amount, credit: '0' }, { accountId: intoBank ? other : bank, debit: '0', credit: amount }],
      }));
      if (res) count('bank_entry');
    }
    log('كشف البنك:', counts.bank_entry ?? 0, 'قيد من', lines.length);
  } else log('كشف البنك: الملف غير موجود، تخطيت');

  // ─── 4. Posting by day: 2025 whole and 2026 to the end of October; the rest stays saved ───
  for (const { from, to } of months) {
    if (day(from) > '2026-10-31') break;
    const res = await act('dailyPosting.run', day(from).slice(0, 7), () => caller.dailyPosting.run({ fromDate: day(from), toDate: day(to) })) as any;
    log(`ترحيل ${day(from).slice(0, 7)}:`, res ? JSON.stringify({ posted: res.postedCount, failed: res.failedCount ?? res.failed?.length, completed: res.completed }) : 'فشل');
    report({ counts, progress: `posting ${day(from).slice(0, 7)}` });
  }

  // ─── 5. Closing 2025 ───
  const preview = await act('fiscal.preview', '2025', () => caller.fiscalPeriods.preview({ end: '2025-12-31' })) as any;
  log('معاينة الإقفال:', preview ? JSON.stringify({ netProfit: preview.netProfit, waiting: preview.waitingCount, unbalanced: preview.unbalanced?.length }) : 'فشل');
  const retained = preview?.retainedAccountId ?? preview?.equityAccounts?.[0]?.id;
  log('حساب الأرباح المرحلة:', JSON.stringify(preview?.equityAccounts?.find((a: any) => a.id === retained)));
  const closing = await act('fiscal.closeYear', '2025', () => caller.fiscalPeriods.closeYear({ end: '2025-12-31', retainedAccountId: retained, description: 'إقفال سنة 2025 — اختبار' })) as any;
  log('إقفال 2025:', closing ? JSON.stringify(closing) : 'فشل');
  // A sale into the closed year must be refused.
  const intoClosed = await act('closedYear.refusal', 'sale 2025-06-01', () => caller.salesInvoices.create({ invoiceNumber: '', invoiceType: 'sale', invoiceDate: '2025-06-01', warehouseId: 1, journalId: book('sales_invoice', 1),
    customerName: 'عميل نقدي', subtotal: '10', taxAmount: '0', total: '10', paidAmount: '10', paymentMethod: 'cash', paymentBreakdown: { CASH: 10 }, status: 'confirmed',
    items: [{ productId: products[0].id, productName: products[0].name, quantity: '1', unitPrice: '10', total: '10' }] }));
  log('بيع في السنة المقفلة:', intoClosed ? 'اتقبل — خطأ!' : 'اترفض صح');

  // ─── 6. The checks ───
  const checks: Record<string, unknown> = {};
  const t = async (name: string, fn: () => Promise<unknown>) => { const a = performance.now(); const out = await act(name, 'report', fn); checks[`${name} (ms)`] = Math.round(performance.now() - a); return out; };
  const tb = await t('trialBalance.all', () => caller.accounting.trialBalance({ fromDate: new Date('2026-01-01'), toDate: new Date('2026-12-31'), postedOnly: false })) as any[];
  if (tb) {
    // Leaf accounts only (a parent repeats its children): closing balances by side, and the period's movement.
    const leaves = tb.filter((r) => !r.isParent);
    const side = (t: string) => r2(leaves.filter((r) => r.closingBalanceType === t).reduce((s, r) => s + Number(r.closingBalance ?? 0), 0));
    const md = r2(leaves.reduce((s, r) => s + Number(r.movementDebit ?? 0), 0)); const mc = r2(leaves.reduce((s, r) => s + Number(r.movementCredit ?? 0), 0));
    checks.trialBalance = { rows: tb.length, closingDebit: side('debit'), closingCredit: side('credit'), diff: r2(side('debit') - side('credit')), movementDebit: md, movementCredit: mc, movementDiff: r2(md - mc) };
  }
  checks.unbalancedEntries = (await q(`SELECT count(*)::int AS n FROM (SELECT entry_id FROM journal_entry_lines GROUP BY entry_id HAVING abs(sum(debit::numeric) - sum(credit::numeric)) > 0.005) x`))[0].n;
  checks.unbalancedPending = (await q(`SELECT count(*)::int AS n FROM (SELECT source_doc_type, source_doc_id FROM pending_account_movements WHERE status <> 'cancelled' GROUP BY 1, 2 HAVING abs(sum(debit::numeric) - sum(credit::numeric)) > 0.005) x`))[0]?.n;
  checks.negativeStockWhereNotAllowed = (await q(`SELECT count(*)::int AS n FROM inventory i JOIN warehouses w ON w.id = i.warehouse_id WHERE i.quantity::numeric < -0.0001 AND NOT w.allow_negative_stock`))[0].n;
  checks.inventoryVsMovements = (await q(`SELECT count(*)::int AS n FROM inventory i LEFT JOIN (SELECT warehouse_id, product_id, sum(quantity::numeric) s FROM pending_stock_movements WHERE status <> 'cancelled' GROUP BY 1, 2) m
    ON m.warehouse_id = i.warehouse_id AND m.product_id = i.product_id WHERE abs(i.quantity::numeric - coalesce(m.s, 0)) > 0.001`))[0].n;
  checks.documents = (await q(`SELECT (SELECT count(*) FROM sales_invoices)::int AS sales, (SELECT count(*) FROM sales_invoices WHERE is_posted)::int AS sales_posted,
    (SELECT count(*) FROM purchase_invoices)::int AS purchases, (SELECT count(*) FROM stock_vouchers)::int AS vouchers, (SELECT count(*) FROM journal_entries)::int AS entries,
    (SELECT count(*) FROM journal_entry_lines)::int AS entry_lines, (SELECT count(*) FROM receipt_vouchers)::int AS receipts`))[0];
  for (const report of ['sales-summary', 'sales-documents', 'item-profitability', 'account-trial-balance', 'inventory-valuation', 'customer-trial-balance'])
    await t(`reportCenter.${report}`, () => caller.reportCenter.run({ report, fromDate: '2026-01-01', toDate: '2026-12-31', includeUnposted: true, flags: [] }));
  await t('reportCenter.stock-movement', () => caller.reportCenter.run({ report: 'stock-movement', productId: products[0].id, fromDate: '2025-01-01', toDate: '2026-12-31', includeUnposted: true, flags: [] }));
  await t('salesInvoices.list', () => caller.salesInvoices.list({ dateFrom: '2026-01-01', dateTo: '2026-12-31', limit: 2000 }));
  checks.databaseSize = (await q(`SELECT pg_size_pretty(pg_database_size(current_database())) AS s`))[0].s;
  checks.minutes = Math.round((Date.now() - started) / 60000);
  log('الفحوصات:', JSON.stringify(checks, null, 1));
  report({ counts, checks, done: true });
  await client.end();
  process.exit(0);
}

main().catch((e) => { log('توقف:', (e as Error).stack); report({ crashed: String(e) }); process.exit(1); });
