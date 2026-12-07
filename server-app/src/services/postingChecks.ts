import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db.js';
import { inventoryCounts, stockVoucherItems, stockVouchers } from '../schema.js';
import { rowsOf } from './postingPipeline.js';
import { countAccounts } from './countPosting.js';
import { stockVoucherAccounts } from './stockVoucherPosting.js';

/**
 * What is missing or doubtful in saved documents, found before posting: a
 * return without a reason, a line without a unit... These do not stop a
 * posting by themselves; what does stop it comes from testDocument().
 */

const MAX_NAMES = 5;
const listed = (names: string[]) =>
  names.slice(0, MAX_NAMES).join('، ') + (names.length > MAX_NAMES ? ` و${names.length - MAX_NAMES} أصناف أخرى` : '');

export async function documentWarnings(orgId: number, table: 'sales' | 'purchase', ids: number[]): Promise<Map<number, string[]>> {
  const warnings = new Map<number, string[]>();
  if (!ids.length) return warnings;
  const idList = sql.join(ids.map((id) => sql`${id}`), sql`, `);
  const isSales = table === 'sales';
  const add = (id: unknown, text: string) => warnings.set(Number(id), [...(warnings.get(Number(id)) ?? []), text]);

  const documents = rowsOf(await db.execute(isSales ? sql`
    SELECT d.id, d.invoice_type::text AS type, d.payment_method::text AS method, d.notes, d.journal_id, d.warehouse_id,
           d.customer_id AS party_id, COALESCE(d.source_document_id::text, d.based_on_number) AS original,
           NULL AS duplicate_of
    FROM sales_invoices d WHERE d.org_id = ${orgId} AND d.id IN (${idList})
  ` : sql`
    SELECT d.id, d.invoice_type AS type, d.payment_method AS method, d.notes, d.journal_id, d.warehouse_id,
           d.supplier_id AS party_id, d.based_on_number AS original,
           (SELECT o.invoice_number FROM purchase_invoices o
            WHERE o.org_id = d.org_id AND o.id <> d.id AND o.supplier_id = d.supplier_id
              AND o.invoice_type = d.invoice_type AND o.status::text <> 'cancelled'
              AND btrim(d.supplier_invoice_number) <> ''
              AND btrim(o.supplier_invoice_number) = btrim(d.supplier_invoice_number)
            ORDER BY o.id LIMIT 1) AS duplicate_of
    FROM purchase_invoices d WHERE d.org_id = ${orgId} AND d.id IN (${idList})
  `));
  for (const d of documents) {
    const isReturn = d.type === 'return' || d.type === 'credit_note';
    if ((isReturn || d.type === 'debit_note') && !String(d.notes ?? '').trim()) {
      add(d.id, isReturn ? 'سبب المردود غير مكتوب' : 'سبب الإشعار غير مكتوب');
    }
    if (isReturn && !d.original) add(d.id, 'المردود غير مربوط بفاتورة أصلية');
    if (!d.journal_id) add(d.id, 'المستند بدون دفتر');
    if (!d.warehouse_id) add(d.id, 'المستند بدون مخزن');
    if (!d.party_id && (!isSales || d.method === 'credit')) add(d.id, isSales ? 'فاتورة آجلة بدون عميل مسجّل' : 'المستند بدون مورد مسجّل');
    if (d.duplicate_of) add(d.id, `رقم فاتورة المورد مكرر مع ${d.duplicate_of}`);
  }

  // A sale's cost comes from its warehouse average, so a zero average means a zero cost.
  const lines = rowsOf(await db.execute(sql`
    SELECT i.invoice_id, i.product_name, i.product_id, btrim(COALESCE(i.unit, '')) AS unit, i.quantity, i.unit_price,
           (${isSales} AND d.invoice_type::text = 'sale' AND p.item_type = 'stock' AND COALESCE(s.avg_cost, 0) <= 0) AS no_cost
    FROM ${isSales ? sql`sales_invoice_items` : sql`purchase_invoice_items`} i
    JOIN ${isSales ? sql`sales_invoices` : sql`purchase_invoices`} d ON d.id = i.invoice_id
    LEFT JOIN products p ON p.id = i.product_id
    LEFT JOIN inventory s ON s.org_id = d.org_id AND s.product_id = i.product_id AND s.warehouse_id = d.warehouse_id
    WHERE d.org_id = ${orgId} AND i.invoice_id IN (${idList})
    ORDER BY i.invoice_id, i.sort_order, i.id
  `));
  const lineChecks: Array<[string, (line: Record<string, unknown>) => boolean]> = [
    ['سطر بدون وحدة', (l) => !l.unit],
    ['سطر بصنف غير مسجّل، فلن يؤثر على المخزون', (l) => !l.product_id],
    ['كمية صفر أو أقل', (l) => Number(l.quantity) <= 0],
    ['سعر صفر', (l) => Number(l.unit_price) <= 0],
    ['متوسط تكلفة الصنف صفر، فتكلفة البيع هتطلع صفر', (l) => l.no_cost === true],
  ];
  const byDocument = new Map<number, Array<Record<string, unknown>>>();
  for (const line of lines) {
    const id = Number(line.invoice_id);
    byDocument.set(id, [...(byDocument.get(id) ?? []), line]);
  }
  for (const [id, documentLines] of byDocument) {
    for (const [text, isProblem] of lineChecks) {
      const names = [...new Set(documentLines.filter(isProblem).map((line) => String(line.product_name)))];
      if (names.length) add(id, `${text}: ${listed(names)}`);
    }
  }
  return warnings;
}

