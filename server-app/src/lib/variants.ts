import { TRPCError } from '@trpc/server';
import { sql } from 'drizzle-orm';
import type { db } from '../db.js';

/**
 * A product whose attributes make variants (size, colour) is a template: what is bought, sold and
 * kept in stock is one of its variants, never the template itself.
 */
export const isTemplate = (product: ReturnType<typeof sql>) => sql`EXISTS (SELECT 1 FROM product_attribute_lines l JOIN product_attributes a ON a.id = l.attribute_id WHERE l.product_id = ${product} AND a.create_variant <> 'never')`;

/** Refuses a document whose lines name a template product, saying which and what to pick instead. */
export async function assertNoTemplates(client: Pick<typeof db, 'execute'>, orgId: number, productIds: Array<number | null | undefined>): Promise<void> {
  const ids = [...new Set(productIds.filter((id): id is number => Number.isInteger(id) && (id as number) > 0))];
  if (!ids.length) return;
  const { rows: [template] } = await client.execute(sql`SELECT p.name FROM products p WHERE p.org_id = ${orgId} AND p.id = ANY(${`{${ids.join(',')}}`}::int[]) AND ${isTemplate(sql`p.id`)} LIMIT 1`);
  if (template) throw new TRPCError({ code: 'BAD_REQUEST', message: `الصنف «${String(template.name)}» له متغيرات: اختر المتغيّر المطلوب (مثل المقاس أو اللون) بدلًا من الصنف الأصلي` });
}
