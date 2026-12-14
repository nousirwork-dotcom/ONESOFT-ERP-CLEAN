import { and, eq, inArray } from 'drizzle-orm';
import { chartOfAccounts, documentJournals, pendingAccountMovements, purchaseInvoices, salesInvoices } from '../schema.js';
import {
  buildPurchaseInvoiceLines, buildSalesPostingLines, getConfiguredAccountLinks, resolveDocTypeAccounts, resolveDocTypeAccountsByJournal,
  type AccountLinkConfig, type DbClient, type PaymentTypesConfig, type PostingLine,
} from './PostingEngine.js';
import { inBaseCurrency } from './baseCurrency.js';
import { ownAccountOf } from './ownAccounts.js';
import { purchaseStockDirection } from './costing.js';

/**
 * Purchases and stock vouchers take their accounts from the book's links
 * («الروابط المحاسبية»), the same lines for the instant layer at saving and for
 * the entry at posting. A book with no links at all keeps the accounts in its
 * own columns, as books set up before the links screen did.
 */

type Book = typeof documentJournals.$inferSelect;
type PurchaseInvoice = typeof purchaseInvoices.$inferSelect;
type SalesInvoice = typeof salesInvoices.$inferSelect;

const codeOf = (link: AccountLinkConfig) => String(link.postingName ?? '').trim().toUpperCase();
/** A line the user put something in; the screen also keeps blank ones. */
const isUsed = (link: AccountLinkConfig) => Boolean(codeOf(link) || link.accountId);
const bookName = (book: Pick<Book, 'name'>) => `دفتر «${String(book.name).replace(/ـ/g, '')}»`;

/** Every set of links in the book: one per voucher type, and the older flat list. */
function allLinks(book: Book): AccountLinkConfig[][] {
  const config = book.paymentTypesConfig as PaymentTypesConfig | null;
  const groups = config?.accountLinksByType ?? {};
  const order = (config?.types ?? []).map((type) => String(type.id));
  const sets = [...order, ...Object.keys(groups).filter((id) => !order.includes(id))].map((id) => groups[id]);
  return [...sets, config?.accountLinks].filter((set): set is AccountLinkConfig[] => Array.isArray(set));
}

const PURCHASES = ['PURCHASES', 'NETSALES', 'TOTAL_EXCLUSIVE_VAT'];
const TAX = ['TAX', 'TOTAL_VAT'];
const DISCOUNT = ['DISCOUNT', 'DISCOUNT_AMOUNT'];
const TOTAL = ['TOTAL'];
const CASH = ['CASH', 'CASH_AMOUNT', 'BANK_AMOUNT', 'PAID', 'PAYMENT_TOTAL'];
const ON_ACCOUNT = ['ACCOUNT', 'ACCOUNT_AMOUNT'];

export type DocumentEntry = {
  lines: PostingLine[];
  /** Each thing the book lacks, by name: the document is neither saved nor posted. */
  problems: string[];
};

