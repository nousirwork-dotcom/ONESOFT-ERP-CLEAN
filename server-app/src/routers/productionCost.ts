/**
 * The cost of production statement (قائمة تكاليف الإنتاج), from posted entries and a factory's setup:
 *   raw materials used = opening + purchases − closing (the materials accounts' balances; their debits and the
 *   purchases accounts' net movement are the purchases, so perpetual and periodic stock both read right);
 *   + direct wages + manufacturing overheads (on the factory's cost centre and those under it, when it has one)
 *   = total manufacturing cost; + opening − closing work in progress = cost of goods manufactured;
 *   ÷ the quantity made = the unit's cost.
 * And absorbing into closing stock: the unsold units' share of the wages and overheads, debited to the finished
 * goods stock at the period's end and reversed the next day, so stock and profit read right (materials are in
 * the stock already, from recording production).
 */
import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { chartOfAccounts, costCenters, journalEntries, productionCostSetups } from '../schema.js';
import type { Context } from '../trpc.js';

const ids = z.array(z.number().int().positive()).max(500).default([]);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const bad = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });
const setupInput = z.object({
  id: z.number().int().positive().optional(),
  name: z.string().trim().min(1, 'أدخل اسم المصنع أو الخط').max(255),
  costCenterId: z.number().int().positive().nullable().optional(),
  materialAccountIds: ids, purchaseAccountIds: ids, labourAccountIds: ids, overheadAccountIds: ids, wipAccountIds: ids,
  unitName: z.string().trim().min(1).max(50).default('وحدة'),
  finishedGoodsAccountId: z.number().int().positive().nullable().optional(),
  absorptionAccountId: z.number().int().positive().nullable().optional(),
  notes: z.string().max(2000).optional(),
});
type Setup = typeof productionCostSetups.$inferSelect;
type Acc = { id: number; parentId: number | null; code: string; name: string; isParent: boolean | null };

/** The posting accounts a choice stands for: a group, every account under it. */
function leaves(chosen: number[], accounts: Acc[]) {
  const out = new Set<number>();
  const walk = (id: number) => { const kids = accounts.filter(a => a.parentId === id); if (!kids.length) out.add(id); kids.forEach(k => walk(k.id)); };
  chosen.forEach(walk);
  return [...out];
}
const rowsOf = <T>(res: unknown) => ((res as { rows?: T[] }).rows ?? (res as T[]));
const r2 = (n: number) => Math.round(n * 100) / 100;
/** The reference an absorption entry carries: one per factory and period end. */
const absorptionRef = (setup: Setup, to: string) => `تحميل تكاليف صناعية ${setup.id} ${to}`;
const nextDay = (d: string) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };

