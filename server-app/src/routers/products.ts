import { z } from 'zod';
import { isTemplate } from '../lib/variants.js';
import { TRPCError } from '@trpc/server';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { pictureInput, pictureUrl, savePicture } from '../lib/pictures.js';
import { PRODUCT_EXTRAS, stockTypeOf } from '../../../client-app/src/shared/lib/productExtras.js';
import { can, hidesCost, isAdmin, rightsOf } from '../lib/permissions.js';
import { changeLimits, limitsFor, withLimits } from '../lib/productLimits.js';
import { sameTarget, type UseLimit } from '../../../client-app/src/shared/lib/productLimits.js';
import { products, productGroups, taxDefinitions, warehouses } from '../schema.js';
import { eq, and, or, like, desc, asc, isNotNull, ne, sql } from 'drizzle-orm';

// ── Helpers ─────────────────────────────────────────────────────────────────
function validateProductRequired(name: string, code?: string) {
  if (!name || !name.trim()) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'يرجى إدخال اسم الصنف بالعربي.' });
  }
  if (code !== undefined && !code.trim()) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'يرجى إدخال كود الصنف.' });
  }
}

async function assertProductCodeUnique(code: string, orgId: number, excludeId?: number) {
  const trimmed = code.trim();
  if (!trimmed) return;
  const existing = await db.query.products.findFirst({
    where: and(
      eq(products.orgId, orgId),
      eq(products.code, trimmed),
      eq(products.isActive, true),
      excludeId ? ne(products.id, excludeId) : undefined,
    ) as any,
  });
  if (existing) {
    throw new TRPCError({ code: 'CONFLICT', message: 'يوجد صنف مسجل بنفس الكود.' });
  }
}

async function assertProductTaxSupported(taxId: number | null | undefined, orgId: number) {
  if (taxId == null) return;
  const tax = await db.query.taxDefinitions.findFirst({
    where: and(eq(taxDefinitions.id, taxId), eq(taxDefinitions.orgId, orgId)),
  });
  if (!tax) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'تعريف الضريبة المحدد غير موجود في هذه المؤسسة.' });
  }
  if (!tax.isActive) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'لا يمكن ربط الصنف بضريبة موقوفة؛ اختر ضريبة فعّالة أو بدون ضريبة.' });
  }
  if (tax.valueType !== 'percentage' || tax.category !== 'tax' || tax.applicationScope !== 'products_sales') {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'اختيار الصنف يدعم الضرائب النسبية الفعّالة فقط حاليًا.' });
  }
}

const cardExtras = (more: Record<string, unknown> | undefined) => Object.fromEntries(PRODUCT_EXTRAS.filter((key) => more?.[key] !== undefined && more[key] !== '' && more[key] !== false).map((key) => [key, more![key]]));
/** A till reads one product from a barcode. */
async function assertBarcodeUnique(barcode: string | undefined, orgId: number, excludeId?: number) {
  const code = barcode?.trim(); if (!code) return;
  const { rows: [other] } = await db.execute(sql`SELECT name FROM products WHERE org_id = ${orgId} AND barcode = ${code} AND is_active AND id <> ${excludeId ?? 0} AND NOT EXISTS (SELECT 1 FROM products WHERE id = ${excludeId ?? 0} AND barcode = ${code}) LIMIT 1`);
  if (other) throw new TRPCError({ code: 'CONFLICT', message: `الباركود مسجل على صنف آخر: ${other.name}` });
}
/** Stock on hand would be left behind when a product becomes a service. */
async function assertTypeMayChange(id: number, orgId: number, type: string) {
  const { rows: [held] } = await db.execute(sql`SELECT 1 FROM products p JOIN inventory v ON v.product_id = p.id WHERE p.id = ${id} AND p.org_id = ${orgId} AND p.item_type <> ${type} AND (v.quantity <> 0 OR v.unposted_quantity <> 0) LIMIT 1`);
  if (held) throw new TRPCError({ code: 'BAD_REQUEST', message: 'لا يمكن تغيير نوع الصنف وله رصيد أو حركات غير مرحّلة في المخزون' });
}

/** The till categories a product shows under besides its main one: each once, none of them the main one, all of this organization's. */
export async function posMoreCategories(more: number[] | undefined, main: number | null | undefined, orgId: number): Promise<number[] | undefined> {
  if (more === undefined) return undefined; const list = [...new Set(more)].filter((one) => one !== main); if (!list.length) return [];
  const { rows } = await db.execute(sql`SELECT id FROM pos_categories WHERE org_id = ${orgId} AND id IN (${sql.join(list.map((one) => sql`${one}`), sql`, `)})`);
  if (rows.length !== list.length) throw new TRPCError({ code: 'BAD_REQUEST', message: 'فئة نقطة البيع غير موجودة' }); return list;
}
export async function assertPosCategory(id: number | null | undefined, orgId: number) {
  if (!id) return; const { rows } = await db.execute(sql`SELECT id FROM pos_categories WHERE id = ${id} AND org_id = ${orgId}`);
  if (!rows.length) throw new TRPCError({ code: 'BAD_REQUEST', message: 'فئة نقطة البيع غير موجودة' });
}

const productIds = z.array(z.number().int().positive()).min(1).max(5000);

