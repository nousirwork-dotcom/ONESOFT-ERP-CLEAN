import { z } from 'zod';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { stockVouchers, stockVoucherItems, inventory, inventoryCounts, inventoryCountItems, products, documentJournals, warehouses } from '../schema.js';
import { TRPCError } from '@trpc/server';
import { eq, and, desc, sql, inArray } from 'drizzle-orm';
import { reserveDocumentNumber, type DbClient } from '../services/PostingEngine.js';
import { postAfterSave, postDocument, unpostDocument } from '../services/postingPipeline.js';
import { removeStockVoucherEffects, saveStockVoucherEffects } from '../services/stockVoucherPosting.js';

const voucherType = z.enum(['receipt', 'issue', 'transfer']);

/**
 * The warehouse's book for manual vouchers of a type. Never one that
 * invoices issue their generated vouchers into: its accounts are set for them.
 */
async function manualVoucherBook(client: DbClient, orgId: number, warehouseId: number, type: z.infer<typeof voucherType>) {
  const docTypes = type === 'transfer' ? ['stock_transfer'] : [`stock_${type}_items`, `stock_${type}`];
  const books = await client.query.documentJournals.findMany({
    where: and(eq(documentJournals.orgId, orgId), eq(documentJournals.isActive, true)),
    orderBy: (book, { asc }) => [asc(book.sortOrder), asc(book.code), asc(book.id)],
  });
  const generated = new Set(books.map((book) => Number((book.issuanceConfig as { inventoryDocBookId?: unknown } | null)?.inventoryDocBookId)));
  return books.find((book) => book.warehouseId === warehouseId && docTypes.includes(book.docType) && !generated.has(book.id)) ?? null;
}

