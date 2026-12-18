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

export function chosenDatabase(req: Request): string | null {
  const header = req.headers['x-onesoft-database'];
  if (typeof header === 'string' && header) return header;
  for (const part of (req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === DATABASE_COOKIE) return decodeURIComponent(v.join('='));
  }
  return null;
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
  const list = await Promise.all(databases().map(async ({ key, label }) => {
    let title = label;
    if (!title) {
      try { title = String((await poolOf(key).query(`SELECT name FROM organizations WHERE status IN ('active','trial') ORDER BY id LIMIT 1`)).rows[0]?.name ?? ''); }
      catch { /* not reachable now: listed by its key */ }
    }
    const state = databaseState(key);
    return { key, label: title || key, ready: state.ready, reason: state.ready ? undefined : state.reason };
  }));
  const chosen = chosenDatabase(req);
  res.json({ databases: list, chosen: findDatabase(chosen) ? chosen : defaultDatabase(), fallback: defaultDatabase() });
}

export function chooseDatabase(req: Request, res: Response) {
  const key = String(req.body?.key ?? '');
  if (!findDatabase(key)) { res.status(400).json({ error: 'database_unknown', message: 'قاعدة البيانات غير مسجلة' }); return; }
  res.cookie(DATABASE_COOKIE, key, { ...getAuthCookieOptions(req), maxAge: 400 * 24 * 3600 * 1000 });
  res.json({ ok: true, key });
}
