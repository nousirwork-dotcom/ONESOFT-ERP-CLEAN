import { z } from 'zod';
import { eq, and, asc, inArray, sql } from 'drizzle-orm';
import { adminProcedure, router, protectedProcedure } from '../trpc.js';
import { TRPCError } from '@trpc/server';
import { db } from '../db.js';
import { booksHere } from '../lib/permissions.js';
import { makeParent, ownAccountOf } from '../services/ownAccounts.js';
import { countMoved, refreshUnposted, salesBook } from '../services/bookLinks.js';
import { takeBookNumber } from '../services/partyBooks.js';
import { unlinkedPaymentMethods, type DbClient } from '../services/PostingEngine.js';
import { branchCurrency } from '../services/baseCurrency.js';
import {
  documentJournals,
  zatcaCertificates,
  zatcaCsid,
  zatcaDevices,
  zatcaEnvironments,
  zatcaPosUnits,
  warehouses,
  documentVoucherTypes,
  paymentMethods,
} from '../schema.js';
import { addBookCategory, bookCategories, removeBookCategory, renameBookCategory } from '../services/bookCategories.js';
import { assertCanUpdate, assertCanDelete, deriveFoundationKey } from '../lib/foundation-framework.js';

export const DOC_TYPES = [
  { id: 'sales_invoice',        label: 'فاتورة مبيعات' },
  { id: 'sales_return',         label: 'مردود مبيعات' },
  { id: 'credit_note',          label: 'إشعار دائن مبيعات' },
  { id: 'sales_order',          label: 'أمر بيع' },
  { id: 'sales_quote',          label: 'عرض سعر مبيعات' },
  { id: 'purchase_invoice',     label: 'فاتورة مشتريات' },
  { id: 'purchase_return',      label: 'مردود مشتريات' },
  { id: 'debit_note',            label: 'إشعار مدين مبيعات' },
  { id: 'purchase_order',       label: 'أمر شراء' },
  { id: 'purchase_quote',       label: 'عرض سعر مشتريات' },
  { id: 'receipt_voucher',      label: 'سند قبض' },
  { id: 'payment_voucher',      label: 'سند صرف' },
  { id: 'stock_receipt',        label: 'إذن استلام مخزني' },
  { id: 'stock_issue',          label: 'إذن صرف مخزني' },
  { id: 'stock_transfer',       label: 'سند تحويل مخزني' },
  { id: 'inventory_revaluation', label: 'سند تقييم المخزون' },
  { id: 'inventory_count',      label: 'جرد مخزني' },
  { id: 'production_order',     label: 'أمر تصنيع' },
  { id: 'journal_entry',        label: 'سند قيد' },
  { id: 'opening_entry',        label: 'سند قيد افتتاحي' },
  { id: 'stock_issue_items',    label: 'سند صرف مخزني' },
  { id: 'stock_receipt_items',  label: 'سند توريد مخزني' },
  { id: 'customers_journal',    label: 'دفتر العملاء' },
  { id: 'suppliers_journal',    label: 'دفتر الموردين' },
  { id: 'hr_advance_plan',      label: 'سند خصائص سلفة' },
  { id: 'asset_properties',     label: 'مستند خصائص أصل ثابت' },
  { id: 'asset_depreciation',   label: 'مستند إهلاك أصول ثابتة' },
  { id: 'asset_disposal',       label: 'مستند تخلص من أصل ثابت' },
  { id: 'hr_leave',             label: 'سند إجازة' },
  { id: 'hr_reward',            label: 'سند مكافأة' },
  { id: 'hr_penalty',           label: 'سند جزاء' },
  { id: 'hr_termination',       label: 'سند إنهاء خدمة' },
  { id: 'hr_payroll',           label: 'سند راتب' },
];