/** The statement of a factory for a period. */
async function computeStatement(orgId: number, setup: Setup, from: string, to: string, quantity?: number) {
  const accounts = (await db.select({ id: chartOfAccounts.id, parentId: chartOfAccounts.parentId, code: chartOfAccounts.code, name: chartOfAccounts.name, isParent: chartOfAccounts.isParent }).from(chartOfAccounts).where(eq(chartOfAccounts.orgId, orgId))) as Acc[];
  const byId = new Map(accounts.map(a => [a.id, a]));
  // The factory's centre and the centres under it.
  let centres: string[] | null = null;
  if (setup.costCenterId) {
    const cs = await db.select({ id: costCenters.id, parentId: costCenters.parentId }).from(costCenters).where(eq(costCenters.orgId, orgId));
    const list = [setup.costCenterId]; for (let i = 0; i < list.length; i++) for (const c of cs) if (c.parentId === list[i]) list.push(c.id);
    centres = list.map(String);
  }
  const all = [...new Set(leaves([...setup.materialAccountIds, ...setup.purchaseAccountIds, ...setup.labourAccountIds, ...setup.overheadAccountIds, ...setup.wipAccountIds], accounts))];
  const m = new Map<number, { opening: number; debit: number; credit: number; onCentre: number }>();
  if (all.length) {
    // On the factory's centres: an explicit list (an array parameter does not reach the database as one).
    const onCentres = centres ? sql`l.cost_center IN (${sql.join(centres.map(c => sql`${c}`), sql`, `)})` : sql`TRUE`;
    const res = await db.execute(sql`
      SELECT l.account_id AS "accountId",
        sum(CASE WHEN e.entry_date < ${from}::date THEN l.debit - l.credit ELSE 0 END)::float AS opening,
        sum(CASE WHEN e.entry_date >= ${from}::date THEN l.debit ELSE 0 END)::float AS debit,
        sum(CASE WHEN e.entry_date >= ${from}::date THEN l.credit ELSE 0 END)::float AS credit,
        sum(CASE WHEN e.entry_date >= ${from}::date AND ${onCentres} THEN l.debit - l.credit ELSE 0 END)::float AS "onCentre"
      FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id
      WHERE l.org_id = ${orgId} AND e.status = 'posted' AND e.entry_date < (${to}::date + 1)
        AND l.account_id IN (${sql.join(all.map(id => sql`${id}`), sql`, `)})
      GROUP BY l.account_id`);
    for (const r of rowsOf<{ accountId: number; opening: number; debit: number; credit: number; onCentre: number }>(res))
      m.set(Number(r.accountId), { opening: Number(r.opening), debit: Number(r.debit), credit: Number(r.credit), onCentre: Number(r.onCentre) });
  }
  const get = (id: number) => m.get(id) ?? { opening: 0, debit: 0, credit: 0, onCentre: 0 };
  const detail = (chosen: number[], pick: (v: ReturnType<typeof get>) => number) => leaves(chosen, accounts)
    .map(id => ({ accountId: id, code: byId.get(id)?.code ?? '', name: byId.get(id)?.name ?? '', amount: r2(pick(get(id))) }))
    .filter(x => Math.abs(x.amount) >= 0.005).sort((a, b) => a.code < b.code ? -1 : 1);
  const sum = (xs: Array<{ amount: number }>) => r2(xs.reduce((s, x) => s + x.amount, 0));

  const matOpening = detail(setup.materialAccountIds, v => v.opening);
  const matPurchases = [...detail(setup.materialAccountIds, v => v.debit), ...detail(setup.purchaseAccountIds, v => v.debit - v.credit)];
  const matClosing = detail(setup.materialAccountIds, v => v.opening + v.debit - v.credit);
  const labour = detail(setup.labourAccountIds, v => v.onCentre);
  const overheads = detail(setup.overheadAccountIds, v => v.onCentre);
  const wipOpening = detail(setup.wipAccountIds, v => v.opening);
  const wipClosing = detail(setup.wipAccountIds, v => v.opening + v.debit - v.credit);
  const materialsUsed = r2(sum(matOpening) + sum(matPurchases) - sum(matClosing));
  const manufacturing = r2(materialsUsed + sum(labour) + sum(overheads));
  const goodsMade = r2(manufacturing + sum(wipOpening) - sum(wipClosing));
  const qty = quantity && quantity > 0 ? quantity : null;
  return {
    lines: [
      { key: 'matOpening', title: 'خامات أول المدة', items: matOpening, total: sum(matOpening), strong: false },
      { key: 'matPurchases', title: 'المشتريات من الخامات', items: matPurchases, total: sum(matPurchases), strong: false },
      { key: 'matClosing', title: 'خامات آخر المدة', items: matClosing, total: -sum(matClosing) || 0, strong: false },
      { key: 'materialsUsed', title: 'الخامات المستخدمة', items: [], total: materialsUsed, strong: true },
      { key: 'labour', title: 'الأجور المباشرة', items: labour, total: sum(labour), strong: false },
      { key: 'overheads', title: 'التكاليف الصناعية غير المباشرة', items: overheads, total: sum(overheads), strong: false },
      { key: 'manufacturing', title: 'إجمالي تكلفة الإنتاج', items: [], total: manufacturing, strong: true },
      // Work in progress, for a factory that keeps it.
      ...(setup.wipAccountIds.length ? [
        { key: 'wipOpening', title: 'إنتاج تحت التشغيل أول المدة', items: wipOpening, total: sum(wipOpening), strong: false },
        { key: 'wipClosing', title: 'إنتاج تحت التشغيل آخر المدة', items: wipClosing, total: -sum(wipClosing) || 0, strong: false },
      ] : []),
      { key: 'goodsMade', title: 'تكلفة الإنتاج التام', items: [], total: goodsMade, strong: true },
    ],
    totals: { materialsUsed, labour: sum(labour), overheads: sum(overheads), conversion: r2(sum(labour) + sum(overheads)), manufacturing, goodsMade, quantity: qty, unitCost: qty ? Math.round(goodsMade / qty * 10000) / 10000 : null },
  };
}

