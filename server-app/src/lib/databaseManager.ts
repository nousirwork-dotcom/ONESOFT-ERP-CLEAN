/**
 * «قواعد البيانات» (Settings → Maintenance): like Aswaq's File menu — create a database, make an archive of one,
 * create a database from an archive — and take one off the list.
 *
 * The program runs with a login that may not create databases (the installer's protection), so creating one asks
 * for the PostgreSQL administrator's name and password. They are used for that one operation and never kept.
 * Where the installer's roles exist (customers' computers), the new database is given to them exactly as the
 * installer does: owned by onesoft_schema_owner, built under that role, onesoft_app given its working rights.
 */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { ENV } from '../env.js';
import { closeDatabase } from '../db.js';
import { MAIN, databases, defaultDatabase, findDatabase, saveDatabases, markDatabase } from './databases.js';
import { openDatabase } from './databaseOpen.js';
import { backupFile, connectionOf, tools } from '../services/backups.js';
import { buildPostgreSQLConnectionArgs, buildPostgreSQLToolEnv } from '../../../installer/core/database/PostgreSQLToolsResolver.js';
// The installer's roles (installer/core/database/DatabaseRoleManager.ts). Its code is loaded only when a database is
// made, so the routers (and the tests that load them) do not depend on the installer's own packages.
const SCHEMA_OWNER_ROLE = 'onesoft_schema_owner', MIGRATOR_ROLE = 'onesoft_migrator', RUNTIME_ROLE = 'onesoft_app';
const installerRoles = () => import('../../../installer/core/database/DatabaseRoleManager.js');

export type AdminLogin = { user: string; password: string };
const fail = (message: string): never => { throw new Error(message); };
const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

function server() {
  const main = connectionOf(ENV.dbUrl);
  return { host: main.host, port: main.port };
}
const adminUrl = (login: AdminLogin, database: string) => {
  const url = new URL(`postgresql://${server().host}:${server().port}/${database}`);
  url.username = login.user; url.password = login.password;
  return url.toString();
};

/** The administrator's login, checked: it must reach the server and be allowed to create databases. */
async function adminClient(login: AdminLogin) {
  if (!login.user.trim()) fail('أدخل اسم مستخدم مدير PostgreSQL');
  const client = new pg.Client({ connectionString: adminUrl(login, 'postgres'), connectionTimeoutMillis: 10_000 });
  try { await client.connect(); }
  catch (error) { fail(`تعذّر الدخول إلى PostgreSQL بهذا المستخدم: ${(error as Error).message}`); }
  const { rows: [me] } = await client.query(`SELECT rolsuper, rolcreatedb FROM pg_roles WHERE rolname = current_user`);
  if (!me?.rolsuper && !me?.rolcreatedb) { await client.end(); fail('هذا المستخدم لا يملك صلاحية إنشاء قواعد البيانات'); }
  return client;
}

/** The next free key and database name: db2, db3… beside the main database's name. */
function nextName() {
  const used = new Set(databases().flatMap((d) => [d.key, d.name]));
  for (let n = 2; n < 1000; n += 1) {
    const key = `db${n}`;
    const name = `${ENV.dbName}_${key}`.slice(0, 63);
    if (!used.has(key) && !used.has(name)) return { key, name };
  }
  return fail('تعذّر اختيار اسم للقاعدة الجديدة');
}

/**
 * A new empty database, built and handed to the program's roles. `fill` puts its contents in (the program's tables,
 * or an archive); afterwards the rights are repaired, it is listed, and opened. Anything that fails removes it again.
 */
