import { assertNoVouchersFrom } from '../services/documentStock.js';
import { z } from 'zod';
import { assertNoTemplates } from '../lib/variants.js';
import { assertInUse, limitsFor } from '../lib/productLimits.js';
import { eq, and, desc, like, or, inArray, sql, gte, lte } from 'drizzle-orm';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { salesInvoices, salesInvoiceItems, salesInvoicePayments, paymentMethods, products, customers, stockVouchers, stockVoucherItems, journalEntries, documentJournals, documentRelations, warehouses, users, zatcaPosUnits, organizations } from '../schema.js';
import { TRPCError } from '@trpc/server';
import { validateSalesInvoiceWarehouseContext } from '../lib/salesWarehouseValidation.js';
import { isLateSale } from '../lib/lateSale.js';
import { headerToHalala, resolveInvoiceTaxItems } from '../lib/invoiceTaxValidation.js';
import { assertSalesJournalUnitCanBeUsed } from '../services/zatcaUnitLifecycle.js';
import { issueZatcaDocument } from '../services/zatcaDocumentIssuance.js';
import { removeUnpostedSalesEffects, syncUnpostedSalesEffects } from '../services/salesPostingEffects.js';
import { assertSalesLinked, writeSalesAccountRows } from '../services/bookLinks.js';
import { assertOpenDays, postAfterSave } from '../services/postingPipeline.js';
import { assertFiscalDay } from '../services/fiscalYears.js';
import { documentCurrency } from '../services/baseCurrency.js';
import { assertJournalAccess, assertSalesPermission, assertWarehouseAccess } from '../lib/salesPermissions.js';
import { assertSaleLimits, useRequest, inBranches, salesScreen, type PermissionUser } from '../lib/permissions.js';
import { dropApproval, holdForApproval } from '../services/approvals.js';
import { discountsFor, POINTS, recordDiscounts, refreshTiers } from '../services/discounts.js';
import { applyLoyalty, GIFT, pointsToSpend } from '../services/loyalty.js';
import type { DbClient } from '../services/PostingEngine.js';

function originalDatabaseError(error: unknown): Record<string, unknown> {
  let current = error as Record<string, unknown> | null;
  const visited = new Set<unknown>();
  while (
    current?.cause &&
    typeof current.cause === 'object' &&
    current.cause !== current &&
    !visited.has(current.cause)
  ) {
    visited.add(current.cause);
    current = current.cause as Record<string, unknown>;
  }
  return current ?? {};
}

function databaseErrorField(error: Record<string, unknown>, field: string): string | null {
  const value = error[field];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function salesRelationDocumentType(invoiceType: string | null | undefined): string {
  if (invoiceType === 'return') return 'sales_return';
  if (invoiceType === 'credit_note') return 'credit_note';
  if (invoiceType === 'debit_note') return 'debit_note';
  return 'sales_invoice';
}

// ── تحقق أن جميع بنود الفاتورة تُشير إلى أصناف مسجلة في النظام ──────────────────
async function validateInvoiceItems(items: { productId?: number; productName: string; productCode?: string }[], orgId: number) {
  if (!items || items.length === 0) return;
  for (const item of items) {
    if (!item.productId) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'الصنف غير مسجل، يرجى اختيار صنف من القائمة.' });
    }
    const product = await db.query.products.findFirst({
      where: and(eq(products.id, item.productId), eq(products.orgId, orgId)),
    });
    if (!product) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: `الصنف "${item.productName || item.productCode || ''}" غير مسجل في النظام.` });
    }
  }
}

/** A till gives money back on the spot, so its return may come before the sale is posted; it is then posted after it (documentPosters.ts). */
async function isTillReturn(orgId: number, uuid?: string | null): Promise<boolean> {
  if (!uuid) return false;
  const { rows } = await db.execute(sql`SELECT 1 FROM pos_orders WHERE org_id = ${orgId} AND uuid::text = ${uuid} AND state = 'paying'`);
  return rows.length > 0;
}

async function validateSalesReturnReference(opts: {
  orgId: number;
  /** The till's order that this return is. */
  tillOrder?: string | null;
  sourceDocumentId?: number;
  basedOnNumber?: string;
}) {
  const { orgId, sourceDocumentId, basedOnNumber } = opts;
  const tx = db;
  const original = sourceDocumentId
    ? await tx.query.salesInvoices.findFirst({
        where: and(eq(salesInvoices.id, sourceDocumentId), eq(salesInvoices.orgId, orgId)),
      })
    : basedOnNumber
      ? await tx.query.salesInvoices.findFirst({
          where: and(
            eq(salesInvoices.orgId, orgId),
            eq(salesInvoices.invoiceNumber, basedOnNumber),
            eq(salesInvoices.invoiceType, 'sale'),
          ),
        })
      : null;

  if (
    !original ||
    original.invoiceType !== 'sale' ||
    (!original.isPosted && !(await isTillReturn(orgId, opts.tillOrder))) ||
    original.status === 'draft' ||
    original.status === 'cancelled'
  ) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'مردود المبيعات يجب أن يرتبط بفاتورة مبيعات أصلية مرحّلة',
    });
  }
  return original;
}

// ── توليد رقم فاتورة المبيعات من دفتر المستندات داخل transaction ───────────────
// القواعد:
// - آخر رقم مستخدم = currentSeq (0 = لم يُستخدم شيء بعد).
// - الرقم التالي = max(آخر رقم مستخدم + increment, أول رقم).
// - حقل "آخر رقم" (lastNumber) هو الحد الأقصى فقط، وليس الرقم التالي.
async function generateInvoiceNumberForJournal(tx: any, journalId: number, orgId: number): Promise<string> {
  // The book's row is locked till the save ends: two saves at the same moment never take the same number.
  await tx.execute(sql`SELECT 1 FROM document_journals WHERE id = ${journalId} AND org_id = ${orgId} FOR UPDATE`);
  const journal = await tx.query.documentJournals.findFirst({
    where: and(eq(documentJournals.id, journalId), eq(documentJournals.orgId, orgId)),
  });
  if (!journal) throw new Error('الدفتر غير موجود');

  const firstNumber = journal.firstNumber ?? 1;
  const increment   = journal.increment ?? 1;
  const lastNumber  = journal.lastNumber ?? 999999;

  let lastUsed = journal.currentSeq ?? 0;
  if (lastUsed === 0) {
    // لم يُستخدم شيء بعد: نبدأ من قبل أول رقم بمقدار increment ليصبح الرقم التالي = firstNumber
    lastUsed = firstNumber - increment;
  }

  let nextSeq = lastUsed + increment;
  if (nextSeq < firstNumber) nextSeq = firstNumber;
  if (nextSeq > lastNumber) throw new Error('تم استنفاد أرقام دفتر المستندات');

  await tx.update(documentJournals)
    .set({ currentSeq: nextSeq, updatedAt: new Date() })
    .where(eq(documentJournals.id, journalId));

  const prefix  = journal.numberPrefix ?? 'INV';
  const digits  = journal.numDigits ?? 6;
  const numPart = String(nextSeq).padStart(digits, '0');
  if (journal.includeYear) return `${prefix}${new Date().getFullYear()}-${numPart}`;
  return `${prefix}${numPart}`;
}

// ── توليد رقم مسودة من دفتر المستندات داخل transaction ───────────────────────────
async function generateDraftNumberForJournal(tx: any, journalId: number, orgId: number): Promise<string> {
  const journal = await tx.query.documentJournals.findFirst({
    where: and(eq(documentJournals.id, journalId), eq(documentJournals.orgId, orgId)),
  });
  if (!journal) throw new Error('الدفتر غير موجود');

  const firstNumber = journal.draftFirstNumber ?? 1;
  const lastNumber  = journal.draftLastNumber ?? 999999;

  let lastUsed = journal.draftCurrentSeq ?? 0;
  if (lastUsed === 0) {
    lastUsed = firstNumber - 1;
  }

  let nextSeq = lastUsed + 1;
  if (nextSeq < firstNumber) nextSeq = firstNumber;
  if (nextSeq > lastNumber) throw new Error('تم استنفاد أرقام مسودات دفتر المستندات');

  await tx.update(documentJournals)
    .set({ draftCurrentSeq: nextSeq, updatedAt: new Date() })
    .where(eq(documentJournals.id, journalId));

  const prefix = journal.draftNumberPrefix ?? 'DRAFT';
  const digits = journal.draftNumDigits ?? 6;
  const numPart = String(nextSeq).padStart(digits, '0');
  return `${prefix}${numPart}`;
}

// ── تحديد المخزن/الفرع الصحيح: إذا لم يُرسل warehouseId نحله من دفتر المستندات ──
async function resolveInvoiceWarehouseId(
  tx: any,
  inputWarehouseId: number | null | undefined,
  journalId: number | null | undefined,
  orgId: number,
): Promise<number> {
  if (inputWarehouseId) return inputWarehouseId;

  if (journalId) {
    const journal = await tx.query.documentJournals.findFirst({
      where: and(eq(documentJournals.id, journalId), eq(documentJournals.orgId, orgId)),
    });
    if (journal?.warehouseId) return journal.warehouseId;
  }

  throw new TRPCError({ code: 'BAD_REQUEST', message: 'لا يمكن الحفظ بدون اختيار الفرع' });
}

/** The invoice a return, credit note or debit note corrects. */
async function correctedInvoice(tx: DbClient, orgId: number, type: string | undefined, sourceId: number | null | undefined) {
  if (!sourceId || !['return', 'credit_note', 'debit_note'].includes(type ?? '')) return null;
  return tx.query.salesInvoices.findFirst({
    where: and(eq(salesInvoices.id, sourceId), eq(salesInvoices.orgId, orgId)),
    columns: { currency: true, exchangeRate: true, baseRate: true },
  });
}

/** The money the customer's points took off, on the lines that kept the automatic discount. */
const pointsSpent = (automatic: Awaited<ReturnType<typeof discountsFor>> | null | undefined, items: Array<{ discountPercent?: string | null }>) => (automatic?.lines ?? []).reduce((sum, line, index) =>
  Number(items[index]?.discountPercent ?? 0) < line.percent - 0.00001 ? sum : sum + line.sources.reduce((part, source) => part + (source.ruleId === POINTS ? source.amount : 0), 0), 0);

/** What a card pays of a sale; undefined when the payment is not being set. */
function giftPaid(breakdown: Record<string, number> | null | undefined, code: string | undefined) {
  if (breakdown == null) return undefined;
  const amount = Number(breakdown[GIFT] ?? 0);
  if (amount > 0 && !code?.trim()) throw new TRPCError({ code: 'BAD_REQUEST', message: 'اكتب كود كارت الهدية' });
  return amount > 0 ? { code: code!, amount } : null;
}

