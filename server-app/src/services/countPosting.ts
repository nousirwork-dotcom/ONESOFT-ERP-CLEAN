import { and, asc, eq, gt, inArray, lt } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import {
  documentJournals, inventoryCountItems, inventoryCounts, journalEntries, pendingStockMovements, products, stockVoucherItems, stockVouchers, unpostAudit,
} from '../schema.js';
import { averageCostForPosting } from './costing.js';
import { enterPostingMode } from './postingMode.js';
import { insertJournalEntry, reserveDocumentNumber, validateAccounts, type AccountLinkConfig, type DbClient, type PaymentTypesConfig } from './PostingEngine.js';
import { requiredStockAccounts, stockAccounts } from './bookLinks.js';
import { bookTable } from '../../../client-app/src/shared/lib/bookLinks.js';
import { categoryOf } from '../../../client-app/src/shared/lib/bookCategories.js';
import { moveQuantity } from './stockVoucherPosting.js';
import type { PostingHooks, PostingUser } from './documentPosters.js';

/**
 * Inventory counts.
 *
 * A count moves stock by the difference between what was counted and what the
 * system had when the count started, not up to the counted quantity: sales made
 * while counting stay counted. Posting values every difference at the warehouse
 * average, which a count never changes.
 *
 * When the count's book names «ضبط مخزون» books (its issued documents), posting
 * issues what is short on one and receives what is over on the other, each a
 * voucher with its own entry by its book's accounts, as Aswaq does. Without
 * them, one entry by the count's book carries the net difference.
 *
 * «تقييم بسعر البيع»: when the count's book asks for it, each entry carries too
 * what a difference is worth above its cost at the sale price (without VAT),
 * against the book's «فرق تسعير الجرد» account: a shortage is charged at the sale
 * price, a surplus credited at it. An item not sold above its cost adds nothing.
 */

export const COUNT_SOURCE = 'inventory_count';
type Count = typeof inventoryCounts.$inferSelect;
/** The day a count is of: its movements, entry and vouchers are dated by it. */
export const countDay = (count: Pick<Count, 'countDate' | 'createdAt'>) => (count.countDate ? new Date(`${count.countDate}T12:00:00`) : count.createdAt);

const ownMovements = (count: Count) => and(
  eq(pendingStockMovements.orgId, count.orgId),
  eq(pendingStockMovements.sourceDocType, COUNT_SOURCE),
  eq(pendingStockMovements.sourceDocId, count.id),
);

export async function lockCount(tx: DbClient, orgId: number, id: number): Promise<Count> {
  const [count] = await tx.select().from(inventoryCounts)
    .where(and(eq(inventoryCounts.id, id), eq(inventoryCounts.orgId, orgId))).for('update');
  if (!count) throw new Error('جلسة الجرد غير موجودة');
  return count;
}

/** Lines with a difference, in item order so two documents cannot deadlock. */
const differences = async (tx: DbClient, countId: number) => (await tx.query.inventoryCountItems.findMany({
  where: eq(inventoryCountItems.countId, countId), orderBy: [asc(inventoryCountItems.productId)],
})).filter((item) => item.productId && Math.abs(Number(item.difference)) > 0.00005);

export async function saveCountEffects(tx: DbClient, count: Count) {
  if (!count.warehouseId) throw new Error('جلسة الجرد بدون مخزن');
  for (const item of await differences(tx, count.id)) {
    const quantity = Number(item.difference);
    const unitCost = await averageCostForPosting(tx, { orgId: count.orgId, productId: item.productId!, warehouseId: count.warehouseId });
    await moveQuantity(tx, count.orgId, item.productId!, count.warehouseId, quantity, unitCost);
    await tx.insert(pendingStockMovements).values({
      orgId: count.orgId, sourceDocType: COUNT_SOURCE, sourceDocId: count.id, sourceDocNumber: count.countNumber,
      movementDate: countDay(count), productId: item.productId!, warehouseId: count.warehouseId,
      quantity: quantity.toFixed(4), unitCost: unitCost.toFixed(4), status: 'unposted',
    });
  }
}