export async function stockVoucherWarnings(orgId: number, ids: number[]): Promise<Map<number, string[]>> {
  const warnings = new Map<number, string[]>();
  for (const id of ids) {
    const voucher = await db.query.stockVouchers.findFirst({ where: and(eq(stockVouchers.id, id), eq(stockVouchers.orgId, orgId)) });
    if (!voucher) continue;
    const items = await db.query.stockVoucherItems.findMany({ where: eq(stockVoucherItems.voucherId, id) });
    const found: string[] = [];
    if (voucher.type === 'issue' && !voucher.reason?.trim() && !voucher.notes?.trim()) found.push('سبب الصرف غير مكتوب');
    if (!voucher.sourceJournalId) found.push('السند بدون دفتر');
    // A half-done account setup is an error of the posting itself.
    if (voucher.type !== 'transfer' && !(await stockVoucherAccounts(db, voucher).catch(() => true))) {
      found.push('دفتر السند بدون حسابات، فلن يتولّد قيد');
    }
    const named = (text: string, isProblem: (item: typeof items[number]) => boolean) => {
      const names = [...new Set(items.filter(isProblem).map((item) => item.productName))];
      if (names.length) found.push(`${text}: ${listed(names)}`);
    };
    named('سطر بدون وحدة', (item) => !item.unit?.trim());
    if (voucher.type === 'receipt') named('تكلفة صفر، فهتقلل متوسط التكلفة', (item) => Number(item.unitCost) <= 0);
    if (found.length) warnings.set(id, found);
  }
  return warnings;
}

export async function financialWarnings(orgId: number, table: 'receipt' | 'payment' | 'entry', ids: number[]): Promise<Map<number, string[]>> {
  const warnings = new Map<number, string[]>();
  if (!ids.length) return warnings;
  const idList = sql.join(ids.map((id) => sql`${id}`), sql`, `);
  const rows = rowsOf(await db.execute({
    receipt: sql`SELECT id, description, received_from AS party, payment_method::text AS method, check_number FROM receipt_vouchers WHERE org_id = ${orgId} AND id IN (${idList})`,
    payment: sql`SELECT id, description, paid_to AS party, payment_method::text AS method, check_number FROM payment_vouchers WHERE org_id = ${orgId} AND id IN (${idList})`,
    entry: sql`SELECT id, description, NULL AS party, NULL AS method, NULL AS check_number FROM journal_entries WHERE org_id = ${orgId} AND id IN (${idList})`,
  }[table]));
  const blank = (value: unknown) => !String(value ?? '').trim();
  for (const row of rows) {
    const found: string[] = [];
    if (blank(row.description)) found.push('البيان غير مكتوب');
    if (table !== 'entry' && blank(row.party)) found.push(table === 'receipt' ? 'المستلم منه غير مكتوب' : 'المدفوع له غير مكتوب');
    if (row.method === 'check' && blank(row.check_number)) found.push('رقم الشيك غير مكتوب');
    if (found.length) warnings.set(Number(row.id), found);
  }
  return warnings;
}

export async function countWarnings(orgId: number, ids: number[]): Promise<Map<number, string[]>> {
  const warnings = new Map<number, string[]>();
  for (const id of ids) {
    const count = await db.query.inventoryCounts.findFirst({ where: and(eq(inventoryCounts.id, id), eq(inventoryCounts.orgId, orgId)) });
    if (!count) continue;
    const found: string[] = [];
    if (!(await countAccounts(db, count).catch(() => true))) found.push('الجرد بدون دفتر له حسابات، فلن يتولّد قيد بالفروق');
    const free = rowsOf(await db.execute(sql`
      SELECT i.product_name FROM inventory_count_items i
      LEFT JOIN inventory s ON s.org_id = i.org_id AND s.product_id = i.product_id AND s.warehouse_id = ${count.warehouseId}
      WHERE i.count_id = ${id} AND i.difference <> 0 AND COALESCE(s.avg_cost, 0) <= 0 ORDER BY i.product_name
    `)).map((row) => String(row.product_name));
    if (free.length) found.push(`متوسط تكلفة الصنف صفر، فقيمة الفرق هتطلع صفر: ${listed(free)}`);
    if (found.length) warnings.set(id, found);
  }
  return warnings;
}
