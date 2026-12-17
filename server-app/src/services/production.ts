import { and, desc, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { bookTable } from '../../../client-app/src/shared/lib/bookLinks.js';
import { db } from '../db.js';
import {
  documentJournals, journalEntries, pendingStockMovements, productionOrderLines, productionOrders, products,
  stockVoucherItems, stockVouchers, unpostAudit,
} from '../schema.js';
import { applyPurchaseCostOnPost, averageCostForPosting, costOfOversold, reversePurchaseCostOnUnpost } from './costing.js';
import { moveQuantity } from './stockVoucherPosting.js';
import { insertJournalEntry, validateAccounts, type DbClient } from './PostingEngine.js';
import { assertOpenDays } from './postingPipeline.js';
import { assertFiscalDay } from './fiscalYears.js';
import { enterPostingMode } from './postingMode.js';

/**
 * Production orders. Each step is posted as it is done, as a stock voucher of the order:
 *   issue    — components out of the materials warehouse at its average: Dr work in progress, Cr materials stock
 *   receipt  — the made product into the output warehouse: Dr finished stock, Cr work in progress, at
 *              the order's work in progress still unreceived × this quantity ÷ the quantity still to make
 *              (the last receipt, or one past the planned quantity, takes all that is left)
 * Only the latest step can be undone, so every average it moved is put back exactly.
 */
export const PRODUCTION_SOURCE = 'production_order';
const EPSILON = 0.0001;

type Order = typeof productionOrders.$inferSelect;
type User = { id: number; orgId: number };

/** The book's accounts — materials (COST), work in progress (WIP), finished goods (FINISHED, else COST) — or null: no links, stock moves with no entry. */
async function productionAccounts(tx: DbClient, order: Order) {
  if (!order.journalId) return null;
  const book = await tx.query.documentJournals.findFirst({ where: and(eq(documentJournals.id, order.journalId), eq(documentJournals.orgId, order.orgId)) });
  if (!book) return null;
  const { links } = bookTable<any>(book.paymentTypesConfig as any, book.docType);
  const of = (code: string) => (links as any[]).find((link) => String(link.postingName ?? '').trim().toUpperCase() === code && link.accountId)?.accountId as number | undefined;
  const materials = of('COST'); const wip = of('WIP'); const finished = of('FINISHED') ?? materials;
  if (!materials && !wip) return null;
  if (!materials || !wip) throw new Error(`أكمل الروابط المحاسبية في دفتر «${book.name}»: ${materials ? 'إنتاج تحت التشغيل (WIP)' : 'مخزون الخامات (COST)'}`);
  const target = Number((book.issuanceConfig as { journalBookId?: unknown } | null)?.journalBookId) || null;
  return { materials, wip, finished: finished!, journalId: target };
}

async function lockOrder(tx: DbClient, user: User, id: number): Promise<Order> {
  const [order] = await tx.select().from(productionOrders).where(and(eq(productionOrders.id, id), eq(productionOrders.orgId, user.orgId))).for('update');
  if (!order) throw new Error('أمر التصنيع غير موجود');
  return order;
}

async function nextStepNumber(tx: DbClient, order: Order) {
  const [row] = (await tx.execute(sql`SELECT count(*)::int AS n FROM stock_vouchers WHERE org_id = ${order.orgId} AND source_doc_type = ${PRODUCTION_SOURCE} AND source_doc_id = ${order.id}`)).rows as Array<{ n: number }>;
  return `${order.orderNumber}-${Number(row?.n ?? 0) + 1}`;
}

/** One posted step: its voucher, its items, its entry and the movements reports read by date. */
async function recordStep(tx: DbClient, user: User, order: Order, step: {
  type: 'issue' | 'receipt'; date: string; warehouseId: number; reason: string;
  items: Array<{ productId: number; name: string; quantity: number; unitCost: number; effect?: { avgCostBefore: number; avgCostAfter: number; postedQtyBefore: number } }>;
}) {
  const total = step.items.reduce((sum, item) => sum + item.quantity * item.unitCost, 0);
  const number = await nextStepNumber(tx, order);
  const accounts = await productionAccounts(tx, order);
  let entry: { id: number; entryNumber: string } | null = null;
  if (accounts && total > EPSILON) {
    const [debit, credit] = step.type === 'issue' ? [accounts.wip, accounts.materials] : [accounts.finished, accounts.wip];
    await validateAccounts([debit, credit], tx);
    const amount = total.toFixed(4); const description = `${step.reason} ${number}`;
    entry = await insertJournalEntry({
      orgId: order.orgId, userId: user.id, date: new Date(step.date), description, reference: number,
      sourceDocType: step.type === 'issue' ? 'production_issue' : 'production_receipt', sourceDocId: order.id, sourceDocNumber: number,
      journalId: accounts.journalId ?? undefined,
      lines: [
        { accountId: debit, accountCode: '', accountName: '', debit: amount, credit: '0.0000', description },
        { accountId: credit, accountCode: '', accountName: '', debit: '0.0000', credit: amount, description },
      ],
      tx,
    });
  }
  const [voucher] = await tx.insert(stockVouchers).values({
    orgId: order.orgId, voucherNumber: number, type: step.type, voucherDate: new Date(step.date), warehouseId: step.warehouseId,
    reason: step.reason, totalCost: total.toFixed(4), userId: user.id, sourceDocType: PRODUCTION_SOURCE, sourceDocId: order.id,
    sourceDocNumber: order.orderNumber, sourceJournalId: order.journalId, generatedJournalEntryId: entry?.id ?? null, isPosted: true, postedAt: new Date(),
  }).returning();
  if (entry) await tx.update(journalEntries).set({ sourceDocId: voucher.id }).where(eq(journalEntries.id, entry.id));
  for (const [index, item] of step.items.entries()) {
    await tx.insert(stockVoucherItems).values({
      voucherId: voucher.id, orgId: order.orgId, productId: item.productId, productName: item.name, quantity: item.quantity.toFixed(4),
      unitCost: item.unitCost.toFixed(4), totalCost: (item.quantity * item.unitCost).toFixed(4), sortOrder: index,
      avgCostBefore: item.effect ? item.effect.avgCostBefore.toFixed(4) : null, avgCostAfter: item.effect ? item.effect.avgCostAfter.toFixed(4) : null,
      postedQtyBefore: item.effect ? item.effect.postedQtyBefore.toFixed(4) : null,
    });
    await tx.insert(pendingStockMovements).values({
      orgId: order.orgId, sourceDocType: `production_${step.type}`, sourceDocId: voucher.id, sourceDocNumber: number, movementDate: new Date(step.date),
      productId: item.productId, warehouseId: step.warehouseId, quantity: ((step.type === 'issue' ? -1 : 1) * item.quantity).toFixed(4),
      unitCost: item.unitCost.toFixed(4), status: 'linked', linkedJournalEntryId: entry?.id ?? null, linkedStockVoucherId: voucher.id, updatedAt: new Date(),
    });
  }
  return { voucherId: voucher.id, number, total, entryNumber: entry?.entryNumber ?? null };
}

async function guardDay(tx: DbClient, orgId: number, date: string) {
  await assertOpenDays(tx, orgId, date);
  await assertFiscalDay(tx, orgId, date);
}

/** Issues components to the order: each out of the materials warehouse at its average now. */
export async function issueMaterials(user: User, input: { orderId: number; date: string; lines: Array<{ componentId: number; quantity: number }> }) {
  return db.transaction(async (tx) => {
    await enterPostingMode(tx);
    const order = await lockOrder(tx, user, input.orderId);
    if (order.status !== 'open') throw new Error('أمر التصنيع ليس مفتوحًا');
    await guardDay(tx, order.orgId, input.date);
    const totals = new Map<number, number>();
    for (const line of input.lines) if (line.quantity > EPSILON) totals.set(line.componentId, (totals.get(line.componentId) ?? 0) + line.quantity);
    if (!totals.size) throw new Error('أدخل كمية لمكوّن واحد على الأقل');
    const items = [];
    // In item order, so two orders issuing the same items cannot deadlock.
    for (const [productId, quantity] of [...totals].sort(([a], [b]) => a - b)) {
      const product = await tx.query.products.findFirst({ where: and(eq(products.id, productId), eq(products.orgId, order.orgId)) });
      if (!product) throw new Error('المكوّن غير موجود');
      if (product.itemType !== 'stock') throw new Error(`المكوّن "${product.name}" ليس صنفًا مخزنيًا`);
      const key = { orgId: order.orgId, productId, warehouseId: order.materialWarehouseId };
      const unitCost = (await averageCostForPosting(tx, key)) || (await costOfOversold(tx, key)) || Number(product.purchasePrice ?? 0);
      await moveQuantity(tx, order.orgId, productId, order.materialWarehouseId, -quantity, unitCost);
      items.push({ productId, name: product.name, quantity, unitCost });
      const [line] = await tx.select().from(productionOrderLines).where(and(eq(productionOrderLines.orderId, order.id), eq(productionOrderLines.componentId, productId))).limit(1);
      if (line) {
        await tx.update(productionOrderLines).set({
          issuedQuantity: (Number(line.issuedQuantity) + quantity).toFixed(4), issuedCost: (Number(line.issuedCost) + quantity * unitCost).toFixed(4),
        }).where(eq(productionOrderLines.id, line.id));
      } else {
        await tx.insert(productionOrderLines).values({ orderId: order.id, componentId: productId, plannedQuantity: '0', issuedQuantity: quantity.toFixed(4), issuedCost: (quantity * unitCost).toFixed(4), sortOrder: 999 });
      }
    }
    const step = await recordStep(tx, user, order, { type: 'issue', date: input.date, warehouseId: order.materialWarehouseId, reason: 'صرف خامات لأمر التصنيع', items });
    await tx.update(productionOrders).set({ issuedCost: (Number(order.issuedCost) + step.total).toFixed(4), updatedAt: new Date() }).where(eq(productionOrders.id, order.id));
    return step;
  });
}

/** Receives made product into the output warehouse at its share of the work in progress. */
export async function receiveProduct(user: User, input: { orderId: number; date: string; quantity: number }) {
  return db.transaction(async (tx) => {
    await enterPostingMode(tx);
    const order = await lockOrder(tx, user, input.orderId);
    if (order.status !== 'open') throw new Error('أمر التصنيع ليس مفتوحًا');
    if (!(input.quantity > EPSILON)) throw new Error('أدخل الكمية المستلمة');
    await guardDay(tx, order.orgId, input.date);
    const product = await tx.query.products.findFirst({ where: and(eq(products.id, order.productId), eq(products.orgId, order.orgId)) });
    if (!product) throw new Error('الصنف غير موجود');
    const inProgress = Number(order.issuedCost) - Number(order.receivedCost);
    if (inProgress <= EPSILON) throw new Error('لم تُصرف خامات بعد على هذا الأمر: اصرف الخامات أولًا');
    const toMake = Number(order.quantity) - Number(order.receivedQuantity);
    const value = input.quantity >= toMake - EPSILON ? inProgress : (inProgress * input.quantity) / toMake;
    const unitCost = value / input.quantity;
    const key = { orgId: order.orgId, productId: order.productId, warehouseId: order.outputWarehouseId };
    // The average first, from the stock posted before this receipt; then the quantity.
    const effect = await applyPurchaseCostOnPost(tx, key, input.quantity, unitCost);
    await moveQuantity(tx, order.orgId, order.productId, order.outputWarehouseId, input.quantity, unitCost);
    const step = await recordStep(tx, user, order, {
      type: 'receipt', date: input.date, warehouseId: order.outputWarehouseId, reason: 'استلام إنتاج تام',
      items: [{ productId: order.productId, name: product.name, quantity: input.quantity, unitCost, effect }],
    });
    await tx.update(productionOrders).set({
      receivedQuantity: (Number(order.receivedQuantity) + input.quantity).toFixed(4), receivedCost: (Number(order.receivedCost) + step.total).toFixed(4), updatedAt: new Date(),
    }).where(eq(productionOrders.id, order.id));
    return step;
  });
}

/** Undoes the order's latest step: its stock, the averages it moved, its entry. */
export async function undoLastStep(user: User, input: { orderId: number; reason?: string }) {
  return db.transaction(async (tx) => {
    await enterPostingMode(tx);
    const order = await lockOrder(tx, user, input.orderId);
    if (order.status !== 'open') throw new Error('أمر التصنيع ليس مفتوحًا');
    const [voucher] = await tx.select().from(stockVouchers)
      .where(and(eq(stockVouchers.orgId, order.orgId), eq(stockVouchers.sourceDocType, PRODUCTION_SOURCE), eq(stockVouchers.sourceDocId, order.id)))
      .orderBy(desc(stockVouchers.id)).limit(1).for('update');
    if (!voucher) throw new Error('لا توجد حركة على هذا الأمر');
    await guardDay(tx, order.orgId, voucher.voucherDate.toISOString().slice(0, 10));
    const items = await tx.select().from(stockVoucherItems).where(eq(stockVoucherItems.voucherId, voucher.id));
    const total = Number(voucher.totalCost ?? 0);
    if (voucher.type === 'receipt') {
      for (const item of items) {
        const quantity = Number(item.quantity);
        await reversePurchaseCostOnUnpost(tx, { orgId: order.orgId, productId: item.productId!, warehouseId: voucher.warehouseId }, item.productName, quantity, {
          avgCostBefore: item.avgCostBefore === null ? null : Number(item.avgCostBefore), avgCostAfter: item.avgCostAfter === null ? null : Number(item.avgCostAfter),
          postedQtyBefore: item.postedQtyBefore === null ? null : Number(item.postedQtyBefore),
        });
        await moveQuantity(tx, order.orgId, item.productId!, voucher.warehouseId!, -quantity, 0);
      }
      await tx.update(productionOrders).set({
        receivedQuantity: (Number(order.receivedQuantity) - items.reduce((sum, item) => sum + Number(item.quantity), 0)).toFixed(4),
        receivedCost: (Number(order.receivedCost) - total).toFixed(4), updatedAt: new Date(),
      }).where(eq(productionOrders.id, order.id));
    } else {
      if (Number(order.receivedCost) - (Number(order.issuedCost) - total) > 0.01) throw new Error('استُلم إنتاج بتكلفة هذا الصرف: ألغِ الاستلام أولًا');
      for (const item of items) {
        const quantity = Number(item.quantity); const unitCost = Number(item.unitCost);
        // Back into stock at the cost it went out at, as a return does.
        await applyPurchaseCostOnPost(tx, { orgId: order.orgId, productId: item.productId!, warehouseId: voucher.warehouseId }, quantity, unitCost);
        await moveQuantity(tx, order.orgId, item.productId!, voucher.warehouseId!, quantity, unitCost);
        const [line] = await tx.select().from(productionOrderLines).where(and(eq(productionOrderLines.orderId, order.id), eq(productionOrderLines.componentId, item.productId!))).limit(1);
        if (line) await tx.update(productionOrderLines).set({
          issuedQuantity: (Number(line.issuedQuantity) - quantity).toFixed(4), issuedCost: (Number(line.issuedCost) - quantity * unitCost).toFixed(4),
        }).where(eq(productionOrderLines.id, line.id));
      }
      await tx.update(productionOrders).set({ issuedCost: (Number(order.issuedCost) - total).toFixed(4), updatedAt: new Date() }).where(eq(productionOrders.id, order.id));
    }
    const deleted = voucher.generatedJournalEntryId
      ? await tx.delete(journalEntries).where(and(eq(journalEntries.id, voucher.generatedJournalEntryId), eq(journalEntries.orgId, order.orgId)))
        .returning({ id: journalEntries.id, number: journalEntries.entryNumber, journalId: journalEntries.journalId })
      : [];
    await tx.delete(pendingStockMovements).where(and(eq(pendingStockMovements.orgId, order.orgId), eq(pendingStockMovements.sourceDocType, `production_${voucher.type}`), eq(pendingStockMovements.sourceDocId, voucher.id)));
    await tx.delete(stockVouchers).where(eq(stockVouchers.id, voucher.id));
    await tx.insert(unpostAudit).values({
      orgId: order.orgId, postingBatchId: randomUUID(), sourceDocumentType: `production_${voucher.type}`, sourceDocumentId: voucher.id,
      sourceDocumentNumber: voucher.voucherNumber, userId: user.id, reason: input.reason ?? null,
      deletedDocuments: deleted.map((entry: { id: number; number: string; journalId: number | null }) => ({ documentType: 'journal_entry', documentId: entry.id, documentNumber: entry.number, journalId: entry.journalId })),
    });
    return { undone: voucher.voucherNumber };
  });
}
