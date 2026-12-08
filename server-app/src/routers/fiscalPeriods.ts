import { z } from 'zod';
import { and, eq, sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { router, protectedProcedure, adminProcedure } from '../trpc.js';
import { db } from '../db.js';
import { chartOfAccounts, documentJournals, journalEntries } from '../schema.js';
import { insertJournalEntry, type DbClient } from '../services/PostingEngine.js';
import { assertCenter, POSTING_KINDS, postingSettings, rowsOf } from '../services/postingPipeline.js';
import { enterPostingMode } from '../services/postingMode.js';
import { closedYears, moveDay, PROFIT_TYPES, setRetainedAccount, yearLabel, YEAR_CLOSING } from '../services/fiscalYears.js';
import { periodDocuments } from './dailyPosting.js';

/**
 * Months are closed in order, as one date everything up to it is locked by.
 * A year is closed once its documents are posted: one entry on its last day takes
 * revenue and expenses to retained earnings. The other balances simply go on.
 */

const refuse = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });
const day = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/).refine((value) => moveDay(value, 0, 0) === value, 'تاريخ غير صحيح');
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const today = () => new Date().toLocaleDateString('en-CA');
const lastDay = (value: string) => {
  const [y, m] = value.split('-').map(Number);
  return `${value}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};
const dayBefore = (value: string) => moveDay(value, 0, -1);
const dayAfter = (value: string) => moveDay(value, 0, 1);

const setClosedUntil = (tx: DbClient, orgId: number, userId: number, closedUntil: string | null) => tx.execute(sql`
  INSERT INTO posting_settings (org_id, closed_until, updated_by) VALUES (${orgId}, ${closedUntil}::date, ${userId})
  ON CONFLICT (org_id) DO UPDATE SET closed_until = EXCLUDED.closed_until, updated_by = EXCLUDED.updated_by, updated_at = now()
`);

/** Where the first open year starts, and the last days chosen for the years not closed yet. */
const setFiscalDates = (tx: DbClient, orgId: number, userId: number, from: string | null, ends: string[]) => tx.execute(sql`
  INSERT INTO posting_settings (org_id, fiscal_from, fiscal_ends, updated_by) VALUES (${orgId}, ${from}::date, ${`{${ends.join(',')}}`}::date[], ${userId})
  ON CONFLICT (org_id) DO UPDATE SET fiscal_from = EXCLUDED.fiscal_from, fiscal_ends = EXCLUDED.fiscal_ends, updated_by = EXCLUDED.updated_by, updated_at = now()
`);

/** The day of the oldest recorded movement. */
async function firstMovement(client: DbClient, orgId: number): Promise<string | null> {
  const [row] = rowsOf(await client.execute(sql`
    SELECT to_char(LEAST(
      (SELECT min(entry_date) FROM journal_entries WHERE org_id = ${orgId}),
      (SELECT min(invoice_date) FROM sales_invoices WHERE org_id = ${orgId}),
      (SELECT min(invoice_date) FROM purchase_invoices WHERE org_id = ${orgId}),
      (SELECT min(voucher_date) FROM receipt_vouchers WHERE org_id = ${orgId}),
      (SELECT min(voucher_date) FROM payment_vouchers WHERE org_id = ${orgId}),
      (SELECT min(voucher_date) FROM stock_vouchers WHERE org_id = ${orgId})), 'YYYY-MM-DD') AS first
  `));
  return row.first ? String(row.first) : null;
}

type Year = { from: string; to: string; label: string };
const yearBetween = (from: string, to: string): Year => ({ from, to, label: yearLabel(from, to) });

/** The closed years, then the chosen ones, then 12-month ones up to today; each starts the day after the last. */
async function fiscalYears(client: DbClient, orgId: number) {
  const closed = await closedYears(client, orgId);
  const { fiscalFrom, fiscalEnds } = await postingSettings(orgId, client);
  const from = closed.length ? dayAfter(closed[closed.length - 1].end)
    : fiscalFrom ?? `${(await firstMovement(client, orgId) ?? today()).slice(0, 4)}-01-01`;
  const opened: Year[] = [];
  const chosen = fiscalEnds.filter((end) => end > from);
  for (let start = from; chosen.length || !opened.length || start <= today(); start = dayAfter(opened[opened.length - 1].to)) {
    opened.push(yearBetween(start, chosen.shift() ?? moveDay(start, 1, -1)));
  }
  return { closed, opened, open: opened[0], chosenCount: fiscalEnds.filter((end) => end > from).length,
    all: [...closed.map((row): Year => ({ from: row.from, to: row.end, label: row.label })), ...opened] };
}

/** The equity accounts a year's profit can go to, and the one chosen (or recognised by name). */
async function retainedChoices(orgId: number) {
  const equity = await db.query.chartOfAccounts.findMany({
    where: and(eq(chartOfAccounts.orgId, orgId), eq(chartOfAccounts.accountType, 'equity'), eq(chartOfAccounts.isActive, true)),
    columns: { id: true, code: true, name: true, isParent: true, allowPosting: true }, orderBy: (a, { asc }) => [asc(a.code)],
  });
  const equityAccounts = equity.filter((a) => !a.isParent && a.allowPosting !== false).map(({ id, code, name }) => ({ id, code, name }));
  const { retainedAccountId: chosen } = await postingSettings(orgId);
  const retained = equityAccounts.find((a) => a.id === chosen) ?? equityAccounts.find((a) => /محتجز|مرحل|سنوات سابقة/.test(a.name));
  return { equityAccounts, retainedAccountId: retained?.id ?? null };
}

/** What closing the year would enter, and what still stands in its way. */
async function yearResult(client: DbClient, orgId: number, end: string) {
  const accounts = rowsOf(await client.execute(sql`
    SELECT a.id, a.code, a.name, a.account_type,
           (CASE WHEN a.opening_balance_type = 'credit' THEN -1 ELSE 1 END) * COALESCE(a.opening_balance, 0)
             + COALESCE(m.balance, 0) AS balance
    FROM chart_of_accounts a
    LEFT JOIN (
      SELECT l.account_id, sum(l.debit - l.credit) AS balance
      FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id
      WHERE e.org_id = ${orgId} AND e.status = 'posted' AND e.entry_date::date <= ${end}::date
      GROUP BY l.account_id
    ) m ON m.account_id = a.id
    WHERE a.org_id = ${orgId} AND a.account_type = ANY(${sql.param([...PROFIT_TYPES])}::text[])
    ORDER BY a.code
  `)).map((row) => ({
    id: Number(row.id), code: String(row.code), name: String(row.name),
    isRevenue: ['revenue', 'income'].includes(String(row.account_type)), balance: Number(Number(row.balance).toFixed(4)),
  })).filter((row) => row.balance !== 0);
  const unbalanced = rowsOf(await client.execute(sql`
    SELECT e.entry_number FROM journal_entries e JOIN journal_entry_lines l ON l.entry_id = e.id
    WHERE e.org_id = ${orgId} AND e.status = 'posted' AND e.entry_date::date <= ${end}::date
    GROUP BY e.id, e.entry_number HAVING abs(sum(l.debit) - sum(l.credit)) > 0.01 LIMIT 20
  `)).map((row) => String(row.entry_number));
  const { documents, excluded } = await periodDocuments(orgId, {
    fromDate: '1900-01-01', toDate: end, typeOrder: [...POSTING_KINDS], grouping: 'by_type',
  });
  const waiting = [
    ...documents.map((doc) => ({ number: doc.number, day: doc.day, type: doc.type, reason: 'لم يُرحَّل بعد' })),
    // A type that is never posted cannot hold the year back.
    ...excluded.filter((doc) => !doc.reason.startsWith('الترحيل ممنوع')).map((doc) => ({ number: doc.number, day: doc.day, type: doc.type, reason: doc.reason })),
  ];
  const total = (rows: typeof accounts) => rows.reduce((sum, row) => sum + row.balance, 0);
  const revenue = 0 - total(accounts.filter((row) => row.isRevenue));
  const expenses = total(accounts.filter((row) => !row.isRevenue));
  return { accounts, revenue, expenses, netProfit: revenue - expenses, waiting, unbalanced };
}

const locked = <T>(orgId: number, work: (tx: DbClient) => Promise<T>) => db.transaction(async (tx) => {
  await tx.execute(sql`SELECT 1 FROM organizations WHERE id = ${orgId} FOR UPDATE`);
  await assertCenter(tx);
  return work(tx);
});

export const fiscalPeriodsRouter = router({
  years: protectedProcedure.query(async ({ ctx }) => (await fiscalYears(db, ctx.user.orgId)).all.map(({ from, to }) => ({ from, to })).reverse()),

  /**
   * Changes the dates of the open year that ends on `end`. Only the first year
   * ever chooses its start. Later 12-month years move along; others keep their end.
   */
  setYearDates: adminProcedure.input(z.object({ end: day, from: day, to: day })).mutation(({ ctx, input }) => locked(ctx.user.orgId, async (tx) => {
    const { id: userId, orgId } = ctx.user;
    const { closed, opened, chosenCount } = await fiscalYears(tx, orgId);
    const index = opened.findIndex((row) => row.to === input.end);
    if (index < 0) throw refuse('السنة مقفولة أو تواريخها اتغيّرت؛ افتح الشاشة من جديد');
    if (input.from !== opened[index].from && (index || closed.length)) throw refuse(`السنة لازم تبدأ ${opened[index].from}، اليوم اللي بعد السنة اللي قبلها`);
    const from = index ? opened[0].from : input.from;
    const ends = opened.slice(0, index).map((row) => row.to);
    let start = input.from;
    for (const row of opened.slice(index, Math.max(chosenCount, index + 1))) {
      const changed = row === opened[index];
      const to = changed ? input.to : row.to === moveDay(row.from, 1, -1) ? moveDay(start, 1, -1) : row.to;
      const name = changed ? '' : ` اللي بعدها (تنتهي ${to})`;
      if (to <= start) throw refuse(`نهاية السنة${name} لازم تكون بعد بدايتها ${start}`);
      if (to >= moveDay(start, 0, 550)) throw refuse(`السنة${name} ما تزيدش عن 18 شهر`);
      ends.push(to);
      start = dayAfter(to);
    }
    const first = await firstMovement(tx, orgId);
    if (!closed.length && first && first < from) throw refuse(`فيه مستند بتاريخ ${first}، قبل بداية السنة ${from}`);
    await setFiscalDates(tx, orgId, userId, from, ends);
    return { success: true };
  })),

  /** One more year of 12 months after the last; its dates can then be changed. */
  addYear: adminProcedure.mutation(({ ctx }) => locked(ctx.user.orgId, async (tx) => {
    const { opened } = await fiscalYears(tx, ctx.user.orgId);
    if (opened.length >= 10) throw refuse('فيه 10 سنين مفتوحة؛ اقفل القديمة الأول');
    const ends = opened.map((row) => row.to);
    await setFiscalDates(tx, ctx.user.orgId, ctx.user.id, opened[0].from, [...ends, moveDay(dayAfter(ends[ends.length - 1]), 1, -1)]);
    return { success: true };
  })),

  /** Takes the last year off the list, while it has not started. */
  removeYear: adminProcedure.input(z.object({ end: day })).mutation(({ ctx, input }) => locked(ctx.user.orgId, async (tx) => {
    const { opened } = await fiscalYears(tx, ctx.user.orgId);
    const last = opened[opened.length - 1];
    if (last.to !== input.end || opened.length < 2 || last.from <= today()) throw refuse('تُحذف آخر سنة بس، وقبل ما تبدأ');
    await setFiscalDates(tx, ctx.user.orgId, ctx.user.id, opened[0].from, opened.slice(0, -1).map((row) => row.to));
    return { success: true };
  })),

  list: protectedProcedure.query(async ({ ctx }) => {
    const { orgId } = ctx.user;
    const [{ closed, opened, open, all }, { closedUntil }] = await Promise.all([fiscalYears(db, orgId), postingSettings(orgId)]);
    const years = all.map((row) => {
      const closing = closed.find((c) => c.end === row.to);
      return {
        ...row, isClosed: !!closing, netProfit: closing?.netProfit ?? null, entryId: closing?.entryId ?? null, entryNumber: closing?.entryNumber ?? null,
        canClose: row.to === open.to, canReopen: !!closing && closing === closed.at(-1),
        canSetStart: !closed.length && row.to === open.to, canRemove: opened.length > 1 && row.to === opened[opened.length - 1].to && row.from > today(),
      };
    }).reverse();
    return { years, closedUntil, ...await retainedChoices(orgId), today: today(), canEdit: ctx.user.role === 'admin' || ctx.user.role === 'superadmin' };
  }),

  setRetainedAccount: adminProcedure.input(z.object({ accountId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    await setRetainedAccount(db, ctx.user.orgId, ctx.user.id, input.accountId);
    return { success: true };
  }),

  /** Locks every day up to the end of the month. */
  closeMonth: adminProcedure.input(z.object({ month })).mutation(({ ctx, input }) => locked(ctx.user.orgId, async (tx) => {
    const end = lastDay(input.month);
    if (end >= today()) throw refuse('الشهر لسه ما انتهاش');
    const { closedUntil } = await postingSettings(ctx.user.orgId, tx);
    if (closedUntil && closedUntil >= end) throw refuse('الشهر مقفول بالفعل');
    const { documents } = await periodDocuments(ctx.user.orgId, { fromDate: '1900-01-01', toDate: end, typeOrder: [...POSTING_KINDS], grouping: 'by_type' });
    if (documents.length) throw refuse(`فيه ${documents.length} مستند لم يُرحَّل حتى ${end}، أولها ${documents[0].number}. رحّلها الأول`);
    await setClosedUntil(tx, ctx.user.orgId, ctx.user.id, end);
    return { success: true };
  })),

  /** Opens the month and every month after it. */
  openMonth: adminProcedure.input(z.object({ month })).mutation(({ ctx, input }) => locked(ctx.user.orgId, async (tx) => {
    const lastEnd = (await closedYears(tx, ctx.user.orgId)).at(-1)?.end ?? '';
    if (lastEnd >= lastDay(input.month)) throw refuse('السنة مقفولة؛ افتح السنة أولًا');
    const { closedUntil } = await postingSettings(ctx.user.orgId, tx);
    // A year can end inside the month: its own days stay closed.
    const keep = [dayBefore(`${input.month}-01`), lastEnd].sort()[1];
    if (!closedUntil || closedUntil <= keep) throw refuse('الشهر مفتوح بالفعل');
    await setClosedUntil(tx, ctx.user.orgId, ctx.user.id, keep);
    return { success: true };
  })),

  preview: protectedProcedure.input(z.object({ end: day })).query(async ({ ctx, input: { end } }) => {
    const { orgId } = ctx.user;
    const { accounts: _accounts, ...result } = await yearResult(db, orgId, end);
    return {
      ...result, waitingCount: result.waiting.length, waiting: result.waiting.slice(0, 100),
      hasEnded: today() > end, opensOn: dayAfter(end),
      ...await retainedChoices(orgId),
    };
  }),

  closeYear: adminProcedure
    .input(z.object({
      end: day, retainedAccountId: z.number().int().positive(),
      journalId: z.number().int().positive().nullish(), // the entry book that numbers it
      description: z.string().trim().max(500).optional(),
    }))
    .mutation(({ ctx, input }) => locked(ctx.user.orgId, async (tx) => {
      const { id: userId, orgId } = ctx.user;
      const { end } = input;
      const { closedUntil } = await postingSettings(orgId, tx);
      const { closed, opened, open, all, chosenCount } = await fiscalYears(tx, orgId);
      const chosen = all.find((row) => row.to === end);
      if (!chosen) throw refuse('تواريخ السنة اتغيّرت؛ افتح الشاشة من جديد');
      const { label } = chosen;
      if (today() <= end) throw refuse(`سنة ${label} لسه ما انتهتش؛ تُقفل من ${dayAfter(end)}`);
      if (closed.some((row) => row.end === end)) throw refuse('السنة مقفولة بالفعل');
      if (end !== open.to) throw refuse(`اقفل سنة ${open.label} أولًا`);
      if (input.journalId) {
        const book = await tx.query.documentJournals.findFirst({ where: and(eq(documentJournals.id, input.journalId), eq(documentJournals.orgId, orgId)) });
        if (book?.docType !== 'journal_entry') throw refuse('دفتر القيد غير صحيح');
      }
      await setRetainedAccount(tx, orgId, userId, input.retainedAccountId);
      const retained = (await tx.query.chartOfAccounts.findFirst({ where: and(eq(chartOfAccounts.id, input.retainedAccountId), eq(chartOfAccounts.orgId, orgId)) }))!;
      // Locked before counting, so nothing can be saved into the year meanwhile.
      await setClosedUntil(tx, orgId, userId, closedUntil && closedUntil > end ? closedUntil : end);
      const result = await yearResult(tx, orgId, end);
      if (result.waiting.length) throw refuse(`فيه ${result.waiting.length} مستند لم يُرحَّل حتى ${end}؛ رحّلها أو احذفها أولًا`);
      if (result.unbalanced.length) throw refuse(`قيود غير متوازنة: ${result.unbalanced.join('، ')}`);
      await enterPostingMode(tx);
      const line = (account: { id: number; code: string; name: string }, credit: number) => ({
        accountId: account.id, accountCode: account.code, accountName: account.name, description: `إقفال سنة ${label}`,
        debit: credit < 0 ? (-credit).toFixed(4) : '0', credit: credit > 0 ? credit.toFixed(4) : '0',
      });
      const entry = result.accounts.length ? await insertJournalEntry({
        orgId, userId, date: new Date(`${end}T00:00:00Z`), journalId: input.journalId, description: input.description || `قيد إقفال سنة ${label}`, reference: label,
        sourceDocType: YEAR_CLOSING, sourceDocId: Number(end.replaceAll('-', '')), sourceDocNumber: label, tx,
        lines: [...result.accounts.map((account) => line(account, account.balance)),
          ...(Math.abs(result.netProfit) >= 0.0001 ? [line(retained, result.netProfit)] : [])],
      }) : null;
      await tx.execute(sql`
        INSERT INTO fiscal_year_closings (org_id, starts_on, ends_on, journal_entry_id, retained_account_id, net_profit, closed_by)
        VALUES (${orgId}, ${open.from}::date, ${end}::date, ${entry?.id ?? null}, ${retained.id}, ${result.netProfit.toFixed(4)}, ${userId})
      `);
      await setFiscalDates(tx, orgId, userId, null, opened.slice(1, chosenCount).map((row) => row.to));
      return { netProfit: result.netProfit, entryNumber: entry?.entryNumber ?? null };
    })),

  /** Takes the closing entry back and opens the year. Only the last closed one. */
  reopenYear: adminProcedure.input(z.object({ end: day })).mutation(({ ctx, input }) => locked(ctx.user.orgId, async (tx) => {
    const { id: userId, orgId } = ctx.user;
    const { closed, opened, chosenCount } = await fiscalYears(tx, orgId);
    const last = closed.at(-1);
    if (!last || !closed.some((row) => row.end === input.end)) throw refuse('السنة مفتوحة بالفعل');
    if (last.end !== input.end) throw refuse(`افتح سنة ${last.label} أولًا`);
    await enterPostingMode(tx);
    await tx.execute(sql`DELETE FROM fiscal_year_closings WHERE org_id = ${orgId} AND ends_on = ${input.end}::date`);
    if (last.entryId) await tx.delete(journalEntries).where(and(eq(journalEntries.id, last.entryId), eq(journalEntries.orgId, orgId)));
    await setClosedUntil(tx, orgId, userId, closed.at(-2)?.end ?? null);
    await setFiscalDates(tx, orgId, userId, last.from, [last.end, ...opened.slice(0, chosenCount).map((row) => row.to)]);
    return { success: true };
  })),
});
