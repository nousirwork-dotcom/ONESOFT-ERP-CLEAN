import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { APPS, isLicensed } from '../../../client-app/src/shared/lib/apps.js';
import { closedFor, hiddenApps, hideApps, licensedModules } from '../lib/apps.js';
import { protectedProcedure, router } from '../trpc.js';

export const appsRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => { const modules = licensedModules(); const hidden = await hiddenApps(ctx.user.orgId); const closed = await closedFor(ctx.user.orgId); return APPS.map((app) => ({ id: app.id, licensed: isLicensed(app, modules), hidden: hidden.includes(app.id), open: !closed.includes(app.id) })); }),
  /** Hides an app of this company, or shows it again. Its data stays. */
  setShown: protectedProcedure.input(z.object({ id: z.string().max(50), shown: z.boolean() })).mutation(async ({ ctx, input }) => {
    const app = APPS.find((one) => one.id === input.id); if (!app || !isLicensed(app, licensedModules())) throw new TRPCError({ code: 'BAD_REQUEST', message: 'هذا التطبيق غير مشمول في الترخيص' });
    const hidden = (await hiddenApps(ctx.user.orgId)).filter((one) => one !== app.id); await hideApps(ctx.user.orgId, input.shown ? hidden : [...hidden, app.id]); return { success: true };
  }),
});