/** The entry of a purchase invoice or return, from its book. */
export async function purchaseEntry(tx: DbClient, stored: PurchaseInvoice, book: Book | null, orgId: number): Promise<DocumentEntry> {
  if (!book || !allLinks(book).some((set) => set.some(isUsed))) {
    const { lines, warnings } = await buildPurchaseInvoiceLines(stored, book, orgId);
    return { lines, problems: warnings };
  }
  const invoice = inBaseCurrency(stored);
  const isReturn = invoice.invoiceType === 'return';
  const isCredit = invoice.paymentMethod === 'credit';
  const config = book.paymentTypesConfig as PaymentTypesConfig;
  // Each voucher type has its own links: a credit purchase never borrows the cash ones.
  const methods = isCredit ? ['credit'] : [invoice.paymentMethod, 'cash'];
  const links = (methods.map((method) => getConfiguredAccountLinks(config, method)).find((set) => set !== config.accountLinks)
    ?? (config.types?.length ? [] : config.accountLinks ?? [])).filter(isUsed);
  const supplierAccount = isCredit ? await ownAccountOf(tx, orgId, 'supplier', invoice.supplierId) : null;
  const problems: string[] = [];
  if (!links.length) problems.push(`روابط نوع السند «${isCredit ? 'آجل' : 'نقدا'}»`);

  const parts = [
    { name: 'المشتريات', codes: [PURCHASES], side: 'debit', value: Number(invoice.subtotal ?? 0) },
    { name: 'الضريبة', codes: [TAX], side: 'debit', value: Number(invoice.taxAmount ?? 0) },
    { name: 'الخصم', codes: [DISCOUNT], side: 'credit', value: Number(invoice.discountAmount ?? 0) },
    isCredit
      ? { name: 'المورد', codes: [ON_ACCOUNT, TOTAL], side: 'credit', value: Number(invoice.total ?? 0), account: supplierAccount }
      : { name: 'الصندوق', codes: [CASH, TOTAL], side: 'credit', value: Number(invoice.total ?? 0) },
  ] as Array<{ name: string; codes: string[][]; side: 'debit' | 'credit'; value: number; account?: number | null }>;

  const found = parts.filter((part) => part.value !== 0).map((part) => {
    const matches = part.codes.map((codes) => links.filter((link) => codes.includes(codeOf(link)))).find((set) => set.length) ?? [];
    const link = matches[0];
    const accountId = part.account ?? (link?.accountId || null);
    if (matches.length > 1) problems.push(`${part.name} (له أكثر من سطر)`);
    if (!accountId) problems.push(link ? `${part.name} (السطر بلا حساب)` : part.name);
    // A return's book may be written either way round: its entry is always the reverse of a purchase.
    if (link && !isReturn && link.postingSide !== part.side) problems.push(`${part.name} (اتجاه القيد يجب أن يكون ${part.side === 'debit' ? 'مدين' : 'دائن'})`);
    return { ...part, accountId, description: link?.description?.trim() || part.name };
  });

  const ids = found.map((part) => part.accountId).filter((id): id is number => Boolean(id));
  const accounts = new Map((ids.length ? await tx.query.chartOfAccounts.findMany({
    where: and(inArray(chartOfAccounts.id, ids), eq(chartOfAccounts.orgId, orgId)), columns: { id: true, code: true, name: true },
  }) : []).map((account) => [account.id, account]));

  const lines = found.map((part): PostingLine => {
    const account = part.accountId ? accounts.get(part.accountId) : null;
    if (part.accountId && !account) problems.push(`${part.name} (الحساب غير موجود)`);
    const debit = (part.side === 'debit') !== isReturn;
    const value = part.value.toFixed(4);
    return {
      accountId: account?.id ?? null, accountCode: account?.code ?? '---', accountName: account?.name ?? part.name,
      debit: debit ? value : '0.0000', credit: debit ? '0.0000' : value,
      description: `${part.description}${isReturn ? ' (مردود)' : ''} - ${invoice.invoiceNumber}`,
    };
  });
  return { lines, problems };
}

/** Refuses an entry that is not complete, naming the book and what it lacks. */
export function assertEntryComplete(entry: DocumentEntry, book: Book | null, action: 'حفظ' | 'ترحيل' = 'ترحيل') {
  if (!book) throw new Error(`لا يمكن ${action} المستند: اختر الدفتر أولًا`);
  if (entry.problems.length) {
    throw new Error(`لا يمكن ${action} المستند لعدم اكتمال الروابط المحاسبية في ${bookName(book)}\nالروابط الناقصة: ${[...new Set(entry.problems)].join('، ')}`);
  }
  const total = (side: 'debit' | 'credit') => entry.lines.reduce((sum, line) => sum + Number(line[side]), 0);
  if (Math.abs(total('debit') - total('credit')) >= 0.01) throw new Error(`لا يمكن ${action} المستند: المدين لا يساوي الدائن في القيد المحاسبي`);
}

/** A sales book with the accounts of its document type over its own, as posting reads it. */
export async function salesBook(tx: DbClient, book: Book | null, orgId: number, docTypeId?: number | null): Promise<Book | null> {
  if (!book) return null;
  const own = docTypeId ? await resolveDocTypeAccounts(docTypeId, orgId, tx) : await resolveDocTypeAccountsByJournal(book.id, orgId, tx);
  return {
    ...book,
    cashAccountId: own?.cashAccountId ?? book.cashAccountId,
    salesAccountId: own?.salesAccountId ?? book.salesAccountId,
    creditAccountId: own?.creditAccountId ?? book.creditAccountId,
    taxAccountId: own?.taxAccountId ?? book.taxAccountId,
    discountAccountId: own?.discountAccountId ?? book.discountAccountId,
  };
}

