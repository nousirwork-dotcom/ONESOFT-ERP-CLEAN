/**
 * The program's databases: one per business, like Aswaq's [DATA] list. The configured database is always
 * the first, «main»; others are listed in databases.json in the data folder (written by the maintenance tool):
 *
 *   { "default": "main", "databases": [ { "key": "contracting", "label": "مقاولات", "name": "onesoft_contracting" } ] }
 *
 * Every entry is a database of its own on the same PostgreSQL server, reached with the configured login.
 * A request runs on the database its sign-in chose (see db.ts); nothing of one is read from another.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ENV } from '../env.js';

export type DatabaseEntry = { key: string; label: string; name: string; url: string };

export const MAIN = 'main';
const KEY = /^[a-z][a-z0-9_]{0,30}$/;
const NAME = /^[a-z][a-z0-9_]{0,62}$/;

export function dataDir() {
  return process.env['ONESOFT_DATA_DIR'] || (process.platform === 'win32'
    ? path.join(process.env['PROGRAMDATA'] || 'C:\\ProgramData', 'OneSoft') : path.join(process.env['HOME'] ?? '/tmp', '.onesoft'));
}
export const registryFile = () => path.join(dataDir(), 'databases.json');

function urlFor(name: string) {
  const url = new URL(ENV.dbUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

let loaded: { entries: DatabaseEntry[]; fallback: string } | null = null;

function load() {
  if (loaded) return loaded;
  const entries: DatabaseEntry[] = [{ key: MAIN, label: '', name: ENV.dbName, url: ENV.dbUrl }];
  let fallback = MAIN;
  // The installer's one-shot upgrade pass works on the one database it was given.
  if (process.env['ONESOFT_FOUNDATION_ONLY'] !== '1') {
    try {
      const file = registryFile();
      if (fs.existsSync(file)) {
        const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as { default?: unknown; databases?: unknown };
        for (const item of Array.isArray(raw.databases) ? raw.databases : []) {
          const key = String((item as any)?.key ?? '').trim();
          const name = String((item as any)?.name ?? '').trim();
          const label = String((item as any)?.label ?? '').trim();
          if (key === MAIN) { if (label) entries[0].label = label; continue; }
          if (!KEY.test(key) || !NAME.test(name)) { console.warn(`[databases] ignored entry "${key}" → "${name}": not a valid key or name`); continue; }
          if (entries.some((e) => e.key === key || e.name === name)) { console.warn(`[databases] ignored entry "${key}": its key or database is listed twice`); continue; }
          entries.push({ key, label: label || key, name, url: urlFor(name) });
        }
        const wanted = String(raw.default ?? '');
        if (entries.some((e) => e.key === wanted)) fallback = wanted;
      }
    } catch (error) {
      console.warn(`[databases] databases.json could not be read: ${(error as Error).message}`);
    }
  }
  loaded = { entries, fallback };
  return loaded;
}

export const databases = () => load().entries;
export const defaultDatabase = () => load().fallback;
export const findDatabase = (key: string | null | undefined) => (key ? load().entries.find((e) => e.key === key) : undefined);
export const isKnownDatabase = (key: string | null | undefined) => !!findDatabase(key);

/**
 * Whether each database can be worked on. The main one is the server's own (it does not start without it); another
 * is ready once startup has checked it, brought it up to date and set it up. One that failed is listed, closed,
 * and the others work on.
 */
const states = new Map<string, { ready: boolean; reason?: string }>();
export function markDatabase(key: string, ready: boolean, reason?: string) { states.set(key, { ready, reason }); }
export function databaseState(key: string) {
  if (key === MAIN) return { ready: true };
  return states.get(key) ?? { ready: false, reason: 'القاعدة قيد التجهيز؛ أعد المحاولة بعد لحظات' };
}

/**
 * Writes the list (the main database's label and the others), then reads it again. Written whole to a temporary
 * file and moved over the old one, so a failure halfway never leaves a broken list.
 */
export function saveDatabases(next: { fallback: string; entries: Array<{ key: string; label: string; name: string }> }) {
  const file = registryFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const body = {
    default: next.fallback,
    databases: next.entries.map((e) => (e.key === MAIN ? { key: MAIN, label: e.label } : { key: e.key, label: e.label, name: e.name })),
  };
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(body, null, 2), 'utf-8');
  fs.renameSync(temp, file);
  loaded = null;
  load();
}