/** The absorption entry of a factory for a period end, if one stands. */
async function absorptionOf(orgId: number, setup: Setup, to: string) {
  return db.query.journalEntries.findFirst({ where: and(eq(journalEntries.orgId, orgId), eq(journalEntries.reference, absorptionRef(setup, to)), ne(journalEntries.status, 'cancelled')) });
}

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
    const absorbing = [input.finishedGoodsAccountId, input.absorptionAccountId].filter((x): x is number => !!x);
    if (absorbing.some(id => all.includes(id))) throw bad('حساب المخزون التام وحساب التكاليف المحمّلة لا يكونان من حسابات القائمة نفسها');
    if (input.finishedGoodsAccountId && input.finishedGoodsAccountId === input.absorptionAccountId) throw bad('حساب المخزون التام غير حساب التكاليف المحمّلة');
    const every = [...new Set([...all, ...absorbing])];
    if (every.length) {
      const found = await db.select({ id: chartOfAccounts.id, isParent: chartOfAccounts.isParent }).from(chartOfAccounts).where(and(eq(chartOfAccounts.orgId, orgId), inArray(chartOfAccounts.id, every)));
      if (found.length !== every.length) throw bad('أحد الحسابات المختارة غير موجود');
      if (found.some(a => absorbing.includes(a.id) && a.isParent)) throw bad('حساب المخزون التام وحساب التكاليف المحمّلة حسابان فرعيان يُرحَّل عليهما');
    }
    if (input.costCenterId) {
      const cc = await db.query.costCenters.findFirst({ where: and(eq(costCenters.id, input.costCenterId), eq(costCenters.orgId, orgId), eq(costCenters.isActive, true)) });
      if (!cc) throw bad('مركز التكلفة المختار غير موجود');
    }
    const values = { ...input, costCenterId: input.costCenterId ?? null, finishedGoodsAccountId: input.finishedGoodsAccountId ?? null, absorptionAccountId: input.absorptionAccountId ?? null, notes: input.notes?.trim() || null, updatedAt: new Date() };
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
      const statement = await computeStatement(orgId, setup, input.from, input.to, input.quantity);
      const absorbed = await absorptionOf(orgId, setup, input.to);
      return { setup, ...statement, absorbed: absorbed ? { id: absorbed.id, entryNumber: absorbed.entryNumber, amount: Number(absorbed.totalDebit) } : null };
    }),

  /**
   * Absorbs the unsold units' share of the period's wages and overheads into the finished goods stock: an entry at
   * the period's end (stock debited, the absorbed costs' account credited on the factory's centre) and its
   * reversal the next day. Both or neither: a reversal that fails takes the first entry back.
   */
  absorb: protectedProcedure
    .input(z.object({ setupId: z.number().int().positive(), from: day, to: day, quantity: z.number().positive(), closingQuantity: z.number().positive() }))
    .mutation(async ({ ctx, input }) => {
      const orgId = ctx.user.orgId;
      if (input.to < input.from) throw bad('تاريخ النهاية قبل تاريخ البداية');
      const setup = await db.query.productionCostSetups.findFirst({ where: and(eq(productionCostSetups.id, input.setupId), eq(productionCostSetups.orgId, orgId)) });
      if (!setup) throw new TRPCError({ code: 'NOT_FOUND', message: 'إعداد المصنع غير موجود' });
      if (!setup.finishedGoodsAccountId || !setup.absorptionAccountId) throw bad('حدد في إعداد المصنع حساب المخزون التام وحساب التكاليف المحمّلة');
      if (await absorptionOf(orgId, setup, input.to)) throw bad(`حُمّلت تكاليف «${setup.name}» على مخزون ${input.to} من قبل`);
      const { totals } = await computeStatement(orgId, setup, input.from, input.to, input.quantity);
      const amount = r2(totals.conversion * input.closingQuantity / input.quantity);
      if (!(amount > 0)) throw bad('لا أجور ولا تكاليف صناعية في الفترة لتحميلها');
      const accs = await db.select({ id: chartOfAccounts.id, code: chartOfAccounts.code, name: chartOfAccounts.name }).from(chartOfAccounts).where(and(eq(chartOfAccounts.orgId, orgId), inArray(chartOfAccounts.id, [setup.finishedGoodsAccountId, setup.absorptionAccountId])));
      const fg = accs.find(a => a.id === setup.finishedGoodsAccountId)!, ab = accs.find(a => a.id === setup.absorptionAccountId)!;
      // The centre goes on the absorbed costs' line when the factory's centre is one entries take.
      const centre = setup.costCenterId ? await db.query.costCenters.findFirst({ where: and(eq(costCenters.id, setup.costCenterId), eq(costCenters.orgId, orgId)) }) : null;
      const onCentre = centre?.centerType === 'branch' ? String(centre.id) : undefined;
      const rate = Math.round(totals.conversion / input.quantity * 10000) / 10000;
      const description = `تحميل أجور وتكاليف ${setup.name} على مخزون آخر المدة: ${input.closingQuantity} ${setup.unitName} × ${rate}`;
      const ref = absorptionRef(setup, input.to);
      const { journalRouter } = await import('./journal.js');
      const journal = journalRouter.createCaller(ctx as Context);
      const entry = (debitId: Acc | typeof fg, creditId: typeof fg, date: string, text: string, reference: string, centreOn: 'debit' | 'credit') => journal.create({
        entryDate: date, description: text, reference, totalDebit: amount.toFixed(2), totalCredit: amount.toFixed(2), status: 'posted',
        lines: [
          { sortOrder: 1, accountId: debitId.id, accountCode: debitId.code, accountName: debitId.name, description: text, debit: amount.toFixed(2), credit: '0', costCenter: centreOn === 'debit' ? onCentre : undefined },
          { sortOrder: 2, accountId: creditId.id, accountCode: creditId.code, accountName: creditId.name, description: text, debit: '0', credit: amount.toFixed(2), costCenter: centreOn === 'credit' ? onCentre : undefined },
        ],
      });
      const first = await entry(fg, ab, input.to, description, ref, 'credit');
      try {
        const back = await entry(ab, fg, nextDay(input.to), `عكس ${description}`, `عكس ${ref}`, 'debit');
        return { amount, rate, entryNumber: first.entryNumber, reversalNumber: back.entryNumber };
      } catch (e) {
        // Both or neither: the first entry goes back.
        if (first.status === 'posted') await journal.unpost({ id: first.id }).catch(() => undefined);
        await journal.delete({ id: first.id }).catch(() => undefined);
        throw bad(`لم يُحمَّل: تعذّر قيد العكس (${e instanceof Error ? e.message : String(e)})`);
      }
    }),
});