export const stockVouchersRouter = router({
  reserveNumber: protectedProcedure
    .input(z.object({ warehouseId: z.number(), type: voucherType.default('receipt') }))
    .mutation(async ({ ctx, input }) => {
      const journal = await manualVoucherBook(db, ctx.user.orgId, input.warehouseId, input.type);
      if (!journal) throw new Error('لا يوجد دفتر سندات يدوي مرتبط بالمخزن المحدد. أضفه من الإعدادات ← دفاتر المستندات');
      const [updated] = await db.update(documentJournals).set({
        currentSeq: sql`LEAST(
          CASE WHEN ${documentJournals.currentSeq} = 0
            THEN ${documentJournals.firstNumber}
            ELSE GREATEST(${documentJournals.currentSeq} + ${documentJournals.increment}, ${documentJournals.firstNumber})
          END,
          ${documentJournals.lastNumber}
        )`,
        updatedAt: new Date(),
      }).where(and(
        eq(documentJournals.id, journal.id),
        eq(documentJournals.orgId, ctx.user.orgId),
        eq(documentJournals.isActive, true),
      )).returning();
      if (!updated) throw new Error('تعذر حجز رقم السند');
      const seq = updated.currentSeq ?? updated.firstNumber ?? 1;
      const number = `${updated.numberPrefix ?? 'SV-IN'}${updated.includeYear ? new Date().getFullYear() + '-' : ''}${String(seq).padStart(updated.numDigits ?? 6, '0')}`;
      return { journalId: updated.id, warehouseId: updated.warehouseId, voucherNumber: number };
    }),
  list: protectedProcedure
    .input(z.object({ type: z.enum(['receipt', 'issue', 'transfer']).optional() }).optional())
    .query(async ({ ctx, input }) => {
      const conds = [eq(stockVouchers.orgId, ctx.user.orgId)];
      if (input?.type) conds.push(eq(stockVouchers.type, input.type));
      return db.query.stockVouchers.findMany({
        where: and(...conds),
        orderBy: [desc(stockVouchers.createdAt)],
        limit: 200,
      });
    }),

  get: protectedProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ ctx, input }) => {
      const v = await db.query.stockVouchers.findFirst({
        where: and(eq(stockVouchers.id, input.id), eq(stockVouchers.orgId, ctx.user.orgId)),
      });
      if (!v) throw new Error('السند غير موجود');
      const items = await db.query.stockVoucherItems.findMany({ where: eq(stockVoucherItems.voucherId, input.id) });
      return { ...v, items };
    }),

  create: protectedProcedure
    .input(z.object({
      type:        voucherType,
      warehouseId: z.number(),
      toWarehouseId: z.number().optional(), // transfers: the receiving warehouse
      branchId:    z.number().optional(),
      supplierId:  z.number().optional(),
      reason:      z.string().optional(),
      notes:       z.string().optional(),
       voucherDate: z.string().optional(),
       sourceDocType: z.string().optional(),
       sourceDocNumber: z.string().optional(),
       voucherNumber: z.string().optional(),
       sourceJournalId: z.number().optional(),
       receiverUserId: z.number().optional(),
      items: z.array(z.object({
        productId:   z.number(),
        productName: z.string().optional(),
        quantity:    z.string(),
        unitCost:    z.string(),
        totalCost:   z.string(),
         productCode: z.string().optional(),
         unit: z.string().optional(),
         batchNumber: z.string().optional(),
         expiryDate: z.string().optional(),
      })),
    }))
    .mutation(async ({ ctx, input }) => {
      const { items, ...rest } = input;
      if (!items.length) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'أضف صنفًا واحدًا على الأقل' });
      }

      if (rest.type === 'transfer' && (!rest.toWarehouseId || rest.toWarehouseId === rest.warehouseId)) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'اختر مخزنًا مستلمًا مختلفًا عن المخزن المحوِّل' });
      }

      const saved = await db.transaction(async (tx) => {
        const warehouseIds = [rest.warehouseId, ...(rest.type === 'transfer' ? [rest.toWarehouseId!] : [])];
        const warehouseRows = await tx.query.warehouses.findMany({
          where: and(eq(warehouses.orgId, ctx.user.orgId), inArray(warehouses.id, warehouseIds)),
        });
        if (warehouseRows.length !== warehouseIds.length) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'المخزن غير موجود' });
        }
        const productIds = [...new Set(items.map(item => item.productId))];
        const productRows = await tx.query.products.findMany({
          where: and(
            eq(products.orgId, ctx.user.orgId),
            eq(products.isActive, true),
            inArray(products.id, productIds),
          ),
        });
        const productMap = new Map(productRows.map(product => [product.id, product]));
        const validatedItems = items.map((item, index) => {
          const product = productMap.get(item.productId);
          const quantity = Number(item.quantity);
          const unitCost = Number(item.unitCost);
          if (!product) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: `الصنف في السطر ${index + 1} غير موجود` });
          }
          if (!Number.isFinite(quantity) || quantity <= 0) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: `الكمية يجب أن تكون أكبر من صفر في السطر ${index + 1}` });
          }
          if (!Number.isFinite(unitCost) || unitCost < 0) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: `سعر الوحدة غير صحيح في السطر ${index + 1}` });
          }
          const submittedCode = item.productCode?.trim();
          const acceptedCodes = [product.code, product.barcode].filter(Boolean).map(String);
          if (submittedCode && !acceptedCodes.includes(submittedCode)) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: `كود الصنف لا يطابق الصنف في السطر ${index + 1}` });
          }
          if (!(item.unit?.trim() || product.unit?.trim())) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: `الوحدة مفقودة في السطر ${index + 1}` });
          }
          return {
            ...item,
            productName: product.name,
            productCode: product.code ?? product.barcode ?? submittedCode ?? undefined,
            unit: item.unit?.trim() || product.unit || undefined,
            quantity: quantity.toFixed(4),
            unitCost: unitCost.toFixed(4),
            totalCost: (quantity * unitCost).toFixed(4),
          };
        });
        const totalCost = validatedItems.reduce((sum, item) => sum + Number(item.totalCost), 0).toFixed(4);

        // The receipt screen has already reserved its number; the others get
        // theirs here, from the warehouse's book when it has one.
        let voucherNumber = rest.voucherNumber;
        let sourceJournalId = rest.sourceJournalId ?? null;
        if (!voucherNumber) {
          const book = await manualVoucherBook(tx, ctx.user.orgId, rest.warehouseId, rest.type);
          if (book) {
            voucherNumber = (await reserveDocumentNumber(book.id, ctx.user.orgId, tx)).number;
            sourceJournalId = book.id;
          } else {
            const last = await tx.query.stockVouchers.findFirst({
              where: eq(stockVouchers.orgId, ctx.user.orgId),
              orderBy: [desc(stockVouchers.id)],
            });
            const num = last ? parseInt(last.voucherNumber.replace(/\D/g, '') || '0') + 1 : 1;
            const prefix = rest.type === 'receipt' ? 'SV-IN' : rest.type === 'issue' ? 'SV-OUT' : 'SV-TR';
            voucherNumber = `${prefix}-${String(num).padStart(4, '0')}`;
          }
        }

        const [v] = await tx.insert(stockVouchers).values({
          ...rest,
          sourceJournalId,
          toWarehouseId: rest.type === 'transfer' ? rest.toWarehouseId : null,
          branchId: rest.branchId ?? warehouseRows.find((row) => row.id === rest.warehouseId)?.branchId ?? null,
          isPosted: false,
          voucherDate: rest.voucherDate ? new Date(rest.voucherDate) : undefined,
          orgId: ctx.user.orgId,
          userId: ctx.user.id,
          voucherNumber,
          totalCost,
          status: 'confirmed',
        }).returning();

        const savedItems = await tx.insert(stockVoucherItems).values(
          validatedItems.map((item, i) => ({ ...item, voucherId: v.id, orgId: ctx.user.orgId, sortOrder: i })),
        ).returning();
        await saveStockVoucherEffects(tx, v, savedItems);
        return v;
      });
      return { ...saved, ...(await postAfterSave(ctx.user, 'stock', saved.id)) };
    }),

  post: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(({ ctx, input }) => postDocument(ctx.user, 'stock', input.id)),

  unpost: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(({ ctx, input }) => unpostDocument(ctx.user, 'stock', input.id)),

  /** Deletes a manual voucher that is not posted, and takes back its live quantity. */
  delete: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(({ ctx, input }) => db.transaction(async (tx) => {
      const [voucher] = await tx.select().from(stockVouchers)
        .where(and(eq(stockVouchers.id, input.id), eq(stockVouchers.orgId, ctx.user.orgId))).for('update');
      if (!voucher || voucher.sourceDocId !== null) throw new Error('السند غير موجود');
      if (voucher.isPosted) throw new Error('لا يمكن حذف سند مرحَّل — يجب فك الترحيل أولاً');
      await removeStockVoucherEffects(tx, voucher);
      await tx.delete(stockVouchers).where(eq(stockVouchers.id, voucher.id));
      return { success: true };
    })),
});

