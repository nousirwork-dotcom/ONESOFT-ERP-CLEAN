import { limitsFor } from '../lib/productLimits.js';
import { TRPCError } from '@trpc/server';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { protectedProcedure, router } from '../trpc.js';
import { db } from '../db.js';

/**
 * Product attributes. One that makes no variant is a choice made when selling, with an extra price
 * (side dishes, extras). One that makes variants (size, colour) turns its product into a template:
 * each combination of values is a product of its own, with its code, barcode, price and stock,
 * made at once ("instant") or when first sold or bought ("dynamic").
 */
const id = z.number().int().positive();
const n = (value: unknown) => Number(value ?? 0);
const refuse = (message: string, code: 'BAD_REQUEST' | 'NOT_FOUND' | 'CONFLICT' = 'BAD_REQUEST') => new TRPCError({ code, message });
type Client = Pick<typeof db, 'execute'>;
const rows = async (client: Client, query: ReturnType<typeof sql>) => (await client.execute(query)).rows as Array<Record<string, unknown>>;
/** The most combinations a template may have: more is a mistake, or a catalogue for another tool. */
const MOST_VARIANTS = 300;

export type AttributeValue = { id: number; name: string; extra: number; color: string };
export type Attribute = { id: number; name: string; display: 'radio' | 'pills' | 'select' | 'color' | 'multi'; createVariant: 'never' | 'instant' | 'dynamic'; values: AttributeValue[] };
/** A product's attribute, with the values it takes. */
export type ProductOption = Attribute & { required: boolean };

export async function attributesOf(client: Client, orgId: number): Promise<Attribute[]> {
  const list = await rows(client, sql`SELECT a.*, COALESCE((SELECT json_agg(json_build_object('id', v.id, 'name', v.name, 'extra', v.extra_price, 'color', v.color) ORDER BY v.sort, v.id) FROM product_attribute_values v WHERE v.attribute_id = a.id), '[]') AS vals
    FROM product_attributes a WHERE a.org_id = ${orgId} ORDER BY a.sort, a.id`);
  return list.map((a) => ({ id: n(a.id), name: String(a.name), display: a.display as Attribute['display'], createVariant: a.create_variant as Attribute['createVariant'],
    values: (a.vals as Array<Record<string, unknown>>).map((v) => ({ id: n(v.id), name: String(v.name), extra: n(v.extra), color: String(v.color ?? '') })) }));
}

/** The attributes of these products, each with the values it takes, by product. */
export async function optionsOf(client: Client, orgId: number, productIds?: number[]): Promise<Map<number, ProductOption[]>> {
  const all = new Map((await attributesOf(client, orgId)).map((a) => [a.id, a]));
  const lines = await rows(client, sql`SELECT product_id, attribute_id, required, value_ids FROM product_attribute_lines WHERE org_id = ${orgId}
    ${productIds ? sql`AND product_id = ANY(${`{${productIds.join(',') || 0}}`}::int[])` : sql``} ORDER BY sort, id`);
  const out = new Map<number, ProductOption[]>();
  for (const l of lines) {
    const a = all.get(n(l.attribute_id)); if (!a) continue; const allowed = (l.value_ids as number[] | null) ?? [];
    const values = allowed.length ? a.values.filter((v) => allowed.includes(v.id)) : a.values; if (!values.length) continue;
    const list = out.get(n(l.product_id)) ?? []; list.push({ ...a, values, required: !!l.required || a.createVariant !== 'never' }); out.set(n(l.product_id), list);
  }
  return out;
}

async function ownProduct(client: Client, orgId: number, productId: number) {
  const [p] = await rows(client, sql`SELECT id, code, name, variant_of FROM products WHERE id = ${productId} AND org_id = ${orgId}`);
  if (!p) throw refuse('الصنف غير موجود', 'NOT_FOUND');
  if (p.variant_of) throw refuse('هذا الصنف متغيّر من صنف آخر: تُحدد الخصائص في الصنف الأصلي');
  return { id: n(p.id), code: String(p.code ?? ''), name: String(p.name) };
}

/** The columns a variant copies from its template: all but what makes it itself. */
let copied: string[] | null = null;
async function copiedColumns(client: Client) {
  if (copied) return copied;
  const own = new Set(['id', 'code', 'name', 'barcode', 'sale_price', 'variant_of', 'variant_values', 'picture_at', 'created_at', 'updated_at']);
  copied = (await rows(client, sql`SELECT column_name FROM information_schema.columns WHERE table_name = 'products' AND table_schema = current_schema() ORDER BY ordinal_position`)).map((c) => String(c.column_name)).filter((c) => !own.has(c));
  return copied;
}