/** The entry of a sales invoice, return or note, from its book. */
export async function salesEntry(tx: DbClient, invoice: SalesInvoice, book: Book | null, orgId: number) {
  return buildSalesPostingLines(invoice, await salesBook(tx, book, orgId, invoice.docTypeId), orgId);
}

const bookOf = async (tx: DbClient, journalId: number | null, orgId: number) => (journalId ? await tx.query.documentJournals.findFirst({
  where: and(eq(documentJournals.id, journalId), eq(documentJournals.orgId, orgId)),
}) : null) ?? null;

/** Quotations and orders are not in the accounts; nor is a draft or a cancelled invoice. */
const inAccounts = (invoice: SalesInvoice) => !['quote', 'order'].includes(invoice.invoiceType) && !['draft', 'cancelled'].includes(invoice.status);

/** A sales document is saved only when its book has an account for everything in it. */
export async function assertSalesLinked(tx: DbClient, invoice: SalesInvoice, orgId: number) {
  if (!inAccounts(invoice)) return;
  const book = await bookOf(tx, invoice.journalId, orgId);
  assertEntryComplete(await salesEntry(tx, invoice, book, orgId), book, 'حفظ');
}

/** As assertSalesLinked, for a purchase invoice or return. */
export async function assertPurchaseLinked(tx: DbClient, invoice: PurchaseInvoice, orgId: number) {
  if (purchaseStockDirection(invoice.invoiceType) === 0 || ['draft', 'cancelled'].includes(invoice.status)) return;
  const book = await bookOf(tx, invoice.journalId, orgId);
  assertEntryComplete(await purchaseEntry(tx, invoice, book, orgId), book, 'حفظ');
}

const isReturnType = (invoiceType: string | null | undefined) => invoiceType === 'return' || invoiceType === 'credit_note';
/** source_doc_type of a sales document's rows in pending_account/stock_movements. */
export const salesPendingSourceType = (invoiceType: string | null | undefined): 'sales_return' | 'sales_invoice' => (isReturnType(invoiceType) ? 'sales_return' : 'sales_invoice');

/** Writes an unposted sales document's lines in the instant layer, in place of those it had. */
export async function writeSalesAccountRows(tx: DbClient, invoice: SalesInvoice, orgId: number, givenBook?: Book) {
  const sourceDocType = salesPendingSourceType(invoice.invoiceType);
  await tx.delete(pendingAccountMovements).where(and(
    eq(pendingAccountMovements.orgId, orgId),
    eq(pendingAccountMovements.sourceDocType, sourceDocType),
    eq(pendingAccountMovements.sourceDocId, invoice.id),
  ));
  if (!inAccounts(invoice)) return;
  const { lines } = await salesEntry(tx, invoice, givenBook ?? await bookOf(tx, invoice.journalId, orgId), orgId);
  // One row per account, as the table holds them; what has no account keeps its own name.
  const rows = new Map<string, typeof pendingAccountMovements.$inferInsert>();
  for (const line of lines) {
    if (Number(line.debit) === 0 && Number(line.credit) === 0) continue;
    const key = line.accountId ? String(line.accountId) : `none:${line.description}`;
    const previous = rows.get(key);
    rows.set(key, {
      orgId, sourceDocType, sourceDocId: invoice.id, sourceDocNumber: invoice.invoiceNumber, movementDate: invoice.invoiceDate,
      accountId: line.accountId ?? null,
      debit: (Number(previous?.debit ?? 0) + Number(line.debit)).toFixed(4),
      credit: (Number(previous?.credit ?? 0) + Number(line.credit)).toFixed(4),
      description: previous?.description ?? line.description ?? `فاتورة مبيعات ${invoice.invoiceNumber}`,
      status: 'unposted', updatedAt: new Date(),
    });
  }
  if (rows.size) await tx.insert(pendingAccountMovements).values([...rows.values()]);
}

