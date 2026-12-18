import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { sql } from 'drizzle-orm';
import { db, currentDatabase, forEachDatabase } from '../db.js';
import { MAIN, databases, findDatabase } from '../lib/databases.js';
import { ENV } from '../env.js';
import { logger } from '../logger.js';
import { getOnesoftDataDir } from '../lib/deviceId.js';
import {
  buildPostgreSQLConnectionArgs, buildPostgreSQLToolEnv, PostgreSQLToolsResolver, type PostgreSQLServerConnection,
} from '../../../installer/core/database/PostgreSQLToolsResolver.js';

/**
 * Backups and recovery (migration 0168, «الصيانة والإصلاح»).
 *
 * A backup is a compressed pg_dump (custom format), checked by listing it with
 * pg_restore, and copied to a second folder when one is set. Automatic backups
 * run on their schedule; only the latest automatic ones are kept.
 *
 * Recovery («استعادة البيانات بمساعدة نسخة احتياطية سليمة») never writes over
 * the database in use: the backup goes into a new database, which is checked,
 * then named in active-database.json so the server uses it from its next start.
 * The old database is kept as it was.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
type Row = Record<string, unknown>;
const rows = async (query: ReturnType<typeof sql>) => ((await db.execute(query)) as unknown as { rows: Row[] }).rows;

/**
 * The folder chosen on the screen is kept in the data folder, not the database:
 * the recovery page must find the backups when the database cannot be opened,
 * and a database recovered from a backup must not move them.
 */
const dirFile = () => path.join(getOnesoftDataDir(), 'backup-folder.json');

/** The folder chosen on the screen, if any. */
export function chosenBackupDir(): string | null {
  try {
    const dir = String((JSON.parse(fs.readFileSync(dirFile(), 'utf8')) as { dir?: unknown }).dir ?? '').trim();
    return dir && path.isAbsolute(dir) ? dir : null;
  } catch { return null; }
}

/** The configured folder, before any choice on the screen. */
export function defaultBackupDir(): string {
  return (process.env.BACKUP_DIR || ENV.backupDir || '').trim() || path.join(ROOT, 'backups');
}

export function backupDir(): string {
  const dir = chosenBackupDir() ?? defaultBackupDir();
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** A folder must exist (it is made) and take a file now, not on the night it is needed. */
export function assertWritableDir(dir: string) {
  if (!path.isAbsolute(dir)) throw new Error('اكتب المسار كاملًا، مثل D:\\OneSoftBackups');
  fs.mkdirSync(dir, { recursive: true });
  const probe = path.join(dir, `.onesoft-write-test-${process.pid}`);
  fs.writeFileSync(probe, 'ok'); fs.rmSync(probe);
}

/** Chooses the backups folder (null: back to the configured one). Earlier backups stay where they are. */
export function setBackupDir(dir: string | null) {
  const value = dir?.trim() || null;
  if (value) assertWritableDir(value);
  fs.mkdirSync(path.dirname(dirFile()), { recursive: true });
  if (value && path.resolve(value) !== path.resolve(defaultBackupDir())) fs.writeFileSync(dirFile(), JSON.stringify({ dir: value, at: new Date().toISOString() }, null, 2));
  else if (fs.existsSync(dirFile())) fs.rmSync(dirFile());
}

/** «استعراض»: the server's drives, or a folder's subfolders (the folder is on the server, not the user's device). */
export function browseFolders(at: string | null): { path: string | null; parent: string | null; folders: string[] } {
  if (!at) {
    if (process.platform !== 'win32') return browseFolders('/');
    const drives = 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((l) => `${l}:\\`).filter((d) => { try { return fs.existsSync(d); } catch { return false; } });
    return { path: null, parent: null, folders: drives };
  }
  const dir = path.resolve(at);
  const folders = fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('$') && !['System Volume Information', 'Recovery', 'Config.Msi'].includes(e.name))
    .map((e) => path.join(dir, e.name))
    .sort((a, b) => a.localeCompare(b));
  const up = path.dirname(dir);
  return { path: dir, parent: up === dir ? null : up, folders };
}

