/**
 * backup.ts — نسخ احتياطي واستعادة
 * يدعم: PostgreSQL dump | نسخ احتياطي من قاعدة البيانات + السجلات
 */
import { z } from 'zod';
import { router, protectedProcedure } from '../trpc.js';
import { logger } from '../logger.js';
import fs   from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { browseFolders, chosenBackupDir, defaultBackupDir, setBackupDir, backupDir as serviceBackupDir, backupSettings, listBackups as serviceList, nextBackupAt, recoverFrom, restartSoon, runBackup, saveBackupSettings } from '../services/backups.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT      = path.resolve(__dirname, '..', '..', '..');

function formatSize(bytes: number): string {
  if (bytes < 1024)       return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ── Router ────────────────────────────────────────────────────────────────────
export const backupRouter = router({

  list: protectedProcedure.query(async ({ ctx }) => {
    if (ctx.user?.role !== 'superadmin' && ctx.user?.role !== 'admin') throw new Error('غير مصرح');
    return serviceList().map((b) => ({ name: b.name, path: '', size: b.size, sizeStr: formatSize(b.size), mtime: b.mtime, type: 'sql', auto: b.auto }));
  }),

  getDir: protectedProcedure.query(async ({ ctx }) => {
    if (ctx.user?.role !== 'superadmin' && ctx.user?.role !== 'admin') throw new Error('غير مصرح');
    return { dir: serviceBackupDir() };
  }),

  /** «نسخ الآن»: a checked, compressed backup (and a copy in the second folder, if set). */
  create: protectedProcedure
    .input(z.object({ label: z.string().optional() }))
    .mutation(async ({ ctx }) => {
      if (ctx.user?.role !== 'superadmin' && ctx.user?.role !== 'admin') throw new Error('غير مصرح');
      const result = await runBackup('manual', ctx.user.id);
      if (!result.ok && !result.name) throw new Error(`فشل إنشاء النسخة الاحتياطية: ${result.error}`);
      return { ok: result.ok, name: result.name, size: result.size ?? 0, sizeStr: formatSize(result.size ?? 0), warning: result.error ?? null };
    }),

  /**
   * «استعادة البيانات بمساعدة نسخة احتياطية سليمة»: the backup into a new
   * database, checked, which the server uses from its restart. The database in
   * use is kept as it was.
   */
  restore: protectedProcedure
    .input(z.object({ name: z.string() }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user?.role !== 'superadmin' && ctx.user?.role !== 'admin') throw new Error('يتطلب صلاحية مدير النظام');
      logger.warn('backup', `recovery requested from ${input.name} by user ${ctx.user.id}`);
      const result = await recoverFrom(input.name, ctx.user.id);
      restartSoon();
      return { ok: true, database: result.database };
    }),

  /** The automatic backup's settings, when it next runs, and the last backups' outcomes. */
  settings: protectedProcedure.query(async ({ ctx }) => {
    if (ctx.user?.role !== 'superadmin' && ctx.user?.role !== 'admin') throw new Error('غير مصرح');
    const settings = await backupSettings();
    const next = await nextBackupAt(settings);
    const runs = ((await db.execute(sql`
      SELECT id, kind, started_at, finished_at, file_name, size_bytes, verified, copied, ok, error FROM backup_runs ORDER BY started_at DESC LIMIT 20`)) as unknown as { rows: Array<Record<string, unknown>> }).rows;
    const [last] = ((await db.execute(sql`SELECT max(started_at) AS at FROM backup_runs WHERE ok AND kind <> 'recover'`)) as unknown as { rows: Array<Record<string, unknown>> }).rows;
    return {
      settings, nextAt: next ? next.toISOString() : null, dir: serviceBackupDir(), chosenDir: chosenBackupDir(), defaultDir: defaultBackupDir(),
      lastSuccessAt: last?.at ? new Date(String(last.at)).toISOString() : null,
      runs: runs.map((r) => ({ id: Number(r.id), kind: String(r.kind), startedAt: new Date(String(r.started_at)).toISOString(), fileName: r.file_name ? String(r.file_name) : null,
        size: r.size_bytes == null ? null : Number(r.size_bytes), verified: r.verified === true, copied: r.copied === true, ok: r.ok === true, error: r.error ? String(r.error) : null })),
    };
  }),

  saveSettings: protectedProcedure
    .input(z.object({
      enabled: z.boolean(), mode: z.enum(['daily', 'hours', 'weekly', 'monthly']),
      weekday: z.number().int().min(0).max(6).default(5), monthDay: z.number().int().min(1).max(31).default(1), dailyTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'وقت غير صحيح'),
      everyHours: z.number().int().min(1).max(24), keepCount: z.number().int().min(1).max(365),
      secondDir: z.string().trim().max(500).nullable(),
      mainDir: z.string().trim().max(500).nullable().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user?.role !== 'superadmin' && ctx.user?.role !== 'admin') throw new Error('غير مصرح');
      const { mainDir, ...settings } = input;
      if (mainDir !== undefined) {
        try { setBackupDir(mainDir); }
        catch (error) { throw new Error(`تعذّر استخدام مجلد النسخ: ${(error as Error).message}`); }
      }
      if (settings.secondDir && mainDir && settings.secondDir.trim().toLowerCase() === mainDir.trim().toLowerCase()) throw new Error('المجلد الثاني هو نفس مجلد النسخ؛ اختر مكانًا آخر');
      try { await saveBackupSettings({ ...settings, secondDir: settings.secondDir || null }); }
      catch (error) { throw new Error(`تعذّر الكتابة في المجلد الثاني: ${(error as Error).message}`); }
      return { ok: true };
    }),

  /** «استعراض»: folders on the server, to choose a backups folder. */
  browse: protectedProcedure
    .input(z.object({ path: z.string().max(500).nullable() }))
    .query(({ ctx, input }) => {
      if (ctx.user?.role !== 'superadmin' && ctx.user?.role !== 'admin') throw new Error('غير مصرح');
      try { return browseFolders(input.path); }
      catch (error) { throw new Error(`تعذّر فتح المجلد: ${(error as Error).message}`); }
    }),

  delete: protectedProcedure
    .input(z.object({ name: z.string() }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user?.role !== 'superadmin' && ctx.user?.role !== 'admin') throw new Error('غير مصرح');
      const dir  = serviceBackupDir();
      const file = path.join(dir, input.name);
      const resolvedDir2  = path.resolve(dir) + path.sep;
      const resolvedFile2 = path.resolve(file);
      if (!resolvedFile2.startsWith(resolvedDir2)) throw new Error('مسار غير صالح');
      if (!fs.existsSync(file)) throw new Error('الملف غير موجود');
      fs.unlinkSync(file);
      logger.info('backup', `deleted: ${file}`);
      return { ok: true };
    }),

  getLogs: protectedProcedure
    .input(z.object({ lines: z.number().min(10).max(1000).default(200) }))
    .query(async ({ ctx, input }) => {
      if (ctx.user?.role !== 'superadmin' && ctx.user?.role !== 'admin') throw new Error('غير مصرح');
      const logDir = process.env.LOG_DIR ?? path.join(ROOT, 'logs');
      if (!fs.existsSync(logDir)) return { lines: [], dir: logDir };
      const today   = new Date().toISOString().slice(0, 10);
      const logFile = path.join(logDir, `onesoft-${today}.log`);
      if (!fs.existsSync(logFile)) return { lines: [], dir: logDir, file: logFile };
      const content = fs.readFileSync(logFile, 'utf-8');
      const lines   = content.split('\n').filter(Boolean).slice(-input.lines);
      return { lines, dir: logDir, file: logFile };
    }),

  getLogFiles: protectedProcedure.query(async ({ ctx }) => {
    if (ctx.user?.role !== 'superadmin' && ctx.user?.role !== 'admin') throw new Error('غير مصرح');
    const logDir = process.env.LOG_DIR ?? path.join(ROOT, 'logs');
    if (!fs.existsSync(logDir)) return [];
    return fs.readdirSync(logDir)
      .filter(f => f.endsWith('.log'))
      .map(f => {
        const fp   = path.join(logDir, f);
        const stat = fs.statSync(fp);
        return { name: f, size: stat.size, sizeStr: formatSize(stat.size), mtime: stat.mtime.toISOString() };
      })
      .sort((a, b) => b.mtime.localeCompare(a.mtime));
  }),
});