/** Writes an unposted purchase's lines in the instant layer, in place of those it had. */
export async function writePurchaseAccountRows(tx: DbClient, invoice: PurchaseInvoice, orgId: number, givenBook?: Book) {
  await tx.delete(pendingAccountMovements).where(and(
    eq(pendingAccountMovements.orgId, orgId),
    eq(pendingAccountMovements.sourceDocType, 'purchase_invoice'),
    eq(pendingAccountMovements.sourceDocId, invoice.id),
  ));
  if (purchaseStockDirection(invoice.invoiceType) === 0) return;
  const book = givenBook ?? await bookOf(tx, invoice.journalId, orgId);
  const { lines } = await purchaseEntry(tx, invoice, book, orgId);
  const rows = lines.filter((line) => Number(line.debit) !== 0 || Number(line.credit) !== 0).map((line) => ({
    orgId,
    sourceDocType: 'purchase_invoice',
    sourceDocId: invoice.id,
    sourceDocNumber: invoice.invoiceNumber,
    movementDate: invoice.invoiceDate,
    accountId: line.accountId ?? null,
    debit: line.debit,
    credit: line.credit,
    description: line.description ?? `فاتورة مشتريات ${invoice.invoiceNumber}`,
    status: 'unposted' as const,
    updatedAt: new Date(),
  }));
  if (rows.length) await tx.insert(pendingAccountMovements).values(rows);
}

/** What a book says about accounts: two books alike here make the same entries. */
export function linksOf(book: Pick<Book, 'paymentTypesConfig' | 'cashAccountId' | 'salesAccountId' | 'creditAccountId' | 'taxAccountId' | 'discountAccountId'>): string {
  const config = book.paymentTypesConfig as PaymentTypesConfig | null;
  // A line still without its source or its account posts nothing yet.
  const bare = (links: AccountLinkConfig[] | undefined) => (links ?? []).filter((link) => codeOf(link) && link.accountId).map((link) => [codeOf(link), link.postingSide || '', link.accountId || 0]);
  return JSON.stringify([
    config?.types?.length ? config.types.map((type) => bare(config.accountLinksByType?.[String(type.id)] ?? config.accountLinks)) : bare(config?.accountLinks),
    book.cashAccountId ?? 0, book.salesAccountId ?? 0, book.creditAccountId ?? 0, book.taxAccountId ?? 0, book.discountAccountId ?? 0,
  ]);
}

/** The book's unposted invoices that stand in the accounts now. */
async function unpostedOf(tx: DbClient, book: Book, orgId: number) {
  const shown = async (types: string[], ids: number[]) => new Set((ids.length ? await tx.selectDistinct({ id: pendingAccountMovements.sourceDocId }).from(pendingAccountMovements).where(and(
    eq(pendingAccountMovements.orgId, orgId),
    inArray(pendingAccountMovements.sourceDocType, types),
    eq(pendingAccountMovements.status, 'unposted'),
    inArray(pendingAccountMovements.sourceDocId, ids),
  )) : []).map((row) => row.id));
  if (book.docType.startsWith('purchase_')) {
    const invoices = await tx.query.purchaseInvoices.findMany({
      where: and(eq(purchaseInvoices.orgId, orgId), eq(purchaseInvoices.journalId, book.id), eq(purchaseInvoices.isPosted, false)),
    });
    const ids = await shown(['purchase_invoice'], invoices.map((invoice) => invoice.id));
    return { sales: [], purchases: invoices.filter((invoice) => ids.has(invoice.id)) };
  }
  const invoices = (await tx.query.salesInvoices.findMany({
    where: and(eq(salesInvoices.orgId, orgId), eq(salesInvoices.journalId, book.id), eq(salesInvoices.isPosted, false)),
  })).filter(inAccounts);
  const ids = await shown(['sales_invoice', 'sales_return'], invoices.map((invoice) => invoice.id));
  return { sales: invoices.filter((invoice) => ids.has(invoice.id)), purchases: [] };
}

/** How many invoices changing the book's links would move to other accounts. */
export async function countUnposted(tx: DbClient, book: Book, orgId: number): Promise<number> {
  const { sales, purchases } = await unpostedOf(tx, book, orgId);
  return sales.length + purchases.length;
}

