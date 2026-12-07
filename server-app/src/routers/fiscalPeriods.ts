import { z } from 'zod';
import { and, eq, sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { router, protectedProcedure, adminProcedure } from '../trpc.js';
import { db } from '../db.js';
import { chartOfAccounts, documentJournals, journalEntries } from '../schema.js';
import { insertJournalEntry, type DbClient } from '../services/PostingEngine.js';
import { assertCenter, POSTING_KINDS, postingSettings, rowsOf } from '../services/postingPipeline.js';
import { enterPostingMode } from '../services/postingMode.js';
import { closedYears, fiscalYear, fiscalYearOf, PROFIT_TYPES, setRetainedAccount, YEAR_CLOSING } from '../services/fiscalYears.js';
import { periodDocuments } from './dailyPosting.js';

/**
 * Months are closed in order, as one date everything up to it is locked by.
 * A year is closed once its documents are posted: one entry on its last day takes
 * revenue and expenses to retained earnings. The other balances simply go on.
 */

const refuse = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });
const year = z.number().int().min(2000).max(2100);
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const today = () => new Date().toLocaleDateString('en-CA');
const lastDay = (value: string) => {
  const [y, m] = value.split('-').map(Number);
  return `${value}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};
const shift = (value: string, days: number) => new Date(Date.parse(`${value}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const dayBefore = (value: string) => shift(value, -1);
const dayAfter = (value: string) => shift(value, 1);

const setClosedUntil = (tx: DbClient, orgId: number, userId: number, closedUntil: string | null) => tx.execute(sql`
  INSERT INTO posting_settings (org_id, closed_until, updated_by) VALUES (${orgId}, ${closedUntil}::date, ${userId})
  ON CONFLICT (org_id) DO UPDATE SET closed_until = EXCLUDED.closed_until, updated_by = EXCLUDED.updated_by, updated_at = now()
`);

/** The first year not closed yet, from the oldest recorded movement. */
async function openYear(client: DbClient, orgId: number): Promise<{ first: number; open: number }> {
  const [row] = rowsOf(await client.execute(sql`
    SELECT to_char(LEAST(
      (SELECT min(entry_date) FROM journal_entries WHERE org_id = ${orgId}),
      (SELECT min(invoice_date) FROM sales_invoices WHERE org_id = ${orgId}),
      (SELECT min(invoice_date) FROM purchase_invoices WHERE org_id = ${orgId}),
      (SELECT min(voucher_date) FROM receipt_vouchers WHERE org_id = ${orgId}),
      (SELECT min(voucher_date) FROM payment_vouchers WHERE org_id = ${orgId}),
      (SELECT min(voucher_date) FROM stock_vouchers WHERE org_id = ${orgId})), 'YYYY-MM-DD') AS first
  `));
  const closed = await closedYears(client, orgId);
  const { fiscalStartMonth } = await postingSettings(orgId, client);
  const first = Math.min(fiscalYearOf(String(row.first ?? today()), fiscalStartMonth), closed[0]?.year ?? 9999);
  return { first, open: closed.length ? closed[closed.length - 1].year + 1 : first };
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
  startMonth: protectedProcedure.query(async ({ ctx }) => (await postingSettings(ctx.user.orgId)).fiscalStartMonth),

  /** Closed years keep their days, so this changes only while none is closed. */
  setStartMonth: adminProcedure.input(z.object({ month: z.number().int().min(1).max(12) })).mutation(({ ctx, input }) => locked(ctx.user.orgId, async (tx) => {
    const last = (await closedYears(tx, ctx.user.orgId)).at(-1);
    if (last) throw refuse(`سنة ${last.label} مقفولة؛ بداية السنة المالية تتغير لما تكون كل السنين مفتوحة`);
    await tx.execute(sql`
      INSERT INTO posting_settings (org_id, fiscal_start_month, updated_by) VALUES (${ctx.user.orgId}, ${input.month}, ${ctx.user.id})
      ON CONFLICT (org_id) DO UPDATE SET fiscal_start_month = EXCLUDED.fiscal_start_month, updated_by = EXCLUDED.updated_by, updated_at = now()
    `);
    return { success: true };
  })),

  list: protectedProcedure.query(async ({ ctx }) => {
    const { orgId } = ctx.user;
    const [{ first, open }, closed, { closedUntil, fiscalStartMonth }] = await Promise.all([openYear(db, orgId), closedYears(db, orgId), postingSettings(orgId)]);
    const years = [];
    for (let value = Math.max(fiscalYearOf(today(), fiscalStartMonth), open); value >= first; value--) {
      const closing = closed.find((row) => row.year === value);
      years.push({
        year: value, ...fiscalYear(value, fiscalStartMonth), isClosed: !!closing, netProfit: closing?.netProfit ?? null, entryId: closing?.entryId ?? null, entryNumber: closing?.entryNumber ?? null,
        canClose: value === open, canReopen: !!closing && value === closed[closed.length - 1].year,
      });
    }
    return { years, closedUntil, startMonth: fiscalStartMonth, canChangeStart: !closed.length, ...await retainedChoices(orgId), today: today(), canEdit: ctx.user.role === 'admin' || ctx.user.role === 'superadmin' };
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
    if ((await closedYears(tx, ctx.user.orgId)).some((row) => row.end >= `${input.month}-01`)) {
      throw refuse('السنة مقفولة؛ افتح السنة أولًا');
    }
    const { closedUntil } = await postingSettings(ctx.user.orgId, tx);
    const start = `${input.month}-01`;
    if (!closedUntil || closedUntil < start) throw refuse('الشهر مفتوح بالفعل');
    await setClosedUntil(tx, ctx.user.orgId, ctx.user.id, dayBefore(start));
    return { success: true };
  })),

  preview: protectedProcedure.input(z.object({ year })).query(async ({ ctx, input }) => {
    const { orgId } = ctx.user;
    const { to: end } = fiscalYear(input.year, (await postingSettings(orgId)).fiscalStartMonth);
    const { accounts: _accounts, ...result } = await yearResult(db, orgId, end);
    return {
      ...result, waitingCount: result.waiting.length, waiting: result.waiting.slice(0, 100),
      hasEnded: today() > end, opensOn: dayAfter(end),
      ...await retainedChoices(orgId),
    };
  }),

  closeYear: adminProcedure
    .input(z.object({
      year, retainedAccountId: z.number().int().positive(),
      journalId: z.number().int().positive().nullish(), // the entry book that numbers it
      description: z.string().trim().max(500).optional(),
    }))
    .mutation(({ ctx, input }) => locked(ctx.user.orgId, async (tx) => {
      const { id: userId, orgId } = ctx.user;
      const { closedUntil, fiscalStartMonth } = await postingSettings(orgId, tx);
      const { to: end, label } = fiscalYear(input.year, fiscalStartMonth);
      if (today() <= end) throw refuse(`سنة ${label} لسه ما انتهتش؛ تُقفل من ${dayAfter(end)}`);
      const { open } = await openYear(tx, orgId);
      if (input.year !== open) throw refuse(input.year < open ? 'السنة مقفولة بالفعل' : `اقفل سنة ${fiscalYear(open, fiscalStartMonth).label} أولًا`);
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
        sourceDocType: YEAR_CLOSING, sourceDocId: input.year, sourceDocNumber: label, tx,
        lines: [...result.accounts.map((account) => line(account, account.balance)),
          ...(Math.abs(result.netProfit) >= 0.0001 ? [line(retained, result.netProfit)] : [])],
      }) : null;
      await tx.execute(sql`
        INSERT INTO fiscal_year_closings (org_id, year, journal_entry_id, retained_account_id, net_profit, closed_by)
        VALUES (${orgId}, ${input.year}, ${entry?.id ?? null}, ${retained.id}, ${result.netProfit.toFixed(4)}, ${userId})
      `);
      return { netProfit: result.netProfit, entryNumber: entry?.entryNumber ?? null };
    })),

  /** Takes the closing entry back and opens the year. Only the last closed one. */
  reopenYear: adminProcedure.input(z.object({ year })).mutation(({ ctx, input }) => locked(ctx.user.orgId, async (tx) => {
    const { id: userId, orgId } = ctx.user;
    const closed = await closedYears(tx, orgId);
    const last = closed.at(-1);
    if (!last || last.year < input.year || !closed.some((row) => row.year === input.year)) throw refuse('السنة مفتوحة بالفعل');
    if (last.year !== input.year) throw refuse(`افتح سنة ${last.label} أولًا`);
    await enterPostingMode(tx);
    await tx.execute(sql`DELETE FROM fiscal_year_closings WHERE org_id = ${orgId} AND year = ${input.year}`);
    if (last.entryId) await tx.delete(journalEntries).where(and(eq(journalEntries.id, last.entryId), eq(journalEntries.orgId, orgId)));
    await setClosedUntil(tx, orgId, userId, closed.at(-2)?.end ?? null);
    return { success: true };
  })),
});
