/**
 * PostingEngine — محرك الترحيل المحاسبي
 *
 * يحتوي على كامل Business Logic للترحيل:
 * - تحليل حسابات نوع المستند
 * - بناء أسطر القيد (مبيعات + مشتريات)
 * - الترحيل التلقائي
 * - التحقق من صحة الحسابات
 * - إدراج القيد في قاعدة البيانات
 *
 * القاعدة: Router يستدعي هذا الملف فقط — لا يحتوي على منطق.
 */

import { db } from '../db.js';
import {
  salesInvoices, purchaseInvoices, purchaseInvoiceItems,
  journalEntries, journalEntryLines,
  documentJournals, chartOfAccounts, documentTypes,
  warehouseAccountLinks, paymentMethods,
} from '../schema.js';
import { eq, and, desc, inArray, sql } from 'drizzle-orm';
import { inBaseCurrency } from './baseCurrency.js';
import { ownAccountOf } from './ownAccounts.js';
import { bookTable } from '../../../client-app/src/shared/lib/bookLinks.js';

/** The payment names on a sales book's links that mean the customer's account. */
const ON_ACCOUNT = ['ACCOUNT', 'ACCOUNT_AMOUNT', 'CUSTOMER_RECEIVABLE', 'CUSTOMER_CODE'];

/** Every name a payment method's amount goes by on a book's links. */
const PAYMENT_NAMES: Record<string, string[]> = {
  CASH: ['CASH', 'CASH_AMOUNT'],
  CARD: ['CARD', 'CARD_AMOUNT', 'VISA'],
  BANK: ['BANK', 'BANK_AMOUNT', 'BANK_TRANSFER'],
  ACCOUNT: ON_ACCOUNT,
};
export const paymentNames = (code: string) => PAYMENT_NAMES[code] ?? [code, `${code}_AMOUNT`];
/** Links that take the whole invoice, or all that was paid, whatever the method. */
export const WHOLE_PAYMENT = ['TOTAL', 'PAID', 'PAYMENT_TOTAL'];

const nameOf = (link: AccountLinkConfig) => String(link.postingName ?? '').trim().toUpperCase();
const isComplete = (link: AccountLinkConfig) => Boolean(link.accountId && link.postingName && link.postingSide);
const debits = (links: AccountLinkConfig[], names: string[]) => links.find((link) => isComplete(link) && link.postingSide === 'debit' && names.includes(nameOf(link)));

/** What was paid by each method, on a sale or a purchase; an invoice saved with no detail was paid one way. */
export function paymentsOf(invoice: { paymentBreakdown?: unknown; paymentMethod?: string | null; total?: string | null }): Record<string, number> {
  const paid = Object.entries((invoice.paymentBreakdown ?? {}) as Record<string, number>).map(([code, value]) => [code.toUpperCase(), Number(value)] as const).filter(([, value]) => value > 0);
  if (paid.length) return Object.fromEntries(paid);
  const method = { credit: 'ACCOUNT', bank: 'BANK', check: 'CHECK', other: 'OTHER' }[String(invoice.paymentMethod)] ?? 'CASH';
  return { [method]: Number(invoice.total ?? 0) };
}

/** A book's links, as one table; where its older cash and credit tables disagree, the one of the invoice's kind, with the payment lines only the other has. */
export function tableOf(book: { paymentTypesConfig?: unknown; docType?: string | null } | null | undefined, paymentMethod: unknown, methods: string[]): AccountLinkConfig[] {
  const config = book?.paymentTypesConfig as PaymentTypesConfig | null | undefined;
  const table = bookTable<AccountLinkConfig>(config, book?.docType ?? '');
  if (!table.conflicts.length) return [...table.links];
  const links = [...getConfiguredAccountLinks(config, paymentMethod)];
  if (!links.some(isComplete) || debits(links, WHOLE_PAYMENT)) return links;
  for (const method of methods) {
    if (debits(links, paymentNames(method))) continue;
    const other = debits(getConfiguredAccountLinks(config, method === 'ACCOUNT' ? 'credit' : 'cash'), paymentNames(method));
    if (other) links.push(other);
  }
  return links;
}

/** The payment methods a sales or purchase book has no account for: an invoice paid by one cannot be saved. */
export function unlinkedPaymentMethods(book: typeof documentJournals.$inferSelect, methods: string[], ownPartyAccount: boolean): string[] {
  const isPurchase = book.docType.startsWith('purchase_');
  return methods.filter((method) => {
    if (method === 'GIFT' || (method === 'ACCOUNT' && ownPartyAccount)) return false;
    const links = tableOf(book, method === 'ACCOUNT' ? 'credit' : 'cash', [method]);
    if (!links.some(isComplete)) return !(method !== 'ACCOUNT' ? book.cashAccountId : isPurchase ? book.supplierAccountId : book.creditAccountId);
    const names = [...WHOLE_PAYMENT, ...paymentNames(method)];
    // A purchase return's book may be written either way round.
    return !(isPurchase ? links.some((link) => isComplete(link) && names.includes(nameOf(link))) : debits(links, names));
  });
}

// ══════════════════════════════════════════════════════════════════════════════
// Types
// ══════════════════════════════════════════════════════════════════════════════

