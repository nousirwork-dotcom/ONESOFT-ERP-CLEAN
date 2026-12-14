import { and, asc, eq, inArray } from 'drizzle-orm';
import { db } from '../db.js';
import { withAccountNow } from './accountNames.js';
import {
  journalEntries, journalEntryLines, products, purchaseInvoiceItems, purchaseInvoices,
  salesInvoiceItems, salesInvoices, stockVoucherItems, stockVouchers,
} from '../schema.js';

/**
 * A document and everything posting made from it are one family: the invoice,
 * its entry, its stock voucher and that voucher's cost entry. Any of them opens
 * the others, so the chain reads the same from the invoice and from the entry.
 */
export type DocKind = 'sales' | 'purchase' | 'entry' | 'stock';
export type RelatedDoc = {
  kind: DocKind; id: number; type: string; number: string; date: Date | null;
  /** The document this one was made from. */
  basedOn: string | null; amount: number; posted: boolean;
};

const SALES_NAMES: Record<string, string> = { sale: 'فاتورة مبيعات', return: 'مردود مبيعات', credit_note: 'إشعار دائن', debit_note: 'إشعار مدين', quote: 'عرض سعر', order: 'أمر بيع' };
const PURCHASE_NAMES: Record<string, string> = { invoice: 'فاتورة مشتريات', return: 'مردود مشتريات', order: 'أمر شراء', quote: 'عرض سعر مشتريات' };
const SALES_ENTRIES = ['sales_invoice', 'sales_return', 'credit_note', 'debit_note'];
const STOCK_ENTRIES = ['sales_cogs', 'sales_return_cogs', 'stock_receipt', 'stock_issue', 'stock_voucher'];

type Sale = typeof salesInvoices.$inferSelect;
type Purchase = typeof purchaseInvoices.$inferSelect;
type Entry = typeof journalEntries.$inferSelect;
type Voucher = typeof stockVouchers.$inferSelect;

const saleOf = (id: number | null, orgId: number) => (id ? db.query.salesInvoices.findFirst({ where: and(eq(salesInvoices.id, id), eq(salesInvoices.orgId, orgId)) }) : undefined);
const purchaseOf = (id: number | null, orgId: number) => (id ? db.query.purchaseInvoices.findFirst({ where: and(eq(purchaseInvoices.id, id), eq(purchaseInvoices.orgId, orgId)) }) : undefined);
const entryOf = (id: number | null, orgId: number) => (id ? db.query.journalEntries.findFirst({ where: and(eq(journalEntries.id, id), eq(journalEntries.orgId, orgId)) }) : undefined);
const voucherOf = (id: number | null, orgId: number) => (id ? db.query.stockVouchers.findFirst({ where: and(eq(stockVouchers.id, id), eq(stockVouchers.orgId, orgId)) }) : undefined);

const saleRow = (doc: Sale): RelatedDoc => ({ kind: 'sales', id: doc.id, type: SALES_NAMES[doc.invoiceType] ?? 'مستند مبيعات', number: doc.invoiceNumber, date: doc.invoiceDate, basedOn: doc.basedOnNumber || null, amount: Number(doc.total), posted: doc.isPosted });
const purchaseRow = (doc: Purchase): RelatedDoc => ({ kind: 'purchase', id: doc.id, type: PURCHASE_NAMES[doc.invoiceType ?? 'invoice'] ?? 'مستند مشتريات', number: doc.invoiceNumber, date: doc.invoiceDate, basedOn: doc.basedOnNumber || null, amount: Number(doc.total), posted: doc.isPosted });
const entryRow = (doc: Entry): RelatedDoc => ({ kind: 'entry', id: doc.id, type: STOCK_ENTRIES.includes(doc.sourceDocType ?? '') ? 'قيد تكلفة' : 'سند قيد', number: doc.entryNumber, date: doc.entryDate, basedOn: doc.sourceDocNumber || null, amount: Number(doc.totalDebit), posted: doc.status === 'posted' });
const voucherRow = (doc: Voucher): RelatedDoc => ({ kind: 'stock', id: doc.id, type: doc.type === 'issue' ? 'سند صرف مخزني' : 'سند توريد مخزني', number: doc.voucherNumber, date: doc.voucherDate, basedOn: doc.sourceDocNumber || null, amount: Number(doc.totalCost), posted: doc.isPosted });

/** The invoice a generated document goes back to, or the document itself. */
async function rootOf(kind: DocKind, id: number, orgId: number): Promise<{ kind: DocKind; id: number }> {
  if (kind === 'entry') {
    const entry = await entryOf(id, orgId);
    const source = entry?.sourceDocType ?? ''; const sourceId = entry?.sourceDocId;
    if (!sourceId) return { kind, id };
    if (SALES_ENTRIES.includes(source)) return { kind: 'sales', id: sourceId };
    if (source === 'purchase_invoice' || source === 'purchase_return') return { kind: 'purchase', id: sourceId };
    return STOCK_ENTRIES.includes(source) ? rootOf('stock', sourceId, orgId) : { kind, id };
  }
  if (kind === 'stock') {
    const voucher = await voucherOf(id, orgId);
    const source = voucher?.sourceDocType ?? ''; const sourceId = voucher?.sourceDocId;
    if (sourceId && SALES_ENTRIES.includes(source)) return { kind: 'sales', id: sourceId };
    if (sourceId && source.startsWith('purchase_')) return { kind: 'purchase', id: sourceId };
  }
  return { kind, id };
}

