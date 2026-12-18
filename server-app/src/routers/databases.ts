/**
 * «قواعد البيانات» (Settings → Maintenance and repair): the program's databases, one per business, and Aswaq's
 * File-menu operations on them. For the admins; creating one also asks for PostgreSQL's administrator login.
 */
import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { router, adminProcedure } from '../trpc.js';
import { currentDatabase } from '../db.js';
import { databases, defaultDatabase, databaseState } from '../lib/databases.js';
import { archiveDatabase, createDatabase, databaseFromArchive, databaseSizes, removeFromList, renameDatabase, setDefaultDatabase } from '../lib/databaseManager.js';
import { listBackups } from '../services/backups.js';
import { deviceDatabases, setDeviceDatabases } from '../lib/databaseChoice.js';
import { logger } from '../logger.js';

const login = z.object({ user: z.string().trim().min(1).max(63), password: z.string().max(200) });
const label = z.string().trim().min(2).max(80);
const key = z.string().regex(/^[a-z][a-z0-9_]{0,30}$/);
const refuse = (error: unknown): never => { throw new TRPCError({ code: 'BAD_REQUEST', message: (error as Error).message }); };
const audit = (ctx: { user: { id: number; username: string } }, action: string, detail: string) =>
  logger.info('databases', `${action}: ${detail} (by ${ctx.user.username} in ${currentDatabase()})`);

export const databasesRouter = router({
  list: adminProcedure.query(async () => {
    const sizes = await databaseSizes().catch(() => new Map<string, number>());
    return {
      current: currentDatabase(),
      fallback: defaultDatabase(),
      databases: databases().map((d) => {
        const state = databaseState(d.key);
        return { key: d.key, label: d.label || 'القاعدة الأساسية', name: d.name, ready: state.ready, reason: state.ready ? null : state.reason ?? null, size: sizes.get(d.name) ?? null };
      }),
      archives: listBackups().slice(0, 50).map((b) => ({ name: b.name, size: b.size, at: b.mtime })),
    };
  }),

  create: adminProcedure.input(z.object({ label, login })).mutation(async ({ ctx, input }) => {
    const made = await createDatabase(input.label, input.login).catch(refuse);
    audit(ctx, 'created', `${made.label} → ${made.name}`);
    return made;
  }),

  fromArchive: adminProcedure.input(z.object({ label, archive: z.string().min(1).max(200), login })).mutation(async ({ ctx, input }) => {
    const made = await databaseFromArchive(input.label, input.archive, input.login).catch(refuse);
    audit(ctx, 'created from archive', `${input.archive} → ${made.label} (${made.name})`);
    return made;
  }),

  archive: adminProcedure.input(z.object({ key })).mutation(async ({ ctx, input }) => {
    const done = await archiveDatabase(input.key).catch(refuse);
    audit(ctx, 'archived', `${input.key} → ${done.name}`);
    return { name: done.name ?? '', size: done.size ?? 0, mine: input.key === currentDatabase() };
  }),

  rename: adminProcedure.input(z.object({ key, label })).mutation(({ ctx, input }) => {
    try { renameDatabase(input.key, input.label); } catch (error) { refuse(error); }
    audit(ctx, 'renamed', `${input.key} → ${input.label}`);
    return { ok: true };
  }),

  setDefault: adminProcedure.input(z.object({ key })).mutation(({ ctx, input }) => {
    try { setDefaultDatabase(input.key); } catch (error) { refuse(error); }
    audit(ctx, 'default', input.key);
    return { ok: true };
  }),

  /** «القواعد الظاهرة على هذا الجهاز»: the sign-in list of the device this is done on. */
  device: adminProcedure.query(({ ctx }) => ({ keys: deviceDatabases(ctx.req) })),
  setDevice: adminProcedure.input(z.object({ keys: z.array(key).max(200) })).mutation(({ ctx, input }) => {
    const known = new Set(databases().map((d) => d.key));
    const keys = [...new Set(input.keys)].filter((k) => known.has(k));
    if (keys.length === 0) refuse(new Error('اختر قاعدة واحدة على الأقل'));
    setDeviceDatabases(ctx.req, ctx.res, keys);
    audit(ctx, 'device list', keys.join(','));
    return { keys };
  }),

  remove: adminProcedure.input(z.object({ key })).mutation(async ({ ctx, input }) => {
    if (input.key === currentDatabase()) refuse(new Error('لا يمكن إزالة القاعدة التي تعمل عليها الآن'));
    await removeFromList(input.key).catch(refuse);
    audit(ctx, 'removed from the list', input.key);
    return { ok: true };
  }),
});
