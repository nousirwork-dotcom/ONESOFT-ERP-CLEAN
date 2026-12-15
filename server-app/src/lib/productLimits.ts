import { TRPCError } from '@trpc/server';
import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { limitFor, sameTarget, stoppedMessage, type UseLimit } from '../../../client-app/src/shared/lib/productLimits.js';
import { isLateSale } from './lateSale.js';
import { isAdmin, rightsOf, type PermissionUser } from './permissions.js';

type Client = Pick<typeof db, 'execute'>;
const list = (ids: number[]) => `{${ids.join(',')}}`;
const NONE = sql`'[]'::jsonb`;

/** The products that have limits, with them; a variant has its template's too. */
export async function limitedProducts(client: Client, orgId: number, ids?: number[]): Promise<Map<number, { name: string; limits: UseLimit[] }>> {
  const { rows } = await client.execute(sql`
    SELECT p.id, p.name, COALESCE(t.use_limits, ${NONE}) || p.use_limits AS limits
    FROM products p LEFT JOIN products t ON t.id = p.variant_of
    WHERE p.org_id = ${orgId} AND (p.use_limits <> ${NONE} OR t.use_limits <> ${NONE}) ${ids ? sql`AND p.id = ANY(${list(ids)}::int[])` : sql``}`);
  return new Map(rows.map((row) => [Number(row.id), { name: String(row.name), limits: row.limits as UseLimit[] }]));
}

/**
 * Where limits stand for a user. `hidden`: products kept from them wherever they
 * look — by name, with everyone, or in every branch they work in. `mine`: what of
 * a product's limits concerns them, for the screens. An administrator sees every
 * product, to set this; on documents the limits hold for them as well.
 */
export async function limitsFor(user: PermissionUser) {
  const all = await limitedProducts(db, user.orgId);
  const hidden = new Set<number>();
  if (all.size && !isAdmin(user)) {
    const { branches } = await rightsOf(user);
    for (const [id, { limits }] of all) {
      const hides = limits.filter((limit) => limit.kind === 'hide' && (limit.userId === null || limit.userId === user.id));
      if (hides.some((limit) => limit.warehouseId === null) || (branches.length > 0 && branches.every((branch) => hides.some((limit) => limit.warehouseId === branch)))) hidden.add(id);
    }
  }
  return { hidden, mine: (id: number) => (all.get(id)?.limits ?? []).filter((limit) => limit.userId === null || limit.userId === user.id) };
}

/** New sales and purchases, with what leads to them. Returns, notes and stock vouchers take a limited product still, so that what is left of it can be dealt with. */
const LIMITED_TYPES = { sales: ['sale', 'quote', 'order'], purchase: ['invoice', 'order'] } as const;

/**
 * Refuses a document that takes a product stopped for, or hidden from, this user or
 * the document's branch, naming it. One already on the saved document may stay on
 * it. A sale made at a till while the connection was down has been made: it is kept.
 */
export async function assertInUse(
  client: Client, user: { id: number; orgId: number }, kind: 'sales' | 'purchase', invoiceType: string | null | undefined, warehouseId: number | null | undefined,
  productIds: Array<number | null | undefined>, saved?: Array<number | null>,
): Promise<void> {
  if (!(LIMITED_TYPES[kind] as readonly string[]).includes(String(invoiceType)) || isLateSale()) return;
  const ids = [...new Set(productIds.filter((id): id is number => Number.isInteger(id) && (id as number) > 0 && !saved?.includes(id as number)))];
  if (!ids.length) return;
  const refused = [...await limitedProducts(client, user.orgId, ids)].flatMap(([, product]) => {
    const limit = limitFor(product.limits, { userId: user.id, warehouseId });
    return limit ? [limit.kind === 'stop' ? stoppedMessage(product, limit) : `الصنف «${product.name}» غير متاح لك`] : [];
  });
  if (refused.length) throw new TRPCError({ code: 'BAD_REQUEST', message: refused.slice(0, 5).join('، ') });
}

/** Changes the limits of products, each from what it has now. */
export async function changeLimits(orgId: number, ids: number[], change: (limits: UseLimit[]) => UseLimit[]): Promise<number> {
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute(sql`SELECT id, use_limits FROM products WHERE org_id = ${orgId} AND is_active AND id = ANY(${list(ids)}::int[]) ORDER BY id FOR UPDATE`);
    const next = rows.map((row) => ({ id: Number(row.id), limits: change(row.use_limits as UseLimit[]) }));
    await tx.execute(sql`UPDATE products p SET use_limits = n.limits FROM jsonb_to_recordset(${JSON.stringify(next)}::jsonb) AS n(id int, limits jsonb) WHERE p.id = n.id AND p.use_limits <> n.limits`);
    return next.length;
  });
}

/** A target has one limit: a new one takes the place of the one it had. */
export const withLimits = (now: UseLimit[], added: UseLimit[]) => [...now.filter((limit) => !added.some((one) => sameTarget(one, limit))), ...added];
