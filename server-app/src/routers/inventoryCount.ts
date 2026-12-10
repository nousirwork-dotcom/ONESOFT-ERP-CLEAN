import { z } from 'zod';
import { assertNoTemplates } from '../lib/variants.js';
import { TRPCError } from '@trpc/server';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { documentJournals, inventory, inventoryCountItems, inventoryCounts, products, warehouses } from '../schema.js';
import { reserveDocumentNumber, type DbClient } from '../services/PostingEngine.js';
import { assertOpenDays, postAfterSave, postDocument, unpostDocument } from '../services/postingPipeline.js';
import { dropApproval, holdForApproval, withApproval } from '../services/approvals.js';
import { lockCount, removeCountEffects, saveCountEffects } from '../services/countPosting.js';

/**
 * A count is a draft while counting, then confirmed (its differences reach the
 * live stock) and posted by its rule. A confirmed, unposted count can be
 * reopened. Only an administrator or a warehouse manager goes past counting.
 */
const byId = z.object({ id: z.number() });

async function lockDraft(tx: DbClient, orgId: number, id: number) {
  const count = await lockCount(tx, orgId, id);
  if (count.status !== 'draft') throw new Error('الجرد معتمد. أعد فتحه قبل التعديل');
  return count;
}

export const inventoryCountRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => withApproval(ctx.user.orgId, 'count', await db.query.inventoryCounts.findMany({
    where: eq(inventoryCounts.orgId, ctx.user.orgId),
    orderBy: [desc(inventoryCounts.createdAt)],
    limit: 100,
  }))),

  get: protectedProcedure.input(byId).query(async ({ ctx, input }) => {
    const count = await db.query.inventoryCounts.findFirst({
      where: and(eq(inventoryCounts.id, input.id), eq(inventoryCounts.orgId, ctx.user.orgId)),
    });
    if (!count) throw new Error('جلسة الجرد غير موجودة');
    const items = await db.query.inventoryCountItems.findMany({
      where: eq(inventoryCountItems.countId, input.id),
      orderBy: [asc(inventoryCountItems.sortOrder), asc(inventoryCountItems.id)],
    });
    return { ...(await withApproval(ctx.user.orgId, 'count', [count]))[0], items };
  }),

  /** Starts a count with the warehouse's live quantities as they are now. */
  create: protectedProcedure
    .input(z.object({ warehouseId: z.number(), notes: z.string().optional() }))
    .mutation(({ ctx, input }) => db.transaction(async (tx) => {
      const { orgId } = ctx.user;
      const warehouse = await tx.query.warehouses.findFirst({ where: and(eq(warehouses.id, input.warehouseId), eq(warehouses.orgId, orgId)) });
      if (!warehouse) throw new Error('المخزن غير موجود');
      const book = await tx.query.documentJournals.findFirst({
        where: and(eq(documentJournals.orgId, orgId), eq(documentJournals.warehouseId, warehouse.id),
          eq(documentJournals.docType, 'inventory_count'), eq(documentJournals.isActive, true)),
        orderBy: [asc(documentJournals.sortOrder), asc(documentJournals.code)],
      });
      let countNumber: string;
      if (book) {
        countNumber = (await reserveDocumentNumber(book.id, orgId, tx)).number;
      } else {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(${orgId}::bigint)`);
        const result = await tx.execute(sql`
          SELECT COALESCE(max(substring(count_number FROM '^CNT-([0-9]{1,9})$')::bigint), 0) + 1 AS next
          FROM inventory_counts WHERE org_id = ${orgId}
        `);
        countNumber = `CNT-${String(result.rows[0].next).padStart(4, '0')}`;
      }
      const [count] = await tx.insert(inventoryCounts).values({
        orgId, countNumber, warehouseId: warehouse.id, branchId: warehouse.branchId, journalId: book?.id ?? null,
        notes: input.notes, userId: ctx.user.id, status: 'draft', isPosted: false,
      }).returning();
      await tx.execute(sql`
        INSERT INTO inventory_count_items (count_id, org_id, product_id, product_name, system_quantity, actual_quantity, difference, sort_order)
        SELECT ${count.id}, ${orgId}, p.id, p.name, sum(i.quantity), sum(i.quantity), 0, row_number() OVER (ORDER BY p.name, p.id)
        FROM inventory i JOIN products p ON p.id = i.product_id
        WHERE i.org_id = ${orgId} AND i.warehouse_id = ${warehouse.id}
        GROUP BY p.id, p.name
      `);
      return count.id;
    })),

  /** An item found on the shelf that has no line in the count. */
  addItem: protectedProcedure
    .input(z.object({ countId: z.number(), productId: z.number() }))
    .mutation(({ ctx, input }) => db.transaction(async (tx) => {
      const { orgId } = ctx.user;
      const count = await lockDraft(tx, orgId, input.countId);
      const product = await tx.query.products.findFirst({ where: and(eq(products.id, input.productId), eq(products.orgId, orgId)) });
      if (!product) throw new Error('الصنف غير موجود');
      await assertNoTemplates(tx, orgId, [product.id]);
      const same = and(eq(inventoryCountItems.countId, count.id), eq(inventoryCountItems.productId, product.id));
      if (await tx.query.inventoryCountItems.findFirst({ where: same })) throw new Error('الصنف موجود في الجرد بالفعل');
      const stock = await tx.query.inventory.findFirst({
        where: and(eq(inventory.orgId, orgId), eq(inventory.productId, product.id), eq(inventory.warehouseId, count.warehouseId!)),
      });
      const quantity = stock?.quantity ?? '0';
      await tx.insert(inventoryCountItems).values({
        countId: count.id, orgId, productId: product.id, productName: product.name,
        systemQuantity: quantity, actualQuantity: quantity, difference: '0', sortOrder: 0,
      });
      return { success: true };
    })),

  updateItem: protectedProcedure
    .input(z.object({ id: z.number(), actualQuantity: z.string().refine((value) => value.trim() !== '' && Number(value) >= 0, 'الكمية غير صحيحة') }))
    .mutation(({ ctx, input }) => db.transaction(async (tx) => {
      const item = await tx.query.inventoryCountItems.findFirst({
        where: and(eq(inventoryCountItems.id, input.id), eq(inventoryCountItems.orgId, ctx.user.orgId)),
      });
      if (!item) throw new Error('العنصر غير موجود');
      await lockDraft(tx, ctx.user.orgId, item.countId);
      await tx.update(inventoryCountItems).set({
        actualQuantity: Number(input.actualQuantity).toFixed(4),
        difference: (Number(input.actualQuantity) - Number(item.systemQuantity)).toFixed(4),
      }).where(eq(inventoryCountItems.id, item.id));
      return { success: true };
    })),

  confirm: protectedProcedure.input(byId).mutation(async ({ ctx, input }) => {
    await db.transaction(async (tx) => {
      const count = await lockDraft(tx, ctx.user.orgId, input.id);
      await assertOpenDays(tx, ctx.user.orgId, count.createdAt);
      const held = await holdForApproval(tx, ctx.user, {
        table: 'count', id: count.id, screen: 'inventory_count', number: count.countNumber, date: count.createdAt, amount: null, warehouseId: count.warehouseId, journalId: count.journalId,
      });
      if (!held) await saveCountEffects(tx, count);
      await tx.update(inventoryCounts).set({ status: 'confirmed', confirmedAt: new Date() }).where(eq(inventoryCounts.id, count.id));
    });
    return { success: true, ...(await postAfterSave(ctx.user, 'count', input.id)) };
  }),

  /** Back to counting: takes the differences out of the live stock again. */
  reopen: protectedProcedure.input(byId).mutation(({ ctx, input }) => db.transaction(async (tx) => {
    const count = await lockCount(tx, ctx.user.orgId, input.id);
    if (count.isPosted) throw new Error('الجرد مرحَّل — يجب فك الترحيل أولاً');
    if (count.status !== 'confirmed') throw new Error('الجرد مفتوح بالفعل');
    await assertOpenDays(tx, ctx.user.orgId, count.createdAt);
    await removeCountEffects(tx, count);
    await dropApproval(tx, ctx.user.orgId, 'count', count.id);
    await tx.update(inventoryCounts).set({ status: 'draft', confirmedAt: null }).where(eq(inventoryCounts.id, count.id));
    return { success: true };
  })),

  delete: protectedProcedure.input(byId).mutation(({ ctx, input }) => db.transaction(async (tx) => {
    const count = await lockDraft(tx, ctx.user.orgId, input.id);
    await tx.delete(inventoryCounts).where(eq(inventoryCounts.id, count.id));
    return { success: true };
  })),

  post: protectedProcedure.input(byId).mutation(({ ctx, input }) => postDocument(ctx.user, 'count', input.id)),
  unpost: protectedProcedure.input(byId).mutation(({ ctx, input }) => unpostDocument(ctx.user, 'count', input.id)),
});