/** The connection of a database URL. */
export function connectionOf(url: string): PostgreSQLServerConnection {
  const parsed = new URL(url);
  return {
    host: parsed.hostname, port: Number(parsed.port || 5432), database: decodeURIComponent(parsed.pathname.replace(/^\/+/, '')),
    user: decodeURIComponent(parsed.username), password: decodeURIComponent(parsed.password),
  };
}

export const tools = (connection: PostgreSQLServerConnection) => new PostgreSQLToolsResolver().resolveAll(connection);
/** The server's local time, as the file names are read by people. */
const stamp = () => { const d = new Date(); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };
const tail = (text: string | null | undefined) => (text ?? '').trim().split(/\r?\n/).slice(-4).join(' | ').slice(0, 600);

/** A file the backups folder holds, never a path outside it. */
export function backupFile(name: string): string {
  const dir = path.resolve(backupDir()) + path.sep;
  const file = path.resolve(dir, name);
  if (!file.startsWith(dir) || !/\.(dump|sql)$/i.test(file)) throw new Error('مسار غير صالح');
  if (!fs.existsSync(file)) throw new Error('الملف غير موجود');
  // Another database's backup is not this one's to download or restore.
  if (!ofThisDatabase(path.basename(file))) throw new Error('الملف غير موجود');
  return file;
}

export type BackupMode = 'daily' | 'hours' | 'weekly' | 'monthly';
/** weekday: 0 = Sunday … 6 = Saturday; monthDay: 1–31 (a shorter month: its last day). */
export type BackupSettings = { enabled: boolean; mode: BackupMode; dailyTime: string; everyHours: number; weekday?: number; monthDay?: number; keepCount: number; secondDir: string | null };
const MODES: BackupMode[] = ['daily', 'hours', 'weekly', 'monthly'];

export async function backupSettings(): Promise<BackupSettings> {
  const [s] = await rows(sql`SELECT enabled, mode, to_char(daily_time, 'HH24:MI') AS daily_time, every_hours, weekday, month_day, keep_count, second_dir FROM backup_settings WHERE id = 1`);
  return {
    enabled: s?.enabled === true, mode: MODES.includes(s?.mode as BackupMode) ? s!.mode as BackupMode : 'daily', dailyTime: String(s?.daily_time ?? '02:00'),
    everyHours: Number(s?.every_hours ?? 6), weekday: Number(s?.weekday ?? 5), monthDay: Number(s?.month_day ?? 1), keepCount: Number(s?.keep_count ?? 30), secondDir: s?.second_dir ? String(s.second_dir) : null,
  };
}

export async function saveBackupSettings(s: BackupSettings) {
  if (s.secondDir) assertWritableDir(s.secondDir);
  await db.execute(sql`
    INSERT INTO backup_settings (id, enabled, mode, daily_time, every_hours, weekday, month_day, keep_count, second_dir, updated_at)
    VALUES (1, ${s.enabled}, ${s.mode}, ${s.dailyTime}::time, ${s.everyHours}, ${s.weekday ?? 5}, ${s.monthDay ?? 1}, ${s.keepCount}, ${s.secondDir}, now())
    ON CONFLICT (id) DO UPDATE SET enabled = EXCLUDED.enabled, mode = EXCLUDED.mode, daily_time = EXCLUDED.daily_time,
      every_hours = EXCLUDED.every_hours, weekday = EXCLUDED.weekday, month_day = EXCLUDED.month_day, keep_count = EXCLUDED.keep_count, second_dir = EXCLUDED.second_dir, updated_at = now()`);
}

// One backup at a time on this computer, whichever database: pg_dump is heavy.
let running = false;
/** The database of this request or run: its own address, and its name, which every backup file carries. */
const inUse = () => findDatabase(currentDatabase())!;
/**
 * Whose a backup file is. Its name is <kind>_<database>_<YYYYMMDD_HHMMSS>.dump; the database is read whole, so
 * «onesoft» is not taken for «onesoft_b». Files named otherwise (older ones, uploaded ones) are the main database's.
 */
