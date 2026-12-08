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

/** Sold before any purchase was posted, so there is no average: the purchase price on its card, and zero while there is stock. */
export async function costOfOversold(tx: SqlExecutor, key: StockKey): Promise<number> {
  const [row] = rowsOf(await tx.execute(sql`SELECT p.purchase_price FROM products p JOIN inventory v ON v.product_id = p.id AND v.warehouse_id IS NOT DISTINCT FROM ${key.warehouseId} WHERE p.id = ${key.productId} AND p.org_id = ${key.orgId} AND v.quantity - v.unposted_quantity <= 0 AND v.quantity < 0`));
  return Number(row?.purchase_price ?? 0);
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

/**
 * Net cost of one purchase line, before VAT: quantity × unit price minus the
 * line discount (percent, else amount). This is what enters the average —
 * not the unit price before discount, and not the line total with VAT.
 */
export function purchaseLineNetCost(item: {
  quantity: string | number | null;
  unitPrice: string | number | null;
  discountPercent?: string | number | null;
  discountAmount?: string | number | null;
}): { net: number; unitCost: number } {
  const quantity = Math.abs(Number(item.quantity ?? 0));
  const gross = quantity * Number(item.unitPrice ?? 0);
  const percent = Number(item.discountPercent ?? 0) || 0;
  const discount = percent > 0 ? (gross * percent) / 100 : Math.abs(Number(item.discountAmount ?? 0) || 0);
  const net = Math.max(0, gross - discount);
  return { net, unitCost: quantity > 0 ? net / quantity : 0 };
}

/** Which way a purchase document moves stock: invoice in, return out, orders none. */
export function purchaseStockDirection(invoiceType: string | null | undefined): 1 | -1 | 0 {
  const type = invoiceType ?? 'invoice';
  if (type === 'invoice') return 1;
  if (type === 'return') return -1;
  return 0;
}

type ReceiptLine = { productId: number; quantity: number; unitCost: number };
type PostedReceiptLine = {
  productId: number | null;
  productName: string;
  quantity: number;
  avgCostBefore: number | null;
  avgCostAfter: number | null;
  postedQtyBefore: number | null;
};

/**
 * Applies the receipt lines of one document (purchase, sales return, manual
 * receipt) to the warehouse average. Lines of the same item are combined first
 * (total quantity, total value), so the second line of an item does not miss
 * the first one's quantity. The effect is returned on the item's first line and
 * null on its other lines; reverseReceiptsOnUnpost reads it back the same way.
 */
export async function applyReceiptsOnPost(
  tx: SqlExecutor,
  base: { orgId: number; warehouseId: number | null },
  lines: ReceiptLine[],
): Promise<Array<PurchaseCostEffect | null>> {
  const totals = new Map<number, { quantity: number; value: number; first: number }>();
  lines.forEach((line, index) => {
    const total = totals.get(line.productId) ?? { quantity: 0, value: 0, first: index };
    total.quantity += line.quantity;
    total.value += line.quantity * line.unitCost;
    totals.set(line.productId, total);
  });
  const effects: Array<PurchaseCostEffect | null> = lines.map(() => null);
  for (const [productId, total] of totals) {
    const unitCost = total.quantity > EPSILON ? total.value / total.quantity : 0;
    effects[total.first] = await applyPurchaseCostOnPost(tx, { ...base, productId }, total.quantity, unitCost);
  }
  return effects;
}

/** A stock_voucher_items row as reverseReceiptsOnUnpost reads it. */
export function postedReceiptLine(row: {
  productId: number | null;
  productName: string | null;
  quantity: string | number | null;
  avgCostBefore: string | number | null;
  avgCostAfter: string | number | null;
  postedQtyBefore: string | number | null;
}): PostedReceiptLine {
  const num = (value: string | number | null) => (value === null || value === undefined ? null : Number(value));
  return {
    productId: row.productId,
    productName: row.productName ?? '',
    quantity: Math.abs(Number(row.quantity ?? 0)),
    avgCostBefore: num(row.avgCostBefore),
    avgCostAfter: num(row.avgCostAfter),
    postedQtyBefore: num(row.postedQtyBefore),
  };
}

/** Restores the averages applyReceiptsOnPost changed, item by item. */
export async function reverseReceiptsOnUnpost(
  tx: SqlExecutor,
  base: { orgId: number; warehouseId: number | null },
  lines: PostedReceiptLine[],
): Promise<void> {
  const byProduct = new Map<number, { quantity: number; effect: PostedReceiptLine | null; name: string }>();
  for (const line of lines) {
    if (!line.productId) continue;
    const entry = byProduct.get(line.productId) ?? { quantity: 0, effect: null, name: line.productName };
    entry.quantity += line.quantity;
    if (!entry.effect && line.avgCostBefore !== null) entry.effect = line;
    byProduct.set(line.productId, entry);
  }
  for (const [productId, entry] of byProduct) {
    if (!entry.effect) continue;
    await reversePurchaseCostOnUnpost(tx, { ...base, productId }, entry.name, entry.quantity, entry.effect);
  }
}
