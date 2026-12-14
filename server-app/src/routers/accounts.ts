import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { BASE_CHART } from '../base-chart.js';
import { buildChart } from '../../../client-app/src/shared/lib/chartOfAccounts.js';
import { runBackup } from '../services/backups.js';
import { accountUsage, chartPlan, deleteAccount, replaceChart } from '../services/replaceChart.js';
import { chartOfAccounts, costCenters, journalEntryLines } from '../schema.js';
import { eq, and, asc, isNull, sql } from 'drizzle-orm';

// ─── ثوابت أنواع السجلات ──────────────────────────────────────────────────────
const RECORD_TYPE_LABELS: Record<string, string> = {
  system_protected: 'نظامي محمي',
  system_editable:  'نظامي قابل للتعديل',
  system_flexible:  'نظامي مرن',
  user:             'سجل مستخدم',
};

/** Letters, digits, dots and dashes: 110101, 110301-0001. */
const accountCode = z.string().trim().min(1).max(50).regex(/^[\p{L}\p{N}][\p{L}\p{N}.\-]*$/u, 'كود الحساب حروف وأرقام فقط، ويقبل النقطة والشرطة');
const amountText = z.string().regex(/^(\d+(\.\d{1,4})?)?$/, 'المبلغ غير صحيح');

/** The program's own chart, none at all, or a list of codes and names. */
const newChart = z.union([z.literal('base'), z.literal('empty'), z.array(z.object({
  code: z.string().max(100), name: z.string().max(500), nameEn: z.string().max(500).optional(), isGroup: z.boolean().optional(),
  type: z.enum(['assets', 'liabilities', 'equity', 'revenue', 'expenses']).optional(), nature: z.enum(['debit', 'credit']).optional(),
})).min(1, 'الدليل الجديد بلا حسابات').max(20_000)]);
function chartOf(chart: z.infer<typeof newChart>) {
  if (chart === 'base') return BASE_CHART;
  if (chart === 'empty') return [];
  try { return buildChart(chart); } catch (error) { throw new TRPCError({ code: 'BAD_REQUEST', message: (error as Error).message }); }
}

/** The five roots keep their codes and places: every type of account is known by its root. Their names are free. */
function assertCanEdit(recordType: string, name: string, changed: Record<string, unknown>): void {
  if (recordType === 'system_protected' && ['code', 'parentId', 'isParent', 'nature', 'allowPosting'].some((key) => key in changed)) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: `الحساب «${name}» حساب رئيسي محمي: يتغيّر اسمه وملاحظاته فقط` });
  }
}

