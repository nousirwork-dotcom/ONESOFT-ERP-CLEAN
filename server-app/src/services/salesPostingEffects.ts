import { bookStockAt } from './documentStock.js';
import { and, eq, inArray } from 'drizzle-orm';
import {
  chartOfAccounts,
  documentJournals,
  inventory,
  journalEntries,
  pendingAccountMovements,
  pendingStockMovements,
  products,
  salesInvoiceItems,
  salesInvoices,
  stockVoucherItems,
  stockVouchers,
} from '../schema.js';
import { db } from '../db.js';
import {
  insertJournalEntry,
  reserveDocumentNumber,
  validateAccounts,
} from './PostingEngine.js';
import { requiredStockAccounts, salesPendingSourceType, writeSalesAccountRows } from './bookLinks.js';
import { lacksStock } from '../lib/stockGuard.js';
import { stockTaken } from './billOfMaterials.js';
import {
  averageCostForPosting, costOfOversold, applyReceiptsOnPost, reverseReceiptsOnUnpost, postedReceiptLine,
  type PurchaseCostEffect,
} from './costing.js';

type DbClient = typeof db | any;
type SalesInvoice = typeof salesInvoices.$inferSelect;

const isReturnDocument = (invoiceType: string | null | undefined) =>
  invoiceType === 'return' || invoiceType === 'credit_note';

const affectsStock = (invoiceType: string | null | undefined) =>
  invoiceType === 'sale' || isReturnDocument(invoiceType);

const sourceTypeFor = (invoice: SalesInvoice) => salesPendingSourceType(invoice.invoiceType);

/**
 * Saves the operational effect of an unposted sales document exactly once.
 * Inventory is deliberately changed here, while accounting and stock documents
 * are only represented in the pending tables until the user posts the invoice.
 */
export async function syncUnpostedSalesEffects(
  tx: DbClient,
  invoice: SalesInvoice,
  items: Array<typeof salesInvoiceItems.$inferSelect>,
  orgId: number,
) {
  // Taken back without asking for stock: what is put again just below is checked by its net change,
  // so posting a return whose goods were sold since, or editing anything else in it, is not refused.
  const before = await removeUnpostedSalesEffects(tx, invoice, orgId, false);

  const sourceDocType = sourceTypeFor(invoice);
  await writeSalesAccountRows(tx, invoice, orgId);

  if (!affectsStock(invoice.invoiceType) || !invoice.warehouseId) return;
  // «خصم المخزون عند السند المخزني»: the stock moves by the vouchers made from it (services/documentStock.ts).
  if ((await bookStockAt(tx, invoice.journalId)) === 'voucher') return;

  // Stock items as they are, a kit as its components, services not at all; one movement per item.
  const stockItems = (await stockTaken(tx, orgId, items
    .filter((item) => item.productId && Number(item.quantity) !== 0)
    .map((item) => ({ productId: item.productId!, productName: item.productName, quantity: Number(item.quantity) }))))
    .map((line) => ({ item: { productId: line.productId, productName: line.productName }, quantity: line.quantity }));
  if (!stockItems.length) return;
  const direction = isReturnDocument(invoice.invoiceType) ? 1 : -1;

  for (const item of stockItems) {

    const quantity = item.quantity;
    const signedQuantity = direction * quantity;
    const current = await tx.query.inventory.findFirst({
      where: and(
        eq(inventory.orgId, orgId),
        eq(inventory.productId, item.item.productId!),
        eq(inventory.warehouseId, invoice.warehouseId),
      ),
    });
    const currentQuantity = Number(current?.quantity ?? 0);
    const nextQuantity = currentQuantity + signedQuantity;
    // What this invoice already took is sold: posting it, or editing something else in it, is not refused.
    const taken = before.find((old) => old.productId === item.item.productId && old.warehouseId === invoice.warehouseId);
    const change = signedQuantity - Number(taken?.quantity ?? 0);
    if (change < -0.0001 && await lacksStock(tx, invoice.warehouseId, item.item.productId, nextQuantity, change)) {
      throw new Error(direction > 0
        ? `لا يمكن تقليل كمية المردود للصنف "${item.item.productName}": تم بيع أو صرف جزء من الكمية المرتجعة`
        : `لا يمكن حفظ الفاتورة: الكمية المتاحة للصنف "${item.item.productName}" أقل من الكمية المطلوبة`);
    }

    const unitCost = Number(current?.avgCost ?? 0);
    if (current) {
      await tx.update(inventory)
        .set({ quantity: nextQuantity.toFixed(4), updatedAt: new Date() })
        .where(eq(inventory.id, current.id));
    } else {
      await tx.insert(inventory).values({
        orgId,
        productId: item.item.productId!,
        warehouseId: invoice.warehouseId,
        quantity: nextQuantity.toFixed(4),
        avgCost: unitCost.toFixed(4),
      });
    }

    await tx.insert(pendingStockMovements).values({
      orgId,
      sourceDocType,
      sourceDocId: invoice.id,
      sourceDocNumber: invoice.invoiceNumber,
      movementDate: invoice.invoiceDate,
      productId: item.item.productId!,
      warehouseId: invoice.warehouseId,
      quantity: signedQuantity.toFixed(4),
      unitCost: unitCost.toFixed(4),
      status: 'unposted',
      updatedAt: new Date(),
    });
  }
}

