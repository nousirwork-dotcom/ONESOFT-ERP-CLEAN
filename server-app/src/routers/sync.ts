import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { router, protectedProcedure, adminProcedure } from '../trpc.js';
import { db } from '../db.js';

/**
 * Branch sync settings and status (migrations 0100 and 0101).
 *
 * This device's role (standalone, center or branch), which device owns each
 * warehouse (and so its books: only the owner saves documents in them), and
 * the state of the change queue. Sending the queue to the center is the sync
 * service (a later step); until then the queue only grows.
 */

function rowsOf(result: unknown): Array<Record<string, unknown>> {
  const value = result as { rows?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>;
  return Array.isArray(value) ? value : (value.rows ?? []);
}

const iso = (value: unknown) => (value ? new Date(String(value)).toISOString() : null);

export const syncRouter = router({
  status: protectedProcedure.query(async ({ ctx }) => {
    const [node] = rowsOf(await db.execute(sql`
      SELECT node_id, role, center_url, registered_at FROM sync_node WHERE id = 1
    `));
    const [outbox] = rowsOf(await db.execute(sql`
      SELECT
        count(*) FILTER (WHERE sent_at IS NULL)                        AS pending,
        count(*) FILTER (WHERE sent_at IS NOT NULL)                    AS sent,
        count(*) FILTER (WHERE sent_at IS NULL AND last_error IS NOT NULL) AS failing,
        min(created_at) FILTER (WHERE sent_at IS NULL)                 AS oldest_pending,
        max(sent_at)                                                   AS last_sent
      FROM sync_outbox
    `));
    const [inbox] = rowsOf(await db.execute(sql`
      SELECT count(*) AS applied, max(applied_at) AS last_applied FROM sync_inbox
    `));
    const pendingByTable = rowsOf(await db.execute(sql`
      SELECT table_name, count(*) AS pending
      FROM sync_outbox WHERE sent_at IS NULL
      GROUP BY table_name ORDER BY count(*) DESC
    `)).map((row) => ({ table: String(row.table_name), pending: Number(row.pending) }));
    const warehouses = rowsOf(await db.execute(sql`
      SELECT w.id, w.code, w.name, o.owner_node_id, o.owner_name, o.assigned_at
      FROM warehouses w
      LEFT JOIN sync_warehouse_owners o ON o.warehouse_id = w.id
      WHERE w.org_id = ${ctx.user.orgId}
      ORDER BY w.code, w.id
    `)).map((row) => ({
      id: Number(row.id),
      code: String(row.code ?? ''),
      name: String(row.name ?? ''),
      ownerNodeId: row.owner_node_id ? String(row.owner_node_id) : null,
      ownerName: row.owner_name ? String(row.owner_name) : null,
      assignedAt: iso(row.assigned_at),
    }));
    return {
      node: {
        nodeId: String(node?.node_id ?? ''),
        role: String(node?.role ?? 'standalone') as 'standalone' | 'center' | 'branch',
        centerUrl: node?.center_url ? String(node.center_url) : null,
        registeredAt: iso(node?.registered_at),
      },
      outbox: {
        pending: Number(outbox?.pending ?? 0),
        sent: Number(outbox?.sent ?? 0),
        failing: Number(outbox?.failing ?? 0),
        oldestPendingAt: iso(outbox?.oldest_pending),
        lastSentAt: iso(outbox?.last_sent),
      },
      inbox: {
        applied: Number(inbox?.applied ?? 0),
        lastAppliedAt: iso(inbox?.last_applied),
      },
      pendingByTable,
      warehouses,
      // The sync service (sending and receiving) is a later step.
      serviceAvailable: false,
    };
  }),

  /** Sets this device's role. Changes are recorded only on a center or a branch. */
  setRole: adminProcedure
    .input(z.object({
      role: z.enum(['standalone', 'center', 'branch']),
      centerUrl: z.string().trim().max(500).optional().nullable(),
    }))
    .mutation(async ({ input }) => {
      if (input.role === 'branch' && !input.centerUrl) {
        throw new Error('سيرفر الفرع يحتاج عنوان المركز');
      }
      await db.execute(sql`
        UPDATE sync_node
        SET role = ${input.role},
            center_url = ${input.role === 'branch' ? input.centerUrl ?? null : null}
        WHERE id = 1
      `);
      return { success: true };
    }),

  /**
   * Sets which device owns a warehouse (and its books). `self` = this device;
   * `none` = no owner (on a center, the center keeps it); otherwise another
   * device's id and name (the branch registration step will fill these in).
   */
  setWarehouseOwner: adminProcedure
    .input(z.object({
      warehouseId: z.number().int().positive(),
      owner: z.union([
        z.literal('self'),
        z.literal('none'),
        z.object({ nodeId: z.string().uuid(), name: z.string().trim().min(1).max(255) }),
      ]),
    }))
    .mutation(async ({ ctx, input }) => {
      const [warehouse] = rowsOf(await db.execute(sql`
        SELECT id, name FROM warehouses WHERE id = ${input.warehouseId} AND org_id = ${ctx.user.orgId}
      `));
      if (!warehouse) throw new Error('المخزن غير موجود');
      if (input.owner === 'none') {
        await db.execute(sql`DELETE FROM sync_warehouse_owners WHERE warehouse_id = ${input.warehouseId}`);
        return { success: true };
      }
      let nodeId: string;
      let name: string;
      if (input.owner === 'self') {
        const [node] = rowsOf(await db.execute(sql`SELECT node_id FROM sync_node WHERE id = 1`));
        nodeId = String(node.node_id);
        name = 'هذا الجهاز';
      } else {
        nodeId = input.owner.nodeId;
        name = input.owner.name;
      }
      await db.execute(sql`
        INSERT INTO sync_warehouse_owners (warehouse_id, owner_node_id, owner_name, assigned_at)
        VALUES (${input.warehouseId}, ${nodeId}::uuid, ${name}, now())
        ON CONFLICT (warehouse_id) DO UPDATE
          SET owner_node_id = EXCLUDED.owner_node_id,
              owner_name = EXCLUDED.owner_name,
              assigned_at = now()
      `);
      return { success: true };
    }),
});
