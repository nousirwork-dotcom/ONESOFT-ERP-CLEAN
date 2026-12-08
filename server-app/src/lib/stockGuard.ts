import { sql } from 'drizzle-orm';
import { isLateSale } from './lateSale.js';

type SqlClient = { execute: (query: ReturnType<typeof sql>) => Promise<unknown> };

/**
 * Whether a move must be refused for want of stock. Only a move that takes
 * away can be: goods coming into a quantity below zero are always welcome.
 * A branch may allow going below zero (warehouses.allow_negative_stock), and a
 * product may say otherwise for itself (products.negative_stock).
 */
export async function lacksStock(tx: SqlClient, warehouseId: number | null | undefined, productId: number | null | undefined, next: number, change: number): Promise<boolean> {
  if (next >= -0.0001 || change >= 0 || isLateSale()) return false;
  const { rows: [row] } = (await tx.execute(sql`SELECT COALESCE((SELECT negative_stock FROM products WHERE id = ${productId ?? null}), (SELECT allow_negative_stock FROM warehouses WHERE id = ${warehouseId ?? null}), false) AS allowed`)) as { rows: Array<Record<string, unknown>> };
  return row?.allowed !== true;
}
