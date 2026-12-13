import { z } from 'zod';
import { protectedProcedure, router } from '../trpc.js';
import { clearLog, integrityChecks, logCounts, LOGS, maintenanceHistory, type LogKey } from '../services/maintenance.js';

/** «الصيانة والإصلاح»: log clearing and the data integrity test; for administrators. */
const admin = (role?: string) => { if (role !== 'superadmin' && role !== 'admin') throw new Error('يتطلب صلاحية مدير النظام'); };
const logKey = z.enum(Object.keys(LOGS) as [LogKey, ...LogKey[]]);

export const maintenanceRouter = router({
  logs: protectedProcedure.query(async ({ ctx }) => { admin(ctx.user?.role); return logCounts(ctx.user.orgId); }),
  clearLog: protectedProcedure
    .input(z.object({ key: logKey, before: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable() }))
    .mutation(async ({ ctx, input }) => {
      admin(ctx.user?.role);
      return clearLog(ctx.user.orgId, { id: ctx.user.id, name: (ctx.user as { name?: string; username?: string }).name ?? (ctx.user as { username?: string }).username }, input.key, input.before);
    }),
  history: protectedProcedure.query(async ({ ctx }) => { admin(ctx.user?.role); return maintenanceHistory(); }),
  integrity: protectedProcedure.mutation(async ({ ctx }) => { admin(ctx.user?.role); return integrityChecks(ctx.user.orgId); }),
});