/**
 * Reverses only unposted effects. Posted documents must use the unpost flow,
 * which preserves the generated journal and stock documents as cancelled.
 * Answers with the stock it gave back.
 */
export async function removeUnpostedSalesEffects(
  tx: DbClient,
  invoice: SalesInvoice,
  orgId: number,
  checkStock = true,
) {
  // Only THIS invoice's pending effects. Without the document type, a purchase
  // invoice (or any document) sharing the same numeric id had its unposted
  // quantity reversed and its pending movements deleted.
  const sourceDocType = sourceTypeFor(invoice);
  const oldStock = await tx.query.pendingStockMovements.findMany({
    where: and(
      eq(pendingStockMovements.orgId, orgId),
      eq(pendingStockMovements.sourceDocType, sourceDocType),
      eq(pendingStockMovements.sourceDocId, invoice.id),
      eq(pendingStockMovements.status, 'unposted'),
    ),
  });

  for (const old of oldStock) {
    const current = await tx.query.inventory.findFirst({
      where: and(
        eq(inventory.orgId, orgId),
        eq(inventory.productId, old.productId),
        eq(inventory.warehouseId, old.warehouseId),
      ),
    });
    if (!current) continue;
    const nextQuantity = Number(current.quantity) - Number(old.quantity);
    if (checkStock && await lacksStock(tx, old.warehouseId, old.productId, nextQuantity, -Number(old.quantity))) {
      throw new Error(`لا يمكن تعديل أو حذف الفاتورة: توجد حركة مخزنية لاحقة للصنف`);
    }
    await tx.update(inventory)
      .set({ quantity: nextQuantity.toFixed(4), updatedAt: new Date() })
      .where(eq(inventory.id, current.id));
  }

  await tx.delete(pendingAccountMovements).where(and(
    eq(pendingAccountMovements.orgId, orgId),
    eq(pendingAccountMovements.sourceDocType, sourceDocType),
    eq(pendingAccountMovements.sourceDocId, invoice.id),
  ));
  await tx.delete(pendingStockMovements).where(and(
    eq(pendingStockMovements.orgId, orgId),
    eq(pendingStockMovements.sourceDocType, sourceDocType),
    eq(pendingStockMovements.sourceDocId, invoice.id),
  ));
  return oldStock as Array<typeof pendingStockMovements.$inferSelect>;
}

type IssuanceConfig = {
  journalEntryType?: string | null;
  journalBookId?: string | number | null;
  inventoryDocType?: string | null;
  inventoryDocBookId?: string | number | null;
};

function readIssuanceConfig(value: unknown): IssuanceConfig {
  return value && typeof value === 'object' ? value as IssuanceConfig : {};
}

