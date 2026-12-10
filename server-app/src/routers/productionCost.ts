/**
 * The cost of production statement (قائمة تكاليف الإنتاج), from posted entries and a factory's setup:
 *   raw materials used = opening + purchases − closing (the materials accounts' balances; their debits and the
 *   purchases accounts' net movement are the purchases, so perpetual and periodic stock both read right);
 *   + direct wages + manufacturing overheads (on the factory's cost centre and those under it, when it has one)
 *   = total manufacturing cost; + opening − closing work in progress = cost of goods manufactured;
 *   ÷ the quantity made = the unit's cost.
 */
import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { chartOfAccounts, costCenters, productionCostSetups } from '../schema.js';

const ids = z.array(z.number().int().positive()).max(500).default([]);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const bad = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });
const setupInput = z.object({
  id: z.number().int().positive().optional(),
  name: z.string().trim().min(1, 'أدخل اسم المصنع أو الخط').max(255),
  costCenterId: z.number().int().positive().nullable().optional(),
  materialAccountIds: ids, purchaseAccountIds: ids, labourAccountIds: ids, overheadAccountIds: ids, wipAccountIds: ids,
  unitName: z.string().trim().min(1).max(50).default('وحدة'),
  notes: z.string().max(2000).optional(),
});

type Acc = { id: number; parentId: number | null };
/** The posting accounts a choice stands for: a group, every account under it. */
function leaves(chosen: number[], accounts: Acc[]) {
  const out = new Set<number>();
  const walk = (id: number) => { const kids = accounts.filter(a => a.parentId === id); if (!kids.length) out.add(id); kids.forEach(k => walk(k.id)); };
  chosen.forEach(walk);
  return [...out];
}
const rowsOf = <T>(res: unknown) => ((res as { rows?: T[] }).rows ?? (res as T[]));

