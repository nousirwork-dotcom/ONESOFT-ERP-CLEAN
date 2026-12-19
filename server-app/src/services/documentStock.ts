/**
 * «خصم المخزون عند السند المخزني» (0184). A sales, sales return, purchase or purchase return book set to 'voucher':
 * its documents move no stock when saved or posted (their entry is the revenue's or the purchases', as always), and
 * the stock moves by «سند صرف مخزني» / «سند توريد مخزني» made from the document — for what actually went or came,
 * up to what is left of it. Such a voucher is an ordinary stock voucher (saved, then posted by the posting rules):
 * its number and accounts are the stock book the document's book names for its stock (issuanceConfig.inventoryDocBookId),
 * the same the document's posting would have used, so its entry is the one the posting would have made.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { documentJournals, inventory, products, purchaseInvoiceItems, purchaseInvoices, salesInvoiceItems, salesInvoices, stockVoucherItems, stockVouchers, warehouses } from '../schema.js';
import type { DbClient } from './PostingEngine.js';
import { reserveDocumentNumber } from './PostingEngine.js';
import { stockTaken } from './billOfMaterials.js';
import { purchaseLineNetCost } from './costing.js';
import { saveStockVoucherEffects } from './stockVoucherPosting.js';
import { assertOpenDays } from './postingPipeline.js';

export type StockDocKind = 'sales_invoice' | 'sales_return' | 'purchase_invoice' | 'purchase_return';
export type StockDocTable = 'sales' | 'purchase';
const fail = (message: string): never => { throw new Error(message); };
const rowsOf = (result: unknown) => ((result as { rows?: Array<Record<string, unknown>> }).rows ?? []);

/** Whether a book moves stock at its documents ('invoice', the default) or at the vouchers made from them. */
export async function bookStockAt(tx: DbClient, journalId: number | null | undefined): Promise<'invoice' | 'voucher'> {
  if (!journalId) return 'invoice';
  const [row] = rowsOf(await tx.execute(sql`SELECT stock_at FROM document_journals WHERE id = ${journalId}`));
  return row?.stock_at === 'voucher' ? 'voucher' : 'invoice';
}

const KIND_NAME: Record<StockDocKind, string> = {
  sales_invoice: 'فاتورة المبيعات', sales_return: 'مردود المبيعات', purchase_invoice: 'فاتورة المشتريات', purchase_return: 'مردود المشتريات',
};
/** What leaves the warehouse (an issue) and what comes in (a receipt). */
const VOUCHER_TYPE: Record<StockDocKind, 'issue' | 'receipt'> = {
  sales_invoice: 'issue', sales_return: 'receipt', purchase_invoice: 'receipt', purchase_return: 'issue',
};

type Line = { productId: number; productName: string; productCode: string | null; unit: string | null; quantity: number; unitCost: number };

/** A document that moves stock by vouchers: its kind, header and stock lines (a kit as its components, services left out). */
async function stockDocument(tx: DbClient, orgId: number, table: StockDocTable, id: number) {
  if (table === 'sales') {
    const doc = await tx.query.salesInvoices.findFirst({ where: and(eq(salesInvoices.id, id), eq(salesInvoices.orgId, orgId)) });
    if (!doc) return fail('المستند غير موجود');
    const kind: StockDocKind | null = doc.invoiceType === 'sale' ? 'sales_invoice' : doc.invoiceType === 'return' ? 'sales_return' : null;
    if (!kind) return fail('هذا المستند لا يحرّك المخزون');
    const items = await tx.query.salesInvoiceItems.findMany({ where: eq(salesInvoiceItems.invoiceId, doc.id) });
    const taken = await stockTaken(tx, orgId, items.filter((i) => i.productId && Number(i.quantity) !== 0)
      .map((i) => ({ productId: i.productId!, productName: i.productName, quantity: Math.abs(Number(i.quantity)) })));
    const info = await productInfo(tx, orgId, taken.map((t) => t.productId));
    const lines: Line[] = taken.filter((t) => info.get(t.productId)?.itemType === 'stock').map((t) => ({
      productId: t.productId, productName: t.productName, productCode: info.get(t.productId)?.code ?? null, unit: info.get(t.productId)?.unit ?? null, quantity: t.quantity, unitCost: 0,
    }));
    return { kind, number: doc.invoiceNumber, date: doc.invoiceDate, status: doc.status, journalId: doc.journalId, warehouseId: doc.warehouseId,
      sourceDocumentId: doc.sourceDocumentId, customerId: doc.customerId, supplierId: null as number | null, lines };
  }
  const doc = await tx.query.purchaseInvoices.findFirst({ where: and(eq(purchaseInvoices.id, id), eq(purchaseInvoices.orgId, orgId)) });
  if (!doc) return fail('المستند غير موجود');
  const type = doc.invoiceType ?? 'invoice';
  const kind: StockDocKind | null = type === 'invoice' ? 'purchase_invoice' : type === 'return' ? 'purchase_return' : null;
  if (!kind) return fail('هذا المستند لا يحرّك المخزون');
  const items = await tx.query.purchaseInvoiceItems.findMany({ where: eq(purchaseInvoiceItems.invoiceId, doc.id) });
  const info = await productInfo(tx, orgId, items.map((i) => i.productId).filter((v): v is number => !!v));
  // One line per item, at the combined net cost of its lines (as the purchase's own posting does).
  const combined = new Map<number, Line & { value: number }>();
  for (const item of items) {
    if (!item.productId || info.get(item.productId)?.itemType !== 'stock') continue;
    const quantity = Math.abs(Number(item.quantity));
    if (!quantity) continue;
    const line = combined.get(item.productId) ?? { productId: item.productId, productName: item.productName, productCode: info.get(item.productId)?.code ?? null, unit: item.unit ?? info.get(item.productId)?.unit ?? null, quantity: 0, unitCost: 0, value: 0 };
    line.quantity += quantity;
    line.value += purchaseLineNetCost(item).net * Number(doc.baseRate ?? 1);
    combined.set(item.productId, line);
  }
  const lines = [...combined.values()].map(({ value, ...line }) => ({ ...line, unitCost: line.quantity ? value / line.quantity : 0 }));
  return { kind, number: doc.invoiceNumber, date: doc.invoiceDate, status: doc.status, journalId: doc.journalId, warehouseId: doc.warehouseId,
    sourceDocumentId: null as number | null, customerId: null as number | null, supplierId: doc.supplierId, lines };
}