export type DbClient = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export type PostingLine = {
  accountId:   number | null;
  accountCode: string;
  accountName: string;
  debit:       string;
  credit:      string;
  description: string;
};

export type PostingResult = {
  lines:        PostingLine[];
  warnings:     string[];
  /** What the book lacks for this document, by name: it is neither saved nor posted. */
  problems:     string[];
  totalDebit:   string;
  totalCredit:  string;
  isBalanced:   boolean;
};

export type AccountLinkConfig = {
  accountId:    number | null;
  accountCode?: string | null;
  accountSystemKey?: string | null;
  postingName:  string;
  postingSide:  string;
  description:  string;
};

type PaymentTypeConfig = {
  id?: string;
  nameAr?: string | null;
  nameEn?: string | null;
  codeAr?: string | null;
  codeEn?: string | null;
};

export type PaymentTypesConfig = {
  types?: PaymentTypeConfig[];
  /** Legacy flat list used by older journals. */
  accountLinks?: AccountLinkConfig[];
  /** New independent links keyed by payment/document type id. */
  accountLinksByType?: Record<string, AccountLinkConfig[]>;
};

function normalizePaymentTypeKey(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي');
}

/**
 * Select the accounting links for the invoice's payment/document type.
 * Journals created before per-type links existed continue using accountLinks.
 */
export function getConfiguredAccountLinks(
  config: PaymentTypesConfig | null | undefined,
  paymentMethod: unknown,
): AccountLinkConfig[] {
  const legacyLinks = Array.isArray(config?.accountLinks) ? config.accountLinks : [];
  const groups = config?.accountLinksByType;
  if (!groups || typeof groups !== 'object' || Array.isArray(groups)) return legacyLinks;

  const rawPaymentMethod = normalizePaymentTypeKey(paymentMethod);
  const candidates = new Set([rawPaymentMethod]);
  if (rawPaymentMethod === 'credit' || rawPaymentMethod === 'cridt' || rawPaymentMethod === 'اجل') {
    candidates.add('credit');
    candidates.add('cridt');
    candidates.add('اجل');
  }
  if (rawPaymentMethod === 'cash' || rawPaymentMethod === 'نقدا') {
    candidates.add('cash');
    candidates.add('نقدا');
  }

  const matchedType = Array.isArray(config?.types)
    ? config!.types.find(type =>
        [type.id, type.nameAr, type.nameEn, type.codeAr, type.codeEn]
          .some(value => value != null && candidates.has(normalizePaymentTypeKey(value))),
      )
    : undefined;

  if (matchedType?.id && Array.isArray(groups[matchedType.id])) {
    return groups[matchedType.id]!;
  }
  if (rawPaymentMethod && Array.isArray(groups[rawPaymentMethod])) {
    return groups[rawPaymentMethod]!;
  }
  return legacyLinks;
}

// ══════════════════════════════════════════════════════════════════════════════
// resolveDocTypeAccounts — تحليل حسابات نوع المستند
// ══════════════════════════════════════════════════════════════════════════════

export async function resolveDocTypeAccountsByJournal(journalId: number, orgId: number, tx: DbClient = db) {
  const docType = await tx.query.documentTypes.findFirst({
    where: and(eq(documentTypes.journal, String(journalId)), eq(documentTypes.orgId, orgId)),
  });
  if (!docType) return null;
  return resolveDocTypeAccounts(docType.id, orgId, tx);
}

export async function resolveDocTypeAccounts(docTypeId: number, orgId: number, tx: DbClient = db) {
  const docType = await tx.query.documentTypes.findFirst({
    where: and(eq(documentTypes.id, docTypeId), eq(documentTypes.orgId, orgId)),
  });
  if (!docType) return null;

  const rawIds = [
    docType.acctCash, docType.acctDebit, docType.acctCredit,
    docType.acctTax, docType.acctDiscount,
    docType.acctInventory, docType.acctCogs,
  ];
  const linkIds = rawIds.map(v => (v ? parseInt(v) : NaN)).filter(v => !isNaN(v));

  const walById = new Map<number, { accountId: number | null }>();
  if (linkIds.length > 0) {
    const walRows = await tx.query.warehouseAccountLinks.findMany({
      where: inArray(warehouseAccountLinks.id, linkIds),
    });
    walRows.forEach(w => walById.set(w.id, w));
  }

  const getAccId = (code: string | null | undefined): number | null => {
    if (!code) return null;
    const id = parseInt(code);
    return isNaN(id) ? null : (walById.get(id)?.accountId ?? null);
  };

  return {
    docType,
    cashAccountId:      docType.cashAccountId     ?? getAccId(docType.acctCash)     ?? null,
    creditAccountId:    docType.creditAccountId   ?? getAccId(docType.acctDebit)    ?? null,
    salesAccountId:     docType.salesAccountId    ?? getAccId(docType.acctCredit)   ?? null,
    taxAccountId:       docType.taxAccountId      ?? getAccId(docType.acctTax)      ?? null,
    discountAccountId:  docType.discountAccountId ?? getAccId(docType.acctDiscount) ?? null,
    purchaseAccountId:  docType.purchaseAccountId ?? getAccId(docType.acctDebit)    ?? null,
    supplierAccountId:  docType.supplierAccountId ?? getAccId(docType.acctCredit)   ?? null,
    inventoryAccountId: getAccId(docType.acctInventory),
    cogsAccountId:      getAccId(docType.acctCogs),
  };
}

