import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { ENV } from '../env.js';
import { allowLan, allowVpn, firewallCommand, lanAddresses, lanAllowed, setFirewall, setVpnFirewall, vpnAddresses, vpnAllowed, vpnFirewallCommand } from '../lib/lanAccess.js';
import { protectedProcedure, router } from '../trpc.js';

const admin = (role: string) => { if (role !== 'admin' && role !== 'superadmin') throw new TRPCError({ code: 'FORBIDDEN', message: 'هذا الإعداد متاح لمدير النظام فقط' }); };

/** Signing in from tablets and other computers of the shop. */
export const lanAccessRouter = router({
  get: protectedProcedure.query(async ({ ctx }) => { admin(ctx.user.role); return { allowed: await lanAllowed(ctx.user.orgId), addresses: lanAddresses(), /** In development the program is not open to the network. */ installed: ENV.nodeEnv === 'production', command: firewallCommand(),
    vpn: { allowed: await vpnAllowed(ctx.user.orgId), addresses: vpnAddresses(), command: vpnFirewallCommand() } }; }),
  set: protectedProcedure.input(z.object({ allowed: z.boolean() })).mutation(async ({ ctx, input }) => { admin(ctx.user.role); await allowLan(ctx.user.orgId, input.allowed); return { firewall: await setFirewall(input.allowed) }; }),
  /** Devices of a VPN (Radmin, Tailscale): a branch or the owner's home. */
  setVpn: protectedProcedure.input(z.object({ allowed: z.boolean() })).mutation(async ({ ctx, input }) => { admin(ctx.user.role); await allowVpn(ctx.user.orgId, input.allowed); return { firewall: await setVpnFirewall(input.allowed) }; }),
});
