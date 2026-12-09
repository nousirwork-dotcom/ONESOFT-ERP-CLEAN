import { z } from 'zod';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { customers } from '../schema.js';
import { eq, and, sql } from 'drizzle-orm';
import { openOwnAccount, ownSettings, renameOwnAccount } from '../services/ownAccounts.js';
import type { DbClient } from '../services/PostingEngine.js';

async function assertGroup(orgId: number, groupId: number | null | undefined) {
  if (!groupId) return;
  const { rows } = await db.execute(sql`SELECT 1 FROM customer_groups WHERE id = ${groupId} AND org_id = ${orgId}`);
  if (!rows.length) throw new Error('مجموعة العملاء غير موجودة');
}

export const customersRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    return db.query.customers.findMany({
      where: and(eq(customers.orgId, ctx.user.orgId), eq(customers.isActive, true)),
      orderBy: (c, { asc }) => [asc(c.name)],
    });
  }),
  create: protectedProcedure
    .input(z.object({
      code: z.string().optional(),
      name: z.string().min(1),
      phone: z.string().optional(),
      email: z.string().optional(),
      address: z.string().optional(),
      taxNumber: z.string().optional(),
      customerType: z.enum(['individual', 'organization']).optional(),
      registrationNumber: z.string().optional(),
      shortAddress: z.string().optional(),
      buildingNumber: z.string().optional(),
      additionalNumber: z.string().optional(),
      postalCode: z.string().optional(),
      city: z.string().optional(),
      creditLimit: z.string().optional(),
      priceLevel: z.number().int().min(1).max(5).optional(),
      maxDiscountPct: z.string().optional(),
      groupId: z.number().int().positive().nullable().optional(),
      canSellOnCredit: z.boolean().optional(),
      whatsappPhone: z.string().optional(),
      telegramId: z.string().optional(),
      defaultSendMethod: z.enum(['whatsapp', 'telegram', 'email']).optional(),
      dealStartDate: z.string().optional().nullable(),
      dealEndDate:   z.string().optional().nullable(),
      recordPolicy: z.enum(['flexible', 'locked', 'protected']).optional(),
      foundationKey: z.string().optional(),
      includeInFoundation: z.boolean().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const { dealStartDate, dealEndDate, ...rest } = input;
      await assertGroup(ctx.user.orgId, rest.groupId);
      return db.transaction(async (tx) => {
      const [c] = await tx.insert(customers).values({
        ...rest,
        customerType: rest.customerType ?? 'individual',
        priceLevel: rest.priceLevel ?? 1,
        maxDiscountPct: rest.maxDiscountPct ?? '0',
        canSellOnCredit: rest.canSellOnCredit ?? true,
        dealStartDate: dealStartDate ? new Date(dealStartDate) : null,
        dealEndDate:   dealEndDate   ? new Date(dealEndDate)   : null,
        orgId: ctx.user.orgId,
        isActive: true,
      }).returning();
      const client = tx as unknown as DbClient;
      const opened = (await ownSettings(client, ctx.user.orgId)).openOnSave ? await openOwnAccount(client, ctx.user.orgId, 'customer', c.id) : null;
      return { ...c, accountId: opened?.accountId ?? null };
      });
    }),
  update: protectedProcedure
    .input(z.object({
      id: z.number(),
      code: z.string().optional(),
      name: z.string().min(1).optional(),
      phone: z.string().optional(),
      email: z.string().optional(),
      address: z.string().optional(),
      taxNumber: z.string().optional(),
      customerType: z.enum(['individual', 'organization']).optional(),
      registrationNumber: z.string().optional(),
      shortAddress: z.string().optional(),
      buildingNumber: z.string().optional(),
      additionalNumber: z.string().optional(),
      postalCode: z.string().optional(),
      city: z.string().optional(),
      creditLimit: z.string().optional(),
      priceLevel: z.number().int().min(1).max(5).optional(),
      maxDiscountPct: z.string().optional(),
      groupId: z.number().int().positive().nullable().optional(),
      canSellOnCredit: z.boolean().optional(),
      whatsappPhone: z.string().optional(),
      telegramId: z.string().optional(),
      defaultSendMethod: z.enum(['whatsapp', 'telegram', 'email']).optional().nullable(),
      dealStartDate: z.string().optional().nullable(),
      dealEndDate:   z.string().optional().nullable(),
      recordPolicy: z.enum(['flexible', 'locked', 'protected']).optional(),
      foundationKey: z.string().optional(),
      includeInFoundation: z.boolean().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const { id, dealStartDate, dealEndDate, ...rest } = input;
      await assertGroup(ctx.user.orgId, rest.groupId);
      return db.transaction(async (tx) => {
      const [was] = (await tx.execute(sql`SELECT name FROM customers WHERE id = ${id} AND org_id = ${ctx.user.orgId} FOR UPDATE`)).rows as Array<{ name: string }>;
      await tx.update(customers).set({
        ...rest,
        dealStartDate: dealStartDate !== undefined ? (dealStartDate ? new Date(dealStartDate) : null) : undefined,
        dealEndDate:   dealEndDate   !== undefined ? (dealEndDate   ? new Date(dealEndDate)   : null) : undefined,
      }).where(and(eq(customers.id, id), eq(customers.orgId, ctx.user.orgId)));
      if (was && rest.name) await renameOwnAccount(tx as unknown as DbClient, ctx.user.orgId, 'customer', id, was.name, rest.name);
      return { success: true };
      });
    }),
  delete: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      await db.update(customers)
        .set({ isActive: false })
        .where(and(eq(customers.id, input.id), eq(customers.orgId, ctx.user.orgId)));
      return { success: true };
    }),
});