const journalInputShape = {
  docType:          z.string(),
  code:             z.string().min(1),
  name:             z.string().min(1),
  name2:            z.string().optional(),
  description:      z.string().optional(),
  numberPrefix:      z.string().default('INV'),
  firstNumber:       z.number().default(1),
  lastNumber:        z.number().default(999999),
  increment:         z.number().default(1),
  numDigits:         z.number().default(6),
  includeYear:       z.boolean().default(false),
  draftAutoSerial:   z.boolean().default(false),
  draftNumberPrefix: z.string().default('DRAFT'),
  draftFirstNumber:  z.number().default(1),
  draftLastNumber:   z.number().default(999999),
  draftNumDigits:    z.number().default(6),
  warehouseId:       z.number().nullable().optional(),
  /** The book's own site; empty: its warehouse's. */
  siteId:            z.number().int().min(0).nullable().optional(),
  /** A customers' or suppliers' book: the gathering account its parties open under. */
  partyParentAccountId: z.number().int().positive().nullable().optional(),
  /** When a branch's documents go to the head office. */
  transferMode:      z.enum(['immediate', 'hour', 'day', 'weekly', 'manual']).optional(),
  /** «خصم المخزون عند» (0184): sales, sales return, purchase and purchase return books. */
  stockAt:           z.enum(['invoice', 'voucher']).optional(),
  transferWeekday:   z.number().int().min(0).max(6).optional(),
  transferTime:      z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'وقت غير صحيح').optional(),
  salesAccountId:   z.number().nullable().optional(),
  cashAccountId:    z.number().nullable().optional(),
  creditAccountId:  z.number().nullable().optional(),
  taxAccountId:     z.number().nullable().optional(),
  discountAccountId:z.number().nullable().optional(),
  defaultCurrency:  z.string().optional(), // the branch's currency when left out
  defaultPayMethod: z.string().default('cash'),
  /** Its invoices name a customer («عميل نقدي» refused). */
  requireCustomer:  z.boolean().default(true),
  allowedUserGroup: z.string().nullable().optional(),
  allowedUserId:    z.number().nullable().optional(),
  printTemplate:    z.string().nullable().optional(),
  printTemplate2:   z.string().nullable().optional(),
  resetFrequency:   z.string().default('none'),
  autoSerial:       z.boolean().default(false),
  printOnSave:      z.boolean().default(false),
  customersJournal: z.string().nullable().optional(),
  suppliersJournal: z.string().nullable().optional(),
  paymentTypesConfig: z.record(z.string(), z.any()).nullable().optional(),
  issuanceConfig:   z.record(z.string(), z.any()).nullable().optional(),
  optionsConfig:    z.record(z.string(), z.any()).nullable().optional(),
  allowUnpost:      z.boolean().optional(),
  allowEditAfterPost: z.boolean().optional(),
  notes:               z.string().optional(),
  sortOrder:            z.number().default(0),
  recordPolicy:         z.enum(['protected', 'editable', 'flexible']).optional(),
  includeInFoundation:  z.boolean().optional(),
};

/** Books whose invoices stand in the accounts before posting. */
const INVOICE_BOOKS = ['sales_invoice', 'sales_return', 'credit_note', 'debit_note', 'purchase_invoice', 'purchase_return'];

const ZATCA_JOURNAL_ROLES: Record<string, string> = {
  sales_invoice: 'دفتر فاتورة المبيعات',
  sales_return: 'دفتر مردود المبيعات',
  credit_note: 'دفتر إشعار دائن المبيعات',
  debit_note: 'دفتر إشعار مدين المبيعات',
};

function getEnvironmentLabel(name: string | null): 'محاكاة' | 'إنتاج' | null {
  const value = name?.trim().toLowerCase();
  if (!value) return null;
  if (value === 'production' || value === 'prod' || value === 'live') return 'إنتاج';
  if (value === 'sandbox' || value === 'simulation' || value === 'test') return 'محاكاة';
  return null;
}

function getCertificateStatus(
  certificate: { status: string; isActive: boolean; isDeleted: boolean; expiryDate: Date | null } | null,
): string {
  if (!certificate) return 'غير مرتبطة';
  if (certificate.isDeleted || !certificate.isActive) return 'غير فعالة';
  if (certificate.expiryDate != null && certificate.expiryDate <= new Date()) return 'منتهية';
  return certificate.status;
}

type VoucherTypeInput = {
  id?: unknown;
  nameAr?: unknown;
  nameEn?: unknown;
  codeAr?: unknown;
  codeEn?: unknown;
};