export async function removeCountEffects(tx: DbClient, count: Count) {
  const movements = await tx.query.pendingStockMovements.findMany({
    where: ownMovements(count), orderBy: [asc(pendingStockMovements.productId)],
  });
  for (const move of movements) await moveQuantity(tx, count.orgId, move.productId, move.warehouseId!, -Number(move.quantity), 0);
  await tx.delete(pendingStockMovements).where(ownMovements(count));
}

/** null = the count's book names no accounts (or there is no book): no entry. */
export async function countAccounts(tx: DbClient, count: Count) {
  if (!count.journalId) return null;
  const book = await tx.query.documentJournals.findFirst({
    where: and(eq(documentJournals.id, count.journalId), eq(documentJournals.orgId, count.orgId)),
  });
  if (!book) return null;
  const accounts = await stockAccounts(tx, count.orgId, book, 'manual', 'in');
  if (!accounts) return null;
  const target = Number((book.issuanceConfig as { journalBookId?: unknown } | null)?.journalBookId);
  return { stock: accounts.stock, difference: accounts.other, journalId: target || count.journalId };
}

type Book = typeof documentJournals.$inferSelect;
type Priced = { productId: number; productName: string; quantity: number; unitCost: number; salePrice: number };
/** What the lines are worth above their cost at the sale price. */
const markupOf = (lines: Priced[]) => lines.reduce((sum, line) => sum + line.quantity * Math.max(line.salePrice - line.unitCost, 0), 0);

/** The count book's «تقييم بسعر البيع»: its price difference account, or null when it values at cost. */
export async function salePricing(tx: DbClient, count: Pick<Count, 'journalId' | 'orgId'>, check = true) {
  if (!count.journalId) return null;
  const book = await tx.query.documentJournals.findFirst({ where: and(eq(documentJournals.id, count.journalId), eq(documentJournals.orgId, count.orgId)) });
  if (!book) return null;
  // The count book's link «فرق تسعير الجرد» (its accounting links, as any book's): with it, the sale price values the count.
  const { links } = bookTable<AccountLinkConfig>(book.paymentTypesConfig as PaymentTypesConfig | null, book.docType);
  const link = links.find((line) => String(line.postingName ?? '').trim().toUpperCase() === PRICE_DIFF);
  if (!link) return null;
  const account = Number(link.accountId);
  if (!account) throw new Error('سطر «فرق تسعير الجرد» في روابط دفتر الجرد بلا حساب: حدد الحساب أو احذف السطر');
  if (check) await validateAccounts([account], tx);
  return account;
}
/** The accounting link that values a count at the sale price. */
export const PRICE_DIFF = 'COUNT_PRICE_DIFF';

/** The «ضبط مخزون» books of the count's book: null when it names none. */
/**
 * The «ضبط مخزون» books of the count's book: the one its «دفتر مستند المخزون»
 * names, and its counterpart, the book of the other way in the same warehouse
 * with the same category. Null when it names none.
 */
export async function adjustmentBooks(tx: DbClient, count: Pick<Count, 'journalId' | 'orgId' | 'warehouseId'>) {
  if (!count.journalId) return null;
  const book = await tx.query.documentJournals.findFirst({ where: and(eq(documentJournals.id, count.journalId), eq(documentJournals.orgId, count.orgId)) });
  const config = (book?.issuanceConfig ?? {}) as { inventoryDocType?: unknown; inventoryDocBookId?: unknown; adjustIssueBookId?: unknown; adjustReceiptBookId?: unknown };
  const named = Number(config.inventoryDocBookId) || 0;
  const ids = {
    out: config.inventoryDocType === 'stock_issue_items' ? named : Number(config.adjustIssueBookId) || 0,
    in: config.inventoryDocType === 'stock_receipt_items' ? named : Number(config.adjustReceiptBookId) || 0,
  };
  if (!ids.out && !ids.in) return null;
  const books = await tx.query.documentJournals.findMany({ where: and(eq(documentJournals.orgId, count.orgId), eq(documentJournals.isActive, true)) });
  const byId = (id: number) => books.find((b) => b.id === id) ?? null;
  const counterpart = (of: Book | null, docType: string) => (of ? books.find((b) => b.docType === docType && b.warehouseId === of.warehouseId && categoryOf(b) === categoryOf(of)) ?? null : null);
  const out = ids.out ? byId(ids.out) : null;
  const inBook = ids.in ? byId(ids.in) : null;
  return { out: out ?? counterpart(inBook, 'stock_issue_items'), in: inBook ?? counterpart(out, 'stock_receipt_items') };
}

