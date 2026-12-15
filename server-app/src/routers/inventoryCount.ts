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
import { countDay, lockCount, removeCountEffects, saveCountEffects } from '../services/countPosting.js';
import { today as todayISO } from '../services/fiscalYears.js';
import { isTemplate } from '../lib/variants.js';

/**
 * A count is a draft while counting, then confirmed (its differences reach the
 * live stock) and posted by its rule. A confirmed, unposted count can be
 * reopened. Only an administrator or a warehouse manager goes past counting.
 */
const byId = z.object({ id: z.number() });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'تاريخ الجرد غير صحيح');

/**
 * The book balance of a warehouse's items at the end of a day: the live
 * quantity less every movement dated after it. Every movement since the
 * posting engine is recorded with its document's date.
 */
const balanceAt = (orgId: number, warehouseId: number, countDate: string) => sql`
  SELECT i.product_id, sum(i.quantity) - coalesce((SELECT sum(m.quantity) FROM pending_stock_movements m
    WHERE m.org_id = ${orgId} AND m.warehouse_id = ${warehouseId} AND m.product_id = i.product_id
      AND m.movement_date >= (${countDate}::date + 1)), 0) AS quantity
  FROM inventory i WHERE i.org_id = ${orgId} AND i.warehouse_id = ${warehouseId} GROUP BY i.product_id`;

/** Documents of the warehouse up to the count date not posted yet: the count waits for them (as in Odoo). */
async function unpostedUntil(client: DbClient, orgId: number, warehouseId: number, countDate: string) {
  const rows = (await client.execute(sql`
    SELECT DISTINCT source_doc_number AS number FROM pending_stock_movements
    WHERE org_id = ${orgId} AND warehouse_id = ${warehouseId} AND status = 'unposted' AND source_doc_type <> 'inventory_count'
      AND movement_date < (${countDate}::date + 1) ORDER BY 1 LIMIT 50`) as unknown as { rows: Array<{ number: string | null }> }).rows;
  return rows.map((row) => row.number ?? '—');
}