/** The variant of a template for one value of each of its variant attributes: found, or made now. */
export async function variantFor(client: Client, orgId: number, templateId: number, valueIds: number[]): Promise<{ id: number; made: boolean }> {
  const template = await ownProduct(client, orgId, templateId);
  const options = ((await optionsOf(client, orgId, [templateId])).get(templateId) ?? []).filter((o) => o.createVariant !== 'never');
  if (!options.length) throw refuse(`الصنف ${template.name} ليس له خصائص تُنشئ متغيرات`);
  const chosen = options.map((o) => { const v = o.values.find((x) => valueIds.includes(x.id)); if (!v) throw refuse(`اختر «${o.name}»`); return v; });
  const key = `{${chosen.map((v) => v.id).join(',')}}`;
  const [found] = await rows(client, sql`SELECT id FROM products WHERE variant_of = ${templateId} AND variant_values = ${key}::int[]`);
  if (found) return { id: n(found.id), made: false };
  await client.execute(sql`SELECT pg_advisory_xact_lock(7151, ${templateId})`);
  const [again] = await rows(client, sql`SELECT id FROM products WHERE variant_of = ${templateId} AND variant_values = ${key}::int[]`);
  if (again) return { id: n(again.id), made: false };
  const [{ c }] = await rows(client, sql`SELECT count(*) AS c FROM products WHERE variant_of = ${templateId}`); if (n(c) >= MOST_VARIANTS) throw refuse(`للصنف ${MOST_VARIANTS} متغيّر، وهو الحد`);
  // Its code: the template's, then the next free number.
  let next = n(c) + 1; let code = '';
  for (;; next++) { code = `${template.code || template.id}-${String(next).padStart(2, '0')}`; const [used] = await rows(client, sql`SELECT 1 FROM products WHERE org_id = ${orgId} AND code = ${code}`); if (!used) break; }
  const columns = await copiedColumns(client); const list = sql.raw(columns.map((c) => `"${c}"`).join(', '));
  const extra = chosen.reduce((sum, v) => sum + v.extra, 0); const name = `${template.name} (${chosen.map((v) => v.name).join('، ')})`.slice(0, 255);
  const [made] = await rows(client, sql`INSERT INTO products (${list}, code, name, barcode, sale_price, variant_of, variant_values)
    SELECT ${list}, ${code}, ${name}, '', COALESCE(sale_price, 0) + ${extra}, ${templateId}, ${key}::int[] FROM products WHERE id = ${templateId} RETURNING id`);
  return { id: n(made.id), made: true };
}

/** Every combination of a template's variant attributes: made now, for those that make them at once. */
async function makeInstant(client: Client, orgId: number, templateId: number) {
  const options = ((await optionsOf(client, orgId, [templateId])).get(templateId) ?? []).filter((o) => o.createVariant !== 'never');
  if (!options.length || options.some((o) => o.createVariant !== 'instant')) return 0;
  const count = options.reduce((product, o) => product * o.values.length, 1); if (count > MOST_VARIANTS) throw refuse(`التوليفات ${count} أكثر من الحد (${MOST_VARIANTS})`);
  let combos: number[][] = [[]]; for (const o of options) combos = combos.flatMap((c) => o.values.map((v) => [...c, v.id]));
  let made = 0; for (const combo of combos) if ((await variantFor(client, orgId, templateId, combo)).made) made++;
  return made;
}

const attributeInput = z.object({
  id: id.optional(), name: z.string().trim().min(1, 'أدخل اسم الخاصية').max(100), display: z.enum(['radio', 'pills', 'select', 'color', 'multi']).default('pills'), createVariant: z.enum(['never', 'instant', 'dynamic']).default('never'),
  values: z.array(z.object({ id: id.optional(), name: z.string().trim().min(1, 'أدخل اسم القيمة').max(100), extra: z.number().min(0).max(1e9).default(0), color: z.string().max(20).default('') })).max(200),
});