export const accountsRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    return db.query.chartOfAccounts.findMany({
      where: and(eq(chartOfAccounts.orgId, ctx.user.orgId), eq(chartOfAccounts.isActive, true)),
      orderBy: (a, { asc }) => [asc(a.code)],
    });
  }),

  children: protectedProcedure
    .input(z.object({ parentId: z.number().int().nullable() }))
    .query(async ({ ctx, input }) => {
      const parentCond = input.parentId === null
        ? isNull(chartOfAccounts.parentId)
        : eq(chartOfAccounts.parentId, input.parentId);
      return db
        .select({
          id:           chartOfAccounts.id,
          code:         chartOfAccounts.code,
          name:         chartOfAccounts.name,
          accountType:  chartOfAccounts.accountType,
          nature:       chartOfAccounts.nature,
          level:        chartOfAccounts.level,
          isParent:     chartOfAccounts.isParent,
          allowPosting: chartOfAccounts.allowPosting,
          parentId:     chartOfAccounts.parentId,
          recordType:   chartOfAccounts.recordType,
          systemKey:    chartOfAccounts.systemKey,
        })
        .from(chartOfAccounts)
        .where(and(
          eq(chartOfAccounts.orgId, ctx.user.orgId),
          eq(chartOfAccounts.isActive, true),
          parentCond,
        ))
        .orderBy(asc(chartOfAccounts.code));
    }),

  create: protectedProcedure
    .input(z.object({
      code:           accountCode,
      name:           z.string().trim().min(1).max(500),
      nameEn:         z.string().optional(),
      accountType:    z.string().default('assets'),
      nature:         z.string().default('debit'),
      level:          z.number().int().min(1).max(10).default(1),
      parentId:       z.number().int().optional(),
      isParent:       z.boolean().default(false),
      allowPosting:   z.boolean().default(true),
      costCenterType: z.enum(['not_allowed', 'optional', 'mandatory']).default('not_allowed'),
      isActive:       z.boolean().default(true),
      notes:          z.string().optional(),
      openingBalance: amountText.optional(),
      openingBalanceType: z.enum(['debit', 'credit']).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const exists = await db.select({ id: chartOfAccounts.id }).from(chartOfAccounts)
        .where(and(eq(chartOfAccounts.orgId, ctx.user.orgId), eq(chartOfAccounts.code, input.code), eq(chartOfAccounts.isActive, true)))
        .limit(1);
      if (exists.length > 0) throw new TRPCError({ code: 'BAD_REQUEST', message: `كود الحساب "${input.code}" موجود بالفعل` });
      let under: { level: number; accountType: string } | null = null;
      if (input.parentId) {
        const parent = await db.select({ id: chartOfAccounts.id, isParent: chartOfAccounts.isParent, level: chartOfAccounts.level, accountType: chartOfAccounts.accountType }).from(chartOfAccounts)
          .where(and(eq(chartOfAccounts.id, input.parentId), eq(chartOfAccounts.orgId, ctx.user.orgId)))
          .limit(1);
        if (!parent.length) throw new TRPCError({ code: 'BAD_REQUEST', message: 'الحساب الأب غير موجود' });
        if (!parent[0].isParent) throw new TRPCError({ code: 'BAD_REQUEST', message: 'لا يمكن إضافة حساب تحت حساب فرعي — الحساب الفرعي لا يقبل حسابات تحته' });
        under = parent[0];
      }
      const insertData: Record<string, unknown> = {
        orgId: ctx.user.orgId,
        code: input.code, name: input.name,
        // Its type and its level are those of the place it stands in.
        accountType: under?.accountType ?? input.accountType, nature: input.nature,
        level: under ? under.level + 1 : 1, isParent: input.isParent,
        allowPosting: !input.isParent && input.allowPosting, costCenterType: input.costCenterType,
        isActive: input.isActive,
        recordType: 'user',   // العميل يضيف سجلات مستخدم دائماً
        systemKey: null,
      };
      if (input.nameEn)   insertData.nameEn   = input.nameEn;
      if (input.parentId) insertData.parentId  = input.parentId;
      if (input.notes)    insertData.notes     = input.notes;
      if (input.openingBalance !== undefined) { insertData.openingBalance = input.openingBalance || '0'; insertData.openingBalanceType = input.openingBalanceType ?? input.nature; }
      const [account] = await db.insert(chartOfAccounts).values(insertData as any).returning();
      if (input.parentId) {
        await db.update(chartOfAccounts).set({ isParent: true })
          .where(and(eq(chartOfAccounts.id, input.parentId), eq(chartOfAccounts.orgId, ctx.user.orgId)));
      }
      return account;
    }),

  /**
   * Any of an account's details, its code and its place in the tree included. What was
   * posted to it stays on it: entries and links know an account by itself, not by its code.
   */
  update: protectedProcedure
    .input(z.object({
      id:             z.number().int(),
      code:           accountCode.optional(),
      /** The accounts under it whose codes start with its old code take its new one. */
      withChildren:   z.boolean().default(false),
      name:           z.string().trim().min(1).max(500).optional(),
      nameEn:         z.string().max(500).optional(),
      notes:          z.string().optional(),
      /** Null: the top of the tree. */
      parentId:       z.number().int().nullable().optional(),
      isParent:       z.boolean().optional(),
      openingBalance: amountText.optional(),
      openingBalanceType: z.enum(['debit', 'credit']).optional(),
      costCenterType: z.enum(['not_allowed', 'optional', 'mandatory']).optional(),
      nature:         z.enum(['debit', 'credit']).optional(),
      allowPosting:   z.boolean().optional(),
    }))
    .mutation(({ ctx, input }) => db.transaction(async (tx) => {
      const orgId = ctx.user.orgId;
      const refuse = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('chart_of_accounts'), ${orgId})`);
      const all = await tx.select({
        id: chartOfAccounts.id, code: chartOfAccounts.code, name: chartOfAccounts.name, parentId: chartOfAccounts.parentId, level: chartOfAccounts.level,
        accountType: chartOfAccounts.accountType, isParent: chartOfAccounts.isParent, recordType: chartOfAccounts.recordType, nature: chartOfAccounts.nature,
      }).from(chartOfAccounts).where(and(eq(chartOfAccounts.orgId, orgId), eq(chartOfAccounts.isActive, true)));
      const account = all.find((row) => row.id === input.id);
      if (!account) throw new TRPCError({ code: 'NOT_FOUND', message: 'الحساب غير موجود' });
      const { id, code, withChildren, parentId, isParent, ...details } = input;
      assertCanEdit(account.recordType ?? 'user', account.name ?? '', {
        ...(code !== undefined && code !== account.code && { code }), ...(parentId !== undefined && parentId !== account.parentId && { parentId }), ...(isParent !== undefined && isParent !== account.isParent && { isParent }),
        ...(details.nature && details.nature !== account.nature && { nature: 1 }), ...(details.allowPosting && { allowPosting: 1 }),
      });
      const under = new Set<number>([id]);
      for (let size = 0; size !== under.size;) { size = under.size; for (const row of all) if (row.parentId && under.has(row.parentId)) under.add(row.id); }
      under.delete(id);
      const updates: Record<string, unknown> = Object.fromEntries(Object.entries(details).filter(([, value]) => value !== undefined));
      if (details.openingBalance === '') updates.openingBalance = '0';

      if (isParent !== undefined && isParent !== account.isParent) {
        if (!isParent && under.size) throw refuse('تحت الحساب حسابات أخرى، فلا يصلح حسابًا فرعيًا');
        if (isParent) {
          const [posted] = await tx.select({ id: journalEntryLines.id }).from(journalEntryLines).where(eq(journalEntryLines.accountId, id)).limit(1);
          if (posted) throw refuse('على الحساب قيود، فلا يصلح حسابًا عامًا تجميعيًا');
        }
        updates.isParent = isParent;
      }
      const gathers = isParent ?? account.isParent;
      if (gathers && details.allowPosting) throw refuse('الحساب العام للتجميع ولا يقبل القيود مباشرة');
      if (gathers) updates.allowPosting = false;

      if (parentId !== undefined && parentId !== account.parentId) {
        const parent = parentId === null ? null : all.find((row) => row.id === parentId);
        if (parent === undefined) throw refuse('الحساب الأب غير موجود');
        if (parent && !parent.isParent) throw refuse('الحساب الفرعي لا يقبل حسابات تحته');
        if (parent && (parent.id === id || under.has(parent.id))) throw refuse('لا يمكن وضع الحساب تحت نفسه أو تحت حساب من حساباته');
        const level = parent ? parent.level + 1 : 1;
        const accountType = parent?.accountType ?? account.accountType;
        Object.assign(updates, { parentId, level, accountType });
        for (const row of all) if (under.has(row.id)) await tx.update(chartOfAccounts).set({ level: row.level + level - account.level, accountType }).where(eq(chartOfAccounts.id, row.id));
      }

      const renamed = new Map<number, string>();
      if (code !== undefined && code !== account.code) {
        renamed.set(id, code);
        if (withChildren) for (const row of all) if (under.has(row.id) && row.code.startsWith(account.code)) renamed.set(row.id, code + row.code.slice(account.code.length));
        const taken = new Map<string, string>();
        for (const row of all) if (!renamed.has(row.id)) taken.set(row.code, row.name);
        for (const next of renamed.values()) {
          if (next.length > 50) throw refuse(`الكود ${next} أطول من 50 خانة`);
          if (taken.has(next)) throw refuse(`كود الحساب "${next}" مستخدم في «${taken.get(next)}»`);
          taken.set(next, account.name);
        }
        for (const [rowId, next] of renamed) await tx.update(chartOfAccounts).set({ code: next }).where(eq(chartOfAccounts.id, rowId));
      }
      if (Object.keys(updates).length) await tx.update(chartOfAccounts).set(updates as any).where(eq(chartOfAccounts.id, id));
      return { success: true, renamed: renamed.size };
    })),

  /** The chart the program comes with. */
  baseChart: protectedProcedure.query(() => BASE_CHART),

  /** What another chart in place of this one would do, before it is done. */
  removeChartPlan: protectedProcedure
    .input(z.object({ chart: newChart }))
    .mutation(({ ctx, input }) => chartPlan(db, ctx.user.orgId, chartOf(input.chart))),

  /** The chart goes and another takes its place; used accounts go where `places` says. A backup is taken first. */
  removeChart: protectedProcedure
    .input(z.object({ chart: newChart, places: z.record(z.string(), z.string().max(50)).default({}) }))
    .mutation(async ({ ctx, input }) => {
      const chart = chartOf(input.chart);
      const backup = await runBackup('before', ctx.user.id);
      if (!backup.ok) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: `لم يُستبدل الدليل لأن النسخة الاحتياطية لم تتم: ${backup.error ?? ''}` });
      const done = await db.transaction((tx) => replaceChart(tx as never, ctx.user.orgId, chart, input.places, input.chart === 'base'));
      return { ...done, backup: backup.name ?? null };
    }),

  /** What stands on an account, asked before it is deleted. */
  usage: protectedProcedure.input(z.object({ id: z.number().int() })).query(({ ctx, input }) => accountUsage(db, ctx.user.orgId, input.id)),

  /** An account with movements goes only after `moveTo` has taken them. */
  delete: protectedProcedure
    .input(z.object({ id: z.number().int(), moveTo: z.number().int().optional() }))
    .mutation(async ({ ctx, input }) => {
      const [account] = await db.select({ name: chartOfAccounts.name, recordType: chartOfAccounts.recordType }).from(chartOfAccounts)
        .where(and(eq(chartOfAccounts.id, input.id), eq(chartOfAccounts.orgId, ctx.user.orgId))).limit(1);
      if (account?.recordType === 'system_protected') throw new TRPCError({ code: 'BAD_REQUEST', message: `لا يمكن حذف الحساب الرئيسي «${account.name}»` });
      return db.transaction((tx) => deleteAccount(tx as never, ctx.user.orgId, input.id, input.moveTo));
    }),

  import: protectedProcedure
    .input(z.object({
      accounts: z.array(z.object({
        code:               z.string().min(1),
        name:               z.string().min(1),
        nameEn:             z.string().optional(),
        accountType:        z.string().default('assets'),
        nature:             z.string().default('debit'),
        level:              z.number().int().min(1).max(10).default(1),
        isParent:           z.boolean().default(false),
        allowPosting:       z.boolean().default(true),
        openingBalance:     z.string().optional(),
        openingBalanceType: z.string().default('debit'),
      })),
      skipDuplicates: z.boolean().default(true),
    }))
    .mutation(async ({ ctx, input }) => {
      const existing = await db.select({ code: chartOfAccounts.code }).from(chartOfAccounts)
        .where(and(eq(chartOfAccounts.orgId, ctx.user.orgId), eq(chartOfAccounts.isActive, true)));
      const existingCodes = new Set(existing.map(r => r.code));
      const toInsert = input.accounts.filter(a => !existingCodes.has(a.code) || !input.skipDuplicates);
      if (toInsert.length === 0) return { inserted: 0, skipped: input.accounts.length };
      await db.insert(chartOfAccounts).values(
        toInsert.map(a => ({ ...a, orgId: ctx.user.orgId, recordType: 'user', systemKey: null }))
      );
      return { inserted: toInsert.length, skipped: input.accounts.length - toInsert.length };
    }),
});

/**
 * Cost centres: a tree, as Aswaq's. A root centre (جذري) is at the top; a general one (عام) gathers
 * others under it; a branch one (فرعي) is posted to and has none under it. A centre's level comes
 * from where it sits, never typed. A centre in use (vouchers, entry lines, assets) is never deleted.
 */
const costCenterInput = z.object({
  id:         z.number().int().positive().optional(),
  code:       z.string().trim().min(1, 'أدخل رقم مركز التكلفة').max(30),
  name:       z.string().trim().min(1, 'أدخل اسم مركز التكلفة').max(255),
  name2:      z.string().trim().max(255).optional(),
  centerType: z.enum(['root', 'general', 'branch']).default('branch'),
  parentId:   z.number().int().positive().nullable().optional(),
  notes:      z.string().max(2000).optional(),
  category1:  z.string().trim().max(100).optional(),
  category2:  z.string().trim().max(100).optional(),
  category3:  z.string().trim().max(100).optional(),
});
type CostCenterInput = z.infer<typeof costCenterInput>;
const bad = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });

/** Where a centre may sit, and so its level; throws what is wrong with it. */
async function placeOf(orgId: number, input: CostCenterInput) {
  const all = await db.select().from(costCenters).where(and(eq(costCenters.orgId, orgId), eq(costCenters.isActive, true)));
  const code = input.code.trim();
  if (all.some(c => c.id !== input.id && c.code.trim().toLowerCase() === code.toLowerCase())) throw bad(`الرقم ${code} مستخدم لمركز تكلفة آخر`);
  const self = input.id ? all.find(c => c.id === input.id) : undefined;
  if (input.id && !self) throw new TRPCError({ code: 'NOT_FOUND', message: 'مركز التكلفة غير موجود' });
  const children = input.id ? all.filter(c => c.parentId === input.id) : [];
  if (input.centerType === 'branch' && children.length) throw bad(`لا يكون فرعيًا وتحته ${children.length} مركز؛ اجعله عامًا أو انقلها أولًا`);
  // Only a branch centre is posted to: one in use stays a branch, or its entries, rules and codes would sit on a group.
  if (self && self.centerType === 'branch' && input.centerType !== 'branch') {
    const words = usesInWords(await usesOf(orgId, self.id, self.code));
    if (words) throw bad(`لا يتحول إلى ${input.centerType === 'root' ? 'جذري' : 'عام'}: مستخدم في ${words}`);
  }
  if (input.centerType === 'root') {
    if (input.parentId) throw bad('المركز الجذري لا يصب في مركز آخر');
    return { all, level: 1, code };
  }
  if (!input.parentId) return { all, level: 1, code };
  const parent = all.find(c => c.id === input.parentId);
  if (!parent) throw bad('المركز الذي يصب فيه غير موجود');
  if (parent.centerType === 'branch') throw bad(`«${parent.name}» مركز فرعي، لا يصب فيه مركز آخر`);
  // Never under itself or under one of its own.
  for (let at: typeof parent | undefined = parent; at; at = at.parentId ? all.find(c => c.id === at!.parentId) : undefined)
    if (at.id === input.id) throw bad('لا يصب المركز في نفسه أو في مركز تحته');
  return { all, level: parent.level + 1, code };
}

/** What uses a centre: vouchers, entry lines (by its id), fixed assets (by its code), allocation rules and analytic codes. */
async function usesOf(orgId: number, id: number, code: string) {
  const rows = await db.execute(sql`
    SELECT
      (SELECT count(*)::int FROM receipt_vouchers WHERE org_id = ${orgId} AND cost_center_id = ${id}) AS vouchers,
      (SELECT count(*)::int FROM journal_entry_lines WHERE org_id = ${orgId} AND cost_center = ${String(id)}) AS lines,
      (SELECT count(*)::int FROM fixed_assets WHERE org_id = ${orgId} AND ${code} IN (cost_center, expense_cost_center, idle_cost_center)) AS assets,
      (SELECT count(*)::int FROM cost_allocation_rules WHERE org_id = ${orgId} AND (source_center_id = ${id} OR target_center_ids @> ${JSON.stringify([id])}::jsonb)) AS rules,
      (SELECT count(*)::int FROM analytic_codes WHERE org_id = ${orgId} AND is_active AND cost_center_id = ${id}) AS codes`);
  const r = (rows as unknown as { rows?: Record<string, number>[] }).rows?.[0] ?? (rows as unknown as Record<string, number>[])[0] ?? {};
  return { vouchers: Number(r.vouchers ?? 0), lines: Number(r.lines ?? 0), assets: Number(r.assets ?? 0), rules: Number(r.rules ?? 0), codes: Number(r.codes ?? 0) };
}
/** What uses a centre, in words: «3 سطر قيد و1 قاعدة توزيع». */
function usesInWords(u: Awaited<ReturnType<typeof usesOf>>) {
  return [u.lines && `${u.lines} سطر قيد`, u.vouchers && `${u.vouchers} سند`, u.assets && `${u.assets} أصل ثابت`, u.rules && `${u.rules} قاعدة توزيع`, u.codes && `${u.codes} كود تحليلي`].filter(Boolean).join(' و');
}

export const costCentersRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    return db.select().from(costCenters)
      .where(and(eq(costCenters.orgId, ctx.user.orgId), eq(costCenters.isActive, true)))
      .orderBy(asc(costCenters.code));
  }),

  /** A new centre, or a change to one: its level from where it sits, and its sub-centres' levels with it. */
  save: protectedProcedure
    .input(costCenterInput)
    .mutation(async ({ ctx, input }) => {
      const orgId = ctx.user.orgId;
      const { all, level, code } = await placeOf(orgId, input);
      const values = {
        code, name: input.name.trim(), name2: input.name2?.trim() || null, centerType: input.centerType,
        parentId: input.centerType === 'root' ? null : input.parentId ?? null, level, notes: input.notes?.trim() || null,
        category1: input.category1?.trim() || null, category2: input.category2?.trim() || null, category3: input.category3?.trim() || null,
      };
      return db.transaction(async tx => {
        if (!input.id) {
          const [c] = await tx.insert(costCenters).values({ ...values, orgId }).returning();
          return c;
        }
        const before = all.find(c => c.id === input.id)!;
        const [c] = await tx.update(costCenters).set(values).where(and(eq(costCenters.id, input.id), eq(costCenters.orgId, orgId))).returning();
        // Its sub-centres move down or up with it.
        if (before.level !== level) {
          const walk = async (parentId: number, at: number) => {
            for (const child of all.filter(x => x.parentId === parentId)) {
              await tx.update(costCenters).set({ level: at + 1 }).where(eq(costCenters.id, child.id));
              await walk(child.id, at + 1);
            }
          };
          await walk(input.id, level);
        }
        // Assets keep a centre by its code: a new code goes to them too.
        if (before.code !== code)
          await tx.execute(sql`UPDATE fixed_assets SET
            cost_center = CASE WHEN cost_center = ${before.code} THEN ${code} ELSE cost_center END,
            expense_cost_center = CASE WHEN expense_cost_center = ${before.code} THEN ${code} ELSE expense_cost_center END,
            idle_cost_center = CASE WHEN idle_cost_center = ${before.code} THEN ${code} ELSE idle_cost_center END
            WHERE org_id = ${orgId} AND ${before.code} IN (cost_center, expense_cost_center, idle_cost_center)`);
        return c;
      });
    }),

  /** A centre goes only when nothing sits under it and nothing uses it. */
  delete: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const orgId = ctx.user.orgId;
      const center = await db.query.costCenters.findFirst({ where: and(eq(costCenters.id, input.id), eq(costCenters.orgId, orgId), eq(costCenters.isActive, true)) });
      if (!center) throw new TRPCError({ code: 'NOT_FOUND', message: 'مركز التكلفة غير موجود' });
      const under = await db.select({ id: costCenters.id }).from(costCenters).where(and(eq(costCenters.orgId, orgId), eq(costCenters.parentId, input.id), eq(costCenters.isActive, true)));
      if (under.length) throw bad(`لا يُحذف: يصب فيه ${under.length} مركز تكلفة`);
      const used = await usesOf(orgId, center.id, center.code);
      const words = usesInWords(used);
      if (words) throw bad(`لا يُحذف: مستخدم في ${words}`);
      await db.update(costCenters).set({ isActive: false }).where(and(eq(costCenters.id, input.id), eq(costCenters.orgId, orgId)));
      return { success: true };
    }),

  /** «أرصدة»: what was posted to a centre, and to the centres under it. */
  balances: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const orgId = ctx.user.orgId;
      const all = await db.select({ id: costCenters.id, parentId: costCenters.parentId }).from(costCenters).where(and(eq(costCenters.orgId, orgId), eq(costCenters.isActive, true)));
      const ids = [input.id]; for (let i = 0; i < ids.length; i++) for (const c of all) if (c.parentId === ids[i]) ids.push(c.id);
      const res = await db.execute(sql`
        SELECT l.account_code AS code, max(l.account_name) AS name, sum(l.debit)::float AS debit, sum(l.credit)::float AS credit, count(*)::int AS lines
        FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id
        WHERE l.org_id = ${orgId} AND e.status = 'posted' AND l.cost_center IN (${sql.join(ids.map(id => sql`${String(id)}`), sql`, `)})
        GROUP BY l.account_code ORDER BY l.account_code`);
      const rows = ((res as unknown as { rows?: unknown[] }).rows ?? (res as unknown as unknown[])) as Array<{ code: string | null; name: string | null; debit: number; credit: number; lines: number }>;
      return { centres: ids.length, rows: rows.map(r => ({ ...r, debit: Number(r.debit), credit: Number(r.credit) })) };
    }),
});
