/**
 * Cost allocation for reports (توزيع التكاليف للتقارير): no entry is made. Rules say what a cost centre's amounts
 * on chosen accounts go to which other centres, by which basis, from (and to) which date, in which step. The
 * income statement by cost centre shows the centres as posted, or after the rules in force for its period.
 */
import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { chartOfAccounts, costAllocationRules, costCenters } from '../schema.js';

export const ALLOCATION_BASES = ['equal', 'sales', 'gross_profit', 'direct_expenses', 'labour_hours', 'machine_hours', 'area', 'employees', 'fixed'] as const;
type Basis = typeof ALLOCATION_BASES[number];
/** Bases whose weights are written per centre on the rule. */
const DRIVEN: Basis[] = ['labour_hours', 'machine_hours', 'area', 'employees', 'fixed'];
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const bad = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });

const ruleInput = z.object({
  id: z.number().int().positive().optional(),
  name: z.string().trim().min(1, 'أدخل اسم القاعدة').max(255),
  sourceCenterId: z.number().int().positive(),
  accountIds: z.array(z.number().int().positive()).max(500).default([]),
  targetCenterIds: z.array(z.number().int().positive()).max(500).default([]),
  basis: z.enum(ALLOCATION_BASES),
  driverValues: z.record(z.string(), z.number().min(0)).default({}),
  step: z.number().int().min(1).max(99).default(1),
  effectiveFrom: day,
  effectiveTo: day.nullable().optional(),
  isActive: z.boolean().default(true),
  notes: z.string().max(2000).optional(),
});

type Line = { accountId: number; centre: number | null; debit: number; credit: number };
type Acc = { id: number; code: string; name: string; parentId: number | null; accountType: string; isParent: boolean | null };

/** The accounts a choice stands for: a group, every account under it. */
function leavesOf(ids: number[], accounts: Acc[]) {
  const out = new Set<number>();
  const walk = (id: number) => { const kids = accounts.filter(a => a.parentId === id); if (!kids.length) out.add(id); kids.forEach(k => walk(k.id)); };
  ids.forEach(walk);
  return out;
}

