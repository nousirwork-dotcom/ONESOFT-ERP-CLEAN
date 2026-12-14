import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { chartOfAccounts, organizations } from '../src/schema';
import { BASE_CHART } from '../src/base-chart';
import { eq } from 'drizzle-orm';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool);

const accounts = BASE_CHART.map((account) => ({ ...account, allowPosting: !account.isParent }));

// ─── تنفيذ السيد ───────────────────────────────────────────────────────────
async function seed() {
  // جلب كل المنظمات
  const orgs = await db.select({ id: organizations.id, name: organizations.name }).from(organizations);
  console.log(`المنظمات الموجودة: ${orgs.map(o => `${o.id} (${o.name})`).join(', ')}`);

  for (const org of orgs) {
    console.log(`\n═══ بدء seeding للمنظمة: ${org.name} (id=${org.id}) ═══`);

    // حذف الحسابات الموجودة لهذه المنظمة
    await db.delete(chartOfAccounts).where(eq(chartOfAccounts.orgId, org.id));
    console.log(`  ✓ تم حذف الحسابات القديمة`);

    // خريطة code → id للمراجع
    const codeToId = new Map<string, number>();

    let inserted = 0;
    for (const acc of accounts) {
      const parentId = acc.parentCode ? codeToId.get(acc.parentCode) : undefined;

      const insertData: Record<string, unknown> = {
        orgId:        org.id,
        code:         acc.code,
        name:         acc.name,
        accountType:  acc.type,
        nature:       acc.nature,
        level:        acc.level,
        isParent:     acc.isParent,
        allowPosting: acc.allowPosting,
        isActive:     true,
        costCenterType: 'not_allowed',
      };
      if (parentId !== undefined) insertData.parentId = parentId;

      const [row] = await db.insert(chartOfAccounts).values(insertData as any).returning({ id: chartOfAccounts.id });
      codeToId.set(acc.code, row.id);
      inserted++;
    }

    console.log(`  ✓ تم إدراج ${inserted} حساب بنجاح`);
  }

  console.log('\n✅ اكتمل seeding شجرة الحسابات لجميع المنظمات');
  await pool.end();
}

seed().catch(e => { console.error('❌ خطأ:', e.message); pool.end(); process.exit(1); });
