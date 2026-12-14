import { TRPCError } from '@trpc/server';
import { sql } from 'drizzle-orm';
import type { db } from '../db.js';
import { isLateSale } from './lateSale.js';

/** New sales and purchases, with what leads to them. Returns, notes and stock vouchers take a stopped product still, so that what is left of it can be dealt with. */
const TAKES_NO_STOPPED = { sales: ['sale', 'quote', 'order'], purchase: ['invoice', 'quote', 'order', 'quotation', 'purchase_order'] } as const;

/**
 * Refuses a document that takes a product out of use («توقيف الاستخدام»), naming it.
 * One already on the saved document may stay on it. A sale made at a till while the
 * connection was down has been made, so it is kept.
 */
export async function assertInUse(
  client: Pick<typeof db, 'execute'>, orgId: number, kind: 'sales' | 'purchase', invoiceType: string | null | undefined,
  productIds: Array<number | null | undefined>, saved?: Array<number | null>,
): Promise<void> {
  if (!(TAKES_NO_STOPPED[kind] as readonly string[]).includes(String(invoiceType)) || isLateSale()) return;
  const ids = [...new Set(productIds.filter((id): id is number => Number.isInteger(id) && (id as number) > 0 && !saved?.includes(id as number)))];
  if (!ids.length) return;
  const { rows } = await client.execute(sql`SELECT name, stop_reason FROM products WHERE org_id = ${orgId} AND id = ANY(${`{${ids.join(',')}}`}::int[]) AND stopped_at IS NOT NULL ORDER BY name LIMIT 5`);
  if (rows.length) throw new TRPCError({ code: 'BAD_REQUEST', message: `موقوف عن الاستخدام: ${rows.map((row) => `«${String(row.name)}»${row.stop_reason ? ` (${String(row.stop_reason)})` : ''}`).join('، ')}` });
}