/** What the discount rules give a sale, an order or a quotation. */
async function automaticDiscounts(
  orgId: number,
  sale: { invoiceType: string; sourceDocumentId?: number | null; invoiceDate: string | Date; warehouseId?: number | null; customerId?: number | null; currency?: string | null; exchangeRate?: string | null },
  items: Array<{ productId?: number | null; quantity: string; unitPrice: string; discountPercent?: string | null; isFree?: boolean }>,
  use: { coupon?: string; points?: number; invoiceId?: number; userId?: number } = {},
) {
  // Without a discount there is nothing to explain.
  if (!['sale', 'quote', 'order'].includes(sale.invoiceType) || !items.some((item) => item.isFree || Number(item.discountPercent) > 0)) return null;
  const points = await pointsToSpend(orgId, sale.customerId, use.points ?? 0, use.invoiceId);
  if (points.error) throw new TRPCError({ code: 'BAD_REQUEST', message: points.error });
  const { baseRate } = await documentCurrency(db, orgId, { currency: sale.currency ?? undefined, exchangeRate: sale.exchangeRate ?? undefined });
  const result = await discountsFor(orgId, {
    date: (sale.invoiceDate instanceof Date ? sale.invoiceDate.toLocaleDateString('en-CA') : sale.invoiceDate).slice(0, 10),
    warehouseId: sale.warehouseId ?? null, customerId: sale.customerId ?? null, coupon: use.coupon, points: points.value, rate: Number(baseRate) || 1, invoiceId: use.invoiceId, userId: use.userId,
  }, items.map((item) => ({ productId: item.productId, quantity: Number(item.quantity) || 0, price: Number(item.unitPrice) || 0 })));
  if (result.couponError) throw new TRPCError({ code: 'BAD_REQUEST', message: `${result.couponError}. شيله من الفاتورة` });
  // Free goods are what an offer gives now, or gave in the quotation or order behind this sale.
  const wanted = new Map<number, number>();
  for (const item of items) {
    if (!item.isFree) continue;
    if (!item.productId || Number(item.unitPrice) !== 0) throw new TRPCError({ code: 'BAD_REQUEST', message: 'الصنف المجاني لازم يكون من غير سعر' });
    wanted.set(item.productId, (wanted.get(item.productId) ?? 0) + Number(item.quantity));
  }
  if (wanted.size) {
    const { rows } = await db.execute(sql`
      SELECT i.product_id, sum(i.quantity) AS quantity FROM sales_invoice_items i JOIN sales_invoices d ON d.id = i.invoice_id
      WHERE i.is_free AND d.id = ${sale.sourceDocumentId ?? 0} AND d.org_id = ${orgId} AND d.invoice_type IN ('quote', 'order') GROUP BY i.product_id`);
    const agreed = new Map(rows.map((row) => [Number(row.product_id), Number(row.quantity)]));
    for (const [productId, quantity] of wanted) {
      const given = Math.max(result.free.find((item) => item.productId === productId)?.quantity ?? 0, agreed.get(productId) ?? 0);
      if (quantity > given + 0.0001 && !isLateSale()) throw new TRPCError({ code: 'BAD_REQUEST', message: `الكمية المجانية ${quantity} أكتر من العرض (${given})` });
    }
  }
  return result;
}

/**
 * A sale is already with the customer and the tax authority, so it takes
 * effect; only its posting waits for approval.
 */
async function holdSale(tx: DbClient, user: PermissionUser & { name?: string | null }, id: number) {
  const invoice = await tx.query.salesInvoices.findFirst({ where: and(eq(salesInvoices.id, id), eq(salesInvoices.orgId, user.orgId)) });
  if (!invoice || invoice.status === 'draft' || invoice.status === 'cancelled' || ['quote', 'order'].includes(invoice.invoiceType)) return;
  await holdForApproval(tx, user, {
    table: 'sales', id, screen: salesScreen(invoice.invoiceType), number: invoice.invoiceNumber, date: invoice.invoiceDate,
    amount: Number(invoice.total) * Number(invoice.baseRate), warehouseId: invoice.warehouseId, journalId: invoice.journalId,
  });
}

/**
 * An invoice that leaves a debt (paid on credit, or with something still owing) names its customer: a debt on
 * «عميل نقدي» has nobody to collect it from. Quotations and orders move no money; drafts are not final.
 */
async function assertCustomerForCredit(orgId: number, sale: { status?: string | null; invoiceType?: string | null; paymentMethod?: string | null; remainingAmount?: string | number | null; paymentBreakdown?: Record<string, number> | null; customerId?: number | null; journalId?: number | null }) {
  if (sale.status === 'draft' || sale.invoiceType === 'quote' || sale.invoiceType === 'order' || sale.customerId) return;
  // On the customer's account (آجل) in the payment too, as the posting reads it.
  const onAccount = ['ACCOUNT', 'ACCOUNT_AMOUNT', 'CUSTOMER_RECEIVABLE'].reduce((s, k) => s + Number(sale.paymentBreakdown?.[k] ?? 0), 0);
  const owing = sale.paymentMethod === 'credit' || Number(sale.remainingAmount ?? 0) > 0.005 || onAccount > 0.005;
  if (owing) throw new TRPCError({ code: 'BAD_REQUEST', message: 'البيع الآجل أو بمبلغ متبقٍّ يتطلب اختيار العميل؛ لا يُسجَّل دين على «عميل نقدي»' });
  // A book may require a customer on every invoice.
  if (sale.journalId) {
    const book = await db.query.documentJournals.findFirst({ where: and(eq(documentJournals.id, sale.journalId), eq(documentJournals.orgId, orgId)) });
    if (book?.requireCustomer) throw new TRPCError({ code: 'BAD_REQUEST', message: `دفتر «${book.name}» لا يحفظ فاتورة بدون عميل؛ اختر العميل` });
  }
}
/** A due date is not before the invoice's own date. */
function assertDueDate(invoiceDate?: string | Date | null, dueDate?: string | Date | null) {
  if (!invoiceDate || !dueDate) return;
  const a = String(invoiceDate instanceof Date ? invoiceDate.toISOString() : invoiceDate).slice(0, 10), b = String(dueDate instanceof Date ? dueDate.toISOString() : dueDate).slice(0, 10);
  if (b < a) throw new TRPCError({ code: 'BAD_REQUEST', message: `تاريخ الدفع ${b} قبل تاريخ الفاتورة ${a}` });
}