export const productsRouter = router({
  /** The product's own discount, its limit, and whether automatic discounts leave it alone. */
  setDiscount: protectedProcedure
    .input(z.object({ id: z.number(), defaultDiscount: z.number().min(0).max(100), maxDiscount: z.number().min(0).max(100).nullable(), noPromotions: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      if (input.maxDiscount !== null && input.defaultDiscount > input.maxDiscount) throw new Error('خصم الصنف أكبر من أقصى خصم مسموح عليه');
      await db.update(products).set({ defaultDiscount: String(input.defaultDiscount), maxDiscount: input.maxDiscount === null ? null : String(input.maxDiscount), noPromotions: input.noPromotions })
        .where(and(eq(products.id, input.id), eq(products.orgId, ctx.user.orgId)));
      return { success: true };
    }),

  /** Every limit on the products, for whoever sets them. */
  limits: protectedProcedure.query(async ({ ctx }) => {
    if (!isAdmin(ctx.user) && !can(await rightsOf(ctx.user), 'products', 'edit')) return [];
    const { rows } = await db.execute(sql`SELECT id, use_limits FROM products WHERE org_id = ${ctx.user.orgId} AND is_active AND use_limits <> '[]'::jsonb`);
    return rows.map((row) => ({ productId: Number(row.id), limits: row.use_limits as UseLimit[] }));
  }),

  /** Stops products for, or hides them from, everyone, some users or some branches. */
  setLimits: protectedProcedure
    .input(z.object({
      ids: productIds, kind: z.enum(['stop', 'hide']), reason: z.string().trim().max(300).default(''),
      /** None of either: everyone. */
      userIds: z.array(z.number().int().positive()).max(500).default([]), warehouseIds: z.array(z.number().int().positive()).max(500).default([]),
    }))
    .mutation(async ({ ctx, input }) => {
      const limit = { kind: input.kind, reason: input.reason, by: ctx.user.name ?? '', at: new Date().toISOString() };
      const targets = [...input.userIds.map((userId) => ({ userId, warehouseId: null })), ...input.warehouseIds.map((warehouseId) => ({ userId: null, warehouseId }))];
      const added: UseLimit[] = (targets.length ? targets : [{ userId: null, warehouseId: null }]).map((target) => ({ ...limit, ...target }));
      return { count: await changeLimits(ctx.user.orgId, input.ids, (now) => withLimits(now, added)) };
    }),

  /** Takes every limit off products, or the one on a user, a branch or everyone. */
  clearLimits: protectedProcedure
    .input(z.object({ ids: productIds, target: z.object({ userId: z.number().int().nullable(), warehouseId: z.number().int().nullable() }).optional() }))
    .mutation(async ({ ctx, input }) => ({ count: await changeLimits(ctx.user.orgId, input.ids, (now) => (input.target ? now.filter((limit) => !sameTarget(limit, input.target as UseLimit)) : [])) })),

  getById: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      if ((await limitsFor(ctx.user)).hidden.has(input.id)) return undefined;
      return db.query.products.findFirst({
        where: and(
          eq(products.id, input.id),
          eq(products.orgId, ctx.user.orgId),
          eq(products.isActive, true),
        ),
      });
    }),

  list: protectedProcedure
    .input(z.object({
      search: z.string().optional(),
      categoryId: z.number().optional(),
    }).optional())
    .query(async ({ ctx, input }) => {
      const conditions = [eq(products.orgId, ctx.user.orgId), eq(products.isActive, true)];
      if (input?.search) {
        conditions.push(or(
          like(products.name, `%${input.search}%`),
          like(products.code, `%${input.search}%`),
          like(products.barcode, `%${input.search}%`)
        ) as any);
      }
      if (input?.categoryId) {
        conditions.push(eq(products.groupId, input.categoryId));
      }
      const list = await db.query.products.findMany({
        where: and(...conditions),
        orderBy: (p, { asc }) => [asc(p.name)],
      });
      // A template (its attributes make variants) is not picked on a document: its variants are.
      const { rows: templates } = await db.execute(sql`SELECT p.id FROM products p WHERE p.org_id = ${ctx.user.orgId} AND ${isTemplate(sql`p.id`)}`);
      const ids = new Set(templates.map((t) => Number(t.id)));
      const { hidden, mine } = await limitsFor(ctx.user);
      return list.filter((p) => !hidden.has(p.id)).map((p) => ({ ...p, isTemplate: ids.has(p.id), useLimits: mine(p.id) }));
    }),

  search: protectedProcedure
    .input(z.object({ q: z.string() }))
    .query(async ({ ctx, input }) => {
      const { hidden } = await limitsFor(ctx.user);
      const found = await db.query.products.findMany({
        where: and(
          eq(products.orgId, ctx.user.orgId),
          eq(products.isActive, true),
          or(like(products.name, `%${input.q}%`), like(products.code, `%${input.q}%`))
        ),
        limit: 20 + hidden.size,
      });
      return found.filter((product) => !hidden.has(product.id)).slice(0, 20);
    }),

  create: protectedProcedure
    .input(z.object({
      name: z.string().min(1, "يرجى إدخال اسم الصنف بالعربي."),
      name2: z.string().optional(),
      nameEn: z.string().optional(),
      sku: z.string().min(1, "يرجى إدخال كود الصنف."),
      barcode: z.string().optional(),
      barcode2: z.string().optional(),
      barcode3: z.string().optional(),
      groupId: z.number().int().positive().optional(),
      categoryId: z.number().int().positive().optional(),
      unit: z.string().optional(),
      unit2: z.string().optional(),
      unit3: z.string().optional(),
      unitsJson: z.string().optional(),
      catsJson: z.string().optional(),
      salePrice: z.string().optional(),
      salePrice2: z.string().optional(),
      salePrice3: z.string().optional(),
      salePrice4: z.string().optional(),
      salePrice5: z.string().optional(),
      wholesalePrice: z.string().optional(),
      purchasePrice: z.string().optional(),
      costPrice: z.string().optional(),
      vatRate: z.string().optional(),
      taxRate: z.string().optional(),
      taxId: z.number().int().positive().optional().nullable(),
      taxable: z.boolean().optional(),
      taxType: z.string().optional(),
      minStock: z.number().optional(),
      maxStock: z.number().optional(),
      reorderPoint: z.number().optional(),
      itemType: z.string().optional(),
      brand: z.string().optional(),
      model: z.string().optional(),
      description: z.string().optional(),
      notes: z.string().optional(),
      recordPolicy: z.enum(['flexible', 'locked', 'protected']).optional(),
      foundationKey: z.string().optional(),
      includeInFoundation: z.boolean().optional(),
      posVisible: z.boolean().optional(),
      posCategoryId: z.number().int().positive().nullable().optional(),
      posMoreCategories: z.array(z.number().int().positive()).max(50).optional(),
      negativeStock: z.boolean().nullable().optional(),
      image: pictureInput,
      more: z.record(z.string().max(40), z.union([z.string().max(1000), z.boolean()])).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const {
        name, name2, nameEn, sku,
        barcode, barcode2, barcode3,
        groupId, categoryId,
        unit, unit2, unit3, unitsJson, catsJson,
        salePrice, salePrice2, salePrice3, salePrice4, salePrice5,
        wholesalePrice, purchasePrice, costPrice,
        vatRate, taxRate, taxId, taxable, taxType,
        minStock, maxStock, reorderPoint,
        itemType, brand, model,
        description, notes,
        recordPolicy, foundationKey, includeInFoundation, posVisible, posCategoryId, posMoreCategories: moreCategories, negativeStock, image, more,
      } = input;

      validateProductRequired(name, sku);
      await assertProductCodeUnique(sku, ctx.user.orgId);
      await assertProductTaxSupported(taxId, ctx.user.orgId);
      await assertPosCategory(posCategoryId, ctx.user.orgId);
      const posMore = await posMoreCategories(moreCategories, posCategoryId, ctx.user.orgId);
      await assertBarcodeUnique(barcode, ctx.user.orgId);

      const resolvedGroupId = groupId ?? categoryId ?? undefined;
      const extraData: Record<string, any> = {};
      if (name2)                extraData.name2         = name2;
      if (barcode2)             extraData.barcode2      = barcode2;
      if (barcode3)             extraData.barcode3      = barcode3;
      if (unit2)                extraData.unit2         = unit2;
      if (unit3)                extraData.unit3         = unit3;
      if (unitsJson)            extraData.unitsJson     = unitsJson;
      if (catsJson)             extraData.catsJson      = catsJson;
      if (salePrice2)           extraData.salePrice2    = salePrice2;
      if (salePrice3)           extraData.salePrice3    = salePrice3;
      if (salePrice4)           extraData.salePrice4    = salePrice4;
      if (salePrice5)           extraData.salePrice5    = salePrice5;
      if (wholesalePrice)       extraData.wholesalePrice= wholesalePrice;
      if (maxStock != null)     extraData.maxStock      = maxStock;
      if (reorderPoint != null) extraData.reorderPoint  = reorderPoint;
      if (taxable != null)      extraData.taxable       = taxable;
      if (taxType)              extraData.taxType       = taxType;
      if (itemType)             extraData.itemType      = itemType;
      if (brand)                extraData.brand         = brand;
      if (model)                extraData.model         = model;
      Object.assign(extraData, cardExtras(more));

      const notesStr = description
        ? (Object.keys(extraData).length ? `${description}\n---\n${JSON.stringify(extraData)}` : description)
        : (Object.keys(extraData).length ? JSON.stringify(extraData) : (notes ?? undefined));

      try {
        const [p] = await db.insert(products).values({
          name:               name.trim(),
          nameEn:             nameEn?.trim() || name2?.trim() || undefined,
          code:               sku?.trim() || undefined,
          barcode:            barcode?.trim() || undefined,
          groupId:            resolvedGroupId,
          unit:               unit?.trim() || "قطعة",
          salePrice:          salePrice || "0",
          purchasePrice:      costPrice || purchasePrice || "0",
          taxRate:            vatRate || taxRate || "0",
          taxId,
          minStock:           minStock != null ? String(minStock) : "0",
          isActive:           true,
          notes:              notesStr,
          orgId:              ctx.user.orgId,
          recordPolicy:       recordPolicy ?? 'flexible',
          foundationKey:      foundationKey ?? null,
          includeInFoundation: includeInFoundation ?? false,
          posVisible, posCategoryId, posMoreCategories: posMore ?? [], negativeStock, priceTaxIncluded: more?.price1Tax === true,
          itemType:           stockTypeOf(itemType) ?? 'stock',
        }).returning();
        await savePicture(db, 'product', ctx.user.orgId, p.id, image || undefined);
        return p;
      } catch (err: any) {
        throw new Error("فشل حفظ الصنف — تحقق من البيانات المدخلة");
      }
    }),

  /** One branch's sale price, in the branch's currency; null follows the main price. */
  setBranchPrice: protectedProcedure
    .input(z.object({
      id: z.number(), warehouseId: z.number(),
      price: z.string().refine((value) => Number(value) > 0, 'السعر يجب أن يكون أكبر من صفر').nullable(),
    }))
    .mutation(async ({ ctx, input }) => {
      const branch = await db.query.warehouses.findFirst({ where: and(eq(warehouses.id, input.warehouseId), eq(warehouses.orgId, ctx.user.orgId)), columns: { id: true } });
      if (!branch) throw new TRPCError({ code: 'NOT_FOUND', message: 'الفرع غير موجود' });
      const key = String(input.warehouseId);
      await db.update(products).set({
        branchPrices: input.price === null
          ? sql`${products.branchPrices} - ${key}::text`
          : sql`${products.branchPrices} || jsonb_build_object(${key}::text, ${input.price}::text)`,
      }).where(and(eq(products.id, input.id), eq(products.orgId, ctx.user.orgId)));
      return { success: true };
    }),

  bulkImport: protectedProcedure
    .input(z.object({
      rows: z.array(z.object({
        name: z.string().min(1, "يرجى إدخال اسم الصنف بالعربي."),
        nameEn: z.string().optional(),
        sku: z.string().min(1, "يرجى إدخال كود الصنف."),
        barcode: z.string().optional(),
        unit: z.string().optional(),
        salePrice: z.string().optional(),
        purchasePrice: z.string().optional(),
        taxRate: z.string().optional(),
        /** The sale price already holds its tax. */
        taxIncluded: z.boolean().optional(),
        minStock: z.string().optional(),
        notes: z.string().optional(),
      })).min(1).max(2000),
    }))
    .mutation(async ({ ctx, input }) => {
      const seenCodes = new Set<string>();
      for (let i = 0; i < input.rows.length; i++) {
        const r = input.rows[i];
        const rowNum = i + 1;
        const code = r.sku?.trim() ?? "";
        const name = r.name?.trim() ?? "";
        if (!name) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: `الصف ${rowNum}: يرجى إدخال اسم الصنف بالعربي.` });
        }
        if (!code) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: `الصف ${rowNum}: يرجى إدخال كود الصنف.` });
        }
        if (seenCodes.has(code)) {
          throw new TRPCError({ code: 'CONFLICT', message: `الصف ${rowNum}: يوجد كود مكرر داخل ملف الاستيراد (${code}).` });
        }
        seenCodes.add(code);
        await assertProductCodeUnique(code, ctx.user.orgId);
      }

      const values = input.rows.map(r => ({
        name:          r.name.trim(),
        nameEn:        r.nameEn?.trim() || undefined,
        code:          r.sku.trim(),
        barcode:       r.barcode?.trim() || undefined,
        unit:          r.unit?.trim() || "قطعة",
        salePrice:     r.salePrice || "0",
        purchasePrice: r.purchasePrice || "0",
        taxRate:       r.taxRate || "0",
        priceTaxIncluded: r.taxIncluded === true,
        minStock:      r.minStock || "0",
        notes:         r.notes?.trim() || undefined,
        isActive:      true as const,
        orgId:         ctx.user.orgId,
      }));
      const inserted = await db.insert(products).values(values).returning({ id: products.id });
      return { count: inserted.length };
    }),

  /**
   * The card's quantities: every branch the user works in, with what is there now (live), what of it is posted, what
   * is waiting to be posted, its average cost and value, and the last confirmed count. A branch with none is listed too.
   */
  quantities: protectedProcedure.input(z.object({ id: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const { orgId } = ctx.user; const n = (value: unknown) => Number(value ?? 0);
    const product = await db.query.products.findFirst({ where: and(eq(products.id, input.id), eq(products.orgId, orgId)), columns: { id: true } });
    if (!product) throw new TRPCError({ code: 'NOT_FOUND', message: 'الصنف غير موجود' });
    const { branches } = await rightsOf(ctx.user); const noCost = await hidesCost(ctx.user);
    const { rows } = await db.execute(sql`
      SELECT w.id, w.name, COALESCE(sum(i.quantity), 0) AS live, COALESCE(sum(i.unposted_quantity), 0) AS unposted, COALESCE(max(i.avg_cost), 0) AS cost,
        (SELECT ci.actual_quantity FROM inventory_count_items ci JOIN inventory_counts c ON c.id = ci.count_id
          WHERE ci.product_id = ${input.id} AND c.org_id = ${orgId} AND c.warehouse_id = w.id AND c.status = 'confirmed' ORDER BY COALESCE(c.count_date::timestamp, c.confirmed_at) DESC, c.id DESC LIMIT 1) AS counted,
        (SELECT COALESCE(c.count_date::text, to_char(c.confirmed_at, 'YYYY-MM-DD')) FROM inventory_count_items ci JOIN inventory_counts c ON c.id = ci.count_id
          WHERE ci.product_id = ${input.id} AND c.org_id = ${orgId} AND c.warehouse_id = w.id AND c.status = 'confirmed' ORDER BY COALESCE(c.count_date::timestamp, c.confirmed_at) DESC, c.id DESC LIMIT 1) AS counted_on
      FROM warehouses w LEFT JOIN inventory i ON i.warehouse_id = w.id AND i.product_id = ${input.id} AND i.org_id = ${orgId}
      WHERE w.org_id = ${orgId} AND (w.is_active OR i.quantity <> 0) ${branches.length ? sql`AND w.id IN (${sql.join(branches.map((b) => sql`${b}`), sql`, `)})` : sql``}
      GROUP BY w.id, w.name, w.code ORDER BY w.code, w.id`);
    return {
      showCost: !noCost,
      branches: rows.map((row) => ({ id: n(row.id), name: String(row.name), live: n(row.live), posted: n(row.live) - n(row.unposted), unposted: n(row.unposted),
        cost: noCost ? null : n(row.cost), counted: row.counted == null ? null : n(row.counted), countedOn: row.counted_on ? String(row.counted_on) : null })),
    };
  }),

  /**
   * The card's costs and statistics, from the documents: the last two purchase prices and suppliers, the last order
   * price, the average cost of what is in stock, and what was bought and sold month by month over the last year.
   * Prices are per base unit after the line discount, in the document's currency with its rate. Drafts and cancelled
   * documents are left out. Whoever is not shown the cost gets no purchase prices.
   */
  history: protectedProcedure.input(z.object({ id: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const { orgId } = ctx.user; const n = (value: unknown) => Number(value ?? 0); const day = (value: unknown) => (value ? String(value) : null);
    const product = await db.query.products.findFirst({ where: and(eq(products.id, input.id), eq(products.orgId, orgId)), columns: { id: true } });
    if (!product) throw new TRPCError({ code: 'NOT_FOUND', message: 'الصنف غير موجود' });
    const noCost = await hidesCost(ctx.user);
    const bought = (type: string, limit: number) => db.execute(sql`
      SELECT i.invoice_number, to_char(i.invoice_date, 'YYYY-MM-DD') AS invoice_date, COALESCE(NULLIF(i.supplier_name, ''), sp.name) AS supplier_name, COALESCE(NULLIF(i.currency, ''), 'SAR') AS currency, COALESCE(i.base_rate, 1) AS rate,
        (it.quantity * it.unit_price - COALESCE(it.discount_amount, 0)) / NULLIF(it.quantity, 0) AS price
      FROM purchase_invoice_items it JOIN purchase_invoices i ON i.id = it.invoice_id LEFT JOIN suppliers sp ON sp.id = i.supplier_id
      WHERE it.product_id = ${input.id} AND i.org_id = ${orgId} AND i.invoice_type = ${type} AND i.status NOT IN ('draft', 'cancelled') AND it.quantity > 0
      ORDER BY i.invoice_date DESC, i.id DESC LIMIT ${limit}`);
    const price = (row: Record<string, unknown> | undefined) => (row ? { price: noCost ? null : n(row.price), currency: String(row.currency), rate: n(row.rate), date: day(row.invoice_date), number: String(row.invoice_number ?? ''), supplier: String(row.supplier_name ?? '') } : null);
    const { rows: purchases } = await bought('invoice', 2); const { rows: [order] } = await bought('order', 1);
    const { rows: [stock] } = await db.execute(sql`SELECT COALESCE(sum(quantity), 0) AS qty, COALESCE(sum(CASE WHEN quantity > 0 THEN quantity * avg_cost END) / NULLIF(sum(CASE WHEN quantity > 0 THEN quantity END), 0), max(NULLIF(avg_cost, 0))) AS avg FROM inventory WHERE org_id = ${orgId} AND product_id = ${input.id}`);
    const { rows: [sold] } = await db.execute(sql`SELECT to_char(max(i.invoice_date), 'YYYY-MM-DD') AS last FROM sales_invoice_items it JOIN sales_invoices i ON i.id = it.invoice_id WHERE it.product_id = ${input.id} AND i.org_id = ${orgId} AND i.invoice_type = 'sale' AND i.status NOT IN ('draft', 'cancelled')`);
    // The last twelve months, this one included: sold less returned, and bought less returned, in base units and in the home currency before tax.
    const { rows: months } = await db.execute(sql`
      WITH m AS (SELECT to_char(d, 'YYYY-MM') AS month FROM generate_series(date_trunc('month', now()) - interval '11 months', date_trunc('month', now()), interval '1 month') d),
      s AS (SELECT to_char(i.invoice_date, 'YYYY-MM') AS month, sum(CASE WHEN i.invoice_type = 'return' THEN -it.quantity ELSE it.quantity END) AS qty,
              sum(CASE WHEN i.invoice_type = 'return' THEN -1 ELSE 1 END * (it.quantity * it.unit_price - COALESCE(it.discount_amount, 0)) * COALESCE(i.base_rate, 1)) AS amount
            FROM sales_invoice_items it JOIN sales_invoices i ON i.id = it.invoice_id
            WHERE it.product_id = ${input.id} AND i.org_id = ${orgId} AND i.invoice_type IN ('sale', 'return') AND i.status NOT IN ('draft', 'cancelled') AND i.invoice_date >= date_trunc('month', now()) - interval '11 months' GROUP BY 1),
      p AS (SELECT to_char(i.invoice_date, 'YYYY-MM') AS month, sum(CASE WHEN i.invoice_type = 'return' THEN -it.quantity ELSE it.quantity END) AS qty,
              sum(CASE WHEN i.invoice_type = 'return' THEN -1 ELSE 1 END * (it.quantity * it.unit_price - COALESCE(it.discount_amount, 0)) * COALESCE(i.base_rate, 1)) AS amount
            FROM purchase_invoice_items it JOIN purchase_invoices i ON i.id = it.invoice_id
            WHERE it.product_id = ${input.id} AND i.org_id = ${orgId} AND i.invoice_type IN ('invoice', 'return') AND i.status NOT IN ('draft', 'cancelled') AND i.invoice_date >= date_trunc('month', now()) - interval '11 months' GROUP BY 1)
      SELECT m.month, COALESCE(s.qty, 0) AS sold, COALESCE(s.amount, 0) AS sales, COALESCE(p.qty, 0) AS bought, COALESCE(p.amount, 0) AS purchases
      FROM m LEFT JOIN s ON s.month = m.month LEFT JOIN p ON p.month = m.month ORDER BY m.month DESC`);
    return {
      showCost: !noCost,
      last: price(purchases[0]), previous: price(purchases[1]), order: price(order),
      avgCost: noCost || stock?.avg == null ? null : n(stock.avg), quantity: n(stock?.qty),
      lastSale: day(sold?.last),
      months: months.map((m) => ({ month: String(m.month), sold: n(m.sold), sales: n(m.sales), bought: n(m.bought), purchases: noCost ? null : n(m.purchases) })),
    };
  }),

  /** A saved product's picture is kept as soon as it is chosen. */
  setPicture: protectedProcedure.input(z.object({ id: z.number().int().positive(), image: z.string().max(4_000_000, 'الصورة كبيرة') })).mutation(async ({ ctx, input }) => {
    const mine = and(eq(products.id, input.id), eq(products.orgId, ctx.user.orgId));
    if (!await db.query.products.findFirst({ where: mine, columns: { id: true } })) throw new TRPCError({ code: 'NOT_FOUND', message: 'الصنف غير موجود' });
    await savePicture(db, 'product', ctx.user.orgId, input.id, input.image);
    const saved = await db.query.products.findFirst({ where: mine, columns: { pictureAt: true } });
    return { image: pictureUrl('product', input.id, saved?.pictureAt) ?? '' };
  }),

  update: protectedProcedure
    .input(z.object({
      id: z.number(),
      name: z.string().min(1, "يرجى إدخال اسم الصنف بالعربي."),
      name2: z.string().optional(),
      nameEn: z.string().optional(),
      sku: z.string().min(1, "يرجى إدخال كود الصنف."),
      barcode: z.string().optional(),
      barcode2: z.string().optional(),
      barcode3: z.string().optional(),
      groupId: z.number().optional(),
      categoryId: z.number().optional(),
      unit: z.string().optional(),
      unit2: z.string().optional(),
      unit3: z.string().optional(),
      unitsJson: z.string().optional(),
      catsJson: z.string().optional(),
      salePrice: z.string().optional(),
      salePrice2: z.string().optional(),
      salePrice3: z.string().optional(),
      salePrice4: z.string().optional(),
      salePrice5: z.string().optional(),
      wholesalePrice: z.string().optional(),
      purchasePrice: z.string().optional(),
      costPrice: z.string().optional(),
      vatRate: z.string().optional(),
      taxRate: z.string().optional(),
      taxId: z.number().int().positive().optional().nullable(),
      taxable: z.boolean().optional(),
      taxType: z.string().optional(),
      minStock: z.number().optional(),
      maxStock: z.number().optional(),
      reorderPoint: z.number().optional(),
      itemType: z.string().optional(),
      brand: z.string().optional(),
      model: z.string().optional(),
      description: z.string().optional(),
      isActive: z.boolean().optional(),
      notes: z.string().optional(),
      recordPolicy: z.enum(['flexible', 'locked', 'protected']).optional(),
      foundationKey: z.string().optional(),
      includeInFoundation: z.boolean().optional(),
      posVisible: z.boolean().optional(),
      posCategoryId: z.number().int().positive().nullable().optional(),
      posMoreCategories: z.array(z.number().int().positive()).max(50).optional(),
      negativeStock: z.boolean().nullable().optional(),
      image: pictureInput,
      more: z.record(z.string().max(40), z.union([z.string().max(1000), z.boolean()])).optional(),
    }).passthrough())
    .mutation(async ({ ctx, input }) => {
      const { id, sku, name2, nameEn, categoryId, costPrice, vatRate, taxId, taxable, taxType,
        barcode2, barcode3, unit2, unit3, unitsJson, catsJson,
        salePrice2, salePrice3, salePrice4, salePrice5,
        wholesalePrice, maxStock, reorderPoint, itemType, brand, model, description,
        recordPolicy, foundationKey, includeInFoundation,
        ...rest } = input as any;

      validateProductRequired(rest.name, sku);
      await assertProductCodeUnique(sku, ctx.user.orgId, id);
      await assertProductTaxSupported(taxId, ctx.user.orgId);
      await assertPosCategory(rest.posCategoryId, ctx.user.orgId);
      const posMore = await posMoreCategories(rest.posMoreCategories, rest.posCategoryId, ctx.user.orgId);
      await assertBarcodeUnique(rest.barcode, ctx.user.orgId, id);
      const stockType = stockTypeOf(itemType);
      if (stockType) await assertTypeMayChange(id, ctx.user.orgId, stockType);

      const extraData: Record<string, any> = {};
      if (name2 !== undefined)         extraData.name2          = name2;
      if (barcode2 !== undefined)      extraData.barcode2       = barcode2;
      if (barcode3 !== undefined)      extraData.barcode3       = barcode3;
      if (unit2 !== undefined)         extraData.unit2          = unit2;
      if (unit3 !== undefined)         extraData.unit3          = unit3;
      if (unitsJson !== undefined)     extraData.unitsJson      = unitsJson;
      if (catsJson !== undefined)      extraData.catsJson       = catsJson;
      if (salePrice2 !== undefined)    extraData.salePrice2     = salePrice2;
      if (salePrice3 !== undefined)    extraData.salePrice3     = salePrice3;
      if (salePrice4 !== undefined)    extraData.salePrice4     = salePrice4;
      if (salePrice5 !== undefined)    extraData.salePrice5     = salePrice5;
      if (wholesalePrice !== undefined)extraData.wholesalePrice = wholesalePrice;
      if (maxStock !== undefined)      extraData.maxStock       = maxStock;
      if (reorderPoint !== undefined)  extraData.reorderPoint   = reorderPoint;
      if (taxable !== undefined)       extraData.taxable        = taxable;
      if (taxType !== undefined)       extraData.taxType        = taxType;
      if (itemType !== undefined)      extraData.itemType       = itemType;
      if (brand !== undefined)         extraData.brand          = brand;
      if (model !== undefined)         extraData.model          = model;
      Object.assign(extraData, cardExtras(rest.more));

      const notesStr = description
        ? (Object.keys(extraData).length ? `${description}\n---\n${JSON.stringify(extraData)}` : description)
        : (Object.keys(extraData).length ? JSON.stringify(extraData) : rest.notes);

      const updateData: Record<string, any> = {};
      if (rest.name !== undefined)                           updateData.name          = rest.name;
      if (nameEn !== undefined || name2 !== undefined)       updateData.nameEn        = nameEn || name2;
      if (sku !== undefined || rest.code !== undefined)      updateData.code          = sku || rest.code;
      if (rest.barcode !== undefined)                        updateData.barcode       = rest.barcode;
      if (rest.groupId !== undefined || categoryId !== undefined) updateData.groupId  = rest.groupId || categoryId;
      if (rest.unit !== undefined)                           updateData.unit          = rest.unit;
      if (rest.salePrice !== undefined)                      updateData.salePrice     = rest.salePrice;
      // Whoever is not shown the cost sends back a blank one; the stored one stays.
      if ((costPrice !== undefined || rest.purchasePrice !== undefined) && !await hidesCost(ctx.user)) updateData.purchasePrice = costPrice || rest.purchasePrice;
      if (vatRate !== undefined || rest.taxRate !== undefined) updateData.taxRate     = vatRate || rest.taxRate;
      if (taxId !== undefined)                                updateData.taxId        = taxId;
      if (rest.minStock !== undefined)                       updateData.minStock      = String(rest.minStock);
      if (rest.isActive !== undefined)                       updateData.isActive      = rest.isActive;
      if (notesStr !== undefined)                            updateData.notes         = notesStr;
      if (recordPolicy !== undefined)                        updateData.recordPolicy  = recordPolicy;
      if (foundationKey !== undefined)                       updateData.foundationKey = foundationKey;
      if (includeInFoundation !== undefined)                 updateData.includeInFoundation = includeInFoundation;
      if (stockType)                                         updateData.itemType      = stockType;
      if (rest.posVisible !== undefined)                     updateData.posVisible    = rest.posVisible;
      if (rest.negativeStock !== undefined)                  updateData.negativeStock = rest.negativeStock;
      if (rest.posCategoryId !== undefined)                  updateData.posCategoryId = rest.posCategoryId;
      if (posMore !== undefined)                             updateData.posMoreCategories = posMore;
      // The card's "includes tax" on the main price is what the till and the invoices read.
      if (rest.more && Object.hasOwn(rest.more, 'price1Tax')) updateData.priceTaxIncluded = rest.more.price1Tax === true;

      await db.update(products).set(updateData as any)
        .where(and(eq(products.id, id), eq(products.orgId, ctx.user.orgId)));
      if (rest.image !== undefined && await db.query.products.findFirst({ where: and(eq(products.id, id), eq(products.orgId, ctx.user.orgId)), columns: { id: true } })) await savePicture(db, 'product', ctx.user.orgId, id, rest.image);
      return { success: true };
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      await db.update(products).set({ isActive: false } as any)
        .where(and(eq(products.id, input.id), eq(products.orgId, ctx.user.orgId)));
      return { success: true };
    }),
});

