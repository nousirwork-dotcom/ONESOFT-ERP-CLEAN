import type { ProgressEvent } from '../types.js';

type Emit = (e: ProgressEvent) => void;

interface AccountSeed {
  code: string;
  name: string;
  type: 'assets' | 'liabilities' | 'equity' | 'revenue' | 'expenses';
  nature: 'debit' | 'credit';
  level: number;
  parentCode: string | null;
  isParent: boolean;
  allowPosting: boolean;
}

/**
 * يُثبّت شجرة الحسابات الافتراضية مباشرةً عبر pg
 * لا يعتمد على npx أو tsx أو drizzle-orm — صالح لأجهزة العملاء
 */
export class AccountSeeder {
  async seed(databaseUrl: string, emit: Emit): Promise<void> {
    emit({ level: 'info', message: 'جارٍ تثبيت شجرة الحسابات الافتراضية...', timestamp: now() });

    const { Pool } = await import('pg');
    const pool = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 15_000 });

    try {
      const client = await pool.connect();
      try {
        // جلب أول مؤسسة مسجّلة
        const orgRes = await client.query<{ id: number }>(
          'SELECT id FROM organizations ORDER BY id LIMIT 1',
        );
        if (orgRes.rows.length === 0) {
          emit({ level: 'warning', message: 'لا توجد مؤسسة — تم تخطي شجرة الحسابات', timestamp: now() });
          return;
        }
        const orgId = orgRes.rows[0].id;

        // هل سبق تثبيت الحسابات؟
        const countRes = await client.query<{ cnt: string }>(
          'SELECT COUNT(*) AS cnt FROM chart_of_accounts WHERE org_id = $1',
          [orgId],
        );
        if (parseInt(countRes.rows[0].cnt, 10) > 0) {
          emit({ level: 'info', message: 'شجرة الحسابات موجودة مسبقاً — تم التخطي', timestamp: now() });
          return;
        }

        // ─── إدراج الحسابات بالترتيب (الآباء قبل الأبناء) ──────────────────
        let inserted = 0;
        for (const acc of ACCOUNTS) {
          // تحديد parent_id من code الأب
          let parentId: number | null = null;
          if (acc.parentCode) {
            const pRes = await client.query<{ id: number }>(
              'SELECT id FROM chart_of_accounts WHERE code = $1 AND org_id = $2',
              [acc.parentCode, orgId],
            );
            parentId = pRes.rows[0]?.id ?? null;
          }

          await client.query(
            `INSERT INTO chart_of_accounts
               (org_id, code, name, account_type, nature, level, parent_id, is_parent, allow_posting)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             ON CONFLICT DO NOTHING`,
            [orgId, acc.code, acc.name, acc.type, acc.nature, acc.level,
             parentId, acc.isParent, acc.allowPosting],
          );
          inserted++;
        }

        emit({ level: 'success', message: `تم تثبيت ${inserted} حساب في شجرة الحسابات`, timestamp: now() });
      } finally {
        client.release();
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      emit({ level: 'warning', message: `تحذير شجرة الحسابات: ${msg}`, timestamp: now() });
    } finally {
      await pool.end().catch(() => {});
    }
  }
}

function now() { return new Date().toISOString(); }