async function newDatabase(label: string, login: AdminLogin, fill: (name: string, roles: boolean) => Promise<void>) {
  const title = label.trim();
  if (title.length < 2 || title.length > 80) fail('اسم القاعدة يجب أن يكون بين حرفين و80 حرفًا');
  if (databases().some((d) => d.label === title)) fail('يوجد قاعدة بهذا الاسم بالفعل');
  const { key, name } = nextName();
  const admin = await adminClient(login);
  let created = false;
  try {
    const { rows: [exists] } = await admin.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [name]);
    if (exists) fail(`قاعدة باسم ${name} موجودة على السيرفر بالفعل`);
    const { rows: [roles] } = await admin.query(`SELECT count(*)::int AS n FROM pg_roles WHERE rolname IN ($1, $2, $3)`, [SCHEMA_OWNER_ROLE, MIGRATOR_ROLE, RUNTIME_ROLE]);
    const withRoles = Number(roles.n) === 3;
    await admin.query(`CREATE DATABASE ${quote(name)} ENCODING 'UTF8' TEMPLATE template0`);
    created = true;
    if (withRoles) {
      await admin.query(`ALTER DATABASE ${quote(name)} OWNER TO ${quote(SCHEMA_OWNER_ROLE)}`);
      await admin.query(`GRANT CONNECT ON DATABASE ${quote(name)} TO ${quote(MIGRATOR_ROLE)}, ${quote(RUNTIME_ROLE)}`);
      const inside = new pg.Client({ connectionString: adminUrl(login, name) });
      await inside.connect();
      try { await (await installerRoles()).runOwnershipRepairTransaction(inside as any, { ...server(), database: name, user: login.user, password: login.password } as any); }
      finally { await inside.end(); }
    } else if (connectionOf(ENV.dbUrl).user !== login.user) {
      // No installer roles (a development computer): the program's own login gets the new database.
      await admin.query(`ALTER DATABASE ${quote(name)} OWNER TO ${quote(connectionOf(ENV.dbUrl).user)}`);
    }
    await fill(name, withRoles);
    if (withRoles) await (await installerRoles()).repairRuntimePrivileges(adminUrl(login, name), () => {});
    const list = databases();
    saveDatabases({ fallback: defaultDatabase(), entries: [...list, { key, label: title, name, url: '' }] });
    try { await openDatabase(key, { migrate: false }); }
    catch (error) { markDatabase(key, false, (error as Error).message); throw error; }
    return { key, name, label: title };
  } catch (error) {
    if (created) {
      // Nothing half made is left behind: off the list, and dropped.
      if (findDatabase(key)) saveDatabases({ fallback: defaultDatabase(), entries: databases().filter((d) => d.key !== key) });
      await closeDatabase(key).catch(() => {});
      await admin.query(`DROP DATABASE IF EXISTS ${quote(name)} WITH (FORCE)`).catch(() => {});
    }
    throw error;
  } finally {
    await admin.end().catch(() => {});
  }
}

/** Builds the program's tables in a new database, under the schema owner where there is one. */
async function buildTables(login: AdminLogin, name: string, withRoles: boolean) {
  // Every connection works as the schema owner, so the tables are the installer's role's, as on installation.
  const pool = new pg.Pool({ connectionString: adminUrl(login, name), options: withRoles ? `-c role=${SCHEMA_OWNER_ROLE}` : undefined, max: 1 });
  try {
    const { autoMigrate } = await import('../auto-migrate.js');
    const result = await autoMigrate(pool);
    if (!result.ok) fail(`فشل إنشاء جداول القاعدة: ${result.error ?? ''}`);
  } finally { await pool.end(); }
}

/** «إنشاء قاعدة بيانات»: a new empty database, with its tables, first admin and setup. */
export function createDatabase(label: string, login: AdminLogin) {
  return newDatabase(label, login, (name, withRoles) => buildTables(login, name, withRoles));
}

