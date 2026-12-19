/**
 * Opens one of the other databases for work, as startup does for each: checks its tables, brings it up to date
 * (in development; in production that is the installer's or the database manager's), makes sure it has its first
 * admin and its setup, repairs its sequences, then marks it ready. Fails with the reason; the database stays closed.
 */
import { ENV } from '../env.js';
import { runInDatabase, poolOf } from '../db.js';
import { checkSchema } from '../check-schema.js';
import { markDatabase } from './databases.js';
import { synchronizePrimaryKeySequences } from '../../../installer/core/database/SequenceCompatibilityRepair.js';

export async function openDatabase(key: string, options: { migrate?: boolean } = {}) {
  await runInDatabase(key, async () => {
    const pool = poolOf(key);
    let ok = await checkSchema(pool);
    if (!ok && (options.migrate ?? ENV.nodeEnv !== 'production')) {
      const { autoMigrate } = await import('../auto-migrate.js');
      const migrated = await autoMigrate(pool);
      if (!migrated.ok) throw new Error(migrated.error ?? 'فشل ترحيل قاعدة البيانات');
      ok = await checkSchema(pool);
    }
    if (!ok) throw new Error('مخطط القاعدة غير مكتمل؛ يلزم تشغيل الترقية');
    const { ensureDefaultAdmin } = await import('../bootstrap.js');
    await ensureDefaultAdmin();
    const { runFoundationUpdateForAllOrgs } = await import('../foundation-update.js');
    if (!(await runFoundationUpdateForAllOrgs()).ok) throw new Error('لم يكتمل تأسيس القاعدة');
    const client = await pool.connect();
    try { await synchronizePrimaryKeySequences(client, () => {}); } finally { client.release(); }
    const { rebalanceSavedSalesRows } = await import('../services/halalaRepair.js');
    await rebalanceSavedSalesRows().catch((error) => console.error(`[halala:${key}]`, error));
  });
  markDatabase(key, true);
}
