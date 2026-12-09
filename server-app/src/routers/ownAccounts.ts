import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { router, protectedProcedure, adminProcedure } from '../trpc.js';
import { db } from '../db.js';
import type { DbClient } from '../services/PostingEngine.js';
import { accountOwners, openOwnAccount, ownSettings, saveOwnSettings, type OwnSettings } from '../services/ownAccounts.js';

const id = z.number().int().positive();
const client = db as unknown as DbClient;

/** «حسابات الملفات»: each customer, supplier and employee with an account of its own in the chart. */
export const ownAccountsRouter = router({
  settings: protectedProcedure.query(({ ctx }) => ownSettings(client, ctx.user.orgId)),
  saveSettings: adminProcedure.input(z.object({ customerParent: id.nullable(), supplierParent: id.nullable(), employeeParent: id.nullable(), digits: z.number().int().min(2).max(8), openOnSave: z.boolean() }))
    .mutation(({ ctx, input }) => db.transaction((tx) => saveOwnSettings(tx as unknown as DbClient, ctx.user.orgId, input as OwnSettings))),
  open: protectedProcedure.input(z.object({ kind: z.enum(['customer', 'supplier', 'employee', 'asset']), id }))
    .mutation(({ ctx, input }) => db.transaction(async (tx) => (await openOwnAccount(tx as unknown as DbClient, ctx.user.orgId, input.kind, input.id, true))!)),
  /** The files saved before their kind had a parent: each opens its account now, in the order of their codes. */
  openAll: adminProcedure.input(z.object({ kind: z.enum(['customer', 'supplier', 'employee', 'asset']) })).mutation(({ ctx, input }) => db.transaction(async (tx) => {
    const c = tx as unknown as DbClient; const table = sql.raw(input.kind === 'customer' ? 'customers' : input.kind === 'supplier' ? 'suppliers' : input.kind === 'asset' ? 'fixed_assets' : 'employees');
    const waiting = (await c.execute(sql`SELECT id FROM ${table} WHERE org_id = ${ctx.user.orgId} AND ${input.kind === 'asset' ? sql`status = 'active'` : sql`account_id IS NULL AND ${input.kind === 'employee' ? sql`status = 'active'` : sql`is_active`}`} ORDER BY code, id`)).rows as Array<{ id: number }>;
    let opened = 0; let skipped = 0; for (const p of waiting) { const r = await openOwnAccount(c, ctx.user.orgId, input.kind, Number(p.id), input.kind !== 'asset'); if (r?.created) opened++; else if (!r) skipped++; }
    return { opened, skipped };
  })),
  /** Every account that belongs to a party, with the party: what the account search shows and finds by. */
  owners: protectedProcedure.query(({ ctx }) => accountOwners(client, ctx.user.orgId)),
});