/** After a book's links change: its unposted invoices show on the new accounts at once. Posted ones stay as they were posted. */
export async function refreshUnposted(tx: DbClient, book: Book, orgId: number): Promise<{ updated: number; incomplete: string[] }> {
  const { sales, purchases } = await unpostedOf(tx, book, orgId);
  const incomplete: string[] = [];
  for (const invoice of sales) {
    await writeSalesAccountRows(tx, invoice, orgId, book);
    if ((await salesEntry(tx, invoice, book, orgId)).problems.length) incomplete.push(invoice.invoiceNumber);
  }
  for (const invoice of purchases) {
    await writePurchaseAccountRows(tx, invoice, orgId, book);
    if ((await purchaseEntry(tx, invoice, book, orgId)).problems.length) incomplete.push(invoice.invoiceNumber);
  }
  return { updated: sales.length + purchases.length, incomplete };
}

/** What a stock voucher came from: its cost goes to purchases, to cost of sales, or to the voucher's own other side. */
export type StockSource = 'purchase' | 'sale' | 'manual';
const OTHER_SIDE: Record<StockSource, string> = { purchase: 'المشتريات', sale: 'تكلفة المبيعات', manual: 'الحساب المقابل للمخزون' };

/**
 * The two accounts a stock voucher's cost moves between, from its book's links:
 *   COST          — every voucher of the book
 *   PURCHASE_COST — only vouchers made by purchases and their returns
 *   SALES_COST    — only vouchers made by sales and their returns
 * so one book serves both. Null when the book names no account at all.
 * The caller debits the stock account for goods coming in and credits it for
 * goods going out, so a return issued from a receipts book needs no lines of its own.
 */
export async function stockAccounts(
  tx: DbClient, orgId: number, book: Book, source: StockSource, moving: 'in' | 'out',
): Promise<{ stock: number; other: number } | null> {
  const links = allLinks(book).map((set) => set.filter(isUsed)).find((set) => set.length);
  if (links) {
    const codes = ['COST', ...(source === 'purchase' ? ['PURCHASE_COST'] : source === 'sale' ? ['SALES_COST'] : [])];
    const lines = links.filter((link) => codes.includes(codeOf(link)));
    const bookMoves = book.docType.includes('issue') ? 'out' : 'in';
    const side = (wanted: 'debit' | 'credit', name: string) => {
      const matches = lines.filter((link) => link.postingSide === wanted);
      const problem = !matches.length ? name : matches.length > 1 ? `${name} (له أكثر من سطر)` : !matches[0].accountId ? `${name} (السطر بلا حساب)` : null;
      return { problem, accountId: matches[0]?.accountId ?? 0 };
    };
    const stock = side(bookMoves === 'in' ? 'debit' : 'credit', 'المخزون');
    const other = side(bookMoves === 'in' ? 'credit' : 'debit', OTHER_SIDE[source]);
    const problems = [stock.problem, other.problem].filter(Boolean);
    if (problems.length) throw new Error(`لا يمكن ترحيل المستند لعدم اكتمال الروابط المحاسبية في ${bookName(book)}\nالروابط الناقصة: ${problems.join('، ')}`);
    return { stock: stock.accountId, other: other.accountId };
  }
  const typeAccounts = await resolveDocTypeAccountsByJournal(book.id, orgId, tx);
  const stock = typeAccounts?.inventoryAccountId ?? book.inventoryAccountId ?? null;
  const purchases = typeAccounts?.purchaseAccountId ?? book.purchaseAccountId;
  const cogs = typeAccounts?.cogsAccountId ?? book.cogsAccountId;
  const other = (source === 'purchase' || (source === 'manual' && moving === 'in' && book.docType !== 'inventory_count') ? purchases : cogs) ?? null;
  if (!stock && !other) return null;
  if (!stock || !other) {
    throw new Error(`لا يمكن ترحيل المستند لعدم اكتمال الروابط المحاسبية في ${bookName(book)}\nالروابط الناقصة: ${stock ? OTHER_SIDE[source] : 'المخزون'}`);
  }
  return { stock, other };
}

/** As stockAccounts, for a voucher that must have its entry. */
export async function requiredStockAccounts(tx: DbClient, orgId: number, book: Book, source: StockSource, moving: 'in' | 'out') {
  const accounts = await stockAccounts(tx, orgId, book, source, moving);
  if (!accounts) throw new Error(`لا يمكن ترحيل المستند لعدم اكتمال الروابط المحاسبية في ${bookName(book)}\nالروابط الناقصة: المخزون، ${OTHER_SIDE[source]}`);
  return accounts;
}
