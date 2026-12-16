import { z } from 'zod';
import { eq, and, asc } from 'drizzle-orm';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { paymentMethods, fieldDictionary } from '../schema.js';
import { assertCanUpdate, assertCanDelete } from '../lib/foundation-framework.js';

const DEFAULT_METHODS = [
  { code: 'CASH',    nameAr: 'نقدي',                  nameEn: 'Cash',            icon: 'cash',    color: '#15803D', bgColor: '#F0FDF4', sortOrder: 1, isBuiltIn: true  },
  { code: 'CARD',    nameAr: 'بطاقة بنكية',            nameEn: 'Card',            icon: 'card',    color: '#1D4ED8', bgColor: '#EFF6FF', sortOrder: 2, isBuiltIn: true  },
  { code: 'BANK',    nameAr: 'تحويل بنكي',             nameEn: 'Bank Transfer',   icon: 'bank',    color: '#6D28D9', bgColor: '#FAF5FF', sortOrder: 3, isBuiltIn: true  },
  { code: 'ACCOUNT', nameAr: 'حساب العميل (آجل)',      nameEn: 'Customer Account', icon: 'account', color: '#B45309', bgColor: '#FFF7ED', sortOrder: 4, isBuiltIn: true  },
  { code: 'TAMARA',  nameAr: 'تمارا',                  nameEn: 'Tamara',          icon: 'tamara',  color: '#92400E', bgColor: '#FFFBEB', sortOrder: 5, isBuiltIn: false },
  { code: 'TABBY',   nameAr: 'تابي',                   nameEn: 'Tabby',           icon: 'tabby',   color: '#047857', bgColor: '#F0FDF4', sortOrder: 6, isBuiltIn: false },
  { code: 'OTHER',   nameAr: 'أخرى',                   nameEn: 'Other',           icon: 'other',   color: '#64748B', bgColor: '#F8FAFC', sortOrder: 7, isBuiltIn: false },
];

/** The default payment methods this organization lacks; how many were added. */
export async function seedPaymentMethods(orgId: number): Promise<number> {
  const existing = await db.select({ code: paymentMethods.code }).from(paymentMethods).where(eq(paymentMethods.orgId, orgId));
  const existingCodes = new Set(existing.map(r => r.code));
  let count = 0;
  for (const m of DEFAULT_METHODS) {
    if (existingCodes.has(m.code)) continue;
    await db.insert(paymentMethods).values({
      orgId, code: m.code, nameAr: m.nameAr, nameEn: m.nameEn,
      icon: m.icon, color: m.color, bgColor: m.bgColor,
      isActive: true, isVisible: true, isBuiltIn: m.isBuiltIn, sortOrder: m.sortOrder,
    });
    count++;
  }
  return count;
}

export const paymentMethodsRouter = router({

  list: protectedProcedure
    .query(async ({ ctx }) => {
      return db.select().from(paymentMethods)
        .where(eq(paymentMethods.orgId, ctx.user.orgId))
        .orderBy(asc(paymentMethods.sortOrder), asc(paymentMethods.id));
    }),

  listActive: protectedProcedure
    .query(async ({ ctx }) => {
      return db.select().from(paymentMethods)
        .where(and(
          eq(paymentMethods.orgId, ctx.user.orgId),
          eq(paymentMethods.isActive, true),
          eq(paymentMethods.isVisible, true),
        ))
        .orderBy(asc(paymentMethods.sortOrder), asc(paymentMethods.id));
    }),

  seedDefaults: protectedProcedure
    .mutation(async ({ ctx }) => ({ seeded: await seedPaymentMethods(ctx.user.orgId) })),

  create: protectedProcedure
    .input(z.object({
      code:      z.string().min(1).max(50),
      nameAr:    z.string().min(1).max(150),
      nameEn:    z.string().max(150).optional(),
      icon:      z.string().max(50).optional(),
      color:     z.string().max(20).optional(),
      bgColor:   z.string().max(20).optional(),
      accountId: z.number().int().optional().nullable(),
      isActive:  z.boolean().default(true),
      isVisible: z.boolean().default(true),
      sortOrder: z.number().int().default(0),
    }))
    .mutation(async ({ ctx, input }) => {
      const orgId = ctx.user.orgId;
      const [row] = await db.insert(paymentMethods).values({
        orgId,
        ...input,
        isBuiltIn: false,
      }).returning();
      const existing = await db.select({ id: fieldDictionary.id })
        .from(fieldDictionary)
        .where(and(eq(fieldDictionary.orgId, orgId), eq(fieldDictionary.code, input.code)))
        .limit(1);
      if (!existing.length) {
        await db.insert(fieldDictionary).values({
          orgId,
          code: input.code,
          nameAr: input.nameAr,
          nameEn: input.nameEn ?? input.nameAr,
          category: 'Payment Fields',
          fieldType: 'Amount',
          sortOrder: (input.sortOrder ?? 99) + 100,
          isSystem: false,
        });
      }
      return row;
    }),

  update: protectedProcedure
    .input(z.object({
      id:        z.number().int(),
      nameAr:    z.string().min(1).max(150).optional(),
      nameEn:    z.string().max(150).optional().nullable(),
      icon:      z.string().max(50).optional().nullable(),
      color:     z.string().max(20).optional().nullable(),
      bgColor:   z.string().max(20).optional().nullable(),
      accountId: z.number().int().optional().nullable(),
      isActive:  z.boolean().optional(),
      isVisible: z.boolean().optional(),
      sortOrder: z.number().int().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const { id, ...data } = input;
      const current = await db.query.paymentMethods.findFirst({
        where: and(eq(paymentMethods.id, id), eq(paymentMethods.orgId, ctx.user.orgId)),
      });
      if (!current) throw new Error('وسيلة الدفع غير موجودة');
      assertCanUpdate(current.recordPolicy, current.nameAr, ctx.user.role === 'superadmin');
      const [row] = await db.update(paymentMethods)
        .set({ ...data, updatedAt: new Date() })
        .where(and(eq(paymentMethods.id, id), eq(paymentMethods.orgId, ctx.user.orgId)))
        .returning();
      return row;
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.number().int() }))
    .mutation(async ({ ctx, input }) => {
      const current = await db.query.paymentMethods.findFirst({
        where: and(eq(paymentMethods.id, input.id), eq(paymentMethods.orgId, ctx.user.orgId)),
      });
      if (!current) throw new Error('وسيلة الدفع غير موجودة');
      if (current.isBuiltIn) throw new Error('لا يمكن حذف وسيلة الدفع المدمجة — يمكنك إخفاؤها فقط');
      assertCanDelete(current.recordPolicy, current.nameAr, ctx.user.role === 'superadmin');
      await db.update(paymentMethods)
        .set({ isActive: false, isVisible: false, updatedAt: new Date() })
        .where(and(eq(paymentMethods.id, input.id), eq(paymentMethods.orgId, ctx.user.orgId)));
      return { success: true };
    }),

  reorder: protectedProcedure
    .input(z.object({ ids: z.array(z.number().int()) }))
    .mutation(async ({ ctx, input }) => {
      for (let i = 0; i < input.ids.length; i++) {
        await db.update(paymentMethods)
          .set({ sortOrder: i + 1, updatedAt: new Date() })
          .where(and(eq(paymentMethods.id, input.ids[i]), eq(paymentMethods.orgId, ctx.user.orgId)));
      }
      return { success: true };
    }),
});
