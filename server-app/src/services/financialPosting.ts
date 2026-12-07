import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import {
  chartOfAccounts, documentJournals, journalEntries, journalEntryLines, paymentVouchers, pendingAccountMovements,
  receiptVouchers, unpostAudit,
} from '../schema.js';
import { enterPostingMode } from './postingMode.js';
import { settledBaseAmount } from './branchCurrency.js';
import { insertJournalEntry, validateAccounts, type DbClient } from './PostingEngine.js';
import type { PostingHooks, PostingUser } from './documentPosters.js';

/**
 * Receipt vouchers, payment vouchers and manual journal entries.
 *
 * Saving records the account effect as unposted movements, which the live
 * statement reads. Posting a voucher makes its entry, and unposting removes
 * it; a manual entry is itself the entry, so only its status changes.
 */

type ReceiptVoucher = typeof receiptVouchers.$inferSelect;
type PaymentVoucher = typeof paymentVouchers.$inferSelect;
type JournalEntry = typeof journalEntries.$inferSelect;
type Source = 'receipt_voucher' | 'payment_voucher' | 'journal_entry';
type Line = { accountId: number | null; debit: string | null; credit: string | null; description?: string | null };

const ownMovements = (orgId: number, source: Source, id: number) => and(
  eq(pendingAccountMovements.orgId, orgId),
  eq(pendingAccountMovements.sourceDocType, source),
  eq(pendingAccountMovements.sourceDocId, id),
);

/** Accounts must be this organization's and open to posting. */
export async function assertPostableAccounts(tx: DbClient, orgId: number, accountIds: number[]) {
  const ids = [...new Set(accountIds)];
  const found = ids.length ? await tx.query.chartOfAccounts.findMany({
    where: and(eq(chartOfAccounts.orgId, orgId), inArray(chartOfAccounts.id, ids)), columns: { id: true },
  }) : [];
  if (found.length !== ids.length) throw new Error('حساب من حسابات المستند غير موجود');
  await validateAccounts(ids, tx);
}

/** Replaces a document's live (unposted) account effect. */
async function setLiveEffect(
  tx: DbClient, orgId: number, source: Source,
  doc: { id: number; number: string; date: Date; description: string | null }, lines: Line[],
) {
  await tx.delete(pendingAccountMovements).where(ownMovements(orgId, source, doc.id));
  const totals = new Map<number, { debit: number; credit: number; description: string | null }>();
  for (const line of lines) {
    if (!line.accountId) continue;
    const total = totals.get(line.accountId) ?? { debit: 0, credit: 0, description: line.description || doc.description };
    total.debit += Number(line.debit ?? 0);
    total.credit += Number(line.credit ?? 0);
    totals.set(line.accountId, total);
  }
  if (!totals.size) return;
  await tx.insert(pendingAccountMovements).values([...totals].map(([accountId, total]) => ({
    orgId, accountId,
    sourceDocType: source,
    sourceDocId: doc.id,
    sourceDocNumber: doc.number,
    movementDate: doc.date,
    debit: total.debit.toFixed(4),
    credit: total.credit.toFixed(4),
    description: total.description,
    status: 'unposted' as const,
  })));
}

export const removeLiveEffect = (tx: DbClient, orgId: number, source: Source, id: number) =>
  tx.delete(pendingAccountMovements).where(ownMovements(orgId, source, id));

const VOUCHERS = {
  receipt_voucher: { table: receiptVouchers, label: 'سند قبض' },
  payment_voucher: { table: paymentVouchers, label: 'سند صرف' },
} as const;
export type VoucherSource = keyof typeof VOUCHERS;

/** A receipt debits the cash account; a payment credits it. */
function voucherLines(source: VoucherSource, voucher: ReceiptVoucher | PaymentVoucher): Line[] {
  if (!voucher.accountId || !voucher.contraAccountId) return [];
  const [debit, credit] = source === 'receipt_voucher'
    ? [voucher.accountId, voucher.contraAccountId]
    : [voucher.contraAccountId, voucher.accountId];
  const description = voucher.description;
  const amount = (Number(voucher.amount) * Number(voucher.baseRate)).toFixed(4);
  return [
    { accountId: debit, debit: amount, credit: '0', description },
    { accountId: credit, debit: '0', credit: amount, description },
  ];
}

/**
 * The voucher's lines for posting. When the rate moved since the invoices it
 * settles, the customer or supplier is cleared at their rate and the difference
 * goes to the exchange differences account.
 */