async function getStockJournal(
  tx: DbClient,
  invoice: SalesInvoice,
  orgId: number,
  user: { id: number; orgId: number; role: string; userGroupId?: number | null; extraPermissions?: Record<string, boolean> | null },
) {
  const sourceJournal = invoice.journalId
    ? await tx.query.documentJournals.findFirst({
        where: and(eq(documentJournals.id, invoice.journalId), eq(documentJournals.orgId, orgId)),
      })
    : null;
  const issuance = readIssuanceConfig(sourceJournal?.issuanceConfig);
  const stockJournalId = Number(issuance.inventoryDocBookId);
  const expectedDocType = isReturnDocument(invoice.invoiceType) ? 'stock_receipt_items' : 'stock_issue_items';
  if (!Number.isInteger(stockJournalId) || !issuance.inventoryDocType) {
    throw new Error('لا يمكن الترحيل: خصائص السندات المصدرة لا تحدد دفتر سند المخزون');
  }
  if (!String(issuance.inventoryDocType).includes(isReturnDocument(invoice.invoiceType) ? 'receipt' : 'issue')) {
    throw new Error('لا يمكن الترحيل: نوع سند المخزون المحدد لا يطابق نوع مستند المبيعات');
  }
  const journal = await tx.query.documentJournals.findFirst({
    where: and(
      eq(documentJournals.id, stockJournalId),
      eq(documentJournals.orgId, orgId),
      eq(documentJournals.isActive, true),
    ),
  });
  if (!journal || journal.docType !== expectedDocType) {
    throw new Error(`دفتر سند المخزون المحدد في خصائص السندات المصدرة غير صالح (${expectedDocType})`);
  }
  const { stock: inventoryAccountId, other: cogsAccountId } = await requiredStockAccounts(
    tx, orgId, journal, 'sale', isReturnDocument(invoice.invoiceType) ? 'in' : 'out',
  );

  const cogsIssuance = readIssuanceConfig(journal.issuanceConfig);
  const cogsJournalId = Number(cogsIssuance.journalBookId);
  if (!Number.isInteger(cogsJournalId) || !cogsIssuance.journalEntryType) {
    throw new Error('لا يمكن الترحيل: خصائص سند المخزون لا تحدد دفتر قيد COGS');
  }
  const cogsJournal = await tx.query.documentJournals.findFirst({
    where: and(
      eq(documentJournals.id, cogsJournalId),
      eq(documentJournals.orgId, orgId),
      eq(documentJournals.isActive, true),
    ),
  });
  if (!cogsJournal || cogsJournal.docType !== cogsIssuance.journalEntryType) {
    throw new Error('دفتر قيد COGS المحدد في خصائص سند المخزون غير صالح');
  }
  await validateAccounts([inventoryAccountId, cogsAccountId], tx);
  return { journal, cogsJournal, inventoryAccountId, cogsAccountId };
}

/**
 * Unit cost per item that the original sale of a sales return went out at
 * (from that sale's posted stock issue). Items not found are left out; the
 * caller falls back to the current average for them.
 */
async function originalSaleCosts(tx: DbClient, invoice: SalesInvoice, orgId: number): Promise<Map<number, number>> {
  const costs = new Map<number, number>();
  if (!invoice.sourceDocumentId) return costs;
  const original = await tx.query.salesInvoices.findFirst({
    where: and(eq(salesInvoices.id, invoice.sourceDocumentId), eq(salesInvoices.orgId, orgId)),
  });
  if (!original) return costs;
  const voucher = await tx.query.stockVouchers.findFirst({
    where: and(
      eq(stockVouchers.orgId, orgId),
      eq(stockVouchers.sourceDocType, sourceTypeFor(original)),
      eq(stockVouchers.sourceDocId, original.id),
      eq(stockVouchers.status, 'confirmed'),
    ),
  });
  if (!voucher) return costs;
  const items = await tx.query.stockVoucherItems.findMany({ where: eq(stockVoucherItems.voucherId, voucher.id) });
  const totals = new Map<number, { quantity: number; value: number }>();
  for (const item of items) {
    if (!item.productId) continue;
    const total = totals.get(item.productId) ?? { quantity: 0, value: 0 };
    total.quantity += Math.abs(Number(item.quantity ?? 0));
    total.value += Math.abs(Number(item.quantity ?? 0)) * Number(item.unitCost ?? 0);
    totals.set(item.productId, total);
  }
  for (const [productId, total] of totals) {
    if (total.quantity > 0) costs.set(productId, total.value / total.quantity);
  }
  return costs;
}

/**
 * Creates the stock issue/receipt and its COGS journal. It does not touch
 * inventory: the quantity was already applied while saving the invoice.
 */
