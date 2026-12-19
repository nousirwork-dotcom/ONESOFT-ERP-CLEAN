import { z } from 'zod';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { chartOfAccounts, currencies, documentJournals, journalEntries, journalEntryLines, pendingAccountMovements } from '../schema.js';
import { eq, and, asc, gte, lte, sql } from 'drizzle-orm';
import { closedYears, PROFIT_TYPES, YEAR_CLOSING } from '../services/fiscalYears.js';
import { rightsOf } from '../lib/permissions.js';
import { cashAccountIds } from '../services/cashAccounts.js';
import { branchMovements } from '../services/branchCurrency.js';
import { baseCurrencyCode, branchCurrency } from '../services/baseCurrency.js';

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

      const [accounts, allLines, pendingLines, books] = await Promise.all([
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
        warehouseId ? branchMovements(db, orgId, warehouseId, native, input.postedOnly) : db.select({
          entryKey:  sql<string>`'e' || ${journalEntries.id}`,
          accountId: journalEntryLines.accountId,
          debit:     journalEntryLines.debit,
          credit:    journalEntryLines.credit,
          entryDate: journalEntries.entryDate,
          source:    journalEntries.sourceDocType,
        }).from(journalEntryLines)
          .innerJoin(journalEntries, and(
            eq(journalEntries.id, journalEntryLines.entryId),
            eq(journalEntries.status, 'posted'),
            eq(journalEntries.orgId, ctx.user.orgId),
          ))
          .where(eq(journalEntryLines.orgId, ctx.user.orgId)),
        warehouseId || input.postedOnly ? [] : db.select({
          entryKey: sql<string>`${pendingAccountMovements.sourceDocType} || ${pendingAccountMovements.sourceDocId}`,
          accountId: pendingAccountMovements.accountId,
          debit: pendingAccountMovements.debit,
          credit: pendingAccountMovements.credit,
          entryDate: pendingAccountMovements.movementDate,
        }).from(pendingAccountMovements).where(and(
          eq(pendingAccountMovements.orgId, ctx.user.orgId),
          eq(pendingAccountMovements.status, 'unposted'),
        )),
        db.select({ cashAccountId: documentJournals.cashAccountId }).from(documentJournals).where(eq(documentJournals.orgId, ctx.user.orgId)),
      ]);

      // What each account brought into cash (or took out of it): the other side
      // of the period's entries that touch a safe or a bank.
      const cashIds = cashAccountIds(accounts, books.flatMap(b => b.cashAccountId ?? []));
      const inPeriod = [...allLines, ...pendingLines].filter(l => (!fromDate || l.entryDate >= fromDate) && (!toDate || l.entryDate <= endOfDay(toDate)));
      const cashEntries = new Set(inPeriod.filter(l => l.accountId && cashIds.has(l.accountId)).map(l => l.entryKey));
      const cashFlow = new Map<number, number>();
      for (const l of inPeriod) {
        if (!l.accountId || cashIds.has(l.accountId) || !cashEntries.has(l.entryKey)) continue;
        cashFlow.set(l.accountId, (cashFlow.get(l.accountId) ?? 0) + Number(l.credit ?? 0) - Number(l.debit ?? 0));
      }

      type Agg = { priorD: number; priorC: number; moveD: number; moveC: number };
      const agg = new Map<number, Agg>();

      // Closing entries belong to no branch, so a branch's profit of closed years
      // is moved to retained earnings here.
      const closings = warehouseId && fromDate ? await closedYears(db, orgId) : [];
      const profitAccounts = new Set(accounts.filter(a => (PROFIT_TYPES as readonly string[]).includes(a.accountType)).map(a => a.id));
      for (const ln of allLines) {
        if (ln.accountId && closings.length && ln.entryDate < fromDate! && profitAccounts.has(ln.accountId)) {
          const closing = closings.find(c => endOfDay(new Date(c.end)) >= ln.entryDate && new Date(c.end) < fromDate!);
          if (closing) ln.accountId = closing.retainedAccountId;
        }
        if (!ln.accountId) continue;
        // A closed year still shows its own revenue and expenses; the closing
        // entry counts from the next year on.
        if ('source' in ln && ln.source === YEAR_CLOSING && fromDate && ln.entryDate >= fromDate) continue;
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
      for (const ln of pendingLines) {
        if (!ln.accountId) continue;
        const d = parseFloat(ln.debit ?? '0');
        const cr = parseFloat(ln.credit ?? '0');
        const dt = ln.entryDate;
        const isPrior = fromDate ? dt < fromDate : false;
        const isInPeriod = fromDate
          ? dt >= fromDate && (!toDate || dt <= endOfDay(toDate))
          : (!toDate || dt <= endOfDay(toDate));
        if (!agg.has(ln.accountId)) agg.set(ln.accountId, { priorD: 0, priorC: 0, moveD: 0, moveC: 0 });
        const a = agg.get(ln.accountId)!;
        if (isPrior) { a.priorD += d; a.priorC += cr; }
        else if (isInPeriod) { a.moveD += d; a.moveC += cr; }
      }

      // A stopped account still shows while it has amounts.
      return accounts.filter(acc => acc.isActive || agg.has(acc.id) || (!warehouseId && Number(acc.openingBalance))).map(acc => {
        const a          = agg.get(acc.id);
        // Accounts' opening balances belong to the organization, not to a branch.
        const schemaOpen = warehouseId ? 0 : parseFloat(acc.openingBalance ?? '0');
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
    }))
    .query(async ({ ctx, input }) => {
      const { accountId, fromDate, toDate } = input;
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
        bookType:      documentJournals.docType,
      }).from(journalEntryLines)
        .innerJoin(journalEntries, and(
          eq(journalEntries.id, journalEntryLines.entryId),
          eq(journalEntries.orgId, ctx.user.orgId),
        ))
        .leftJoin(documentJournals, eq(documentJournals.id, journalEntries.journalId))
        .where(and(...conds))
        .orderBy(asc(journalEntries.entryDate), asc(journalEntries.id));

      const pendingConds: any[] = [
        eq(pendingAccountMovements.accountId, accountId),
        eq(pendingAccountMovements.orgId, ctx.user.orgId),
        eq(pendingAccountMovements.status, 'unposted'),
      ];
      if (fromDate) pendingConds.push(gte(pendingAccountMovements.movementDate, fromDate));
      if (toDate) pendingConds.push(lte(pendingAccountMovements.movementDate, endOfDay(toDate)));
      const pending = !withSaved ? [] : await db.select({
        id: pendingAccountMovements.id,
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
        .where(and(...pendingConds));

      const before = fromDate?.toISOString() ?? '-infinity';
      const { rows: [brought] } = await db.execute(sql`
        SELECT (CASE WHEN a.opening_balance_type = 'credit' THEN -1 ELSE 1 END) * COALESCE(a.opening_balance, 0)
          + COALESCE((SELECT sum(l.debit - l.credit) FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id
              WHERE l.account_id = a.id AND e.org_id = a.org_id AND e.status = 'posted' AND e.entry_date < ${before}::timestamp), 0)
          + COALESCE((SELECT sum(p.debit - p.credit) FROM pending_account_movements p
              WHERE ${withSaved} AND p.account_id = a.id AND p.org_id = a.org_id AND p.status = 'unposted' AND p.movement_date < ${before}::timestamp), 0) AS balance
        FROM chart_of_accounts a WHERE a.id = ${accountId} AND a.org_id = ${ctx.user.orgId}
      `);
      const balance = Number(Number(brought?.balance ?? 0).toFixed(4));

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
          debit:       l.debit,
          credit:      l.credit,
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
          debit:       l.debit,
          credit:      l.credit,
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
