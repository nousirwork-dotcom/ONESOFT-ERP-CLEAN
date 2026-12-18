import { TRPCError } from '@trpc/server';
import { sql } from 'drizzle-orm';
import { appOfRouter, closedApps } from '../../../client-app/src/shared/lib/apps.js';
import { db, inDatabase } from '../db.js';
import { getLicense } from './license.js';

export const APPS_KEY = 'apps_hidden';
/** A broken or expired license is stopped elsewhere; here it closes nothing. */
export const licensedModules = (): string[] | null => { const { valid, payload } = getLicense(); return valid && payload ? payload.enabled_modules ?? [] : null; };

// Named for its database too: two databases both have an org 1.
const kept = new Map<string, { at: number; hidden: string[] }>();
export async function hiddenApps(orgId: number): Promise<string[]> {
  const now = kept.get(inDatabase(orgId)); if (now && Date.now() - now.at < 15_000) return now.hidden;
  const { rows: [row] } = await db.execute(sql`SELECT value FROM app_settings WHERE org_id = ${orgId} AND key = ${APPS_KEY}`); let hidden: string[] = [];
  try { const value = JSON.parse(String(row?.value ?? '[]')); if (Array.isArray(value)) hidden = value.filter((one) => typeof one === 'string'); } catch { /* none */ }
  kept.set(inDatabase(orgId), { at: Date.now(), hidden }); return hidden;
}
export async function hideApps(orgId: number, hidden: string[]) {
  await db.execute(sql`INSERT INTO app_settings (org_id, key, value) VALUES (${orgId}, ${APPS_KEY}, ${JSON.stringify(hidden)}) ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`); kept.delete(inDatabase(orgId));
}
export const closedFor = async (orgId: number) => closedApps(licensedModules(), await hiddenApps(orgId));

/** Nothing is saved through a closed app. Reading stays, since other apps show the same documents. */
export async function assertAppOpen(orgId: number, path: string, type: string) {
  if (type !== 'mutation') return; const app = appOfRouter(path.split('.')[0]); if (!app || !path.includes('.')) return;
  if ((await closedFor(orgId)).includes(app.id)) throw new TRPCError({ code: 'FORBIDDEN', message: `تطبيق «${app.name}» غير مفعّل` });
}