export async function postSalesStockMovement(
  tx: DbClient,
  invoice: SalesInvoice,
  orgId: number,
  user: { id: number; orgId: number; role: string; userGroupId?: number | null; extraPermissions?: Record<string, boolean> | null },
) {
  if (!affectsStock(invoice.invoiceType)) return null;
  const sourceDocType = sourceTypeFor(invoice);
  const existing = await tx.query.stockVouchers.findFirst({
    where: and(
      eq(stockVouchers.orgId, orgId),
      eq(stockVouchers.sourceDocType, sourceDocType),
      eq(stockVouchers.sourceDocId, invoice.id),
      eq(stockVouchers.status, 'confirmed'),
    ),
  });
  if (existing) return existing;

  const pending = await tx.query.pendingStockMovements.findMany({
    where: and(
      eq(pendingStockMovements.orgId, orgId),
      eq(pendingStockMovements.sourceDocType, sourceDocType),
      eq(pendingStockMovements.sourceDocId, invoice.id),
      eq(pendingStockMovements.status, 'unposted'),
    ),
  });
  if (!pending.length) return null;

  // The cost of goods sold is the warehouse average at POSTING time, not the
  // provisional cost stamped at save (0102, services/costing.ts). Purchases
  // posted in between are therefore reflected in this invoice's COGS.
  // A sales return comes back at the cost the original sale went out at, and
  // that receipt moves the average like a purchase does.
  const isReturn = isReturnDocument(invoice.invoiceType);
  const originalCosts = isReturn ? await originalSaleCosts(tx, invoice, orgId) : new Map<number, number>();
  for (const row of pending) {
    const averageNow = await averageCostForPosting(tx, {
      orgId,
      productId: row.productId,
      warehouseId: row.warehouseId ?? null,
    });
    const postingCost = (isReturn ? (originalCosts.get(row.productId) ?? averageNow) : averageNow || await costOfOversold(tx, { orgId, productId: row.productId, warehouseId: row.warehouseId ?? null })).toFixed(4);
    if (String(row.unitCost ?? '') !== postingCost) {
      await tx.update(pendingStockMovements)
        .set({ unitCost: postingCost, updatedAt: new Date() })
        .where(eq(pendingStockMovements.id, row.id));
      row.unitCost = postingCost;
    }
  }

  const { journal, cogsJournal, inventoryAccountId, cogsAccountId } = await getStockJournal(tx, invoice, orgId, user);
  const { number: voucherNumber } = await reserveDocumentNumber(journal.id, orgId, tx);
  const totalCost = pending.reduce(
    (sum: number, row: any) => sum + Math.abs(Number(row.quantity)) * Number(row.unitCost ?? 0),
    0,
  ).toFixed(4);

  // A return's receipt moves the average (per warehouse, lines of one item combined).
  const effects: Array<PurchaseCostEffect | null> = pending.map(() => null);
  if (isReturn) {
    const warehouseIds = [...new Set(pending.map((row: any) => (row.warehouseId ?? null) as number | null))];
    for (const warehouseId of warehouseIds as Array<number | null>) {
      const indexes = pending.map((row: any, index: number) => (row.warehouseId ?? null) === warehouseId ? index : -1).filter((index) => index >= 0);
      const applied = await applyReceiptsOnPost(tx, { orgId, warehouseId }, indexes.map((index) => ({
        productId: pending[index].productId,
        quantity: Math.abs(Number(pending[index].quantity)),
        unitCost: Number(pending[index].unitCost ?? 0),
      })));
      indexes.forEach((index, position) => { effects[index] = applied[position]; });
    }
  }

  const [voucher] = await tx.insert(stockVouchers).values({
    orgId,
    voucherNumber,
    type: isReturn ? 'receipt' : 'issue',
    voucherDate: invoice.invoiceDate,
    warehouseId: invoice.warehouseId,
    reason: `${isReturn ? 'استلام مردود' : 'صرف مبيعات'} من المستند ${invoice.invoiceNumber}`,
    notes: invoice.notes,
    totalCost,
    status: 'confirmed',
    userId: user.id,
    sourceDocType,
    sourceDocId: invoice.id,
    sourceDocNumber: invoice.invoiceNumber,
    sourceJournalId: journal.id,
  }).returning();

  await tx.insert(stockVoucherItems).values(pending.map((row: any, index: number) => ({
    voucherId: voucher.id,
    orgId,
    productId: row.productId,
    productName: row.productId ? `صنف ${row.productId}` : 'صنف',
    quantity: Math.abs(Number(row.quantity)).toFixed(4),
    unitCost: Number(row.unitCost ?? 0).toFixed(4),
    totalCost: (Math.abs(Number(row.quantity)) * Number(row.unitCost ?? 0)).toFixed(4),
    sortOrder: index,
    avgCostBefore: effects[index] ? effects[index]!.avgCostBefore.toFixed(4) : null,
    avgCostAfter: effects[index] ? effects[index]!.avgCostAfter.toFixed(4) : null,
    postedQtyBefore: effects[index] ? effects[index]!.postedQtyBefore.toFixed(4) : null,
  })));

  const cogsAccount = await tx.query.chartOfAccounts.findFirst({
    where: eq(chartOfAccounts.id, cogsAccountId),
    columns: { code: true, name: true },
  });
  const inventoryAccount = await tx.query.chartOfAccounts.findFirst({
    where: eq(chartOfAccounts.id, inventoryAccountId),
    columns: { code: true, name: true },
  });
  const costEntry = await insertJournalEntry({
    orgId,
    userId: user.id,
    date: invoice.invoiceDate,
    description: `${isReturn ? 'عكس تكلفة' : 'تكلفة مبيعات'} سند ${voucherNumber}`,
    reference: voucherNumber,
    sourceDocType: isReturn ? 'sales_return_cogs' : 'sales_cogs',
    sourceDocId: voucher.id,
    sourceDocNumber: voucherNumber,
    journalId: cogsJournal.id,
    generatedDocType: cogsJournal.docType,
    lines: isReturn ? [
      { accountId: inventoryAccountId, accountCode: inventoryAccount?.code ?? '', accountName: inventoryAccount?.name ?? 'المخزون', debit: totalCost, credit: '0.0000', description: `إرجاع مخزون ${voucherNumber}` },
      { accountId: cogsAccountId, accountCode: cogsAccount?.code ?? '', accountName: cogsAccount?.name ?? 'تكلفة المبيعات', debit: '0.0000', credit: totalCost, description: `عكس تكلفة ${voucherNumber}` },
    ] : [
      { accountId: cogsAccountId, accountCode: cogsAccount?.code ?? '', accountName: cogsAccount?.name ?? 'تكلفة المبيعات', debit: totalCost, credit: '0.0000', description: `تكلفة مبيعات ${voucherNumber}` },
      { accountId: inventoryAccountId, accountCode: inventoryAccount?.code ?? '', accountName: inventoryAccount?.name ?? 'المخزون', debit: '0.0000', credit: totalCost, description: `صرف مخزون ${voucherNumber}` },
    ],
    tx,
  });
  await tx.update(stockVouchers)
    .set({ generatedJournalEntryId: costEntry.id })
    .where(and(eq(stockVouchers.id, voucher.id), eq(stockVouchers.orgId, orgId)));

  await tx.update(pendingStockMovements)
    .set({ status: 'linked', linkedJournalEntryId: costEntry.id, linkedStockVoucherId: voucher.id, updatedAt: new Date() })
    .where(and(
      eq(pendingStockMovements.orgId, orgId),
      eq(pendingStockMovements.sourceDocType, sourceDocType),
      eq(pendingStockMovements.sourceDocId, invoice.id),
      eq(pendingStockMovements.status, 'unposted'),
    ));
  return { ...voucher, generatedJournalEntryId: costEntry.id };
}

