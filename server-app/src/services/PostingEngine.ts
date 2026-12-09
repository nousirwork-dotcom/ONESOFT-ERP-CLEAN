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

/** The payment names on a sales book's links that mean the customer's account. */
const ON_ACCOUNT = ['ACCOUNT', 'ACCOUNT_AMOUNT', 'CUSTOMER_RECEIVABLE', 'CUSTOMER_CODE'];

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
  const [journal] = await tx.update(documentJournals)
    .set({ currentSeq: sql`${documentJournals.currentSeq} + ${documentJournals.increment}` })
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
) {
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
  const ptCfg = journal?.paymentTypesConfig as PaymentTypesConfig | null | undefined;
  const gift = Number((invoice.paymentBreakdown as Record<string, number> | null | undefined)?.GIFT ?? 0);
  const giftAccountId = gift > 0.001
    ? Number((await db.execute(sql`SELECT card_account_id FROM loyalty_settings WHERE org_id = ${orgId}`)).rows[0]?.card_account_id) || null : null;
  if (gift > 0.001 && !giftAccountId) throw new Error('حدد حساب كروت الهدايا من إعدادات الولاء');
  const configLinks = getConfiguredAccountLinks(ptCfg, invoice.paymentMethod).map((link) => (ownCustomer && link.accountId && ON_ACCOUNT.includes(String(link.postingName ?? '').toUpperCase()) ? { ...link, accountId: ownCustomer } : link));
  const hasConfiguredLinks = configLinks.some(l => l.accountId && l.postingName && l.postingSide);

  if (hasConfiguredLinks) {
    if (giftAccountId && !configLinks.some((link) => link.accountId && link.postingName?.toUpperCase() === 'GIFT')) {
      configLinks.push({ accountId: giftAccountId, postingName: 'GIFT', postingSide: 'debit', description: 'كارت هدية / محفظة' });
    }
    const result = await buildLinesFromAccountLinks(configLinks, invoice, orgId);

    if (!result.isBalanced) {
      const debit  = Number(result.totalDebit);
      const credit = Number(result.totalCredit);
      const shortfall = credit - debit;

      if (shortfall > 0.001) {
        const breakdown = invoice.paymentBreakdown as Record<string, number> | null | undefined;

        const orgPayMethods = await db.select({ code: paymentMethods.code, nameAr: paymentMethods.nameAr })
          .from(paymentMethods)
          .where(eq(paymentMethods.orgId, orgId));

        const uncoveredMethods: string[] = [];
        if (breakdown) {
          for (const pm of orgPayMethods) {
            const amt = Number(breakdown[pm.code] ?? 0);
            if (amt > 0.001) {
              const knownAliases: Record<string, string[]> = {
                CASH:    ['CASH', 'CASH_AMOUNT'],
                CARD:    ['CARD', 'CARD_AMOUNT', 'VISA'],
                BANK:    ['BANK', 'BANK_AMOUNT', 'BANK_TRANSFER'],
                ACCOUNT: ['ACCOUNT', 'ACCOUNT_AMOUNT', 'CUSTOMER_RECEIVABLE', 'CUSTOMER_CODE'],
                TAMARA:  ['TAMARA', 'TAMARA_AMOUNT'],
                TABBY:   ['TABBY', 'TABBY_AMOUNT'],
                OTHER:   ['OTHER', 'OTHER_AMOUNT'],
              };
              const aliases = knownAliases[pm.code] ?? [pm.code];
              const isCovered = configLinks.some(l =>
                l.accountId && l.postingName &&
                aliases.some(a => a === l.postingName.toUpperCase())
              );
              if (!isCovered) uncoveredMethods.push(pm.nameAr ?? pm.code);
            }
          }
        }

        if (uncoveredMethods.length > 0) {
          const labels = uncoveredMethods.join('، ');
          const cashAccId = journal?.cashAccountId ?? null;
          if (cashAccId) {
            result.warnings.push(
              `وسائل الدفع التالية ليس لها حساب مُضبَّط في الدفتر: ${labels} — تمت إضافة الفرق (${shortfall.toFixed(3)}) إلى حساب الصندوق الافتراضي`
            );
          } else {
            result.warnings.push(
              `وسائل الدفع التالية ليس لها حساب مُضبَّط في الدفتر: ${labels} (${shortfall.toFixed(3)}) — يُرجى إضافة رابط محاسبي لكل وسيلة في إعدادات الدفتر`
            );
          }
        }

        const cashAccId = journal?.cashAccountId ?? null;
        if (cashAccId) {
          const cashAccs = await db.query.chartOfAccounts.findMany({
            where: (a, { eq }) => eq(a.id, cashAccId),
          });
          const cashAcc = cashAccs[0];
          result.lines.push({
            accountId:   cashAccId,
            accountCode: cashAcc?.code ?? '---',
            accountName: cashAcc?.name ?? 'الصندوق / النقد',
            debit:  shortfall.toFixed(4),
            credit: '0.0000',
            description: `مدفوعات إضافية - ${invoice.invoiceNumber}`,
          });
        }

        const newTotal = (debit + shortfall).toFixed(4);
        result.totalDebit  = cashAccId ? newTotal : result.totalDebit;
        result.isBalanced  = cashAccId ? true : false;
      }
    }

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

  return { lines, warnings, totalDebit: totalDebit.toFixed(4), totalCredit: totalCredit.toFixed(4), isBalanced };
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
  return {
    ...result,
    lines: isReturn
      ? result.lines.map((line) => ({ ...line, debit: line.credit, credit: line.debit }))
      : result.lines,
  };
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
  const isCredit = invoice.paymentMethod === 'credit';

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

  const creditAccId = isCredit
    ? (journal?.supplierAccountId ?? null)
    : (journal?.cashAccountId ?? null);
  const creditAcc = creditAccId ? accMap.get(creditAccId) : null;
  const defaultCreditName = isCredit ? 'ذمم الموردين' : 'الصندوق / النقد';
  if (!creditAccId) warnings.push(isCredit ? 'حساب ذمم الموردين غير محدد في الدفتر' : 'حساب الصندوق غير محدد في الدفتر');
  lines.push({
    accountId: creditAccId,
    accountCode: creditAcc?.code ?? '---',
    accountName: creditAcc?.name ?? defaultCreditName,
    debit: '0.0000',
    credit: total.toFixed(4),
    description: isCredit ? `مورد - ${invoice.supplierName ?? ''}` : `سداد نقدي - ${invoice.invoiceNumber}`,
  });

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
  const entryNumber = reserved?.number ?? await nextEntryNumber(opts.orgId, opts.tx);
  const totalDebit  = opts.lines.reduce((s, l) => s + Number(l.debit),  0);
  const totalCredit = opts.lines.reduce((s, l) => s + Number(l.credit), 0);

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
