/**
 * seed-foundation.ts — بذر شجرة الحسابات الأساسية لأي مؤسسة جديدة
 *
 * القواعد:
 * - idempotent تماماً: يعمل على أي عدد من المرات دون تكرار.
 * - يُدرج الحساب فقط إذا لم يكن system_key الخاص به موجوداً.
 * - لا يُعدّل أي بيانات أضافها العميل.
 * - الدليل نفسه في base-chart.ts.
 * - المؤسسة التي لها دليل تحتفظ به: لا يُضاف إليه شيء، فأكوادها قد تعني غير ما يعنيه هذا الدليل.
 */
import { db } from './db.js';
import { chartOfAccounts } from './schema.js';
import { eq } from 'drizzle-orm';
import { logger } from './logger.js';
import { BASE_CHART, type BaseAccount } from './base-chart.js';

// ─── أنواع السجلات ────────────────────────────────────────────────────────────
export type RecordType =
  | 'system_protected'   // نظامي محمي — لا تعديل، لا حذف
  | 'system_editable'    // نظامي قابل للتعديل — يمكن تغيير الاسم، لا حذف
  | 'system_flexible'    // نظامي مرن — يمكن تعديله وحذفه بشرط لا حركات
  | 'user';              // سجل مستخدم — يمكن تعديله وحذفه بشرط لا حركات

// system_key = 'acct.' + code لكل حساب نظامي
const key = (code: string) => `acct.${code}`;

// ─── قالب شجرة الحسابات الأساسية ─────────────────────────────────────────────
// recordType:
//   system_protected  → المستويات الجذرية (1,2,3,4,5)
//   system_editable   → حسابات أب فرعية (تقبل تغيير الاسم فقط)
//   system_flexible   → حسابات ورقية (تقبل الترحيل — يمكن حذفها بلا حركات)
const recordTypeOf = (account: BaseAccount): RecordType => (account.level === 1 ? 'system_protected' : account.isParent ? 'system_editable' : 'system_flexible');

// ─── دالة البذر الرئيسية (idempotent) ─────────────────────────────────────────
export async function seedFoundationAccounts(orgId: number): Promise<{ inserted: number; skipped: number }> {
  try {
    // All of it or none: a chart half made would be taken for the company's own.
    const inserted = await db.transaction(async (tx) => {
      const [own] = await tx.select({ id: chartOfAccounts.id }).from(chartOfAccounts).where(eq(chartOfAccounts.orgId, orgId)).limit(1);
      if (own) return 0;
      const idOf = new Map<string, number>();
      for (const account of BASE_CHART) {
        const [row] = await tx.insert(chartOfAccounts).values({
          orgId, code: account.code, name: account.name, accountType: account.type, nature: account.nature, level: account.level,
          parentId: account.parentCode ? idOf.get(account.parentCode) : null,
          isParent: account.isParent, allowPosting: !account.isParent, isActive: true, costCenterType: 'not_allowed',
          recordType: recordTypeOf(account), systemKey: key(account.code),
        } as any).returning({ id: chartOfAccounts.id });
        idOf.set(account.code, row.id);
      }
      return BASE_CHART.length;
    });
    logger.info('seed-foundation', `org ${orgId}: inserted ${inserted} foundation accounts`);
    return { inserted, skipped: BASE_CHART.length - inserted };
  } catch (err) {
    logger.error('seed-foundation', `org ${orgId}: ${(err as Error).message}`);
    return { inserted: 0, skipped: 0 };
  }
}