type VoucherTypeMaster = typeof documentVoucherTypes.$inferSelect;
type VoucherTypeTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

function voucherTypeCodeError(kind: 'ar' | 'en'): TRPCError {
  return new TRPCError({
    code: 'BAD_REQUEST',
    message: kind === 'ar'
      ? 'الكود العربي مستخدم بالفعل في نوع سند آخر.'
      : 'الكود الإنجليزي مستخدم بالفعل في نوع سند آخر.',
  });
}

function isVoucherTypeCodeConflict(error: unknown): boolean {
  const constraint = (error as { constraint?: unknown } | null)?.constraint;
  return constraint === 'document_voucher_types_org_code_ar_uidx'
    || constraint === 'document_voucher_types_org_code_en_ci_uidx';
}

function rethrowVoucherTypeCodeConflict(error: unknown): never {
  const constraint = (error as { constraint?: unknown } | null)?.constraint;
  if (constraint === 'document_voucher_types_org_code_ar_uidx') throw voucherTypeCodeError('ar');
  if (constraint === 'document_voucher_types_org_code_en_ci_uidx') throw voucherTypeCodeError('en');
  throw error;
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

async function normalizeAndPersistPaymentTypesConfig(
  rawConfig: unknown,
  orgId: number,
  tx: VoucherTypeTransaction,
): Promise<Record<string, unknown> | null | undefined> {
  if (rawConfig == null) return rawConfig as null | undefined;
  if (typeof rawConfig !== 'object' || Array.isArray(rawConfig)) return rawConfig as Record<string, unknown>;

  const config = rawConfig as Record<string, unknown>;
  const rawTypes = Array.isArray(config.types) ? config.types as VoucherTypeInput[] : null;
  if (!rawTypes) return config;

  const masters = await tx.query.documentVoucherTypes.findMany({
    where: eq(documentVoucherTypes.orgId, orgId),
  });
  const byId = new Map(masters.map(master => [master.id, master]));
  const byArabicCode = new Map(
    masters.filter(master => master.codeAr.trim()).map(master => [master.codeAr.trim(), master]),
  );
  const byEnglishCode = new Map(
    masters.filter(master => master.codeEn.trim()).map(master => [master.codeEn.trim().toLowerCase(), master]),
  );
  const seenArabic = new Set<string>();
  const seenEnglish = new Set<string>();
  const usedMasterIds = new Set<number>();
  const normalizedTypes: Record<string, unknown>[] = [];
  const idMap = new Map<string, string>();

  for (const rawType of rawTypes) {
    if (!rawType || typeof rawType !== 'object' || Array.isArray(rawType)) continue;
    const codeAr = stringValue(rawType.codeAr);
    const codeEn = stringValue(rawType.codeEn);
    const nameAr = stringValue(rawType.nameAr);
    const nameEn = stringValue(rawType.nameEn);
    const oldId = rawType.id == null ? '' : String(rawType.id);
    const numericId = Number(oldId);
    let master: VoucherTypeMaster | undefined =
      Number.isInteger(numericId) && numericId > 0 ? byId.get(numericId) : undefined;

    if (!master) {
      const masterByEnglishCode = codeEn ? byEnglishCode.get(codeEn.toLowerCase()) : undefined;
      const masterByArabicCode = codeAr ? byArabicCode.get(codeAr) : undefined;
      if (masterByEnglishCode) throw voucherTypeCodeError('en');
      if (masterByArabicCode) throw voucherTypeCodeError('ar');

      if (codeAr) {
        if (seenArabic.has(codeAr)) throw voucherTypeCodeError('ar');
        seenArabic.add(codeAr);
      }
      if (codeEn) {
        const normalizedCodeEn = codeEn.toLowerCase();
        if (seenEnglish.has(normalizedCodeEn)) throw voucherTypeCodeError('en');
        seenEnglish.add(normalizedCodeEn);
      }

      const [created] = await tx.insert(documentVoucherTypes).values({
        orgId,
        nameAr,
        nameEn,
        codeAr,
        codeEn,
        isActive: true,
      }).returning();
      master = created;
      byId.set(master.id, master);
      if (codeAr) byArabicCode.set(codeAr, master);
      if (codeEn) byEnglishCode.set(codeEn.toLowerCase(), master);
    } else {
      if (usedMasterIds.has(master.id)) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'نوع السند المركزي مكرر داخل نفس الدفتر.',
        });
      }
      // A numeric id is an explicit Journal ↔ Voucher Type link. Keep the
      // centralized master authoritative; journal edits must not mutate it.
    }

    usedMasterIds.add(master.id);
    idMap.set(oldId, String(master.id));
    normalizedTypes.push({
      ...rawType,
      id: String(master.id),
      nameAr: master.nameAr,
      nameEn: master.nameEn,
      codeAr: master.codeAr,
      codeEn: master.codeEn,
    });
  }

  const rawLinks = Array.isArray(config.accountLinks) ? config.accountLinks : [];
  const rawByType = config.accountLinksByType &&
    typeof config.accountLinksByType === 'object' &&
    !Array.isArray(config.accountLinksByType)
    ? config.accountLinksByType as Record<string, unknown>
    : {};
  const accountLinksByType: Record<string, unknown> = {};
  normalizedTypes.forEach((type, index) => {
    const oldId = rawTypes[index]?.id == null ? '' : String(rawTypes[index]?.id);
    const canonicalId = String(type.id);
    const links = rawByType[oldId] ?? rawByType[canonicalId] ?? rawLinks;
    if (!(canonicalId in accountLinksByType)) accountLinksByType[canonicalId] = links;
  });

  const primaryTypeId = normalizedTypes[0]?.id;
  return {
    ...config,
    types: normalizedTypes,
    accountLinks: primaryTypeId != null
      ? accountLinksByType[String(primaryTypeId)] ?? rawLinks
      : rawLinks,
    accountLinksByType,
  };
}

