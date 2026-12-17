import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { documentJournals, journalEntries, productBomLines, productBoms, productionOrderLines, productionOrders, products, stockVouchers, warehouses } from '../schema.js';
import { reserveDocumentNumber } from '../services/PostingEngine.js';
import { hidesCost } from '../lib/permissions.js';
import { componentsPerUnit } from '../services/billOfMaterials.js';
import { issueMaterials, PRODUCTION_SOURCE, receiveProduct, undoLastStep } from '../services/production.js';

const id = z.number().int().positive();
const qty = z.number().finite().positive().max(1e12);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const bad = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });
const fail = (err: unknown): never => { if (err instanceof TRPCError) throw err; throw bad(err instanceof Error ? err.message : String(err)); };

/** Average cost of each product here (the warehouse's, else across warehouses), for showing a recipe's cost. */
async function averages(orgId: number, ids: number[], warehouseId?: number | null) {
  if (!ids.length) return new Map<number, number>();
  const { rows } = await db.execute(sql`
    SELECT p.id, COALESCE(
      (SELECT v.avg_cost FROM inventory v WHERE v.product_id = p.id AND v.warehouse_id = ${warehouseId ?? null} AND v.avg_cost > 0 LIMIT 1),
      (SELECT sum(v.avg_cost * GREATEST(v.quantity, 0)) / NULLIF(sum(GREATEST(v.quantity, 0)), 0) FROM inventory v WHERE v.product_id = p.id AND v.org_id = p.org_id AND v.avg_cost > 0),
      NULLIF(p.purchase_price, 0), 0) AS cost
    FROM products p WHERE p.org_id = ${orgId} AND p.id IN (${sql.join(ids.map((one) => sql`${one}`), sql`, `)})`);
  return new Map((rows as Array<{ id: number; cost: string }>).map((row) => [Number(row.id), Number(row.cost)]));
}

