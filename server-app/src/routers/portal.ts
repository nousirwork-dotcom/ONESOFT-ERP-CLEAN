import { TRPCError } from '@trpc/server';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { protectedProcedure, router } from '../trpc.js';
import { db } from '../db.js';
import { customerLink, isListening, makeLink, portalOf, portalSettings, savePortal } from '../services/customerPortal.js';
import { addressOf } from '../services/messageChannels.js';

const customer = z.object({ customerId: z.number().int().positive() });
const told = <T>(work: Promise<T>): Promise<T> => work.catch((error) => { throw new TRPCError({ code: 'BAD_REQUEST', message: error instanceof Error ? error.message : String(error) }); });

/** The customers' own page: its settings, and each one's private link. */
export const portalRouter = router({
  settings: protectedProcedure.query(async ({ ctx }) => {
    const settings = await portalOf(ctx.user.orgId);
    return { ...settings, running: settings.enabled && isListening(settings.port) };
  }),
  saveSettings: protectedProcedure.input(portalSettings).mutation(async ({ ctx, input }) => { await told(savePortal(ctx.user.orgId, input)); return { success: true }; }),

  customers: protectedProcedure.query(async ({ ctx }) => {
    const { rows } = await db.execute(sql`
      SELECT c.id, c.name, COALESCE(NULLIF(c.whatsapp_phone, ''), c.phone, '') AS phone, COALESCE(l.is_active, false) AS "hasLink", COALESCE(l.visits, 0) AS visits, to_char(l.last_seen_at, 'YYYY-MM-DD HH24:MI') AS "lastSeen"
      FROM customers c LEFT JOIN customer_portal_links l ON l.customer_id = c.id WHERE c.org_id = ${ctx.user.orgId} AND c.is_active ORDER BY l.is_active DESC NULLS LAST, c.name`);
    return rows as Array<{ id: number; name: string; phone: string; hasLink: boolean; visits: number; lastSeen: string | null }>;
  }),
  link: protectedProcedure.input(customer).query(async ({ ctx, input }) => {
    const [url, settings, { rows: [row] }] = await Promise.all([customerLink(ctx.user.orgId, input.customerId), portalOf(ctx.user.orgId),
      db.execute(sql`SELECT c.name, c.phone, c.whatsapp_phone, o.name AS company FROM customers c JOIN organizations o ON o.id = c.org_id WHERE c.id = ${input.customerId} AND c.org_id = ${ctx.user.orgId}`)]);
    if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'العميل غير موجود' });
    const whatsapp = addressOf('whatsapp', String(row.whatsapp_phone || row.phone || ''));
    const text = `عزيزي ${row.name}،\nتقدر تشوف كشف حسابك وتطبع فواتيرك من الرابط ده:\n${url}\n\n${row.company}`;
    return {
      url, enabled: settings.enabled, isPublic: !!settings.publicUrl, needsPhone: settings.askPhone && ![row.phone, row.whatsapp_phone].some((phone) => String(phone ?? '').replace(/\D/g, '').length >= 7),
      whatsappUrl: url && whatsapp ? `https://wa.me/${whatsapp}?text=${encodeURIComponent(text)}` : null,
    };
  }),
  makeLink: protectedProcedure.input(customer).mutation(async ({ ctx, input }) => ({ url: await told(makeLink(ctx.user.orgId, input.customerId, ctx.user.id)) })),
  closeLink: protectedProcedure.input(customer).mutation(async ({ ctx, input }) => {
    await db.execute(sql`UPDATE customer_portal_links SET is_active = false WHERE customer_id = ${input.customerId} AND org_id = ${ctx.user.orgId}`);
    return { success: true };
  }),
});