export const documentJournalsRouter = router({

  /** «تصنيف الدفتر»: the categories kept for each type of book. */
  categories: protectedProcedure.query(({ ctx }) => bookCategories(db, ctx.user.orgId)),
  addCategory: protectedProcedure
    .input(z.object({ docType: z.string().min(1).max(50), name: z.string().max(60) }))
    .mutation(async ({ ctx, input }) => { await db.transaction((tx) => addBookCategory(tx, ctx.user.orgId, input.docType, input.name)); return { ok: true }; }),
  renameCategory: protectedProcedure
    .input(z.object({ docType: z.string().min(1).max(50), from: z.string().max(60), to: z.string().max(60) }))
    .mutation(async ({ ctx, input }) => { await db.transaction((tx) => renameBookCategory(tx, ctx.user.orgId, input.docType, input.from, input.to)); return { ok: true }; }),
  removeCategory: protectedProcedure
    .input(z.object({ docType: z.string().min(1).max(50), name: z.string().max(60) }))
    .mutation(async ({ ctx, input }) => { await db.transaction((tx) => removeBookCategory(tx, ctx.user.orgId, input.docType, input.name)); return { ok: true }; }),

  listVoucherTypes: protectedProcedure
    .query(async ({ ctx }) => {
      return db.query.documentVoucherTypes.findMany({
        where: and(
          eq(documentVoucherTypes.orgId, ctx.user.orgId),
          eq(documentVoucherTypes.isActive, true),
        ),
        orderBy: [asc(documentVoucherTypes.id)],
      });
    }),

  list: protectedProcedure
    .input(z.object({
      docType:  z.string().optional(),
      docTypes: z.array(z.string()).optional(),
    }).optional())
    .query(async ({ ctx, input }) => {
      const types = input?.docTypes ?? (input?.docType ? [input.docType] : null);
      const rows = await db.query.documentJournals.findMany({
        where: types && types.length > 0
          ? and(eq(documentJournals.orgId, ctx.user.orgId), inArray(documentJournals.docType, types), eq(documentJournals.isActive, true))
          : and(eq(documentJournals.orgId, ctx.user.orgId), eq(documentJournals.isActive, true)),
        orderBy: [asc(documentJournals.sortOrder), asc(documentJournals.id)],
      });
      return booksHere(ctx.user, rows);
    }),

  /** Who the permissions screen gives a book to, beside its own limits of use. */
  givenTo: adminProcedure.input(z.object({ journalId: z.number() })).query(async ({ ctx, input }) => {
    const { rows } = await db.execute(sql`
      SELECT COALESCE(g.name, u.name) AS name FROM permission_sets s LEFT JOIN user_groups g ON g.id = s.group_id LEFT JOIN users u ON u.id = s.user_id
      WHERE s.org_id = ${ctx.user.orgId} AND s.rights -> 'books' @> ${JSON.stringify([input.journalId])}::jsonb ORDER BY 1
    `);
    return rows.map((row) => String(row.name));
  }),

  // قراءة فقط: مصدر الحقيقة والإدارة يبقيان داخل مركز ZATCA.
  // لا يعيد هذا الاستعلام CSID أو الشهادة أو أي مفتاح/إعداد فني.
  getZatcaLinkStatus: protectedProcedure
    .input(z.object({ journalId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const [row] = await db.select({
        journalId: documentJournals.id,
        journalCode: documentJournals.code,
        journalName: documentJournals.name,
        docType: documentJournals.docType,
        warehouseId: documentJournals.warehouseId,
        warehouseName: warehouses.name,
        posUnitId: zatcaPosUnits.id,
        posUnitCode: zatcaPosUnits.unitCode,
        posUnitName: zatcaPosUnits.unitName,
        posUnitActive: zatcaPosUnits.isActive,
        posUnitDeleted: zatcaPosUnits.isDeleted,
        egsId: zatcaDevices.id,
        egsName: zatcaDevices.deviceName,
        egsRegistrationStatus: zatcaDevices.registrationStatus,
        egsActive: zatcaDevices.isActive,
        egsDeleted: zatcaDevices.isDeleted,
        environmentName: zatcaEnvironments.name,
        certificateId: zatcaCertificates.id,
        certificateStatus: zatcaCertificates.status,
        certificateActive: zatcaCertificates.isActive,
        certificateDeleted: zatcaCertificates.isDeleted,
        certificateExpiryDate: zatcaCertificates.expiryDate,
      })
        .from(documentJournals)
        .leftJoin(zatcaPosUnits, and(
          eq(zatcaPosUnits.id, documentJournals.zatcaPosUnitId),
          eq(zatcaPosUnits.orgId, ctx.user.orgId),
        ))
        .leftJoin(warehouses, and(
          eq(warehouses.id, documentJournals.warehouseId),
          eq(warehouses.orgId, ctx.user.orgId),
        ))
        .leftJoin(zatcaDevices, and(
          eq(zatcaDevices.posUnitId, zatcaPosUnits.id),
          eq(zatcaDevices.orgId, ctx.user.orgId),
          eq(zatcaDevices.isActive, true),
          eq(zatcaDevices.isDeleted, false),
        ))
        .leftJoin(zatcaEnvironments, and(
          eq(zatcaEnvironments.id, zatcaDevices.environmentId),
          eq(zatcaEnvironments.orgId, ctx.user.orgId),
        ))
        .leftJoin(zatcaCsid, and(
          eq(zatcaCsid.id, zatcaDevices.currentCsidId),
          eq(zatcaCsid.orgId, ctx.user.orgId),
        ))
        .leftJoin(zatcaCertificates, and(
          eq(zatcaCertificates.id, zatcaCsid.certificateId),
          eq(zatcaCertificates.orgId, ctx.user.orgId),
        ))
        .where(and(
          eq(documentJournals.id, input.journalId),
          eq(documentJournals.orgId, ctx.user.orgId),
        ))
        .limit(1);

      if (!row) throw new Error('الدفتر غير موجود');

      const linked = row.posUnitId != null && row.posUnitActive === true && row.posUnitDeleted === false;
      const egsLinked = row.egsId != null && row.egsActive === true && row.egsDeleted === false;
      const certificate = row.certificateId == null
        ? null
        : {
            status: row.certificateStatus ?? 'unknown',
            isActive: row.certificateActive === true,
            isDeleted: row.certificateDeleted === true,
            expiryDate: row.certificateExpiryDate,
          };

      return {
        journalId: row.journalId,
        journalCode: row.journalCode,
        journalName: row.journalName,
        docType: row.docType,
        linkStatus: linked ? 'linked' as const : 'unlinked' as const,
        linkStatusLabel: linked ? 'مرتبط' : 'غير مرتبط',
        posUnit: linked ? {
          id: row.posUnitId!,
          code: row.posUnitCode,
          name: row.posUnitName,
        } : null,
        warehouse: row.warehouseId == null ? null : {
          id: row.warehouseId,
          name: row.warehouseName,
        },
        journalRole: ZATCA_JOURNAL_ROLES[row.docType] ?? null,
        environment: getEnvironmentLabel(row.environmentName),
        egs: egsLinked ? {
          id: row.egsId!,
          name: row.egsName,
          status: row.egsRegistrationStatus,
        } : null,
        certificate: {
          id: row.certificateId,
          status: getCertificateStatus(certificate),
        },
        openCenterPath: '/cfg/zatca-center',
      };
    }),

  get: protectedProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ ctx, input }) => {
      const row = await db.query.documentJournals.findFirst({
        where: and(eq(documentJournals.id, input.id), eq(documentJournals.orgId, ctx.user.orgId)),
      });
      if (!row) throw new Error('الدفتر غير موجود');
      return row;
    }),

  create: protectedProcedure
    .input(z.object(journalInputShape))
    .mutation(async ({ ctx, input }) => {
      try {
        return await db.transaction(async (tx) => {
          const paymentTypesConfig = await normalizeAndPersistPaymentTypesConfig(
            input.paymentTypesConfig,
            ctx.user.orgId,
            tx,
          );
          const { recordPolicy: _rp, includeInFoundation: _if, ...inputData } = input;
          if (inputData.partyParentAccountId) await makeParent(tx as unknown as DbClient, ctx.user.orgId, inputData.partyParentAccountId, inputData.docType === 'suppliers_journal' ? 'الموردين' : 'العملاء');
          const [row] = await tx.insert(documentJournals).values({
            ...inputData,
            defaultCurrency: inputData.defaultCurrency ?? await branchCurrency(tx, ctx.user.orgId, inputData.warehouseId),
            paymentTypesConfig,
            orgId: ctx.user.orgId,
            currentSeq: 0,
            isActive: true,
            recordPolicy: 'flexible',
            includeInFoundation: false,
            foundationKey: null,
          }).returning();
          return row;
        });
      } catch (error) {
        if (isVoucherTypeCodeConflict(error)) rethrowVoucherTypeCodeConflict(error);
        throw error;
      }
    }),

  /** How many unposted invoices the links, as typed now, would move: asked before saving the book. */
  linksImpact: protectedProcedure
    .input(z.object({ id: z.number(), paymentTypesConfig: z.record(z.string(), z.any()).nullable() }).extend({
      cashAccountId: z.number().nullish(), salesAccountId: z.number().nullish(), creditAccountId: z.number().nullish(), taxAccountId: z.number().nullish(), discountAccountId: z.number().nullish(),
    }))
    .query(async ({ ctx, input }) => {
      const book = await db.query.documentJournals.findFirst({ where: and(eq(documentJournals.id, input.id), eq(documentJournals.orgId, ctx.user.orgId)) });
      if (!book || !INVOICE_BOOKS.includes(book.docType)) return { count: 0 };
      const { id: _id, ...typed } = input;
      return { count: await countMoved(db, book, { ...book, ...typed } as typeof book, ctx.user.orgId) };
    }),

  /** The payment methods the book has no account for: shown closed on the payment screen. */
  unlinkedMethods: protectedProcedure
    .input(z.object({ journalId: z.number(), /** The customer, or the supplier of a purchase. */ partyId: z.number().nullish() }))
    .query(async ({ ctx, input }) => {
      const orgId = ctx.user.orgId;
      const book = await salesBook(db, await db.query.documentJournals.findFirst({ where: and(eq(documentJournals.id, input.journalId), eq(documentJournals.orgId, orgId)) }) ?? null, orgId);
      if (!book) return [];
      const methods = await db.select({ code: paymentMethods.code }).from(paymentMethods).where(and(eq(paymentMethods.orgId, orgId), eq(paymentMethods.isActive, true)));
      const isPurchase = book.docType.startsWith('purchase_');
      const codes = new Set(methods.map((method) => method.code));
      if (isPurchase) codes.add('CHECK');
      return unlinkedPaymentMethods(book, [...codes], Boolean(await ownAccountOf(db, orgId, isPurchase ? 'supplier' : 'customer', input.partyId ?? null)));
    }),

  update: protectedProcedure
    .input(z.object({ id: z.number(), refreshUnposted: z.boolean().optional(), ...Object.fromEntries(Object.entries(journalInputShape).map(([k, v]) => [k, (v instanceof z.ZodDefault ? v.unwrap() as any : v as any).optional()])) }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await db.transaction(async (tx) => {
          const { id, refreshUnposted: confirmed, ...rawData } = input as typeof input & { id: number };
          const inputAny = input as any;
          const newPolicy = inputAny.recordPolicy as 'protected' | 'editable' | 'flexible' | undefined;
          const newInclude = inputAny.includeInFoundation as boolean | undefined;
          // Strip policy fields from data going into Drizzle to avoid type mismatch
          const { recordPolicy: _rp, includeInFoundation: _if, ...data } = rawData as any;
          const current = await tx.query.documentJournals.findFirst({
            where: and(eq(documentJournals.id, id), eq(documentJournals.orgId, ctx.user.orgId)),
          });
          if (!current) throw new Error('الدفتر غير موجود');
          const isSuperadmin = ctx.user.role === 'superadmin';
          assertCanUpdate(current.recordPolicy, current.name, isSuperadmin);
          const policyFields: Record<string, unknown> = {};
          if (isSuperadmin) {
            if (newPolicy !== undefined) policyFields.recordPolicy = newPolicy;
            if (newInclude !== undefined) {
              policyFields.includeInFoundation = newInclude;
              if (newInclude && !current.foundationKey) {
                policyFields.foundationKey = deriveFoundationKey('document_journals', {
                  docType: ((data as any).docType ?? current.docType) as string,
                  code:    ((data as any).code    ?? current.code)    as string,
                });
              } else if (!newInclude) {
                policyFields.foundationKey = null;
              }
            }
          }
          if (Object.prototype.hasOwnProperty.call(data, 'paymentTypesConfig')) {
            data.paymentTypesConfig = await normalizeAndPersistPaymentTypesConfig(
              data.paymentTypesConfig,
              ctx.user.orgId,
              tx,
            );
          }
          if ((data as any).partyParentAccountId) await makeParent(tx as unknown as DbClient, ctx.user.orgId, (data as any).partyParentAccountId, 'الدفتر');
          const [row] = await tx.update(documentJournals)
            .set({ ...data, ...policyFields, updatedAt: new Date() } as any)
            .where(and(eq(documentJournals.id, id), eq(documentJournals.orgId, ctx.user.orgId)))
            .returning();
          // Its unposted invoices follow the new links at once, when the user has agreed to their number.
          const client = tx as unknown as DbClient;
          const count = INVOICE_BOOKS.includes(row.docType) ? await countMoved(client, current, row, ctx.user.orgId) : 0;
          if (count && !confirmed) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: `تغيير الروابط يحدّث حسابات ${count} فاتورة غير مرحّلة في هذا الدفتر. وافق على التحديث أولًا` });
          const refreshed = count ? await refreshUnposted(client, current, row, ctx.user.orgId) : null;
          return { ...row, refreshed };
        });
      } catch (error) {
        if (isVoucherTypeCodeConflict(error)) rethrowVoucherTypeCodeConflict(error);
        throw error;
      }
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const current = await db.query.documentJournals.findFirst({
        where: and(eq(documentJournals.id, input.id), eq(documentJournals.orgId, ctx.user.orgId)),
      });
      if (!current) throw new Error('الدفتر غير موجود');
      assertCanDelete(current.recordPolicy, current.name, ctx.user.role === 'superadmin');
      await db.update(documentJournals)
        .set({ isActive: false, updatedAt: new Date() })
        .where(and(eq(documentJournals.id, input.id), eq(documentJournals.orgId, ctx.user.orgId)));
      return { success: true };
    }),

  // إعادة ضبط الترقيم الرسمي
  resetNumbering: protectedProcedure
    .input(z.object({ journalId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const journal = await db.query.documentJournals.findFirst({
        where: and(eq(documentJournals.id, input.journalId), eq(documentJournals.orgId, ctx.user.orgId)),
      });
      if (!journal) throw new Error('الدفتر غير موجود');
      await db.update(documentJournals)
        .set({ currentSeq: (journal.firstNumber ?? 1) - 1, updatedAt: new Date() })
        .where(eq(documentJournals.id, journal.id));
      return { success: true, resetTo: (journal.firstNumber ?? 1) - 1 };
    }),

  // إعادة ضبط ترقيم المسودات
  resetDraftNumbering: protectedProcedure
    .input(z.object({ journalId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const journal = await db.query.documentJournals.findFirst({
        where: and(eq(documentJournals.id, input.journalId), eq(documentJournals.orgId, ctx.user.orgId)),
      });
      if (!journal) throw new Error('الدفتر غير موجود');
      await db.update(documentJournals)
        .set({ draftCurrentSeq: (journal.draftFirstNumber ?? 1) - 1, updatedAt: new Date() })
        .where(eq(documentJournals.id, journal.id));
      return { success: true, resetTo: (journal.draftFirstNumber ?? 1) - 1 };
    }),

  // الرقم التالي — transaction-safe
  nextNumber: protectedProcedure
    .input(z.object({ journalId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      // One UPDATE statement both locks the journal row and advances the
      // sequence. This prevents two browser sessions from receiving the same
      // number when a branch is selected at the same time.
      const [journal] = await db.update(documentJournals)
        .set({
          // Past the book's last number nothing is given (it used to give the last one again and again).
          currentSeq: sql`CASE
              WHEN ${documentJournals.currentSeq} = 0 THEN ${documentJournals.firstNumber}
              ELSE GREATEST(
                ${documentJournals.currentSeq} + ${documentJournals.increment},
                ${documentJournals.firstNumber}
              )
            END`,
          updatedAt: new Date(),
        })
        .where(and(
          eq(documentJournals.id, input.journalId),
          eq(documentJournals.orgId, ctx.user.orgId),
          eq(documentJournals.isActive, true),
        ))
        .returning();
      if (!journal) throw new Error('الدفتر غير موجود أو غير فعال');
      if ((journal.currentSeq ?? 0) > (journal.lastNumber ?? Number.MAX_SAFE_INTEGER)) throw new Error(`انتهى تسلسل دفتر المستند: ${journal.name}`);
      const clamped = journal.currentSeq ?? journal.firstNumber ?? 1;
      const prefix  = journal.numberPrefix ?? 'INV';
      const digits  = journal.numDigits ?? 6;
      const numPart = String(clamped).padStart(digits, '0');
      if (journal.includeYear) {
        return `${prefix}${new Date().getFullYear()}-${numPart}`;
      }
      return `${prefix}${numPart}`;
    }),

  previewNextNumber: protectedProcedure
    .input(z.object({ journalId: z.number() }))
    .query(async ({ ctx, input }) => {
      const journal = await db.query.documentJournals.findFirst({
        where: and(eq(documentJournals.id, input.journalId), eq(documentJournals.orgId, ctx.user.orgId)),
      });
      if (!journal) return null;
      const currentSeq  = journal.currentSeq ?? 0;
      const firstNumber = journal.firstNumber ?? 1;
      const increment   = journal.increment ?? 1;
      const nextSeq = currentSeq === 0 ? firstNumber : Math.max(currentSeq + increment, firstNumber);
      const clamped = Math.min(nextSeq, journal.lastNumber ?? 999999);
      const prefix  = journal.numberPrefix ?? 'INV';
      const digits  = journal.numDigits ?? 6;
      const numPart = String(clamped).padStart(digits, '0');
      if (journal.includeYear) return `${prefix}${new Date().getFullYear()}-${numPart}`;
      return `${prefix}${numPart}`;
    }),
});
