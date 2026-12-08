import { and, asc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { lacksStock } from '../lib/stockGuard.js';
import {
  documentJournals, inventory, journalEntries, pendingStockMovements, products, stockVoucherItems, stockVouchers,
  unpostAudit, warehouses,
} from '../schema.js';
import { applyReceiptsOnPost, averageCostForPosting, postedReceiptLine, reverseReceiptsOnUnpost } from './costing.js';
import { enterPostingMode } from './postingMode.js';
import { insertJournalEntry, resolveDocTypeAccountsByJournal, validateAccounts, type DbClient } from './PostingEngine.js';
import type { PostingHooks, PostingUser } from './documentPosters.js';

/**
 * Manual stock vouchers: receipt, issue, and transfer between warehouses.
 *
 * Saving moves the live quantity as an unposted movement. Posting fixes the
 * cost and makes the entry:
 *   receipt  — in at the voucher's cost, moving the warehouse average
 *   issue    — out at the warehouse average, which it does not change
 *   transfer — out at the source's average and in at that cost, moving the
 *              destination's average
 */

export const STOCK_VOUCHER_SOURCE = 'stock_voucher';

type Voucher = typeof stockVouchers.$inferSelect;
type VoucherItem = typeof stockVoucherItems.$inferSelect;

const voucherItems = (tx: DbClient, voucherId: number) => tx.query.stockVoucherItems.findMany({
  where: eq(stockVoucherItems.voucherId, voucherId),
  orderBy: [asc(stockVoucherItems.sortOrder), asc(stockVoucherItems.id)],
});

const ownMovements = (voucher: Voucher) => and(
  eq(pendingStockMovements.orgId, voucher.orgId),
  eq(pendingStockMovements.sourceDocType, STOCK_VOUCHER_SOURCE),
  eq(pendingStockMovements.sourceDocId, voucher.id),
);

/** Moves the live quantity, refusing to go below zero unless the branch allows it. */
export async function moveQuantity(tx: DbClient, orgId: number, productId: number, warehouseId: number, quantity: number, newRowCost: number) {
  const [current] = await tx.select().from(inventory)
    .where(and(eq(inventory.orgId, orgId), eq(inventory.productId, productId), eq(inventory.warehouseId, warehouseId)))
    .orderBy(inventory.id).limit(1).for('update');
  const next = Number(current?.quantity ?? 0) + quantity;
  if (await lacksStock(tx, warehouseId, productId, next, quantity)) {
    const product = await tx.query.products.findFirst({ where: eq(products.id, productId), columns: { name: true } });
    throw new Error(`الكمية المتاحة من الصنف "${product?.name ?? productId}" في المخزن أقل من المطلوب`);
  }
  if (current) {
    await tx.update(inventory).set({ quantity: next.toFixed(4), updatedAt: new Date() }).where(eq(inventory.id, current.id));
  } else {
    await tx.insert(inventory).values({
      orgId, productId, warehouseId, quantity: next.toFixed(4), avgCost: newRowCost.toFixed(4),
    });
  }
}

/** Records a just-saved voucher's live effect. */
export async function saveStockVoucherEffects(tx: DbClient, voucher: Voucher, items: VoucherItem[]) {
  const totals = new Map<number, { quantity: number; value: number }>();
  for (const item of items) {
    if (!item.productId) continue;
    const total = totals.get(item.productId) ?? { quantity: 0, value: 0 };
    total.quantity += Number(item.quantity);
    total.value += Number(item.quantity) * Number(item.unitCost ?? 0);
    totals.set(item.productId, total);
  }
  // In item order, so two vouchers with the same items cannot deadlock.
  for (const [productId, total] of [...totals].sort(([a], [b]) => a - b)) {
    const moves: Array<[number, number, number]> = [];
    const source = voucher.warehouseId!;
    if (voucher.type === 'receipt') {
      moves.push([source, total.quantity, total.value / total.quantity]);
    } else {
      const cost = await averageCostForPosting(tx, { orgId: voucher.orgId, productId, warehouseId: source });
      moves.push([source, -total.quantity, cost]);
      if (voucher.type === 'transfer') moves.push([voucher.toWarehouseId!, total.quantity, cost]);
    }
    for (const [warehouseId, quantity, unitCost] of moves) {
      await moveQuantity(tx, voucher.orgId, productId, warehouseId, quantity, unitCost);
      await tx.insert(pendingStockMovements).values({
        orgId: voucher.orgId,
        sourceDocType: STOCK_VOUCHER_SOURCE,
        sourceDocId: voucher.id,
        sourceDocNumber: voucher.voucherNumber,
        movementDate: voucher.voucherDate,
        productId,
        warehouseId,
        quantity: quantity.toFixed(4),
        unitCost: unitCost.toFixed(4),
        status: 'unposted',
      });
    }
  }
}

/** Takes back an unposted voucher's live effect, before deleting it. */
export async function removeStockVoucherEffects(tx: DbClient, voucher: Voucher) {
  const movements = await tx.query.pendingStockMovements.findMany({
    where: and(ownMovements(voucher), eq(pendingStockMovements.status, 'unposted')),
    orderBy: [asc(pendingStockMovements.productId), asc(pendingStockMovements.id)],
  });
  for (const move of movements) {
    if (move.warehouseId) await moveQuantity(tx, voucher.orgId, move.productId, move.warehouseId, -Number(move.quantity), 0);
  }
  await tx.delete(pendingStockMovements).where(ownMovements(voucher));
}

/**
 * The accounts a voucher posts to, or null when its setup names none: then it
 * moves stock without an entry, as manual vouchers always did. A half-done
 * setup is refused, so it cannot silently skip the entry.
 */
export async function stockVoucherAccounts(tx: DbClient, voucher: Voucher) {
  if (voucher.type === 'transfer') {
    const account = async (id: number | null) => (id
      ? (await tx.query.warehouses.findFirst({ where: and(eq(warehouses.id, id), eq(warehouses.orgId, voucher.orgId)) }))?.invAccountId
      : null) ?? null;
    const [credit, debit] = [await account(voucher.warehouseId), await account(voucher.toWarehouseId)];
    // One inventory account for both warehouses: the transfer changes no balance.
    if (debit === credit) return null;
    if (!debit || !credit) throw new Error('حدد حساب المخزون في المخزنين، أو اتركه فارغًا فيهما');
    return { debit, credit, journalId: voucher.sourceJournalId };
  }
  if (!voucher.sourceJournalId) return null;
  const book = await tx.query.documentJournals.findFirst({
    where: and(eq(documentJournals.id, voucher.sourceJournalId), eq(documentJournals.orgId, voucher.orgId)),
  });
  const typeAccounts = await resolveDocTypeAccountsByJournal(voucher.sourceJournalId, voucher.orgId, tx);
  const isReceipt = voucher.type === 'receipt';
  const stockAccount = typeAccounts?.inventoryAccountId ?? book?.inventoryAccountId ?? null;
  const otherAccount = (isReceipt
    ? typeAccounts?.purchaseAccountId ?? book?.purchaseAccountId
    : typeAccounts?.cogsAccountId ?? book?.cogsAccountId) ?? null;
  if (!stockAccount && !otherAccount) return null;
  if (!stockAccount || !otherAccount) {
    throw new Error(`دفتر السند يحتاج حساب المخزون ${isReceipt ? 'وحساب المشتريات' : 'وحساب التكلفة'} معًا`);
  }
  const target = Number((book?.issuanceConfig as { journalBookId?: unknown } | null)?.journalBookId);
  return {
    debit: isReceipt ? stockAccount : otherAccount,
    credit: isReceipt ? otherAccount : stockAccount,
    journalId: target || voucher.sourceJournalId,
  };
}

const LABEL = { receipt: 'سند توريد', issue: 'سند صرف', transfer: 'سند تحويل' } as const;

async function lockVoucher(tx: DbClient, orgId: number, id: number): Promise<Voucher> {
  const [voucher] = await tx.select().from(stockVouchers)
    .where(and(eq(stockVouchers.id, id), eq(stockVouchers.orgId, orgId))).for('update');
  if (!voucher || voucher.sourceDocId !== null) throw new Error('السند غير موجود');
  return voucher;
}

export async function postStockVoucher(user: PostingUser, input: { invoiceId: number }, hooks: PostingHooks = {}) {
  return db.transaction(async (tx) => {
    await enterPostingMode(tx);
    await hooks.check?.(tx);
    const voucher = await lockVoucher(tx, user.orgId, input.invoiceId);
    if (voucher.isPosted) throw new Error('السند مرحَّل مسبقاً');
    const items = (await voucherItems(tx, voucher.id)).filter((item) => item.productId);
    const base = { orgId: voucher.orgId, warehouseId: voucher.warehouseId };

    const lines = [];
    for (const item of items) {
      lines.push({
        productId: item.productId!,
        quantity: Number(item.quantity),
        unitCost: voucher.type === 'receipt'
          ? Number(item.unitCost ?? 0)
          : await averageCostForPosting(tx, { ...base, productId: item.productId! }),
      });
    }
    const effects = voucher.type === 'issue'
      ? lines.map(() => null)
      : await applyReceiptsOnPost(tx, voucher.type === 'transfer' ? { ...base, warehouseId: voucher.toWarehouseId } : base, lines);
    let total = 0;
    for (const [index, item] of items.entries()) {
      const { quantity, unitCost } = lines[index];
      const effect = effects[index];
      total += quantity * unitCost;
      await tx.update(stockVoucherItems).set({
        unitCost: unitCost.toFixed(4),
        totalCost: (quantity * unitCost).toFixed(4),
        avgCostBefore: effect ? effect.avgCostBefore.toFixed(4) : null,
        avgCostAfter: effect ? effect.avgCostAfter.toFixed(4) : null,
        postedQtyBefore: effect ? effect.postedQtyBefore.toFixed(4) : null,
      }).where(eq(stockVoucherItems.id, item.id));
    }
    const totalCost = total.toFixed(4);

    const accounts = await stockVoucherAccounts(tx, voucher);
    let entry: { id: number; entryNumber: string } | null = null;
    if (accounts && Number(totalCost) > 0) {
      await validateAccounts([accounts.debit, accounts.credit], tx);
      const description = `${LABEL[voucher.type]} ${voucher.voucherNumber}`;
      entry = await insertJournalEntry({
        orgId: voucher.orgId,
        userId: user.id,
        date: voucher.voucherDate,
        description: voucher.reason ? `${description} - ${voucher.reason}` : description,
        reference: voucher.voucherNumber,
        sourceDocType: `stock_${voucher.type}`,
        sourceDocId: voucher.id,
        sourceDocNumber: voucher.voucherNumber,
        journalId: accounts.journalId ?? undefined,
        lines: [
          { accountId: accounts.debit, accountCode: '', accountName: '', debit: totalCost, credit: '0.0000', description },
          { accountId: accounts.credit, accountCode: '', accountName: '', debit: '0.0000', credit: totalCost, description },
        ],
        tx,
      });
    }
    await tx.update(stockVouchers)
      .set({ isPosted: true, postedAt: new Date(), totalCost, generatedJournalEntryId: entry?.id ?? null })
      .where(eq(stockVouchers.id, voucher.id));
    await tx.update(pendingStockMovements)
      .set({ status: 'linked', linkedJournalEntryId: entry?.id ?? null, linkedStockVoucherId: voucher.id, updatedAt: new Date() })
      .where(and(ownMovements(voucher), eq(pendingStockMovements.status, 'unposted')));
    await hooks.done?.(tx, entry?.entryNumber ?? null);
    return { success: true, journalEntryId: entry?.id ?? null, entryNumber: entry?.entryNumber ?? null };
  });
}

export async function unpostStockVoucher(user: PostingUser, input: { invoiceId: number; reason?: string }, hooks: PostingHooks = {}) {
  return db.transaction(async (tx) => {
    await enterPostingMode(tx);
    await hooks.check?.(tx);
    const voucher = await lockVoucher(tx, user.orgId, input.invoiceId);
    if (!voucher.isPosted) throw new Error('السند ليس مرحَّلاً');
    const movement = await tx.query.pendingStockMovements.findFirst({ where: ownMovements(voucher) });
    // Saved before vouchers went through the engine: there is no movement to go back to.
    if (!movement) throw new Error('السند اتسجّل قبل محرك الترحيل، فلا يمكن فك ترحيله');

    if (voucher.type !== 'issue') {
      const lines = (await voucherItems(tx, voucher.id)).map(postedReceiptLine);
      await reverseReceiptsOnUnpost(tx, {
        orgId: voucher.orgId,
        warehouseId: voucher.type === 'transfer' ? voucher.toWarehouseId : voucher.warehouseId,
      }, lines);
    }
    await tx.update(stockVouchers)
      .set({ isPosted: false, postedAt: null, generatedJournalEntryId: null })
      .where(eq(stockVouchers.id, voucher.id));
    await tx.update(pendingStockMovements)
      .set({ status: 'unposted', linkedJournalEntryId: null, linkedStockVoucherId: null, updatedAt: new Date() })
      .where(ownMovements(voucher));

    const deleted = voucher.generatedJournalEntryId
      ? await tx.delete(journalEntries)
          .where(and(eq(journalEntries.id, voucher.generatedJournalEntryId), eq(journalEntries.orgId, voucher.orgId)))
          .returning({ id: journalEntries.id, number: journalEntries.entryNumber, journalId: journalEntries.journalId })
      : [];
    await tx.insert(unpostAudit).values({
      orgId: voucher.orgId,
      postingBatchId: randomUUID(),
      sourceDocumentType: `stock_${voucher.type}`,
      sourceDocumentId: voucher.id,
      sourceDocumentNumber: voucher.voucherNumber,
      userId: user.id,
      reason: input.reason ?? null,
      deletedDocuments: deleted.map((entry) => ({
        documentType: 'journal_entry', documentId: entry.id, documentNumber: entry.number, journalId: entry.journalId,
      })),
    });
    await hooks.done?.(tx, null);
    return { success: true };
  });
}
