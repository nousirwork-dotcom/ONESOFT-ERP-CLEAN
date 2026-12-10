import { TRPCError } from '@trpc/server';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { protectedProcedure, router } from '../trpc.js';
import { db } from '../db.js';
import { isTemplate } from '../lib/variants.js';

/**
 * Combos: a meal sold at its own price, made of one product chosen from each of its groups.
 * The meal is a service; what it is made of is taken from the stock of the products chosen,
 * each with its share of the price. Its products carry the meal's tax, so the sum is the meal's.
 */
const id = z.number().int().positive();
const n = (value: unknown) => Number(value ?? 0);
const refuse = (message: string, code: 'BAD_REQUEST' | 'NOT_FOUND' | 'CONFLICT' = 'BAD_REQUEST') => new TRPCError({ code, message });
type Client = Pick<typeof db, 'execute'>;
const rows = async (client: Client, query: ReturnType<typeof sql>) => (await client.execute(query)).rows as Array<Record<string, unknown>>;

export type ComboItem = { productId: number; name: string; extra: number };
export type ComboGroup = { id: number; name: string; items: ComboItem[] };

export async function comboGroupsOf(client: Client, orgId: number): Promise<ComboGroup[]> {
  const list = await rows(client, sql`SELECT g.id, g.name, COALESCE((SELECT json_agg(json_build_object('productId', i.product_id, 'name', p.name, 'extra', i.extra_price) ORDER BY i.sort, i.id) FROM combo_group_items i JOIN products p ON p.id = i.product_id WHERE i.group_id = g.id), '[]') AS items
    FROM combo_groups g WHERE g.org_id = ${orgId} ORDER BY g.sort, g.id`);
  return list.map((g) => ({ id: n(g.id), name: String(g.name), items: (g.items as Array<Record<string, unknown>>).map((i) => ({ productId: n(i.productId), name: String(i.name), extra: n(i.extra) })) }));
}

/** The groups of each combo product, in their order. */
export async function combosOf(client: Client, orgId: number): Promise<Map<number, ComboGroup[]>> {
  const groups = new Map((await comboGroupsOf(client, orgId)).map((g) => [g.id, g]));
  const out = new Map<number, ComboGroup[]>();
  for (const l of await rows(client, sql`SELECT product_id, group_id FROM product_combo_lines WHERE org_id = ${orgId} ORDER BY sort, id`)) {
    const g = groups.get(n(l.group_id)); if (!g?.items.length) continue; const list = out.get(n(l.product_id)) ?? []; list.push(g); out.set(n(l.product_id), list);
  }
  return out;
}

const groupInput = z.object({ id: id.optional(), name: z.string().trim().min(1, 'أدخل اسم المجموعة').max(100), items: z.array(z.object({ productId: id, extra: z.number().min(0).max(1e9).default(0) })).min(1, 'أضف صنفًا واحدًا على الأقل').max(100) });