// The base chart of server-app/src/base-chart.ts, written out: the installer is built apart from the server.
const ACCOUNTS: AccountSeed[] = [
  { code: '1', name: 'الأصول', type: 'assets', nature: 'debit', level: 1, parentCode: null, isParent: true, allowPosting: false },
  { code: '2', name: 'الخصوم', type: 'liabilities', nature: 'credit', level: 1, parentCode: null, isParent: true, allowPosting: false },
  { code: '3', name: 'حقوق الملكية', type: 'equity', nature: 'credit', level: 1, parentCode: null, isParent: true, allowPosting: false },
  { code: '4', name: 'الإيرادات', type: 'revenue', nature: 'credit', level: 1, parentCode: null, isParent: true, allowPosting: false },
  { code: '5', name: 'المصروفات', type: 'expenses', nature: 'debit', level: 1, parentCode: null, isParent: true, allowPosting: false },
  { code: '11', name: 'الأصول المتداولة', type: 'assets', nature: 'debit', level: 2, parentCode: '1', isParent: true, allowPosting: false },
  { code: '12', name: 'الأصول الثابتة', type: 'assets', nature: 'debit', level: 2, parentCode: '1', isParent: true, allowPosting: false },
  { code: '13', name: 'أصول أخرى', type: 'assets', nature: 'debit', level: 2, parentCode: '1', isParent: true, allowPosting: false },
  { code: '21', name: 'الخصوم المتداولة', type: 'liabilities', nature: 'credit', level: 2, parentCode: '2', isParent: true, allowPosting: false },
  { code: '22', name: 'الخصوم طويلة الأجل', type: 'liabilities', nature: 'credit', level: 2, parentCode: '2', isParent: true, allowPosting: false },
  { code: '31', name: 'رأس المال', type: 'equity', nature: 'credit', level: 2, parentCode: '3', isParent: true, allowPosting: false },
  { code: '32', name: 'جاري الشركاء', type: 'equity', nature: 'credit', level: 2, parentCode: '3', isParent: true, allowPosting: false },
  { code: '33', name: 'الاحتياطيات', type: 'equity', nature: 'credit', level: 2, parentCode: '3', isParent: true, allowPosting: false },
  { code: '34', name: 'الأرباح المحتجزة', type: 'equity', nature: 'credit', level: 2, parentCode: '3', isParent: true, allowPosting: false },
  { code: '41', name: 'صافى المبيعات', type: 'revenue', nature: 'credit', level: 2, parentCode: '4', isParent: true, allowPosting: false },
  { code: '42', name: 'إيرادات الخدمات', type: 'revenue', nature: 'credit', level: 2, parentCode: '4', isParent: true, allowPosting: false },
  { code: '43', name: 'إيرادات أخرى', type: 'revenue', nature: 'credit', level: 2, parentCode: '4', isParent: true, allowPosting: false },
  { code: '51', name: 'صافى المشتريات', type: 'expenses', nature: 'debit', level: 2, parentCode: '5', isParent: true, allowPosting: false },
  { code: '52', name: 'تكلفة المبيعات', type: 'expenses', nature: 'debit', level: 2, parentCode: '5', isParent: true, allowPosting: false },
  { code: '53', name: 'المصروفات البيعية والتسويقية', type: 'expenses', nature: 'debit', level: 2, parentCode: '5', isParent: true, allowPosting: false },
  { code: '54', name: 'المصروفات الإدارية والعمومية', type: 'expenses', nature: 'debit', level: 2, parentCode: '5', isParent: true, allowPosting: false },
  { code: '55', name: 'تسويات العهدة', type: 'expenses', nature: 'debit', level: 2, parentCode: '5', isParent: true, allowPosting: false },
  { code: '521', name: 'تكلفة المبيعات - المواد', type: 'expenses', nature: 'debit', level: 3, parentCode: '52', isParent: true, allowPosting: false },
  { code: '522', name: 'تكلفة المبيعات - مصروفات التشغيل الاخرى', type: 'expenses', nature: 'debit', level: 3, parentCode: '52', isParent: true, allowPosting: false },
  { code: '1101', name: 'نقدية بالصندوق', type: 'assets', nature: 'debit', level: 3, parentCode: '11', isParent: true, allowPosting: false },
  { code: '1102', name: 'البنوك', type: 'assets', nature: 'debit', level: 3, parentCode: '11', isParent: true, allowPosting: false },
  { code: '1103', name: 'العملاء', type: 'assets', nature: 'debit', level: 3, parentCode: '11', isParent: true, allowPosting: false },
  { code: '1104', name: 'المخزون', type: 'assets', nature: 'debit', level: 3, parentCode: '11', isParent: true, allowPosting: false },
  { code: '1105', name: 'وسيط مخزون مؤقت', type: 'assets', nature: 'debit', level: 3, parentCode: '11', isParent: true, allowPosting: false },
  { code: '1106', name: 'ذمم الموظفين', type: 'assets', nature: 'debit', level: 3, parentCode: '11', isParent: true, allowPosting: false },
  { code: '1107', name: 'عهد الموظفين', type: 'assets', nature: 'debit', level: 3, parentCode: '11', isParent: true, allowPosting: false },
  { code: '1108', name: 'مدينون متنوعون', type: 'assets', nature: 'debit', level: 3, parentCode: '11', isParent: true, allowPosting: false },
  { code: '1109', name: 'ارصدة مدينة اخرى', type: 'assets', nature: 'debit', level: 3, parentCode: '11', isParent: true, allowPosting: false },
  { code: '1110', name: 'المبالغ المستحقة من اطراف ذات علاقة', type: 'assets', nature: 'debit', level: 3, parentCode: '11', isParent: true, allowPosting: false },
  { code: '1111', name: 'اوراق القبض', type: 'assets', nature: 'debit', level: 3, parentCode: '11', isParent: true, allowPosting: false },
  { code: '1201', name: 'الأراضي', type: 'assets', nature: 'debit', level: 3, parentCode: '12', isParent: true, allowPosting: false },
  { code: '1202', name: 'ديكورات وتجهيزات (الصافى)', type: 'assets', nature: 'debit', level: 3, parentCode: '12', isParent: true, allowPosting: false },
  { code: '1203', name: 'السيارات (الصافى)', type: 'assets', nature: 'debit', level: 3, parentCode: '12', isParent: true, allowPosting: false },
  { code: '1204', name: 'الآلات والمعدات (الصافى)', type: 'assets', nature: 'debit', level: 3, parentCode: '12', isParent: true, allowPosting: false },
  { code: '1205', name: 'الحاسب الآلي (الصافى)', type: 'assets', nature: 'debit', level: 3, parentCode: '12', isParent: true, allowPosting: false },
  { code: '1206', name: 'الأثاث والمفروشات (الصافى)', type: 'assets', nature: 'debit', level: 3, parentCode: '12', isParent: true, allowPosting: false },
  { code: '1207', name: 'تكييف وتبريد (الصافى)', type: 'assets', nature: 'debit', level: 3, parentCode: '12', isParent: true, allowPosting: false },
  { code: '1208', name: 'المباني (الصافى)', type: 'assets', nature: 'debit', level: 3, parentCode: '12', isParent: true, allowPosting: false },
  { code: '1250', name: 'أصول غير ملموسة (الصافى)', type: 'assets', nature: 'debit', level: 3, parentCode: '12', isParent: true, allowPosting: false },
  { code: '1301', name: 'مشروعات تحت التنفيذ', type: 'assets', nature: 'debit', level: 3, parentCode: '13', isParent: true, allowPosting: false },
  { code: '1302', name: 'نفقات إيرادية مؤجلة', type: 'assets', nature: 'debit', level: 3, parentCode: '13', isParent: true, allowPosting: false },
  { code: '1303', name: 'استثمارات طويلة الأجل', type: 'assets', nature: 'debit', level: 3, parentCode: '13', isParent: true, allowPosting: false },
  { code: '2101', name: 'الموردون', type: 'liabilities', nature: 'credit', level: 3, parentCode: '21', isParent: true, allowPosting: false },
  { code: '2102', name: 'أوراق الدفع', type: 'liabilities', nature: 'credit', level: 3, parentCode: '21', isParent: true, allowPosting: false },
  { code: '2104', name: 'ذمم دائنة أخرى', type: 'liabilities', nature: 'credit', level: 3, parentCode: '21', isParent: true, allowPosting: false },
  { code: '2105', name: 'ضريبة القيمة المضافة', type: 'liabilities', nature: 'credit', level: 3, parentCode: '21', isParent: true, allowPosting: false },
  { code: '2106', name: 'ضرائب اخرى', type: 'liabilities', nature: 'credit', level: 3, parentCode: '21', isParent: true, allowPosting: false },
  { code: '2107', name: 'دائنون متنوعون', type: 'liabilities', nature: 'credit', level: 3, parentCode: '21', isParent: true, allowPosting: false },
  { code: '2108', name: 'المبالغ المستحقة لاطراف ذات علاقة', type: 'liabilities', nature: 'credit', level: 3, parentCode: '21', isParent: true, allowPosting: false },
  { code: '2201', name: 'التزامات غير متدوالة', type: 'liabilities', nature: 'credit', level: 3, parentCode: '22', isParent: true, allowPosting: false },
  { code: '2204', name: 'مخصصات', type: 'liabilities', nature: 'credit', level: 3, parentCode: '22', isParent: true, allowPosting: false },
  { code: '4101', name: 'إجمالى المبيعات', type: 'revenue', nature: 'credit', level: 3, parentCode: '41', isParent: true, allowPosting: false },
  { code: '4102', name: 'مردودات المبيعات', type: 'revenue', nature: 'debit', level: 3, parentCode: '41', isParent: true, allowPosting: false },
  { code: '4103', name: 'الخصم المسموح به', type: 'revenue', nature: 'debit', level: 3, parentCode: '41', isParent: true, allowPosting: false },
  { code: '5101', name: 'إجمالى المشتريات', type: 'expenses', nature: 'debit', level: 3, parentCode: '51', isParent: true, allowPosting: false },
  { code: '5102', name: 'مردودات المشتريات', type: 'expenses', nature: 'credit', level: 3, parentCode: '51', isParent: true, allowPosting: false },
  { code: '5103', name: 'الخصم المكتسب', type: 'expenses', nature: 'credit', level: 3, parentCode: '51', isParent: true, allowPosting: false },
  { code: '5221', name: 'اجور ورواتب تشغيلية ومافى حكمها', type: 'expenses', nature: 'debit', level: 4, parentCode: '522', isParent: true, allowPosting: false },
  { code: '5222', name: 'مصروف صيانة سيارات تشغيلى', type: 'expenses', nature: 'debit', level: 4, parentCode: '522', isParent: true, allowPosting: false },
  { code: '5223', name: 'مصروف وقود ومحروقات سيارات تشغيلى', type: 'expenses', nature: 'debit', level: 4, parentCode: '522', isParent: true, allowPosting: false },
  { code: '5224', name: 'مصروف بنشر وكفرات تشغيلى', type: 'expenses', nature: 'debit', level: 4, parentCode: '522', isParent: true, allowPosting: false },
  { code: '5225', name: 'مصروف زيوت وشحوم تشغيلى', type: 'expenses', nature: 'debit', level: 4, parentCode: '522', isParent: true, allowPosting: false },
  { code: '5226', name: 'مصروفات تشغيلية اخرى', type: 'expenses', nature: 'debit', level: 4, parentCode: '522', isParent: true, allowPosting: false },
  { code: '5227', name: 'مصروف اهلاك تشغيلى', type: 'expenses', nature: 'debit', level: 4, parentCode: '522', isParent: true, allowPosting: false },
  { code: '5301', name: 'اجور ورواتب بيعيه ومافى حكمها', type: 'expenses', nature: 'debit', level: 3, parentCode: '53', isParent: true, allowPosting: false },
  { code: '5304', name: 'مصروف صيانة و قطع غيار سيارات', type: 'expenses', nature: 'debit', level: 3, parentCode: '53', isParent: true, allowPosting: false },
  { code: '5305', name: 'مصروف وقود و محروقات', type: 'expenses', nature: 'debit', level: 3, parentCode: '53', isParent: true, allowPosting: false },
  { code: '5306', name: 'مصروف بنشر وكفرات', type: 'expenses', nature: 'debit', level: 3, parentCode: '53', isParent: true, allowPosting: false },
  { code: '5307', name: 'مصروف زيوت وشحوم', type: 'expenses', nature: 'debit', level: 3, parentCode: '53', isParent: true, allowPosting: false },
  { code: '5312', name: 'مصروف دعايه و اعلان وتجديد لوحات وعينات', type: 'expenses', nature: 'debit', level: 3, parentCode: '53', isParent: true, allowPosting: false },
  { code: '5314', name: 'مصروف نقل و تحميل', type: 'expenses', nature: 'debit', level: 3, parentCode: '53', isParent: true, allowPosting: false },
  { code: '5350', name: 'اهلاك تسويقي', type: 'expenses', nature: 'debit', level: 3, parentCode: '53', isParent: true, allowPosting: false },
  { code: '5401', name: 'اجور ورواتب ادارية ومافى حكمها', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: true, allowPosting: false },
  { code: '5406', name: 'مصروف تلف و تقادم فى المخزون', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: true, allowPosting: false },
  { code: '5407', name: 'رسوم حكوميه', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: true, allowPosting: false },
  { code: '5414', name: 'تامينات', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: true, allowPosting: false },
  { code: '5415', name: 'مصروف صيانه', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: true, allowPosting: false },
  { code: '5449', name: 'اعادة تقييم المخزون', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: true, allowPosting: false },
  { code: '5450', name: 'اهلاك الاصول الثابتة - ادارى', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: true, allowPosting: false },
  { code: '5501', name: 'تسويات العهدة فرع 1', type: 'expenses', nature: 'debit', level: 3, parentCode: '55', isParent: true, allowPosting: false },
  { code: '5502', name: 'تسويات العهدة فرع 2', type: 'expenses', nature: 'debit', level: 3, parentCode: '55', isParent: true, allowPosting: false },
  { code: '5503', name: 'تسويات العهدة فرع 3', type: 'expenses', nature: 'debit', level: 3, parentCode: '55', isParent: true, allowPosting: false },
  { code: '5504', name: 'تسويات العهدة فرع 4', type: 'expenses', nature: 'debit', level: 3, parentCode: '55', isParent: true, allowPosting: false },
  { code: '110101', name: 'نقدية بالصندوق فرع 1', type: 'assets', nature: 'debit', level: 4, parentCode: '1101', isParent: false, allowPosting: true },
  { code: '110102', name: 'نقدية بالصندوق فرع 2', type: 'assets', nature: 'debit', level: 4, parentCode: '1101', isParent: false, allowPosting: true },
  { code: '110103', name: 'نقدية بالصندوق فرع 3', type: 'assets', nature: 'debit', level: 4, parentCode: '1101', isParent: false, allowPosting: true },
  { code: '110104', name: 'نقدية بالصندوق فرع 4', type: 'assets', nature: 'debit', level: 4, parentCode: '1101', isParent: false, allowPosting: true },
  { code: '110151', name: 'صندوق كاشير نقطة بيع فرع 1', type: 'assets', nature: 'debit', level: 4, parentCode: '1101', isParent: false, allowPosting: true },
  { code: '110201', name: 'بنك 1', type: 'assets', nature: 'debit', level: 4, parentCode: '1102', isParent: false, allowPosting: true },
  { code: '110202', name: 'بنك 2', type: 'assets', nature: 'debit', level: 4, parentCode: '1102', isParent: false, allowPosting: true },
  { code: '110203', name: 'بنك 3', type: 'assets', nature: 'debit', level: 4, parentCode: '1102', isParent: false, allowPosting: true },
  { code: '110204', name: 'شيكات تحت التحصيل', type: 'assets', nature: 'debit', level: 4, parentCode: '1102', isParent: false, allowPosting: true },
  { code: '110251', name: 'سداد بنكي – فرع 1 - حساب وسيط', type: 'assets', nature: 'debit', level: 4, parentCode: '1102', isParent: false, allowPosting: true },
  { code: '110252', name: 'سداد بنكي – فرع 2 - حساب وسيط', type: 'assets', nature: 'debit', level: 4, parentCode: '1102', isParent: false, allowPosting: true },
  { code: '110253', name: 'سداد بنكي – فرع 3 - حساب وسيط', type: 'assets', nature: 'debit', level: 4, parentCode: '1102', isParent: false, allowPosting: true },
  { code: '110254', name: 'سداد بنكي – فرع 4 - حساب وسيط', type: 'assets', nature: 'debit', level: 4, parentCode: '1102', isParent: false, allowPosting: true },
  { code: '110301', name: 'العملاء 1', type: 'assets', nature: 'debit', level: 4, parentCode: '1103', isParent: false, allowPosting: true },
  { code: '110302', name: 'العملاء 2', type: 'assets', nature: 'debit', level: 4, parentCode: '1103', isParent: false, allowPosting: true },
  { code: '110401', name: 'مخزون فرع 1', type: 'assets', nature: 'debit', level: 4, parentCode: '1104', isParent: false, allowPosting: true },
  { code: '110402', name: 'مخزون فرع 2', type: 'assets', nature: 'debit', level: 4, parentCode: '1104', isParent: false, allowPosting: true },
  { code: '110403', name: 'مخزون فرع 3', type: 'assets', nature: 'debit', level: 4, parentCode: '1104', isParent: false, allowPosting: true },
  { code: '110404', name: 'مخزون فرع 4', type: 'assets', nature: 'debit', level: 4, parentCode: '1104', isParent: false, allowPosting: true },
  { code: '110601', name: 'ذمم الموظفين', type: 'assets', nature: 'debit', level: 4, parentCode: '1106', isParent: false, allowPosting: true },
  { code: '110701', name: 'عهد الموظفين', type: 'assets', nature: 'debit', level: 4, parentCode: '1107', isParent: false, allowPosting: true },
  { code: '110801', name: 'مدينون متنوعون', type: 'assets', nature: 'debit', level: 4, parentCode: '1108', isParent: false, allowPosting: true },
  { code: '110802', name: 'مستحقات تابي', type: 'assets', nature: 'debit', level: 4, parentCode: '1108', isParent: false, allowPosting: true },
  { code: '110803', name: 'مستحقات تمارا', type: 'assets', nature: 'debit', level: 4, parentCode: '1108', isParent: false, allowPosting: true },
  { code: '110901', name: 'تأمينات لدى الغير', type: 'assets', nature: 'debit', level: 4, parentCode: '1109', isParent: false, allowPosting: true },
  { code: '110902', name: 'رسوم حكومية مقدمة', type: 'assets', nature: 'debit', level: 4, parentCode: '1109', isParent: false, allowPosting: true },
  { code: '110903', name: 'إيجارات مقدمة', type: 'assets', nature: 'debit', level: 4, parentCode: '1109', isParent: false, allowPosting: true },
  { code: '110904', name: 'تأمينات مقدمة', type: 'assets', nature: 'debit', level: 4, parentCode: '1109', isParent: false, allowPosting: true },
  { code: '111001', name: 'المبالغ المستحقة من اطراف ذات علاقة', type: 'assets', nature: 'debit', level: 4, parentCode: '1110', isParent: false, allowPosting: true },
  { code: '111101', name: 'شيكات آجلة', type: 'assets', nature: 'debit', level: 4, parentCode: '1111', isParent: false, allowPosting: true },
  { code: '111102', name: 'كمبيالات', type: 'assets', nature: 'debit', level: 4, parentCode: '1111', isParent: false, allowPosting: true },
  { code: '120101', name: 'الأراضي', type: 'assets', nature: 'debit', level: 4, parentCode: '1201', isParent: false, allowPosting: true },
  { code: '120201', name: 'ديكورات وتجهيزات (التكلفة)', type: 'assets', nature: 'debit', level: 4, parentCode: '1202', isParent: false, allowPosting: true },
  { code: '120202', name: 'مجمع اهلاك ديكورات وتجهيزات', type: 'assets', nature: 'credit', level: 4, parentCode: '1202', isParent: false, allowPosting: true },
  { code: '120301', name: 'السيارات (التكلفة)', type: 'assets', nature: 'debit', level: 4, parentCode: '1203', isParent: false, allowPosting: true },
  { code: '120302', name: 'مجمع إهلاك السيارات', type: 'assets', nature: 'credit', level: 4, parentCode: '1203', isParent: false, allowPosting: true },
  { code: '120401', name: 'الآلات والمعدات (التكلفة)', type: 'assets', nature: 'debit', level: 4, parentCode: '1204', isParent: false, allowPosting: true },
  { code: '120402', name: 'مجمع إهلاك الآلات والمعدات', type: 'assets', nature: 'credit', level: 4, parentCode: '1204', isParent: false, allowPosting: true },
  { code: '120501', name: 'الحاسب الآلي (التكلفة)', type: 'assets', nature: 'debit', level: 4, parentCode: '1205', isParent: false, allowPosting: true },
  { code: '120502', name: 'مجمع إهلاك الحاسب الآلي', type: 'assets', nature: 'credit', level: 4, parentCode: '1205', isParent: false, allowPosting: true },
  { code: '120601', name: 'الأثاث والمفروشات (التكلفة)', type: 'assets', nature: 'debit', level: 4, parentCode: '1206', isParent: false, allowPosting: true },
  { code: '120602', name: 'مجمع إهلاك الأثاث والمفروشات', type: 'assets', nature: 'credit', level: 4, parentCode: '1206', isParent: false, allowPosting: true },
  { code: '120701', name: 'تكييف وتبريد (القيمة)', type: 'assets', nature: 'debit', level: 4, parentCode: '1207', isParent: false, allowPosting: true },
  { code: '120702', name: 'مجمع اهلاك تكييف وتبريد', type: 'assets', nature: 'credit', level: 4, parentCode: '1207', isParent: false, allowPosting: true },
  { code: '120801', name: 'المباني (التكلفة)', type: 'assets', nature: 'debit', level: 4, parentCode: '1208', isParent: false, allowPosting: true },
  { code: '120802', name: 'مجمع إهلاك المباني', type: 'assets', nature: 'credit', level: 4, parentCode: '1208', isParent: false, allowPosting: true },
  { code: '125001', name: 'أصول غير ملموسة (القيمة)', type: 'assets', nature: 'debit', level: 4, parentCode: '1250', isParent: false, allowPosting: true },
  { code: '125002', name: 'مجمع اهلاك أصول غير ملموسة', type: 'assets', nature: 'credit', level: 4, parentCode: '1250', isParent: false, allowPosting: true },
  { code: '130101', name: 'مشروعات تحت التنفيذ', type: 'assets', nature: 'debit', level: 4, parentCode: '1301', isParent: false, allowPosting: true },
  { code: '130201', name: 'نفقات إيرادية مؤجلة', type: 'assets', nature: 'debit', level: 4, parentCode: '1302', isParent: false, allowPosting: true },
  { code: '130301', name: 'استثمارات طويلة الأجل', type: 'assets', nature: 'debit', level: 4, parentCode: '1303', isParent: false, allowPosting: true },
  { code: '210101', name: 'الموردين 1', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2101', isParent: false, allowPosting: true },
  { code: '210102', name: 'الموردين 2', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2101', isParent: false, allowPosting: true },
  { code: '210103', name: 'الموردين 3', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2101', isParent: false, allowPosting: true },
  { code: '210104', name: 'الموردين 4', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2101', isParent: false, allowPosting: true },
  { code: '210201', name: 'شيكات آجلة الدفع', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2102', isParent: false, allowPosting: true },
  { code: '210202', name: 'كمبيالات دفع', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2102', isParent: false, allowPosting: true },
  { code: '210401', name: 'كهرباء مستحقة', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2104', isParent: false, allowPosting: true },
  { code: '210402', name: 'اتعاب مهنية مستحقة', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2104', isParent: false, allowPosting: true },
  { code: '210403', name: 'هاتف وبريد مستحق', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2104', isParent: false, allowPosting: true },
  { code: '210404', name: 'ايجارات مستحقة', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2104', isParent: false, allowPosting: true },
  { code: '210405', name: 'اجور ورواتب مستحقة', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2104', isParent: false, allowPosting: true },
  { code: '210406', name: 'بدل تذاكر مستحق', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2104', isParent: false, allowPosting: true },
  { code: '210407', name: 'بدل اجازة مستحق', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2104', isParent: false, allowPosting: true },
  { code: '210501', name: 'مخرجات ضريبة القيمة المضافة(المبيعات)', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2105', isParent: false, allowPosting: true },
  { code: '210502', name: 'مدخلات ضريبة القيمة المضافة (المشتريات)', type: 'liabilities', nature: 'debit', level: 4, parentCode: '2105', isParent: false, allowPosting: true },
  { code: '210503', name: 'ضريبة القيمة المضافة المدخلات (المصروفات)', type: 'liabilities', nature: 'debit', level: 4, parentCode: '2105', isParent: false, allowPosting: true },
  { code: '210504', name: 'ضريبة القيمة المضافة السداد', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2105', isParent: false, allowPosting: true },
  { code: '210701', name: 'دائنون متنوعون', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2107', isParent: false, allowPosting: true },
  { code: '210801', name: 'المبالغ المستحقة لاطراف ذات علاقة', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2108', isParent: false, allowPosting: true },
  { code: '220101', name: 'قرض بنك 1', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2201', isParent: false, allowPosting: true },
  { code: '220102', name: 'قرض بنك 2', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2201', isParent: false, allowPosting: true },
  { code: '220401', name: 'مخصص الزكاة', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2204', isParent: false, allowPosting: true },
  { code: '220402', name: 'مخصص نهاية الخدمة', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2204', isParent: false, allowPosting: true },
  { code: '220403', name: 'مخصص قضايا ونزاعات', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2204', isParent: false, allowPosting: true },
  { code: '220404', name: 'مخصص ديون مشكوك في تحصيلها', type: 'liabilities', nature: 'credit', level: 4, parentCode: '2204', isParent: false, allowPosting: true },
  { code: '310001', name: 'رأس المال', type: 'equity', nature: 'credit', level: 3, parentCode: '31', isParent: false, allowPosting: true },
  { code: '320101', name: 'جاري الشريك 1', type: 'equity', nature: 'credit', level: 3, parentCode: '32', isParent: false, allowPosting: true },
  { code: '320102', name: 'جاري الشريك 2', type: 'equity', nature: 'credit', level: 3, parentCode: '32', isParent: false, allowPosting: true },
  { code: '330001', name: 'احتياطي نظامي', type: 'equity', nature: 'credit', level: 3, parentCode: '33', isParent: false, allowPosting: true },
  { code: '330002', name: 'احتياطي عام', type: 'equity', nature: 'credit', level: 3, parentCode: '33', isParent: false, allowPosting: true },
  { code: '330003', name: 'ارباح وخسائر العام الحالي', type: 'equity', nature: 'credit', level: 3, parentCode: '33', isParent: false, allowPosting: true },
  { code: '340001', name: 'ارباح وخسائر العام الحالي', type: 'equity', nature: 'credit', level: 3, parentCode: '34', isParent: false, allowPosting: true },
  { code: '340002', name: 'ارباح وخسائر سنوات سابقة', type: 'equity', nature: 'credit', level: 3, parentCode: '34', isParent: false, allowPosting: true },
  { code: '410101', name: 'اجمالى المبيعات فرع1', type: 'revenue', nature: 'credit', level: 4, parentCode: '4101', isParent: false, allowPosting: true },
  { code: '410102', name: 'اجمالى المبيعات فرع2', type: 'revenue', nature: 'credit', level: 4, parentCode: '4101', isParent: false, allowPosting: true },
  { code: '410103', name: 'اجمالى المبيعات فرع3', type: 'revenue', nature: 'credit', level: 4, parentCode: '4101', isParent: false, allowPosting: true },
  { code: '410104', name: 'اجمالى المبيعات فرع4', type: 'revenue', nature: 'credit', level: 4, parentCode: '4101', isParent: false, allowPosting: true },
  { code: '410201', name: 'مردود المبيعات فرع 1', type: 'revenue', nature: 'debit', level: 4, parentCode: '4102', isParent: false, allowPosting: true },
  { code: '410202', name: 'مردود المبيعات فرع 2', type: 'revenue', nature: 'debit', level: 4, parentCode: '4102', isParent: false, allowPosting: true },
  { code: '410203', name: 'مردود المبيعات فرع 3', type: 'revenue', nature: 'debit', level: 4, parentCode: '4102', isParent: false, allowPosting: true },
  { code: '410204', name: 'مردود المبيعات فرع 4', type: 'revenue', nature: 'debit', level: 4, parentCode: '4102', isParent: false, allowPosting: true },
  { code: '410301', name: 'خصم مسموح به فرع 1', type: 'revenue', nature: 'debit', level: 4, parentCode: '4103', isParent: false, allowPosting: true },
  { code: '410302', name: 'خصم مسموح به فرع 2', type: 'revenue', nature: 'debit', level: 4, parentCode: '4103', isParent: false, allowPosting: true },
  { code: '410303', name: 'خصم مسموح به فرع 3', type: 'revenue', nature: 'debit', level: 4, parentCode: '4103', isParent: false, allowPosting: true },
  { code: '410304', name: 'خصم مسموح به فرع 4', type: 'revenue', nature: 'debit', level: 4, parentCode: '4103', isParent: false, allowPosting: true },
  { code: '420001', name: 'ايرادات خدمات تركيب', type: 'revenue', nature: 'credit', level: 3, parentCode: '42', isParent: false, allowPosting: true },
  { code: '420002', name: 'ايرادات خدمات نقل', type: 'revenue', nature: 'credit', level: 3, parentCode: '42', isParent: false, allowPosting: true },
  { code: '420003', name: 'ايرادات صيانة', type: 'revenue', nature: 'credit', level: 3, parentCode: '42', isParent: false, allowPosting: true },
  { code: '420004', name: 'ايرادات عقود', type: 'revenue', nature: 'credit', level: 3, parentCode: '42', isParent: false, allowPosting: true },
  { code: '430001', name: 'ارباح و خسائر بيع أصول', type: 'revenue', nature: 'credit', level: 3, parentCode: '43', isParent: false, allowPosting: true },
  { code: '430002', name: 'ايراد - خصومات مكتسبة ع المشتريات', type: 'revenue', nature: 'credit', level: 3, parentCode: '43', isParent: false, allowPosting: true },
  { code: '430003', name: 'ايرادات استثمارات', type: 'revenue', nature: 'credit', level: 3, parentCode: '43', isParent: false, allowPosting: true },
  { code: '430004', name: 'ايرادات متنوعة', type: 'revenue', nature: 'credit', level: 3, parentCode: '43', isParent: false, allowPosting: true },
  { code: '430005', name: 'ارباح فروقات اسعار الصرف', type: 'revenue', nature: 'credit', level: 3, parentCode: '43', isParent: false, allowPosting: true },
  { code: '510101', name: 'اجمالى المشتريات فرع 1', type: 'expenses', nature: 'debit', level: 4, parentCode: '5101', isParent: false, allowPosting: true },
  { code: '510102', name: 'اجمالى المشتريات فرع 2', type: 'expenses', nature: 'debit', level: 4, parentCode: '5101', isParent: false, allowPosting: true },
  { code: '510103', name: 'اجمالى المشتريات فرع 3', type: 'expenses', nature: 'debit', level: 4, parentCode: '5101', isParent: false, allowPosting: true },
  { code: '510104', name: 'اجمالى المشتريات فرع 4', type: 'expenses', nature: 'debit', level: 4, parentCode: '5101', isParent: false, allowPosting: true },
  { code: '510201', name: 'مردودات المشتريات فرع1', type: 'expenses', nature: 'credit', level: 4, parentCode: '5102', isParent: false, allowPosting: true },
  { code: '510202', name: 'مردودات المشتريات فرع2', type: 'expenses', nature: 'credit', level: 4, parentCode: '5102', isParent: false, allowPosting: true },
  { code: '510203', name: 'مردودات المشتريات فرع3', type: 'expenses', nature: 'credit', level: 4, parentCode: '5102', isParent: false, allowPosting: true },
  { code: '510204', name: 'مردودات المشتريات فرع4', type: 'expenses', nature: 'credit', level: 4, parentCode: '5102', isParent: false, allowPosting: true },
  { code: '510301', name: 'خصم مكتسب فرع 1', type: 'expenses', nature: 'credit', level: 4, parentCode: '5103', isParent: false, allowPosting: true },
  { code: '510302', name: 'خصم مكتسب فرع 2', type: 'expenses', nature: 'credit', level: 4, parentCode: '5103', isParent: false, allowPosting: true },
  { code: '510303', name: 'خصم مكتسب فرع 3', type: 'expenses', nature: 'credit', level: 4, parentCode: '5103', isParent: false, allowPosting: true },
  { code: '510304', name: 'خصم مكتسب فرع 4', type: 'expenses', nature: 'credit', level: 4, parentCode: '5103', isParent: false, allowPosting: true },
  { code: '521001', name: 'تكلفة المبيعات فرع 1', type: 'expenses', nature: 'debit', level: 4, parentCode: '521', isParent: false, allowPosting: true },
  { code: '521002', name: 'تكلفة المبيعات فرع 2', type: 'expenses', nature: 'debit', level: 4, parentCode: '521', isParent: false, allowPosting: true },
  { code: '521003', name: 'تكلفة المبيعات فرع 3', type: 'expenses', nature: 'debit', level: 4, parentCode: '521', isParent: false, allowPosting: true },
  { code: '521004', name: 'تكلفة المبيعات فرع 4', type: 'expenses', nature: 'debit', level: 4, parentCode: '521', isParent: false, allowPosting: true },
  { code: '522101', name: 'اجور ورواتب تشغيلية', type: 'expenses', nature: 'debit', level: 5, parentCode: '5221', isParent: false, allowPosting: true },
  { code: '522102', name: 'بدل سكن تشغيلى', type: 'expenses', nature: 'debit', level: 5, parentCode: '5221', isParent: false, allowPosting: true },
  { code: '522103', name: 'بدل اجازه تشغيلى', type: 'expenses', nature: 'debit', level: 5, parentCode: '5221', isParent: false, allowPosting: true },
  { code: '522104', name: 'مصروف سفروانتقالات تشغيلى', type: 'expenses', nature: 'debit', level: 5, parentCode: '5221', isParent: false, allowPosting: true },
  { code: '522105', name: 'مصروف بدل مكافاة نهاية الخدمه تشغيلى', type: 'expenses', nature: 'debit', level: 5, parentCode: '5221', isParent: false, allowPosting: true },
  { code: '522201', name: 'صيانة تشغيلى - سيارة 1', type: 'expenses', nature: 'debit', level: 5, parentCode: '5222', isParent: false, allowPosting: true },
  { code: '522202', name: 'صيانة تشغيلى - سيارة 2', type: 'expenses', nature: 'debit', level: 5, parentCode: '5222', isParent: false, allowPosting: true },
  { code: '522301', name: 'وقود ومحروقات تشغيلى - سيارة 1', type: 'expenses', nature: 'debit', level: 5, parentCode: '5223', isParent: false, allowPosting: true },
  { code: '522302', name: 'وقود ومحروقات تشغيلى - سيارة 2', type: 'expenses', nature: 'debit', level: 5, parentCode: '5223', isParent: false, allowPosting: true },
  { code: '522401', name: 'بنشر وكفرات تشغيلى - سيارة 1', type: 'expenses', nature: 'debit', level: 5, parentCode: '5224', isParent: false, allowPosting: true },
  { code: '522402', name: 'بنشر وكفرات تشغيلى - سيارة 2', type: 'expenses', nature: 'debit', level: 5, parentCode: '5224', isParent: false, allowPosting: true },
  { code: '522501', name: 'زيوت وشحوم تشغيلى - سيارة 1', type: 'expenses', nature: 'debit', level: 5, parentCode: '5225', isParent: false, allowPosting: true },
  { code: '522502', name: 'زيوت وشحوم تشغيلى - سيارة 2', type: 'expenses', nature: 'debit', level: 5, parentCode: '5225', isParent: false, allowPosting: true },
  { code: '522601', name: 'مصروف ايجارات تشغيلى', type: 'expenses', nature: 'debit', level: 5, parentCode: '5226', isParent: false, allowPosting: true },
  { code: '522602', name: 'مصروف صيانة واصلاحات تشغيلى', type: 'expenses', nature: 'debit', level: 5, parentCode: '5226', isParent: false, allowPosting: true },
  { code: '522701', name: 'اهلاك ممتلكات الات ومعدات - تشغيلى', type: 'expenses', nature: 'debit', level: 5, parentCode: '5227', isParent: false, allowPosting: true },
  { code: '522702', name: 'اهلاك اصول مستأجرة - تشغيلى', type: 'expenses', nature: 'debit', level: 5, parentCode: '5227', isParent: false, allowPosting: true },
  { code: '530101', name: 'اجور ورواتب بيعيه', type: 'expenses', nature: 'debit', level: 4, parentCode: '5301', isParent: false, allowPosting: true },
  { code: '530103', name: 'بدل سكن تسويقى', type: 'expenses', nature: 'debit', level: 4, parentCode: '5301', isParent: false, allowPosting: true },
  { code: '530104', name: 'بدل اجازه تسويقى', type: 'expenses', nature: 'debit', level: 4, parentCode: '5301', isParent: false, allowPosting: true },
  { code: '530105', name: 'مصروف سفروانتقالات تسويقى', type: 'expenses', nature: 'debit', level: 4, parentCode: '5301', isParent: false, allowPosting: true },
  { code: '530106', name: 'مصروف بدل مكافاة نهاية الخدمه تسويقى', type: 'expenses', nature: 'debit', level: 4, parentCode: '5301', isParent: false, allowPosting: true },
  { code: '530107', name: 'نسب وعمولات بيعيه - اساسية', type: 'expenses', nature: 'debit', level: 4, parentCode: '5301', isParent: false, allowPosting: true },
  { code: '530108', name: 'نسب وعمولات بيعيه - تحفيزية', type: 'expenses', nature: 'debit', level: 4, parentCode: '5301', isParent: false, allowPosting: true },
  { code: '530109', name: 'مكافات بيعية وتسويقية', type: 'expenses', nature: 'debit', level: 4, parentCode: '5301', isParent: false, allowPosting: true },
  { code: '530200', name: 'مصروف ايجارات بيعيه', type: 'expenses', nature: 'debit', level: 3, parentCode: '53', isParent: false, allowPosting: true },
  { code: '530300', name: 'هدايا تشجعيه', type: 'expenses', nature: 'debit', level: 3, parentCode: '53', isParent: false, allowPosting: true },
  { code: '530401', name: 'مصروف صيانة تسويقى - سيارة 1', type: 'expenses', nature: 'debit', level: 4, parentCode: '5304', isParent: false, allowPosting: true },
  { code: '530402', name: 'مصروف صيانة تسويقى - سيارة 2', type: 'expenses', nature: 'debit', level: 4, parentCode: '5304', isParent: false, allowPosting: true },
  { code: '530501', name: 'مصروف وقود ومحروقات تسويقى - سيارة 1', type: 'expenses', nature: 'debit', level: 4, parentCode: '5305', isParent: false, allowPosting: true },
  { code: '530502', name: 'مصروف وقود ومحروقات تسويقى - سيارة 2', type: 'expenses', nature: 'debit', level: 4, parentCode: '5305', isParent: false, allowPosting: true },
  { code: '530601', name: 'مصروف بنشر وكفرات تسويقى- سيارة 1', type: 'expenses', nature: 'debit', level: 4, parentCode: '5306', isParent: false, allowPosting: true },
  { code: '530602', name: 'مصروف بنشر وكفرات تسويقى -سيارة 2', type: 'expenses', nature: 'debit', level: 4, parentCode: '5306', isParent: false, allowPosting: true },
  { code: '530701', name: 'مصروف زيوت وشحوم تسويقى -سيارة 1', type: 'expenses', nature: 'debit', level: 4, parentCode: '5307', isParent: false, allowPosting: true },
  { code: '530702', name: 'مصروف زيوت وشحوم تسويقى -سيارة 2', type: 'expenses', nature: 'debit', level: 4, parentCode: '5307', isParent: false, allowPosting: true },
  { code: '530800', name: 'مصروف خصم مسموح به', type: 'expenses', nature: 'debit', level: 3, parentCode: '53', isParent: false, allowPosting: true },
  { code: '530900', name: 'مصروف نظافة', type: 'expenses', nature: 'debit', level: 3, parentCode: '53', isParent: false, allowPosting: true },
  { code: '531000', name: 'مصروف تعويضات', type: 'expenses', nature: 'debit', level: 3, parentCode: '53', isParent: false, allowPosting: true },
  { code: '531201', name: 'مصروف دعاية واعلان', type: 'expenses', nature: 'debit', level: 4, parentCode: '5312', isParent: false, allowPosting: true },
  { code: '531202', name: 'مصروف عينات', type: 'expenses', nature: 'debit', level: 4, parentCode: '5312', isParent: false, allowPosting: true },
  { code: '531203', name: 'مصروف تجديد لوحات ديكورية', type: 'expenses', nature: 'debit', level: 4, parentCode: '5312', isParent: false, allowPosting: true },
  { code: '531204', name: 'مصروف ادوات تدريب', type: 'expenses', nature: 'debit', level: 4, parentCode: '5312', isParent: false, allowPosting: true },
  { code: '531401', name: 'مصروف نقل و تحميل بين الفروع', type: 'expenses', nature: 'debit', level: 4, parentCode: '5314', isParent: false, allowPosting: true },
  { code: '531402', name: 'مصروف تنزيل طلبيات من المورد', type: 'expenses', nature: 'debit', level: 4, parentCode: '5314', isParent: false, allowPosting: true },
  { code: '531403', name: 'مصروف توصيل طلبيات لعميل', type: 'expenses', nature: 'debit', level: 4, parentCode: '5314', isParent: false, allowPosting: true },
  { code: '535001', name: 'اهلاك ممتلكات الات ومعدات - تسويقى', type: 'expenses', nature: 'debit', level: 4, parentCode: '5350', isParent: false, allowPosting: true },
  { code: '535002', name: 'اهلاك اصول مستأجرة - تسويقى', type: 'expenses', nature: 'debit', level: 4, parentCode: '5350', isParent: false, allowPosting: true },
  { code: '540101', name: 'اجور ورواتب ادارية', type: 'expenses', nature: 'debit', level: 4, parentCode: '5401', isParent: false, allowPosting: true },
  { code: '540102', name: 'مكافات عمومية وادارية', type: 'expenses', nature: 'debit', level: 4, parentCode: '5401', isParent: false, allowPosting: true },
  { code: '540103', name: 'مصروف سفروانتقالات ادارى', type: 'expenses', nature: 'debit', level: 4, parentCode: '5401', isParent: false, allowPosting: true },
  { code: '540104', name: 'بدل اجازة ادارى', type: 'expenses', nature: 'debit', level: 4, parentCode: '5401', isParent: false, allowPosting: true },
  { code: '540105', name: 'مصروف بدل سكن ادارى', type: 'expenses', nature: 'debit', level: 4, parentCode: '5401', isParent: false, allowPosting: true },
  { code: '540106', name: 'مصروف بدل مكافاة نهاية الخدمه ادارى', type: 'expenses', nature: 'debit', level: 4, parentCode: '5401', isParent: false, allowPosting: true },
  { code: '540107', name: 'نسب وعمولات اداريه', type: 'expenses', nature: 'debit', level: 4, parentCode: '5401', isParent: false, allowPosting: true },
  { code: '540200', name: 'مصروف استهلاك كهرباء', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: false, allowPosting: true },
  { code: '540300', name: 'مصروف استهلاك المياه', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: false, allowPosting: true },
  { code: '540400', name: 'مصروف هاتف وانترنت', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: false, allowPosting: true },
  { code: '540500', name: 'مصروف بوفيه وضيافه', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: false, allowPosting: true },
  { code: '540601', name: 'مصروف تقادم فى المخزون', type: 'expenses', nature: 'debit', level: 4, parentCode: '5406', isParent: false, allowPosting: true },
  { code: '540602', name: 'مصروف تلف فى المخزون', type: 'expenses', nature: 'debit', level: 4, parentCode: '5406', isParent: false, allowPosting: true },
  { code: '540701', name: 'مصروف الاقامات وهوية مقيم', type: 'expenses', nature: 'debit', level: 4, parentCode: '5407', isParent: false, allowPosting: true },
  { code: '540702', name: 'مصروف رسوم تصديقات', type: 'expenses', nature: 'debit', level: 4, parentCode: '5407', isParent: false, allowPosting: true },
  { code: '540703', name: 'رسوم رخص البلدية والسجلات التجارية والدفاع المدنى', type: 'expenses', nature: 'debit', level: 4, parentCode: '5407', isParent: false, allowPosting: true },
  { code: '540704', name: 'مصروف رسوم ومخالفات مروريه', type: 'expenses', nature: 'debit', level: 4, parentCode: '5407', isParent: false, allowPosting: true },
  { code: '540705', name: 'رسوم مخالفات وغرامات حكومية', type: 'expenses', nature: 'debit', level: 4, parentCode: '5407', isParent: false, allowPosting: true },
  { code: '540706', name: 'رسوم تاشيرات الاستقدام', type: 'expenses', nature: 'debit', level: 4, parentCode: '5407', isParent: false, allowPosting: true },
  { code: '540707', name: 'رسوم تاشيرات الخروج والعوده', type: 'expenses', nature: 'debit', level: 4, parentCode: '5407', isParent: false, allowPosting: true },
  { code: '540708', name: 'رسوم تسجيل وتجديد وتوثيق خدمات', type: 'expenses', nature: 'debit', level: 4, parentCode: '5407', isParent: false, allowPosting: true },
  { code: '540800', name: 'مصروف علاج عاملين', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: false, allowPosting: true },
  { code: '540900', name: 'مصروف عمولات بنكيه', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: false, allowPosting: true },
  { code: '541000', name: 'مصروف قرطاسية و مطبوعات وادوات مكتبية', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: false, allowPosting: true },
  { code: '541100', name: 'مصروف اتعاب مهنيه', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: false, allowPosting: true },
  { code: '541401', name: 'كشف وفحص وتامين طبى', type: 'expenses', nature: 'debit', level: 4, parentCode: '5414', isParent: false, allowPosting: true },
  { code: '541402', name: 'مصروف تامينات اجتماعيه', type: 'expenses', nature: 'debit', level: 4, parentCode: '5414', isParent: false, allowPosting: true },
  { code: '541403', name: 'مصروف تامينات سيارات', type: 'expenses', nature: 'debit', level: 4, parentCode: '5414', isParent: false, allowPosting: true },
  { code: '541501', name: 'مصروف صيانة كهرباء', type: 'expenses', nature: 'debit', level: 4, parentCode: '5415', isParent: false, allowPosting: true },
  { code: '541502', name: 'مصروف صيانة سباكه', type: 'expenses', nature: 'debit', level: 4, parentCode: '5415', isParent: false, allowPosting: true },
  { code: '541503', name: 'مصروف صيانة مكيفات', type: 'expenses', nature: 'debit', level: 4, parentCode: '5415', isParent: false, allowPosting: true },
  { code: '541504', name: 'مصروف صيانة الابواب', type: 'expenses', nature: 'debit', level: 4, parentCode: '5415', isParent: false, allowPosting: true },
  { code: '541505', name: 'مصروف صيانة كمبيوتر وطابعات وقطع برمجيات', type: 'expenses', nature: 'debit', level: 4, parentCode: '5415', isParent: false, allowPosting: true },
  { code: '541506', name: 'مصروف صيانة هاتف ونت', type: 'expenses', nature: 'debit', level: 4, parentCode: '5415', isParent: false, allowPosting: true },
  { code: '541507', name: 'مصروف صيانة طفايات الحريق و ادوات السلامه', type: 'expenses', nature: 'debit', level: 4, parentCode: '5415', isParent: false, allowPosting: true },
  { code: '541508', name: 'مصروف صيانة اخرى', type: 'expenses', nature: 'debit', level: 4, parentCode: '5415', isParent: false, allowPosting: true },
  { code: '541600', name: 'رسوم بريد', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: false, allowPosting: true },
  { code: '541700', name: 'مصروف ايجار ادارى', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: false, allowPosting: true },
  { code: '541800', name: 'تكاليف تمويلية', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: false, allowPosting: true },
  { code: '541900', name: 'مصروف خسائر فروقات عملة', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: false, allowPosting: true },
  { code: '542000', name: 'مصروف ضريبة الدخل', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: false, allowPosting: true },
  { code: '542100', name: 'مصروف ديون معدومة', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: false, allowPosting: true },
  { code: '542200', name: 'مصروف الزكاة', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: false, allowPosting: true },
  { code: '542300', name: 'مصروف ضريبة مستقطعة', type: 'expenses', nature: 'debit', level: 3, parentCode: '54', isParent: false, allowPosting: true },
  { code: '544901', name: 'اعادة تقييم المخزون - فرع 1', type: 'expenses', nature: 'debit', level: 4, parentCode: '5449', isParent: false, allowPosting: true },
  { code: '544902', name: 'اعادة تقييم المخزون - فرع 2', type: 'expenses', nature: 'debit', level: 4, parentCode: '5449', isParent: false, allowPosting: true },
  { code: '544903', name: 'اعادة تقييم المخزون - فرع 3', type: 'expenses', nature: 'debit', level: 4, parentCode: '5449', isParent: false, allowPosting: true },
  { code: '544904', name: 'اعادة تقييم المخزون - فرع 4', type: 'expenses', nature: 'debit', level: 4, parentCode: '5449', isParent: false, allowPosting: true },
  { code: '545001', name: 'اهلاك ممتلكات الات ومعدات - ادارية', type: 'expenses', nature: 'debit', level: 4, parentCode: '5450', isParent: false, allowPosting: true },
  { code: '545002', name: 'اهلاك اصول مستاجرة - ادارية', type: 'expenses', nature: 'debit', level: 4, parentCode: '5450', isParent: false, allowPosting: true },
  { code: '550101', name: 'عجز صندوق فرع 1', type: 'expenses', nature: 'debit', level: 4, parentCode: '5501', isParent: false, allowPosting: true },
  { code: '550102', name: 'فائض صندوق فرع 1', type: 'expenses', nature: 'credit', level: 4, parentCode: '5501', isParent: false, allowPosting: true },
  { code: '550201', name: 'عجز صندوق فرع 2', type: 'expenses', nature: 'debit', level: 4, parentCode: '5502', isParent: false, allowPosting: true },
  { code: '550202', name: 'فائض صندوق فرع 2', type: 'expenses', nature: 'credit', level: 4, parentCode: '5502', isParent: false, allowPosting: true },
  { code: '550301', name: 'عجز صندوق فرع 3', type: 'expenses', nature: 'debit', level: 4, parentCode: '5503', isParent: false, allowPosting: true },
  { code: '550302', name: 'فائض صندوق فرع 3', type: 'expenses', nature: 'credit', level: 4, parentCode: '5503', isParent: false, allowPosting: true },
  { code: '550401', name: 'عجز صندوق فرع 4', type: 'expenses', nature: 'debit', level: 4, parentCode: '5504', isParent: false, allowPosting: true },
  { code: '550402', name: 'فائض صندوق فرع4', type: 'expenses', nature: 'credit', level: 4, parentCode: '5504', isParent: false, allowPosting: true },
];