export const attributesRouter = router({
  list: protectedProcedure.query(({ ctx }) => attributesOf(db, ctx.user.orgId)),
  save: protectedProcedure.input(attributeInput).mutation(({ ctx, input }) => db.transaction(async (tx) => {
    const { orgId } = ctx.user;
    if (input.display === 'multi' && input.createVariant !== 'never') throw refuse('الاختيار المتعدد لا يُنشئ متغيرات: كل متغيّر قيمة واحدة من كل خاصية');
    if (new Set(input.values.map((v) => v.name)).size !== input.values.length) throw refuse('توجد قيمة مكررة');
    const [same] = await rows(tx, sql`SELECT id FROM product_attributes WHERE org_id = ${orgId} AND name = ${input.name} AND id <> ${input.id ?? 0}`); if (same) throw refuse('اسم الخاصية مستخدم', 'CONFLICT');
    let attributeId = input.id;
    if (attributeId) {
      const [was] = await rows(tx, sql`SELECT create_variant FROM product_attributes WHERE id = ${attributeId} AND org_id = ${orgId} FOR UPDATE`); if (!was) throw refuse('الخاصية غير موجودة', 'NOT_FOUND');
      const [usedBy] = await rows(tx, sql`SELECT p.name FROM products p JOIN product_attribute_values v ON v.id = ANY(p.variant_values) WHERE v.attribute_id = ${attributeId} AND p.org_id = ${orgId} LIMIT 1`);
      if (usedBy && (was.create_variant === 'never') !== (input.createVariant === 'never')) throw refuse(`للخاصية متغيرات مثل «${String(usedBy.name)}»: لا يتغير إنشاء المتغيّر فيها`, 'CONFLICT');
      await tx.execute(sql`UPDATE product_attributes SET name = ${input.name}, display = ${input.display}, create_variant = ${input.createVariant} WHERE id = ${attributeId}`);
    } else {
      const [{ s }] = await rows(tx, sql`SELECT COALESCE(max(sort), 0) + 1 AS s FROM product_attributes WHERE org_id = ${orgId}`);
      attributeId = n((await rows(tx, sql`INSERT INTO product_attributes (org_id, name, display, create_variant, sort) VALUES (${orgId}, ${input.name}, ${input.display}, ${input.createVariant}, ${s}) RETURNING id`))[0].id);
    }
    const kept = input.values.flatMap((v) => (v.id ? [v.id] : []));
    const gone = await rows(tx, sql`SELECT v.id, v.name FROM product_attribute_values v WHERE v.attribute_id = ${attributeId} ${kept.length ? sql`AND v.id <> ALL(${`{${kept.join(',')}}`}::int[])` : sql``}`);
    for (const g of gone) { const [usedBy] = await rows(tx, sql`SELECT name FROM products WHERE org_id = ${orgId} AND ${n(g.id)} = ANY(variant_values) LIMIT 1`); if (usedBy) throw refuse(`القيمة «${String(g.name)}» في المتغيّر «${String(usedBy.name)}»: لا تُحذف`, 'CONFLICT'); }
    if (gone.length) await tx.execute(sql`DELETE FROM product_attribute_values WHERE id = ANY(${`{${gone.map((g) => n(g.id)).join(',')}}`}::int[])`);
    for (const [sort, v] of input.values.entries()) {
      if (v.id) await tx.execute(sql`UPDATE product_attribute_values SET name = ${v.name}, extra_price = ${v.extra}, color = ${v.color}, sort = ${sort} WHERE id = ${v.id} AND attribute_id = ${attributeId}`);
      else await tx.execute(sql`INSERT INTO product_attribute_values (org_id, attribute_id, name, extra_price, color, sort) VALUES (${orgId}, ${attributeId}, ${v.name}, ${v.extra}, ${v.color}, ${sort})`);
    }
    return { id: attributeId };
  })),
  remove: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    const [usedBy] = await rows(db, sql`SELECT p.name FROM products p JOIN product_attribute_values v ON v.id = ANY(p.variant_values) WHERE v.attribute_id = ${input.id} AND p.org_id = ${ctx.user.orgId} LIMIT 1`);
    if (usedBy) throw refuse(`للخاصية متغيرات مثل «${String(usedBy.name)}»: لا تُحذف`, 'CONFLICT');
    await db.execute(sql`DELETE FROM product_attributes WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`); return { success: true };
  }),
  /** A product's attributes, and its variants when it is a template. */
  ofProduct: protectedProcedure.input(z.object({ productId: id })).query(async ({ ctx, input }) => {
    const { orgId } = ctx.user;
    const lines = (await rows(db, sql`SELECT attribute_id, required, value_ids FROM product_attribute_lines WHERE product_id = ${input.productId} AND org_id = ${orgId} ORDER BY sort, id`)).map((l) => ({ attributeId: n(l.attribute_id), required: !!l.required, valueIds: ((l.value_ids as number[] | null) ?? []).map(Number) }));
    const variants = (await rows(db, sql`SELECT p.id, p.code, p.name, p.barcode, p.sale_price, (SELECT sum(i.quantity) FROM inventory i WHERE i.product_id = p.id) AS stock FROM products p WHERE p.variant_of = ${input.productId} AND p.org_id = ${orgId} ORDER BY p.code`))
      .map((p) => ({ id: n(p.id), code: String(p.code ?? ''), name: String(p.name), barcode: String(p.barcode ?? ''), price: n(p.sale_price), stock: n(p.stock) }));
    const [p] = await rows(db, sql`SELECT variant_of FROM products WHERE id = ${input.productId} AND org_id = ${orgId}`);
    return { lines, variants, variantOf: p?.variant_of ? n(p.variant_of) : null };
  }),
  saveProduct: protectedProcedure.input(z.object({ productId: id, lines: z.array(z.object({ attributeId: id, required: z.boolean().default(false), valueIds: z.array(id).max(200).default([]) })).max(20) })).mutation(({ ctx, input }) => db.transaction(async (tx) => {
    const { orgId } = ctx.user; await ownProduct(tx, orgId, input.productId);
    if (new Set(input.lines.map((l) => l.attributeId)).size !== input.lines.length) throw refuse('الخاصية مكررة في الصنف');
    const all = new Map((await attributesOf(tx, orgId)).map((a) => [a.id, a]));
    for (const l of input.lines) { const a = all.get(l.attributeId); if (!a) throw refuse('الخاصية غير موجودة', 'NOT_FOUND'); if (l.valueIds.some((v) => !a.values.some((x) => x.id === v))) throw refuse(`قيمة ليست من «${a.name}»`); }
    const kinds = new Set(input.lines.map((l) => all.get(l.attributeId)!.createVariant).filter((k) => k !== 'never')); if (kinds.size > 1) throw refuse('خصائص المتغيرات في الصنف الواحد تُنشأ بطريقة واحدة: فورًا أو عند أول بيع أو شراء');
    const [hasVariants] = await rows(tx, sql`SELECT 1 FROM products WHERE variant_of = ${input.productId} LIMIT 1`);
    if (hasVariants) {
      const before = (await rows(tx, sql`SELECT l.attribute_id FROM product_attribute_lines l JOIN product_attributes a ON a.id = l.attribute_id WHERE l.product_id = ${input.productId} AND a.create_variant <> 'never' ORDER BY l.sort, l.id`)).map((r) => n(r.attribute_id));
      const after = input.lines.filter((l) => all.get(l.attributeId)!.createVariant !== 'never').map((l) => l.attributeId);
      if (before.join(',') !== after.join(',')) throw refuse('للصنف متغيرات: خصائص المتغيرات وترتيبها لا تتغير، ويمكن إضافة قيم لها', 'CONFLICT');
    }
    await tx.execute(sql`DELETE FROM product_attribute_lines WHERE product_id = ${input.productId} AND org_id = ${orgId}`);
    for (const [sort, l] of input.lines.entries()) await tx.execute(sql`INSERT INTO product_attribute_lines (org_id, product_id, attribute_id, required, value_ids, sort) VALUES (${orgId}, ${input.productId}, ${l.attributeId}, ${l.required}, ${`{${l.valueIds.join(',')}}`}::int[], ${sort})`);
    return { made: await makeInstant(tx, orgId, input.productId) };
  })),
  /** «متغيرات الأصناف»: every variant, with its template, code, barcode, price and stock. */
  variants: protectedProcedure.query(async ({ ctx }) => { const { hidden } = await limitsFor(ctx.user); return (await rows(db, sql`SELECT p.id, p.code, p.name, p.barcode, p.sale_price, t.name AS template, t.code AS template_code, (SELECT sum(i.quantity) FROM inventory i WHERE i.product_id = p.id) AS stock
    FROM products p JOIN products t ON t.id = p.variant_of WHERE p.org_id = ${ctx.user.orgId} ORDER BY t.name, p.code`)).filter((p) => !hidden.has(n(p.id))).map((p) => ({ id: n(p.id), code: String(p.code ?? ''), name: String(p.name), barcode: String(p.barcode ?? ''), price: n(p.sale_price), template: String(p.template), templateCode: String(p.template_code ?? ''), stock: n(p.stock) })); }),
  /** The variant for the values chosen: found, or made now (a template whose variants are made when first sold or bought). */
  variant: protectedProcedure.input(z.object({ productId: id, valueIds: z.array(id).min(1).max(20) })).mutation(({ ctx, input }) => db.transaction(async (tx) => variantFor(tx, ctx.user.orgId, input.productId, input.valueIds))),
});