const databaseOfFile = (file: string) => {
  const found = /^(?:auto|manual|backup|before|branch_[A-Za-z0-9_-]+?)_(.+)_\d{8}_\d{6}\.(?:dump|sql)$/i.exec(file);
  const owner = found && databases().find((d) => d.name === found[1]);
  return owner ? owner.key : MAIN;
};
const ofThisDatabase = (file: string) => databaseOfFile(file) === currentDatabase();

export type BackupKind = 'auto' | 'manual' | 'before' | 'branch';
export type BackupResult = { ok: boolean; name?: string; size?: number; copied?: boolean; error?: string };

/** One backup of the database in use: dumped, checked, copied, recorded; old automatic ones dropped. */
export async function runBackup(kind: BackupKind, userId: number | null = null, label?: string): Promise<BackupResult> {
  if (running) return { ok: false, error: 'نسخة احتياطية أخرى قيد التنفيذ' };
  running = true;
  const [run] = await rows(sql`INSERT INTO backup_runs (kind, user_id) VALUES (${kind}, ${userId}) RETURNING id`);
  const finish = async (fields: { ok: boolean; name?: string; size?: number; verified?: boolean; copied?: boolean; error?: string }) => {
    await db.execute(sql`UPDATE backup_runs SET finished_at = now(), ok = ${fields.ok}, file_name = ${fields.name ?? null}, size_bytes = ${fields.size ?? null},
      verified = ${fields.verified ?? false}, copied = ${fields.copied ?? false}, error = ${fields.error ?? null} WHERE id = ${run.id}`);
  };
  try {
    const connection = connectionOf(inUse().url);
    const tool = tools(connection);
    const env = buildPostgreSQLToolEnv(connection);
    const prefix = kind === 'branch' ? `branch_${(label ?? 'site').replace(/[^A-Za-z0-9_-]/g, '_')}` : kind === 'auto' ? 'auto' : kind === 'before' ? 'before' : 'backup';
    const name = `${prefix}_${connection.database}_${stamp()}.dump`;
    const file = path.join(backupDir(), name);
    const dump = spawnSync(tool.pgDump, [...buildPostgreSQLConnectionArgs(connection), '-F', 'c', '-f', file], { env, encoding: 'utf8', timeout: 60 * 60_000, windowsHide: true });
    if (dump.error || dump.status !== 0) throw new Error(`فشل النسخ: ${dump.error?.message ?? tail(dump.stderr)}`);
    // A backup counts only once it reads back whole.
    const check = spawnSync(tool.pgRestore, ['--list', file], { env, encoding: 'utf8', timeout: 10 * 60_000, windowsHide: true, maxBuffer: 256 * 1024 * 1024 });
    if (check.error || check.status !== 0) throw new Error(`النسخة غير سليمة: ${check.error?.message ?? tail(check.stderr)}`);
    const size = fs.statSync(file).size;
    const settings = await backupSettings();
    let copied = false;
    let copyError: string | undefined;
    if (settings.secondDir) {
      try { fs.mkdirSync(settings.secondDir, { recursive: true }); fs.copyFileSync(file, path.join(settings.secondDir, name)); copied = true; }
      catch (error) { copyError = `تعذّر النسخ للمجلد الثاني: ${(error as Error).message}`; }
    }
    if (kind === 'auto') prune(settings);
    await finish({ ok: !copyError, name, size, verified: true, copied, error: copyError });
    logger.info('backup', `${kind} backup ${name} (${size} bytes)${copied ? ' + second folder' : ''}`);
    return copyError ? { ok: false, name, size, copied, error: copyError } : { ok: true, name, size, copied };
  } catch (error) {
    const message = (error as Error).message;
    await finish({ ok: false, error: message });
    logger.error('backup', `${kind} backup failed: ${message}`);
    return { ok: false, error: message };
  } finally {
    running = false;
  }
}