export const categoriesRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    const rows = await db.query.productGroups.findMany({
      where: eq(productGroups.orgId, ctx.user.orgId),
      orderBy: (g, { asc }) => [asc(g.name)],
    });
    return rows.map(r => ({ ...r, uuid: String(r.id), isActive: r.isActive ?? true }));
  }),

  tree: protectedProcedure.query(async ({ ctx }) => {
    const rows = await db.query.productGroups.findMany({
      where: eq(productGroups.orgId, ctx.user.orgId),
      orderBy: (g, { asc }) => [asc(g.name)],
    });
    return rows.map(r => ({ ...r, uuid: String(r.id), isActive: r.isActive ?? true }));
  }),

  create: protectedProcedure
    .input(z.object({
      name: z.string().min(1),
      parentId: z.number().optional(),
      description: z.string().optional(),
      color: z.string().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const [g] = await db.insert(productGroups).values({
        orgId: ctx.user.orgId,
        name: input.name,
        parentId: input.parentId,
        description: input.description,
        color: input.color,
      }).returning();
      return { ...g, uuid: String(g.id), isActive: g.isActive ?? true };
    }),

  update: protectedProcedure
    .input(z.object({
      id: z.number(),
      name: z.string().min(1).optional(),
      description: z.string().optional(),
      color: z.string().optional(),
      isActive: z.boolean().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const { id, ...data } = input;
      await db.update(productGroups)
        .set(data)
        .where(and(eq(productGroups.id, id), eq(productGroups.orgId, ctx.user.orgId)));
      return { success: true };
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      await db.delete(productGroups)
        .where(and(eq(productGroups.id, input.id), eq(productGroups.orgId, ctx.user.orgId)));
      return { success: true };
    }),
});