export const combosRouter = router({
  list: protectedProcedure.query(({ ctx }) => comboGroupsOf(db, ctx.user.orgId)),
  save: protectedProcedure.input(groupInput).mutation(({ ctx, input }) => db.transaction(async (tx) => {
    const { orgId } = ctx.user; const ids = input.items.map((i) => i.productId);
    if (new Set(ids).size !== ids.length) throw refuse('الصنف مكرر في المجموعة');
    const [same] = await rows(tx, sql`SELECT id FROM combo_groups WHERE org_id = ${orgId} AND name = ${input.name} AND id <> ${input.id ?? 0}`); if (same) throw refuse('اسم المجموعة مستخدم', 'CONFLICT');
    const found = await rows(tx, sql`SELECT p.id, p.name, ${isTemplate(sql`p.id`)} AS template, EXISTS (SELECT 1 FROM product_combo_lines l WHERE l.product_id = p.id) AS combo FROM products p WHERE p.org_id = ${orgId} AND p.id = ANY(${`{${ids.join(',')}}`}::int[])`);
    if (found.length !== ids.length) throw refuse('صنف غير موجود', 'NOT_FOUND');
    const bad = found.find((p) => p.template || p.combo); if (bad) throw refuse(`«${String(bad.name)}» ${bad.template ? 'له متغيرات: اختر المتغيّر' : 'تركيبة: لا تكون داخل تركيبة'}`);
    let groupId = input.id;
    if (groupId) { const [own] = await rows(tx, sql`SELECT id FROM combo_groups WHERE id = ${groupId} AND org_id = ${orgId}`); if (!own) throw refuse('المجموعة غير موجودة', 'NOT_FOUND'); await tx.execute(sql`UPDATE combo_groups SET name = ${input.name} WHERE id = ${groupId}`); await tx.execute(sql`DELETE FROM combo_group_items WHERE group_id = ${groupId}`); }
    else { const [{ s }] = await rows(tx, sql`SELECT COALESCE(max(sort), 0) + 1 AS s FROM combo_groups WHERE org_id = ${orgId}`); groupId = n((await rows(tx, sql`INSERT INTO combo_groups (org_id, name, sort) VALUES (${orgId}, ${input.name}, ${s}) RETURNING id`))[0].id); }
    for (const [sort, i] of input.items.entries()) await tx.execute(sql`INSERT INTO combo_group_items (org_id, group_id, product_id, extra_price, sort) VALUES (${orgId}, ${groupId}, ${i.productId}, ${i.extra}, ${sort})`);
    return { id: groupId };
  })),
  remove: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    const [used] = await rows(db, sql`SELECT p.name FROM product_combo_lines l JOIN products p ON p.id = l.product_id WHERE l.group_id = ${input.id} AND l.org_id = ${ctx.user.orgId} LIMIT 1`);
    if (used) throw refuse(`المجموعة في التركيبة «${String(used.name)}»: أزلها منها أولًا`, 'CONFLICT');
    await db.execute(sql`DELETE FROM combo_groups WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`); return { success: true };
  }),
  ofProduct: protectedProcedure.input(z.object({ productId: id })).query(async ({ ctx, input }) => (await rows(db, sql`SELECT group_id FROM product_combo_lines WHERE product_id = ${input.productId} AND org_id = ${ctx.user.orgId} ORDER BY sort, id`)).map((r) => n(r.group_id))),
  /** Makes a product a combo of these groups (none: no longer a combo). */
  saveProduct: protectedProcedure.input(z.object({ productId: id, groupIds: z.array(id).max(20) })).mutation(({ ctx, input }) => db.transaction(async (tx) => {
    const { orgId } = ctx.user;
    const [p] = await rows(tx, sql`SELECT p.id, p.item_type, p.tax_id, ${isTemplate(sql`p.id`)} AS template, p.variant_of FROM products p WHERE p.id = ${input.productId} AND p.org_id = ${orgId}`); if (!p) throw refuse('الصنف غير موجود', 'NOT_FOUND');
    if (new Set(input.groupIds).size !== input.groupIds.length) throw refuse('المجموعة مكررة في التركيبة');
    if (input.groupIds.length) {
      if (p.template || p.variant_of) throw refuse('الصنف الذي له متغيرات لا يكون تركيبة');
      if (p.item_type !== 'service') throw refuse('اجعل نوع الصنف «خدمة» أولًا: التركيبة لا رصيد لها، والمخزون يُصرف من أصنافها');
      const [inside] = await rows(tx, sql`SELECT 1 FROM combo_group_items WHERE product_id = ${input.productId} LIMIT 1`); if (inside) throw refuse('الصنف داخل مجموعة تركيبات: لا يكون تركيبة');
      const groups = await rows(tx, sql`SELECT id FROM combo_groups WHERE org_id = ${orgId} AND id = ANY(${`{${input.groupIds.join(',')}}`}::int[])`); if (groups.length !== input.groupIds.length) throw refuse('المجموعة غير موجودة', 'NOT_FOUND');
      // Its products carry its tax, so its price splits among them as it is.
      const [other] = await rows(tx, sql`SELECT p.name FROM combo_group_items i JOIN products p ON p.id = i.product_id WHERE i.group_id = ANY(${`{${input.groupIds.join(',')}}`}::int[]) AND p.tax_id IS DISTINCT FROM ${p.tax_id ?? null} LIMIT 1`);
      if (other) throw refuse(`ضريبة «${String(other.name)}» تختلف عن ضريبة التركيبة: اجعل ضريبة التركيبة وأصنافها واحدة`);
    }
    await tx.execute(sql`DELETE FROM product_combo_lines WHERE product_id = ${input.productId} AND org_id = ${orgId}`);
    for (const [sort, g] of input.groupIds.entries()) await tx.execute(sql`INSERT INTO product_combo_lines (org_id, product_id, group_id, sort) VALUES (${orgId}, ${input.productId}, ${g}, ${sort})`);
    return { success: true };
  })),
});
