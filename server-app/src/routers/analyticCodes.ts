/**
 * Analytic codes (الأكواد التحليلية): what a movement is for (a project, a contract, a vehicle),
 * across accounts and cost centres. A tree, as Aswaq's: a code sits under another or at the top, its
 * level from where it sits. A code that may be used (يمكن استخدامه) goes on entry lines; one that
 * only gathers others does not. A code under which others sit, or used on lines, is never deleted.
 */
import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { and, asc, eq, sql } from 'drizzle-orm';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { analyticCodes, chartOfAccounts, costCenters } from '../schema.js';

const codeInput = z.object({
  id:           z.number().int().positive().optional(),
  code:         z.string().trim().min(1, 'أدخل مسلسل الكود التحليلي').max(30),
  name:         z.string().trim().min(1, 'أدخل اسم الكود التحليلي').max(255),
  name2:        z.string().trim().max(255).optional(),
  parentId:     z.number().int().positive().nullable().optional(),
  usable:       z.boolean().default(true),
  accountId:    z.number().int().positive().nullable().optional(),
  costCenterId: z.number().int().positive().nullable().optional(),
  notes:        z.string().max(2000).optional(),
});
const bad = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });

export const analyticCodesRouter = router({
  list: protectedProcedure.query(async ({ ctx }) =>
    db.select().from(analyticCodes)
      .where(and(eq(analyticCodes.orgId, ctx.user.orgId), eq(analyticCodes.isActive, true)))
      .orderBy(asc(analyticCodes.code))),

  /** A new code, or a change to one: its level from where it sits, and the codes under it with it. */
  save: protectedProcedure.input(codeInput).mutation(async ({ ctx, input }) => {
    const orgId = ctx.user.orgId;
    const all = await db.select().from(analyticCodes).where(and(eq(analyticCodes.orgId, orgId), eq(analyticCodes.isActive, true)));
    const code = input.code.trim();
    if (all.some(c => c.id !== input.id && c.code.trim().toLowerCase() === code.toLowerCase())) throw bad(`المسلسل ${code} مستخدم لكود تحليلي آخر`);
    const self = input.id ? all.find(c => c.id === input.id) : undefined;
    if (input.id && !self) throw new TRPCError({ code: 'NOT_FOUND', message: 'الكود التحليلي غير موجود' });
    let level = 1;
    if (input.parentId) {
      const parent = all.find(c => c.id === input.parentId);
      if (!parent) throw bad('الكود الذي يصب فيه غير موجود');
      for (let at: typeof parent | undefined = parent; at; at = at.parentId ? all.find(c => c.id === at!.parentId) : undefined)
        if (at.id === input.id) throw bad('لا يصب الكود في نفسه أو في كود تحته');
      level = parent.level + 1;
    }
    if (input.accountId) {
      const acc = await db.query.chartOfAccounts.findFirst({ where: and(eq(chartOfAccounts.id, input.accountId), eq(chartOfAccounts.orgId, orgId)) });
      if (!acc) throw bad('الحساب المختار غير موجود');
      if (acc.isParent) throw bad(`الحساب «${acc.code} - ${acc.name}» تجميعي؛ اختر حسابًا فرعيًا`);
    }
    if (input.costCenterId) {
      const cc = await db.query.costCenters.findFirst({ where: and(eq(costCenters.id, input.costCenterId), eq(costCenters.orgId, orgId), eq(costCenters.isActive, true)) });
      if (!cc) throw bad('مركز التكلفة المختار غير موجود');
      // The code fills a line's centre: a branch one, as lines take.
      if (cc.centerType !== 'branch') throw bad(`مركز التكلفة «${cc.code} - ${cc.name}» ليس فرعيًا؛ اختر مركزًا فرعيًا`);
    }
    const values = {
      code, name: input.name.trim(), name2: input.name2?.trim() || null, parentId: input.parentId ?? null, level, usable: input.usable,
      accountId: input.accountId ?? null, costCenterId: input.costCenterId ?? null, notes: input.notes?.trim() || null, updatedAt: new Date(),
    };
    return db.transaction(async tx => {
      if (!input.id) { const [row] = await tx.insert(analyticCodes).values({ ...values, orgId }).returning(); return row; }
      const [row] = await tx.update(analyticCodes).set(values).where(and(eq(analyticCodes.id, input.id), eq(analyticCodes.orgId, orgId))).returning();
      if (self!.level !== level) {
        const walk = async (parentId: number, at: number) => {
          for (const child of all.filter(x => x.parentId === parentId)) { await tx.update(analyticCodes).set({ level: at + 1 }).where(eq(analyticCodes.id, child.id)); await walk(child.id, at + 1); }
        };
        await walk(input.id, level);
      }
      return row;
    });
  }),

  /** A code goes only when no code sits under it and no entry line carries it. */
  delete: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const orgId = ctx.user.orgId;
    const row = await db.query.analyticCodes.findFirst({ where: and(eq(analyticCodes.id, input.id), eq(analyticCodes.orgId, orgId), eq(analyticCodes.isActive, true)) });
    if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'الكود التحليلي غير موجود' });
    const under = await db.select({ id: analyticCodes.id }).from(analyticCodes).where(and(eq(analyticCodes.orgId, orgId), eq(analyticCodes.parentId, input.id), eq(analyticCodes.isActive, true)));
    if (under.length) throw bad(`لا يُحذف: يصب فيه ${under.length} كود تحليلي`);
    const used = await db.execute(sql`SELECT count(*)::int AS n FROM journal_entry_lines WHERE org_id = ${orgId} AND analytic_code_id = ${input.id}`);
    const n = Number(((used as unknown as { rows?: Array<{ n: number }> }).rows ?? (used as unknown as Array<{ n: number }>))[0]?.n ?? 0);
    if (n) throw bad(`لا يُحذف: مستخدم في ${n} سطر قيد`);
    await db.update(analyticCodes).set({ isActive: false, updatedAt: new Date() }).where(and(eq(analyticCodes.id, input.id), eq(analyticCodes.orgId, orgId)));
    return { success: true };
  }),

  /**
   * The documents a code (and the codes under it) was used on, as Aswaq's card lists them:
   * the document's kind, number, date, where it came from, posted or not; and its debit and credit.
   */
  movement: protectedProcedure.input(z.object({ id: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const orgId = ctx.user.orgId;
    const all = await db.select({ id: analyticCodes.id, parentId: analyticCodes.parentId }).from(analyticCodes).where(and(eq(analyticCodes.orgId, orgId), eq(analyticCodes.isActive, true)));
    const ids = [input.id]; for (let i = 0; i < ids.length; i++) for (const c of all) if (c.parentId === ids[i]) ids.push(c.id);
    const res = await db.execute(sql`
      SELECT e.id, e.entry_number AS number, e.entry_date AS date, e.entry_type AS kind, e.source_doc_type AS source,
             e.source_doc_number AS "sourceNumber", e.status, sum(l.debit)::float AS debit, sum(l.credit)::float AS credit
      FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id
      WHERE l.org_id = ${orgId} AND l.analytic_code_id IN (${sql.join(ids.map(id => sql`${id}`), sql`, `)}) AND e.status <> 'cancelled'
      GROUP BY e.id ORDER BY e.entry_date DESC, e.id DESC LIMIT 500`);
    const rows = ((res as unknown as { rows?: unknown[] }).rows ?? (res as unknown as unknown[])) as Array<{ id: number; number: string; date: string; kind: string; source: string | null; sourceNumber: string | null; status: string; debit: number; credit: number }>;
    return { codes: ids.length, rows: rows.map(r => ({ ...r, debit: Number(r.debit), credit: Number(r.credit) })) };
  }),
});