export const salesRouter = router({
  // قائمة الفواتير/عروض الأسعار
  list: protectedProcedure
    .input(z.object({
      page: z.number().default(1),
      limit: z.number().default(200),
      search: z.string().optional(),
      status: z.string().optional(),
      invoiceType: z.enum(['sale', 'return', 'quote', 'order', 'credit_note', 'debit_note']).optional(),
      dateFrom: z.string().optional(),      // YYYY-MM-DD
      dateTo: z.string().optional(),        // YYYY-MM-DD
      warehouseId: z.number().optional(),    // فلتر المخزن
      customerSearch: z.string().optional(), // بحث باسم/كود العميل
      customerId: z.number().optional(),     // فلتر بـ ID العميل
      excludeReturns: z.boolean().optional(),// استثناء المردودات
      numberPrefix: z.string().optional(),   // فلتر دفتر المستند (بادئة الرقم)
      excludeCancelled: z.boolean().optional(), // استثناء الملغاة
      excludeFullyConverted: z.boolean().optional(), // استثناء أوامر البيع المحوّلة بالكامل
      /** «browse»: what a documents list shows, not the whole document (a year of them is a few megabytes less). */
      fields: z.enum(['all', 'browse']).optional(),
    }).optional())
    .query(async ({ ctx, input }) => {
      const orgId = ctx.user.orgId;
      // The period, type and branch asked for are read from the database, not filtered after reading every document.
      const fromDay = input?.dateFrom ? new Date(input.dateFrom) : null; fromDay?.setHours(0, 0, 0, 0);
      const toDay = input?.dateTo ? new Date(input.dateTo) : null; toDay?.setHours(23, 59, 59, 999);
      const allRecords = await db.query.salesInvoices.findMany({
        where: and(
          eq(salesInvoices.orgId, orgId),
          fromDay ? gte(salesInvoices.invoiceDate, fromDay) : undefined,
          toDay ? lte(salesInvoices.invoiceDate, toDay) : undefined,
          input?.invoiceType ? eq(salesInvoices.invoiceType, input.invoiceType as never) : undefined,
          input?.warehouseId ? eq(salesInvoices.warehouseId, input.warehouseId) : undefined,
          input?.customerId ? eq(salesInvoices.customerId, input.customerId) : undefined,
        ),
        orderBy: [desc(salesInvoices.invoiceDate), desc(salesInvoices.id)],
        ...(input?.fields === 'browse' ? { columns: {
          id: true, invoiceType: true, invoiceNumber: true, invoiceDate: true, customerId: true, customerName: true, warehouseId: true, userId: true,
          paymentMethod: true, total: true, paidAmount: true, remainingAmount: true, status: true, isPosted: true, basedOnNumber: true,
        } } : {}),
      }) as Array<typeof salesInvoices.$inferSelect>;
      const [warehousesList, usersList] = await Promise.all([
        db.query.warehouses.findMany({ where: eq(warehouses.orgId, orgId) }),
        db.query.users.findMany({ where: eq(users.orgId, orgId) }),
      ]);
      const warehouseMap = new Map(warehousesList.map(w => [w.id, w.name]));
      const userMap = new Map(usersList.map(u => [u.id, u.name]));
      const records = allRecords.map(r => ({
        ...r,
        warehouseName: warehouseMap.get(r.warehouseId!) ?? null,
        userName: userMap.get(r.userId!) ?? null,
      }));
      let filtered = records;
      if (input?.invoiceType) {
        filtered = filtered.filter(r => r.invoiceType === input.invoiceType);
      }
      if (input?.excludeReturns) {
        filtered = filtered.filter(r => r.invoiceType !== 'return');
      }
      if (input?.excludeCancelled) {
        filtered = filtered.filter(r => r.status !== 'cancelled');
      }

      // ── استثناء المستندات المحوّلة بالكامل (أوامر البيع وعروض الأسعار) ────────
      if (input?.excludeFullyConverted && (input?.invoiceType === 'order' || input?.invoiceType === 'quote') && filtered.length > 0) {
        const sourceType = input.invoiceType; // 'order' | 'quote'
        // اجمع الفواتير التي تستند إلى هذا النوع من المستندات
        const referencingInvoices = await db.query.salesInvoices.findMany({
          where: and(
            eq(salesInvoices.orgId, orgId),
            eq(salesInvoices.basedOnType, sourceType),
          ),
        });
        // مجموعة أرقام الأوامر التي لها فاتورة مستندة
        const referencedNums = new Set(referencingInvoices.map(r => r.basedOnNumber).filter(Boolean) as string[]);

        if (referencedNums.size > 0) {
          const ordersToCheck = filtered.filter(o => referencedNums.has(o.invoiceNumber!));
          const fullyConvertedIds = new Set<number>();

          for (const order of ordersToCheck) {
            // أصناف الأمر
            const orderItems = await db.query.salesInvoiceItems.findMany({
              where: eq(salesInvoiceItems.invoiceId, order.id),
            });
            if (orderItems.length === 0) continue;

            // كميات المُحوَّل من الفواتير المستندة لهذا الأمر
            const refInvs = referencingInvoices.filter(r => r.basedOnNumber === order.invoiceNumber);
            const usedQty = new Map<number, number>();
            for (const inv of refInvs) {
              const invItems = await db.query.salesInvoiceItems.findMany({
                where: eq(salesInvoiceItems.invoiceId, inv.id),
              });
              for (const it of invItems) {
                if (it.productId) {
                  usedQty.set(it.productId, (usedQty.get(it.productId) ?? 0) + parseFloat(it.quantity as string));
                }
              }
            }

            // إذا جميع الأصناف تمت تغطيتها → الأمر مكتمل التحويل
            const allCovered = orderItems.every(i => {
              if (!i.productId) return false;
              const ordered = parseFloat(i.quantity as string);
              const used = usedQty.get(i.productId) ?? 0;
              return used >= ordered - 0.001;
            });
            if (allCovered) fullyConvertedIds.add(order.id);
          }

          if (fullyConvertedIds.size > 0) {
            filtered = filtered.filter(o => !fullyConvertedIds.has(o.id));
          }
        }
      }
      if (input?.status) {
        filtered = filtered.filter(r => r.status === input.status);
      }
      if (input?.warehouseId) {
        filtered = filtered.filter(r => r.warehouseId === input.warehouseId);
      }
      if (input?.search) {
        const q = input.search.toLowerCase();
        filtered = filtered.filter(r =>
          r.invoiceNumber?.toLowerCase().includes(q) ||
          r.customerName?.toLowerCase().includes(q)
        );
      }
      if (input?.customerId) {
        filtered = filtered.filter(r => r.customerId === input.customerId);
      }
      if (input?.customerSearch) {
        const q = input.customerSearch.toLowerCase();
        filtered = filtered.filter(r =>
          r.customerName?.toLowerCase().includes(q)
        );
      }
      if (input?.dateFrom) {
        const from = new Date(input.dateFrom);
        from.setHours(0, 0, 0, 0);
        filtered = filtered.filter(r => new Date(r.invoiceDate) >= from);
      }
      if (input?.dateTo) {
        const to = new Date(input.dateTo);
        to.setHours(23, 59, 59, 999);
        filtered = filtered.filter(r => new Date(r.invoiceDate) <= to);
      }
      if (input?.numberPrefix) {
        const pfx = input.numberPrefix.toLowerCase();
        filtered = filtered.filter(r => r.invoiceNumber?.toLowerCase().startsWith(pfx));
      }
      filtered = await inBranches(ctx.user, filtered, (row) => row.warehouseId);
      const limit = input?.limit || 200;
      const page = input?.page || 1;
      return filtered.slice((page - 1) * limit, page * limit);
    }),

  /** The documents of a type the record arrows step through, by number: their ids alone, all of them. */
  navIds: protectedProcedure
    .input(z.object({ invoiceType: z.enum(['sale', 'return', 'quote', 'order', 'credit_note', 'debit_note']) }))
    .query(async ({ ctx, input }) => {
      const rows = await db.select({ id: salesInvoices.id, warehouseId: salesInvoices.warehouseId }).from(salesInvoices)
        .where(and(eq(salesInvoices.orgId, ctx.user.orgId), eq(salesInvoices.invoiceType, input.invoiceType))).orderBy(salesInvoices.id);
      return (await inBranches(ctx.user, rows, (row) => row.warehouseId)).map((row) => ({ id: row.id }));
    }),

  // رقم المستند التالي — تنسيق: INV-YYYY-XXXXXX
  nextNumber: protectedProcedure
    .input(z.object({ prefix: z.string().optional() }).optional())
    .query(async ({ ctx, input }) => {
      const prefix = input?.prefix || 'INV';
      const year = new Date().getFullYear();
      const yearPrefix = `${prefix}-${year}-`;
      const last = await db.query.salesInvoices.findFirst({
        where: eq(salesInvoices.orgId, ctx.user.orgId),
        orderBy: [desc(salesInvoices.id)],
      });
      if (!last) return `${yearPrefix}000001`;
      // استخراج الرقم من آخر فاتورة في نفس السنة
      const match = last.invoiceNumber.match(new RegExp(`${prefix}-(\\d{4})-(\\d+)`));
      if (match && parseInt(match[1]) === year) {
        const num = parseInt(match[2]) + 1;
        return `${yearPrefix}${String(num).padStart(6, '0')}`;
      }
      // سنة مختلفة أو تنسيق قديم — ابدأ من 1
      return `${yearPrefix}000001`;
    }),

  // تفاصيل مستند
  get: protectedProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ ctx, input }) => {
      const invoice = await db.query.salesInvoices.findFirst({
        where: and(eq(salesInvoices.id, input.id), eq(salesInvoices.orgId, ctx.user.orgId)),
      });
      if (!invoice) throw new Error('المستند غير موجود');
      const items = await db.query.salesInvoiceItems.findMany({
        where: eq(salesInvoiceItems.invoiceId, input.id),
        orderBy: (i, { asc }) => [asc(i.sortOrder)],
      });

      // إرجاع اسم المخزن/الفرع مع المستند لتعبئة الحقل عند فتح سجل محفوظ
      let warehouseName: string | null = null;
      if (invoice.warehouseId) {
        const wh = await db.query.warehouses.findFirst({
          where: and(eq(warehouses.id, invoice.warehouseId), eq(warehouses.orgId, ctx.user.orgId)),
        });
        warehouseName = wh?.name ?? null;
      }

      const journal = invoice.journalId
        ? await db.query.documentJournals.findFirst({
            where: and(
              eq(documentJournals.id, invoice.journalId),
              eq(documentJournals.orgId, ctx.user.orgId),
            ),
            columns: { zatcaPosUnitId: true },
          })
        : null;

      return {
        ...invoice,
        warehouseName,
        items,
        // A journal linked to a POS unit is the Phase 2 printing boundary.
        zatcaPhase2: Boolean(
          journal?.zatcaPosUnitId
          || (invoice.zatcaQrCode && invoice.zatcaXml && invoice.zatcaHash),
        ),
      };
    }),

  // إنشاء فاتورة/عرض سعر
  create: protectedProcedure
    .input(z.object({
      invoiceNumber: z.string(),
      invoiceType: z.enum(['sale', 'return', 'quote', 'order', 'credit_note', 'debit_note']).default('sale'),
      invoiceDate: z.string(),
      dueDate: z.string().optional(),
      customerId: z.number().optional(),
      customerName: z.string().optional(),
      customerType: z.string().optional(),
      customerTaxNumber: z.string().optional(),
      sellerUserId: z.number().optional(),
      warehouseId: z.number().optional(),
      journalId: z.number().optional(),
      currency: z.string().optional(),
      exchangeRate: z.string().optional(),
      subtotal: z.string().default('0'),
      discountPercent: z.string().default('0'),
      discountAmount: z.string().default('0'),
      taxAmount: z.string().default('0'),
      total: z.string().default('0'),
      paidAmount: z.string().default('0'),
      remainingAmount: z.string().default('0'),
      paymentBreakdown: z.record(z.string(), z.number()).optional().nullable(),
      paymentMethod: z.enum(['cash', 'bank', 'credit', 'check', 'other']).default('cash'),
      status: z.enum(['draft', 'confirmed', 'cancelled', 'paid']).default('confirmed'),
      notes: z.string().optional(),
      docTypeId: z.number().optional(),
      basedOnType: z.string().optional(),
      basedOnNumber: z.string().optional(),
      sourceDocumentId: z.number().optional(),
      zatcaInvoiceType: z.enum(['standard', 'simplified']).optional(),
      draftNumber: z.string().optional(),
      couponCode: z.string().max(40).optional(),
      redeemPoints: z.number().int().min(0).optional(),
      giftCard: z.string().max(40).optional(),
      items: z.array(z.object({
        productId: z.number().optional(),
        taxId: z.number().int().positive().optional(),
        productCode: z.string().optional(),
        productName: z.string(),
        unit: z.string().optional(),
        quantity: z.string(),
        unitPrice: z.string(),
        discountPercent: z.string().default('0'),
        isFree: z.boolean().optional(),
        discountAmount: z.string().default('0'),
        taxPercent: z.string().default('0'),
        taxAmount: z.string().default('0'),
        total: z.string(),
        sortOrder: z.number().optional(),
      })),
    }))
    .mutation(async ({ ctx, input }) => {
      const { items: rawItems, dueDate, couponCode, redeemPoints, giftCard, ...invoiceData } = input;
      const orgId = ctx.user.orgId;
      await assertSalesPermission(ctx.user, 'save');
      await assertJournalAccess(ctx.user, invoiceData.journalId);
      await assertWarehouseAccess(ctx.user, invoiceData.warehouseId);
      const automatic = await automaticDiscounts(orgId, invoiceData, rawItems, { coupon: couponCode, points: redeemPoints, userId: ctx.user.id });
      const excess = await assertSaleLimits(ctx.user, invoiceData, rawItems, automatic?.lines.map((line) => line.percent)).catch((error: unknown) => {
        if (!isLateSale()) throw error;
        invoiceData.notes = `${invoiceData.notes ?? ''}\nتجاوز الحد المسموح: ${error instanceof Error ? error.message : error}`.trim();
        return null;
      });
      const items = await resolveInvoiceTaxItems(rawItems, orgId);
      // Kept to the halala from the start: its amounts and payment parts, never a fraction of one.
      headerToHalala(invoiceData as Parameters<typeof headerToHalala>[0]);
      // An order or a quotation is not paid: whatever the screen sent, nothing is paid on it (as in purchases).
      if (invoiceData.invoiceType === 'order' || invoiceData.invoiceType === 'quote') {
        Object.assign(invoiceData, { paymentBreakdown: undefined, paidAmount: '0', remainingAmount: '0',
          ...(invoiceData.status === 'paid' ? { status: 'confirmed' as const } : {}) });
      }
      const isDraft = invoiceData.status === 'draft';
      await assertCustomerForCredit(orgId, invoiceData);
      assertDueDate(invoiceData.invoiceDate, dueDate);
      if (!isDraft) await assertSalesJournalUnitCanBeUsed(orgId, invoiceData.journalId);
      if (!isDraft && ['credit_note', 'debit_note'].includes(invoiceData.invoiceType)) {
        if (!invoiceData.basedOnNumber?.trim() && !invoiceData.sourceDocumentId) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'الإشعار يتطلب مرجع فاتورة المبيعات الأصلية' });
        }
        if (!invoiceData.notes?.trim()) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'الإشعار يتطلب سبب الإصدار' });
        }
        const original = invoiceData.sourceDocumentId
          ? await db.query.salesInvoices.findFirst({
              where: and(eq(salesInvoices.id, invoiceData.sourceDocumentId), eq(salesInvoices.orgId, orgId)),
              columns: {
                id: true, invoiceType: true, invoiceNumber: true, invoiceDate: true,
                customerId: true, customerName: true, currency: true, warehouseId: true,
                journalId: true, zatcaUuid: true, zatcaStatus: true, zatcaInvoiceType: true,
                status: true, total: true,
              },
            })
          : invoiceData.basedOnNumber
            ? await db.query.salesInvoices.findFirst({
                where: and(
                  eq(salesInvoices.orgId, orgId),
                  eq(salesInvoices.invoiceNumber, invoiceData.basedOnNumber),
                  eq(salesInvoices.invoiceType, 'sale'),
                ),
                columns: {
                  id: true, invoiceType: true, invoiceNumber: true, invoiceDate: true,
                  customerId: true, customerName: true, currency: true, warehouseId: true,
                  journalId: true, zatcaUuid: true, zatcaStatus: true, zatcaInvoiceType: true,
                  status: true, total: true,
                },
              })
            : null;
        if (
          !original ||
          original.invoiceType !== 'sale' ||
          original.status === 'draft' ||
          original.status === 'cancelled' ||
          original.customerId == null
        ) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'مرجع الإشعار يجب أن يكون فاتورة مبيعات أصلية، وليس مستند مشتريات أو إشعاراً آخر' });
        }
        invoiceData.sourceDocumentId = original.id;
        invoiceData.basedOnNumber = original.invoiceNumber;
        invoiceData.basedOnType = 'sale';
        invoiceData.zatcaInvoiceType = original.zatcaInvoiceType === 'standard' ? 'standard' : 'simplified';
        if (invoiceData.customerId !== original.customerId) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'العميل يجب أن يطابق العميل في الفاتورة الأصلية' });
        }
        if (invoiceData.currency && invoiceData.currency !== (original.currency ?? 'SAR')) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'عملة الإشعار يجب أن تطابق عملة الفاتورة الأصلية' });
        }
        if (invoiceData.warehouseId != null && invoiceData.warehouseId !== original.warehouseId) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'مخزن/فرع الإشعار يجب أن يطابق الفاتورة الأصلية' });
        }
        if (invoiceData.journalId != null) {
          const journal = await db.query.documentJournals.findFirst({
            where: and(eq(documentJournals.id, invoiceData.journalId), eq(documentJournals.orgId, orgId)),
            columns: { id: true, docType: true, warehouseId: true, zatcaPosUnitId: true },
          });
          if (!journal || journal.docType !== invoiceData.invoiceType) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: 'دفتر الإشعار يجب أن يكون من النوع الصحيح' });
          }
          if (journal.warehouseId !== original.warehouseId) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: 'دفتر الإشعار يجب أن يكون مرتبطاً بمخزن/فرع الفاتورة الأصلية' });
          }
          if (original.journalId) {
            const sourceJournal = await db.query.documentJournals.findFirst({
              where: and(eq(documentJournals.id, original.journalId), eq(documentJournals.orgId, orgId)),
              columns: { zatcaPosUnitId: true },
            });
            if (sourceJournal?.zatcaPosUnitId !== journal.zatcaPosUnitId) {
              throw new TRPCError({ code: 'BAD_REQUEST', message: 'دفتر الإشعار يجب أن يرتبط بوحدة ZATCA نفسها للفواتير الأصلية' });
            }
          }
        }
      }

      // ── تحقق: المسودة لا تخضع للتحققات المشددة (لا مخزن/فرع، لا أصناف) ─────
      if (!isDraft) {
        // ── تحقق: سياق المخزن/الفرع الموحد (المخزن = الفرع في مسار المستندات) ──
        await validateSalesInvoiceWarehouseContext({
          warehouseId: invoiceData.warehouseId,
          journalId: invoiceData.journalId,
          sellerUserId: invoiceData.sellerUserId,
          sourceDocumentId: invoiceData.sourceDocumentId,
          orgId,
        });

        // ── تحقق: جميع الأصناف مسجلة في النظام (لا يُقبل نص يدوي بدون productId) ──
        await validateInvoiceItems(items, orgId);

        if (invoiceData.invoiceType === 'return') {
          if (!invoiceData.notes?.trim()) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: 'مردود المبيعات يتطلب سبب الإصدار' });
          }
          const original = await validateSalesReturnReference({
            tillOrder: invoiceData.draftNumber,
            orgId,
            sourceDocumentId: invoiceData.sourceDocumentId,
            basedOnNumber: invoiceData.basedOnNumber,
          });
          invoiceData.sourceDocumentId = original.id;
          invoiceData.basedOnNumber = original.invoiceNumber;
          invoiceData.basedOnType = 'sale';
        }
      }
      const { invoice, finalInvoiceNumber } = await db.transaction(async (tx) => {
        await assertOpenDays(tx, orgId, invoiceData.invoiceDate);
        await assertFiscalDay(tx, orgId, invoiceData.invoiceDate);
        // حلّ warehouseId من الدفتر إذا لم يُرسل، أو رفض الحفظ إذا تعذّر
        const resolvedWarehouseId = await resolveInvoiceWarehouseId(
          tx,
          invoiceData.warehouseId,
          invoiceData.journalId,
          orgId,
        );

        if (!isDraft && invoiceData.invoiceType === 'return') {
          const original = await validateSalesReturnReference({
            tillOrder: invoiceData.draftNumber,
            orgId,
            sourceDocumentId: invoiceData.sourceDocumentId,
            basedOnNumber: invoiceData.basedOnNumber,
          });
          invoiceData.sourceDocumentId = original.id;
          invoiceData.basedOnNumber = original.invoiceNumber;
          invoiceData.basedOnType = 'sale';
        }

        // ── حجز الرقم التسلسلي داخل نفس transaction الحفظ ──────────────────
        // المسودة لا تستهلك الرقم الرسمي من دفتر المستندات.
        // قفل استشاري على الدفتر لمنع race conditions بين مستخدمين متعددين
        if (invoiceData.journalId && !isDraft) {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(${invoiceData.journalId}::bigint)`);
        }
        let finalInvoiceNumber = invoiceData.invoiceNumber;
        let draftNumber: string | undefined = undefined;
        if (isDraft && invoiceData.journalId) {
          // المسودة تحصل على رقم من مسلسل مسودات الدفتر
          draftNumber = await generateDraftNumberForJournal(tx, invoiceData.journalId, orgId);
          finalInvoiceNumber = draftNumber;
        } else if (!isDraft && invoiceData.journalId) {
          finalInvoiceNumber = await generateInvoiceNumberForJournal(tx, invoiceData.journalId, orgId);
        }

        const currency = await documentCurrency(tx, orgId, invoiceData, null,
          await correctedInvoice(tx, orgId, invoiceData.invoiceType, invoiceData.sourceDocumentId));
        let invoice: typeof salesInvoices.$inferSelect;
        const organization = await tx.query.organizations.findFirst({
          where: eq(organizations.id, orgId),
          columns: { name: true, nameEn: true, taxNumber: true, commercialReg: true, zatcaConfig: true },
        });
        try {
          const [row] = await tx.insert(salesInvoices).values({
            ...invoiceData,
            ...currency,
            warehouseId: resolvedWarehouseId,
            invoiceNumber: finalInvoiceNumber,
            draftNumber: draftNumber ?? invoiceData.draftNumber,
            orgId,
            userId: ctx.user.id,
            invoiceDate: new Date(invoiceData.invoiceDate),
            ...(isDraft ? {} : {
              sellerLegalName: organization?.name ?? null,
              sellerTaxNumber: organization?.taxNumber ?? null,
            }),
            ...(dueDate ? { dueDate: new Date(dueDate) } : {}),
          }).returning();
          invoice = row;
        } catch (e: any) {
          const cause = originalDatabaseError(e);
          console.error('[sales.create] INSERT ERROR:', {
            message: typeof e?.message === 'string' ? e.message : String(e),
            causeMessage: databaseErrorField(cause, 'message'),
            code: databaseErrorField(cause, 'code') ?? databaseErrorField(e, 'code'),
            sqlState: databaseErrorField(cause, 'code') ?? databaseErrorField(e, 'code'),
            detail: databaseErrorField(cause, 'detail') ?? databaseErrorField(e, 'detail'),
            hint: databaseErrorField(cause, 'hint'),
            constraint: databaseErrorField(cause, 'constraint') ?? databaseErrorField(e, 'constraint'),
            table: databaseErrorField(cause, 'table') ?? databaseErrorField(e, 'table'),
            column: databaseErrorField(cause, 'column'),
            schema: databaseErrorField(cause, 'schema'),
            data: { invoiceNumber: finalInvoiceNumber, orgId, paymentMethod: invoiceData.paymentMethod },
          });
          throw e;
        }
        await assertNoTemplates(tx, ctx.user.orgId, items.map((item: { productId?: number | null }) => item.productId));
        await assertInUse(tx, ctx.user, 'sales', invoiceData.invoiceType, resolvedWarehouseId, items.map((item) => item.productId));
        if (items.length > 0) {
          await tx.insert(salesInvoiceItems).values(
            items.map((item, idx) => ({
              ...item,
              invoiceId: invoice.id,
              orgId,
              sortOrder: item.sortOrder ?? idx,
            }))
          );
        }
        if (invoice.sourceDocumentId) {
          const parent = await tx.query.salesInvoices.findFirst({
            where: and(
              eq(salesInvoices.id, invoice.sourceDocumentId),
              eq(salesInvoices.orgId, orgId),
            ),
            columns: { id: true, invoiceType: true },
          });
          if (parent) {
            await tx.insert(documentRelations).values({
              orgId,
              sourceDocumentType: salesRelationDocumentType(parent.invoiceType),
              sourceDocumentId: parent.id,
              generatedDocumentType: salesRelationDocumentType(invoice.invoiceType),
              generatedDocumentId: invoice.id,
              relationType: 'parent_child',
              postingBatchId: null,
            });
          }
        }

        // ── تسجيل تفاصيل الدفع داخل نفس transaction الإنشاء عند تأكيد الدفع ─────
        // يضمن ذلك عدم ترك فاتورة بدون دفع في قاعدة البيانات.
        if (!isDraft && invoiceData.paymentBreakdown != null) {
          const pmEntries = Object.entries(invoiceData.paymentBreakdown).filter(([, v]) => v > 0);
          if (pmEntries.length > 0) {
            const pms = await tx.query.paymentMethods.findMany({
              where: eq(paymentMethods.orgId, orgId),
            });
            const pmMap = new Map(pms.map(p => [p.code, p.nameAr]));
            await tx.insert(salesInvoicePayments).values(
              pmEntries.map(([code, amount]) => ({
                orgId,
                invoiceId: invoice.id,
                paymentMethodCode: code,
                paymentMethodName: pmMap.get(code) ?? code,
                amount: amount.toFixed(4),
              }))
            );
          }
        }

        // الحفظ لا يرحّل المستند. للمستند النهائي تُسجّل الكمية وأثر الحساب
        // كحركة معلّقة فقط، ويبقى إنشاء القيود/المستندات الناتجة لزر الترحيل.
        if (!isDraft) {
          // What was sold with no connection is already sold: it is kept, and its posting names what the book lacks.
          if (!isLateSale()) await assertSalesLinked(tx, invoice, orgId);
          const savedItems = await tx.query.salesInvoiceItems.findMany({
            where: eq(salesInvoiceItems.invoiceId, invoice.id),
          });
          await syncUnpostedSalesEffects(tx, invoice, savedItems, orgId);
        }

        // الإصدار المحلي يأتي بعد الدفع والترحيل، لكنه ما زال داخل نفس
        // transaction؛ ففشل TrustedClock/XML/التوقيع يلغي الآثار التجارية كلها.
        if (!isDraft && invoiceData.journalId) {
          const journalLink = await tx.query.documentJournals.findFirst({
            where: and(
              eq(documentJournals.id, invoiceData.journalId),
              eq(documentJournals.orgId, orgId),
            ),
            columns: { zatcaPosUnitId: true },
          });
          if (journalLink?.zatcaPosUnitId) {
            const issued = await issueZatcaDocument({
              tx,
              invoice,
              items: items.map((item, index) => ({
                id: index + 1,
                productName: item.productName,
                quantity: item.quantity,
                unit: item.unit ?? null,
                unitPrice: item.unitPrice,
                total: item.total,
                taxAmount: item.taxAmount,
                taxPercent: item.taxPercent,
                discountAmount: item.discountAmount,
              })),
              organization: organization!,
              user: {
                id: ctx.user.id,
                orgId,
                role: ctx.user.role,
                bookAllowed: true, // checked on entry
              },
            });
            invoice = { ...invoice, ...issued.invoiceFields };
          }
        }

        await holdSale(tx, ctx.user, invoice.id);
        if (automatic && !isDraft && invoiceData.invoiceType === 'sale') await recordDiscounts(tx, orgId, invoice.id, Number(invoice.baseRate), automatic, rawItems);
        await useRequest(tx, excess?.requestId, invoice.id);
        if (!isDraft) await applyLoyalty(tx, ctx.user, { ...invoice, invoiceNumber: finalInvoiceNumber }, { spent: pointsSpent(automatic, rawItems), gift: giftPaid(invoiceData.paymentBreakdown, giftCard) ?? null });

        return {
          invoice,
          finalInvoiceNumber,
        };
      });

      if (!isDraft) await refreshTiers(orgId, invoice.customerId).catch((error) => console.error('[customer-tiers]', error));

      return {
        ...invoice,
        invoiceNumber: finalInvoiceNumber,
        ...(await postAfterSave(ctx.user, 'sales', invoice.id)),
      };
    }),

  // تعديل مستند
  update: protectedProcedure
    .input(z.object({
      id: z.number(),
      invoiceType: z.enum(['sale', 'return', 'quote', 'order', 'credit_note', 'debit_note']).optional(),
      // حقول السياق — اختيارية عند التعديل، الموجود يُستخدم كقيمة افتراضية
      warehouseId:     z.number().optional(),
      journalId:       z.number().optional(),
      sellerUserId:    z.number().optional(),
      invoiceDate: z.string().optional(),
      customerId: z.number().optional(),
      customerName: z.string().optional(),
      customerType: z.string().optional(),
      customerTaxNumber: z.string().optional(),
      currency: z.string().optional(),
      exchangeRate: z.string().optional(),
      subtotal: z.string().optional(),
      discountAmount: z.string().optional(),
      taxAmount: z.string().optional(),
      total: z.string().optional(),
      couponCode: z.string().max(40).optional(),
      redeemPoints: z.number().int().min(0).optional(),
      giftCard: z.string().max(40).optional(),
      paidAmount: z.string().optional(),
      remainingAmount: z.string().optional(),
      paymentBreakdown: z.record(z.string(), z.number()).optional().nullable(),
      paymentMethod: z.enum(['cash', 'bank', 'credit', 'check', 'other']).optional(),
      status: z.enum(['draft', 'confirmed', 'cancelled', 'paid']).optional(),
      notes: z.string().optional(),
      basedOnType: z.string().optional(),
      basedOnNumber: z.string().optional(),
      sourceDocumentId: z.number().optional(),
      zatcaInvoiceType: z.enum(['standard', 'simplified']).optional(),
      items: z.array(z.object({
        productId: z.number().optional(),
        taxId: z.number().int().positive().optional(),
        productCode: z.string().optional(),
        productName: z.string(),
        unit: z.string().optional(),
        quantity: z.string(),
        unitPrice: z.string(),
        discountPercent: z.string().default('0'),
        isFree: z.boolean().optional(),
        discountAmount: z.string().default('0'),
        taxPercent: z.string().default('0'),
        taxAmount: z.string().default('0'),
        total: z.string(),
        sortOrder: z.number().optional(),
      })).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const { id, items: rawItems, invoiceDate, couponCode, redeemPoints, giftCard, ...rest } = input;
      await assertSalesPermission(ctx.user, 'save');
      // What came back was counted from this invoice as it is.
      const { rows: [returned] } = await db.execute(sql`SELECT invoice_number FROM sales_invoices WHERE org_id = ${ctx.user.orgId} AND source_document_id = ${input.id} AND invoice_type = 'return' AND status NOT IN ('draft', 'cancelled') LIMIT 1`);
      if (returned) throw new TRPCError({ code: 'CONFLICT', message: `لا يمكن تعديل الفاتورة: يوجد مردود مرتبط بها (${returned.invoice_number})` });
      // القاعدة الخامسة: منع تعديل المستندات المرحّلة
      const existing = await db.query.salesInvoices.findFirst({
        where: and(eq(salesInvoices.id, id), eq(salesInvoices.orgId, ctx.user.orgId)),
      });
      if (existing?.isPosted)
        throw new Error('لا يمكن تعديل مستند مرحّل — يجب فك الترحيل أولاً');

      const wasDraft = existing?.status === 'draft';
      const isNowDraft = rest.status === 'draft';
      const isFinalizing = wasDraft && !isNowDraft;
      const items = rawItems ? await resolveInvoiceTaxItems(rawItems, ctx.user.orgId) : undefined;
      headerToHalala(rest as Parameters<typeof headerToHalala>[0]);

      // ── الحالة النهائية الكاملة: دمج القيم الموجودة مع المدخلات الجديدة ─────
      const finalWarehouseId  = rest.warehouseId  ?? existing?.warehouseId  ?? undefined;
      const finalJournalId    = rest.journalId    ?? existing?.journalId    ?? undefined;
      const finalSellerUserId = rest.sellerUserId ?? existing?.sellerUserId ?? undefined;
      const finalSourceDocId  = rest.sourceDocumentId !== undefined
        ? rest.sourceDocumentId
        : existing?.sourceDocumentId ?? undefined;
      if (!isNowDraft) await assertSalesJournalUnitCanBeUsed(ctx.user.orgId, finalJournalId);
      // The invoice as it will stand: what is sent over what was saved.
      await assertCustomerForCredit(ctx.user.orgId, {
        status: rest.status ?? existing?.status, invoiceType: rest.invoiceType ?? existing?.invoiceType,
        paymentMethod: rest.paymentMethod ?? existing?.paymentMethod, remainingAmount: rest.remainingAmount ?? existing?.remainingAmount,
        paymentBreakdown: rest.paymentBreakdown ?? (existing?.paymentBreakdown as Record<string, number> | null | undefined),
        customerId: rest.customerId !== undefined ? rest.customerId : existing?.customerId, journalId: finalJournalId,
      });
      assertDueDate(invoiceDate ?? existing?.invoiceDate, existing?.dueDate);
      await assertJournalAccess(ctx.user, finalJournalId);
      await assertWarehouseAccess(ctx.user, finalWarehouseId);
      const finalSale = existing && { ...existing, ...rest, invoiceDate: invoiceDate ?? existing.invoiceDate, warehouseId: finalWarehouseId, sourceDocumentId: finalSourceDocId };
      const automatic = finalSale && rawItems ? await automaticDiscounts(ctx.user.orgId, finalSale, rawItems, { coupon: couponCode, points: redeemPoints, invoiceId: id, userId: ctx.user.id }) : null;
      const excess = finalSale && rawItems ? await assertSaleLimits(ctx.user, finalSale, rawItems, automatic?.lines.map((line) => line.percent)) : null;

      // التحقق من المخزن/الأصناف يُتخطى للمسودة فقط؛ عند تحويلها نهائية يجب التحقق
      if (!isNowDraft && ['credit_note', 'debit_note'].includes(rest.invoiceType ?? '')) {
        if (!rest.basedOnNumber?.trim() && !finalSourceDocId) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'الإشعار يتطلب مرجع فاتورة المبيعات الأصلية' });
        }
        if (!rest.notes?.trim() && !existing?.notes?.trim()) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'الإشعار يتطلب سبب الإصدار' });
        }
        const original = finalSourceDocId
          ? await db.query.salesInvoices.findFirst({
              where: and(eq(salesInvoices.id, finalSourceDocId), eq(salesInvoices.orgId, ctx.user.orgId)),
              columns: {
                id: true, invoiceType: true, invoiceNumber: true, invoiceDate: true,
                customerId: true, customerName: true, currency: true, warehouseId: true,
                journalId: true, zatcaUuid: true, zatcaStatus: true, zatcaInvoiceType: true,
                status: true, total: true,
              },
            })
          : rest.basedOnNumber
            ? await db.query.salesInvoices.findFirst({
                where: and(
                  eq(salesInvoices.orgId, ctx.user.orgId),
                  eq(salesInvoices.invoiceNumber, rest.basedOnNumber),
                  eq(salesInvoices.invoiceType, 'sale'),
                ),
                columns: {
                  id: true, invoiceType: true, invoiceNumber: true, invoiceDate: true,
                  customerId: true, customerName: true, currency: true, warehouseId: true,
                  journalId: true, zatcaUuid: true, zatcaStatus: true, zatcaInvoiceType: true,
                  status: true, total: true,
                },
              })
            : null;
        if (
          !original ||
          original.invoiceType !== 'sale' ||
          original.status === 'draft' ||
          original.status === 'cancelled' ||
          original.customerId == null
        ) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'مرجع الإشعار يجب أن يكون فاتورة مبيعات أصلية، وليس مستند مشتريات أو إشعاراً آخر' });
        }
        rest.sourceDocumentId = original.id;
        rest.basedOnNumber = original.invoiceNumber;
        rest.basedOnType = 'sale';
        rest.zatcaInvoiceType = original.zatcaInvoiceType === 'standard' ? 'standard' : 'simplified';
        if (rest.customerId !== undefined && rest.customerId !== original.customerId) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'العميل يجب أن يطابق العميل في الفاتورة الأصلية' });
        }
        if (rest.currency && rest.currency !== (original.currency ?? 'SAR')) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'عملة الإشعار يجب أن تطابق عملة الفاتورة الأصلية' });
        }
        if (rest.warehouseId != null && rest.warehouseId !== original.warehouseId) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'مخزن/فرع الإشعار يجب أن يطابق الفاتورة الأصلية' });
        }
        if (finalJournalId) {
          const journal = await db.query.documentJournals.findFirst({
            where: and(eq(documentJournals.id, finalJournalId), eq(documentJournals.orgId, ctx.user.orgId)),
            columns: { id: true, docType: true, warehouseId: true, zatcaPosUnitId: true },
          });
          if (!journal || journal.docType !== rest.invoiceType) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: 'دفتر الإشعار يجب أن يكون من النوع الصحيح' });
          }
          if (journal.warehouseId !== original.warehouseId) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: 'دفتر الإشعار يجب أن يكون مرتبطاً بمخزن/فرع الفاتورة الأصلية' });
          }
          if (original.journalId) {
            const sourceJournal = await db.query.documentJournals.findFirst({
              where: and(eq(documentJournals.id, original.journalId), eq(documentJournals.orgId, ctx.user.orgId)),
              columns: { zatcaPosUnitId: true },
            });
            if (sourceJournal?.zatcaPosUnitId !== journal.zatcaPosUnitId) {
              throw new TRPCError({ code: 'BAD_REQUEST', message: 'دفتر الإشعار يجب أن يرتبط بوحدة ZATCA نفسها للفواتير الأصلية' });
            }
          }
        }
      }
      if (!isNowDraft) {
        await validateSalesInvoiceWarehouseContext({
          warehouseId:      finalWarehouseId,
          journalId:        finalJournalId,
          sellerUserId:     finalSellerUserId,
          sourceDocumentId: finalSourceDocId,
          orgId: ctx.user.orgId,
        });

        // ── تحقق: جميع الأصناف مسجلة في النظام (لا يُقبل نص يدوي بدون productId) ──
        if (items) await validateInvoiceItems(items, ctx.user.orgId);

        if ((rest.invoiceType ?? existing?.invoiceType) === 'return') {
          if (!rest.notes?.trim() && !existing?.notes?.trim()) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: 'مردود المبيعات يتطلب سبب الإصدار' });
          }
          const original = await validateSalesReturnReference({
            orgId: ctx.user.orgId,
            sourceDocumentId: finalSourceDocId,
            basedOnNumber: rest.basedOnNumber ?? existing?.basedOnNumber ?? undefined,
          });
          rest.sourceDocumentId = original.id;
          rest.basedOnNumber = original.invoiceNumber;
          rest.basedOnType = 'sale';
        }
      }

      // تنفيذ التحديث داخل transaction؛ حجز القفل الاستشاري عند تحويل مسودة لمنع تضارب الأرقام
      const { finalInvoiceNumber } = await db.transaction(async (tx) => {
        await assertOpenDays(tx, ctx.user.orgId, existing?.invoiceDate, invoiceDate);
        await assertFiscalDay(tx, ctx.user.orgId, invoiceDate);
        // حلّ warehouseId إذا كان فارغاً/غير مُرسل من الدفتر (السجلات القديمة)
        const resolvedWarehouseId = await resolveInvoiceWarehouseId(
          tx,
          finalWarehouseId,
          finalJournalId,
          ctx.user.orgId,
        );

        if (!isNowDraft && (rest.invoiceType ?? existing?.invoiceType) === 'return') {
          const original = await validateSalesReturnReference({
            orgId: ctx.user.orgId,
            sourceDocumentId: rest.sourceDocumentId ?? existing?.sourceDocumentId ?? undefined,
            basedOnNumber: rest.basedOnNumber ?? existing?.basedOnNumber ?? undefined,
          });
          rest.sourceDocumentId = original.id;
          rest.basedOnNumber = original.invoiceNumber;
          rest.basedOnType = 'sale';
        }

        if (isFinalizing && finalJournalId) {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(${finalJournalId}::bigint)`);
        }

        // عند تحويل مسودة إلى مستند نهائي: استبدل رقم المسودة بالرقم الرسمي من دفتر المستندات
        let finalInvoiceNumber = existing?.invoiceNumber ?? '';
        let finalDraftNumber = existing?.draftNumber ?? null;
        if (isFinalizing && finalJournalId) {
          finalInvoiceNumber = await generateInvoiceNumberForJournal(tx, finalJournalId, ctx.user.orgId);
          // الاحتفاظ برقم المسودة الأصلي: إذا لم يكن موجوداً (بيانات قديمة)، نسجله من رقم المسودة السابق
          if (!finalDraftNumber && existing?.invoiceNumber) {
            finalDraftNumber = existing.invoiceNumber;
          }
        }

         const organization = isFinalizing
          ? await tx.query.organizations.findFirst({
              where: eq(organizations.id, ctx.user.orgId),
               columns: { name: true, nameEn: true, taxNumber: true, commercialReg: true, zatcaConfig: true },
            })
          : null;
        const currency = rest.currency === undefined && rest.exchangeRate === undefined
          ? {}
          : await documentCurrency(tx, ctx.user.orgId, rest, existing, await correctedInvoice(
              tx, ctx.user.orgId, rest.invoiceType ?? existing?.invoiceType, rest.sourceDocumentId ?? existing?.sourceDocumentId));
        await tx.update(salesInvoices).set({
          ...rest,
          ...currency,
          ...(invoiceDate ? { invoiceDate: new Date(invoiceDate) } : {}),
          ...(isFinalizing ? { invoiceNumber: finalInvoiceNumber, draftNumber: finalDraftNumber } : {}),
          ...(isFinalizing ? {
            sellerLegalName: organization?.name ?? null,
            sellerTaxNumber: organization?.taxNumber ?? null,
          } : {}),
          warehouseId: resolvedWarehouseId,
          updatedAt: new Date(),
        }).where(and(eq(salesInvoices.id, id), eq(salesInvoices.orgId, ctx.user.orgId)));
        if (items || isFinalizing) {
          const saved = (await tx.select({ productId: salesInvoiceItems.productId }).from(salesInvoiceItems).where(eq(salesInvoiceItems.invoiceId, id))).map((item) => item.productId);
          // A draft becoming an invoice is a new sale of everything on it.
          await assertInUse(tx, ctx.user, 'sales', rest.invoiceType ?? existing?.invoiceType, resolvedWarehouseId, items?.map((item) => item.productId) ?? saved, isFinalizing ? [] : saved);
        }
        if (items) {
          await tx.delete(salesInvoiceItems).where(eq(salesInvoiceItems.invoiceId, id));
          await assertNoTemplates(tx, ctx.user.orgId, items.map((item: { productId?: number | null }) => item.productId));
          if (items.length > 0) {
            await tx.insert(salesInvoiceItems).values(
              items.map((item, idx) => ({
                ...item,
                invoiceId: id,
                orgId: ctx.user.orgId,
                sortOrder: item.sortOrder ?? idx,
              }))
            );
          }
        }

        const savedItems = await tx.query.salesInvoiceItems.findMany({
          where: eq(salesInvoiceItems.invoiceId, id),
        });
        const effectInvoice = {
          ...existing,
          ...rest,
          invoiceDate: invoiceDate ? new Date(invoiceDate) : existing!.invoiceDate,
          invoiceNumber: finalInvoiceNumber,
          warehouseId: resolvedWarehouseId,
          status: rest.status ?? existing!.status,
          isPosted: false,
        } as typeof existing;
        await assertNoVouchersFrom(tx, ctx.user.orgId, 'sales', existing!.id, 'تعديل المستند');
        if (isNowDraft) {
          await removeUnpostedSalesEffects(tx, effectInvoice!, ctx.user.orgId);
        } else {
          await assertSalesLinked(tx, effectInvoice!, ctx.user.orgId);
          await syncUnpostedSalesEffects(tx, effectInvoice!, savedItems, ctx.user.orgId);
        }
        await tx.delete(documentRelations).where(and(
          eq(documentRelations.orgId, ctx.user.orgId),
          eq(documentRelations.generatedDocumentId, id),
          eq(documentRelations.relationType, 'parent_child'),
        ));
        const parentId = rest.sourceDocumentId ?? existing?.sourceDocumentId ?? null;
        if (parentId) {
          const parent = await tx.query.salesInvoices.findFirst({
            where: and(eq(salesInvoices.id, parentId), eq(salesInvoices.orgId, ctx.user.orgId)),
            columns: { id: true, invoiceType: true },
          });
          if (parent) {
            await tx.insert(documentRelations).values({
              orgId: ctx.user.orgId,
              sourceDocumentType: salesRelationDocumentType(parent.invoiceType),
              sourceDocumentId: parent.id,
              generatedDocumentType: salesRelationDocumentType(rest.invoiceType ?? existing?.invoiceType),
              generatedDocumentId: id,
              relationType: 'parent_child',
              postingBatchId: null,
            });
          }
        }

        // ── عند تحويل المسودة إلى مستند نهائي: سجّل تفاصيل الدفع داخل نفس transaction ──
        if (isFinalizing && rest.paymentBreakdown != null) {
          // امسح أي مدفوعات سابقة للمسودة (لا ينبغي أن تكون موجودة، لكن تأميناً)
          await tx.delete(salesInvoicePayments).where(
            and(eq(salesInvoicePayments.invoiceId, id), eq(salesInvoicePayments.orgId, ctx.user.orgId))
          );
          const pmEntries = Object.entries(rest.paymentBreakdown).filter(([, v]) => v > 0);
          if (pmEntries.length > 0) {
            const pms = await tx.query.paymentMethods.findMany({
              where: eq(paymentMethods.orgId, ctx.user.orgId),
            });
            const pmMap = new Map(pms.map(p => [p.code, p.nameAr]));
            await tx.insert(salesInvoicePayments).values(
              pmEntries.map(([code, amount]) => ({
                orgId: ctx.user.orgId,
                invoiceId: id,
                paymentMethodCode: code,
                paymentMethodName: pmMap.get(code) ?? code,
                amount: amount.toFixed(4),
              }))
            );
          }
        }

        // الإصدار المحلي عند تحويل مسودة إلى مستند نهائي فقط. الفواتير
        // النهائية القديمة لا تمر هنا ولا يُعاد إصدارها.
        if (isFinalizing && finalJournalId && organization) {
          const journalLink = await tx.query.documentJournals.findFirst({
            where: and(
              eq(documentJournals.id, finalJournalId),
              eq(documentJournals.orgId, ctx.user.orgId),
            ),
            columns: { zatcaPosUnitId: true },
          });
          if (journalLink?.zatcaPosUnitId) {
            const finalizedInvoice = await tx.query.salesInvoices.findFirst({
              where: and(
                eq(salesInvoices.id, id),
                eq(salesInvoices.orgId, ctx.user.orgId),
              ),
            });
            const invoiceItems = await tx.query.salesInvoiceItems.findMany({
              where: and(
                eq(salesInvoiceItems.invoiceId, id),
                eq(salesInvoiceItems.orgId, ctx.user.orgId),
              ),
              orderBy: (row, { asc }) => [asc(row.sortOrder)],
            });
            if (!finalizedInvoice) {
              throw new TRPCError({
                code: 'NOT_FOUND',
                message: 'المستند غير موجود بعد التحويل النهائي',
              });
            }
            await issueZatcaDocument({
              tx,
              invoice: finalizedInvoice,
              items: invoiceItems,
              organization,
              user: {
                id: ctx.user.id,
                orgId: ctx.user.orgId,
                role: ctx.user.role,
                bookAllowed: true, // checked on entry
              },
            });
          }
        }

        await holdSale(tx, ctx.user, id);
        if (automatic && rawItems && !isNowDraft && finalSale?.invoiceType === 'sale') await recordDiscounts(tx, ctx.user.orgId, id, Number(finalSale.baseRate), automatic, rawItems);
        await useRequest(tx, excess?.requestId, id);
        const saved = await tx.query.salesInvoices.findFirst({ where: eq(salesInvoices.id, id) });
        if (saved) await applyLoyalty(tx, ctx.user, saved, { spent: rawItems ? pointsSpent(automatic, rawItems) : undefined, gift: giftPaid(rest.paymentBreakdown, giftCard) });
        return {
          finalInvoiceNumber,
        };
      });

      if (!isNowDraft) await refreshTiers(ctx.user.orgId, finalSale?.customerId).catch((error) => console.error('[customer-tiers]', error));
      return { success: true, invoiceNumber: isFinalizing ? finalInvoiceNumber : undefined, ...(await postAfterSave(ctx.user, 'sales', id)) };
    }),

  /** Asks for a discount over the seller's limits, for the sale as it is written. */
  requestDiscount: protectedProcedure.input(z.object({
    invoiceType: z.enum(['sale', 'quote', 'order']).default('sale'), invoiceDate: z.string(), customerId: z.number().optional(), warehouseId: z.number().optional(), currency: z.string().optional(), exchangeRate: z.string().optional(),
    discountAmount: z.string().optional(), sourceDocumentId: z.number().optional(), couponCode: z.string().max(40).optional(), redeemPoints: z.number().int().min(0).optional(),
    reason: z.string().trim().min(1, 'اكتب سبب الخصم').max(500),
    items: z.array(z.object({ productId: z.number().optional(), productName: z.string(), quantity: z.string(), unitPrice: z.string(), discountPercent: z.string().default('0'), discountAmount: z.string().default('0') })).max(500),
  })).mutation(async ({ ctx, input }) => {
    const { items, reason, couponCode, redeemPoints, ...sale } = input;
    const automatic = await automaticDiscounts(ctx.user.orgId, sale, items, { coupon: couponCode, points: redeemPoints, userId: ctx.user.id });
    const excess = await assertSaleLimits(ctx.user, sale, items, automatic?.lines.map((line) => line.percent), true);
    if (!excess) throw new TRPCError({ code: 'BAD_REQUEST', message: 'الخصم في حدود صلاحيتك، احفظ الفاتورة عادي' });
    await db.execute(sql`
      INSERT INTO discount_requests (org_id, customer_id, line_pct, doc_pct, amount, reason, requested_by, requested_name)
      VALUES (${ctx.user.orgId}, ${sale.customerId ?? null}::int, ${excess.linePct.toFixed(6)}, ${excess.docPct.toFixed(6)}, ${excess.amount.toFixed(4)}, ${reason}, ${ctx.user.id}, ${ctx.user.name ?? ''})`);
    return { success: true };
  }),

  // جلب بيانات السداد المحفوظة لفاتورة معينة
  getPaymentBreakdown: protectedProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ ctx, input }) => {
      const orgId = ctx.user.orgId;
      const payments = await db.query.salesInvoicePayments.findMany({
        where: and(
          eq(salesInvoicePayments.invoiceId, input.id),
          eq(salesInvoicePayments.orgId, orgId),
        ),
        orderBy: (t, { asc }) => [asc(t.id)],
      });
      const breakdown: Record<string, number> = {};
      for (const p of payments) {
        breakdown[p.paymentMethodCode] = parseFloat(p.amount as string);
      }
      return { payments, breakdown };
    }),

  // سلسلة المستندات المرتبطة: الأصل، الأبناء، قيد المبيعات، وسند المخزون/COGS.
  // كل استعلامات السلسلة مقيدة بالمؤسسة حتى لا تكشف العلاقة بين مؤسسات مختلفة.
  getLinkedDocuments: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const orgId = ctx.user.orgId;
      const invoice = await db.query.salesInvoices.findFirst({
        where: and(eq(salesInvoices.id, input.id), eq(salesInvoices.orgId, orgId)),
        columns: {
          id: true, invoiceNumber: true, invoiceType: true, status: true,
          isPosted: true, sourceDocumentId: true, basedOnType: true, basedOnNumber: true,
          postedJournalEntryId: true, generatedStockVoucherId: true, generatedStockJournalEntryId: true,
        },
      });
      if (!invoice) throw new TRPCError({ code: 'NOT_FOUND', message: 'المستند غير موجود' });

      const [outgoing, incoming] = await Promise.all([
        db.query.documentRelations.findMany({
          where: and(
            eq(documentRelations.orgId, orgId),
            eq(documentRelations.sourceDocumentId, invoice.id),
          ),
        }),
        db.query.documentRelations.findMany({
          where: and(
            eq(documentRelations.orgId, orgId),
            eq(documentRelations.generatedDocumentId, invoice.id),
            or(
              eq(documentRelations.generatedDocumentType, 'sales_invoice'),
              eq(documentRelations.generatedDocumentType, 'sales_return'),
              eq(documentRelations.generatedDocumentType, 'credit_note'),
              eq(documentRelations.generatedDocumentType, 'debit_note'),
            ),
          ),
        }),
      ]);

      const parentRelation = incoming.find(relation => relation.relationType === 'parent_child');
      const childRelations = outgoing.filter(relation => relation.relationType === 'parent_child');
      const parent = parentRelation
        ? await db.query.salesInvoices.findFirst({
            where: and(
              eq(salesInvoices.id, parentRelation.sourceDocumentId),
              eq(salesInvoices.orgId, orgId),
            ),
            columns: { id: true, invoiceNumber: true, invoiceType: true, status: true, isPosted: true },
          })
        : null;
      const children = childRelations.length > 0
        ? await db.query.salesInvoices.findMany({
            where: and(
              eq(salesInvoices.orgId, orgId),
              inArray(salesInvoices.id, childRelations.map(relation => relation.generatedDocumentId)),
            ),
            columns: { id: true, invoiceNumber: true, invoiceType: true, status: true, isPosted: true },
            orderBy: (row, { asc }) => [asc(row.id)],
          })
        : [];

      const salesRelation = outgoing.find(relation => relation.relationType === 'sales_journal');
      const stockRelation = outgoing.find(relation => relation.relationType === 'stock_issue' || relation.relationType === 'stock_receipt');
      const stockId = stockRelation?.generatedDocumentId ?? invoice.generatedStockVoucherId;
      const stockRelations = stockId
        ? await db.query.documentRelations.findMany({
            where: and(
              eq(documentRelations.orgId, orgId),
              eq(documentRelations.sourceDocumentType, 'stock_voucher'),
              eq(documentRelations.sourceDocumentId, stockId),
            ),
          })
        : [];
      const cogsRelation = stockRelations.find(relation => relation.relationType === 'cogs_journal');
      const journalEntryId = salesRelation?.generatedDocumentId ?? invoice.postedJournalEntryId;
      const cogsEntryId = cogsRelation?.generatedDocumentId ?? invoice.generatedStockJournalEntryId;
      const [journalEntry, stockVoucher, cogsEntry] = await Promise.all([
        journalEntryId
          ? db.query.journalEntries.findFirst({
              where: and(eq(journalEntries.id, journalEntryId), eq(journalEntries.orgId, orgId)),
              columns: { id: true, entryNumber: true, status: true, journalId: true, generatedDocType: true },
            })
          : null,
        stockId
          ? db.query.stockVouchers.findFirst({
              where: and(eq(stockVouchers.id, stockId), eq(stockVouchers.orgId, orgId)),
              columns: { id: true, voucherNumber: true, type: true, status: true, sourceJournalId: true, generatedJournalEntryId: true },
            })
          : null,
        cogsEntryId
          ? db.query.journalEntries.findFirst({
              where: and(eq(journalEntries.id, cogsEntryId), eq(journalEntries.orgId, orgId)),
              columns: { id: true, entryNumber: true, status: true, journalId: true, generatedDocType: true },
            })
          : null,
      ]);

      return {
        current: invoice,
        parent,
        children,
        accounting: { salesJournal: journalEntry, cogsJournal: cogsEntry },
        stock: stockVoucher,
        relations: [...incoming, ...outgoing, ...stockRelations],
      };
    }),

  // جلب مستند مصدر بالرقم (بناءً على)
  getByNumber: protectedProcedure
    .input(z.object({
      type: z.enum(['sale', 'quote', 'order', 'transfer']),
      number: z.string().min(1),
    }))
    .query(async ({ ctx, input }) => {
      if (input.type === 'transfer') {
        const voucher = await db.query.stockVouchers.findFirst({
          where: and(
            eq(stockVouchers.orgId, ctx.user.orgId),
            eq(stockVouchers.voucherNumber, input.number),
            eq(stockVouchers.type, 'transfer'),
          ),
        });
        if (!voucher) return null;
        const items = await db.query.stockVoucherItems.findMany({
          where: eq(stockVoucherItems.voucherId, voucher.id),
          orderBy: (i, { asc }) => [asc(i.sortOrder)],
        });
        return {
          sourceType: 'transfer' as const,
          number: voucher.voucherNumber,
          customerId: null as number | null,
          customerName: null as string | null,
          warehouseId: voucher.warehouseId,
          journalId: null as number | null,
          status: null as string | null,
          currency: 'SAR',
          notes: voucher.notes,
          items: items.map(i => ({
            productId: i.productId,
            productCode: '',
            productName: i.productName,
            unit: '',
            quantity: i.quantity,
            unitPrice: i.unitCost ?? '0',
            isFree: false,
            discountPct: '0',
            discountAmt: '0',
            taxPct: '0',
            taxAmt: '0',
            total: i.totalCost ?? '0',
          })),
        };
      }

      const typeFilter = input.type === 'order' ? 'order'
        : input.type === 'quote' ? 'quote'
        : 'sale';

      const invoice = await db.query.salesInvoices.findFirst({
        where: and(
          eq(salesInvoices.orgId, ctx.user.orgId),
          eq(salesInvoices.invoiceNumber, input.number),
          eq(salesInvoices.invoiceType, typeFilter as any),
        ),
      });
      if (!invoice) return null;

      // ── قواعد أمر البيع: رفض الملغاة ──────────────────────────────────────
      if (input.type === 'order' && invoice.status === 'cancelled') return null;
      if (input.type === 'sale' && (invoice.status === 'draft' || invoice.status === 'cancelled' || invoice.customerId == null)) {
        return null;
      }

      const items = await db.query.salesInvoiceItems.findMany({
        where: eq(salesInvoiceItems.invoiceId, invoice.id),
        orderBy: (i, { asc }) => [asc(i.sortOrder)],
      });

      // ── حساب الكميات المتبقية لأوامر البيع ────────────────────────────────
      if (input.type === 'order') {
        // اجمع الكميات المُحوَّلة من الفواتير التي تستند إلى هذا الأمر
        const referencingInvoices = await db.query.salesInvoices.findMany({
          where: and(
            eq(salesInvoices.orgId, ctx.user.orgId),
            eq(salesInvoices.basedOnType, 'order'),
            eq(salesInvoices.basedOnNumber, invoice.invoiceNumber),
          ),
        });

        if (referencingInvoices.length > 0) {
          // اجمع كميات كل صنف من الفواتير المستندة
          const usedQtyByProduct = new Map<number, number>();
          for (const inv of referencingInvoices) {
            const invItems = await db.query.salesInvoiceItems.findMany({
              where: eq(salesInvoiceItems.invoiceId, inv.id),
            });
            for (const it of invItems) {
              if (it.productId) {
                const cur = usedQtyByProduct.get(it.productId) ?? 0;
                usedQtyByProduct.set(it.productId, cur + parseFloat(it.quantity as string));
              }
            }
          }

          // احسب الكميات المتبقية
          const remainingItems = items.map(i => {
            const ordered = parseFloat(i.quantity as string);
            const used = i.productId ? (usedQtyByProduct.get(i.productId) ?? 0) : 0;
            const remaining = Math.max(0, ordered - used);
            return { ...i, remainingQty: remaining };
          }).filter(i => i.remainingQty > 0);

          // محوَّل بالكامل
          if (remainingItems.length === 0) return null;

          return {
            sourceType: 'order' as const,
            number: invoice.invoiceNumber,
            customerId: invoice.customerId,
            customerName: invoice.customerName,
            warehouseId: invoice.warehouseId,
            journalId: invoice.journalId,
            status: invoice.status,
            currency: invoice.currency ?? 'SAR',
            notes: invoice.notes,
            items: remainingItems.map(i => ({
              productId: i.productId,
              productCode: i.productCode ?? '',
              productName: i.productName,
              unit: i.unit ?? '',
              quantity: String(i.remainingQty),
              unitPrice: i.unitPrice,
              isFree: i.isFree,
              discountPct: i.discountPercent ?? '0',
              discountAmt: i.discountAmount ?? '0',
              taxPct: i.taxPercent ?? '0',
              taxAmt: i.taxAmount ?? '0',
              total: i.total,
            })),
          };
        }
      }

      const sourceJournal = invoice.journalId
        ? await db.query.documentJournals.findFirst({
            where: and(eq(documentJournals.id, invoice.journalId), eq(documentJournals.orgId, ctx.user.orgId)),
            columns: { id: true, code: true, name: true, docType: true, warehouseId: true, zatcaPosUnitId: true },
          })
        : null;
      let sourceZatcaUnit: { id: number; unitCode: string | null; unitName: string | null } | null = null;
      if (sourceJournal?.zatcaPosUnitId) {
        sourceZatcaUnit = await db.query.zatcaPosUnits.findFirst({
          where: and(eq(zatcaPosUnits.id, sourceJournal.zatcaPosUnitId), eq(zatcaPosUnits.orgId, ctx.user.orgId)),
          columns: { id: true, unitCode: true, unitName: true },
        }) ?? null;
      }
      return {
        id: invoice.id,
        sourceType: input.type,
        number: invoice.invoiceNumber,
        customerId: invoice.customerId,
        customerName: invoice.customerName,
        warehouseId: invoice.warehouseId,
        journalId: invoice.journalId,
        status: invoice.status,
        currency: invoice.currency ?? 'SAR',
        invoiceDate: invoice.invoiceDate,
        zatcaUuid: invoice.zatcaUuid,
        zatcaStatus: invoice.zatcaStatus,
        zatcaInvoiceType: invoice.zatcaInvoiceType ?? 'simplified',
        warehouseName: invoice.warehouseId
          ? (await db.query.warehouses.findFirst({
              where: and(eq(warehouses.id, invoice.warehouseId), eq(warehouses.orgId, ctx.user.orgId)),
              columns: { name: true },
            }))?.name ?? null
          : null,
        journal: sourceJournal,
        zatcaUnit: sourceZatcaUnit,
        notes: invoice.notes,
        items: items.map(i => ({
          productId: i.productId,
          productCode: i.productCode ?? '',
          productName: i.productName,
          unit: i.unit ?? '',
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          isFree: i.isFree,
          discountPct: i.discountPercent ?? '0',
          discountAmt: i.discountAmount ?? '0',
          taxPct: i.taxPercent ?? '0',
          taxAmt: i.taxAmount ?? '0',
          total: i.total,
        })),
      };
    }),

  // تحديث الدفع (PaymentModal)
  updatePayment: protectedProcedure
    .input(z.object({
      id: z.number(),
      paymentBreakdown: z.record(z.string(), z.number()).optional().nullable(),
      paidAmount: z.string(),
      remainingAmount: z.string(),
      status: z.enum(['paid', 'confirmed', 'draft']).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const { id, paymentBreakdown, paidAmount, remainingAmount, status } = input;
      if (Number(paymentBreakdown?.[GIFT] ?? 0) > 0) throw new TRPCError({ code: 'BAD_REQUEST', message: 'كارت الهدية بيتدفع بيه مع حفظ الفاتورة، مش بعدها' });
      const orgId = ctx.user.orgId;

      return db.transaction(async (tx) => {
        const invoice = await tx.query.salesInvoices.findFirst({
          where: and(eq(salesInvoices.id, id), eq(salesInvoices.orgId, orgId)),
        });
        if (!invoice) throw new Error('الفاتورة غير موجودة');
        if (invoice.isPosted) throw new Error('لا يمكن تعديل دفعة فاتورة مرحّلة');
        await assertSaleLimits(ctx.user, { invoiceType: invoice.invoiceType, status: status ?? invoice.status, remainingAmount }, []);
        await assertOpenDays(tx, orgId, invoice.invoiceDate);

        await tx.update(salesInvoices).set({
          paidAmount,
          remainingAmount,
          // The accounts follow what was paid and how, as at saving.
          ...(paymentBreakdown != null ? { paymentBreakdown, paymentMethod: Number(paymentBreakdown.ACCOUNT ?? 0) > 0.005 ? 'credit' as const : 'cash' as const } : {}),
          ...(status ? { status } : {}),
          updatedAt: new Date(),
        }).where(and(eq(salesInvoices.id, id), eq(salesInvoices.orgId, orgId)));
        const paid = await tx.query.salesInvoices.findFirst({ where: and(eq(salesInvoices.id, id), eq(salesInvoices.orgId, orgId)) });
        await assertSalesLinked(tx, paid!, orgId);
        await writeSalesAccountRows(tx, paid!, orgId);

        if (paymentBreakdown != null) {
          await tx.delete(salesInvoicePayments).where(
            and(eq(salesInvoicePayments.invoiceId, id), eq(salesInvoicePayments.orgId, orgId))
          );
          const pmEntries = Object.entries(paymentBreakdown).filter(([, v]) => v > 0);
          if (pmEntries.length > 0) {
            const pms = await tx.query.paymentMethods.findMany({
              where: eq(paymentMethods.orgId, orgId),
            });
            const pmMap = new Map(pms.map(p => [p.code, p.nameAr]));
            await tx.insert(salesInvoicePayments).values(
              pmEntries.map(([code, amount]) => ({
                orgId,
                invoiceId: id,
                paymentMethodCode: code,
                paymentMethodName: pmMap.get(code) ?? code,
                amount: amount.toFixed(4),
              }))
            );
          }
        }
        return { success: true };
      });
    }),

  // حذف مستند
  delete: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      await assertSalesPermission(ctx.user, 'delete');
      const existing = await db.query.salesInvoices.findFirst({
        where: and(eq(salesInvoices.id, input.id), eq(salesInvoices.orgId, ctx.user.orgId)),
      });
      if (!existing) throw new TRPCError({ code: 'NOT_FOUND', message: 'المستند غير موجود' });
      if (existing?.isPosted)
        throw new Error('لا يمكن حذف مستند مرحّل — يجب فك الترحيل أولاً');

      const dependent = await db.query.salesInvoices.findFirst({
        where: and(
          eq(salesInvoices.orgId, ctx.user.orgId),
          eq(salesInvoices.sourceDocumentId, input.id),
        ),
        columns: { id: true, invoiceNumber: true, invoiceType: true },
      });
      if (dependent) {
        throw new TRPCError({
          code: 'CONFLICT',
          message: `لا يمكن حذف المستند: يوجد مستند تابع (${dependent.invoiceNumber}) مرتبط به`,
        });
      }

      return db.transaction(async (tx) => {
        const locked = await tx.query.salesInvoices.findFirst({
          where: and(eq(salesInvoices.id, input.id), eq(salesInvoices.orgId, ctx.user.orgId)),
        });
        if (!locked) throw new TRPCError({ code: 'NOT_FOUND', message: 'المستند غير موجود' });
        if (locked.isPosted) throw new Error('لا يمكن حذف مستند مرحّل — يجب فك الترحيل أولاً');
        await assertOpenDays(tx, ctx.user.orgId, locked.invoiceDate);
        await assertNoVouchersFrom(tx, ctx.user.orgId, 'sales', locked.id, 'حذف المستند');

        await removeUnpostedSalesEffects(tx, locked, ctx.user.orgId);
        await dropApproval(tx, ctx.user.orgId, 'sales', input.id);
        await tx.delete(salesInvoicePayments).where(and(
          eq(salesInvoicePayments.invoiceId, input.id),
          eq(salesInvoicePayments.orgId, ctx.user.orgId),
        ));
        await tx.delete(salesInvoiceItems).where(eq(salesInvoiceItems.invoiceId, input.id));
        await tx.delete(salesInvoices).where(
          and(eq(salesInvoices.id, input.id), eq(salesInvoices.orgId, ctx.user.orgId)),
        );
        return { success: true };
      });
    }),

  // بحث عن عملاء
  searchCustomers: protectedProcedure
    .input(z.object({ q: z.string() }))
    .query(async ({ ctx, input }) => {
      return db.query.customers.findMany({
        where: and(
          eq(customers.orgId, ctx.user.orgId),
          eq(customers.isActive, true),
          or(
            like(customers.name, `%${input.q}%`),
            like(customers.code, `%${input.q}%`),
          )
        ),
        limit: 10,
      });
    }),

  // بحث عن أصناف
  searchProducts: protectedProcedure
    .input(z.object({ q: z.string() }))
    .query(async ({ ctx, input }) => {
      const { hidden } = await limitsFor(ctx.user);
      const found = await db.query.products.findMany({
        where: and(
          eq(products.orgId, ctx.user.orgId),
          eq(products.isActive, true),
          or(
            like(products.name, `%${input.q}%`),
            like(products.code, `%${input.q}%`),
          )
        ),
        limit: 20 + hidden.size,
      });
      return found.filter((product) => !hidden.has(product.id)).slice(0, 20);
    }),
});
