/**
 * Foundation Admin Router
 *
 * Superadmin-only endpoints for:
 *  - setPolicy          — change record_policy / include_in_foundation on any supported table
 *  - getSourceOrg       — read the designated foundation source org (foundation.source_org_id)
 *  - setSourceOrg       — set the designated foundation source org (superadmin only)
 *  - getSummary         — count of foundation records in source org
 *  - previewExport      — returns records that will be exported from source org (without writing files)
 *  - exportTemplate     — dump all "include_in_foundation=true" records from source org
 *                         Blocks if any FK points to a record without foundationKey
 *  - getTemplateInfo    — info about the current foundation-data.json on disk
 *  - applyTemplate      — import foundation-data.json into the current org
 *  - backupAndApply     — create pg_dump backup then apply template (aborts on backup failure)
 */

import { z }            from 'zod';
import { TRPCError }    from '@trpc/server';
import { eq, and, sql } from 'drizzle-orm';
import { router, protectedProcedure } from '../trpc.js';
import { db }           from '../db.js';
import {
  documentJournals,
  documentTypes,
  branches,
  warehouses,
  units,
  productGroups,
  paymentMethods,
  costCenters,
  currencies,
  documentTemplates,
  postingDefinitions,
  chartOfAccounts,
  users,
  userGroups,
  appSettings,
  organizations,
} from '../schema.js';
import {
  deriveFoundationKey,
  SUPPORTED_FOUNDATION_TABLES,
} from '../lib/foundation-framework.js';
import {
  applyFoundationRecords,
  backupDatabase,
} from '../foundation-update.js';
import fs   from 'node:fs';
import path from 'node:path';

const POLICY_VALUES = ['protected', 'editable', 'flexible'] as const;

const FOUNDATION_SOURCE_KEY = 'foundation.source_org_id';

// ─── requireSuperadmin guard ───────────────────────────────────────────────────
function requireSuperadmin(role: string): void {
  if (role !== 'superadmin') {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'هذه العملية متاحة للمدير العام فقط' });
  }
}

