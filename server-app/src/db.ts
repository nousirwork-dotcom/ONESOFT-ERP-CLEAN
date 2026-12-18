import { AsyncLocalStorage } from 'node:async_hooks';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { ENV } from './env.js';
import * as schema from './schema.js';
import { MAIN, databases, findDatabase, databaseState } from './lib/databases.js';

const { Pool } = pg;

// ── تشخيص: طباعة عنوان الاتصال قبل إنشاء الـ Pool ─────────────────────────
const maskedUrl = ENV.dbUrl.replace(/:([^:@]+)@/, ':***@');
console.log(`[db] Creating Pool → ${maskedUrl}`);
console.log(`[db] Config Source  : ${ENV.configSource}`);
console.log(`[db] DB User        : ${ENV.dbUser}`);
// ── نهاية التشخيص ────────────────────────────────────────────

type Database = NodePgDatabase<typeof schema>;
const opened = new Map<string, { pool: pg.Pool; db: Database }>();

function open(key: string) {
  let found = opened.get(key);
  if (found) return found;
  const entry = findDatabase(key);
  if (!entry) throw new Error(`قاعدة البيانات «${key}» غير مسجلة`);
  const pool = new Pool({ connectionString: entry.url, max: key === MAIN ? 10 : 5, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000 });
  pool.on('error', (err) => { console.error(`[DB:${key}] Unexpected error on idle client`, err); });
  found = { pool, db: drizzle(pool, { schema }) };
  opened.set(key, found);
  return found;
}

/**
 * Which database this request (or this background run) works on. Every query goes through `db` and `pool` below,
 * which reach the database of the scope they run in — the 130-odd files that use them need not know there are several.
 * Outside any scope it is the main database, as it always was.
 */
const scope = new AsyncLocalStorage<string>();
export const currentDatabase = () => scope.getStore() ?? MAIN;
export function runInDatabase<T>(key: string, run: () => T): T {
  if (!findDatabase(key)) throw new Error(`قاعدة البيانات «${key}» غير مسجلة`);
  return scope.run(key, run);
}
/** Runs once for each ready database, one after another; one that fails is logged and the others still run. */
export async function forEachDatabase(label: string, run: (key: string) => Promise<unknown> | unknown) {
  for (const { key } of databases()) {
    if (!databaseState(key).ready) continue;
    try { await scope.run(key, () => run(key)); }
    catch (error) { console.error(`[${label}:${key}]`, error); }
  }
}
/** Something kept in memory between requests, named for the database it belongs to (both may have org 1). */
export const inDatabase = (key: string | number) => `${currentDatabase()}:${key}`;

function forward<T extends object>(pick: () => T): T {
  return new Proxy({} as T, {
    get(_target, prop) {
      const real = pick() as any;
      const value = real[prop];
      return typeof value === 'function' ? value.bind(real) : value;
    },
    has(_target, prop) { return prop in (pick() as any); },
  });
}

export const db: Database = forward(() => open(currentDatabase()).db);
export const pool: pg.Pool = forward(() => open(currentDatabase()).pool);
/** The pool of one named database, for work that must say which (startup checks, backups). */
export const poolOf = (key: string) => open(key).pool;
export async function closeDatabases() { await Promise.all([...opened.values()].map(({ pool }) => pool.end().catch(() => {}))); }
/** Files of a database other than the main one go in a folder of its own, so two databases' org 1 never share one. */
export const databaseFolder = (): string[] => (currentDatabase() === MAIN ? [] : [currentDatabase()]);
/** Closes one database's connections (taken off the list, or removed after a failed creation). */
export async function closeDatabase(key: string) {
  const found = opened.get(key);
  opened.delete(key);
  await found?.pool.end().catch(() => {});
}
