import { sql } from 'drizzle-orm';

/**
 * Weighted average cost per warehouse, computed at POSTING
 * (decision 2026-12-06: branches save, the center posts, in date order).
 *
 * Every function locks the product's inventory row (SELECT … FOR UPDATE) so two
 * postings of the same product in the same warehouse are serialized and can
 * never overwrite each other's average.
 *
 * Posted quantity = inventory.quantity - inventory.unposted_quantity
 * (unposted_quantity is kept by a trigger on pending_stock_movements, 0102).
 */

type SqlExecutor = { execute: (query: ReturnType<typeof sql>) => Promise<unknown> };

type StockKey = { orgId: number; productId: number; warehouseId: number | null };

type LockedRow = { id: number; quantity: number; unpostedQuantity: number; avgCost: number };

const EPSILON = 0.0001;

function rowsOf(result: unknown): Array<Record<string, unknown>> {
  const value = result as { rows?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>;
  return Array.isArray(value) ? value : (value.rows ?? []);
}

async function lockStockRow(tx: SqlExecutor, key: StockKey): Promise<LockedRow | null> {
  const result = await tx.execute(sql`
    SELECT id, quantity, unposted_quantity, avg_cost
    FROM inventory
    WHERE org_id = ${key.orgId}
      AND product_id = ${key.productId}
      AND warehouse_id IS NOT DISTINCT FROM ${key.warehouseId}
    ORDER BY id
    LIMIT 1
    FOR UPDATE
  `);
  const row = rowsOf(result)[0];
  if (!row) return null;
  return {
    id: Number(row.id),
    quantity: Number(row.quantity ?? 0),
    unpostedQuantity: Number(row.unposted_quantity ?? 0),
    avgCost: Number(row.avg_cost ?? 0),
  };
}

/** The warehouse average cost to stamp on a sale being posted now. */
export async function averageCostForPosting(tx: SqlExecutor, key: StockKey): Promise<number> {
  const row = await lockStockRow(tx, key);
  return row?.avgCost ?? 0;
}

export type PurchaseCostEffect = {
  avgCostBefore: number;
  avgCostAfter: number;
  postedQtyBefore: number;
};

/**
 * Applies a posted purchase line to the warehouse average:
 *   new average = (posted qty × average + received qty × unit cost) / (posted qty + received qty)
 * The purchase being posted is still counted as unposted here, so "posted qty"
 * is the stock that was already posted before it. With no posted stock (or a
 * negative balance) the unit cost becomes the average. Returns (quantity <= 0)
 * do not change the average.
 */
export async function applyPurchaseCostOnPost(
  tx: SqlExecutor,
  key: StockKey,
  receivedQuantity: number,
  unitCost: number,
): Promise<PurchaseCostEffect> {
  const row = await lockStockRow(tx, key);
  if (!row) {
    return { avgCostBefore: 0, avgCostAfter: unitCost, postedQtyBefore: 0 };
  }
  const postedQtyBefore = row.quantity - row.unpostedQuantity;
  const avgCostBefore = row.avgCost;
  let avgCostAfter = avgCostBefore;
  if (receivedQuantity > 0) {
    avgCostAfter = postedQtyBefore > EPSILON
      ? (postedQtyBefore * avgCostBefore + receivedQuantity * unitCost) / (postedQtyBefore + receivedQuantity)
      : unitCost;
  }
  if (Math.abs(avgCostAfter - avgCostBefore) > EPSILON) {
    await tx.execute(sql`
      UPDATE inventory SET avg_cost = ${avgCostAfter.toFixed(4)}, updated_at = now() WHERE id = ${row.id}
    `);
  }
  return { avgCostBefore, avgCostAfter, postedQtyBefore };
}

/**
 * Restores the warehouse average when a purchase posting is cancelled.
 * Allowed only while nothing posted later changed this product in this
 * warehouse; otherwise the later postings must be unposted first.
 */
export async function reversePurchaseCostOnUnpost(
  tx: SqlExecutor,
  key: StockKey,
  productLabel: string,
  receivedQuantity: number,
  effect: { avgCostBefore: number | null; avgCostAfter: number | null; postedQtyBefore: number | null },
): Promise<void> {
  // Postings made before migration 0102 recorded no cost effect: nothing to restore.
  if (effect.avgCostBefore === null || effect.avgCostAfter === null || effect.postedQtyBefore === null) return;
  const row = await lockStockRow(tx, key);
  if (!row) return;
  const postedNow = row.quantity - row.unpostedQuantity;
  const unchangedSince = Math.abs(row.avgCost - effect.avgCostAfter) <= EPSILON
    && Math.abs(postedNow - (effect.postedQtyBefore + Math.max(receivedQuantity, 0))) <= EPSILON;
  if (!unchangedSince) {
    throw new Error(
      `لا يمكن إلغاء ترحيل هذه الفاتورة: تم ترحيل حركات لاحقة على الصنف "${productLabel}" في نفس المخزن بعدها. ` +
      'ألغِ ترحيل الحركات الأحدث أولاً حتى يبقى متوسط التكلفة صحيحاً.',
    );
  }
  if (Math.abs(row.avgCost - effect.avgCostBefore) > EPSILON) {
    await tx.execute(sql`
      UPDATE inventory SET avg_cost = ${effect.avgCostBefore.toFixed(4)}, updated_at = now() WHERE id = ${row.id}
    `);
  }
}