async function productInfo(tx: DbClient, orgId: number, ids: number[]) {
  if (!ids.length) return new Map<number, { itemType: string | null; code: string | null; unit: string | null }>();
  const rows = await tx.select({ id: products.id, itemType: products.itemType, code: products.code, unit: products.unit }).from(products)
    .where(and(eq(products.orgId, orgId), inArray(products.id, [...new Set(ids)])));
  return new Map(rows.map((r) => [r.id, { itemType: r.itemType, code: r.code, unit: r.unit }]));
}

/** What the vouchers made from a document carry, per item (cancelled ones not counted). */
async function delivered(tx: DbClient, orgId: number, kind: StockDocKind, id: number) {
  const rows = rowsOf(await tx.execute(sql`
    SELECT i.product_id, SUM(i.quantity)::float AS quantity
    FROM stock_voucher_items i JOIN stock_vouchers v ON v.id = i.voucher_id
    WHERE v.org_id = ${orgId} AND v.based_on_type = ${kind} AND v.based_on_id = ${id} AND v.status <> 'cancelled'
    GROUP BY i.product_id`));
  return new Map(rows.map((r) => [Number(r.product_id), Number(r.quantity)]));
}

/** «المتبقي»: each stock line of the document, what went (or came) and what is left. */
export async function documentDelivery(tx: DbClient, orgId: number, table: StockDocTable, id: number) {
  const doc = await stockDocument(tx, orgId, table, id);
  const done = await delivered(tx, orgId, doc.kind, id);
  const stockAt = await bookStockAt(tx, doc.journalId);
  return {
    kind: doc.kind, kindName: KIND_NAME[doc.kind], number: doc.number, stockAt, voucherType: VOUCHER_TYPE[doc.kind],
    lines: doc.lines.map((line) => {
      const went = done.get(line.productId) ?? 0;
      return { productId: line.productId, productName: line.productName, unit: line.unit, quantity: line.quantity, delivered: went, remaining: Math.max(0, line.quantity - went) };
    }),
  };
}

/** A document with vouchers made from it keeps its lines: they are what was delivered from. */
export async function assertNoVouchersFrom(tx: DbClient, orgId: number, table: StockDocTable, id: number, action: string) {
  const [row] = rowsOf(await tx.execute(sql`
    SELECT voucher_number FROM stock_vouchers
    WHERE org_id = ${orgId} AND based_on_id = ${id} AND status <> 'cancelled'
      AND based_on_type IN ${table === 'sales' ? sql`('sales_invoice', 'sales_return')` : sql`('purchase_invoice', 'purchase_return')`}
    ORDER BY id LIMIT 1`));
  if (row) fail(`لا يمكن ${action}: صدر منه السند المخزني ${row.voucher_number}؛ احذف سنداته المخزنية أولًا`);
}

/** A sales return comes back at what its sale went out at: the cost of the vouchers that took the sale's goods, else the average. */
async function returnCosts(tx: DbClient, orgId: number, warehouseId: number, saleId: number | null, productIds: number[]) {
  const costs = new Map<number, number>();
  if (saleId) {
    const rows = rowsOf(await tx.execute(sql`
      SELECT i.product_id, SUM(i.quantity * i.unit_cost) / NULLIF(SUM(i.quantity), 0) AS cost
      FROM stock_voucher_items i JOIN stock_vouchers v ON v.id = i.voucher_id
      WHERE v.org_id = ${orgId} AND v.is_posted AND v.status <> 'cancelled'
        AND ((v.based_on_type = 'sales_invoice' AND v.based_on_id = ${saleId}) OR (v.source_doc_type = 'sales_invoice' AND v.source_doc_id = ${saleId}))
      GROUP BY i.product_id`));
    for (const r of rows) if (r.cost != null) costs.set(Number(r.product_id), Number(r.cost));
  }
  for (const productId of productIds) {
    if (costs.has(productId)) continue;
    const row = await tx.query.inventory.findFirst({ where: and(eq(inventory.orgId, orgId), eq(inventory.productId, productId), eq(inventory.warehouseId, warehouseId)) });
    costs.set(productId, Number(row?.avgCost ?? 0));
  }
  return costs;
}