/** «إنشاء قاعدة بيانات من أرشيف»: a new database holding an archive (a backup file), brought up to date. */
export function databaseFromArchive(label: string, archive: string, login: AdminLogin) {
  const file = backupFile(archive);
  return newDatabase(label, login, async (name, withRoles) => {
    const connection = { ...connectionOf(adminUrl(login, name)) };
    const tool = tools(connection);
    const env = buildPostgreSQLToolEnv(connection);
    const run = /\.sql$/i.test(file)
      ? spawnSync(tool.psql, [...buildPostgreSQLConnectionArgs(connection, name), '-v', 'ON_ERROR_STOP=1', '-q', '-f', file], { env, encoding: 'utf8', timeout: 2 * 60 * 60_000, windowsHide: true })
      : spawnSync(tool.pgRestore, [...buildPostgreSQLConnectionArgs(connection, name), '--no-owner', '--no-privileges', ...(withRoles ? [`--role=${SCHEMA_OWNER_ROLE}`] : []), file], { env, encoding: 'utf8', timeout: 2 * 60 * 60_000, windowsHide: true });
    if (run.error) fail(`فشلت الاستعادة: ${run.error.message}`);
    // pg_restore reports harmless warnings with a non-zero exit; what counts is a usable database.
    const check = new pg.Client({ connectionString: adminUrl(login, name) });
    await check.connect();
    try {
      const { rows: [r] } = await check.query(`SELECT to_regclass('public.organizations') IS NOT NULL AND to_regclass('public.users') IS NOT NULL AS ok`);
      if (!r?.ok) fail(`القاعدة الاحتياطية لا تحتوي قاعدة صالحة${run.status ? ` — ${(run.stderr ?? '').trim().split(/\r?\n/).slice(-2).join(' | ')}` : ''}`);
      const { rows: [n] } = await check.query(`SELECT (SELECT count(*) FROM organizations)::int AS orgs, (SELECT count(*) FROM users)::int AS users`);
      if (!n.orgs || !n.users) fail('القاعدة الاحتياطية ناقصة: لا توجد مؤسسة أو مستخدمون');
    } finally { await check.end(); }
    // An archive from an older version: brought to this one's tables.
    await buildTables(login, name, withRoles);
  });
}

/** «إنشاء أرشيف من قاعدة بيانات»: a checked backup of the chosen database, in the backups folder. */
export async function archiveDatabase(key: string) {
  if (!findDatabase(key)) fail('قاعدة البيانات غير مسجلة');
  const { runInDatabase } = await import('../db.js');
  const { runBackup } = await import('../services/backups.js');
  const result = await runInDatabase(key, () => runBackup('manual'));
  if (!result.ok) fail(result.error ?? 'تعذّر إنشاء القاعدة الاحتياطية');
  return result;
}

/** Takes a database off the list. Its data stays on the server; it can be listed again from an archive or by the maintenance tool. */
export async function removeFromList(key: string) {
  if (key === MAIN) fail('القاعدة الأساسية لا تُزال من القائمة');
  if (!findDatabase(key)) fail('قاعدة البيانات غير مسجلة');
  const rest = databases().filter((d) => d.key !== key);
  saveDatabases({ fallback: defaultDatabase() === key ? MAIN : defaultDatabase(), entries: rest });
  markDatabase(key, false, 'أُزيلت من القائمة');
  await closeDatabase(key);
}

export function setDefaultDatabase(key: string) {
  if (!findDatabase(key)) fail('قاعدة البيانات غير مسجلة');
  saveDatabases({ fallback: key, entries: databases() });
}

export function renameDatabase(key: string, label: string) {
  const title = label.trim();
  if (title.length < 2 || title.length > 80) fail('اسم القاعدة يجب أن يكون بين حرفين و80 حرفًا');
  if (databases().some((d) => d.key !== key && d.label === title)) fail('يوجد قاعدة بهذا الاسم بالفعل');
  saveDatabases({ fallback: defaultDatabase(), entries: databases().map((d) => (d.key === key ? { ...d, label: title } : d)) });
}

/** Each database's size on the server, for the list. */
export async function databaseSizes() {
  const { poolOf } = await import('../db.js');
  const { rows } = await poolOf(MAIN).query(`SELECT datname, pg_database_size(datname)::bigint AS bytes FROM pg_database`);
  return new Map(rows.map((r: any) => [String(r.datname), Number(r.bytes)]));
}
export const archiveExists = (name: string) => { try { return fs.existsSync(backupFile(name)); } catch { return false; } };
