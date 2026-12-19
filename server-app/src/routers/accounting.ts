import { z } from 'zod';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { chartOfAccounts, currencies, documentJournals, journalEntries, journalEntryLines, pendingAccountMovements } from '../schema.js';
import { eq, and, asc, gte, lte, sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { closedYears, PROFIT_TYPES, YEAR_CLOSING } from '../services/fiscalYears.js';
import { rightsOf } from '../lib/permissions.js';
import { cashAccountIds } from '../services/cashAccounts.js';
import { branchMovements } from '../services/branchCurrency.js';
import { baseCurrencyCode, branchCurrency } from '../services/baseCurrency.js';

/** A cost centre and the centres under it, as journal lines keep them (ids as text); null for none chosen. */
async function centresUnder(orgId: number, costCenterId: number | undefined): Promise<string[] | null> {
  if (!costCenterId) return null;
  const { rows } = await db.execute(sql`
    WITH RECURSIVE tree AS (SELECT id FROM cost_centers WHERE id = ${costCenterId} AND org_id = ${orgId}
      UNION SELECT c.id FROM cost_centers c JOIN tree t ON c.parent_id = t.id WHERE c.org_id = ${orgId})
    SELECT id::text AS id FROM tree`);
  const ids = (rows as Array<{ id: string }>).map((row) => row.id);
  if (!ids.length) throw new TRPCError({ code: 'BAD_REQUEST', message: 'مركز التكلفة غير موجود' });
  return ids;
}

export const accountingRouter = router({
  /** Saved documents whose entries are not posted yet. */
  unpostedCount: protectedProcedure
    .input(z.object({ fromDate: z.date().optional(), toDate: z.date() }))
    .query(async ({ ctx, input }) => {
      const p = pendingAccountMovements;
      const [row] = await db.select({ count: sql<number>`count(DISTINCT (${p.sourceDocType}, ${p.sourceDocId}))::int` }).from(p).where(and(
        eq(p.orgId, ctx.user.orgId), eq(p.status, 'unposted'), lte(p.movementDate, new Date(input.toDate.getTime() + 86399999)),
        input.fromDate ? gte(p.movementDate, input.fromDate) : undefined,
      ));
      return row.count;
    }),

  trialBalance: protectedProcedure
    .input(z.object({
      fromDate:     z.date().optional(),
      toDate:       z.date().optional(),
      costCenterId: z.number().optional(),
      warehouseId:  z.number().optional(), // one branch
      currency:     z.string().optional(), // shown in it; the base currency when left out
      postedOnly:   z.boolean().optional(),
    }))
    .query(async ({ ctx, input }) => {
      const { fromDate, toDate } = input;
      // A user of some branches sees one of them, never the whole organization.
      const { branches } = await rightsOf(ctx.user);
      const warehouseId = branches.length && !branches.includes(input.warehouseId ?? 0) ? branches[0] : input.warehouseId;
      const endOfDay = (d: Date) => new Date(d.getTime() + 86399999);
      const orgId = ctx.user.orgId;
      const shown = input.currency && input.currency !== await baseCurrencyCode(db, orgId)
        ? await db.query.currencies.findFirst({ where: and(eq(currencies.orgId, orgId), eq(currencies.code, input.currency)) })
        : undefined;
      // A branch shown in its own currency needs no conversion: its documents are in it.
      const native = !!warehouseId && !!shown && await branchCurrency(db, orgId, warehouseId) === shown.code;
      const rate = shown && !native ? Number(shown.exchangeRate) : 1;
      // A cost centre takes in the centres under it; only lines given one of them count (saved documents carry none).
      const centres = await centresUnder(orgId, input.costCenterId);
      const inCentre = centres ? sql`l.cc = ANY(${`{${centres.join(',')}}`}::text[])` : sql`true`;

      const [accounts, branchLines, books] = await Promise.all([
        db.select({
          id:                 chartOfAccounts.id,
          code:               chartOfAccounts.code,
          name:               chartOfAccounts.name,
          nature:             chartOfAccounts.nature,
          isParent:           chartOfAccounts.isParent,
          level:              chartOfAccounts.level,
          parentId:           chartOfAccounts.parentId,
          accountType:        chartOfAccounts.accountType,
          openingBalance:     chartOfAccounts.openingBalance,
          openingBalanceType: chartOfAccounts.openingBalanceType,
          isActive:           chartOfAccounts.isActive,
        }).from(chartOfAccounts)
          .where(eq(chartOfAccounts.orgId, ctx.user.orgId))
          .orderBy(asc(chartOfAccounts.code)),
        warehouseId ? branchMovements(db, orgId, warehouseId, native, input.postedOnly) : [],
        db.select({ cashAccountId: documentJournals.cashAccountId }).from(documentJournals).where(eq(documentJournals.orgId, ctx.user.orgId)),
      ]);

      // What each account brought into cash (or took out of it): the other side
      // of the period's entries that touch a safe or a bank.
      const cashIds = cashAccountIds(accounts, books.flatMap(b => b.cashAccountId ?? []));
      const inPeriod = branchLines.filter(l => (!fromDate || l.entryDate >= fromDate) && (!toDate || l.entryDate <= endOfDay(toDate)));
      const cashEntries = new Set(inPeriod.filter(l => l.accountId && cashIds.has(l.accountId)).map(l => l.entryKey));
      const cashFlow = new Map<number, number>();
      for (const l of inPeriod) {
        if (!l.accountId || cashIds.has(l.accountId) || !cashEntries.has(l.entryKey)) continue;
        cashFlow.set(l.accountId, (cashFlow.get(l.accountId) ?? 0) + Number(l.credit ?? 0) - Number(l.debit ?? 0));
      }

      type Agg = { priorD: number; priorC: number; moveD: number; moveC: number };
      const agg = new Map<number, Agg>();

      // The whole organization is summed in the database, not line by line here: an account's
      // amounts before the period and in it, and its share of the entries that touch cash.
      if (!warehouseId) {
        const from = fromDate ? sql`${fromDate.toISOString()}::timestamp` : null;
        const to = toDate ? sql`${endOfDay(toDate).toISOString()}::timestamp` : null;
        const within = sql`(${from ? sql`date >= ${from}` : sql`true`} AND ${to ? sql`date <= ${to}` : sql`true`})`;
        const cash = cashIds.size ? sql`account_id IN (${sql.join([...cashIds].map(id => sql`${id}`), sql`, `)})` : sql`false`;
        const { rows } = await db.execute(sql`
          WITH lines AS (
            SELECT 'e' || e.id AS entry, l.account_id, l.debit, l.credit, e.entry_date AS date, e.source_doc_type IS NOT DISTINCT FROM ${YEAR_CLOSING} AS closing, l.cost_center AS cc
            FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id AND e.org_id = ${orgId} AND e.status = 'posted'
            WHERE l.org_id = ${orgId}
            UNION ALL
            SELECT source_doc_type || source_doc_id, account_id, debit, credit, movement_date, false, NULL::varchar
            FROM pending_account_movements WHERE org_id = ${orgId} AND status = 'unposted' AND ${!input.postedOnly}
          ), through_cash AS (SELECT DISTINCT entry FROM lines WHERE ${cash} AND ${within})
          -- A closed year still shows its own revenue and expenses; the closing entry counts from the next year on.
          SELECT account_id, COALESCE(bool_or(counts), false) AS seen,
                 sum(debit) FILTER (WHERE counts AND prior) AS prior_d, sum(credit) FILTER (WHERE counts AND prior) AS prior_c,
                 sum(debit) FILTER (WHERE counts AND within) AS move_d, sum(credit) FILTER (WHERE counts AND within) AS move_c,
                 sum(credit - debit) FILTER (WHERE within AND via_cash) AS cash
          FROM (SELECT l.account_id, l.debit, l.credit, ${within} AS within, ${from ? sql`date < ${from}` : sql`false`} AS prior,
                       NOT (closing AND ${from ? sql`date >= ${from}` : sql`false`}) AS counts, t.entry IS NOT NULL AS via_cash
                FROM lines l LEFT JOIN through_cash t ON t.entry = l.entry WHERE l.account_id IS NOT NULL AND ${inCentre}) x
          GROUP BY account_id
        `) as unknown as { rows: Array<Record<string, string | boolean | null>> };
        for (const row of rows) {
          const id = Number(row.account_id);
          if (row.seen) agg.set(id, { priorD: Number(row.prior_d ?? 0), priorC: Number(row.prior_c ?? 0), moveD: Number(row.move_d ?? 0), moveC: Number(row.move_c ?? 0) });
          if (row.cash !== null && !cashIds.has(id)) cashFlow.set(id, Number(row.cash));
        }
      }

      // Closing entries belong to no branch, so a branch's profit of closed years
      // is moved to retained earnings here.
      const closings = warehouseId && fromDate ? await closedYears(db, orgId) : [];
      const profitAccounts = new Set(accounts.filter(a => (PROFIT_TYPES as readonly string[]).includes(a.accountType)).map(a => a.id));
      for (const ln of branchLines) {
        if (centres && (!ln.costCenter || !centres.includes(ln.costCenter))) continue;
        if (ln.accountId && closings.length && ln.entryDate < fromDate! && profitAccounts.has(ln.accountId)) {
          const closing = closings.find(c => endOfDay(new Date(c.end)) >= ln.entryDate && new Date(c.end) < fromDate!);
          if (closing) ln.accountId = closing.retainedAccountId;
        }
        if (!ln.accountId) continue;
        const d  = parseFloat(ln.debit  ?? '0');
        const cr = parseFloat(ln.credit ?? '0');
        const dt = ln.entryDate;

        const isPrior    = fromDate ? dt < fromDate : false;
        const isInPeriod = fromDate
          ? dt >= fromDate && (!toDate || dt <= endOfDay(toDate))
          : (!toDate || dt <= endOfDay(toDate));

        if (!agg.has(ln.accountId)) agg.set(ln.accountId, { priorD: 0, priorC: 0, moveD: 0, moveC: 0 });
        const a = agg.get(ln.accountId)!;
        if (isPrior)         { a.priorD += d; a.priorC += cr; }
        else if (isInPeriod) { a.moveD  += d; a.moveC  += cr; }
      }

      // A stopped account still shows while it has amounts.
      return accounts.filter(acc => acc.isActive || agg.has(acc.id) || (!warehouseId && !centres && Number(acc.openingBalance))).map(acc => {
        const a          = agg.get(acc.id);
        // Accounts' opening balances belong to the organization, not to a branch nor to a cost centre.
        const schemaOpen = warehouseId || centres ? 0 : parseFloat(acc.openingBalance ?? '0');
        let openD = acc.openingBalanceType === 'debit'  ? schemaOpen : 0;
        let openC = acc.openingBalanceType === 'credit' ? schemaOpen : 0;
        if (a) { openD += a.priorD; openC += a.priorC; }
        const moveD    = (a?.moveD ?? 0) / rate;
        const moveC    = (a?.moveC ?? 0) / rate;
        const netOpen  = (openD - openC) / rate;
        const netClose = netOpen + moveD - moveC;
        return {
          accountId:          acc.id,
          code:               acc.code,
          name:               acc.name,
          nature:             acc.nature ?? 'debit',
          isParent:           acc.isParent ?? false,
          level:              acc.level,
          parentId:           acc.parentId ?? null,
          accountType:        acc.accountType,
          openingBalance:     Math.abs(netOpen),
          openingBalanceType: netOpen  >= 0 ? 'debit' : 'credit',
          movementDebit:      moveD,
          movementCredit:     moveC,
          closingBalance:     Math.abs(netClose),
          closingBalanceType: netClose >= 0 ? 'debit' : 'credit',
          isCash:             cashIds.has(acc.id),
          cashFlow:           (cashFlow.get(acc.id) ?? 0) / rate,
        };
      });
    }),

  /** The balance brought forward, then opening entries, then the rest by date. */
  accountStatement: protectedProcedure
    .input(z.object({
      accountId: z.number(),
      fromDate:  z.date().optional(),
      toDate:    z.date().optional(),
      /** Leaves out saved documents not posted yet («تضمين الحركات غير المرحلة» unchecked). */
      postedOnly: z.boolean().optional(),
      /** The trial balance's scope, carried into its account's statement: one branch, a cost centre, a currency. */
      warehouseId:  z.number().optional(),
      costCenterId: z.number().optional(),
      currency:     z.string().optional(),
    }))
    .query(async ({ ctx, input }) => {
      const { accountId, fromDate, toDate } = input;
      const orgId = ctx.user.orgId;
      const { branches } = await rightsOf(ctx.user);
      const warehouseId = branches.length && !branches.includes(input.warehouseId ?? 0) ? branches[0] : input.warehouseId;
      const centres = await centresUnder(orgId, input.costCenterId);
      const shown = input.currency && input.currency !== await baseCurrencyCode(db, orgId)
        ? await db.query.currencies.findFirst({ where: and(eq(currencies.orgId, orgId), eq(currencies.code, input.currency)) })
        : undefined;
      const rate = shown ? Number(shown.exchangeRate) || 1 : 1;
      // A branch's movements of this account, as the trial balance counts them: what its rows may show.
      const branchOwn = warehouseId
        ? (await branchMovements(db, orgId, warehouseId, false, input.postedOnly)).filter((l) => l.accountId === accountId && (!centres || (l.costCenter !== null && centres.includes(l.costCenter))))
        : null;
      const inBranch = branchOwn ? new Set(branchOwn.map((l) => l.entryKey)) : null;
      const withSaved = !input.postedOnly;
      const endOfDay = (d: Date) => new Date(d.getTime() + 86399999);

      const conds: ReturnType<typeof eq>[] = [
        eq(journalEntryLines.accountId, accountId),
        eq(journalEntryLines.orgId, ctx.user.orgId),
        eq(journalEntries.status, 'posted'),
      ];
      if (fromDate) conds.push(gte(journalEntries.entryDate, fromDate) as any);
      if (toDate)   conds.push(lte(journalEntries.entryDate, endOfDay(toDate)) as any);

      const lines = await db.select({
        entryId:       journalEntryLines.entryId,
        entryDate:     journalEntries.entryDate,
        entryNumber:   journalEntries.entryNumber,
        reference:     journalEntries.reference,
        sourceDocType: journalEntries.sourceDocType,
        description:   journalEntries.description,
        lineDesc:      journalEntryLines.description,
        debit:         journalEntryLines.debit,
        credit:        journalEntryLines.credit,
        costCenter:    journalEntryLines.costCenter,
        bookType:      documentJournals.docType,
      }).from(journalEntryLines)
        .innerJoin(journalEntries, and(
          eq(journalEntries.id, journalEntryLines.entryId),
          eq(journalEntries.orgId, ctx.user.orgId),
        ))
        .leftJoin(documentJournals, eq(documentJournals.id, journalEntries.journalId))
        .where(and(...conds))
        .orderBy(asc(journalEntries.entryDate), asc(journalEntries.id))
        .then((all) => all.filter((l) => (!inBranch || inBranch.has(`e${l.entryId}`)) && (!centres || (!!l.costCenter && centres.includes(l.costCenter)))));

      const pendingConds: any[] = [
        eq(pendingAccountMovements.accountId, accountId),
        eq(pendingAccountMovements.orgId, ctx.user.orgId),
        eq(pendingAccountMovements.status, 'unposted'),
      ];
      if (fromDate) pendingConds.push(gte(pendingAccountMovements.movementDate, fromDate));
      if (toDate) pendingConds.push(lte(pendingAccountMovements.movementDate, endOfDay(toDate)));
      const pending = !withSaved || centres ? [] : (await db.select({
        id: pendingAccountMovements.id,
        sourceDocId: pendingAccountMovements.sourceDocId,
        sourceDocType: pendingAccountMovements.sourceDocType,
        entryDate: pendingAccountMovements.movementDate,
        reference: pendingAccountMovements.sourceDocNumber,
        description: pendingAccountMovements.description,
        debit: pendingAccountMovements.debit,
        credit: pendingAccountMovements.credit,
        bookType: documentJournals.docType,
      }).from(pendingAccountMovements)
        .leftJoin(journalEntries, and(eq(pendingAccountMovements.sourceDocType, 'journal_entry'), eq(journalEntries.id, pendingAccountMovements.sourceDocId)))
        .leftJoin(documentJournals, eq(documentJournals.id, journalEntries.journalId))
        .where(and(...pendingConds))).filter((p) => !inBranch || inBranch.has(`${p.sourceDocType}${p.sourceDocId}`));

      const before = fromDate?.toISOString() ?? '-infinity';
      const { rows: [brought] } = await db.execute(sql`
        SELECT (CASE WHEN a.opening_balance_type = 'credit' THEN -1 ELSE 1 END) * COALESCE(a.opening_balance, 0)
          + COALESCE((SELECT sum(l.debit - l.credit) FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id
              WHERE l.account_id = a.id AND e.org_id = a.org_id AND e.status = 'posted' AND e.entry_date < ${before}::timestamp), 0)
          + COALESCE((SELECT sum(p.debit - p.credit) FROM pending_account_movements p
              WHERE ${withSaved} AND p.account_id = a.id AND p.org_id = a.org_id AND p.status = 'unposted' AND p.movement_date < ${before}::timestamp), 0) AS balance
        FROM chart_of_accounts a WHERE a.id = ${accountId} AND a.org_id = ${ctx.user.orgId}
      `);
      // In a branch or a cost centre, what came before is theirs alone (the account's opening balance belongs to the organization).
      const centreBefore = centres && !branchOwn ? ((await db.execute(sql`
        SELECT COALESCE(sum(l.debit - l.credit), 0) AS balance FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id
        WHERE l.account_id = ${accountId} AND e.org_id = ${orgId} AND e.status = 'posted' AND e.entry_date < ${before}::timestamp
          AND l.cost_center = ANY(${`{${centres.join(',')}}`}::text[])`)).rows[0] as { balance: string }).balance : null;
      const scopedBefore = branchOwn ? branchOwn.filter((l) => fromDate && l.entryDate < fromDate).reduce((sum, l) => sum + Number(l.debit) - Number(l.credit), 0)
        : centreBefore !== null ? Number(centreBefore) : Number(brought?.balance ?? 0);
      const balance = Number((scopedBefore / rate).toFixed(4));

      const docTypeLabel = (src: string | null) => {
        switch (src) {
          case 'sales_invoice':    return 'فاتورة مبيعات';
          case 'sales_return':     return 'مردود مبيعات';
          case 'purchase_invoice': return 'فاتورة مشتريات';
          case 'purchase_return':  return 'مردود مشتريات';
          case 'receipt_voucher':  return 'سند قبض';
          case 'payment_voucher':  return 'سند صرف';
          case YEAR_CLOSING:       return 'قيد إقفال السنة';
          default:                 return 'قيد';
        }
      };

      const isOpening = (l: { bookType: string | null }) => l.bookType === 'opening_entry';
      const rows = [
        ...lines.map(l => ({
          isOpening: isOpening(l),
          entryId:     l.entryId,
          entryDate:   l.entryDate,
          entryNumber: l.entryNumber,
          reference:   l.reference,
          voucherType: isOpening(l) ? 'قيد افتتاحي' : docTypeLabel(l.sourceDocType),
          description: l.lineDesc ?? l.description,
          debit:       (Number(l.debit) / rate).toFixed(4),
          credit:      (Number(l.credit) / rate).toFixed(4),
          status:      'posted' as const,
        })),
        ...pending.map(l => ({
          isOpening: isOpening(l),
          entryId:     null,
          entryDate:   l.entryDate,
          entryNumber: null,
          reference:   l.reference,
          voucherType: isOpening(l) ? 'قيد افتتاحي' : docTypeLabel(l.sourceDocType),
          description: l.description ?? `${docTypeLabel(l.sourceDocType)} ${l.reference}`,
          debit:       (Number(l.debit) / rate).toFixed(4),
          credit:      (Number(l.credit) / rate).toFixed(4),
          status:      'unposted' as const,
        })),
      ].sort((a, b) => Number(b.isOpening) - Number(a.isOpening) || a.entryDate.getTime() - b.entryDate.getTime());
      if (!balance) return rows;
      const firstDay = rows.reduce((first, row) => row.entryDate < first ? row.entryDate : first, new Date());
      return [{
        isOpening: true, entryId: null, entryDate: fromDate ?? firstDay, entryNumber: null, reference: null, voucherType: 'رصيد أول المدة',
        description: null, debit: balance > 0 ? balance.toFixed(4) : '0', credit: balance < 0 ? (-balance).toFixed(4) : '0', status: 'posted' as const,
      }, ...rows];
    }),
});