/** One «ضبط مخزون» voucher and its entry. The stock moved when the count was saved. */
async function issueAdjustment(tx: DbClient, user: PostingUser, count: Count, book: Book | null, moving: 'in' | 'out', lines: Priced[], pricing: number | null) {
  const kind = moving === 'out' ? 'صرف' : 'توريد';
  if (!book || !book.isActive || book.docType !== (moving === 'out' ? 'stock_issue_items' : 'stock_receipt_items')) {
    throw new Error(`حدد دفتر «ضبط مخزون - ${kind}» في خصائص السندات المصدرة لدفتر الجرد`);
  }
  if (book.warehouseId !== count.warehouseId) throw new Error(`دفتر ${book.name} ليس لمخزن الجرد`);
  const accounts = await requiredStockAccounts(tx, count.orgId, book, 'manual', moving);
  await validateAccounts([accounts.stock, accounts.other], tx);
  const { number } = await reserveDocumentNumber(book.id, count.orgId, tx);
  const total = lines.reduce((sum, line) => sum + line.quantity * line.unitCost, 0).toFixed(4);
  const [voucher] = await tx.insert(stockVouchers).values({
    orgId: count.orgId, voucherNumber: number, type: moving === 'out' ? 'issue' : 'receipt', voucherDate: countDay(count),
    warehouseId: count.warehouseId, branchId: null, reason: `${moving === 'out' ? 'عجز' : 'زيادة'} جرد ${count.countNumber}`,
    totalCost: total, status: 'confirmed', userId: user.id,
    sourceDocType: COUNT_SOURCE, sourceDocId: count.id, sourceDocNumber: count.countNumber, sourceJournalId: book.id,
  }).returning();
  await tx.insert(stockVoucherItems).values(lines.map((line, index) => ({
    voucherId: voucher.id, orgId: count.orgId, productId: line.productId, productName: line.productName,
    quantity: line.quantity.toFixed(4), unitCost: line.unitCost.toFixed(4), totalCost: (line.quantity * line.unitCost).toFixed(4), sortOrder: index,
  })));
  let entry: { id: number; entryNumber: string } | null = null;
  const markup = pricing ? markupOf(lines).toFixed(4) : '0.0000';
  if (Number(total) > 0 || Number(markup) > 0) {
    const description = `${kind} ضبط مخزون ${number} من جرد ${count.countNumber}`;
    const [debit, credit] = moving === 'out' ? [accounts.other, accounts.stock] : [accounts.stock, accounts.other];
    const priced = `فرق تسعير الجرد بسعر البيع ${count.countNumber}`;
    const [markupDebit, markupCredit] = moving === 'out' ? [accounts.other, pricing!] : [pricing!, accounts.other];
    entry = await insertJournalEntry({
      orgId: count.orgId, userId: user.id, date: countDay(count), description, reference: number,
      sourceDocType: moving === 'out' ? 'stock_issue' : 'stock_receipt', sourceDocId: voucher.id, sourceDocNumber: number,
      journalId: Number((book.issuanceConfig as { journalBookId?: unknown } | null)?.journalBookId) || book.id,
      generatedDocType: book.docType,
      lines: [
        ...(Number(total) > 0 ? [
          { accountId: debit, accountCode: '', accountName: '', debit: total, credit: '0.0000', description },
          { accountId: credit, accountCode: '', accountName: '', debit: '0.0000', credit: total, description },
        ] : []),
        ...(Number(markup) > 0 ? [
          { accountId: markupDebit, accountCode: '', accountName: '', debit: markup, credit: '0.0000', description: priced },
          { accountId: markupCredit, accountCode: '', accountName: '', debit: '0.0000', credit: markup, description: priced },
        ] : []),
      ],
      tx,
    });
    await tx.update(stockVouchers).set({ generatedJournalEntryId: entry.id }).where(eq(stockVouchers.id, voucher.id));
  }
  await tx.update(pendingStockMovements)
    .set({ status: 'linked', linkedJournalEntryId: entry?.id ?? null, linkedStockVoucherId: voucher.id, updatedAt: new Date() })
    .where(and(ownMovements(count), moving === 'out' ? lt(pendingStockMovements.quantity, '0') : gt(pendingStockMovements.quantity, '0')));
}

