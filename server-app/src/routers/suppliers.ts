import { z } from 'zod';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { suppliers } from '../schema.js';
import { eq, and, desc, sql } from 'drizzle-orm';
import { openOwnAccount, ownSettings, renameOwnAccount } from '../services/ownAccounts.js';
import { assertPartyParent, editedPartyCode, partyBook, partyCode } from '../services/partyBooks.js';
import type { DbClient } from '../services/PostingEngine.js';

export const suppliersRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    return db.query.suppliers.findMany({
      where: and(eq(suppliers.orgId, ctx.user.orgId), eq(suppliers.isActive, true)),
      orderBy: (s, { asc }) => [asc(s.name)],
    });
  }),
  create: protectedProcedure
    .input(z.object({
      code: z.string().optional(),
      name: z.string().min(1),
      supplierType: z.enum(["individual", "organization"]).default("individual"),
      phone: z.string().optional(),
      email: z.string().optional(),
      address: z.string().optional(),
      taxNumber: z.string().optional(),
       registrationNumber: z.string().optional(),
       recordPolicy: z.enum(["strict", "flexible", "foundation"]).optional(),
       foundationKey: z.string().optional(),
       includeInFoundation: z.boolean().optional(),
      /** The suppliers' book it is added from; empty: the branch's (warehouseId), else the only one. */
      journalId: z.number().int().positive().nullable().optional(),
      warehouseId: z.number().int().positive().nullable().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const latest = await db.query.suppliers.findFirst({
        where: eq(suppliers.orgId, ctx.user.orgId),
        orderBy: [desc(suppliers.id)],
        columns: { code: true },
      });
      const nextNumber = (Number(latest?.code?.match(/(\d+)$/)?.[1] ?? 0) || 0) + 1;
      return db.transaction(async (tx) => {
      const client = tx as unknown as DbClient;
      const book = await partyBook(client, ctx.user, 'supplier', input.journalId, input.warehouseId);
      if (book) assertPartyParent('supplier', book);
      const [supplier] = await tx.insert(suppliers).values({
        orgId: ctx.user.orgId,
        // Without any suppliers' book, the old serial stands in for it.
        code: await partyCode(client, ctx.user.orgId, 'supplier', book, input.code?.trim() || `SU-${String(nextNumber).padStart(3, '0')}`),
        journalId: book?.id ?? null,
        name: input.name.trim(),
        supplierType: input.supplierType,
        phone: input.phone?.trim() || undefined,
        email: input.email?.trim() || undefined,
        address: input.address?.trim() || undefined,
        taxNumber: input.taxNumber?.trim() || undefined,
         registrationNumber: input.registrationNumber?.trim() || undefined,
         recordPolicy: input.recordPolicy,
         foundationKey: input.foundationKey?.trim() || undefined,
         includeInFoundation: input.includeInFoundation,
        isActive: true,
      }).returning();
      const opened = book || (await ownSettings(client, ctx.user.orgId)).openOnSave ? await openOwnAccount(client, ctx.user.orgId, 'supplier', supplier.id, !!book) : null;
      return { ...supplier, accountId: opened?.accountId ?? null };
      });
    }),
  update: protectedProcedure
    .input(z.object({
      id: z.number(),
      code: z.string().optional(),
      name: z.string().min(1),
      supplierType: z.enum(["individual", "organization"]).default("individual"),
      phone: z.string().optional(),
      email: z.string().optional(),
      address: z.string().optional(),
      taxNumber: z.string().optional(),
      registrationNumber: z.string().optional(),
      recordPolicy: z.enum(["strict", "flexible", "foundation"]).optional(),
      foundationKey: z.string().optional(),
      includeInFoundation: z.boolean().optional(),
      /** The book a supplier saved without a code takes it from. */
      journalId: z.number().int().positive().nullable().optional(),
    }))
    .mutation(async ({ ctx, input }) => db.transaction(async (tx) => {
      const [was] = (await tx.execute(sql`SELECT name, code, journal_id FROM suppliers WHERE id = ${input.id} AND org_id = ${ctx.user.orgId} FOR UPDATE`)).rows as Array<{ name: string; code: string | null; journal_id: number | null }>;
      if (!was) throw new Error("المورد غير موجود");
      const given = await editedPartyCode(tx as unknown as DbClient, ctx.user, 'supplier', { id: input.id, code: was.code, journalId: was.journal_id }, input.code, input.journalId);
      const [supplier] = await tx.update(suppliers)
        .set({
          ...given,
          name: input.name.trim(),
          supplierType: input.supplierType,
          phone: input.phone?.trim() || undefined,
          email: input.email?.trim() || undefined,
          address: input.address?.trim() || undefined,
          taxNumber: input.taxNumber?.trim() || undefined,
          registrationNumber: input.registrationNumber?.trim() || undefined,
          recordPolicy: input.recordPolicy,
          foundationKey: input.foundationKey?.trim() || undefined,
          includeInFoundation: input.includeInFoundation,
        })
        .where(and(eq(suppliers.id, input.id), eq(suppliers.orgId, ctx.user.orgId)))
        .returning();
      if (!supplier) throw new Error("المورد غير موجود");
      await renameOwnAccount(tx as unknown as DbClient, ctx.user.orgId, 'supplier', supplier.id, was?.name ?? '', supplier.name);
      return supplier;
    })),
  delete: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const [supplier] = await db.update(suppliers)
        .set({ isActive: false })
        .where(and(eq(suppliers.id, input.id), eq(suppliers.orgId, ctx.user.orgId)))
        .returning({ id: suppliers.id });
      if (!supplier) throw new Error("المورد غير موجود");
      return supplier;
    }),
});