export const costAllocationRouter = router({
  rules: protectedProcedure.query(async ({ ctx }) =>
    db.select().from(costAllocationRules).where(eq(costAllocationRules.orgId, ctx.user.orgId)).orderBy(asc(costAllocationRules.step), asc(costAllocationRules.id))),

  saveRule: protectedProcedure.input(ruleInput).mutation(async ({ ctx, input }) => {
    const orgId = ctx.user.orgId;
    // Amounts sit on branch centres only: a rule moves from one and to others.
    const centres = await db.select({ id: costCenters.id }).from(costCenters).where(and(eq(costCenters.orgId, orgId), eq(costCenters.isActive, true), eq(costCenters.centerType, 'branch')));
    const known = new Set(centres.map(c => c.id));
    if (!known.has(input.sourceCenterId)) throw bad('المركز الذي يُوزَّع يجب أن يكون مركزًا فرعيًا قائمًا');
    if (input.targetCenterIds.some(id => !known.has(id))) throw bad('المراكز المستقبِلة يجب أن تكون مراكز فرعية قائمة');
    if (input.targetCenterIds.includes(input.sourceCenterId)) throw bad('لا يُوزَّع المركز على نفسه');
    if (input.effectiveTo && input.effectiveTo < input.effectiveFrom) throw bad('تاريخ الانتهاء قبل تاريخ السريان');
    if (DRIVEN.includes(input.basis)) {
      const targets = input.targetCenterIds.length ? input.targetCenterIds : [...known].filter(id => id !== input.sourceCenterId);
      const total = targets.reduce((s, id) => s + (input.driverValues[String(id)] ?? 0), 0);
      if (!(total > 0)) throw bad('اكتب قيم أساس التوزيع للمراكز المستقبِلة');
      if (input.basis === 'fixed' && Math.abs(total - 100) > 0.01) throw bad(`مجموع النسب الثابتة ${total}% ويجب أن يكون 100%`);
    }
    if (input.accountIds.length) {
      const found = await db.select({ id: chartOfAccounts.id }).from(chartOfAccounts).where(and(eq(chartOfAccounts.orgId, orgId), inArray(chartOfAccounts.id, input.accountIds)));
      if (found.length !== new Set(input.accountIds).size) throw bad('أحد الحسابات المختارة غير موجود');
    }
    const values = { ...input, effectiveTo: input.effectiveTo ?? null, notes: input.notes?.trim() || null, updatedAt: new Date() };
    delete (values as { id?: number }).id;
    if (input.id) {
      const [row] = await db.update(costAllocationRules).set(values).where(and(eq(costAllocationRules.id, input.id), eq(costAllocationRules.orgId, orgId))).returning();
      if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'القاعدة غير موجودة' });
      return row;
    }
    const [row] = await db.insert(costAllocationRules).values({ ...values, orgId }).returning();
    return row;
  }),

  deleteRule: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    await db.delete(costAllocationRules).where(and(eq(costAllocationRules.id, input.id), eq(costAllocationRules.orgId, ctx.user.orgId)));
    return { success: true };
  }),

  /**
   * The income statement by cost centre for a period, from posted entries: revenue, cost of sales, gross profit,
   * expenses and net, each centre a column. With allocate, the rules in force in the period are applied in their
   * steps: each moves what its centre holds on its accounts to its targets, by its basis weighed on the period.
   */
  incomeByCentre: protectedProcedure
    .input(z.object({ from: day, to: day, allocate: z.boolean().default(false) }))
    .query(async ({ ctx, input }) => {
      const orgId = ctx.user.orgId;
      if (input.to < input.from) throw bad('تاريخ النهاية قبل تاريخ البداية');
      const accounts = (await db.select({ id: chartOfAccounts.id, code: chartOfAccounts.code, name: chartOfAccounts.name, parentId: chartOfAccounts.parentId, accountType: chartOfAccounts.accountType, isParent: chartOfAccounts.isParent })
        .from(chartOfAccounts).where(eq(chartOfAccounts.orgId, orgId))) as Acc[];
      const byId = new Map(accounts.map(a => [a.id, a]));
      const res = await db.execute(sql`
        SELECT l.account_id AS "accountId", NULLIF(l.cost_center, '')::int AS centre, sum(l.debit)::float AS debit, sum(l.credit)::float AS credit
        FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id
        WHERE l.org_id = ${orgId} AND e.status = 'posted' AND e.entry_date >= ${input.from}::date AND e.entry_date < (${input.to}::date + 1)
          AND l.cost_center ~ '^[0-9]*$'
        GROUP BY l.account_id, NULLIF(l.cost_center, '')::int`);
      const rows = ((res as unknown as { rows?: unknown[] }).rows ?? (res as unknown as unknown[])) as Line[];
      // An account's kind: revenue; cost of sales (under «تكلفة المبيعات» or the purchases); other expense.
      const kindOf = (id: number): 'revenue' | 'cogs' | 'expense' | null => {
        const a = byId.get(id); if (!a) return null;
        if (/revenue|income/i.test(a.accountType)) return 'revenue';
        if (!/expense/i.test(a.accountType)) return null;
        for (let at: Acc | undefined = a; at; at = at.parentId ? byId.get(at.parentId) : undefined) if (/تكلفة المبيعات|المشتريات/.test(at.name)) return 'cogs';
        return 'expense';
      };
      // The amount: what it adds to the line it is on (revenue credit, cost and expense debit).
      const grid = new Map<number, Map<number | null, number>>(); // account → centre → amount
      for (const r of rows) {
        const k = kindOf(Number(r.accountId)); if (!k) continue;
        const amount = k === 'revenue' ? Number(r.credit) - Number(r.debit) : Number(r.debit) - Number(r.credit);
        if (Math.abs(amount) < 0.005) continue;
        const m = grid.get(Number(r.accountId)) ?? new Map(); m.set(r.centre, (m.get(r.centre) ?? 0) + amount); grid.set(Number(r.accountId), m);
      }
      const allocated = new Map<string, number>(); // `${account}:${centre}` → what came to it by the rules
      const notes: string[] = [];
      const centreRows = await db.select({ id: costCenters.id, code: costCenters.code, name: costCenters.name, centerType: costCenters.centerType }).from(costCenters).where(and(eq(costCenters.orgId, orgId), eq(costCenters.isActive, true)));
      if (input.allocate) {
        const rules = (await db.select().from(costAllocationRules).where(and(eq(costAllocationRules.orgId, orgId), eq(costAllocationRules.isActive, true))).orderBy(asc(costAllocationRules.step), asc(costAllocationRules.id)))
          .filter(r => r.effectiveFrom <= input.to && (!r.effectiveTo || r.effectiveTo >= input.from));
        const total = (centre: number, kinds: Array<'revenue' | 'cogs' | 'expense'>) => {
          let s = 0; for (const [acc, m] of grid) { const k = kindOf(acc); if (k && kinds.includes(k)) s += (k === 'revenue' ? 1 : (kinds.includes('revenue') ? -1 : 1)) * (m.get(centre) ?? 0); } return s;
        };
        for (const rule of rules) {
          const targets = (rule.targetCenterIds.length ? rule.targetCenterIds : centreRows.filter(c => c.id !== rule.sourceCenterId && c.centerType !== 'root' && c.centerType !== 'general').map(c => c.id)).filter(id => id !== rule.sourceCenterId);
          if (!targets.length) { notes.push(`«${rule.name}»: لا مراكز تستقبل`); continue; }
          const basis = rule.basis as Basis;
          const weightOf = (t: number) => basis === 'equal' ? 1
            : basis === 'sales' ? Math.max(0, total(t, ['revenue']))
            : basis === 'gross_profit' ? Math.max(0, total(t, ['revenue', 'cogs']))
            : basis === 'direct_expenses' ? Math.max(0, total(t, ['cogs', 'expense']))
            : Math.max(0, rule.driverValues[String(t)] ?? 0);
          const weights = targets.map(weightOf); const sum = weights.reduce((s, w) => s + w, 0);
          if (!(sum > 0)) { notes.push(`«${rule.name}»: أساس التوزيع صفر على كل المراكز في الفترة، فلم يُوزَّع`); continue; }
          const chosen = rule.accountIds.length ? leavesOf(rule.accountIds, accounts) : null;
          for (const [acc, m] of grid) {
            const k = kindOf(acc); if (k === 'revenue') continue;
            if (chosen ? !chosen.has(acc) : k !== 'expense') continue;
            const held = m.get(rule.sourceCenterId) ?? 0; if (Math.abs(held) < 0.005) continue;
            let given = 0;
            targets.forEach((t, i) => {
              const share = i === targets.length - 1 ? Math.round((held - given) * 100) / 100 : Math.round(held * weights[i] / sum * 100) / 100;
              given += share;
              m.set(t, (m.get(t) ?? 0) + share);
              allocated.set(`${acc}:${t}`, (allocated.get(`${acc}:${t}`) ?? 0) + share);
            });
            m.set(rule.sourceCenterId, 0);
            allocated.set(`${acc}:${rule.sourceCenterId}`, (allocated.get(`${acc}:${rule.sourceCenterId}`) ?? 0) - held);
          }
        }
      }
      // The centres shown: those holding an amount, or one moved in or out by the rules.
      const used = new Set<number | null>(); for (const m of grid.values()) for (const [c, v] of m) if (Math.abs(v) >= 0.005) used.add(c);
      for (const key of allocated.keys()) used.add(Number(key.split(':')[1]));
      const columns = [...centreRows.filter(c => used.has(c.id)).sort((a, b) => a.code < b.code ? -1 : 1).map(c => ({ id: c.id as number | null, code: c.code, name: c.name })),
        ...(used.has(null) ? [{ id: null, code: '', name: 'بدون مركز' }] : [])];
      const lines = [...grid.entries()].map(([acc, m]) => {
        const a = byId.get(acc)!;
        return { accountId: acc, code: a.code, name: a.name, kind: kindOf(acc)!,
          cells: columns.map(c => ({ amount: Math.round((m.get(c.id) ?? 0) * 100) / 100, allocated: Math.round((allocated.get(`${acc}:${c.id}`) ?? 0) * 100) / 100 })) };
      }).filter(l => l.cells.some(c => Math.abs(c.amount) >= 0.005 || Math.abs(c.allocated) >= 0.005))
        .sort((x, y) => ['revenue', 'cogs', 'expense'].indexOf(x.kind) - ['revenue', 'cogs', 'expense'].indexOf(y.kind) || (x.code < y.code ? -1 : 1));
      return { columns, lines, notes };
    }),
});
