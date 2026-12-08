import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { protectedProcedure, router } from '../trpc.js';
import { db } from '../db.js';
import { customerTiers, discountRules, discountSettings, discountsFor, KINDS, settingsSchema, STATES, termsSchemas } from '../services/discounts.js';
import { pointsToSpend } from '../services/loyalty.js';

const id = z.number().int().positive();

/** The discounts screen, and the invoice's automatic discounts. */
export const discountsRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    const { rows } = await db.execute(sql`
      SELECT rule_id, count(DISTINCT invoice_id)::int AS uses, sum(amount) AS amount FROM discount_uses WHERE org_id = ${ctx.user.orgId} GROUP BY rule_id`);
    const used = new Map(rows.map((row) => [Number(row.rule_id), row]));
    return (await discountRules(ctx.user.orgId)).map((rule) => ({ ...rule, uses: Number(used.get(rule.id)?.uses ?? 0), given: Number(used.get(rule.id)?.amount ?? 0) }));
  }),

  save: protectedProcedure.input(z.object({
    id: id.optional(), name: z.string().trim().min(1).max(200), kind: z.enum(KINDS), state: z.enum(STATES), terms: z.record(z.string(), z.unknown()),
  })).mutation(async ({ ctx, input }) => {
    const { orgId } = ctx.user;
    const parsed = termsSchemas[input.kind].safeParse(input.terms);
    if (!parsed.success) throw new Error(parsed.error.issues[0].message);
    if ('code' in parsed.data) {
      const { rows: [same] } = await db.execute(sql`
        SELECT name FROM discount_rules WHERE org_id = ${orgId} AND kind = 'coupon' AND upper(terms ->> 'code') = upper(${parsed.data.code}) AND id <> ${input.id ?? 0}`);
      if (same) throw new Error(`كود الكوبون مستخدم في «${same.name}»`);
    }
    const terms = JSON.stringify(parsed.data);
    const { rows: [row] } = await db.execute(input.id
      ? sql`UPDATE discount_rules SET name = ${input.name}, state = ${input.state}, terms = ${terms}::jsonb, updated_by = ${ctx.user.id}, updated_at = now()
          WHERE id = ${input.id} AND org_id = ${orgId} AND kind = ${input.kind} RETURNING id`
      : sql`INSERT INTO discount_rules (org_id, name, kind, state, terms, updated_by)
          VALUES (${orgId}, ${input.name}, ${input.kind}, ${input.state}, ${terms}::jsonb, ${ctx.user.id}) RETURNING id`);
    if (!row) throw new Error('الخصم غير موجود');
    return { id: Number(row.id) };
  }),

  remove: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    await db.execute(sql`DELETE FROM discount_rules WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`);
    return { success: true };
  }),

  settings: protectedProcedure.query(({ ctx }) => discountSettings(ctx.user.orgId)),
  saveSettings: protectedProcedure.input(settingsSchema).mutation(async ({ ctx, input }) => {
    await db.execute(sql`
      INSERT INTO discount_settings (org_id, settings) VALUES (${ctx.user.orgId}, ${JSON.stringify(input)}::jsonb)
      ON CONFLICT (org_id) DO UPDATE SET settings = EXCLUDED.settings`);
    return { success: true };
  }),

  log: protectedProcedure.query(async ({ ctx }) => {
    const { rows } = await db.execute(sql`
      SELECT u.id, u.rule_name AS name, u.amount, s.invoice_number AS number, to_char(s.invoice_date, 'YYYY-MM-DD') AS day, s.customer_name AS customer, e.name AS "user"
      FROM discount_uses u JOIN sales_invoices s ON s.id = u.invoice_id LEFT JOIN users e ON e.id = s.user_id
      WHERE u.org_id = ${ctx.user.orgId} ORDER BY u.id DESC LIMIT 300`);
    return rows as Array<{ id: number; name: string; amount: string; number: string; day: string; customer: string | null; user: string | null }>;
  }),

  /** Which purchase tier each customer is in. */
  tiers: protectedProcedure.query(({ ctx }) => customerTiers(ctx.user.orgId)),

  /** The automatic discount of each line of a sale being written. */
  calculate: protectedProcedure.input(z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}/), warehouseId: id.nullable(), customerId: id.nullable(), coupon: z.string().max(40).nullable(),
    rate: z.number().positive(), invoiceId: id.nullable(), points: z.number().int().min(0).default(0),
    lines: z.array(z.object({ productId: id.nullable(), quantity: z.number(), price: z.number() })).max(500),
  })).query(async ({ ctx, input }) => {
    const { date, warehouseId, customerId, coupon, rate, invoiceId, lines } = input;
    const points = await pointsToSpend(ctx.user.orgId, customerId, input.points, invoiceId);
    const result = await discountsFor(ctx.user.orgId, { date: date.slice(0, 10), warehouseId, customerId, coupon, rate, invoiceId, points: points.value, userId: ctx.user.id }, lines as Array<{ productId: number | null; quantity: number; price: number }>);
    return { couponError: result.couponError, pointsError: points.error, free: result.free.map(({ productId, quantity, name }) => ({ productId, quantity, name })), lines: result.lines.map((line) => ({ percent: line.percent, names: line.sources.map((source) => source.name) })) };
  }),
});