/** The item's sale price in the branch (its own price there, else its card's), without VAT. */
export async function branchSalePrice(tx: DbClient, productId: number, warehouseId: number | null) {
  const product = await tx.query.products.findFirst({ where: eq(products.id, productId), columns: { salePrice: true, branchPrices: true } });
  const own = warehouseId ? (product?.branchPrices as Record<string, string> | undefined)?.[String(warehouseId)] : undefined;
  return Number(own ?? product?.salePrice ?? 0) || 0;
}

export async function postCount(user: PostingUser, input: { invoiceId: number }, hooks: PostingHooks = {}) {
  return db.transaction(async (tx) => {
    await enterPostingMode(tx);
    await hooks.check?.(tx);
    const count = await lockCount(tx, user.orgId, input.invoiceId);
    if (count.isPosted) throw new Error('الجرد مرحَّل مسبقاً');
    let value = 0;
    const priced: Array<Priced & { difference: number }> = [];
    for (const item of await differences(tx, count.id)) {
      const unitCost = await averageCostForPosting(tx, { orgId: count.orgId, productId: item.productId!, warehouseId: count.warehouseId });
      const salePrice = await branchSalePrice(tx, item.productId!, count.warehouseId);
      value += Number(item.difference) * unitCost;
      priced.push({ productId: item.productId!, productName: item.productName ?? '', quantity: Math.abs(Number(item.difference)), unitCost, salePrice, difference: Number(item.difference) });
      await tx.update(inventoryCountItems).set({ unitCost: unitCost.toFixed(4), salePrice: salePrice.toFixed(4) }).where(eq(inventoryCountItems.id, item.id));
    }
    const pricing = await salePricing(tx, count);
    const short = priced.filter((line) => line.difference < 0);
    const over = priced.filter((line) => line.difference > 0);
    const adjusting = await adjustmentBooks(tx, count);
    if (adjusting) {
      if (short.length) await issueAdjustment(tx, user, count, adjusting.out, 'out', short, pricing);
      if (over.length) await issueAdjustment(tx, user, count, adjusting.in, 'in', over, pricing);
      await tx.update(inventoryCounts).set({ isPosted: true, postedAt: new Date(), generatedJournalEntryId: null }).where(eq(inventoryCounts.id, count.id));
      await hooks.done?.(tx, null);
      return { success: true, journalEntryId: null, entryNumber: null };
    }
    const accounts = await countAccounts(tx, count);
    const amount = Math.abs(value).toFixed(4);
    // At the sale price: shortages charged, surpluses credited, each above its cost.
    const markup = pricing ? markupOf(over) - markupOf(short) : 0;
    let entry: { id: number; entryNumber: string } | null = null;
    if (accounts && (Number(amount) > 0 || Math.abs(markup) > 0.00005)) {
      await validateAccounts([accounts.stock, accounts.difference], tx);
      // A shortage (negative value) costs money; a surplus gives some back.
      const [debit, credit] = value > 0 ? [accounts.stock, accounts.difference] : [accounts.difference, accounts.stock];
      const description = `فروق جرد ${count.countNumber}`;
      const priced = `فرق تسعير الجرد بسعر البيع ${count.countNumber}`;
      const net = Math.abs(markup).toFixed(4);
      const [markupDebit, markupCredit] = markup > 0 ? [pricing!, accounts.difference] : [accounts.difference, pricing!];
      entry = await insertJournalEntry({
        orgId: count.orgId, userId: user.id, date: countDay(count), description, reference: count.countNumber,
        sourceDocType: COUNT_SOURCE, sourceDocId: count.id, sourceDocNumber: count.countNumber, journalId: accounts.journalId,
        lines: [
          ...(Number(amount) > 0 ? [
            { accountId: debit, accountCode: '', accountName: '', debit: amount, credit: '0.0000', description },
            { accountId: credit, accountCode: '', accountName: '', debit: '0.0000', credit: amount, description },
          ] : []),
          ...(Number(net) > 0 ? [
            { accountId: markupDebit, accountCode: '', accountName: '', debit: net, credit: '0.0000', description: priced },
            { accountId: markupCredit, accountCode: '', accountName: '', debit: '0.0000', credit: net, description: priced },
          ] : []),
        ],
        tx,
      });
    }
    await tx.update(inventoryCounts)
      .set({ isPosted: true, postedAt: new Date(), generatedJournalEntryId: entry?.id ?? null }).where(eq(inventoryCounts.id, count.id));
    await tx.update(pendingStockMovements)
      .set({ status: 'linked', linkedJournalEntryId: entry?.id ?? null, updatedAt: new Date() }).where(ownMovements(count));
    await hooks.done?.(tx, entry?.entryNumber ?? null);
    return { success: true, journalEntryId: entry?.id ?? null, entryNumber: entry?.entryNumber ?? null };
  });
}

