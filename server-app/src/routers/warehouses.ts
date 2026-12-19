import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { inBranches } from '../lib/permissions.js';
import { warehouses, warehouseAccountLinks, chartOfAccounts } from '../schema.js';
import { eq, and, asc, sql } from 'drizzle-orm';
import { assertCanUpdate, assertCanDelete } from '../lib/foundation-framework.js';
import { checkWarehouseDeletion, recordWarehouseTombstone } from '../lib/delete-validation.js';
import { proposeBranchBooks, createBranchBooks } from '../lib/branchBooks.js';

const chosenBook = z.object({ sourceId: z.number().int().positive(), name: z.string().max(150), code: z.string().max(30), prefix: z.string().max(20), firstNumber: z.number().int().min(1).max(999_999_999), numDigits: z.number().int().min(1).max(12) });

export const warehousesRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    return inBranches(ctx.user, await db.query.warehouses.findMany({
      where: and(eq(warehouses.orgId, ctx.user.orgId), eq(warehouses.isActive, true)),
      orderBy: (w, { asc }) => [asc(w.name)],
    }), (w) => w.id);
  }),

  /** Where goods may be sold with none in stock: by branch, and products that differ from it. */
  stockRule: protectedProcedure.query(async ({ ctx }) => {
    const { rows: branches } = await db.execute(sql`SELECT id, name, allow_negative_stock AS allowed FROM warehouses WHERE org_id = ${ctx.user.orgId} AND is_active ORDER BY name`); const { rows: products } = await db.execute(sql`SELECT id, code, name, negative_stock AS own FROM products WHERE org_id = ${ctx.user.orgId} AND is_active AND item_type = 'stock' ORDER BY name`);
    return { branches: branches.map((b) => ({ id: Number(b.id), name: String(b.name), allowed: Boolean(b.allowed) })), products: products.map((p) => ({ id: Number(p.id), name: [p.code, p.name].filter(Boolean).join(' '), own: p.own as boolean | null })) };
  }),
  saveStockRule: protectedProcedure.input(z.object({ branches: z.array(z.number().int().positive()).max(1000), allowed: z.array(z.number().int().positive()).max(50_000), refused: z.array(z.number().int().positive()).max(50_000) })).mutation(async ({ ctx, input }) => {
    if (input.allowed.some((id) => input.refused.includes(id))) throw new TRPCError({ code: 'BAD_REQUEST', message: 'يوجد صنف في قائمتي المسموح والممنوع معًا' }); const { orgId } = ctx.user; const list = (ids: number[]) => sql`(SELECT value::int FROM jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))`;
    await db.transaction(async (tx) => {
      await tx.execute(sql`UPDATE warehouses SET allow_negative_stock = id IN ${list(input.branches)} WHERE org_id = ${orgId} AND is_active AND allow_negative_stock <> (id IN ${list(input.branches)})`);
      await tx.execute(sql`UPDATE products p SET negative_stock = r.own FROM (SELECT id, CASE WHEN id IN ${list(input.allowed)} THEN true WHEN id IN ${list(input.refused)} THEN false END AS own FROM products WHERE org_id = ${orgId} AND is_active) r WHERE p.id = r.id AND p.negative_stock IS DISTINCT FROM r.own`);
    }); return { success: true };
  }),

  create: protectedProcedure
    .input(z.object({
      name:               z.string().min(1),
      code:               z.string().optional(),
      branchId:           z.number().optional(),
      name2:              z.string().optional(),
      fullName1:          z.string().optional(),
      fullName2:          z.string().optional(),
      description:        z.string().optional(),
      invAccountId:       z.number().optional(),
      cogsAccount1Id:     z.number().optional(),
      cogsAccount2Id:     z.number().optional(),
      cashAccountId:      z.number().optional(),
      bankAccountId:      z.number().optional(),
      salesAccount1Id:    z.number().optional(),
      allowedUserId:      z.number().optional(),
      allowedUserGroup:   z.string().optional(),
      /** «استلام التحويلات بموافقة» (0185). */
      receiveApproval:    z.boolean().optional(),
      copyFromWarehouseId:z.number().optional(),
      /** «فتح دفاتر الفرع»: the books chosen on the screen, copied from copyFromWarehouseId's. */
      books:              z.array(chosenBook).max(300).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const { description, books, ...rest } = input;
      if (books?.length && !rest.copyFromWarehouseId) throw new TRPCError({ code: 'BAD_REQUEST', message: 'اختر الفرع الذي تُنسخ منه الدفاتر' });
      // The branch and its books together: a book that cannot be saved leaves no branch without its books.
      return db.transaction(async (tx) => {
        const [w] = await tx.insert(warehouses).values({ ...rest, address: description, orgId: ctx.user.orgId, isActive: true }).returning();
        if (books?.length) {
          try { await createBranchBooks(tx, ctx.user.orgId, rest.copyFromWarehouseId!, w.id, books); }
          catch (error) { throw new TRPCError({ code: 'BAD_REQUEST', message: (error as Error).message }); }
        }
        return w;
      });
    }),

  /** «فتح دفاتر الفرع»: the books a new branch would get from another, to show and change before saving. */
  proposeBooks: protectedProcedure
    .input(z.object({ fromWarehouseId: z.number().int().positive(), code: z.string().max(30), name: z.string().max(150) }))
    .query(async ({ ctx, input }) => {
      try { return await proposeBranchBooks(db, ctx.user.orgId, input.fromWarehouseId, input.code, input.name); }
      catch (error) { throw new TRPCError({ code: 'BAD_REQUEST', message: (error as Error).message }); }
    }),

  update: protectedProcedure
    .input(z.object({
      id:                 z.number(),
      name:               z.string().optional(),
      code:               z.string().optional(),
      branchId:           z.number().optional(),
      name2:              z.string().optional(),
      fullName1:          z.string().optional(),
      fullName2:          z.string().optional(),
      description:        z.string().optional(),
      invAccountId:       z.number().optional(),
      cogsAccount1Id:     z.number().optional(),
      cogsAccount2Id:     z.number().optional(),
      cashAccountId:      z.number().optional(),
      bankAccountId:      z.number().optional(),
      salesAccount1Id:    z.number().optional(),
      allowedUserId:      z.number().optional(),
      allowedUserGroup:   z.string().optional(),
      /** «استلام التحويلات بموافقة» (0185). */
      receiveApproval:    z.boolean().optional(),
      copyFromWarehouseId:z.number().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const { id, description, ...rest } = input;
      const current = await db.query.warehouses.findFirst({
        where: and(eq(warehouses.id, id), eq(warehouses.orgId, ctx.user.orgId)),
      });
      if (!current) throw new TRPCError({ code: 'NOT_FOUND', message: 'المخزن غير موجود' });
      assertCanUpdate(current.recordPolicy, current.name, ctx.user.role === 'superadmin');
      await db.update(warehouses).set({ ...rest, address: description } as any)
        .where(and(eq(warehouses.id, id), eq(warehouses.orgId, ctx.user.orgId)));
      return { success: true };
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const current = await db.query.warehouses.findFirst({
        where: and(eq(warehouses.id, input.id), eq(warehouses.orgId, ctx.user.orgId)),
      });
      if (!current) throw new TRPCError({ code: 'NOT_FOUND', message: 'المخزن غير موجود' });
      assertCanDelete(current.recordPolicy, current.name, ctx.user.role === 'superadmin');

      const check = await checkWarehouseDeletion(input.id, ctx.user.orgId);

      // حالة 1: هناك حركات فعلية → امنع الحذف، اعرض التفاصيل
      if (check.hasMovements) {
        const details = check.movements.map(m => `${m.label}: ${m.count}`).join('، ');
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `لا يمكن حذف المخزن "${current.name}" لوجود حركات مرتبطة به:\n${details}\n\nيمكنك تعطيل المخزن بدلاً من حذفه.`,
        });
      }

      // حالة 2: هناك روابط فقط → اسمح بعد تأكيد المستخدم
      if (check.hasLinksOnly) {
        const details = check.links.map(l => `${l.label}: ${l.count}`).join('، ');
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: `المخزن "${current.name}" مرتبط بـ:\n${details}\n\nيجب نقل هذه الارتباطات إلى مخزن آخر قبل الحذف.`,
        });
      }

      // حالة 3: لا شيء → احذف وسجّل Tombstone
      await db.update(warehouses).set({ isActive: false } as any)
        .where(and(eq(warehouses.id, input.id), eq(warehouses.orgId, ctx.user.orgId)));

      // سجّل Tombstone للدفاتر التأسيسية
      if (current.foundationKey && current.includeInFoundation) {
        await recordWarehouseTombstone(input.id, ctx.user.orgId, ctx.user.id);
      }

      return { success: true };
    }),

  accountLinks: router({
    list: protectedProcedure
      .input(z.object({ warehouseId: z.number() }))
      .query(async ({ input }) => {
        return db.select().from(warehouseAccountLinks)
          .where(eq(warehouseAccountLinks.warehouseId, input.warehouseId))
          .orderBy(warehouseAccountLinks.sortOrder);
      }),

    listAll: protectedProcedure.query(async ({ ctx }) => {
      return db
        .select({
          id:            warehouseAccountLinks.id,
          warehouseId:   warehouseAccountLinks.warehouseId,
          label:         warehouseAccountLinks.label,
          accountId:     warehouseAccountLinks.accountId,
          sortOrder:     warehouseAccountLinks.sortOrder,
          accountCode:   chartOfAccounts.code,
          accountName:   chartOfAccounts.name,
          warehouseName: warehouses.name,
        })
        .from(warehouseAccountLinks)
        .innerJoin(warehouses, and(
          eq(warehouses.id, warehouseAccountLinks.warehouseId),
          eq(warehouses.orgId, ctx.user.orgId),
        ))
        .leftJoin(chartOfAccounts, eq(chartOfAccounts.id, warehouseAccountLinks.accountId))
        .orderBy(warehouses.name, warehouseAccountLinks.sortOrder);
    }),

    save: protectedProcedure
      .input(z.object({
        warehouseId: z.number(),
        links: z.array(z.object({
          id:        z.number().optional(),
          label:     z.string().min(1),
          accountId: z.number().nullable().optional(),
          sortOrder: z.number().default(0),
        })),
      }))
      .mutation(async ({ input }) => {
        await db.delete(warehouseAccountLinks).where(eq(warehouseAccountLinks.warehouseId, input.warehouseId));
        if (input.links.length > 0) {
          await db.insert(warehouseAccountLinks).values(
            input.links.map((l, i) => ({
              warehouseId: input.warehouseId,
              label:       l.label,
              accountId:   l.accountId ?? null,
              sortOrder:   i,
            }))
          );
        }
        return { success: true };
      }),
  }),
});