async function settlementLines(tx: DbClient, source: VoucherSource, voucher: ReceiptVoucher | PaymentVoucher) {
  const lines = voucherLines(source, voucher);
  const moved = Number(voucher.amount) * Number(voucher.baseRate);
  const isReceipt = source === 'receipt_voucher';
  const settled = await settledBaseAmount(tx, voucher.orgId, { ...voucher, kind: isReceipt ? 'receipt' : 'payment' });
  const difference = moved - settled;
  if (!lines.length || Math.abs(difference) < 0.005) return { lines, partyAmount: null };
  const [settings] = (await tx.execute(sql`SELECT fx_account_id FROM posting_settings WHERE org_id = ${voucher.orgId}`)).rows;
  const fxAccountId = Number(settings?.fx_account_id) || null;
  if (!fxAccountId) throw new Error('سعر الصرف تغيّر عن الفاتورة. حدد «حساب فروق العملة» من مركز الترحيل ← قواعد الترحيل');
  const partyAmount = settled.toFixed(4);
  const partyLine = lines[isReceipt ? 1 : 0];
  partyLine[isReceipt ? 'credit' : 'debit'] = partyAmount;
  const value = Math.abs(moved - Number(partyAmount)).toFixed(4);
  const isCredit = (difference > 0) === isReceipt; // more received, or less paid: a gain
  lines.push({ accountId: fxAccountId, debit: isCredit ? '0' : value, credit: isCredit ? value : '0', description: 'فروق عملة' });
  return { lines, partyAmount };
}

const voucherParty = (voucher: ReceiptVoucher | PaymentVoucher) => ('receivedFrom' in voucher ? voucher.receivedFrom : voucher.paidTo);
const voucherTitle = (source: VoucherSource, voucher: ReceiptVoucher | PaymentVoucher) => {
  const party = voucherParty(voucher);
  return `${VOUCHERS[source].label} رقم ${voucher.voucherNumber}${party ? ` - ${party}` : ''}`;
};

export const saveVoucherEffect = (tx: DbClient, source: VoucherSource, voucher: ReceiptVoucher | PaymentVoucher) =>
  setLiveEffect(tx, voucher.orgId, source, {
    id: voucher.id, number: voucher.voucherNumber, date: voucher.voucherDate, description: voucherTitle(source, voucher),
  }, voucherLines(source, voucher));

export async function lockVoucher(tx: DbClient, source: VoucherSource, orgId: number, id: number) {
  const { table } = VOUCHERS[source];
  const [voucher] = await tx.select().from(table as typeof receiptVouchers)
    .where(and(eq(table.id, id), eq(table.orgId, orgId))).for('update');
  if (!voucher) throw new Error('السند غير موجود');
  return voucher as ReceiptVoucher | PaymentVoucher;
}

const postVoucher = (source: VoucherSource) => (user: PostingUser, input: { invoiceId: number }, hooks: PostingHooks = {}) =>
  db.transaction(async (tx) => {
    await enterPostingMode(tx);
    await hooks.check?.(tx);
    const { table } = VOUCHERS[source];
    const voucher = await lockVoucher(tx, source, user.orgId, input.invoiceId);
    if (voucher.isPosted) throw new Error('السند مرحَّل مسبقاً');
    const { lines, partyAmount } = await settlementLines(tx, source, voucher);
    if (!lines.length) throw new Error('حدد الحساب المدين والحساب الدائن في السند');
    await assertPostableAccounts(tx, voucher.orgId, lines.map((line) => line.accountId!));
    const accounts = await tx.query.chartOfAccounts.findMany({ where: inArray(chartOfAccounts.id, lines.map((line) => line.accountId!)) });
    const book = voucher.journalId
      ? await tx.query.documentJournals.findFirst({ where: and(eq(documentJournals.id, voucher.journalId), eq(documentJournals.orgId, voucher.orgId)) })
      : null;
    // The entry goes to the book the voucher's book names, else to the general JE series.
    const target = Number((book?.issuanceConfig as { journalBookId?: unknown } | null)?.journalBookId) || null;
    const entry = await insertJournalEntry({
      orgId: voucher.orgId,
      userId: user.id,
      date: voucher.voucherDate,
      description: voucherTitle(source, voucher),
      reference: voucher.voucherNumber,
      sourceDocType: source,
      sourceDocId: voucher.id,
      sourceDocNumber: voucher.voucherNumber,
      journalId: target,
      lines: lines.map((line) => {
        const account = accounts.find((row) => row.id === line.accountId);
        return {
          accountId: line.accountId, accountCode: account?.code ?? '', accountName: account?.name ?? '',
          debit: line.debit!, credit: line.credit!, description: line.description ?? '',
        };
      }),
      tx,
    });
    await tx.update(table as typeof receiptVouchers)
      .set({ isPosted: true, postedAt: new Date(), status: 'posted', journalEntryId: entry.id, partyAmount })
      .where(eq(table.id, voucher.id));
    await removeLiveEffect(tx, voucher.orgId, source, voucher.id);
    await hooks.done?.(tx, entry.entryNumber);
    return { success: true, journalEntryId: entry.id as number | null, entryNumber: entry.entryNumber as string | null };
  });

