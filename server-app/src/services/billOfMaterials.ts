import { and, asc, eq, inArray } from 'drizzle-orm';
import { productBomLines, productBoms, products } from '../schema.js';

type DbClient = any;

/** What one unit of a product takes of each component, waste included: per batch quantity × (1 + waste%) ÷ batch output. */
export type PerUnit = { componentId: number; name: string; quantity: number };

export async function componentsPerUnit(tx: DbClient, orgId: number, productIds: number[]): Promise<Map<number, PerUnit[]>> {
  const found = new Map<number, PerUnit[]>();
  if (!productIds.length) return found;
  const rows = await tx.select({
    productId: productBoms.productId, output: productBoms.outputQuantity,
    componentId: productBomLines.componentId, quantity: productBomLines.quantity, waste: productBomLines.wastePercent, name: products.name,
  }).from(productBoms)
    .innerJoin(productBomLines, eq(productBomLines.bomId, productBoms.id))
    .innerJoin(products, eq(products.id, productBomLines.componentId))
    .where(and(eq(productBoms.orgId, orgId), inArray(productBoms.productId, productIds)))
    .orderBy(asc(productBomLines.sortOrder), asc(productBomLines.id));
  for (const row of rows) {
    const output = Number(row.output) > 0 ? Number(row.output) : 1;
    const quantity = (Number(row.quantity) * (1 + Number(row.waste ?? 0) / 100)) / output;
    if (!(quantity > 0)) continue;
    const list = found.get(row.productId) ?? [];
    list.push({ componentId: row.componentId, name: row.name, quantity });
    found.set(row.productId, list);
  }
  return found;
}

/**
 * What a sale takes from stock: a stock item itself, a kit («تجميع») its components (a kit within a kit opened in turn,
 * five levels at most), a service nothing. Quantities of one item are summed: a document moves each item once.
 */
export async function stockTaken(
  tx: DbClient, orgId: number, lines: Array<{ productId: number; productName: string; quantity: number }>,
): Promise<Array<{ productId: number; productName: string; quantity: number }>> {
  const taken = new Map<number, { productId: number; productName: string; quantity: number }>();
  let open = lines.filter((line) => line.productId && line.quantity !== 0);
  for (let depth = 0; open.length && depth < 6; depth++) {
    const ids = [...new Set(open.map((line) => line.productId))];
    const kinds = new Map<number, string>((await tx.select({ id: products.id, itemType: products.itemType }).from(products)
      .where(and(eq(products.orgId, orgId), inArray(products.id, ids)))).map((row: any) => [row.id, row.itemType]));
    const kits = ids.filter((id) => kinds.get(id) === 'kit');
    const recipes = await componentsPerUnit(tx, orgId, kits);
    const next: typeof open = [];
    for (const line of open) {
      const kind = kinds.get(line.productId);
      if (kind === 'stock') {
        const sum = taken.get(line.productId) ?? { ...line, quantity: 0 };
        sum.quantity += line.quantity;
        taken.set(line.productId, sum);
      } else if (kind === 'kit') {
        if (depth === 5) throw new Error(`مكونات الصنف "${line.productName}" تدور على نفسها: راجع بطاقة المكونات`);
        for (const part of recipes.get(line.productId) ?? []) next.push({ productId: part.componentId, productName: part.name, quantity: line.quantity * part.quantity });
      }
    }
    open = next;
  }
  return [...taken.values()];
}