export const inventoryCountRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    return db.query.inventoryCounts.findMany({
      where: eq(inventoryCounts.orgId, ctx.user.orgId),
      orderBy: [desc(inventoryCounts.createdAt)],
      limit: 100,
    });
  }),

  get: protectedProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ ctx, input }) => {
      const count = await db.query.inventoryCounts.findFirst({
        where: and(eq(inventoryCounts.id, input.id), eq(inventoryCounts.orgId, ctx.user.orgId)),
      });
      if (!count) throw new Error('جلسة الجرد غير موجودة');
      const items = await db.query.inventoryCountItems.findMany({
        where: eq(inventoryCountItems.countId, input.id),
        orderBy: (i, { asc }) => [asc(i.sortOrder)],
      });
      return { ...count, items };
    }),

  create: protectedProcedure
    .input(z.object({
      warehouseId: z.number(),
      branchId:    z.number().optional(),
      notes:       z.string().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const last = await db.query.inventoryCounts.findFirst({
        where: eq(inventoryCounts.orgId, ctx.user.orgId),
        orderBy: [desc(inventoryCounts.id)],
      });
      const num         = last ? parseInt(last.countNumber.replace(/\D/g, '') || '0') + 1 : 1;
      const countNumber = `CNT-${String(num).padStart(4, '0')}`;
      const [count]     = await db.insert(inventoryCounts).values({
        ...input, orgId: ctx.user.orgId, userId: ctx.user.id, countNumber, status: 'draft',
      }).returning();

      const invItems = await db.query.inventory.findMany({
        where: and(eq(inventory.orgId, ctx.user.orgId), eq(inventory.warehouseId, input.warehouseId)),
      });
      if (invItems.length > 0) {
        const prods   = await db.query.products.findMany({ where: eq(products.orgId, ctx.user.orgId) });
        const prodMap = new Map(prods.map(p => [p.id, p]));
        await db.insert(inventoryCountItems).values(
          invItems.map((inv, i) => ({
            countId:        count.id,
            orgId:          ctx.user.orgId,
            productId:      inv.productId,
            productName:    prodMap.get(inv.productId)?.name ?? `#${inv.productId}`,
            systemQuantity: inv.quantity,
            actualQuantity: inv.quantity,
            difference:     '0',
            sortOrder:      i,
          }))
        );
      }
      return count.id;
    }),

  updateItem: protectedProcedure
    .input(z.object({ id: z.number(), actualQuantity: z.string() }))
    .mutation(async ({ input }) => {
      const item = await db.query.inventoryCountItems.findFirst({ where: eq(inventoryCountItems.id, input.id) });
      if (!item) throw new Error('العنصر غير موجود');
      const diff = (Number(input.actualQuantity) - Number(item.systemQuantity)).toFixed(4);
      await db.update(inventoryCountItems)
        .set({ actualQuantity: input.actualQuantity, difference: diff })
        .where(eq(inventoryCountItems.id, input.id));
      return { success: true };
    }),

  confirm: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const count = await db.query.inventoryCounts.findFirst({
        where: and(eq(inventoryCounts.id, input.id), eq(inventoryCounts.orgId, ctx.user.orgId)),
      });
      if (!count) throw new Error('جلسة الجرد غير موجودة');
      if (count.status !== 'draft') throw new Error('تم تأكيد الجرد مسبقاً');
      const items = await db.query.inventoryCountItems.findMany({ where: eq(inventoryCountItems.countId, input.id) });
      for (const item of items) {
        if (!item.productId || !count.warehouseId) continue;
        const existing = await db.query.inventory.findFirst({
          where: and(eq(inventory.orgId, ctx.user.orgId), eq(inventory.productId, item.productId), eq(inventory.warehouseId, count.warehouseId)),
        });
        if (existing) {
          await db.update(inventory).set({ quantity: item.actualQuantity ?? '0', updatedAt: new Date() }).where(eq(inventory.id, existing.id));
        } else {
          await db.insert(inventory).values({ orgId: ctx.user.orgId, productId: item.productId, warehouseId: count.warehouseId, quantity: item.actualQuantity ?? '0' });
        }
      }
      await db.update(inventoryCounts).set({ status: 'confirmed', confirmedAt: new Date() }).where(eq(inventoryCounts.id, input.id));
      return { success: true };
    }),
});