export const manufacturingRouter = router({
  /** A product's components, with what one unit of it costs from them now. */
  bom: protectedProcedure.input(z.object({ productId: id })).query(async ({ ctx, input }) => {
    const { orgId } = ctx.user;
    const [bom] = await db.select().from(productBoms).where(and(eq(productBoms.orgId, orgId), eq(productBoms.productId, input.productId))).limit(1);
    if (!bom) return { outputQuantity: 1, notes: '', lines: [], unitCost: null };
    const lines = await db.select({ id: productBomLines.id, componentId: productBomLines.componentId, quantity: productBomLines.quantity, wastePercent: productBomLines.wastePercent, code: products.code, name: products.name, unit: products.unit, itemType: products.itemType })
      .from(productBomLines).innerJoin(products, eq(products.id, productBomLines.componentId))
      .where(eq(productBomLines.bomId, bom.id)).orderBy(asc(productBomLines.sortOrder), asc(productBomLines.id));
    const hide = await hidesCost(ctx.user);
    const costs = hide ? new Map<number, number>() : await averages(orgId, lines.map((line) => line.componentId));
    const shown = lines.map((line) => ({ ...line, quantity: Number(line.quantity), wastePercent: Number(line.wastePercent), cost: hide ? null : costs.get(line.componentId) ?? 0 }));
    const output = Number(bom.outputQuantity) || 1;
    const unitCost = hide ? null : shown.reduce((sum, line) => sum + line.quantity * (1 + line.wastePercent / 100) * (line.cost ?? 0), 0) / output;
    return { outputQuantity: output, notes: bom.notes ?? '', lines: shown, unitCost };
  }),

  saveBom: protectedProcedure.input(z.object({
    productId: id, outputQuantity: qty, notes: z.string().max(2000).optional(),
    lines: z.array(z.object({ componentId: id, quantity: qty, wastePercent: z.number().min(0).max(1000).default(0) })).max(300),
  })).mutation(async ({ ctx, input }) => {
    const { orgId } = ctx.user;
    const ids = [...new Set(input.lines.map((line) => line.componentId))];
    if (ids.includes(input.productId)) throw bad('لا يكون الصنف مكوّنًا لنفسه');
    if (ids.length !== input.lines.length) throw bad('المكوّن مكرر في البطاقة');
    const found = await db.select({ id: products.id, name: products.name, itemType: products.itemType }).from(products)
      .where(and(eq(products.orgId, orgId), inArray(products.id, [input.productId, ...ids])));
    if (!found.some((row) => row.id === input.productId) || found.length !== ids.length + 1) throw bad('صنف غير موجود في البطاقة');
    const service = found.find((row) => ids.includes(row.id) && row.itemType === 'service');
    if (service) throw bad(`الخدمة "${service.name}" لا تكون مكوّنًا: ليس لها مخزون`);
    // A kit whose parts lead back to it would never end.
    const reach = async (start: number[], seen = new Set<number>()): Promise<boolean> => {
      if (start.includes(input.productId)) return true;
      const next = [...(await componentsPerUnit(db, orgId, start.filter((one) => !seen.has(one)))).values()].flat().map((part) => part.componentId);
      start.forEach((one) => seen.add(one));
      return next.length ? reach(next, seen) : false;
    };
    if (await reach(ids)) throw bad('المكونات تدور على الصنف نفسه: أحد مكوّناته يحتوي عليه');
    await db.transaction(async (tx) => {
      const [bom] = await tx.insert(productBoms).values({ orgId, productId: input.productId, outputQuantity: input.outputQuantity.toFixed(4), notes: input.notes ?? null })
        .onConflictDoUpdate({ target: [productBoms.orgId, productBoms.productId], set: { outputQuantity: input.outputQuantity.toFixed(4), notes: input.notes ?? null, updatedAt: new Date() } })
        .returning();
      await tx.delete(productBomLines).where(eq(productBomLines.bomId, bom.id));
      if (input.lines.length) await tx.insert(productBomLines).values(input.lines.map((line, index) => ({
        bomId: bom.id, componentId: line.componentId, quantity: line.quantity.toFixed(4), wastePercent: line.wastePercent.toFixed(3), sortOrder: index,
      })));
    });
    return { success: true };
  }),

  /** Every product with a components card: what it makes, of what. */
  boms: protectedProcedure.query(async ({ ctx }) => {
    const { rows } = await db.execute(sql`
      SELECT b.product_id AS "productId", p.code, p.name, p.item_type AS "itemType", b.output_quantity AS "outputQuantity",
             string_agg(c.name || ' ' || trim(to_char(l.quantity, 'FM999999990.####')), '، ' ORDER BY l.sort_order, l.id) AS parts
      FROM product_boms b JOIN products p ON p.id = b.product_id
      LEFT JOIN product_bom_lines l ON l.bom_id = b.id LEFT JOIN products c ON c.id = l.component_id
      WHERE b.org_id = ${ctx.user.orgId} GROUP BY b.id, p.id ORDER BY p.name`);
    return rows as Array<{ productId: number; code: string; name: string; itemType: string; outputQuantity: string; parts: string | null }>;
  }),

  /** Books production orders are numbered and posted by. */
  books: protectedProcedure.query(async ({ ctx }) => db.select({ id: documentJournals.id, name: documentJournals.name, warehouseId: documentJournals.warehouseId })
    .from(documentJournals).where(and(eq(documentJournals.orgId, ctx.user.orgId), eq(documentJournals.docType, 'production_order'), eq(documentJournals.isActive, true)))
    .orderBy(asc(documentJournals.id))),

  orders: protectedProcedure.input(z.object({ status: z.enum(['open', 'done', 'cancelled', 'all']).default('all') }).optional()).query(async ({ ctx, input }) => {
    const { rows } = await db.execute(sql`
      SELECT o.id, o.order_number, o.order_date, o.status, o.quantity, o.received_quantity, o.issued_cost, o.received_cost,
             p.name AS product, p.code AS product_code, c.name AS customer, w.name AS warehouse
      FROM production_orders o JOIN products p ON p.id = o.product_id
      LEFT JOIN customers c ON c.id = o.customer_id LEFT JOIN warehouses w ON w.id = o.output_warehouse_id
      WHERE o.org_id = ${ctx.user.orgId} ${input?.status && input.status !== 'all' ? sql`AND o.status = ${input.status}` : sql``}
      ORDER BY o.id DESC LIMIT 500`);
    const hide = await hidesCost(ctx.user);
    return (rows as any[]).map((row) => ({ ...row, issued_cost: hide ? null : Number(row.issued_cost), received_cost: hide ? null : Number(row.received_cost) }));
  }),

  order: protectedProcedure.input(z.object({ id })).query(async ({ ctx, input }) => {
    const { orgId } = ctx.user;
    const [order] = await db.select().from(productionOrders).where(and(eq(productionOrders.id, input.id), eq(productionOrders.orgId, orgId)));
    if (!order) throw new TRPCError({ code: 'NOT_FOUND', message: 'أمر التصنيع غير موجود' });
    const hide = await hidesCost(ctx.user);
    const lines = await db.select({ id: productionOrderLines.id, componentId: productionOrderLines.componentId, plannedQuantity: productionOrderLines.plannedQuantity, issuedQuantity: productionOrderLines.issuedQuantity, issuedCost: productionOrderLines.issuedCost, code: products.code, name: products.name, unit: products.unit })
      .from(productionOrderLines).innerJoin(products, eq(products.id, productionOrderLines.componentId))
      .where(eq(productionOrderLines.orderId, order.id)).orderBy(asc(productionOrderLines.sortOrder), asc(productionOrderLines.id));
    const steps = await db.select({ id: stockVouchers.id, number: stockVouchers.voucherNumber, type: stockVouchers.type, date: stockVouchers.voucherDate, total: stockVouchers.totalCost, entryNumber: journalEntries.entryNumber })
      .from(stockVouchers).leftJoin(journalEntries, eq(journalEntries.id, stockVouchers.generatedJournalEntryId)).where(and(eq(stockVouchers.orgId, orgId), eq(stockVouchers.sourceDocType, PRODUCTION_SOURCE), eq(stockVouchers.sourceDocId, order.id))).orderBy(asc(stockVouchers.id));
    const [product] = await db.select({ name: products.name, code: products.code, unit: products.unit }).from(products).where(eq(products.id, order.productId));
    const money = (value: unknown) => (hide ? null : Number(value));
    return {
      ...order, quantity: Number(order.quantity), receivedQuantity: Number(order.receivedQuantity), issuedCost: money(order.issuedCost), receivedCost: money(order.receivedCost),
      product, lines: lines.map((line) => ({ ...line, plannedQuantity: Number(line.plannedQuantity), issuedQuantity: Number(line.issuedQuantity), issuedCost: money(line.issuedCost) })),
      steps: steps.map((step) => ({ ...step, total: money(step.total) })),
    };
  }),

  /** A new order: its components as given, else the product's card × the quantity. */
  createOrder: protectedProcedure.input(z.object({
    journalId: id.optional(), orderDate: day, productId: id, quantity: qty, materialWarehouseId: id, outputWarehouseId: id,
    customerId: id.optional(), notes: z.string().max(2000).optional(),
    lines: z.array(z.object({ componentId: id, quantity: qty })).max(300).optional(),
  })).mutation(async ({ ctx, input }) => {
    const { orgId } = ctx.user;
    try {
      return await db.transaction(async (tx) => {
        const [product] = await tx.select().from(products).where(and(eq(products.id, input.productId), eq(products.orgId, orgId)));
        if (!product) throw bad('الصنف غير موجود');
        if (product.itemType !== 'stock') throw bad(product.itemType === 'kit' ? 'صنف التجميع لا يُصنَّع بأمر: مكوناته تُخصم مع بيعه. اجعل نوعه «صنف مصنوع»' : 'الخدمة لا تُصنَّع');
        const stores = await tx.select({ id: warehouses.id }).from(warehouses).where(and(eq(warehouses.orgId, orgId), inArray(warehouses.id, [input.materialWarehouseId, input.outputWarehouseId])));
        if (stores.length !== new Set([input.materialWarehouseId, input.outputWarehouseId]).size) throw bad('المخزن غير موجود');
        let lines = input.lines;
        if (!lines?.length) {
          const parts = (await componentsPerUnit(tx, orgId, [input.productId])).get(input.productId) ?? [];
          lines = parts.map((part) => ({ componentId: part.componentId, quantity: Number((part.quantity * input.quantity).toFixed(4)) }));
        }
        let orderNumber: string;
        // The book is the materials warehouse's production book (else the only one there is): it numbers the order and names its accounts.
        const books = await tx.select().from(documentJournals).where(and(eq(documentJournals.orgId, orgId), eq(documentJournals.docType, 'production_order'), eq(documentJournals.isActive, true))).orderBy(asc(documentJournals.id));
        const book = input.journalId ? books.find((one) => one.id === input.journalId) : books.find((one) => one.warehouseId === input.materialWarehouseId) ?? (books.length === 1 ? books[0] : undefined);
        if (input.journalId && !book) throw bad('دفتر أوامر التصنيع غير موجود');
        if (book) {
          orderNumber = (await reserveDocumentNumber(book.id, orgId, tx)).number;
        } else {
          const { rows: [row] } = await tx.execute(sql`SELECT count(*)::int + 1 AS n FROM production_orders WHERE org_id = ${orgId}`) as any;
          orderNumber = `MO${String(row.n).padStart(5, '0')}`;
        }
        const [order] = await tx.insert(productionOrders).values({
          orgId, orderNumber, journalId: book?.id ?? null, orderDate: input.orderDate, productId: input.productId, quantity: input.quantity.toFixed(4),
          materialWarehouseId: input.materialWarehouseId, outputWarehouseId: input.outputWarehouseId, customerId: input.customerId ?? null, notes: input.notes ?? null, userId: ctx.user.id,
        }).returning();
        const merged = new Map<number, number>();
        for (const line of lines) merged.set(line.componentId, (merged.get(line.componentId) ?? 0) + line.quantity);
        if (merged.size) await tx.insert(productionOrderLines).values([...merged].map(([componentId, quantity], index) => ({ orderId: order.id, componentId, plannedQuantity: quantity.toFixed(4), sortOrder: index })));
        return { id: order.id, orderNumber };
      });
    } catch (err) { return fail(err); }
  }),

  /** The planned components may change while the order is open; what was issued stays. */
  savePlan: protectedProcedure.input(z.object({ id, quantity: qty.optional(), notes: z.string().max(2000).optional(), lines: z.array(z.object({ componentId: id, quantity: z.number().min(0) })).max(300) }))
    .mutation(async ({ ctx, input }) => {
      await db.transaction(async (tx) => {
        const [order] = await tx.select().from(productionOrders).where(and(eq(productionOrders.id, input.id), eq(productionOrders.orgId, ctx.user.orgId))).for('update');
        if (!order) throw bad('أمر التصنيع غير موجود');
        if (order.status !== 'open') throw bad('أمر التصنيع ليس مفتوحًا');
        if (input.quantity !== undefined && input.quantity + 0.0001 < Number(order.receivedQuantity)) throw bad('الكمية أقل مما استُلم فعلًا');
        const existing = await tx.select().from(productionOrderLines).where(eq(productionOrderLines.orderId, order.id));
        for (const [index, line] of input.lines.entries()) {
          const found = existing.find((one) => one.componentId === line.componentId);
          if (found) await tx.update(productionOrderLines).set({ plannedQuantity: line.quantity.toFixed(4), sortOrder: index }).where(eq(productionOrderLines.id, found.id));
          else await tx.insert(productionOrderLines).values({ orderId: order.id, componentId: line.componentId, plannedQuantity: line.quantity.toFixed(4), sortOrder: index });
        }
        // A line dropped from the plan goes, unless something of it was issued.
        for (const old of existing) if (!input.lines.some((line) => line.componentId === old.componentId) && Number(old.issuedQuantity) === 0) await tx.delete(productionOrderLines).where(eq(productionOrderLines.id, old.id));
        await tx.update(productionOrders).set({ ...(input.quantity !== undefined ? { quantity: input.quantity.toFixed(4) } : {}), ...(input.notes !== undefined ? { notes: input.notes } : {}), updatedAt: new Date() }).where(eq(productionOrders.id, order.id));
      });
      return { success: true };
    }),

  issue: protectedProcedure.input(z.object({ orderId: id, date: day, lines: z.array(z.object({ componentId: id, quantity: z.number().min(0) })).min(1).max(300) }))
    .mutation(async ({ ctx, input }) => { try { return await issueMaterials(ctx.user, input); } catch (err) { return fail(err); } }),

  receive: protectedProcedure.input(z.object({ orderId: id, date: day, quantity: qty }))
    .mutation(async ({ ctx, input }) => { try { return await receiveProduct(ctx.user, input); } catch (err) { return fail(err); } }),

  undoLast: protectedProcedure.input(z.object({ orderId: id, reason: z.string().max(500).optional() }))
    .mutation(async ({ ctx, input }) => { try { return await undoLastStep(ctx.user, input); } catch (err) { return fail(err); } }),

  /** Done: nothing left in progress. Cancelled: nothing moved. */
  setStatus: protectedProcedure.input(z.object({ id, status: z.enum(['done', 'cancelled', 'open']) })).mutation(async ({ ctx, input }) => {
    await db.transaction(async (tx) => {
      const [order] = await tx.select().from(productionOrders).where(and(eq(productionOrders.id, input.id), eq(productionOrders.orgId, ctx.user.orgId))).for('update');
      if (!order) throw bad('أمر التصنيع غير موجود');
      const moved = await tx.select({ id: stockVouchers.id }).from(stockVouchers).where(and(eq(stockVouchers.orgId, ctx.user.orgId), eq(stockVouchers.sourceDocType, PRODUCTION_SOURCE), eq(stockVouchers.sourceDocId, order.id))).limit(1);
      if (input.status === 'cancelled' && moved.length) throw bad('على الأمر حركات: ألغِها أولًا ثم ألغِ الأمر');
      const left = Number(order.issuedCost) - Number(order.receivedCost);
      if (input.status === 'done' && Math.abs(left) > 0.01) throw bad(`على الأمر خامات بتكلفة ${left.toFixed(2)} لم تُستلم في إنتاج: استلم الإنتاج أو ألغِ الصرف الزائد قبل الإغلاق`);
      await tx.update(productionOrders).set({ status: input.status, updatedAt: new Date() }).where(eq(productionOrders.id, order.id));
    });
    return { success: true };
  }),
});
