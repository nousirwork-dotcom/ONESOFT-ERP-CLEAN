import { and, eq, inArray } from 'drizzle-orm';
import { bookTable } from '../../../client-app/src/shared/lib/bookLinks.js';
import { chartOfAccounts, documentJournals, paymentMethods, pendingAccountMovements, purchaseInvoices, salesInvoices } from '../schema.js';
import {
  buildPurchaseInvoiceLines, buildSalesPostingLines, paymentNames, paymentsOf, resolveDocTypeAccounts, resolveDocTypeAccountsByJournal, tableOf, toHalala, WHOLE_PAYMENT,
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

const PURCHASES = ['PURCHASES', 'NETSALES', 'TOTAL_EXCLUSIVE_VAT'];
const TAX = ['TAX', 'TOTAL_VAT'];
const DISCOUNT = ['DISCOUNT', 'DISCOUNT_AMOUNT'];

export type DocumentEntry = {
  lines: PostingLine[];
  /** Each thing the book lacks, by name: the document is neither saved nor posted. */
  problems: string[];
};

/** The entry of a purchase invoice or return, from its book. */
export async function purchaseEntry(tx: DbClient, stored: PurchaseInvoice, book: Book | null, orgId: number): Promise<DocumentEntry> {
  if (!book || !bookTable(book.paymentTypesConfig as PaymentTypesConfig | null, book.docType).links.length) {
    const { lines, warnings } = await buildPurchaseInvoiceLines(stored, book, orgId);
    return { lines, problems: warnings };
  }
  const invoice = inBaseCurrency(stored);
  const isReturn = invoice.invoiceType === 'return';
  const payments = paymentsOf(invoice);
  const links = tableOf(book, invoice.paymentMethod, Object.keys(payments)).filter(isUsed);
  const supplierAccount = payments.ACCOUNT ? await ownAccountOf(tx, orgId, 'supplier', invoice.supplierId) : null;
  const problems: string[] = [];
  const total = Number(invoice.total ?? 0);
  // One line for the whole total, as older books have it, or a line for each way it was paid.
  const whole = links.some((link) => WHOLE_PAYMENT.includes(codeOf(link)) && link.accountId);
  const methodRows = whole ? [] : await tx.select({ code: paymentMethods.code, nameAr: paymentMethods.nameAr }).from(paymentMethods).where(eq(paymentMethods.orgId, orgId));
  const methodName = (code: string) => (code === 'ACCOUNT' ? 'حساب المورد (آجل)' : `طريقة السداد «${methodRows.find((row) => row.code === code)?.nameAr ?? (code === 'CHECK' ? 'شيك' : code)}»`);

  const parts = [
    { name: 'المشتريات', codes: PURCHASES, side: 'debit', value: Number(invoice.subtotal ?? 0) },
    { name: 'الضريبة', codes: TAX, side: 'debit', value: Number(invoice.taxAmount ?? 0) },
    { name: 'الخصم', codes: DISCOUNT, side: 'credit', value: Number(invoice.discountAmount ?? 0) },
    ...(whole
      ? [{ name: 'إجمالي السداد', codes: WHOLE_PAYMENT, side: 'credit', value: total, account: Object.keys(payments).join() === 'ACCOUNT' ? supplierAccount : null }]
      : Object.entries(payments).map(([code, value]) => ({ name: methodName(code), codes: paymentNames(code), side: 'credit', value, account: code === 'ACCOUNT' ? supplierAccount : null }))),
  ] as Array<{ name: string; codes: string[]; side: 'debit' | 'credit'; value: number; account?: number | null }>;
  const paid = Object.values(payments).reduce((sum, value) => sum + value, 0);
  if (whole && Object.keys(payments).length > 1) problems.push('سطر لكل طريقة سداد (الدفتر فيه سطر واحد للإجمالي)');
  if (!whole && Math.abs(paid - total) >= 0.01) problems.push('المبلغ الموزع على طرق السداد لا يساوي إجمالي الفاتورة');

  const found = parts.filter((part) => part.value !== 0).map((part) => {
    const matches = links.filter((link) => part.codes.includes(codeOf(link)));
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
  // To the halala, as sales are (PostingEngine.toHalala): the rounding goes on the purchases line.
  return { lines: toHalala(lines, found.findIndex((part) => part.codes === PURCHASES)), problems };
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
  const entry = await salesEntry(tx, invoice, book, orgId);
  assertEntryComplete(entry, book, 'حفظ');
  await assertPostableAccounts(tx, entry, orgId, invoice.customerId ? 'customer' : 'none');
}

/**
 * What posting would refuse, refused when saving: a parent, stopped or non-posting account in the entry.
 * A sale on account is the usual case: a customer without an account of their own (or no customer) leaves
 * the book's customers account, a parent, on it.
 */
async function assertPostableAccounts(tx: DbClient, entry: DocumentEntry, orgId: number, party: 'customer' | 'supplier' | 'none') {
  const ids = [...new Set(entry.lines.filter((line) => Number(line.debit) || Number(line.credit)).map((line) => line.accountId).filter((id): id is number => !!id))];
  if (!ids.length) return;
  const accounts = await tx.select({ code: chartOfAccounts.code, name: chartOfAccounts.name, isParent: chartOfAccounts.isParent, isActive: chartOfAccounts.isActive, allowPosting: chartOfAccounts.allowPosting })
    .from(chartOfAccounts).where(and(eq(chartOfAccounts.orgId, orgId), inArray(chartOfAccounts.id, ids)));
  for (const account of accounts) {
    const named = `"${account.code} - ${account.name}"`;
    if (account.isParent) {
      const who = party === 'customer' ? 'العميل ليس له حساب فرعي؛ افتح بطاقته وأنشئ حسابه، أو' : party === 'supplier' ? 'المورد ليس له حساب فرعي؛ افتح بطاقته وأنشئ حسابه، أو' : 'اختر الطرف صاحب الحساب الفرعي، أو';
      throw new Error(`لا يمكن حفظ المستند: الحساب ${named} تجميعي ولا يُرحَّل عليه. ${who} اربط الدفتر بحساب فرعي`);
    }
    if (!account.isActive) throw new Error(`لا يمكن حفظ المستند: الحساب ${named} موقوف`);
    if (account.allowPosting === false) throw new Error(`لا يمكن حفظ المستند: الحساب ${named} لا يسمح بالترحيل`);
  }
}

/** As assertSalesLinked, for a purchase invoice or return. */
export async function assertPurchaseLinked(tx: DbClient, invoice: PurchaseInvoice, orgId: number) {
  if (purchaseStockDirection(invoice.invoiceType) === 0 || ['draft', 'cancelled'].includes(invoice.status)) return;
  const book = await bookOf(tx, invoice.journalId, orgId);
  const entry = await purchaseEntry(tx, invoice, book, orgId);
  assertEntryComplete(entry, book, 'حفظ');
  await assertPostableAccounts(tx, entry, orgId, invoice.supplierId ? 'supplier' : 'none');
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
  await insertAccountRows(tx, lines, { orgId, sourceDocType, sourceDocId: invoice.id, sourceDocNumber: invoice.invoiceNumber, movementDate: invoice.invoiceDate, name: 'فاتورة مبيعات' });
}

/** One row per account, as the table holds them; what has no account keeps its own name. */
async function insertAccountRows(tx: DbClient, lines: PostingLine[], { name, ...source }: { orgId: number; sourceDocType: string; sourceDocId: number; sourceDocNumber: string; movementDate: Date; name: string }) {
  const rows = new Map<string, typeof pendingAccountMovements.$inferInsert>();
  for (const line of lines) {
    if (Number(line.debit) === 0 && Number(line.credit) === 0) continue;
    const key = line.accountId ? String(line.accountId) : `none:${line.description}`;
    const previous = rows.get(key);
    rows.set(key, {
      ...source,
      accountId: line.accountId ?? null,
      debit: (Number(previous?.debit ?? 0) + Number(line.debit)).toFixed(4),
      credit: (Number(previous?.credit ?? 0) + Number(line.credit)).toFixed(4),
      description: previous?.description ?? line.description ?? `${name} ${source.sourceDocNumber}`,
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
  await insertAccountRows(tx, lines, { orgId, sourceDocType: 'purchase_invoice', sourceDocId: invoice.id, sourceDocNumber: invoice.invoiceNumber, movementDate: invoice.invoiceDate, name: 'فاتورة مشتريات' });
}

/** What a book says about accounts: two books alike here make the same entries, however their links are stored. */
export function linksOf(book: Pick<Book, 'docType' | 'paymentTypesConfig' | 'cashAccountId' | 'salesAccountId' | 'creditAccountId' | 'taxAccountId' | 'discountAccountId'>): string {
  const config = book.paymentTypesConfig as PaymentTypesConfig | null;
  // A line still without its source or its account posts nothing yet.
  const bare = (links: AccountLinkConfig[] | undefined) => (links ?? []).filter((link) => codeOf(link) && link.accountId).map((link) => `${codeOf(link).replace(/_AMOUNT$/, '')}|${link.postingSide || ''}|${link.accountId}`).sort();
  const { links, conflicts } = bookTable<AccountLinkConfig>(config, book.docType);
  return JSON.stringify([
    conflicts.length ? (config?.types ?? []).map((type) => bare(config?.accountLinksByType?.[String(type.id)] ?? config?.accountLinks)) : bare(links),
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

/** The unposted invoices that the book's links, changed from `before` to `after`, take off the accounts they show on now. */
async function movedBy(tx: DbClient, before: Book, after: Book, orgId: number) {
  if (linksOf(before) === linksOf(after)) return { sales: [], purchases: [] };
  type Row = { accountId?: number | null; debit: string; credit: string };
  const accounts = (rows: Row[]) => {
    const sums = new Map<number, [number, number]>();
    for (const row of rows) { const [debit, credit] = sums.get(row.accountId ?? 0) ?? [0, 0]; sums.set(row.accountId ?? 0, [debit + Number(row.debit), credit + Number(row.credit)]); }
    return [...sums].filter(([, [debit, credit]]) => debit || credit).map(([id, [debit, credit]]) => `${id}:${debit.toFixed(2)}:${credit.toFixed(2)}`).sort().join();
  };
  const { sales, purchases } = await unpostedOf(tx, after, orgId);
  const ids = [...sales, ...purchases].map((invoice) => invoice.id);
  const shown = new Map<string, Row[]>();
  for (const row of ids.length ? await tx.select().from(pendingAccountMovements).where(and(
    eq(pendingAccountMovements.orgId, orgId), eq(pendingAccountMovements.status, 'unposted'), inArray(pendingAccountMovements.sourceDocId, ids),
  )) : []) shown.set(`${row.sourceDocType}:${row.sourceDocId}`, [...(shown.get(`${row.sourceDocType}:${row.sourceDocId}`) ?? []), row]);
  const moves = async (type: string, id: number, entry: Promise<DocumentEntry>) => accounts(shown.get(`${type}:${id}`) ?? []) !== accounts((await entry).lines);
  const moved = { sales: [] as SalesInvoice[], purchases: [] as PurchaseInvoice[] };
  for (const invoice of sales) if (await moves(salesPendingSourceType(invoice.invoiceType), invoice.id, salesEntry(tx, invoice, after, orgId))) moved.sales.push(invoice);
  for (const invoice of purchases) if (await moves('purchase_invoice', invoice.id, purchaseEntry(tx, invoice, after, orgId))) moved.purchases.push(invoice);
  return moved;
}

/** How many invoices the change would move: asked of the user before it is saved. */
export async function countMoved(tx: DbClient, before: Book, after: Book, orgId: number): Promise<number> {
  const { sales, purchases } = await movedBy(tx, before, after, orgId);
  return sales.length + purchases.length;
}

/** After a book's links change: its unposted invoices show on the new accounts at once. Posted ones stay as they were posted. */
export async function refreshUnposted(tx: DbClient, before: Book, book: Book, orgId: number): Promise<{ updated: number; incomplete: string[] }> {
  const { sales, purchases } = await movedBy(tx, before, book, orgId);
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
  const { links } = bookTable<AccountLinkConfig>(book.paymentTypesConfig as PaymentTypesConfig | null, book.docType);
  if (links.length) {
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
