import { z } from 'zod';
import { assertAssetsFree } from '../services/fixedAssets.js';
import { TRPCError } from '@trpc/server';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { withAccountNow } from '../services/accountNames.js';
import { journalEntries, journalEntryLines, chartOfAccounts, documentJournals, taxDefinitions, analyticCodes, costCenters } from '../schema.js';
import { eq, and, desc, inArray, sql } from 'drizzle-orm';
import { nextEntryNumber, reserveDocumentNumber } from '../services/PostingEngine.js';
import { assertOpenDays, KIND_BOOK_TYPES, postAfterSave, postDocument, unpostDocument } from '../services/postingPipeline.js';
import { assertMayReplace, dropApproval, holdForApproval, withApproval } from '../services/approvals.js';
import { lockManualEntry, removeLiveEffect, saveEntryEffect } from '../services/financialPosting.js';
import { assertFiscalDay } from '../services/fiscalYears.js';

type TaxedLine = { debit?: string; credit?: string; sortOrder?: number; taxId?: number; taxOf?: number };
/** The tax of a line's amount before tax: rounded to the cent, as the entry screen works it out. */
export function lineTax(net: number, rate: number) { return Math.round(net * rate) / 100; }
async function assertLineTaxes(orgId: number, lines: TaxedLine[]) {
  const amount = (l: TaxedLine) => parseFloat(l.debit || '0') || parseFloat(l.credit || '0');
  const side = (l: TaxedLine) => parseFloat(l.debit || '0') > 0 ? 'd' : 'c';
  const taxed = lines.filter(l => l.taxId);
  for (const l of lines) if (l.taxOf != null && l.taxId) throw new TRPCError({ code: 'BAD_REQUEST', message: 'سطر الضريبة لا تُحسب عليه ضريبة' });
  if (!taxed.length && !lines.some(l => l.taxOf != null)) return;
  const ids = [...new Set(taxed.map(l => l.taxId!))];
  const taxes = ids.length ? await db.query.taxDefinitions.findMany({ where: and(eq(taxDefinitions.orgId, orgId), inArray(taxDefinitions.id, ids)) }) : [];
  for (const l of taxed) {
    const tax = taxes.find(t => t.id === l.taxId);
    if (!tax) throw new TRPCError({ code: 'BAD_REQUEST', message: 'الضريبة المختارة غير موجودة' });
    const own = lines.filter(t => t.taxOf != null && t.taxOf === l.sortOrder);
    if (own.length !== 1) throw new TRPCError({ code: 'BAD_REQUEST', message: `السطر ${l.sortOrder} عليه «${tax.name}» بلا سطر ضريبة واحد له` });
    const want = lineTax(amount(l), Number(tax.value));
    if (Math.abs(amount(own[0]) - want) > 0.011 || side(own[0]) !== side(l))
      throw new TRPCError({ code: 'BAD_REQUEST', message: `ضريبة السطر ${l.sortOrder} يجب أن تكون ${want.toFixed(2)} في نفس جانبه` });
  }
  for (const t of lines) if (t.taxOf != null && !taxed.some(l => l.sortOrder === t.taxOf))
    throw new TRPCError({ code: 'BAD_REQUEST', message: `سطر الضريبة ${t.sortOrder} لا يتبع سطرًا عليه ضريبة` });
}

/** A line's cost centre: this company's, standing, and a branch one (a root or general centre gathers others). */
async function assertCostCentres(orgId: number, lines: Array<{ costCenter?: string }>) {
  const ids = [...new Set(lines.map(l => l.costCenter?.trim()).filter((v): v is string => !!v))];
  if (!ids.length) return;
  const nums = ids.map(Number);
  if (nums.some(n => !Number.isInteger(n) || n <= 0)) throw new TRPCError({ code: 'BAD_REQUEST', message: 'مركز التكلفة المختار غير صحيح' });
  const found = await db.query.costCenters.findMany({ where: and(eq(costCenters.orgId, orgId), inArray(costCenters.id, nums)) });
  for (const id of nums) {
    const c = found.find(x => x.id === id);
    if (!c || !c.isActive) throw new TRPCError({ code: 'BAD_REQUEST', message: 'مركز التكلفة المختار غير موجود' });
    if (c.centerType !== 'branch') throw new TRPCError({ code: 'BAD_REQUEST', message: `مركز التكلفة «${c.code} - ${c.name}» ${c.centerType === 'root' ? 'جذري' : 'عام'}؛ اختر مركزًا فرعيًا تحته` });
  }
}