export const productionCostRouter = router({
  setups: protectedProcedure.query(async ({ ctx }) =>
    db.select().from(productionCostSetups).where(eq(productionCostSetups.orgId, ctx.user.orgId)).orderBy(asc(productionCostSetups.name))),

  saveSetup: protectedProcedure.input(setupInput).mutation(async ({ ctx, input }) => {
    const orgId = ctx.user.orgId;
    const all = [...input.materialAccountIds, ...input.purchaseAccountIds, ...input.labourAccountIds, ...input.overheadAccountIds, ...input.wipAccountIds];
    if (!input.labourAccountIds.length && !input.overheadAccountIds.length && !input.materialAccountIds.length) throw bad('اختر حسابات الخامات أو الأجور أو التكاليف الصناعية');
    // One account, one place: counted twice it would be counted twice.
    const twice = all.filter((id, i) => all.indexOf(id) !== i);
    if (twice.length) throw bad('حساب واحد مختار في أكثر من بند؛ اختر كل حساب في بند واحد');
    if (all.length) {
      const found = await db.select({ id: chartOfAccounts.id }).from(chartOfAccounts).where(and(eq(chartOfAccounts.orgId, orgId), inArray(chartOfAccounts.id, all)));
      if (found.length !== new Set(all).size) throw bad('أحد الحسابات المختارة غير موجود');
    }
    if (input.costCenterId) {
      const cc = await db.query.costCenters.findFirst({ where: and(eq(costCenters.id, input.costCenterId), eq(costCenters.orgId, orgId), eq(costCenters.isActive, true)) });
      if (!cc) throw bad('مركز التكلفة المختار غير موجود');
    }
    const values = { ...input, costCenterId: input.costCenterId ?? null, notes: input.notes?.trim() || null, updatedAt: new Date() };
    delete (values as { id?: number }).id;
    if (input.id) {
      const [row] = await db.update(productionCostSetups).set(values).where(and(eq(productionCostSetups.id, input.id), eq(productionCostSetups.orgId, orgId))).returning();
      if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'الإعداد غير موجود' });
      return row;
    }
    const [row] = await db.insert(productionCostSetups).values({ ...values, orgId }).returning();
    return row;
  }),

  deleteSetup: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    await db.delete(productionCostSetups).where(and(eq(productionCostSetups.id, input.id), eq(productionCostSetups.orgId, ctx.user.orgId)));
    return { success: true };
  }),

  statement: protectedProcedure
    .input(z.object({ setupId: z.number().int().positive(), from: day, to: day, quantity: z.number().min(0).optional() }))
    .query(async ({ ctx, input }) => {
      const orgId = ctx.user.orgId;
      if (input.to < input.from) throw bad('تاريخ النهاية قبل تاريخ البداية');
      const setup = await db.query.productionCostSetups.findFirst({ where: and(eq(productionCostSetups.id, input.setupId), eq(productionCostSetups.orgId, orgId)) });
      if (!setup) throw new TRPCError({ code: 'NOT_FOUND', message: 'إعداد المصنع غير موجود' });
      const accounts = await db.select({ id: chartOfAccounts.id, parentId: chartOfAccounts.parentId, code: chartOfAccounts.code, name: chartOfAccounts.name }).from(chartOfAccounts).where(eq(chartOfAccounts.orgId, orgId));
      const byId = new Map(accounts.map(a => [a.id, a]));
      // The factory's centre and the centres under it.
      let centres: string[] | null = null;
      if (setup.costCenterId) {
        const cs = await db.select({ id: costCenters.id, parentId: costCenters.parentId }).from(costCenters).where(eq(costCenters.orgId, orgId));
        const list = [setup.costCenterId]; for (let i = 0; i < list.length; i++) for (const c of cs) if (c.parentId === list[i]) list.push(c.id);
        centres = list.map(String);
      }
      const all = [...new Set(leaves([...setup.materialAccountIds, ...setup.purchaseAccountIds, ...setup.labourAccountIds, ...setup.overheadAccountIds, ...setup.wipAccountIds], accounts))];
      if (!all.length) return { setup, lines: [], totals: null };
      // On the factory's centres: an explicit list (an array parameter does not reach the database as one).
      const onCentres = centres ? sql`l.cost_center IN (${sql.join(centres.map(c => sql`${c}`), sql`, `)})` : sql`TRUE`;
      const res = await db.execute(sql`
        SELECT l.account_id AS "accountId",
          sum(CASE WHEN e.entry_date < ${input.from}::date THEN l.debit - l.credit ELSE 0 END)::float AS opening,
          sum(CASE WHEN e.entry_date >= ${input.from}::date THEN l.debit ELSE 0 END)::float AS debit,
          sum(CASE WHEN e.entry_date >= ${input.from}::date THEN l.credit ELSE 0 END)::float AS credit,
          sum(CASE WHEN e.entry_date >= ${input.from}::date AND ${onCentres} THEN l.debit - l.credit ELSE 0 END)::float AS "onCentre"
        FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id
        WHERE l.org_id = ${orgId} AND e.status = 'posted' AND e.entry_date < (${input.to}::date + 1)
          AND l.account_id IN (${sql.join(all.map(id => sql`${id}`), sql`, `)})
        GROUP BY l.account_id`);
      const m = new Map(rowsOf<{ accountId: number; opening: number; debit: number; credit: number; onCentre: number }>(res).map(r => [Number(r.accountId), { opening: Number(r.opening), debit: Number(r.debit), credit: Number(r.credit), onCentre: Number(r.onCentre) }]));
      const get = (id: number) => m.get(id) ?? { opening: 0, debit: 0, credit: 0, onCentre: 0 };
      const detail = (chosen: number[], pick: (v: ReturnType<typeof get>) => number) => leaves(chosen, accounts)
        .map(id => ({ accountId: id, code: byId.get(id)?.code ?? '', name: byId.get(id)?.name ?? '', amount: Math.round(pick(get(id)) * 100) / 100 }))
        .filter(x => Math.abs(x.amount) >= 0.005).sort((a, b) => a.code < b.code ? -1 : 1);
      const sum = (xs: Array<{ amount: number }>) => Math.round(xs.reduce((s, x) => s + x.amount, 0) * 100) / 100;

      const matOpening = detail(setup.materialAccountIds, v => v.opening);
      const matPurchases = [...detail(setup.materialAccountIds, v => v.debit), ...detail(setup.purchaseAccountIds, v => v.debit - v.credit)];
      const matClosing = detail(setup.materialAccountIds, v => v.opening + v.debit - v.credit);
      const labour = detail(setup.labourAccountIds, v => v.onCentre);
      const overheads = detail(setup.overheadAccountIds, v => v.onCentre);
      const wipOpening = detail(setup.wipAccountIds, v => v.opening);
      const wipClosing = detail(setup.wipAccountIds, v => v.opening + v.debit - v.credit);
      // Materials sent to work in progress are already among the materials used; the WIP accounts' own debits are not counted again.
      const materialsUsed = Math.round((sum(matOpening) + sum(matPurchases) - sum(matClosing)) * 100) / 100;
      const manufacturing = Math.round((materialsUsed + sum(labour) + sum(overheads)) * 100) / 100;
      const goodsMade = Math.round((manufacturing + sum(wipOpening) - sum(wipClosing)) * 100) / 100;
      const quantity = input.quantity && input.quantity > 0 ? input.quantity : null;
      return {
        setup,
        lines: [
          { key: 'matOpening', title: 'خامات أول المدة', items: matOpening, total: sum(matOpening) },
          { key: 'matPurchases', title: 'المشتريات من الخامات', items: matPurchases, total: sum(matPurchases) },
          { key: 'matClosing', title: 'خامات آخر المدة', items: matClosing, total: -sum(matClosing) || 0 },
          { key: 'materialsUsed', title: 'الخامات المستخدمة', items: [], total: materialsUsed, strong: true },
          { key: 'labour', title: 'الأجور المباشرة', items: labour, total: sum(labour) },
          { key: 'overheads', title: 'التكاليف الصناعية غير المباشرة', items: overheads, total: sum(overheads) },
          { key: 'manufacturing', title: 'إجمالي تكلفة الإنتاج', items: [], total: manufacturing, strong: true },
          // Work in progress, for a factory that keeps it.
          ...(setup.wipAccountIds.length ? [
            { key: 'wipOpening', title: 'إنتاج تحت التشغيل أول المدة', items: wipOpening, total: sum(wipOpening) },
            { key: 'wipClosing', title: 'إنتاج تحت التشغيل آخر المدة', items: wipClosing, total: -sum(wipClosing) || 0 },
          ] : []),
          { key: 'goodsMade', title: 'تكلفة الإنتاج التام', items: [], total: goodsMade, strong: true },
        ],
        totals: { materialsUsed, labour: sum(labour), overheads: sum(overheads), manufacturing, goodsMade, quantity, unitCost: quantity ? Math.round(goodsMade / quantity * 10000) / 10000 : null },
      };
    }),
});
