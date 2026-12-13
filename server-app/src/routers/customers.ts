import { z } from 'zod';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { customers } from '../schema.js';
import { eq, and, sql } from 'drizzle-orm';
import { openOwnAccount, ownSettings, renameOwnAccount } from '../services/ownAccounts.js';
import { assertPartyParent, editedPartyCode, partyBook, partyCode } from '../services/partyBooks.js';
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
      /** The customers' book it is added from; empty: the branch's (warehouseId), else the only one. */
      journalId: z.number().int().positive().nullable().optional(),
      warehouseId: z.number().int().positive().nullable().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const { dealStartDate, dealEndDate, journalId, warehouseId, ...rest } = input;
      await assertGroup(ctx.user.orgId, rest.groupId);
      return db.transaction(async (tx) => {
      const client = tx as unknown as DbClient;
      const book = await partyBook(client, ctx.user, 'customer', journalId, warehouseId);
      if (book) assertPartyParent('customer', book);
      const code = await partyCode(client, ctx.user.orgId, 'customer', book, rest.code);
      const [c] = await tx.insert(customers).values({
        ...rest,
        code,
        journalId: book?.id ?? null,
        customerType: rest.customerType ?? 'individual',
        priceLevel: rest.priceLevel ?? 1,
        maxDiscountPct: rest.maxDiscountPct ?? '0',
        canSellOnCredit: rest.canSellOnCredit ?? true,
        dealStartDate: dealStartDate ? new Date(dealStartDate) : null,
        dealEndDate:   dealEndDate   ? new Date(dealEndDate)   : null,
        orgId: ctx.user.orgId,
        isActive: true,
      }).returning();
      // From a book: always its own account, under the book's. Without one: as the old settings say.
      const opened = book || (await ownSettings(client, ctx.user.orgId)).openOnSave ? await openOwnAccount(client, ctx.user.orgId, 'customer', c.id, !!book) : null;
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
      /** The book a customer saved without a code takes it from. */
      journalId: z.number().int().positive().nullable().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const { id, dealStartDate, dealEndDate, journalId, ...rest } = input;
      await assertGroup(ctx.user.orgId, rest.groupId);
      return db.transaction(async (tx) => {
      const [was] = (await tx.execute(sql`SELECT name, code, journal_id FROM customers WHERE id = ${id} AND org_id = ${ctx.user.orgId} FOR UPDATE`)).rows as Array<{ name: string; code: string | null; journal_id: number | null }>;
      if (!was) throw new Error('العميل غير موجود');
      const given = await editedPartyCode(tx as unknown as DbClient, ctx.user, 'customer', { id, code: was.code, journalId: was.journal_id }, rest.code, journalId);
      await tx.update(customers).set({
        ...rest,
        ...given,
        dealStartDate: dealStartDate !== undefined ? (dealStartDate ? new Date(dealStartDate) : null) : undefined,
        dealEndDate:   dealEndDate   !== undefined ? (dealEndDate   ? new Date(dealEndDate)   : null) : undefined,
      }).where(and(eq(customers.id, id), eq(customers.orgId, ctx.user.orgId)));
      if (rest.name) await renameOwnAccount(tx as unknown as DbClient, ctx.user.orgId, 'customer', id, was.name, rest.name);
      return { success: true, ...given };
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