export async function deleteSalesStockMovement(
  tx: DbClient,
  invoice: SalesInvoice,
  orgId: number,
) {
  const sourceDocType = sourceTypeFor(invoice);
  const voucher = await tx.query.stockVouchers.findFirst({
    where: and(
      eq(stockVouchers.orgId, orgId),
      eq(stockVouchers.sourceDocType, sourceDocType),
      eq(stockVouchers.sourceDocId, invoice.id),
      eq(stockVouchers.status, 'confirmed'),
    ),
  });
  if (!voucher) return;

  // A posted sales return moved the average: restore it first, so a later
  // posting on the same item blocks the unpost before anything is deleted.
  if (voucher.type === 'receipt') {
    const lines = await tx.query.stockVoucherItems.findMany({ where: eq(stockVoucherItems.voucherId, voucher.id) });
    await reverseReceiptsOnUnpost(tx, { orgId, warehouseId: voucher.warehouseId ?? null }, lines.map(postedReceiptLine));
  }

  const costEntry = voucher.generatedJournalEntryId
    ? await tx.query.journalEntries.findFirst({
        where: and(eq(journalEntries.id, voucher.generatedJournalEntryId), eq(journalEntries.orgId, orgId)),
      })
    : null;
  const deletedDocuments = [
    costEntry && {
      documentType: 'journal_entry',
      documentId: costEntry.id,
      documentNumber: costEntry.entryNumber,
      journalId: costEntry.journalId,
      generatedDocumentType: 'cogs',
    },
    {
      documentType: 'stock_voucher',
      documentId: voucher.id,
      documentNumber: voucher.voucherNumber,
      journalId: voucher.sourceJournalId,
      generatedDocumentType: voucher.type,
    },
  ].filter(Boolean);

  if (costEntry) {
    await tx.delete(journalEntries)
      .where(and(eq(journalEntries.id, costEntry.id), eq(journalEntries.orgId, orgId)));
  }
  await tx.delete(stockVouchers)
    .where(and(eq(stockVouchers.id, voucher.id), eq(stockVouchers.orgId, orgId)));
  return { voucher, costEntry, deletedDocuments };
}