/** Keeps the latest automatic backups (here and in the second folder); others are never touched. */
function prune(settings: BackupSettings) {
  for (const dir of [backupDir(), settings.secondDir].filter(Boolean) as string[]) {
    if (!fs.existsSync(dir)) continue;
    // This database's own: another database's automatic backups are counted against its own setting.
    const autos = fs.readdirSync(dir).filter((f) => /^auto_.*\.dump$/.test(f) && ofThisDatabase(f)).sort().reverse();
    for (const old of autos.slice(settings.keepCount)) {
      try { fs.rmSync(path.join(dir, old)); } catch (error) { logger.warn('backup', `could not remove ${old}: ${(error as Error).message}`); }
    }
  }
}

/** When the next automatic backup is due (null: automatic backups are off). */
export async function nextBackupAt(settings?: BackupSettings): Promise<Date | null> {
  const s = settings ?? await backupSettings();
  if (!s.enabled) return null;
  const [last] = await rows(sql`SELECT max(started_at) AS at FROM backup_runs WHERE kind = 'auto'`);
  return scheduleNext(s, last?.at ? new Date(String(last.at)) : null, new Date());
}

/**
 * When the next automatic backup is due, in the server's local time. For a
 * fixed time (daily, weekly, monthly): the latest scheduled moment if no backup
 * ran since it (a missed one runs at once), otherwise the one after it.
 */
export function scheduleNext(s: BackupSettings, lastAt: Date | null, now: Date): Date {
  if (s.mode === 'hours') return lastAt ? new Date(lastAt.getTime() + s.everyHours * 3600_000) : now;
  const [h, m] = s.dailyTime.split(':').map(Number);
  const at = (y: number, month: number, day: number) => new Date(y, month, day, h, m, 0, 0);
  // A day of the month, or its last day in a shorter month.
  const monthly = (y: number, month: number) => at(y, month, Math.min(s.monthDay ?? 1, new Date(y, month + 1, 0).getDate()));
  let prev: Date; let next: Date;
  if (s.mode === 'monthly') {
    prev = monthly(now.getFullYear(), now.getMonth());
    if (prev > now) prev = monthly(now.getFullYear(), now.getMonth() - 1);
    next = monthly(prev.getFullYear(), prev.getMonth() + 1);
  } else {
    const step = s.mode === 'weekly' ? 7 : 1;
    prev = at(now.getFullYear(), now.getMonth(), now.getDate());
    if (s.mode === 'weekly') prev.setDate(prev.getDate() - ((prev.getDay() - (s.weekday ?? 5) + 7) % 7));
    if (prev > now) prev.setDate(prev.getDate() - step);
    next = new Date(prev); next.setDate(prev.getDate() + step);
  }
  return !lastAt || lastAt < prev ? prev : next;
}

/** The automatic backup: checked every minute, run when due. */
export function startBackupScheduler() {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const next = await nextBackupAt();
      if (next && next.getTime() <= Date.now()) await runBackup('auto');
    } catch (error) {
      logger.error('backup', `scheduler: ${(error as Error).message}`);
    } finally {
      busy = false;
    }
  };
  // Each database has its own setting and its own backups, one after another.
  setInterval(() => void forEachDatabase('backup', tick), 60_000).unref();
}

/** The backups folder's files, newest first: the database in use's own. */
export function listBackups() {
  const dir = backupDir();
  return fs.readdirSync(dir)
    .filter((f) => /\.(dump|sql)$/i.test(f) && ofThisDatabase(f))
    .map((f) => { const stat = fs.statSync(path.join(dir, f)); return { name: f, size: stat.size, mtime: stat.mtime.toISOString(), auto: f.startsWith('auto_') }; })
    .sort((a, b) => b.mtime.localeCompare(a.mtime));
}

// ── Recovery ───────────────────────────────────────────────────────────────

const activeFile = () => path.join(getOnesoftDataDir(), 'active-database.json');

/**
 * «استعادة البيانات بمساعدة نسخة احتياطية سليمة»: the backup into a new
 * database, checked, then named for the server's next start. Works from the
 * recovery page too, when the database in use cannot be opened (`url` is then
 * the configured one).
 */
