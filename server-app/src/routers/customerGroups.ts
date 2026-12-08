import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { protectedProcedure, router } from '../trpc.js';
import { db } from '../db.js';

const id = z.number().int().positive();

/** Customer groups (wholesale, gold...), each customer in one, for discounts to name. */
export const customerGroupsRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    const { rows } = await db.execute(sql`
      SELECT g.id, g.name, COALESCE(json_agg(c.id) FILTER (WHERE c.id IS NOT NULL), '[]') AS customers
      FROM customer_groups g LEFT JOIN customers c ON c.group_id = g.id AND c.is_active
      WHERE g.org_id = ${ctx.user.orgId} GROUP BY g.id ORDER BY g.name`);
    return rows as Array<{ id: number; name: string; customers: number[] }>;
  }),

  /** Saves the name and exactly these customers; one who was in another group moves. */
  save: protectedProcedure.input(z.object({ id: id.optional(), name: z.string().trim().min(1, 'اكتب اسم المجموعة').max(200), customers: z.array(id).max(20000) }))
    .mutation(({ ctx, input }) => db.transaction(async (tx) => {
      const { orgId } = ctx.user;
      const { rows: [same] } = await tx.execute(sql`SELECT id FROM customer_groups WHERE org_id = ${orgId} AND name = ${input.name} AND id <> ${input.id ?? 0}`);
      if (same) throw new Error('فيه مجموعة بنفس الاسم');
      const { rows: [group] } = await tx.execute(input.id
        ? sql`UPDATE customer_groups SET name = ${input.name} WHERE id = ${input.id} AND org_id = ${orgId} RETURNING id`
        : sql`INSERT INTO customer_groups (org_id, name) VALUES (${orgId}, ${input.name}) RETURNING id`);
      if (!group) throw new Error('المجموعة غير موجودة');
      const members = sql`${`{${input.customers.join(',')}}`}::int[]`;
      await tx.execute(sql`UPDATE customers SET group_id = NULL WHERE org_id = ${orgId} AND group_id = ${group.id} AND id <> ALL(${members})`);
      await tx.execute(sql`UPDATE customers SET group_id = ${group.id} WHERE org_id = ${orgId} AND id = ANY(${members})`);
      return { id: Number(group.id) };
    })),

  remove: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    // A rule left without its only group would open to every customer.
    const { rows: [rule] } = await db.execute(sql`SELECT name FROM discount_rules WHERE org_id = ${ctx.user.orgId} AND terms -> 'customerGroups' @> ${JSON.stringify([input.id])}::jsonb LIMIT 1`);
    if (rule) throw new Error(`المجموعة مستخدمة في الخصم «${rule.name}». شيلها منه الأول`);
    await db.execute(sql`DELETE FROM customer_groups WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`);
    return { success: true };
  }),
});