// ─── قراءة foundation_source_org_id من إعدادات المستخدم الحالي ───────────────
async function readSourceOrgId(userOrgId: number): Promise<number | null> {
  const rows = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(and(eq(appSettings.orgId, userOrgId), eq(appSettings.key, FOUNDATION_SOURCE_KEY)))
    .limit(1);
  if (!rows.length || rows[0]?.value == null) return null;
  const parsed = parseInt(rows[0].value.replace(/"/g, ''), 10);
  return isNaN(parsed) ? null : parsed;
}

// ─── table accessor helpers ────────────────────────────────────────────────────
type SupportedTable = typeof SUPPORTED_FOUNDATION_TABLES[number];

function getTableRef(tableName: SupportedTable) {
  switch (tableName) {
    case 'document_journals':   return documentJournals;
    case 'document_types':      return documentTypes;
    case 'branches':            return branches;
    case 'warehouses':          return warehouses;
    case 'units':               return units;
    case 'product_groups':      return productGroups;
    case 'payment_methods':     return paymentMethods;
    case 'cost_centers':        return costCenters;
    case 'currencies':          return currencies;
    case 'document_templates':  return documentTemplates;
    case 'posting_definitions': return postingDefinitions;
    default:
      throw new TRPCError({ code: 'BAD_REQUEST', message: `جدول غير مدعوم: ${tableName}` });
  }
}

// Keys to strip when exporting (org-specific or auto-generated)
const STRIP_KEYS = new Set(['id', 'orgId', 'createdAt', 'updatedAt']);

// ─── حقول FK في document_journals التي تشير إلى الحسابات ──────────────────────
const ACCOUNT_FK_FIELDS = [
  'salesAccountId', 'cashAccountId', 'creditAccountId', 'taxAccountId',
  'discountAccountId', 'purchaseAccountId', 'supplierAccountId',
  'inventoryAccountId', 'cogsAccountId', 'settlementAccountId',
];

// ─── بناء خرائط FK للتصدير ────────────────────────────────────────────────────

async function buildExportFkMaps(orgId: number) {
  const branchFkMap      = new Map<number, string>();
  const warehouseFkMap   = new Map<number, string>();
  const accountSkMap     = new Map<number, string>();
  const accountCodeMap   = new Map<number, string>();
  const documentTypeFkMap = new Map<number, string>(); // document_types.id → foundationKey
  const userLoginMap     = new Map<number, string>();
  const userGroupCodeMap = new Map<number, string>();

  // للتحقق من ربط docType (string) في document_journals بأنواع المستندات المُصدَّرة
  const docTypeIncludedTypeIds = new Set<string>(); // typeId لأنواع المستندات مع includeInFoundation=true
  const docTypeAllTypeIds      = new Set<string>(); // typeId لكل أنواع المستندات في المنظمة

  const branchRows = await db.select({ id: branches.id, foundationKey: branches.foundationKey })
    .from(branches).where(eq(branches.orgId, orgId));
  for (const r of branchRows) if (r.foundationKey) branchFkMap.set(r.id, r.foundationKey);

  const whRows = await db.select({ id: warehouses.id, foundationKey: warehouses.foundationKey })
    .from(warehouses).where(eq(warehouses.orgId, orgId));
  for (const r of whRows) if (r.foundationKey) warehouseFkMap.set(r.id, r.foundationKey);

  const acctRows = await db.select({
    id: chartOfAccounts.id,
    systemKey: chartOfAccounts.systemKey,
    code: chartOfAccounts.code,
  })
    .from(chartOfAccounts).where(and(
      eq(chartOfAccounts.orgId, orgId),
    ));
  for (const r of acctRows) {
    if (r.systemKey) accountSkMap.set(r.id, r.systemKey);
    if (r.code) accountCodeMap.set(r.id, r.code);
  }

  const userRows = await db.select({
    id: users.id,
    username: users.username,
  }).from(users).where(eq(users.orgId, orgId));
  for (const r of userRows) {
    if (r.username?.trim()) userLoginMap.set(r.id, r.username.trim());
  }

  const userGroupRows = await db.select({
    id: userGroups.id,
    code: userGroups.code,
  }).from(userGroups).where(eq(userGroups.orgId, orgId));
  for (const r of userGroupRows) {
    if (r.code?.trim()) userGroupCodeMap.set(r.id, r.code.trim());
  }

  // بناء خريطة أنواع المستندات — لفحص أي FK يُشير إلى document_types بدون foundationKey
  // وبناء مجموعتَي typeId للتحقق من ربط docType في الدفاتر
  const dtRows = await db.select({
    id:                  documentTypes.id,
    foundationKey:       documentTypes.foundationKey,
    typeId:              documentTypes.typeId,
    includeInFoundation: documentTypes.includeInFoundation,
  }).from(documentTypes).where(eq(documentTypes.orgId, orgId));

  for (const r of dtRows) {
    if (r.foundationKey) documentTypeFkMap.set(r.id, r.foundationKey);
    if (r.typeId) {
      docTypeAllTypeIds.add(r.typeId);
      if (r.includeInFoundation) docTypeIncludedTypeIds.add(r.typeId);
    }
  }

  return {
    branchFkMap,
    warehouseFkMap,
    accountSkMap,
    accountCodeMap,
    documentTypeFkMap,
    docTypeIncludedTypeIds,
    docTypeAllTypeIds,
    userLoginMap,
    userGroupCodeMap,
  };
}

/**
 * يحوّل علاقات المستخدم/المجموعة المحلية إلى مراجع مستقرة قبل كتابة القالب.
 * لا يُسمح بتصدير users.id أو user_groups.id؛ إذا تعذر استخراج login/code
 * مستقر يبقى الحقل NULL.
 */
function normalizeUserReferencesForExport(
  row: Record<string, unknown>,
  fkMaps: {
    userLoginMap: Map<number, string>;
    userGroupCodeMap: Map<number, string>;
  },
): void {
  if ('allowedUserId' in row) {
    const rawUserId = row.allowedUserId;
    if (typeof rawUserId === 'number') {
      const login = fkMaps.userLoginMap.get(rawUserId);
      if (login) row.allowedUserLogin = login;
    }
    row.allowedUserId = null;
  }

  if ('allowedUserGroup' in row) {
    const rawGroup = row.allowedUserGroup;
    if (typeof rawGroup === 'number' || (typeof rawGroup === 'string' && /^\d+$/.test(rawGroup.trim()))) {
      const code = fkMaps.userGroupCodeMap.get(Number(rawGroup));
      row.allowedUserGroup = code ?? null;
    }
  }
}

/**
 * يُضيف حقول FK التوثيقية إلى سجل مُصدَّر.
 */
function enrichWithFkRefs(
  row: Record<string, unknown>,
  tableName: string,
  fkMaps: {
    branchFkMap: Map<number, string>;
    warehouseFkMap: Map<number, string>;
    accountSkMap: Map<number, string>;
    accountCodeMap: Map<number, string>;
    documentTypeFkMap: Map<number, string>;
    docTypeIncludedTypeIds: Set<string>;
    docTypeAllTypeIds: Set<string>;
  },
): Record<string, unknown> {
  const enriched = { ...row };
  const {
    branchFkMap,
    warehouseFkMap,
    accountSkMap,
    accountCodeMap,
    documentTypeFkMap,
  } = fkMaps;

  if (typeof row.branchId === 'number') {
    enriched['_branchId_fk'] = branchFkMap.get(row.branchId) ?? null;
  }

  if (typeof row.warehouseId === 'number') {
    enriched['_warehouseId_fk'] = warehouseFkMap.get(row.warehouseId) ?? null;
  }

  // إذا كان السجل يحتوي على FK صحيح لنوع المستند (integer) — نُضيف المرجع التوثيقي
  if (typeof row.documentTypeId === 'number') {
    enriched['_documentTypeId_fk'] = documentTypeFkMap.get(row.documentTypeId) ?? null;
  }

  // أضف refs للحسابات لأي جدول يحتوي على حقول account FK
  for (const field of ACCOUNT_FK_FIELDS) {
    const id = row[field];
    if (typeof id === 'number') {
      enriched[`_${field}_fk`] = accountSkMap.get(id) ?? null;
    }
  }

  if (tableName === 'document_journals') {
    const config = enriched.paymentTypesConfig;
    if (config && typeof config === 'object' && !Array.isArray(config)) {
      const paymentConfig = config as Record<string, unknown>;
      if (Array.isArray(paymentConfig.accountLinks)) {
        paymentConfig.accountLinks = paymentConfig.accountLinks.map((rawLink) => {
          if (!rawLink || typeof rawLink !== 'object' || Array.isArray(rawLink)) return rawLink;
          const link = { ...(rawLink as Record<string, unknown>) };
          const accountId = link.accountId;
          if (typeof accountId === 'number') {
            link.accountCode = accountCodeMap.get(accountId) ?? null;
            delete link.accountId;
          }
          return link;
        });
        enriched.paymentTypesConfig = paymentConfig;
      }
    }
  }

  return enriched;
}

/**
 * فحص مشاكل FK الحرجة التي تمنع التصدير — عام لجميع الجداول.
 * يفحص أي حقل branchId أو warehouseId في أي جدول تأسيسي.
 * يُعيد قائمة بأخطاء FK — أي FK تُشير إلى سجل بلا foundationKey.
 */
// الجداول التي تحتوي على integer FKs لحسابات الدفتر العام
const TABLES_WITH_ACCOUNT_FKS = new Set<string>([
  'document_journals', 'posting_definitions', 'document_types',
]);

// تسمية العربية لحقول account FK
const ACCOUNT_FK_LABELS: Record<string, string> = {
  salesAccountId:      'حساب المبيعات',
  cashAccountId:       'حساب النقد',
  creditAccountId:     'حساب الدائن',
  taxAccountId:        'حساب الضريبة',
  discountAccountId:   'حساب الخصم',
  purchaseAccountId:   'حساب المشتريات',
  supplierAccountId:   'حساب المورد',
  inventoryAccountId:  'حساب المخزون',
  cogsAccountId:       'حساب تكلفة المبيعات',
  settlementAccountId: 'حساب التسوية',
};

function collectFkErrors(
  tableName: string,
  rows: Record<string, unknown>[],
  fkMaps: {
    branchFkMap: Map<number, string>;
    warehouseFkMap: Map<number, string>;
    accountSkMap: Map<number, string>;
    accountCodeMap: Map<number, string>;
    documentTypeFkMap: Map<number, string>;
    docTypeIncludedTypeIds: Set<string>;
    docTypeAllTypeIds: Set<string>;
  },
): string[] {
  const errors: string[] = [];
  const {
    branchFkMap,
    warehouseFkMap,
    accountSkMap,
    accountCodeMap,
    documentTypeFkMap,
    docTypeIncludedTypeIds,
    docTypeAllTypeIds,
  } = fkMaps;

  const TABLE_LABELS_AR: Record<string, string> = {
    document_journals:   'دفتر',
    document_types:      'نوع مستند',
    branches:            'فرع',
    warehouses:          'مخزن',
    units:               'وحدة قياس',
    product_groups:      'مجموعة أصناف',
    payment_methods:     'طريقة دفع',
    cost_centers:        'مركز تكلفة',
    currencies:          'عملة',
    document_templates:  'نموذج طباعة',
    posting_definitions: 'تعريف ترحيل',
  };
  const entityLabel = TABLE_LABELS_AR[tableName] ?? tableName;

  for (const row of rows) {
    const name = String(row.name ?? row.nameAr ?? row.code ?? row.typeId ?? row.id ?? '');

    // فحص branchId لأي جدول يحتوي عليه
    const brId = typeof row.branchId === 'number' ? row.branchId : null;
    if (brId && !branchFkMap.has(brId)) {
      errors.push(
        `${entityLabel} "${name}": الفرع (id=${brId}) لا يملك foundationKey — فعّل "إدراج في القالب" للفرع أولاً`,
      );
    }

    // فحص warehouseId لأي جدول يحتوي عليه
    const whId = typeof row.warehouseId === 'number' ? row.warehouseId : null;
    if (whId && !warehouseFkMap.has(whId)) {
      errors.push(
        `${entityLabel} "${name}": المخزن (id=${whId}) لا يملك foundationKey — فعّل "إدراج في القالب" للمخزن أولاً`,
      );
    }

    // فحص documentTypeId لأي جدول يحتوي على FK صحيح لـ document_types (integer FK)
    const dtId = typeof row.documentTypeId === 'number' ? row.documentTypeId : null;
    if (dtId && !documentTypeFkMap.has(dtId)) {
      errors.push(
        `${entityLabel} "${name}": نوع المستند (id=${dtId}) لا يملك foundationKey — فعّل "إدراج في القالب" لنوع المستند أولاً`,
      );
    }

    // فحص docType (string) في document_journals — ربط منطقي بـ document_types.typeId
    // إذا كان docType يوجد في document_types للمنظمة لكنه غير مُدرَج في القالب → خطأ حاجب
    if (tableName === 'document_journals') {
      const dt = typeof row.docType === 'string' ? row.docType : null;
      if (dt && docTypeAllTypeIds.has(dt) && !docTypeIncludedTypeIds.has(dt)) {
        errors.push(
          `${entityLabel} "${name}": نوع المستند "${dt}" موجود لكن غير مُدرَج في القالب — فعّل "إدراج في القالب" لنوع المستند "${dt}" أولاً`,
        );
      }
    }

    // فحص account FKs للجداول التي تحتوي عليها (document_journals, posting_definitions, document_types)
    if (TABLES_WITH_ACCOUNT_FKS.has(tableName)) {
      for (const field of ACCOUNT_FK_FIELDS) {
        const acctId = typeof row[field] === 'number' ? (row[field] as number) : null;
        if (acctId && !accountSkMap.has(acctId)) {
          const fieldLabel = ACCOUNT_FK_LABELS[field] ?? field;
          errors.push(
            `${entityLabel} "${name}": ${fieldLabel} (id=${acctId}) لا يملك systemKey — لن يُحلَّ عند التطبيق`,
          );
        }
      }
    }

    if (tableName === 'document_journals') {
      const config = row.paymentTypesConfig;
      const links = config && typeof config === 'object' && !Array.isArray(config)
        ? (config as Record<string, unknown>).accountLinks
        : null;
      if (Array.isArray(links)) {
        links.forEach((rawLink, index) => {
          if (!rawLink || typeof rawLink !== 'object' || Array.isArray(rawLink)) return;
          const link = rawLink as Record<string, unknown>;
          if (typeof link.accountId === 'number' && !accountCodeMap.has(link.accountId)) {
            errors.push(
              `${entityLabel} "${name}": رابط الحساب المتداخل accountLinks[${index}] (id=${link.accountId}) لا يملك code أو systemKey — لن يُحلَّ عند التطبيق`,
            );
          }
        });
      }
    }
  }

  return errors;
}

// ─── قراءة foundation-data.json ───────────────────────────────────────────────
function readFoundationJson(): Record<string, unknown> | null {
  const jsonPath = path.resolve(process.cwd(), 'src', 'foundation-data.json');
  if (!fs.existsSync(jsonPath)) return null;
  try { return JSON.parse(fs.readFileSync(jsonPath, 'utf8')); }
  catch { return null; }
}

// ─── Router ───────────────────────────────────────────────────────────────────
export const foundationAdminRouter = router({

  /**
   * Update the record_policy and/or include_in_foundation of a single record.
   * Auto-generates foundation_key when includeInFoundation becomes true.
   */
  setPolicy: protectedProcedure
    .input(z.object({
      tableName:           z.enum(SUPPORTED_FOUNDATION_TABLES as [SupportedTable, ...SupportedTable[]]),
      recordId:            z.number(),
      recordPolicy:        z.enum(POLICY_VALUES),
      includeInFoundation: z.boolean(),
    }))
    .mutation(async ({ ctx, input }) => {
      requireSuperadmin(ctx.user.role);

      const { tableName, recordId, recordPolicy, includeInFoundation } = input;
      const table = getTableRef(tableName);

      const [current] = await (db.select() as any)
        .from(table)
        .where(and(eq((table as any).id, recordId), eq((table as any).orgId, ctx.user.orgId)));

      if (!current) throw new TRPCError({ code: 'NOT_FOUND', message: 'السجل غير موجود' });

      let foundationKey: string | null = current.foundationKey ?? null;

      if (includeInFoundation && !foundationKey) {
        foundationKey = deriveFoundationKey(tableName, current as Record<string, unknown>);
      }
      if (!includeInFoundation) {
        foundationKey = null;
      }

      const updatePayload: Record<string, unknown> = {
        recordPolicy,
        includeInFoundation,
        foundationKey,
      };
      if ('updatedAt' in (table as any)) {
        updatePayload['updatedAt'] = new Date();
      }

      await (db.update(table) as any)
        .set(updatePayload)
        .where(and(eq((table as any).id, recordId), eq((table as any).orgId, ctx.user.orgId)));

      return { success: true, foundationKey };
    }),

  /**
   * قراءة مؤسسة قالب التأسيس المُعيَّنة.
   * القيمة مخزّنة في app_settings بمفتاح 'foundation.source_org_id'
   * في سياق org المشرف العام المسجّل.
   */
  getSourceOrg: protectedProcedure
    .query(async ({ ctx }) => {
      requireSuperadmin(ctx.user.role);

      const sourceOrgId = await readSourceOrgId(ctx.user.orgId);
      if (sourceOrgId == null) return { sourceOrgId: null, orgName: null, orgCode: null };

      const [org] = await db
        .select({ id: organizations.id, name: organizations.name, code: organizations.code })
        .from(organizations)
        .where(eq(organizations.id, sourceOrgId))
        .limit(1);

      if (!org) return { sourceOrgId, orgName: null, orgCode: null };
      return { sourceOrgId, orgName: org.name, orgCode: org.code };
    }),

  /**
   * تعيين مؤسسة قالب التأسيس.
   * يتحقق من وجود المؤسسة قبل الحفظ.
   */
  setSourceOrg: protectedProcedure
    .input(z.object({ sourceOrgId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      requireSuperadmin(ctx.user.role);

      const [org] = await db
        .select({ id: organizations.id, name: organizations.name })
        .from(organizations)
        .where(eq(organizations.id, input.sourceOrgId))
        .limit(1);

      if (!org) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: `المؤسسة رقم ${input.sourceOrgId} غير موجودة`,
        });
      }

      const serialized = JSON.stringify(input.sourceOrgId);
      await db.insert(appSettings)
        .values({ orgId: ctx.user.orgId, key: FOUNDATION_SOURCE_KEY, value: serialized })
        .onConflictDoUpdate({
          target: [appSettings.orgId, appSettings.key],
          set: { value: serialized, updatedAt: sql`now()` },
        });

      return { success: true, orgName: org.name };
    }),

  /**
   * Return a count-per-table summary of foundation records in source org.
   */
  getSummary: protectedProcedure
    .query(async ({ ctx }) => {
      requireSuperadmin(ctx.user.role);

      const sourceOrgId = await readSourceOrgId(ctx.user.orgId);
      if (sourceOrgId == null) {
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: 'لم يتم تعيين مؤسسة قالب التأسيس — حدّد المؤسسة المصدر أولاً',
        });
      }

      const tables: SupportedTable[] = [
        'document_journals', 'document_types', 'branches', 'warehouses', 'units',
        'product_groups', 'payment_methods', 'cost_centers', 'currencies',
        'document_templates', 'posting_definitions',
      ];

      const counts: Record<string, number> = {};

      for (const tableName of tables) {
        const table = getTableRef(tableName);
        const rows = await (db.select({ id: (table as any).id }) as any)
          .from(table)
          .where(and(
            eq((table as any).orgId, sourceOrgId),
            eq((table as any).includeInFoundation, true),
          ));
        counts[tableName] = rows.length;
      }

      return counts;
    }),

  /**
   * معاينة ما سيُصدَّر من المؤسسة المصدر — يُعيد السجلات دون كتابة أي ملف.
   */
  previewExport: protectedProcedure
    .query(async ({ ctx }) => {
      requireSuperadmin(ctx.user.role);

      const sourceOrgId = await readSourceOrgId(ctx.user.orgId);
      if (sourceOrgId == null) {
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: 'لم يتم تعيين مؤسسة قالب التأسيس — حدّد المؤسسة المصدر أولاً',
        });
      }

      const tables: SupportedTable[] = [
        'document_journals', 'document_types', 'branches', 'warehouses', 'units',
        'product_groups', 'payment_methods', 'cost_centers', 'currencies',
        'document_templates', 'posting_definitions',
      ];

      const fkMaps = await buildExportFkMaps(sourceOrgId);
      const preview: Record<string, { foundationKey: string; name: string; policy: string }[]> = {};
      let totalRecords = 0;

      for (const tableName of tables) {
        const table = getTableRef(tableName);
        const rows = await (db.select() as any)
          .from(table)
          .where(and(
            eq((table as any).orgId, sourceOrgId),
            eq((table as any).includeInFoundation, true),
          ));

        preview[tableName] = rows.map((row: Record<string, unknown>) => ({
          foundationKey: row.foundationKey ?? '',
          name:         String(row.name ?? row.nameAr ?? row.code ?? row.typeId ?? row.id ?? ''),
          policy:       String(row.recordPolicy ?? 'flexible'),
        }));
        totalRecords += rows.length;
      }

      // فحص مشاكل FK (تحذيرية للمعاينة)
      const warnings: string[] = [];
      const djRows = (await (db.select() as any)
        .from(documentJournals)
        .where(and(
          eq(documentJournals.orgId, sourceOrgId),
          eq(documentJournals.includeInFoundation, true),
        ))) as Array<Record<string, unknown>>;

      for (const dj of djRows) {
        const brId = dj.branchId as number | null;
        if (brId && !fkMaps.branchFkMap.has(brId)) {
          warnings.push(`دفتر "${dj.name}": الفرع ${brId} غير مدرج في القالب (لا foundationKey)`);
        }
        const whId = dj.warehouseId as number | null;
        if (whId && !fkMaps.warehouseFkMap.has(whId)) {
          warnings.push(`دفتر "${dj.name}": المخزن ${whId} غير مدرج في القالب (لا foundationKey)`);
        }
      }

      const whRows = (await (db.select() as any)
        .from(warehouses)
        .where(and(
          eq(warehouses.orgId, sourceOrgId),
          eq(warehouses.includeInFoundation, true),
        ))) as Array<Record<string, unknown>>;

      for (const wh of whRows) {
        const brId = wh.branchId as number | null;
        if (brId && !fkMaps.branchFkMap.has(brId)) {
          warnings.push(`مخزن "${wh.name}": الفرع ${brId} غير مدرج في القالب (لا foundationKey)`);
        }
      }

      return { preview, totalRecords, warnings, sourceOrgId };
    }),

  /**
   * تصدير القالب من المؤسسة المصدر — يكتب foundation-data.json و foundation-data.ts.
   * يُحقق من FKs قبل التصدير — يُوقف التصدير إذا وُجدت FKs غير محلولة.
   */
  exportTemplate: protectedProcedure
    .mutation(async ({ ctx }) => {
      requireSuperadmin(ctx.user.role);

      const sourceOrgId = await readSourceOrgId(ctx.user.orgId);
      if (sourceOrgId == null) {
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: 'لم يتم تعيين مؤسسة قالب التأسيس — حدّد رقم المؤسسة المصدر في إعدادات القالب أولاً',
        });
      }

      const tables: SupportedTable[] = [
        'document_journals', 'document_types', 'branches', 'warehouses', 'units',
        'product_groups', 'payment_methods', 'cost_centers', 'currencies',
        'document_templates', 'posting_definitions',
      ];

      const fkMaps = await buildExportFkMaps(sourceOrgId);

      // ── فحص FK قبل التصدير (حاسم — يُوقف التصدير) ────────────────────────
      // يفحص جميع الجداول المُصدَّرة (عام — يكتشف branchId/warehouseId تلقائياً)
      const allFkErrors: string[] = [];
      for (const tableName of tables) {
        const table = getTableRef(tableName);
        const rows = await (db.select() as any)
          .from(table)
          .where(and(
            eq((table as any).orgId, sourceOrgId),
            eq((table as any).includeInFoundation, true),
          ));
        const errs = collectFkErrors(tableName, rows, fkMaps);
        allFkErrors.push(...errs);
      }

      if (allFkErrors.length > 0) {
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: `التصدير متوقف: يوجد ${allFkErrors.length} علاقة غير محلولة:\n${allFkErrors.join('\n')}`,
        });
      }

      // ── التصدير الفعلي ──────────────────────────────────────────────────────
      const result: Record<string, unknown[]> = {};
      let totalRecords = 0;

      for (const tableName of tables) {
        const table = getTableRef(tableName);
        const rows = await (db.select() as any)
          .from(table)
          .where(and(
            eq((table as any).orgId, sourceOrgId),
            eq((table as any).includeInFoundation, true),
          ));

        result[tableName] = rows.map((row: Record<string, unknown>) => {
          const cleaned: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(row)) {
            if (!STRIP_KEYS.has(k)) cleaned[k] = v;
          }
          normalizeUserReferencesForExport(cleaned, fkMaps);
          return enrichWithFkRefs(cleaned, tableName, fkMaps);
        });
        totalRecords += rows.length;
      }

      // A book names the books its entries and stock vouchers go to by their ids here: they travel as Foundation keys.
      const journalKeys = new Map((await db.select({ id: documentJournals.id, foundationKey: documentJournals.foundationKey }).from(documentJournals).where(eq(documentJournals.orgId, sourceOrgId))).map((r) => [r.id, r.foundationKey] as const));
      const issuanceErrors: string[] = [];
      result['document_journals'] = (result['document_journals'] ?? []).map((row) => {
        const r = row as Record<string, unknown>; const config = r['issuanceConfig'];
        if (!config || typeof config !== 'object') return r;
        const refs: Record<string, string> = {}; const rest: Record<string, unknown> = {};
        for (const [field, value] of Object.entries(config as Record<string, unknown>)) {
          if (!/BookId$/.test(field)) { rest[field] = value; continue; }
          if (value == null || value === '') continue;
          const key = journalKeys.get(Number(value));
          if (key) refs[field] = key; else issuanceErrors.push(`${String(r['foundationKey'])}: ${field}=${String(value)} دفتر غير مُضمَّن في التأسيس`);
        }
        return { ...r, issuanceConfig: rest, _issuanceBooks_fk: refs };
      });
      if (issuanceErrors.length) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: `التصدير متوقف: دفاتر السندات المصدرة غير مُضمَّنة:\n${issuanceErrors.join('\n')}` });

      const exportedAt = new Date().toISOString();
      const payload = {
        documentJournals:   result['document_journals']   ?? [],
        documentTypes:      result['document_types']      ?? [],
        branches:           result['branches']            ?? [],
        warehouses:         result['warehouses']          ?? [],
        units:              result['units']               ?? [],
        productGroups:      result['product_groups']      ?? [],
        paymentMethods:     result['payment_methods']     ?? [],
        costCenters:        result['cost_centers']        ?? [],
        currencies:         result['currencies']          ?? [],
        documentTemplates:  result['document_templates']  ?? [],
        postingDefinitions: result['posting_definitions'] ?? [],
        exportedAt,
        totalRecords,
      };

      const srcDir  = path.resolve(process.cwd(), 'src');
      const jsonPath = path.join(srcDir, 'foundation-data.json');
      const tsPath   = path.join(srcDir, 'foundation-data.ts');

      fs.writeFileSync(jsonPath, JSON.stringify(payload, null, 2), 'utf8');

      const tsContent = `/**
 * Foundation Template Data
 *
 * AUTO-GENERATED on ${exportedAt} by foundationAdmin.exportTemplate
 * Exported from org: ${sourceOrgId} (by user role: ${ctx.user.role})
 *
 * DO NOT EDIT MANUALLY — run "تصدير قالب التأسيس" from the superadmin panel.
 * Total records: ${totalRecords}
 *
 * FK refs (_xxx_fk fields) are embedded for automatic resolution when applying.
 */

export type FoundationRecord = Record<string, unknown> & {
  foundationKey: string;
  recordPolicy: 'protected' | 'editable' | 'flexible';
};

export interface FoundationData {
  documentJournals:   FoundationRecord[];
  documentTypes:      FoundationRecord[];
  branches:           FoundationRecord[];
  warehouses:         FoundationRecord[];
  units:              FoundationRecord[];
  productGroups:      FoundationRecord[];
  paymentMethods:     FoundationRecord[];
  costCenters:        FoundationRecord[];
  currencies:         FoundationRecord[];
  documentTemplates:  FoundationRecord[];
  postingDefinitions: FoundationRecord[];
  exportedAt: string;
  totalRecords: number;
}

export const FOUNDATION_DATA: FoundationData = ${JSON.stringify(payload, null, 2)};
`;
      fs.writeFileSync(tsPath, tsContent, 'utf8');

      return { success: true, totalRecords, exportedAt, jsonPath, tsPath, sourceOrgId };
    }),

  /**
   * معلومات القالب الموجود على الديسك حالياً.
   */
  getTemplateInfo: protectedProcedure
    .query(async ({ ctx }) => {
      requireSuperadmin(ctx.user.role);

      const data = readFoundationJson();
      if (!data) return { exists: false };

      const counts: Record<string, number> = {};
      const dataKeys = [
        'documentJournals', 'documentTypes', 'branches', 'warehouses', 'units',
        'productGroups', 'paymentMethods', 'costCenters', 'currencies',
        'documentTemplates', 'postingDefinitions',
      ];
      for (const k of dataKeys) {
        counts[k] = Array.isArray(data[k]) ? (data[k] as unknown[]).length : 0;
      }

      return {
        exists:        true,
        exportedAt:    data.exportedAt as string,
        totalRecords:  data.totalRecords as number,
        version:       (data.exportedAt as string).slice(0, 10),
        counts,
      };
    }),

  /**
   * Apply the current foundation-data.json to the requesting org.
   */
  applyTemplate: protectedProcedure
    .mutation(async ({ ctx }) => {
      requireSuperadmin(ctx.user.role);

      const jsonPath = path.resolve(process.cwd(), 'src', 'foundation-data.json');
      if (!fs.existsSync(jsonPath)) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'ملف القالب غير موجود — يجب تصدير القالب أولاً من منظمة المصدر',
        });
      }

      const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      const result = await applyFoundationRecords(ctx.user.orgId, data);
      return { success: true, ...result };
    }),

  /**
   * نسخة احتياطية ثم تطبيق القالب — إذا فشلت النسخة الاحتياطية لا يبدأ التطبيق.
   */
  backupAndApply: protectedProcedure
    .input(z.object({ dbUrl: z.string() }))
    .mutation(async ({ ctx, input }) => {
      requireSuperadmin(ctx.user.role);

      const jsonPath = path.resolve(process.cwd(), 'src', 'foundation-data.json');
      if (!fs.existsSync(jsonPath)) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'ملف القالب غير موجود' });
      }

      const backup = await backupDatabase(input.dbUrl);
      if (!backup.ok) {
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: `فشل النسخ الاحتياطي — التطبيق ملغى: ${backup.error}`,
        });
      }

      const data   = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      const result = await applyFoundationRecords(ctx.user.orgId, data);
      return { success: true, backupPath: backup.path, ...result };
    }),
});