export async function recoverFrom(name: string, userId: number | null, url = ENV.dbUrl): Promise<{ database: string }> {
  // The recovered copy takes the main database's place at the next start; another database's recovery is the maintenance tool's.
  if (currentDatabase() !== MAIN) throw new Error('استعادة هذه القاعدة تتم من أداة الصيانة في المثبّت');
  const file = backupFile(name);
  const connection = connectionOf(url);
  const tool = tools(connection);
  const env = buildPostgreSQLToolEnv(connection);
  const base = connection.database.replace(/_r\d{8}_\d{6}$/, '');
  const target = `${base}_r${stamp()}`.toLowerCase().replace(/[^a-z0-9_]/g, '_');
  const admin = new pg.Client({ host: connection.host, port: connection.port, user: connection.user, password: connection.password, database: 'postgres' });
  await admin.connect();
  try {
    try { await admin.query(`CREATE DATABASE "${target}"`); }
    catch (error) { throw new Error(`تعذّر إنشاء قاعدة جديدة للاستعادة (${(error as Error).message}). يلزم أن يملك مستخدم القاعدة صلاحية إنشاء قواعد.`); }
    const restore = /\.sql$/i.test(file)
      ? spawnSync(tool.psql, [...buildPostgreSQLConnectionArgs(connection, target), '-v', 'ON_ERROR_STOP=1', '-q', '-f', file], { env, encoding: 'utf8', timeout: 2 * 60 * 60_000, windowsHide: true })
      : spawnSync(tool.pgRestore, [...buildPostgreSQLConnectionArgs(connection, target), '--no-owner', '--no-privileges', file], { env, encoding: 'utf8', timeout: 2 * 60 * 60_000, windowsHide: true });
    if (restore.error) throw new Error(`فشل الاستعادة: ${restore.error.message}`);
    // pg_restore reports harmless warnings with a non-zero exit; what counts is a usable database.
    const check = new pg.Client({ host: connection.host, port: connection.port, user: connection.user, password: connection.password, database: target });
    await check.connect();
    try {
      // A usable copy has its companies and users (and, where the ledger exists, its migrations).
      const { rows: [r] } = await check.query(`SELECT (SELECT count(*) FROM organizations) AS orgs, (SELECT count(*) FROM users) AS users, to_regclass('public.__drizzle_migrations') IS NOT NULL AS ledger`);
      if (r.ledger) r.migrations = (await check.query(`SELECT count(*) AS n FROM __drizzle_migrations`)).rows[0].n; else r.migrations = 1;
      if (!Number(r.migrations) || !Number(r.orgs) || !Number(r.users)) throw new Error('القاعدة المستعادة ناقصة');
    } catch (error) {
      throw new Error(`النسخة لا تصلح للتشغيل: ${(error as Error).message}${restore.status ? ` — ${tail(restore.stderr)}` : ''}`);
    } finally {
      await check.end();
    }
    fs.mkdirSync(path.dirname(activeFile()), { recursive: true });
    fs.writeFileSync(activeFile(), JSON.stringify({ name: target, from: name, previous: connection.database, at: new Date().toISOString() }, null, 2));
    logger.warn('backup', `recovered ${name} into ${target}; the server uses it from its next start (was ${connection.database})`);
    try { await db.execute(sql`INSERT INTO backup_runs (kind, finished_at, file_name, ok, verified, user_id) VALUES ('recover', now(), ${name}, true, true, ${userId})`); } catch { /* the old database may be unusable */ }
    return { database: target };
  } catch (error) {
    await admin.query(`DROP DATABASE IF EXISTS "${target}"`).catch(() => undefined);
    throw error;
  } finally {
    await admin.end();
  }
}

/** The recovery this server last started from (active-database.json), if any. */
export function activeRecovery(): { name: string; from: string } | null {
  try {
    const j = JSON.parse(fs.readFileSync(activeFile(), 'utf8')) as { name?: string; from?: string };
    return j.name && j.from ? { name: j.name, from: j.from } : null;
  } catch { return null; }
}

/** Restarts the server: its service manager starts it again, on the recovered database. */
export function restartSoon() {
  setTimeout(() => { logger.warn('backup', 'restarting on the recovered database'); process.exit(0); }, 1500).unref();
}
