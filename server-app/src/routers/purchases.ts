import { bookStockAt, assertNoVouchersFrom } from '../services/documentStock.js';
import { z } from 'zod';
import { assertNoTemplates } from '../lib/variants.js';
import { assertInUse } from '../lib/productLimits.js';
import { eq, and, desc, inArray, gte, lte } from 'drizzle-orm';
import { router, protectedProcedure } from '../trpc.js';
import { TRPCError } from '@trpc/server';
import { db } from '../db.js';
import { lacksStock } from '../lib/stockGuard.js';
import { assertOpenDays, postAfterSave } from '../services/postingPipeline.js';
import { dropApproval, holdForApproval } from '../services/approvals.js';
import { purchaseScreen, type PermissionUser } from '../lib/permissions.js';
import { inBranches } from '../lib/permissions.js';
import { assertFiscalDay } from '../services/fiscalYears.js';
import {
  purchaseInvoices, purchaseInvoiceItems, documentJournals, warehouses,
  pendingAccountMovements, pendingStockMovements, inventory, products,
} from '../schema.js';
import { assertPurchaseLinked, writePurchaseAccountRows } from '../services/bookLinks.js';
import { resolveInvoiceTaxItems, assertTaxMatchesLines, assertTotalMatchesLines, headerFromLines, halala } from '../lib/invoiceTaxValidation.js';
import { reserveDocumentNumber } from '../services/PostingEngine.js';

import { documentCurrency } from '../services/baseCurrency.js';
import { purchaseLineNetCost, purchaseStockDirection } from '../services/costing.js';

type PurchaseClient = typeof db | any;