/** Every document of the family but the one asked from, in the order they were made. */
export async function relatedDocuments(kind: DocKind, id: number, orgId: number): Promise<RelatedDoc[]> {
  const root = await rootOf(kind, id, orgId);
  const rows: RelatedDoc[] = [];
  const addEntry = async (entryId: number | null) => { const entry = await entryOf(entryId, orgId); if (entry) rows.push(entryRow(entry)); };
  const addVoucher = async (voucherId: number | null, costEntryId: number | null) => {
    const voucher = await voucherOf(voucherId, orgId);
    if (voucher) rows.push(voucherRow(voucher));
    await addEntry(costEntryId ?? voucher?.generatedJournalEntryId ?? null);
  };
  if (root.kind === 'sales') {
    const invoice = await saleOf(root.id, orgId);
    if (invoice) {
      const origin = await saleOf(invoice.sourceDocumentId, orgId);
      if (origin) rows.push(saleRow(origin));
      rows.push(saleRow(invoice));
      await addEntry(invoice.postedJournalEntryId);
      await addVoucher(invoice.generatedStockVoucherId, invoice.generatedStockJournalEntryId);
      rows.push(...(await db.query.salesInvoices.findMany({ where: and(eq(salesInvoices.orgId, orgId), eq(salesInvoices.sourceDocumentId, invoice.id)), orderBy: [asc(salesInvoices.id)] })).map(saleRow));
    }
  } else if (root.kind === 'purchase') {
    const invoice = await purchaseOf(root.id, orgId);
    if (invoice) {
      if (invoice.basedOnNumber) rows.push(...(await db.query.purchaseInvoices.findMany({ where: and(eq(purchaseInvoices.orgId, orgId), eq(purchaseInvoices.invoiceNumber, invoice.basedOnNumber)) })).map(purchaseRow));
      rows.push(purchaseRow(invoice));
      await addEntry(invoice.postedJournalEntryId);
      await addVoucher(invoice.generatedStockVoucherId, invoice.generatedStockJournalEntryId);
      rows.push(...(await db.query.purchaseInvoices.findMany({ where: and(eq(purchaseInvoices.orgId, orgId), eq(purchaseInvoices.basedOnNumber, invoice.invoiceNumber)), orderBy: [asc(purchaseInvoices.id)] })).map(purchaseRow));
    }
  } else if (root.kind === 'stock') {
    await addVoucher(root.id, null);
  }
  const seen = new Set([`${kind}:${id}`]);
  return rows.filter((row) => { const key = `${row.kind}:${row.id}`; if (seen.has(key)) return false; seen.add(key); return true; });
}

export type DocumentView = RelatedDoc & {
  party: string | null; description: string | null;
  accounts: Array<{ code: string; name: string; description: string; debit: number; credit: number }>;
  items: Array<{ code: string; name: string; quantity: number; price: number; total: number }>;
};

/** A document of the family as it stands, to read: an entry's lines, or a voucher's or an invoice's goods. */
export async function viewDocument(kind: DocKind, id: number, orgId: number): Promise<DocumentView | null> {
  if (kind === 'entry') {
    const entry = await entryOf(id, orgId);
    if (!entry) return null;
    const lines = await withAccountNow(await db.query.journalEntryLines.findMany({ where: eq(journalEntryLines.entryId, entry.id), orderBy: [asc(journalEntryLines.sortOrder)] }));
    return { ...entryRow(entry), party: null, description: entry.description, items: [], accounts: lines.map((line) => ({ code: line.accountCode ?? '', name: line.accountName ?? '', description: line.description ?? '', debit: Number(line.debit), credit: Number(line.credit) })) };
  }
  if (kind === 'stock') {
    const voucher = await voucherOf(id, orgId);
    if (!voucher) return null;
    const lines = await db.query.stockVoucherItems.findMany({ where: eq(stockVoucherItems.voucherId, voucher.id), orderBy: [asc(stockVoucherItems.sortOrder)] });
    const ids = lines.map((line) => line.productId).filter((value): value is number => Boolean(value));
    const goods = new Map((ids.length ? await db.query.products.findMany({ where: and(eq(products.orgId, orgId), inArray(products.id, ids)), columns: { id: true, code: true, name: true } }) : []).map((product) => [product.id, product]));
    return { ...voucherRow(voucher), party: null, description: voucher.reason, accounts: [], items: lines.map((line) => ({ code: goods.get(line.productId ?? 0)?.code ?? line.productCode ?? '', name: goods.get(line.productId ?? 0)?.name ?? line.productName, quantity: Number(line.quantity), price: Number(line.unitCost), total: Number(line.totalCost) })) };
  }
  const sale = kind === 'sales' ? await saleOf(id, orgId) : undefined;
  const purchase = kind === 'purchase' ? await purchaseOf(id, orgId) : undefined;
  const lines = sale ? await db.query.salesInvoiceItems.findMany({ where: eq(salesInvoiceItems.invoiceId, sale.id), orderBy: [asc(salesInvoiceItems.sortOrder)] })
    : purchase ? await db.query.purchaseInvoiceItems.findMany({ where: eq(purchaseInvoiceItems.invoiceId, purchase.id), orderBy: [asc(purchaseInvoiceItems.sortOrder)] }) : [];
  const items = lines.map((line) => ({ code: line.productCode ?? '', name: line.productName, quantity: Number(line.quantity), price: Number(line.unitPrice), total: Number(line.total) }));
  if (sale) return { ...saleRow(sale), party: sale.customerName, description: sale.notes, accounts: [], items };
  if (purchase) return { ...purchaseRow(purchase), party: purchase.supplierName, description: purchase.notes, accounts: [], items };
  return null;
}