/**
 * «سند صرف/توريد مخزني» from a document: saved as a stock voucher of the document's warehouse and stock book, with the
 * quantities asked (each up to what is left), moving the saved stock at once; it posts as stock vouchers do.
 */
export async function saveVoucherFromDocument(tx: DbClient, user: { id: number; orgId: number }, input: {
  table: StockDocTable; id: number; date?: string | null; notes?: string | null; lines: Array<{ productId: number; quantity: number }>;
}) {
  const orgId = user.orgId;
  const doc = await stockDocument(tx, orgId, input.table, input.id);
  if (doc.status === 'draft' || doc.status === 'cancelled') fail('احفظ المستند (غير مسودة) قبل إصدار سنده المخزني');
  if ((await bookStockAt(tx, doc.journalId)) !== 'voucher') fail('دفتر هذا المستند يخصم المخزون عند الفاتورة نفسها، لا بسند مخزني');
  if (!doc.warehouseId) fail('المستند بلا مخزن');
  const book = doc.journalId ? await tx.query.documentJournals.findFirst({ where: and(eq(documentJournals.id, doc.journalId), eq(documentJournals.orgId, orgId)) }) : null;
  const stockBookId = Number((book?.issuanceConfig as { inventoryDocBookId?: unknown } | null)?.inventoryDocBookId);
  const stockBook = stockBookId ? await tx.query.documentJournals.findFirst({ where: and(eq(documentJournals.id, stockBookId), eq(documentJournals.orgId, orgId)) }) : null;
  if (!stockBook) fail(`حدد دفتر السند المخزني في إعدادات دفتر «${book?.name ?? KIND_NAME[doc.kind]}»`);
  const voucherType = VOUCHER_TYPE[doc.kind];
  const date = input.date || new Date().toLocaleDateString('en-CA');
  await assertOpenDays(tx, orgId, date);

  // Under the document's lock, so two vouchers saved together cannot take the same remainder.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`voucher-from:${orgId}:${doc.kind}:${input.id}`}))`);
  const done = await delivered(tx, orgId, doc.kind, input.id);
  const asked = input.lines.filter((l) => l.quantity > 0);
  if (!asked.length) fail('أدخل كمية صنف واحد على الأقل');
  const costs = doc.kind === 'sales_return' ? await returnCosts(tx, orgId, doc.warehouseId!, doc.sourceDocumentId, asked.map((l) => l.productId)) : null;
  const lines = asked.map((l) => {
    const line = doc.lines.find((d) => d.productId === l.productId) ?? fail('صنف ليس في المستند');
    const left = line.quantity - (done.get(l.productId) ?? 0);
    if (l.quantity > left + 0.00005) fail(`«${line.productName}»: المتبقي ${Number(left.toFixed(4))} فقط`);
    // An issue is costed when posted (at the average); a purchase comes in at its net cost, a return at its sale's.
    const unitCost = voucherType === 'issue' ? 0 : doc.kind === 'sales_return' ? costs!.get(l.productId) ?? 0 : line.unitCost;
    return { ...line, quantity: l.quantity, unitCost };
  });

  const warehouse = await tx.query.warehouses.findFirst({ where: and(eq(warehouses.id, doc.warehouseId!), eq(warehouses.orgId, orgId)) });
  const { number } = await reserveDocumentNumber(stockBook!.id, orgId, tx);
  const totalCost = lines.reduce((s, l) => s + l.quantity * l.unitCost, 0);
  const [voucher] = await tx.insert(stockVouchers).values({
    orgId, voucherNumber: number, type: voucherType, voucherDate: new Date(`${date}T00:00:00`), warehouseId: doc.warehouseId, branchId: warehouse?.branchId ?? null,
    customerId: doc.customerId ?? undefined, supplierId: doc.supplierId ?? undefined,
    reason: `${voucherType === 'issue' ? 'صرف' : 'توريد'} أصناف ${KIND_NAME[doc.kind]} ${doc.number}`, notes: input.notes ?? null,
    totalCost: totalCost.toFixed(4), status: 'confirmed', userId: user.id, sourceJournalId: stockBook!.id, isPosted: false,
    basedOnType: doc.kind, basedOnId: input.id,
  } as any).returning();
  const items = await tx.insert(stockVoucherItems).values(lines.map((l, i) => ({
    voucherId: voucher.id, orgId, productId: l.productId, productName: l.productName, productCode: l.productCode, unit: l.unit,
    quantity: l.quantity.toFixed(4), unitCost: l.unitCost.toFixed(4), totalCost: (l.quantity * l.unitCost).toFixed(4), sortOrder: i,
  }))).returning();
  await saveStockVoucherEffects(tx, voucher, items);
  return voucher;
}