export async function syncUnpostedPurchaseEffects(
  tx: PurchaseClient,
  invoice: any,
  items: any[],
  orgId: number,
) {
  const sourceType = 'purchase_invoice';
  const oldStock = await tx.query.pendingStockMovements.findMany({
    where: and(
      eq(pendingStockMovements.orgId, orgId),
      eq(pendingStockMovements.sourceDocType, sourceType),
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
    if (current) {
      // Taken back without asking for stock: what is put again below is checked by its net change,
      // so changing anything else in an invoice whose goods were sold since is not refused.
      const nextQty = Number(current.quantity) - Number(old.quantity);
      await tx.update(inventory).set({
        quantity: nextQty.toFixed(4),
        updatedAt: new Date(),
      }).where(eq(inventory.id, current.id));
    }
  }

  await tx.delete(pendingStockMovements).where(and(
    eq(pendingStockMovements.orgId, orgId),
    eq(pendingStockMovements.sourceDocType, sourceType),
    eq(pendingStockMovements.sourceDocId, invoice.id),
  ));

  // A draft or a cancelled document moves nothing: what it had moved is taken back above, and its account rows go too.
  if (invoice.status === 'draft' || invoice.status === 'cancelled') {
    // Goods it brought in that were sold since cannot be taken back.
    for (const old of oldStock) {
      if (Number(old.quantity) <= 0) continue;
      const current = await tx.query.inventory.findFirst({ where: and(eq(inventory.orgId, orgId), eq(inventory.productId, old.productId), eq(inventory.warehouseId, old.warehouseId)) });
      if (current && await lacksStock(tx, old.warehouseId, old.productId, Number(current.quantity), -Number(old.quantity))) {
        throw new Error(`لا يمكن جعل الفاتورة مسودة أو إلغاؤها: تم صرف أو بيع جزء من الكمية الناتجة عنها`);
      }
    }
    await tx.delete(pendingAccountMovements).where(and(
      eq(pendingAccountMovements.orgId, orgId),
      eq(pendingAccountMovements.sourceDocType, sourceType),
      eq(pendingAccountMovements.sourceDocId, invoice.id),
    ));
    return;
  }

  await writePurchaseAccountRows(tx, invoice, orgId);

  // Orders (and any type other than invoice/return) have no stock or account effect.
  const direction = purchaseStockDirection(invoice.invoiceType);
  if (direction === 0) return;
  // «خصم المخزون عند السند المخزني»: the stock moves by the vouchers made from it (services/documentStock.ts).
  if ((await bookStockAt(tx as any, invoice.journalId)) === 'voucher') return;

  const stockItems = items.filter((item) => item.productId);
  if (!stockItems.length || !invoice.warehouseId) return;
  const productRows = await tx.query.products.findMany({
    where: and(eq(products.orgId, orgId), inArray(products.id, stockItems.map((item: any) => item.productId))),
  });
  const productMap = new Map(productRows.map((product: any) => [product.id, product]));

  // One pending row per item (pending_stock_movements is unique per document
  // and item): lines of the same item are combined, at their combined net cost.
  const combined = new Map<number, { item: any; quantity: number; value: number }>();
  for (const item of stockItems) {
    const product = productMap.get(item.productId) as { itemType?: string } | undefined;
    if (!product || product.itemType !== 'stock') continue;
    const lineQuantity = Math.abs(Number(item.quantity));
    if (!Number.isFinite(lineQuantity) || lineQuantity === 0) continue;
    const entry = combined.get(item.productId) ?? { item, quantity: 0, value: 0 };
    entry.quantity += lineQuantity;
    entry.value += purchaseLineNetCost(item).net * Number(invoice.baseRate);
    combined.set(item.productId, entry);
  }

  for (const { item, quantity: itemQuantity, value } of combined.values()) {
    // Purchase invoice: stock in. Purchase return: stock out.
    const quantity = direction * itemQuantity;
    const current = await tx.query.inventory.findFirst({
      where: and(
        eq(inventory.orgId, orgId),
        eq(inventory.productId, item.productId),
        eq(inventory.warehouseId, invoice.warehouseId),
      ),
    });
    // Save is the instant layer: the quantity moves now, the warehouse average
    // only moves when the purchase is posted (services/costing.ts, 0102).
    // Provisional cost: a purchase line's net cost (after discount, before VAT);
    // a return goes out at the current average. Posting sets the final cost.
    const unitCost = direction > 0 ? value / itemQuantity : Number(current?.avgCost ?? 0);
    const before = oldStock.find((old: any) => old.productId === item.productId && old.warehouseId === invoice.warehouseId);
    const change = quantity - Number(before?.quantity ?? 0);
    if (change < -0.0001 && await lacksStock(tx, invoice.warehouseId, item.productId, Number(current?.quantity ?? 0) + quantity, change)) {
      throw new Error(direction < 0
        ? `لا يمكن حفظ مردود المشتريات: الكمية المتاحة من الصنف "${item.productName ?? ''}" أقل من الكمية المرتجعة`
        : `لا يمكن تعديل الفاتورة: تم صرف أو بيع جزء من الكمية الناتجة عنها للصنف "${item.productName ?? ''}"`);
    }
    if (current) {
      const nextQty = Number(current.quantity) + quantity;
      await tx.update(inventory).set({
        quantity: nextQty.toFixed(4),
        updatedAt: new Date(),
      }).where(eq(inventory.id, current.id));
    } else {
      // No posted stock yet: the purchase price is the provisional average and
      // the posting will confirm it (with no posted stock, average = unit cost).
      await tx.insert(inventory).values({
        orgId,
        productId: item.productId,
        warehouseId: invoice.warehouseId,
        quantity: quantity.toFixed(4),
        avgCost: unitCost.toFixed(4),
      });
    }
    await tx.insert(pendingStockMovements).values({
      orgId,
      sourceDocType: sourceType,
      sourceDocId: invoice.id,
      sourceDocNumber: invoice.invoiceNumber,
      movementDate: invoice.invoiceDate,
      productId: item.productId,
      warehouseId: invoice.warehouseId,
      quantity: quantity.toFixed(4),
      unitCost: unitCost.toFixed(4),
      status: 'unposted',
      updatedAt: new Date(),
    });
  }
}

async function removeUnpostedPurchaseEffects(tx: PurchaseClient, invoice: any, orgId: number) {
  const sourceType = 'purchase_invoice';
  const oldStock = await tx.query.pendingStockMovements.findMany({
    where: and(
      eq(pendingStockMovements.orgId, orgId),
      eq(pendingStockMovements.sourceDocType, sourceType),
      eq(pendingStockMovements.sourceDocId, invoice.id),
      eq(pendingStockMovements.status, 'unposted'),
    ),
  });
  for (const old of oldStock) {
    const current = await tx.query.inventory.findFirst({
      where: and(eq(inventory.orgId, orgId), eq(inventory.productId, old.productId), eq(inventory.warehouseId, old.warehouseId)),
    });
    if (current) {
      const nextQty = Number(current.quantity) - Number(old.quantity);
      if (await lacksStock(tx, old.warehouseId, old.productId, nextQty, -Number(old.quantity))) throw new Error('لا يمكن حذف الفاتورة: تم صرف أو بيع جزء من الكمية الناتجة عنها');
      await tx.update(inventory).set({ quantity: nextQty.toFixed(4), updatedAt: new Date() }).where(eq(inventory.id, current.id));
    }
  }
  await tx.delete(pendingAccountMovements).where(and(
    eq(pendingAccountMovements.orgId, orgId),
    eq(pendingAccountMovements.sourceDocType, sourceType),
    eq(pendingAccountMovements.sourceDocId, invoice.id),
  ));
  await tx.delete(pendingStockMovements).where(and(
    eq(pendingStockMovements.orgId, orgId),
    eq(pendingStockMovements.sourceDocType, sourceType),
    eq(pendingStockMovements.sourceDocId, invoice.id),
  ));
}

// ── تحديد المخزن/الفرع الصحيح: إذا لم يُرسل warehouseId نحله من دفتر المستندات ──
/** Orders and drafts have nothing to approve. */
async function holdPurchase(tx: PurchaseClient, user: PermissionUser & { name?: string | null }, invoice: typeof purchaseInvoices.$inferSelect) {
  if (invoice.status === 'draft' || invoice.status === 'cancelled' || !['invoice', 'return'].includes(invoice.invoiceType ?? 'invoice')) return false;
  return holdForApproval(tx, user, {
    table: 'purchase', id: invoice.id, screen: purchaseScreen(invoice.invoiceType), number: invoice.invoiceNumber, date: invoice.invoiceDate,
    amount: Number(invoice.total) * Number(invoice.baseRate), warehouseId: invoice.warehouseId, journalId: invoice.journalId,
  });
}

async function resolvePurchaseWarehouseId(
  tx: any,
  inputWarehouseId: number | null | undefined,
  journalId: number | null | undefined,
  orgId: number,
): Promise<number> {
  if (journalId) {
    const journal = await tx.query.documentJournals.findFirst({
      where: and(eq(documentJournals.id, journalId), eq(documentJournals.orgId, orgId)),
    });
    if (!journal) throw new Error('دفتر المستند غير موجود أو لا ينتمي للمنظمة الحالية');
    if (!journal.warehouseId) throw new Error('دفتر المستند غير مرتبط بمخزن');
    if (inputWarehouseId && inputWarehouseId !== journal.warehouseId) {
      throw new Error('المخزن لا يطابق المخزن المرتبط بدفتر المستند');
    }
    return journal.warehouseId;
  }

  if (inputWarehouseId) return inputWarehouseId;

  throw new TRPCError({ code: 'BAD_REQUEST', message: 'لا يمكن الحفظ بدون اختيار الفرع' });
}

const paymentsInput = z.record(z.string().max(50), z.number().min(0));

/** What an invoice paid by these methods says of itself. */
function paidHow(payments: Record<string, number> | undefined, supplierId: number | null | undefined, total?: string | null) {
  // To the halala, the parts adding up to the invoice's total: what rounding leaves goes on the largest part.
  const used = Object.entries(payments ?? {}).filter(([, value]) => value > 0).map(([code, value]) => [code, halala(value)] as [string, number]);
  if (!used.length) return {};
  const left = total == null || total === '' ? 0 : halala(Number(total) - used.reduce((sum, [, value]) => sum + value, 0));
  if (left !== 0 && Math.abs(left) <= 0.05) { const at = used.reduce((best, part, i) => (part[1] > used[best][1] ? i : best), 0); used[at] = [used[at][0], halala(used[at][1] + left)]; }
  const owed = used.reduce((sum, [code, value]) => (code === 'ACCOUNT' ? sum + value : sum), 0);
  if (owed > 0.005 && !supplierId) throw new TRPCError({ code: 'BAD_REQUEST', message: 'السداد على حساب المورد (آجل) يتطلب اختيار المورد' });
  return {
    paymentBreakdown: Object.fromEntries(used),
    paymentMethod: owed > 0.005 ? 'credit' as const : 'cash' as const,
    paidAmount: halala(used.reduce((sum, [code, value]) => (code === 'ACCOUNT' ? sum : sum + value), 0)).toFixed(2),
    remainingAmount: halala(owed).toFixed(2),
  };
}

export const purchasesRouter = router({
  // قائمة فواتير المشتريات
  list: protectedProcedure
    .input(z.object({
      page: z.number().default(1),
      limit: z.number().default(200),
      search: z.string().optional(),
      invoiceType: z.string().optional(),
      dateFrom: z.string().optional(),
      dateTo: z.string().optional(),
      warehouseId: z.number().optional(),
      numberPrefix: z.string().optional(),
      /** «browse»: what a documents list shows, not the whole document. */
      fields: z.enum(['all', 'browse']).optional(),
    }).optional())
    .query(async ({ ctx, input }) => {
      const orgId = ctx.user.orgId;
      // The period, type and branch asked for are read from the database, not filtered after reading every document.
      const fromDay = input?.dateFrom ? new Date(input.dateFrom) : null; fromDay?.setHours(0, 0, 0, 0);
      const toDay = input?.dateTo ? new Date(input.dateTo) : null; toDay?.setHours(23, 59, 59, 999);
      const allRecords = await db.query.purchaseInvoices.findMany({
        where: and(
          eq(purchaseInvoices.orgId, orgId),
          fromDay ? gte(purchaseInvoices.invoiceDate, fromDay) : undefined,
          toDay ? lte(purchaseInvoices.invoiceDate, toDay) : undefined,
          input?.invoiceType ? eq(purchaseInvoices.invoiceType, input.invoiceType as never) : undefined,
          input?.warehouseId ? eq(purchaseInvoices.warehouseId, input.warehouseId) : undefined,
        ),
        orderBy: [desc(purchaseInvoices.invoiceDate), desc(purchaseInvoices.id)],
        ...(input?.fields === 'browse' ? { columns: {
          id: true, invoiceType: true, invoiceNumber: true, invoiceDate: true, supplierId: true, supplierName: true, warehouseId: true,
          paymentMethod: true, total: true, paidAmount: true, remainingAmount: true, status: true, isPosted: true,
        } } : {}),
      }) as Array<typeof purchaseInvoices.$inferSelect>;
      let filtered = await inBranches(ctx.user, allRecords, (row) => row.warehouseId);
      if (input?.invoiceType) filtered = filtered.filter(r => r.invoiceType === input.invoiceType);
      if (input?.warehouseId) filtered = filtered.filter(r => r.warehouseId === input.warehouseId);
      if (input?.search) {
        const q = input.search.toLowerCase();
        filtered = filtered.filter(r =>
          r.invoiceNumber?.toLowerCase().includes(q) ||
          r.supplierName?.toLowerCase().includes(q)
        );
      }
      if (input?.dateFrom) {
        const from = new Date(input.dateFrom); from.setHours(0, 0, 0, 0);
        filtered = filtered.filter(r => new Date(r.invoiceDate) >= from);
      }
      if (input?.dateTo) {
        const to = new Date(input.dateTo); to.setHours(23, 59, 59, 999);
        filtered = filtered.filter(r => new Date(r.invoiceDate) <= to);
      }
      if (input?.numberPrefix) {
        const pfx = input.numberPrefix.toLowerCase();
        filtered = filtered.filter(r => r.invoiceNumber?.toLowerCase().startsWith(pfx));
      }
      const limit = input?.limit || 200;
      const page = input?.page || 1;
      return filtered.slice((page - 1) * limit, page * limit);
    }),

  // الرقم التالي للمستند
  nextNumber: protectedProcedure
    .input(z.object({ prefix: z.string().optional() }).optional())
    .query(async ({ ctx, input }) => {
      const prefix = input?.prefix || 'PUR';
      const year = new Date().getFullYear();
      const yearPrefix = `${prefix}-${year}-`;
      const last = await db.query.purchaseInvoices.findFirst({
        where: eq(purchaseInvoices.orgId, ctx.user.orgId),
        orderBy: [desc(purchaseInvoices.id)],
      });
      if (!last) return `${yearPrefix}000001`;
      const match = last.invoiceNumber.match(new RegExp(`${prefix}-(\\d{4})-(\\d+)`));
      if (match && parseInt(match[1]) === year) {
        const num = parseInt(match[2]) + 1;
        return `${yearPrefix}${String(num).padStart(6, '0')}`;
      }
      return `${yearPrefix}000001`;
    }),

  // تفاصيل مستند
  get: protectedProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ ctx, input }) => {
      const invoice = await db.query.purchaseInvoices.findFirst({
        where: and(eq(purchaseInvoices.id, input.id), eq(purchaseInvoices.orgId, ctx.user.orgId)),
      });
      if (!invoice) throw new Error('المستند غير موجود');
      const items = await db.query.purchaseInvoiceItems.findMany({
        where: eq(purchaseInvoiceItems.invoiceId, input.id),
        orderBy: (i, { asc }) => [asc(i.sortOrder)],
      });

      let warehouseName: string | null = null;
      if (invoice.warehouseId) {
        const wh = await db.query.warehouses.findFirst({
          where: and(eq(warehouses.id, invoice.warehouseId), eq(warehouses.orgId, ctx.user.orgId)),
        });
        warehouseName = wh?.name ?? null;
      }

      return { ...invoice, warehouseName, items };
    }),

  // إنشاء مستند مشتريات
  create: protectedProcedure
    .input(z.object({
      invoiceNumber: z.string(),
  invoiceType: z.string().default('invoice'),
      invoiceDate: z.string(),
      dueDate: z.string().optional(),
      supplierId: z.number().optional(),
      supplierName: z.string().optional(),
      supplierInvoiceNumber: z.string().optional(),
      warehouseId: z.number().optional(),
      journalId: z.number().optional(),
      currency: z.string().optional(),
      exchangeRate: z.string().optional(),
      subtotal: z.string().default('0'),
      discountPercent: z.string().default('0'),
      discountAmount: z.string().default('0'),
      taxAmount: z.string().default('0'),
      total: z.string().default('0'),
      paidAmount: z.string().default('0'),
      remainingAmount: z.string().default('0'),
      paymentMethod: z.enum(['cash', 'bank', 'credit', 'check', 'other']).default('cash'),
      /** Paid by each method, by code; ACCOUNT is what stays owed. The paid and remaining amounts follow it. */
      paymentBreakdown: paymentsInput.optional(),
      status: z.enum(['draft', 'confirmed', 'cancelled', 'paid']).default('confirmed'),
      notes: z.string().optional(),
      basedOnType: z.string().optional(),
      basedOnNumber: z.string().optional(),
      items: z.array(z.object({
        productId: z.number().optional(),
        taxId: z.number().int().positive().optional(),
        productCode: z.string().optional(),
        productName: z.string(),
        unit: z.string().optional(),
        quantity: z.string(),
        unitPrice: z.string(),
        discountPercent: z.string().default('0'),
        discountAmount: z.string().default('0'),
        taxPercent: z.string().default('0'),
        taxAmount: z.string().default('0'),
        total: z.string(),
         batchNumber: z.string().optional(),
         expiryDate: z.string().optional(),
        sortOrder: z.number().optional(),
      })),
    }))
    .mutation(async ({ ctx, input }) => {
      const { items: rawItems, dueDate, ...invoiceData } = input;
      const orgId = ctx.user.orgId;
      const items = await resolveInvoiceTaxItems(rawItems, orgId);
      assertTaxMatchesLines(invoiceData, rawItems, items);
      // The header is the lines': checked against what the screen sent, then taken from them.
      const fromLines = headerFromLines(items);
      assertTotalMatchesLines(invoiceData, fromLines);
      Object.assign(invoiceData, fromLines);
      Object.assign(invoiceData, paidHow(invoiceData.paymentBreakdown, invoiceData.supplierId, invoiceData.total));
      // An order or a quotation is not paid: whatever the screen sent (its «نقدي» by default), nothing is paid on it.
      if (purchaseStockDirection(invoiceData.invoiceType) === 0 && invoiceData.invoiceType !== 'debit_note') {
        Object.assign(invoiceData, { paymentBreakdown: null, paidAmount: '0', remainingAmount: '0',
          ...(invoiceData.status === 'paid' ? { status: 'confirmed' as const } : {}) });
      }
      if (invoiceData.invoiceType === 'debit_note') {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'إشعار المدين مستند مبيعات صادر؛ لا يمكن إنشاؤه في المشتريات',
        });
      }
      const resolvedWarehouseId = await resolvePurchaseWarehouseId(
        db,
        invoiceData.warehouseId,
        invoiceData.journalId,
        orgId,
      );
      const saved = await db.transaction(async (tx) => {
        await assertOpenDays(tx, orgId, invoiceData.invoiceDate);
        await assertFiscalDay(tx, orgId, invoiceData.invoiceDate);
        // Taken here, not when the screen opened or a branch was chosen: what is not saved uses no number,
        // and a save refused (closed day, tax…) rolls the book back with everything else.
        if (invoiceData.journalId) invoiceData.invoiceNumber = (await reserveDocumentNumber(invoiceData.journalId, orgId, tx)).number;
        const [invoice] = await tx.insert(purchaseInvoices).values({
          ...invoiceData,
          ...(await documentCurrency(tx, orgId, invoiceData)),
          warehouseId: resolvedWarehouseId,
          orgId,
          userId: ctx.user.id,
          invoiceDate: new Date(invoiceData.invoiceDate),
          ...(dueDate ? { dueDate: new Date(dueDate) } : {}),
        }).returning();
        await assertNoTemplates(tx, ctx.user.orgId, items.map((item: { productId?: number | null }) => item.productId));
        await assertInUse(tx, ctx.user, 'purchase', invoiceData.invoiceType, resolvedWarehouseId, items.map((item) => item.productId));
        if (items.length > 0) {
          await tx.insert(purchaseInvoiceItems).values(
            items.map((item, idx) => ({
              ...item,
              invoiceId: invoice.id,
              orgId,
              sortOrder: item.sortOrder ?? idx,
            }))
          );
        }
        const savedItems = await tx.query.purchaseInvoiceItems.findMany({
          where: eq(purchaseInvoiceItems.invoiceId, invoice.id),
        });
        await assertPurchaseLinked(tx, invoice, orgId);
        if (!await holdPurchase(tx, ctx.user, invoice)) await syncUnpostedPurchaseEffects(tx, invoice, savedItems, orgId);
        return invoice;
      });
      return { ...saved, ...(await postAfterSave(ctx.user, 'purchase', saved.id)) };
    }),

  // تعديل مستند
  update: protectedProcedure
    .input(z.object({
      id: z.number(),
      invoiceType: z.string().optional(),
      invoiceDate: z.string().optional(),
      supplierId: z.number().optional(),
      supplierName: z.string().optional(),
      warehouseId: z.number().optional(),
      journalId: z.number().optional(),
      subtotal: z.string().optional(),
      discountAmount: z.string().optional(),
      taxAmount: z.string().optional(),
      total: z.string().optional(),
      paidAmount: z.string().optional(),
      remainingAmount: z.string().optional(),
      paymentBreakdown: paymentsInput.optional(),
      status: z.enum(['draft', 'confirmed', 'cancelled', 'paid']).optional(),
      notes: z.string().optional(),
      basedOnType: z.string().optional(),
      basedOnNumber: z.string().optional(),
      docTypeId: z.number().optional(),
      items: z.array(z.object({
        productId: z.number().optional(),
        taxId: z.number().int().positive().optional(),
        productCode: z.string().optional(),
        productName: z.string(),
        unit: z.string().optional(),
        quantity: z.string(),
        unitPrice: z.string(),
        discountPercent: z.string().default('0'),
        discountAmount: z.string().default('0'),
        taxPercent: z.string().default('0'),
        taxAmount: z.string().default('0'),
        total: z.string(),
         batchNumber: z.string().optional(),
         expiryDate: z.string().optional(),
        sortOrder: z.number().optional(),
      })).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const { id, items: rawItems, invoiceDate, ...rest } = input;
      const existing = await db.query.purchaseInvoices.findFirst({
        where: and(eq(purchaseInvoices.id, id), eq(purchaseInvoices.orgId, ctx.user.orgId)),
      });
      const finalInvoiceType = rest.invoiceType ?? existing?.invoiceType;
      if (finalInvoiceType === 'debit_note') {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'إشعار المدين مستند مبيعات صادر؛ لا يمكن تعديله في المشتريات',
        });
      }
      if (existing?.isPosted)
        throw new Error('لا يمكن تعديل مستند مرحَّل — يجب فك الترحيل أولاً');
      const items = rawItems ? await resolveInvoiceTaxItems(rawItems, ctx.user.orgId) : undefined;
      if (rawItems && items) {
        assertTaxMatchesLines(rest, rawItems, items);
        // New lines: the header is theirs, whether or not the screen sent its figures.
        const fromLines = headerFromLines(items);
        assertTotalMatchesLines(rest, fromLines);
        Object.assign(rest, fromLines);
      }
      // Paid one way, it is still paid so at its new total; paid more than one, the parts are to be given again.
      const before = Object.keys(existing?.paymentBreakdown ?? {});
      const payments = rest.paymentBreakdown ?? (rest.total && before.length === 1 ? { [before[0]]: Number(rest.total) } : undefined);
      Object.assign(rest, paidHow(payments, rest.supplierId ?? existing?.supplierId, rest.total ?? existing?.total));
      const resolvedWarehouseId = await resolvePurchaseWarehouseId(
        db,
        rest.warehouseId ?? existing?.warehouseId,
        rest.journalId ?? existing?.journalId,
        ctx.user.orgId,
      );
      await db.transaction(async (tx) => {
        await assertOpenDays(tx, ctx.user.orgId, existing?.invoiceDate, invoiceDate);
        await assertFiscalDay(tx, ctx.user.orgId, invoiceDate);
        if (existing) await assertNoVouchersFrom(tx as any, ctx.user.orgId, 'purchase', existing.id, 'تعديل المستند');
        await removeUnpostedPurchaseEffects(tx, existing, ctx.user.orgId);
        await tx.update(purchaseInvoices).set({
          ...rest,
          warehouseId: resolvedWarehouseId,
          ...(invoiceDate ? { invoiceDate: new Date(invoiceDate) } : {}),
          updatedAt: new Date(),
        }).where(and(eq(purchaseInvoices.id, id), eq(purchaseInvoices.orgId, ctx.user.orgId)));
        if (items) {
          const saved = (await tx.select({ productId: purchaseInvoiceItems.productId }).from(purchaseInvoiceItems).where(eq(purchaseInvoiceItems.invoiceId, id))).map((item) => item.productId);
          const isFinalizing = existing?.status === 'draft' && rest.status !== undefined && rest.status !== 'draft';
          await assertInUse(tx, ctx.user, 'purchase', finalInvoiceType, resolvedWarehouseId, items.map((item) => item.productId), isFinalizing ? [] : saved);
          await tx.delete(purchaseInvoiceItems).where(eq(purchaseInvoiceItems.invoiceId, id));
          await assertNoTemplates(tx, ctx.user.orgId, items.map((item: { productId?: number | null }) => item.productId));
          if (items.length > 0) {
            await tx.insert(purchaseInvoiceItems).values(
              items.map((item, idx) => ({
                ...item,
                invoiceId: id,
                orgId: ctx.user.orgId,
                sortOrder: item.sortOrder ?? idx,
              }))
            );
          }
        }
        const updated = await tx.query.purchaseInvoices.findFirst({
          where: and(eq(purchaseInvoices.id, id), eq(purchaseInvoices.orgId, ctx.user.orgId)),
        });
        if (!updated) throw new Error('المستند غير موجود');
        const updatedItems = await tx.query.purchaseInvoiceItems.findMany({
          where: eq(purchaseInvoiceItems.invoiceId, id),
        });
        await assertPurchaseLinked(tx, updated, ctx.user.orgId);
        if (!await holdPurchase(tx, ctx.user, updated)) await syncUnpostedPurchaseEffects(tx, updated, updatedItems, ctx.user.orgId);
      });
      return { success: true, ...(await postAfterSave(ctx.user, 'purchase', id)) };
    }),

  // حذف مستند
  delete: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const existing = await db.query.purchaseInvoices.findFirst({
        where: and(eq(purchaseInvoices.id, input.id), eq(purchaseInvoices.orgId, ctx.user.orgId)),
      });
      if (existing?.isPosted)
        throw new Error('لا يمكن حذف مستند مرحَّل — يجب فك الترحيل أولاً');
      return db.transaction(async (tx) => {
        await assertOpenDays(tx, ctx.user.orgId, existing?.invoiceDate);
        if (existing) await assertNoVouchersFrom(tx as any, ctx.user.orgId, 'purchase', existing.id, 'حذف المستند');
        await removeUnpostedPurchaseEffects(tx, existing, ctx.user.orgId);
        await dropApproval(tx, ctx.user.orgId, 'purchase', input.id);
        await tx.delete(purchaseInvoices).where(
          and(eq(purchaseInvoices.id, input.id), eq(purchaseInvoices.orgId, ctx.user.orgId))
        );
        return { success: true };
      });
    }),
});
