import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { ENV } from '../env.js';
import { allowLan, firewallCommand, lanAddresses, lanAllowed, setFirewall } from '../lib/lanAccess.js';
import { protectedProcedure, router } from '../trpc.js';

const admin = (role: string) => { if (role !== 'admin' && role !== 'superadmin') throw new TRPCError({ code: 'FORBIDDEN', message: 'هذا الإعداد متاح لمدير النظام فقط' }); };

/** Signing in from tablets and other computers of the shop. */
export const lanAccessRouter = router({
  get: protectedProcedure.query(async ({ ctx }) => { admin(ctx.user.role); return { allowed: await lanAllowed(ctx.user.orgId), addresses: lanAddresses(), /** In development the program is not open to the network. */ installed: ENV.nodeEnv === 'production', command: firewallCommand() }; }),
  set: protectedProcedure.input(z.object({ allowed: z.boolean() })).mutation(async ({ ctx, input }) => { admin(ctx.user.role); await allowLan(ctx.user.orgId, input.allowed); return { firewall: await setFirewall(input.allowed) }; }),
});