// ══════════════════════════════════════════════════════════════════════════════
// validateAccounts — التحقق من صحة الحسابات
// ══════════════════════════════════════════════════════════════════════════════

export async function validateAccounts(accountIds: (number | null)[], tx: DbClient = db): Promise<void> {
  const ids = accountIds.filter((id): id is number => id !== null);
  if (!ids.length) return;
  const accs = await tx.query.chartOfAccounts.findMany({
    where: inArray(chartOfAccounts.id, ids),
  });
  for (const acc of accs) {
    if (!acc.isActive)
      throw new Error(`الحساب "${acc.code} - ${acc.name}" موقوف ولا يمكن الترحيل عليه`);
    if (acc.isParent)
      throw new Error(`الحساب "${acc.code} - ${acc.name}" تجميعي ولا يمكن الترحيل عليه — يجب اختيار حساب فرعي`);
    if (acc.allowPosting === false)
      throw new Error(`الحساب "${acc.code} - ${acc.name}" لا يسمح بالترحيل`);
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// nextEntryNumber — رقم قيد تسلسلي
// ══════════════════════════════════════════════════════════════════════════════

export async function nextEntryNumber(orgId: number, tx?: DbClient): Promise<string> {
  const client = tx ?? db;
  // The JE series only: the last row may be numbered by a document book, and
  // following its digits would jump the series or repeat a used number.
  const result = await client.execute(sql`
    SELECT COALESCE(max(substring(entry_number FROM '^JE-([0-9]{1,7})$')::bigint), 0) + 1 AS next
    FROM journal_entries WHERE org_id = ${orgId}
  `);
  return `JE-${String(result.rows[0].next).padStart(4, '0')}`;
}

export async function reserveDocumentNumber(
  journalId: number,
  orgId: number,
  tx: DbClient,
): Promise<{ number: string; journal: typeof documentJournals.$inferSelect }> {
  // The same next number the screens preview (documentJournals.previewNextNumber): a book not used yet starts at its first number.
  const [journal] = await tx.update(documentJournals)
    .set({ currentSeq: sql`CASE WHEN ${documentJournals.currentSeq} = 0 THEN ${documentJournals.firstNumber}
      ELSE GREATEST(${documentJournals.currentSeq} + ${documentJournals.increment}, ${documentJournals.firstNumber}) END` })
    .where(and(eq(documentJournals.id, journalId), eq(documentJournals.orgId, orgId), eq(documentJournals.isActive, true)))
    .returning();
  if (!journal) throw new Error('دفتر المستند الناتج غير موجود أو غير فعال');
  const seq = journal.currentSeq;
  if (seq > journal.lastNumber) throw new Error(`انتهى تسلسل دفتر المستند: ${journal.name}`);
  const year = journal.includeYear ? `${new Date().getFullYear()}-` : '';
  return {
    number: `${journal.numberPrefix}${year}${String(seq).padStart(journal.numDigits, '0')}`,
    journal,
  };
}

// ══════════════════════════════════════════════════════════════════════════════
// resolveInvoiceFieldValue — تحليل قيمة حقل من فاتورة مبيعات
// ══════════════════════════════════════════════════════════════════════════════

export function resolveInvoiceFieldValue(
  fieldCode: string,
  invoice: typeof salesInvoices.$inferSelect,
): number {
  const total      = Number(invoice.total          ?? 0);
  const subtotal   = Number(invoice.subtotal       ?? 0);
  const taxAmount  = Number(invoice.taxAmount      ?? 0);
  const discAmt    = Number(invoice.discountAmount ?? 0);
  const paidAmount = Number(invoice.paidAmount     ?? 0);
  const isCredit   = invoice.paymentMethod === 'credit';

  const breakdown = invoice.paymentBreakdown as Record<string, number> | null | undefined;

  switch (fieldCode.toUpperCase()) {
    case 'TOTAL':         return total;
    case 'NETSALES':
    case 'TOTAL_EXCLUSIVE_VAT': return subtotal;
    case 'TAX':
    case 'TOTAL_VAT':     return taxAmount;
    case 'DISCOUNT':
    case 'DISCOUNT_AMOUNT': return discAmt;
    case 'CASH':          return breakdown
                            ? Number(breakdown.CASH ?? breakdown.CASH_AMOUNT ?? 0)
                            : (isCredit ? 0 : total);
    case 'CUSTOMER_CODE':
    case 'CUSTOMER_RECEIVABLE': return Number(breakdown?.ACCOUNT ?? breakdown?.ACCOUNT_AMOUNT ?? (isCredit ? total : 0));
    case 'PAID':
    case 'PAYMENT_TOTAL': return paidAmount;
    case 'REMAINING':     return Math.max(0, total - paidAmount);
    case 'CASH_AMOUNT':    return Number(breakdown?.CASH    ?? breakdown?.CASH_AMOUNT    ?? 0);
    case 'CARD_AMOUNT':
    case 'VISA':           return Number(breakdown?.CARD    ?? breakdown?.VISA    ?? breakdown?.CARD_AMOUNT ?? 0);
    case 'BANK_AMOUNT':
    case 'BANK_TRANSFER':  return Number(breakdown?.BANK    ?? breakdown?.BANK_AMOUNT    ?? 0);
    case 'ACCOUNT_AMOUNT':
    case 'ACCOUNT':        return Number(breakdown?.ACCOUNT ?? breakdown?.ACCOUNT_AMOUNT ?? 0);
    case 'TAMARA':
    case 'TAMARA_AMOUNT':  return Number(breakdown?.TAMARA  ?? breakdown?.TAMARA_AMOUNT  ?? 0);
    case 'TABBY':
    case 'TABBY_AMOUNT':   return Number(breakdown?.TABBY   ?? breakdown?.TABBY_AMOUNT   ?? 0);
    case 'OTHER_AMOUNT':   return Number(breakdown?.OTHER   ?? breakdown?.OTHER_AMOUNT   ?? 0);
    default: {
      if (breakdown) {
        const code = fieldCode.toUpperCase();
        const direct = breakdown[code] ?? breakdown[code.replace(/_AMOUNT$/, '')] ?? null;
        if (direct !== null) return Number(direct);
      }
      return 0;
    }
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// buildLinesFromAccountLinks — بناء أسطر القيد من الروابط المحاسبية
// ══════════════════════════════════════════════════════════════════════════════

export async function buildLinesFromAccountLinks(
  accountLinks: AccountLinkConfig[],
  invoice: typeof salesInvoices.$inferSelect,
  orgId: number,
): Promise<PostingResult> {
  const accIds = accountLinks
    .map(l => l.accountId)
    .filter((id): id is number => typeof id === 'number' && id > 0);

  const accs = accIds.length
    ? await db.query.chartOfAccounts.findMany({
        where: (a, { and, eq, inArray }) => and(
          inArray(a.id, accIds),
          eq(a.orgId, orgId),
        ),
      })
    : [];
  const accMap = new Map(accs.map(a => [a.id, a]));

  const lines: PostingLine[] = [];
  const warnings: string[] = [];

  for (const link of accountLinks) {
    if (!link.accountId || !link.postingName || !link.postingSide) continue;
    const value = resolveInvoiceFieldValue(link.postingName, invoice);
    if (value === 0) continue;

    const acc    = accMap.get(link.accountId);
    if (!acc) {
      throw new Error(`الحساب المرتبط "${link.accountId}" غير موجود في المنظمة الحالية`);
    }
    const isDebit = link.postingSide === 'debit';
    const lineDesc = link.description
      ? `${link.description} - ${invoice.invoiceNumber}`
      : invoice.invoiceNumber;

    lines.push({
      accountId:   link.accountId,
      accountCode: acc?.code ?? '---',
      accountName: acc?.name ?? link.description ?? '',
      debit:  isDebit ? value.toFixed(4) : '0.0000',
      credit: isDebit ? '0.0000' : value.toFixed(4),
      description: lineDesc,
    });
  }

  const totalDebit  = lines.reduce((s, l) => s + Number(l.debit),  0);
  const totalCredit = lines.reduce((s, l) => s + Number(l.credit), 0);
  const isBalanced  = Math.abs(totalDebit - totalCredit) < 0.01;

  return {
    lines,
    warnings,
    problems: [],
    totalDebit:  totalDebit.toFixed(4),
    totalCredit: totalCredit.toFixed(4),
    isBalanced,
  };
}

// ══════════════════════════════════════════════════════════════════════════════
// buildSalesInvoiceLines — بناء أسطر قيد فاتورة المبيعات
// ══════════════════════════════════════════════════════════════════════════════

export async function buildSalesInvoiceLines(
  invoice: typeof salesInvoices.$inferSelect,
  journal: typeof documentJournals.$inferSelect | null,
  orgId: number,
): Promise<PostingResult> {
  invoice = inBaseCurrency(invoice);
  // A sales debit note increases the customer's receivable. It is not a
  // payment/settlement document, so account-links and the legacy fallback must
  // resolve its debit side as customer receivable.
  if (invoice.invoiceType === 'debit_note') {
    invoice = {
      ...invoice,
      paymentMethod: 'credit',
      paymentBreakdown: null,
      paidAmount: '0',
    };
  }
  const ownCustomer = await ownAccountOf(db as unknown as DbClient, orgId, 'customer', invoice.customerId);
  if (ownCustomer && journal) journal = { ...journal, creditAccountId: ownCustomer };
  const gift = Number((invoice.paymentBreakdown as Record<string, number> | null | undefined)?.GIFT ?? 0);
  const giftAccountId = gift > 0.001
    ? Number((await db.execute(sql`SELECT card_account_id FROM loyalty_settings WHERE org_id = ${orgId}`)).rows[0]?.card_account_id) || null : null;
  if (gift > 0.001 && !giftAccountId) throw new Error('حدد حساب كروت الهدايا من إعدادات الولاء');
  const payments = paymentsOf(invoice);
  const configLinks = tableOf(journal, invoice.paymentMethod, Object.keys(payments))
    .map((link) => (ownCustomer && link.accountId && ON_ACCOUNT.includes(nameOf(link)) ? { ...link, accountId: ownCustomer } : link));

  if (configLinks.some(isComplete)) {
    if (giftAccountId && !debits(configLinks, ['GIFT'])) {
      configLinks.push({ accountId: giftAccountId, postingName: 'GIFT', postingSide: 'debit', description: 'كارت هدية / محفظة' });
    }
    if (ownCustomer && payments.ACCOUNT && !debits(configLinks, [...WHOLE_PAYMENT, ...ON_ACCOUNT])) {
      configLinks.push({ accountId: ownCustomer, postingName: 'ACCOUNT', postingSide: 'debit', description: 'ذمة العميل' });
    }
    const result = await buildLinesFromAccountLinks(configLinks, { ...invoice, paymentBreakdown: payments }, orgId);
    if (result.isBalanced) return result;

    // What no line takes is shown without an account and named: never put in the cash box.
    const methodRows = await db.select({ code: paymentMethods.code, nameAr: paymentMethods.nameAr }).from(paymentMethods).where(eq(paymentMethods.orgId, orgId));
    const methodName = (code: string) => (code === 'ACCOUNT' ? 'حساب العميل (آجل)' : `طريقة السداد «${methodRows.find((row) => row.code === code)?.nameAr ?? code}»`);
    const whole = debits(configLinks, WHOLE_PAYMENT);
    const parts = [
      ...Object.entries(payments).filter(([code]) => !whole || (code === 'ACCOUNT' && nameOf(whole) !== 'TOTAL'))
        .map(([code, value]) => ({ label: methodName(code), names: paymentNames(code), side: 'debit', value })),
      { label: 'المبيعات', names: ['NETSALES', 'TOTAL_EXCLUSIVE_VAT'], side: 'credit', value: Number(invoice.subtotal ?? 0) },
      { label: 'الضريبة', names: ['TAX', 'TOTAL_VAT'], side: 'credit', value: Number(invoice.taxAmount ?? 0) },
      { label: 'الخصم', names: ['DISCOUNT', 'DISCOUNT_AMOUNT'], side: 'debit', value: Number(invoice.discountAmount ?? 0) },
    ];
    for (const part of parts) {
      const named = configLinks.filter((link) => part.names.includes(nameOf(link)));
      if (part.value < 0.005 || named.some((link) => isComplete(link) && link.postingSide === part.side)) continue;
      const broken = named.find((link) => !link.accountId) ? ' (السطر بلا حساب)' : named.length ? ` (اتجاه القيد يجب أن يكون ${part.side === 'debit' ? 'مدين' : 'دائن'})` : '';
      result.problems.push(`${part.label}${broken}`);
      if (named.some(isComplete)) continue;
      const value = part.value.toFixed(4);
      result.lines.push({
        accountId: null, accountCode: '---', accountName: `${part.label} — بدون حساب`,
        debit: part.side === 'debit' ? value : '0.0000', credit: part.side === 'debit' ? '0.0000' : value,
        description: `${part.label} - ${invoice.invoiceNumber}`,
      });
    }
    const sum = (side: 'debit' | 'credit') => result.lines.reduce((total, line) => total + Number(line[side]), 0);
    result.totalDebit = sum('debit').toFixed(4);
    result.totalCredit = sum('credit').toFixed(4);
    result.isBalanced = Math.abs(sum('debit') - sum('credit')) < 0.01;
    if (!result.problems.length) {
      const paid = Object.values(payments).reduce((total, value) => total + value, 0);
      result.problems.push(Math.abs(paid - Number(invoice.total ?? 0)) >= 0.01
        ? 'المبلغ الموزع على طرق السداد لا يساوي إجمالي الفاتورة'
        : 'المدين لا يساوي الدائن: راجع اتجاه السطور وعدم تكرارها');
    }
    result.warnings.push(...result.problems.map((problem) => `رابط ناقص في الدفتر: ${problem}`));
    return result;
  }

  // ── Legacy: المنطق الثابت ──────────────────────────────────────────────────
  const accIds = [
    journal?.cashAccountId,
    journal?.creditAccountId,
    journal?.salesAccountId,
    journal?.taxAccountId,
    journal?.discountAccountId,
    giftAccountId,
  ].filter(Boolean) as number[];

  const accs = accIds.length
    ? await db.query.chartOfAccounts.findMany({
        where: (a, { inArray }) => inArray(a.id, accIds),
      })
    : [];
  const accMap = new Map(accs.map(a => [a.id, a]));

  const total = Number(invoice.total ?? 0);
  const subtotal = Number(invoice.subtotal ?? 0);
  const taxAmount = Number(invoice.taxAmount ?? 0);
  const discountAmount = Number(invoice.discountAmount ?? 0);

  const isCredit = invoice.paymentMethod === 'credit';
  const breakdown = invoice.paymentBreakdown as Record<string, number> | null | undefined;

  const lines: PostingLine[] = [];
  const warnings: string[] = [];

  const AR_CODE = 'ACCOUNT';
  const arAmount   = Number(breakdown?.[AR_CODE] ?? 0);
  const cashAmount = total - arAmount - gift;

  if (breakdown && Object.keys(breakdown).length > 0) {
    if (cashAmount > 0.001) {
      const cashAccId = journal?.cashAccountId ?? null;
      const cashAcc   = cashAccId ? accMap.get(cashAccId) : null;
      if (!cashAccId) warnings.push('حساب الصندوق غير محدد في الدفتر');
      lines.push({
        accountId:   cashAccId,
        accountCode: cashAcc?.code ?? '---',
        accountName: cashAcc?.name ?? 'الصندوق / النقد',
        debit:  cashAmount.toFixed(4),
        credit: '0.0000',
        description: `مدفوع نقداً - ${invoice.invoiceNumber}`,
      });
    }
    if (giftAccountId) {
      lines.push({
        accountId: giftAccountId, accountCode: accMap.get(giftAccountId)?.code ?? '---', accountName: accMap.get(giftAccountId)?.name ?? 'كروت الهدايا',
        debit: gift.toFixed(4), credit: '0.0000', description: `كارت هدية / محفظة - ${invoice.invoiceNumber}`,
      });
    }
    if (arAmount > 0.001) {
      const arAccId = journal?.creditAccountId ?? null;
      const arAcc   = arAccId ? accMap.get(arAccId) : null;
      if (!arAccId) warnings.push('حساب ذمم العملاء غير محدد في الدفتر');
      lines.push({
        accountId:   arAccId,
        accountCode: arAcc?.code ?? '---',
        accountName: arAcc?.name ?? 'ذمم العملاء',
        debit:  arAmount.toFixed(4),
        credit: '0.0000',
        description: `ذمة عميل (آجل) - ${invoice.invoiceNumber}`,
      });
    }
  } else {
    const debitAccId = isCredit ? journal?.creditAccountId : journal?.cashAccountId;
    const debitAcc   = debitAccId ? accMap.get(debitAccId) : null;
    const defaultDebitName = isCredit ? 'ذمم العملاء' : 'الصندوق / النقد';
    if (!debitAccId) warnings.push(isCredit ? 'حساب ذمم العملاء غير محدد في الدفتر' : 'حساب الصندوق غير محدد في الدفتر');
    lines.push({
      accountId:   debitAccId ?? null,
      accountCode: debitAcc?.code ?? '---',
      accountName: debitAcc?.name ?? defaultDebitName,
      debit:  total.toFixed(4),
      credit: '0.0000',
      description: `فاتورة مبيعات ${invoice.invoiceNumber}`,
    });
  }

  const salesAccId = journal?.salesAccountId;
  const salesAcc = salesAccId ? accMap.get(salesAccId) : null;
  if (!salesAccId) warnings.push('حساب إيرادات المبيعات غير محدد في الدفتر');
  lines.push({
    accountId: salesAccId ?? null,
    accountCode: salesAcc?.code ?? '---',
    accountName: salesAcc?.name ?? 'إيرادات المبيعات',
    debit: '0.0000',
    credit: subtotal.toFixed(4),
    description: `مبيعات - ${invoice.invoiceNumber}`,
  });

  if (discountAmount > 0) {
    const discAccId = journal?.discountAccountId;
    const discAcc = discAccId ? accMap.get(discAccId) : null;
    if (!discAccId) warnings.push('حساب الخصم غير محدد في الدفتر');
    lines.push({
      accountId: discAccId ?? null,
      accountCode: discAcc?.code ?? '---',
      accountName: discAcc?.name ?? 'خصومات المبيعات',
      debit: discountAmount.toFixed(4),
      credit: '0.0000',
      description: `خصم - ${invoice.invoiceNumber}`,
    });
  }

  if (taxAmount > 0) {
    const taxAccId = journal?.taxAccountId;
    const taxAcc = taxAccId ? accMap.get(taxAccId) : null;
    if (!taxAccId) warnings.push('حساب الضريبة غير محدد في الدفتر');
    lines.push({
      accountId: taxAccId ?? null,
      accountCode: taxAcc?.code ?? '---',
      accountName: taxAcc?.name ?? 'ضريبة القيمة المضافة',
      debit: '0.0000',
      credit: taxAmount.toFixed(4),
      description: `ضريبة - ${invoice.invoiceNumber}`,
    });
  }

  const totalDebit = lines.reduce((s, l) => s + Number(l.debit), 0);
  const totalCredit = lines.reduce((s, l) => s + Number(l.credit), 0);
  const isBalanced = Math.abs(totalDebit - totalCredit) < 0.001;

  return { lines, warnings, problems: [...warnings], totalDebit: totalDebit.toFixed(4), totalCredit: totalCredit.toFixed(4), isBalanced };
}

/** Returns the actual posting direction, including the reversal required by
 * sales returns and credit notes. */
export async function buildSalesPostingLines(
  invoice: typeof salesInvoices.$inferSelect,
  journal: typeof documentJournals.$inferSelect | null,
  orgId: number,
) {
  const result = await buildSalesInvoiceLines(invoice, journal, orgId);
  const isReturn = invoice.invoiceType === 'return' || invoice.invoiceType === 'credit_note';
  const lines = toHalala(result.lines);
  const totalDebit = lines.reduce((s, l) => s + Number(l.debit), 0), totalCredit = lines.reduce((s, l) => s + Number(l.credit), 0);
  return {
    ...result,
    totalDebit: totalDebit.toFixed(4), totalCredit: totalCredit.toFixed(4), isBalanced: Math.abs(totalDebit - totalCredit) < 0.001,
    lines: isReturn
      ? lines.map((line) => ({ ...line, debit: line.credit, credit: line.debit }))
      : lines,
  };
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
/**
 * Money is kept to the halala: an invoice saved with a line tax of 16.905 (three decimals) left its entry half a
 * halala out (355.005 of revenue and tax against 355.00 collected), and the trial balance a halala apart. Each line is
 * rounded to the halala; what rounding leaves (never more than a few halalas) goes on the largest credit line, the
 * revenue, so the cash or the customer stays what was paid and the tax what the invoice shows. A purchase gives the
 * line to take it (`onto`, its purchases or stock line), so the supplier stays owed what the invoice says.
 */
export function toHalala<T extends { debit: string; credit: string }>(lines: T[], onto?: number): T[] {
  const rounded = lines.map((line) => ({ ...line, debit: round2(Number(line.debit)).toFixed(4), credit: round2(Number(line.credit)).toFixed(4) }));
  const left = round2(rounded.reduce((s, l) => s + Number(l.debit), 0) - rounded.reduce((s, l) => s + Number(l.credit), 0));
  if (left !== 0 && Math.abs(left) <= 0.05) {
    let at = onto !== undefined && onto >= 0 && onto < rounded.length ? onto : -1;
    if (at < 0) rounded.forEach((line, i) => { if (Number(line.credit) > 0 && (at < 0 || Number(line.credit) > Number(rounded[at].credit))) at = i; });
    if (at >= 0) {
      const line = rounded[at];
      rounded[at] = Number(line.credit) > 0
        ? { ...line, credit: round2(Number(line.credit) + left).toFixed(4) }
        : { ...line, debit: round2(Number(line.debit) - left).toFixed(4) };
    }
  }
  return rounded;
}

// ══════════════════════════════════════════════════════════════════════════════
// buildPurchaseInvoiceLines — بناء أسطر قيد فاتورة المشتريات
// ══════════════════════════════════════════════════════════════════════════════

export async function buildPurchaseInvoiceLines(
  invoice: typeof purchaseInvoices.$inferSelect,
  journal: {
    purchaseAccountId?: number | null;
    supplierAccountId?: number | null;
    cashAccountId?: number | null;
    taxAccountId?: number | null;
    discountAccountId?: number | null;
  } | null,
  orgId: number,
) {
  invoice = inBaseCurrency(invoice);
  const ownSupplier = await ownAccountOf(db as unknown as DbClient, orgId, 'supplier', invoice.supplierId);
  if (ownSupplier) journal = { ...(journal ?? {}), supplierAccountId: ownSupplier };
  const accIds = [
    journal?.purchaseAccountId,
    journal?.supplierAccountId,
    journal?.cashAccountId,
    journal?.taxAccountId,
    journal?.discountAccountId,
  ].filter(Boolean) as number[];

  const accs = accIds.length
    ? await db.query.chartOfAccounts.findMany({
        where: (a, { inArray }) => inArray(a.id, accIds),
      })
    : [];
  const accMap = new Map(accs.map(a => [a.id, a]));

  const total = Number(invoice.total ?? 0);
  const subtotal = Number(invoice.subtotal ?? 0);
  const taxAmount = Number(invoice.taxAmount ?? 0);
  const discountAmount = Number(invoice.discountAmount ?? 0);
  const onAccount = Math.min(total, paymentsOf(invoice).ACCOUNT ?? 0);

  const lines: PostingLine[] = [];
  const warnings: string[] = [];

  const purchaseAccId = journal?.purchaseAccountId ?? null;
  const purchaseAcc = purchaseAccId ? accMap.get(purchaseAccId) : null;
  if (!purchaseAccId) warnings.push('حساب المشتريات غير محدد في الدفتر');
  lines.push({
    accountId: purchaseAccId,
    accountCode: purchaseAcc?.code ?? '---',
    accountName: purchaseAcc?.name ?? 'المشتريات',
    debit: subtotal.toFixed(4),
    credit: '0.0000',
    description: `فاتورة مشتريات ${invoice.invoiceNumber}`,
  });

  if (taxAmount > 0) {
    const taxAccId = journal?.taxAccountId ?? null;
    const taxAcc = taxAccId ? accMap.get(taxAccId) : null;
    if (!taxAccId) warnings.push('حساب ضريبة المشتريات غير محدد في الدفتر');
    lines.push({
      accountId: taxAccId,
      accountCode: taxAcc?.code ?? '---',
      accountName: taxAcc?.name ?? 'ضريبة القيمة المضافة',
      debit: taxAmount.toFixed(4),
      credit: '0.0000',
      description: `ضريبة مشتريات - ${invoice.invoiceNumber}`,
    });
  }

  if (discountAmount > 0) {
    const discAccId = journal?.discountAccountId ?? null;
    const discAcc = discAccId ? accMap.get(discAccId) : null;
    if (!discAccId) warnings.push('حساب خصم المشتريات غير محدد في الدفتر');
    lines.push({
      accountId: discAccId,
      accountCode: discAcc?.code ?? '---',
      accountName: discAcc?.name ?? 'خصومات المشتريات',
      debit: '0.0000',
      credit: discountAmount.toFixed(4),
      description: `خصم مشتريات - ${invoice.invoiceNumber}`,
    });
  }

  for (const part of [
    { value: total - onAccount, accountId: journal?.cashAccountId ?? null, name: 'الصندوق / النقد', missing: 'حساب الصندوق غير محدد في الدفتر', description: `سداد نقدي - ${invoice.invoiceNumber}` },
    { value: onAccount, accountId: journal?.supplierAccountId ?? null, name: 'ذمم الموردين', missing: 'حساب ذمم الموردين غير محدد في الدفتر', description: `مورد - ${invoice.supplierName ?? ''}` },
  ]) {
    if (part.value < 0.005 && (total >= 0.005 || part.value < 0 || part.name !== 'الصندوق / النقد')) continue;
    const account = part.accountId ? accMap.get(part.accountId) : null;
    if (!part.accountId) warnings.push(part.missing);
    lines.push({ accountId: part.accountId, accountCode: account?.code ?? '---', accountName: account?.name ?? part.name, debit: '0.0000', credit: part.value.toFixed(4), description: part.description });
  }

  // A purchase return is the mirror image of a purchase: the supplier (or cash)
  // is debited and purchases, input VAT and the discount are reversed.
  if (invoice.invoiceType === 'return') {
    for (const line of lines) {
      const { debit, credit } = line;
      line.debit = credit;
      line.credit = debit;
      line.description = (line.description ?? '').replace('فاتورة مشتريات', 'مردود مشتريات').replace('مشتريات -', 'مردود مشتريات -');
    }
  }

  // To the halala, the rounding on the purchases line (the first).
  const halala = toHalala(lines, 0);
  lines.splice(0, lines.length, ...halala);
  const totalDebit = lines.reduce((s, l) => s + Number(l.debit), 0);
  const totalCredit = lines.reduce((s, l) => s + Number(l.credit), 0);
  const isBalanced = Math.abs(totalDebit - totalCredit) < 0.001;

  return { lines, warnings, totalDebit: totalDebit.toFixed(4), totalCredit: totalCredit.toFixed(4), isBalanced };
}

// ══════════════════════════════════════════════════════════════════════════════
// insertJournalEntry — إدراج قيد محاسبي في قاعدة البيانات
// ══════════════════════════════════════════════════════════════════════════════

export async function insertJournalEntry(opts: {
  orgId: number;
  userId: number;
  date: Date;
  description: string;
  reference: string;
  sourceDocType: string;
  sourceDocId: number;
  sourceDocNumber: string;
  lines: PostingLine[];
  journalId?: number | null;
  generatedDocType?: string | null;
  tx?: DbClient;
}) {
  const client = opts.tx ?? db;
  // Entries without a document journal still need a serialized allocator.
  // The transaction-scoped lock keeps JE-* numbers unique during concurrent
  // sales postings instead of relying on an advisory read of the last row.
  if (!opts.journalId && opts.tx) {
    await client.execute(sql`SELECT pg_advisory_xact_lock(${opts.orgId}::bigint)`);
  }
  const reserved = opts.journalId
    ? await reserveDocumentNumber(opts.journalId, opts.orgId, client)
    : null;
  // Every entry the program writes is kept to the halala and balanced to the halala: a fraction left by a
  // document's amounts goes on its largest credit line, and what still differs is refused, never written.
  opts = { ...opts, lines: toHalala(opts.lines) };
  const cents = (value: string) => Math.round(Number(value) * 100);
  const debitCents = opts.lines.reduce((s, l) => s + cents(l.debit), 0);
  const creditCents = opts.lines.reduce((s, l) => s + cents(l.credit), 0);
  if (debitCents !== creditCents) throw new Error(`لا يمكن ترحيل القيد: المدين لا يساوي الدائن (الفرق ${((debitCents - creditCents) / 100).toFixed(2)})`);
  const entryNumber = reserved?.number ?? await nextEntryNumber(opts.orgId, opts.tx);
  const totalDebit  = debitCents / 100;
  const totalCredit = creditCents / 100;

  const [entry] = await client.insert(journalEntries).values({
    orgId:           opts.orgId,
    entryNumber,
    entryDate:       opts.date,
    description:     opts.description,
    reference:       opts.reference,
    totalDebit:      totalDebit.toFixed(4),
    totalCredit:     totalCredit.toFixed(4),
    status:          'posted',
    userId:          opts.userId,
    sourceDocType:   opts.sourceDocType,
    sourceDocId:     opts.sourceDocId,
    sourceDocNumber: opts.sourceDocNumber,
    entryType:       'auto',
    journalId:       opts.journalId ?? null,
    generatedDocType: opts.generatedDocType ?? null,
  }).returning();

  if (opts.lines.length > 0) {
    await client.insert(journalEntryLines).values(
      opts.lines.map((l, i) => ({
        entryId:     entry.id,
        orgId:       opts.orgId,
        accountId:   l.accountId ?? undefined,
        accountCode: l.accountCode,
        accountName: l.accountName,
        description: l.description,
        debit:       l.debit,
        credit:      l.credit,
        sortOrder:   i,
      }))
    );
  }
  return entry;
}

// ══════════════════════════════════════════════════════════════════════════════
// getJournalForDoc — جلب دفتر المستند
// ══════════════════════════════════════════════════════════════════════════════

export async function getJournalForDoc(
  journalId: number | null | undefined,
  orgId: number,
): Promise<typeof documentJournals.$inferSelect | null> {
  if (!journalId) return null;
  return (await db.query.documentJournals.findFirst({
    where: and(eq(documentJournals.id, journalId), eq(documentJournals.orgId, orgId)),
  })) ?? null;
}