export async function unpostCount(user: PostingUser, input: { invoiceId: number; reason?: string }, hooks: PostingHooks = {}) {
  return db.transaction(async (tx) => {
    await enterPostingMode(tx);
    await hooks.check?.(tx);
    const count = await lockCount(tx, user.orgId, input.invoiceId);
    if (!count.isPosted) throw new Error('الجرد ليس مرحَّلاً');
    // Counts confirmed before the engine overwrote the stock: there is nothing to go back to.
    if (!count.postedAt) throw new Error('الجرد اتأكد قبل محرك الترحيل، فلا يمكن فك ترحيله');
    await tx.update(inventoryCounts)
      .set({ isPosted: false, postedAt: null, generatedJournalEntryId: null }).where(eq(inventoryCounts.id, count.id));
    await tx.update(pendingStockMovements)
      .set({ status: 'unposted', linkedJournalEntryId: null, linkedStockVoucherId: null, updatedAt: new Date() }).where(ownMovements(count));
    // Its «ضبط مخزون» vouchers go with their entries.
    const vouchers = await tx.delete(stockVouchers)
      .where(and(eq(stockVouchers.orgId, count.orgId), eq(stockVouchers.sourceDocType, COUNT_SOURCE), eq(stockVouchers.sourceDocId, count.id)))
      .returning({ id: stockVouchers.id, number: stockVouchers.voucherNumber, journalId: stockVouchers.sourceJournalId, entryId: stockVouchers.generatedJournalEntryId });
    const entryIds = [count.generatedJournalEntryId, ...vouchers.map((voucher) => voucher.entryId)].filter((id): id is number => !!id);
    const deleted = entryIds.length
      ? await tx.delete(journalEntries)
          .where(and(inArray(journalEntries.id, entryIds), eq(journalEntries.orgId, count.orgId)))
          .returning({ id: journalEntries.id, number: journalEntries.entryNumber, journalId: journalEntries.journalId })
      : [];
    await tx.insert(unpostAudit).values({
      orgId: count.orgId, postingBatchId: randomUUID(), sourceDocumentType: COUNT_SOURCE, sourceDocumentId: count.id,
      sourceDocumentNumber: count.countNumber, userId: user.id, reason: input.reason ?? null,
      deletedDocuments: [
        ...deleted.map((entry) => ({ documentType: 'journal_entry', documentId: entry.id, documentNumber: entry.number, journalId: entry.journalId })),
        ...vouchers.map((voucher) => ({ documentType: 'stock_voucher', documentId: voucher.id, documentNumber: voucher.number, journalId: voucher.journalId })),
      ],
    });
    await hooks.done?.(tx, null);
    return { success: true };
  });
}