/** A line's analytic code: this company's, standing, and one that may be used on lines. */
async function assertAnalyticCodes(orgId: number, lines: Array<{ analyticCodeId?: number }>) {
  const ids = [...new Set(lines.map(l => l.analyticCodeId).filter((id): id is number => !!id))];
  if (!ids.length) return;
  const found = await db.query.analyticCodes.findMany({ where: and(eq(analyticCodes.orgId, orgId), inArray(analyticCodes.id, ids)) });
  for (const id of ids) {
    const c = found.find(x => x.id === id);
    if (!c || !c.isActive) throw new TRPCError({ code: 'BAD_REQUEST', message: 'الكود التحليلي المختار غير موجود' });
    if (!c.usable) throw new TRPCError({ code: 'BAD_REQUEST', message: `الكود التحليلي «${c.code} - ${c.name}» للتجميع فقط ولا يُستخدم على السطور` });
  }
}

export const journalRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    return withApproval(ctx.user.orgId, 'entry', await db.query.journalEntries.findMany({
      where: eq(journalEntries.orgId, ctx.user.orgId),
      orderBy: [desc(journalEntries.createdAt)],
      // The list picks a period on the screen: the last 100 left older entries out of it.
      limit: 5000,
    }));
  }),

  get: protectedProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ ctx, input }) => {
      const entry = await db.query.journalEntries.findFirst({
        where: and(eq(journalEntries.id, input.id), eq(journalEntries.orgId, ctx.user.orgId)),
      });
      if (!entry) throw new Error('القيد غير موجود');
      const lines = await db.query.journalEntryLines.findMany({
        where: eq(journalEntryLines.entryId, input.id),
        orderBy: (l, { asc }) => [asc(l.sortOrder)],
      });
      return { ...entry, lines: await withAccountNow(lines) };
    }),

  nextNumber: protectedProcedure.query(({ ctx }) => nextEntryNumber(ctx.user.orgId)),

  /** Saves a new manual entry, or with `id` replaces one that is not posted. */
  create: protectedProcedure
    .input(z.object({
      id:              z.number().optional(),
      journalId:       z.number().optional(), // the entry's book; its number comes from it
      entryDate:       z.string(),
      description:     z.string().optional(),
      reference:       z.string().optional(),
      totalDebit:      z.string(),
      totalCredit:     z.string(),
      status:          z.enum(['draft', 'posted']).optional(), // 'posted' = final: the posting rules decide when it posts
      lines: z.array(z.object({
        accountId:   z.number().optional(),
        accountCode: z.string().optional(),
        accountName: z.string().optional(),
        description: z.string().optional(),
        debit:       z.string().default('0'),
        credit:      z.string().default('0'),
        sortOrder:   z.number().optional(),
        costCenter:  z.string().max(100).optional(),
        supplierTaxNumber:     z.string().trim().max(30).optional(),
        supplierInvoiceNumber: z.string().trim().max(100).optional(),
        supplierInvoiceDate:   z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        taxId:       z.number().int().positive().optional(),
        taxOf:       z.number().int().optional(),
        analyticCodeId: z.number().int().positive().optional(),
      })),
    }))
    .mutation(async ({ ctx, input }) => {
      const { lines, entryDate, id: replacedId, journalId, status, ...rest } = input;

      // 1) المدين = الدائن، بالهللة: كل سطر يُقرَّب للهللة، ولا يُقبل فرق ولو هللة واحدة.
      const halalas = (value: string | undefined) => Math.round((parseFloat(value ?? '0') || 0) * 100);
      for (const line of lines) { line.debit = (halalas(line.debit) / 100).toFixed(2); line.credit = (halalas(line.credit) / 100).toFixed(2); }
      const totalD = lines.reduce((s, l) => s + halalas(l.debit), 0);
      const totalC = lines.reduce((s, l) => s + halalas(l.credit), 0);
      if (totalD !== totalC)
        throw new TRPCError({ code: 'BAD_REQUEST', message: `لا يمكن حفظ القيد: المدين لا يساوي الدائن (الفرق ${((totalD - totalC) / 100).toFixed(2)})` });

      // 1-b) A line's tax: its own line, of the right amount, on the same side, and never taxed again.
      await assertLineTaxes(ctx.user.orgId, lines);
      await assertAnalyticCodes(ctx.user.orgId, lines);
      await assertCostCentres(ctx.user.orgId, lines);

      // 2) التحقق من سلامة الحسابات
      const accountIds = lines.map(l => l.accountId).filter((id): id is number => !!id);
      if (accountIds.length > 0) {
        const accs = await db.query.chartOfAccounts.findMany({ where: and(eq(chartOfAccounts.orgId, ctx.user.orgId), inArray(chartOfAccounts.id, accountIds)) });
        const accMap = new Map(accs.map(a => [a.id, a]));
        for (const l of lines) {
          if (!l.accountId) continue;
          const acc = accMap.get(l.accountId);
          if (!acc)
            throw new TRPCError({ code: 'BAD_REQUEST', message: `الحساب بالكود ${l.accountCode ?? l.accountId} غير موجود` });
          if (!acc.isActive)
            throw new TRPCError({ code: 'BAD_REQUEST', message: `الحساب "${acc.code} - ${acc.name}" موقوف ولا يمكن الترحيل عليه` });
          if (acc.isParent)
            throw new TRPCError({ code: 'BAD_REQUEST', message: `الحساب "${acc.code} - ${acc.name}" تجميعي — يجب اختيار حساب فرعي` });
          if (acc.allowPosting === false)
            throw new TRPCError({ code: 'BAD_REQUEST', message: `الحساب "${acc.code} - ${acc.name}" لا يسمح بالترحيل` });
        }
      }

      // 3) توليد الرقم التسلسلي ذرياً مع advisory lock لمنع race conditions
      // المسودة لا تستهلك الرقم الرسمي من مسلسل القيود.
      const orgId = ctx.user.orgId;
      const isDraft = status === 'draft';
      const entry = await db.transaction(async (tx) => {
        const replaced = replacedId ? await lockManualEntry(tx, orgId, replacedId) : null;
        if (replaced) { await assertMayReplace(ctx.user, 'journal_entry', replaced.userId); await assertAssetsFree(tx as never, orgId, { table: 'entry', id: replaced.id }); }
        await assertOpenDays(tx, orgId, replaced?.entryDate, entryDate);
        await assertFiscalDay(tx, orgId, entryDate);
        if (replaced && replaced.status !== 'draft' && replaced.status !== 'unposted') {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'لا يمكن تعديل قيد مرحَّل أو ملغي — يجب فك الترحيل أولاً' });
        }
        if (replaced?.status === 'unposted' && isDraft) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'القيد محفوظ برقمه، فلا يرجع مسودة. احفظه عادي أو احذفه' });
        }
        // A saved entry keeps its number; a draft gets one when it is saved for good.
        let entryNumber = replaced && (replaced.status === 'unposted' || isDraft) ? replaced.entryNumber : null;
        let bookId = replaced?.status === 'unposted' ? replaced.journalId : journalId ?? null;
        if (!entryNumber && isDraft) {
          entryNumber = `DRAFT-${Date.now()}`;
        } else if (!entryNumber && bookId) {
          const book = await tx.query.documentJournals.findFirst({ where: and(eq(documentJournals.id, bookId), eq(documentJournals.orgId, orgId)) });
          if (!book || !KIND_BOOK_TYPES.journal_entry.includes(book.docType)) throw new TRPCError({ code: 'BAD_REQUEST', message: 'دفتر القيد غير صحيح' });
          entryNumber = (await reserveDocumentNumber(bookId, orgId, tx)).number;
        } else if (!entryNumber) {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(${orgId}::bigint)`);
          entryNumber = await nextEntryNumber(orgId, tx);
        }
        const values = {
          ...rest,
          entryNumber,
          journalId: bookId,
          entryDate: new Date(entryDate),
          status: isDraft ? 'draft' as const : 'unposted' as const,
        };
        const [newEntry] = replaced
          ? await tx.update(journalEntries).set(values).where(eq(journalEntries.id, replaced.id)).returning()
          : await tx.insert(journalEntries).values({ ...values, entryType: 'manual', orgId, userId: ctx.user.id }).returning();
        if (replaced) await tx.delete(journalEntryLines).where(eq(journalEntryLines.entryId, replaced.id));
        if (lines.length > 0) {
          await tx.insert(journalEntryLines).values(
            lines.map((l, i) => ({ ...l, entryId: newEntry.id, orgId, sortOrder: l.sortOrder ?? i }))
          );
        }
        if (!isDraft) {
          const held = await holdForApproval(tx, ctx.user, {
            table: 'entry', id: newEntry.id, screen: 'journal_entry', number: newEntry.entryNumber, date: newEntry.entryDate, amount: Number(newEntry.totalDebit), journalId: newEntry.journalId,
          });
          if (held) await removeLiveEffect(tx, orgId, 'journal_entry', newEntry.id);
          else await saveEntryEffect(tx, newEntry);
        }
        return newEntry;
      });
      if (isDraft) return { ...entry, isPosted: false };
      const posting: Awaited<ReturnType<typeof postAfterSave>> = await postAfterSave(ctx.user, 'entry', entry.id);
      return { ...entry, ...posting, status: posting.isPosted ? 'posted' as const : entry.status };
    }),

  post: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(({ ctx, input }) => postDocument(ctx.user, 'entry', input.id)),

  unpost: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(({ ctx, input }) => unpostDocument(ctx.user, 'entry', input.id)),

  /** Cancels a manual entry that is not posted. Generated entries go with their document. */
  delete: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(({ ctx, input }) => db.transaction(async (tx) => {
      const entry = await lockManualEntry(tx, ctx.user.orgId, input.id);
      if (entry.status === 'posted') throw new Error('لا يمكن حذف قيد مرحَّل — يجب فك الترحيل أولاً');
      await assertAssetsFree(tx as never, ctx.user.orgId, { table: 'entry', id: entry.id });
      await assertOpenDays(tx, ctx.user.orgId, entry.entryDate);
      await removeLiveEffect(tx, ctx.user.orgId, 'journal_entry', entry.id);
      await dropApproval(tx, ctx.user.orgId, 'entry', entry.id);
      await tx.update(journalEntries).set({ status: 'cancelled' }).where(eq(journalEntries.id, entry.id));
      return { success: true };
    })),

  getByNumber: protectedProcedure
    .input(z.object({ entryNumber: z.string() }))
    .query(async ({ ctx, input }) => {
      const entry = await db.query.journalEntries.findFirst({
        where: and(eq(journalEntries.entryNumber, input.entryNumber), eq(journalEntries.orgId, ctx.user.orgId)),
      });
      if (!entry) return null;
      const lines = await db.query.journalEntryLines.findMany({
        where: eq(journalEntryLines.entryId, entry.id),
        orderBy: (l, { asc }) => [asc(l.sortOrder)],
      });
      return { ...entry, lines };
    }),
});
