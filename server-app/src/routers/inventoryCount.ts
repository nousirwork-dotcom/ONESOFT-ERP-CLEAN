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
import { adjustmentBooks, countDay, lockCount, removeCountEffects, salePricing, saveCountEffects } from '../services/countPosting.js';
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
 * quantity less every movement dated after it; the posted balance leaves out
 * too what is saved and not posted. Every movement since the posting engine is
 * recorded with its document's date.
 */
const basis = z.enum(['live', 'posted']);
const balanceAt = (orgId: number, warehouseId: number, countDate: string, posted = false) => sql`
  SELECT i.product_id, sum(i.quantity) - coalesce((SELECT sum(m.quantity) FROM pending_stock_movements m
    WHERE m.org_id = ${orgId} AND m.warehouse_id = ${warehouseId} AND m.product_id = i.product_id
      AND (m.movement_date >= (${countDate}::date + 1)${posted ? sql` OR m.status = 'unposted'` : sql``})), 0) AS quantity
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
async function refreshBalances(tx: DbClient, orgId: number, countId: number, warehouseId: number, countDate: string, posted: boolean) {
  await tx.execute(sql`
    UPDATE inventory_count_items c SET system_quantity = coalesce(b.quantity, 0), difference = c.actual_quantity - coalesce(b.quantity, 0)
    FROM inventory_count_items x LEFT JOIN (${balanceAt(orgId, warehouseId, countDate, posted)}) b ON b.product_id = x.product_id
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
      SELECT p.id, coalesce(sum(i.quantity), 0) AS live, coalesce(sum(i.unposted_quantity), 0) AS unposted, coalesce(max(i.avg_cost), 0) AS cost, p.code, p.unit,
        (SELECT coalesce(sum(m.quantity), 0) FROM pending_stock_movements m WHERE m.org_id = p.org_id AND m.product_id = p.id AND m.warehouse_id = ${count.warehouseId}
          AND m.status = 'unposted' AND m.movement_date < (${count.countDate ?? todayISO()}::date + 1)) AS "unpostedAtDate",
        coalesce((p.branch_prices ->> ${String(count.warehouseId)})::numeric, p.sale_price, 0) AS price,
        p.count_places -> ${String(count.warehouseId)} ->> 'shelf' AS shelf, (p.count_places -> ${String(count.warehouseId)} ->> 'order')::int AS turn
      FROM products p LEFT JOIN inventory i ON i.product_id = p.id AND i.org_id = p.org_id AND i.warehouse_id = ${count.warehouseId}
      WHERE p.org_id = ${ctx.user.orgId} AND p.id IN (SELECT product_id FROM inventory_count_items WHERE count_id = ${count.id})
      GROUP BY p.id`) as unknown as { rows: Array<{ id: number; live: string; unposted: string; unpostedAtDate: string; cost: string; price: string; code: string | null; unit: string | null; shelf: string | null; turn: number | null }> }).rows.map((row) => [Number(row.id), row]));
    // What posting will issue, shown before it: the «ضبط مخزون» books and whether the sale price values it.
    const book = count.journalId ? await db.query.documentJournals.findFirst({ where: and(eq(documentJournals.id, count.journalId), eq(documentJournals.orgId, ctx.user.orgId)) }) : null;
    const adjusting = await adjustmentBooks(db, count);
    const brief = (b: { id: number; name: string; numberPrefix: string | null } | null | undefined) => (b ? { id: b.id, name: b.name, numberPrefix: b.numberPrefix } : null);
    const atSale = await salePricing(db, count, false).then((account) => account !== null, () => true);
    const issued = { out: brief(adjusting?.out), in: brief(adjusting?.in), book: book?.name ?? null, atSale };
    // The vouchers and entries it issued, once posted.
    const vouchers = (await db.execute(sql`
      SELECT v.id, v.type, v.voucher_number AS number, v.total_cost AS total, e.entry_number AS entry
      FROM stock_vouchers v LEFT JOIN journal_entries e ON e.id = v.generated_journal_entry_id
      WHERE v.org_id = ${ctx.user.orgId} AND v.source_doc_type = 'inventory_count' AND v.source_doc_id = ${count.id} ORDER BY v.id`) as unknown as { rows: Array<{ id: number; type: string; number: string; total: string; entry: string | null }> }).rows;
    const unposted = count.status === 'draft' && count.warehouseId ? await unpostedUntil(db, ctx.user.orgId, count.warehouseId, count.countDate ?? todayISO()) : [];
    return {
      ...(await withApproval(ctx.user.orgId, 'count', [count]))[0],
      unposted, issued, vouchers,
      items: items.map((item) => {
        const more = item.productId ? extra.get(item.productId) : undefined;
        return {
          ...item, productCode: more?.code ?? null, unit: more?.unit ?? '', liveQuantity: Number(more?.live ?? 0), currentCost: Number(more?.cost ?? 0),
          // «المرحّل»: what posting has entered, without what is saved and waits to be posted.
          postedToday: Number(more?.live ?? 0) - Number(more?.unposted ?? 0),
          postedAtDate: Number(item.systemQuantity) - Number(more?.unpostedAtDate ?? 0),
          // Posted: the price it was valued at; before: the branch's price now.
          salePrice: item.salePrice !== null ? Number(item.salePrice) : Number(more?.price ?? 0),
          shelf: more?.shelf ?? '', turn: more?.turn ?? null,
        };
      }).sort((a, b) => (a.turn ?? 1e9) - (b.turn ?? 1e9) || (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id),
    };
  }),

  /** Starts a count of a day (today unless chosen) with the warehouse's book balances at its end. */
  create: protectedProcedure
    .input(z.object({ warehouseId: z.number(), notes: z.string().optional(), countDate: day.optional(), basis: basis.optional() }))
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
        notes: input.notes, userId: ctx.user.id, status: 'draft', isPosted: false, countDate, basis: input.basis ?? 'live',
      }).returning();
      await tx.execute(sql`
        INSERT INTO inventory_count_items (count_id, org_id, product_id, product_name, system_quantity, actual_quantity, difference, sort_order)
        SELECT ${count.id}, ${orgId}, p.id, p.name, b.quantity, b.quantity, 0, row_number() OVER (ORDER BY p.name, p.id)
        FROM (${balanceAt(orgId, warehouse.id, countDate, input.basis === 'posted')}) b JOIN products p ON p.id = b.product_id
      `);
      return count.id;
    })),

  /** «تاريخ الجرد» (and the balance it is counted against) of a draft count: its lines take the book balance at that day's end. */
  changeDate: protectedProcedure
    .input(z.object({ id: z.number(), countDate: day, basis: basis.optional() }))
    .mutation(({ ctx, input }) => db.transaction(async (tx) => {
      if (input.countDate > todayISO()) throw new Error('تاريخ الجرد لا يكون بعد اليوم');
      const count = await lockDraft(tx, ctx.user.orgId, input.id);
      const against = input.basis ?? (count.basis === 'posted' ? 'posted' : 'live');
      await tx.update(inventoryCounts).set({ countDate: input.countDate, basis: against }).where(eq(inventoryCounts.id, count.id));
      await refreshBalances(tx, ctx.user.orgId, count.id, count.warehouseId!, input.countDate, against === 'posted');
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
        FROM products p LEFT JOIN (${balanceAt(orgId, count.warehouseId!, count.countDate ?? todayISO(), count.basis === 'posted')}) b ON b.product_id = p.id
        WHERE p.org_id = ${orgId} AND p.is_active AND p.item_type = 'stock' AND NOT ${isTemplate(sql`p.id`)}
          AND NOT EXISTS (SELECT 1 FROM inventory_count_items c WHERE c.count_id = ${count.id} AND c.product_id = p.id)`);
      return { added: Number((added as unknown as { rowCount?: number }).rowCount ?? 0) };
    })),

  /** «المكان / الرف» and «الترتيب» of an item in a branch, for its count sheet. */
  changePlace: protectedProcedure
    .input(z.object({ productId: z.number(), warehouseId: z.number(), shelf: z.string().max(60).optional(), order: z.number().int().min(0).max(99999).nullable().optional() }))
    .mutation(async ({ ctx, input }) => {
      const product = await db.query.products.findFirst({ where: and(eq(products.id, input.productId), eq(products.orgId, ctx.user.orgId)), columns: { countPlaces: true } });
      if (!product) throw new Error('الصنف غير موجود');
      const places = { ...(product.countPlaces ?? {}) };
      const key = String(input.warehouseId);
      const place = { ...(places[key] ?? {}) };
      if (input.shelf !== undefined) place.shelf = input.shelf.trim() || undefined;
      if (input.order !== undefined) place.order = input.order ?? undefined;
      if (place.shelf === undefined && place.order === undefined) delete places[key]; else places[key] = place;
      await db.update(products).set({ countPlaces: places }).where(and(eq(products.id, input.productId), eq(products.orgId, ctx.user.orgId)));
      return { success: true };
    }),

  /** «نتيجة الجرد»: the confirmed counts, with what they found short and over, at cost and at the sale price, and what they issued. */
  results: protectedProcedure
    .input(z.object({ warehouseId: z.number().optional() }).optional())
    .query(async ({ ctx, input }) => (await db.execute(sql`
      SELECT c.id, c.count_number AS number, c.warehouse_id AS "warehouseId", c.count_date AS "countDate", c.is_posted AS "isPosted",
        count(i.id) FILTER (WHERE i.difference <> 0) AS lines,
        coalesce(sum(-i.difference) FILTER (WHERE i.difference < 0), 0) AS "shortQty",
        coalesce(sum(i.difference) FILTER (WHERE i.difference > 0), 0) AS "overQty",
        coalesce(sum(-i.difference * CASE WHEN c.is_posted THEN i.unit_cost ELSE coalesce(v.avg_cost, 0) END) FILTER (WHERE i.difference < 0), 0) AS "shortCost",
        coalesce(sum(i.difference * CASE WHEN c.is_posted THEN i.unit_cost ELSE coalesce(v.avg_cost, 0) END) FILTER (WHERE i.difference > 0), 0) AS "overCost",
        coalesce(sum(-i.difference * coalesce(i.sale_price, (p.branch_prices ->> c.warehouse_id::text)::numeric, p.sale_price, 0)) FILTER (WHERE i.difference < 0), 0) AS "shortSale",
        coalesce(sum(i.difference * coalesce(i.sale_price, (p.branch_prices ->> c.warehouse_id::text)::numeric, p.sale_price, 0)) FILTER (WHERE i.difference > 0), 0) AS "overSale",
        (SELECT string_agg(sv.voucher_number || coalesce(' / ' || je.entry_number, ''), '، ' ORDER BY sv.id) FROM stock_vouchers sv LEFT JOIN journal_entries je ON je.id = sv.generated_journal_entry_id
          WHERE sv.org_id = c.org_id AND sv.source_doc_type = 'inventory_count' AND sv.source_doc_id = c.id) AS vouchers,
        (SELECT entry_number FROM journal_entries WHERE id = c.generated_journal_entry_id) AS entry
      FROM inventory_counts c
      LEFT JOIN inventory_count_items i ON i.count_id = c.id
      LEFT JOIN products p ON p.id = i.product_id
      LEFT JOIN LATERAL (SELECT max(avg_cost) AS avg_cost FROM inventory WHERE org_id = c.org_id AND product_id = i.product_id AND warehouse_id = c.warehouse_id) v ON true
      WHERE c.org_id = ${ctx.user.orgId} AND c.status = 'confirmed' ${input?.warehouseId ? sql`AND c.warehouse_id = ${input.warehouseId}` : sql``}
      GROUP BY c.id ORDER BY c.count_date DESC NULLS LAST, c.id DESC LIMIT 200`) as unknown as { rows: Array<Record<string, unknown>> }).rows.map((row) => ({
        id: Number(row.id), number: String(row.number), warehouseId: row.warehouseId === null ? null : Number(row.warehouseId), countDate: row.countDate ? String(row.countDate).slice(0, 10) : null,
        isPosted: row.isPosted === true, lines: Number(row.lines), shortQty: Number(row.shortQty), overQty: Number(row.overQty),
        shortCost: Number(row.shortCost), overCost: Number(row.overCost), shortSale: Number(row.shortSale), overSale: Number(row.overSale),
        vouchers: row.vouchers ? String(row.vouchers) : '', entry: row.entry ? String(row.entry) : '',
      }))),

  /** «كشف حركة الصنف» in a warehouse: what came before the first recorded movement, then each movement and the balance after it. */
  movements: protectedProcedure
    .input(z.object({ productId: z.number(), warehouseId: z.number(), to: day.optional() }))
    .query(async ({ ctx, input }) => {
      const rows = (await db.execute(sql`
        SELECT m.id, m.movement_date AS date, m.source_doc_type AS kind, m.source_doc_number AS number, m.quantity, m.unit_cost AS cost, m.status
        FROM pending_stock_movements m
        WHERE m.org_id = ${ctx.user.orgId} AND m.product_id = ${input.productId} AND m.warehouse_id = ${input.warehouseId}
        ORDER BY m.movement_date, m.id`) as unknown as { rows: Array<{ id: number; date: string; kind: string; number: string | null; quantity: string; cost: string; status: string }> }).rows;
      const live = Number(((await db.execute(sql`SELECT coalesce(sum(quantity), 0) AS q FROM inventory WHERE org_id = ${ctx.user.orgId} AND product_id = ${input.productId} AND warehouse_id = ${input.warehouseId}`)) as unknown as { rows: Array<{ q: string }> }).rows[0]?.q ?? 0);
      const opening = live - rows.reduce((sum, row) => sum + Number(row.quantity), 0);
      let balance = opening;
      const lines = rows.map((row) => {
        balance += Number(row.quantity);
        return { id: Number(row.id), date: new Date(row.date).toLocaleDateString('en-CA'), kind: row.kind, number: row.number ?? '', quantity: Number(row.quantity), cost: Number(row.cost), posted: row.status !== 'unposted', balance };
      });
      return { opening, live, lines: input.to ? lines.filter((line) => line.date <= input.to!) : lines };
    }),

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
      const balance = (await tx.execute(sql`SELECT quantity FROM (${balanceAt(orgId, count.warehouseId!, count.countDate ?? todayISO(), count.basis === 'posted')}) b WHERE b.product_id = ${product.id}`) as unknown as { rows: Array<{ quantity: string }> }).rows[0];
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
      // Against the posted balance, what is not posted is left out: it holds nothing.
      const waiting = count.basis === 'posted' ? [] : await unpostedUntil(tx, ctx.user.orgId, count.warehouseId!, count.countDate ?? todayISO());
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