/** Sets a draft count's lines to the book balance at its date; a line keeps what was counted. */
async function refreshBalances(tx: DbClient, orgId: number, countId: number, warehouseId: number, countDate: string) {
  await tx.execute(sql`
    UPDATE inventory_count_items c SET system_quantity = coalesce(b.quantity, 0), difference = c.actual_quantity - coalesce(b.quantity, 0)
    FROM inventory_count_items x LEFT JOIN (${balanceAt(orgId, warehouseId, countDate)}) b ON b.product_id = x.product_id
    WHERE c.id = x.id AND c.count_id = ${countId}`);
}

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
    // Beside each line: the live balance today, the cost a difference is worth until posting fixes it, and the sale price.
    const extra = new Map((await db.execute(sql`
      SELECT p.id, coalesce(sum(i.quantity), 0) AS live, coalesce(max(i.avg_cost), 0) AS cost, coalesce(p.sale_price, 0) AS price, p.code
      FROM products p LEFT JOIN inventory i ON i.product_id = p.id AND i.org_id = p.org_id AND i.warehouse_id = ${count.warehouseId}
      WHERE p.org_id = ${ctx.user.orgId} AND p.id IN (SELECT product_id FROM inventory_count_items WHERE count_id = ${count.id})
      GROUP BY p.id`) as unknown as { rows: Array<{ id: number; live: string; cost: string; price: string; code: string | null }> }).rows.map((row) => [Number(row.id), row]));
    const unposted = count.status === 'draft' && count.warehouseId ? await unpostedUntil(db, ctx.user.orgId, count.warehouseId, count.countDate ?? todayISO()) : [];
    return {
      ...(await withApproval(ctx.user.orgId, 'count', [count]))[0],
      unposted,
      items: items.map((item) => {
        const more = item.productId ? extra.get(item.productId) : undefined;
        return { ...item, productCode: more?.code ?? null, liveQuantity: Number(more?.live ?? 0), currentCost: Number(more?.cost ?? 0), salePrice: Number(more?.price ?? 0) };
      }),
    };
  }),

  /** Starts a count of a day (today unless chosen) with the warehouse's book balances at its end. */
  create: protectedProcedure
    .input(z.object({ warehouseId: z.number(), notes: z.string().optional(), countDate: day.optional() }))
    .mutation(({ ctx, input }) => db.transaction(async (tx) => {
      const { orgId } = ctx.user;
      const countDate = input.countDate ?? todayISO();
      if (countDate > todayISO()) throw new Error('تاريخ الجرد لا يكون بعد اليوم');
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
        notes: input.notes, userId: ctx.user.id, status: 'draft', isPosted: false, countDate,
      }).returning();
      await tx.execute(sql`
        INSERT INTO inventory_count_items (count_id, org_id, product_id, product_name, system_quantity, actual_quantity, difference, sort_order)
        SELECT ${count.id}, ${orgId}, p.id, p.name, b.quantity, b.quantity, 0, row_number() OVER (ORDER BY p.name, p.id)
        FROM (${balanceAt(orgId, warehouse.id, countDate)}) b JOIN products p ON p.id = b.product_id
      `);
      return count.id;
    })),

  /** «تاريخ الجرد» of a draft count: its lines take the book balance at that day's end. */
  changeDate: protectedProcedure
    .input(z.object({ id: z.number(), countDate: day }))
    .mutation(({ ctx, input }) => db.transaction(async (tx) => {
      if (input.countDate > todayISO()) throw new Error('تاريخ الجرد لا يكون بعد اليوم');
      const count = await lockDraft(tx, ctx.user.orgId, input.id);
      await tx.update(inventoryCounts).set({ countDate: input.countDate }).where(eq(inventoryCounts.id, count.id));
      await refreshBalances(tx, ctx.user.orgId, count.id, count.warehouseId!, input.countDate);
      return { success: true };
    })),

  /** «إضافة أصناف بدون رصيد»: a line, counted as its balance, for every stocked item the count lacks. */
  addMissing: protectedProcedure
    .input(byId)
    .mutation(({ ctx, input }) => db.transaction(async (tx) => {
      const { orgId } = ctx.user;
      const count = await lockDraft(tx, orgId, input.id);
      const added = await tx.execute(sql`
        INSERT INTO inventory_count_items (count_id, org_id, product_id, product_name, system_quantity, actual_quantity, difference, sort_order)
        SELECT ${count.id}, ${orgId}, p.id, p.name, coalesce(b.quantity, 0), coalesce(b.quantity, 0), 0, 100000 + row_number() OVER (ORDER BY p.name, p.id)
        FROM products p LEFT JOIN (${balanceAt(orgId, count.warehouseId!, count.countDate ?? todayISO())}) b ON b.product_id = p.id
        WHERE p.org_id = ${orgId} AND p.is_active AND p.item_type = 'stock' AND NOT ${isTemplate(sql`p.id`)}
          AND NOT EXISTS (SELECT 1 FROM inventory_count_items c WHERE c.count_id = ${count.id} AND c.product_id = p.id)`);
      return { added: Number((added as unknown as { rowCount?: number }).rowCount ?? 0) };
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
      const balance = (await tx.execute(sql`SELECT quantity FROM (${balanceAt(orgId, count.warehouseId!, count.countDate ?? todayISO())}) b WHERE b.product_id = ${product.id}`) as unknown as { rows: Array<{ quantity: string }> }).rows[0];
      const quantity = Number(balance?.quantity ?? 0).toFixed(4);
      await tx.insert(inventoryCountItems).values({
        countId: count.id, orgId, productId: product.id, productName: product.name,
        systemQuantity: quantity, actualQuantity: quantity, difference: '0', sortOrder: 0,
      });
      return { success: true };
    })),

  updateItem: protectedProcedure
    .input(z.object({ id: z.number(), actualQuantity: z.string().refine((value) => value.trim() !== '' && Number(value) >= 0, 'الكمية غير صحيحة').optional(), note: z.string().max(500).optional() }))
    .mutation(({ ctx, input }) => db.transaction(async (tx) => {
      const item = await tx.query.inventoryCountItems.findFirst({
        where: and(eq(inventoryCountItems.id, input.id), eq(inventoryCountItems.orgId, ctx.user.orgId)),
      });
      if (!item) throw new Error('العنصر غير موجود');
      await lockDraft(tx, ctx.user.orgId, item.countId);
      await tx.update(inventoryCountItems).set({
        ...(input.actualQuantity !== undefined ? {
          actualQuantity: Number(input.actualQuantity).toFixed(4),
          difference: (Number(input.actualQuantity) - Number(item.systemQuantity)).toFixed(4),
        } : {}),
        ...(input.note !== undefined ? { note: input.note.trim() || null } : {}),
      }).where(eq(inventoryCountItems.id, item.id));
      return { success: true };
    })),

  confirm: protectedProcedure.input(byId).mutation(async ({ ctx, input }) => {
    await db.transaction(async (tx) => {
      const count = await lockDraft(tx, ctx.user.orgId, input.id);
      await assertOpenDays(tx, ctx.user.orgId, countDay(count));
      const waiting = await unpostedUntil(tx, ctx.user.orgId, count.warehouseId!, count.countDate ?? todayISO());
      if (waiting.length) throw new Error(`فيه ${waiting.length} مستند للمخزن حتى تاريخ الجرد لم يُرحَّل: ${waiting.join('، ')}. رحّلها من مركز الترحيل قبل اعتماد الجرد`);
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
    await assertOpenDays(tx, ctx.user.orgId, countDay(count));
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
