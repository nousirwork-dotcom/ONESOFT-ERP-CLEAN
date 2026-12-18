/**
 * Which database a request works on: the one its device chose at sign-in, kept in a cookie (so pictures and links
 * opened by the browser carry it too) or sent in the X-OneSoft-Database header. An unknown name is refused, not
 * quietly replaced by another database.
 */
import type { Request, Response, NextFunction } from 'express';
import { runInDatabase } from '../db.js';
import { databases, defaultDatabase, findDatabase, databaseState } from './databases.js';
import { getAuthCookieOptions } from '../auth.js';

export const DATABASE_COOKIE = 'onesoft_db';
/**
 * The databases this device shows at sign-in, chosen by an admin on the device (like each computer's own
 * aswaq6.ini): none set, every database. It only shortens the list; entering a database still needs a user of it.
 */
export const DEVICE_DATABASES_COOKIE = 'onesoft_dbs';

function cookie(req: Request, name: string): string | null {
  for (const part of (req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

/** The keys this device shows, or null for all; names no longer listed are dropped, and an empty choice is all. */
export function deviceDatabases(req: Request): string[] | null {
  const raw = cookie(req, DEVICE_DATABASES_COOKIE);
  if (!raw) return null;
  const keys = raw.split(',').filter((key) => findDatabase(key));
  return keys.length ? keys : null;
}
const shownOn = (req: Request) => { const keys = deviceDatabases(req); return databases().filter((d) => !keys || keys.includes(d.key)); };

export function setDeviceDatabases(req: Request, res: Response, keys: string[] | null) {
  const options = { ...getAuthCookieOptions(req), maxAge: 5 * 365 * 24 * 3600 * 1000 };
  if (!keys || keys.length === 0 || databases().every((d) => keys.includes(d.key))) res.clearCookie(DEVICE_DATABASES_COOKIE, getAuthCookieOptions(req));
  else res.cookie(DEVICE_DATABASES_COOKIE, keys.join(','), options);
}

export function chosenDatabase(req: Request): string | null {
  const header = req.headers['x-onesoft-database'];
  if (typeof header === 'string' && header) return header;
  return cookie(req, DATABASE_COOKIE);
}

export function databaseScope(req: Request, res: Response, next: NextFunction) {
  const key = chosenDatabase(req) || defaultDatabase();
  if (!findDatabase(key)) {
    // A database taken off the list: the device chooses again, rather than land in another one.
    res.clearCookie(DATABASE_COOKIE, getAuthCookieOptions(req));
    res.status(409).json({ error: 'database_unknown', message: 'قاعدة البيانات المختارة لم تعد مسجلة؛ اختر قاعدة من شاشة الدخول' });
    return;
  }
  const state = databaseState(key);
  // The list and the health check answer whatever the state; any other request waits for a ready database.
  if (!state.ready && req.path !== '/api/health') {
    res.status(503).json({ error: 'database_not_ready', message: `قاعدة البيانات غير جاهزة: ${state.reason ?? ''}` });
    return;
  }
  runInDatabase(key, () => next());
}

/** The list for the sign-in screen: each database's name, its business's name when it has none of its own. */
export async function listDatabases(req: Request, res: Response) {
  const { poolOf } = await import('../db.js');
  const shown = shownOn(req);
  const list = await Promise.all(shown.map(async ({ key, label }) => {
    let title = label;
    if (!title) {
      try { title = String((await poolOf(key).query(`SELECT name FROM organizations WHERE status IN ('active','trial') ORDER BY id LIMIT 1`)).rows[0]?.name ?? ''); }
      catch { /* not reachable now: listed by its key */ }
    }
    const state = databaseState(key);
    return { key, label: title || key, ready: state.ready, reason: state.ready ? undefined : state.reason };
  }));
  const chosen = chosenDatabase(req);
  // The device's chosen database, else the one that opens by itself, else the first this device shows.
  const pick = [chosen, defaultDatabase(), shown[0]?.key].find((key) => key && shown.some((d) => d.key === key)) ?? defaultDatabase();
  res.json({ databases: list, chosen: pick, fallback: defaultDatabase() });
}

export function chooseDatabase(req: Request, res: Response) {
  const key = String(req.body?.key ?? '');
  if (!findDatabase(key) || !shownOn(req).some((d) => d.key === key)) { res.status(400).json({ error: 'database_unknown', message: 'قاعدة البيانات غير متاحة على هذا الجهاز' }); return; }
  res.cookie(DATABASE_COOKIE, key, { ...getAuthCookieOptions(req), maxAge: 400 * 24 * 3600 * 1000 });
  res.json({ ok: true, key });
}