const unpostVoucher = (source: VoucherSource) => (user: PostingUser, input: { invoiceId: number; reason?: string }, hooks: PostingHooks = {}) =>
  db.transaction(async (tx) => {
    await enterPostingMode(tx);
    await hooks.check?.(tx);
    const { table } = VOUCHERS[source];
    const voucher = await lockVoucher(tx, source, user.orgId, input.invoiceId);
    if (!voucher.isPosted) throw new Error('السند ليس مرحَّلاً');
    await tx.update(table as typeof receiptVouchers)
      .set({ isPosted: false, postedAt: null, status: 'unposted', journalEntryId: null, partyAmount: null })
      .where(eq(table.id, voucher.id));
    const deleted = voucher.journalEntryId
      ? await tx.delete(journalEntries)
          .where(and(eq(journalEntries.id, voucher.journalEntryId), eq(journalEntries.orgId, voucher.orgId)))
          .returning({ id: journalEntries.id, number: journalEntries.entryNumber, journalId: journalEntries.journalId })
      : [];
    await saveVoucherEffect(tx, source, voucher);
    await tx.insert(unpostAudit).values({
      orgId: voucher.orgId,
      postingBatchId: randomUUID(),
      sourceDocumentType: source,
      sourceDocumentId: voucher.id,
      sourceDocumentNumber: voucher.voucherNumber,
      userId: user.id,
      reason: input.reason ?? null,
      deletedDocuments: deleted.map((entry) => ({
        documentType: 'journal_entry', documentId: entry.id, documentNumber: entry.number, journalId: entry.journalId,
      })),
    });
    await hooks.done?.(tx, null);
    return { success: true };
  });

export const postReceiptVoucher = postVoucher('receipt_voucher');
export const unpostReceiptVoucher = unpostVoucher('receipt_voucher');
export const postPaymentVoucher = postVoucher('payment_voucher');
export const unpostPaymentVoucher = unpostVoucher('payment_voucher');

export const entryLines = (tx: DbClient, entryId: number) => tx.query.journalEntryLines.findMany({
  where: eq(journalEntryLines.entryId, entryId), orderBy: [asc(journalEntryLines.sortOrder), asc(journalEntryLines.id)],
});

export const saveEntryEffect = async (tx: DbClient, entry: JournalEntry) => setLiveEffect(tx, entry.orgId, 'journal_entry', {
  id: entry.id, number: entry.entryNumber, date: entry.entryDate, description: entry.description,
}, await entryLines(tx, entry.id));

/** Only entries people write: a generated one changes with its document. */
export async function lockManualEntry(tx: DbClient, orgId: number, id: number): Promise<JournalEntry> {
  const [entry] = await tx.select().from(journalEntries)
    .where(and(eq(journalEntries.id, id), eq(journalEntries.orgId, orgId))).for('update');
  if (!entry) throw new Error('القيد غير موجود');
  if (entry.entryType !== 'manual') {
    throw new Error(`القيد ${entry.entryNumber} متولّد من المستند ${entry.sourceDocNumber ?? ''}. فك ترحيل المستند نفسه`);
  }
  return entry;
}

export async function postManualEntry(user: PostingUser, input: { invoiceId: number }, hooks: PostingHooks = {}) {
  return db.transaction(async (tx) => {
    await enterPostingMode(tx);
    await hooks.check?.(tx);
    const entry = await lockManualEntry(tx, user.orgId, input.invoiceId);
    if (entry.status !== 'unposted') throw new Error('القيد ليس بانتظار الترحيل');
    const lines = await entryLines(tx, entry.id);
    if (lines.some((line) => !line.accountId)) throw new Error('فيه سطر في القيد بدون حساب');
    await assertPostableAccounts(tx, entry.orgId, lines.map((line) => line.accountId!));
    const difference = lines.reduce((sum, line) => sum + Number(line.debit ?? 0) - Number(line.credit ?? 0), 0);
    if (Math.abs(difference) > 0.001) throw new Error('المدين لا يساوي الدائن في القيد');
    await tx.update(journalEntries).set({ status: 'posted' }).where(eq(journalEntries.id, entry.id));
    await removeLiveEffect(tx, entry.orgId, 'journal_entry', entry.id);
    await hooks.done?.(tx, entry.entryNumber);
    return { success: true, journalEntryId: entry.id as number | null, entryNumber: entry.entryNumber as string | null };
  });
}

export async function unpostManualEntry(user: PostingUser, input: { invoiceId: number; reason?: string }, hooks: PostingHooks = {}) {
  return db.transaction(async (tx) => {
    await enterPostingMode(tx);
    await hooks.check?.(tx);
    const entry = await lockManualEntry(tx, user.orgId, input.invoiceId);
    if (entry.status !== 'posted') throw new Error('القيد ليس مرحَّلاً');
    await tx.update(journalEntries).set({ status: 'unposted' }).where(eq(journalEntries.id, entry.id));
    await saveEntryEffect(tx, entry);
    await hooks.done?.(tx, null);
    return { success: true };
  });
}

/** Next number of a series like RV-0001, safe against two saves at once. */
export async function nextSeriesNumber(tx: DbClient, orgId: number, table: 'receipt_vouchers' | 'payment_vouchers', prefix: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${orgId}::bigint)`);
  const result = await tx.execute(sql`
    SELECT COALESCE(max(substring(voucher_number FROM ${`^${prefix}-([0-9]{1,9})$`})::bigint), 0) + 1 AS next
    FROM ${sql.identifier(table)} WHERE org_id = ${orgId}
  `);
  return `${prefix}-${String(result.rows[0].next).padStart(4, '0')}`;
}