export const productGroupsRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    return db.query.productGroups.findMany({
      where: eq(productGroups.orgId, ctx.user.orgId),
      orderBy: (g, { asc }) => [asc(g.groupCode), asc(g.name)],
    });
  }),

  create: protectedProcedure
    .input(z.object({
      name: z.string().min(1),
      name2: z.string().optional(),
      groupCode: z.string().optional(),
      description: z.string().optional(),
      parentId: z.number().optional(),
      groupType: z.string().optional(),
      level: z.number().optional(),
      autoNumbering: z.boolean().optional(),
      firstNumber: z.number().optional(),
      lastNumber: z.number().optional(),
      increment: z.number().optional(),
      codeDigits: z.number().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const [g] = await db.insert(productGroups).values({ ...input, orgId: ctx.user.orgId }).returning();
      return g;
    }),

  update: protectedProcedure
    .input(z.object({
      id: z.number(),
      name: z.string().min(1).optional(),
      name2: z.string().optional(),
      groupCode: z.string().optional(),
      description: z.string().optional(),
      parentId: z.number().optional(),
      groupType: z.string().optional(),
      level: z.number().optional(),
      autoNumbering: z.boolean().optional(),
      firstNumber: z.number().optional(),
      lastNumber: z.number().optional(),
      increment: z.number().optional(),
      codeDigits: z.number().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const { id, ...data } = input;
      await db.update(productGroups).set(data as any)
        .where(and(eq(productGroups.id, id), eq(productGroups.orgId, ctx.user.orgId)));
      return { success: true };
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      await db.delete(productGroups)
        .where(and(eq(productGroups.id, input.id), eq(productGroups.orgId, ctx.user.orgId)));
      return { success: true };
    }),

  nextCode: protectedProcedure
    .input(z.object({ groupId: z.number() }))
    .query(async ({ ctx, input }) => {
      const group = await db.query.productGroups.findFirst({
        where: and(eq(productGroups.id, input.groupId), eq(productGroups.orgId, ctx.user.orgId)),
      });
      if (!group) return null;
      const prefix      = group.groupCode ?? '';
      const totalDigits = group.codeDigits ?? 5;
      const seqLen      = Math.max(1, totalDigits - prefix.length);
      const firstNum    = group.firstNumber ?? 1;
      const incr        = group.increment   ?? 1;
      const lastNum     = group.lastNumber  ?? 99999;
      const existing    = await db.select({ code: products.code })
        .from(products)
        .where(and(
          eq(products.orgId, ctx.user.orgId),
          prefix ? like(products.code, prefix + '%') : isNotNull(products.code)
        ))
        .orderBy(desc(products.code));
      let nextNum = firstNum;
      if (existing.length > 0) {
        const nums = existing
          .map(p => { const seq = (p.code ?? '').substring(prefix.length); const n = parseInt(seq, 10); return isNaN(n) ? -1 : n; })
          .filter(n => n >= 0);
        if (nums.length > 0) nextNum = Math.max(...nums) + incr;
      }
      if (nextNum > lastNum) return null;
      return prefix + String(nextNum).padStart(seqLen, '0');
    }),
});
