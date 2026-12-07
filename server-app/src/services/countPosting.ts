import { and, asc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import {
  documentJournals, inventoryCountItems, inventoryCounts, journalEntries, pendingStockMovements, unpostAudit,
} from '../schema.js';
import { averageCostForPosting } from './costing.js';
import { enterPostingMode } from './postingMode.js';
import { insertJournalEntry, resolveDocTypeAccountsByJournal, validateAccounts, type DbClient } from './PostingEngine.js';
import { moveQuantity } from './stockVoucherPosting.js';
import type { PostingHooks, PostingUser } from './documentPosters.js';

/**
 * Inventory counts.
 *
 * A count moves stock by the difference between what was counted and what the
 * system had when the count started, not up to the counted quantity: sales made
 * while counting stay counted. Posting values every difference at the warehouse
 * average, which a count never changes.
 */

export const COUNT_SOURCE = 'inventory_count';
type Count = typeof inventoryCounts.$inferSelect;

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
      movementDate: count.createdAt, productId: item.productId!, warehouseId: count.warehouseId,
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
  const typeAccounts = await resolveDocTypeAccountsByJournal(count.journalId, count.orgId, tx);
  const stock = typeAccounts?.inventoryAccountId ?? book?.inventoryAccountId ?? null;
  const difference = typeAccounts?.cogsAccountId ?? book?.cogsAccountId ?? null;
  if (!stock && !difference) return null;
  if (!stock || !difference) throw new Error('دفتر الجرد يحتاج حساب المخزون وحساب التكلفة (فروق الجرد) معًا');
  const target = Number((book?.issuanceConfig as { journalBookId?: unknown } | null)?.journalBookId);
  return { stock, difference, journalId: target || count.journalId };
}

export async function postCount(user: PostingUser, input: { invoiceId: number }, hooks: PostingHooks = {}) {
  return db.transaction(async (tx) => {
    await enterPostingMode(tx);
    await hooks.check?.(tx);
    const count = await lockCount(tx, user.orgId, input.invoiceId);
    if (count.isPosted) throw new Error('الجرد مرحَّل مسبقاً');
    let value = 0;
    for (const item of await differences(tx, count.id)) {
      const unitCost = await averageCostForPosting(tx, { orgId: count.orgId, productId: item.productId!, warehouseId: count.warehouseId });
      value += Number(item.difference) * unitCost;
      await tx.update(inventoryCountItems).set({ unitCost: unitCost.toFixed(4) }).where(eq(inventoryCountItems.id, item.id));
    }
    const accounts = await countAccounts(tx, count);
    const amount = Math.abs(value).toFixed(4);
    let entry: { id: number; entryNumber: string } | null = null;
    if (accounts && Number(amount) > 0) {
      await validateAccounts([accounts.stock, accounts.difference], tx);
      // A shortage (negative value) costs money; a surplus gives some back.
      const [debit, credit] = value > 0 ? [accounts.stock, accounts.difference] : [accounts.difference, accounts.stock];
      const description = `فروق جرد ${count.countNumber}`;
      entry = await insertJournalEntry({
        orgId: count.orgId, userId: user.id, date: count.createdAt, description, reference: count.countNumber,
        sourceDocType: COUNT_SOURCE, sourceDocId: count.id, sourceDocNumber: count.countNumber, journalId: accounts.journalId,
        lines: [
          { accountId: debit, accountCode: '', accountName: '', debit: amount, credit: '0.0000', description },
          { accountId: credit, accountCode: '', accountName: '', debit: '0.0000', credit: amount, description },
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
      .set({ status: 'unposted', linkedJournalEntryId: null, updatedAt: new Date() }).where(ownMovements(count));
    const deleted = count.generatedJournalEntryId
      ? await tx.delete(journalEntries)
          .where(and(eq(journalEntries.id, count.generatedJournalEntryId), eq(journalEntries.orgId, count.orgId)))
          .returning({ id: journalEntries.id, number: journalEntries.entryNumber, journalId: journalEntries.journalId })
      : [];
    await tx.insert(unpostAudit).values({
      orgId: count.orgId, postingBatchId: randomUUID(), sourceDocumentType: COUNT_SOURCE, sourceDocumentId: count.id,
      sourceDocumentNumber: count.countNumber, userId: user.id, reason: input.reason ?? null,
      deletedDocuments: deleted.map((entry) => ({
        documentType: 'journal_entry', documentId: entry.id, documentNumber: entry.number, journalId: entry.journalId,
      })),
    });
    await hooks.done?.(tx, null);
    return { success: true };
  });
}
