import { sql } from 'drizzle-orm';
import { db, forEachDatabase } from '../db.js';

/**
 * On a branch server, hands its documents over to the head office when their
 * book's time comes (0165). Each document already locks at its time, offline
 * too; this only moves the ownership, so the head office receives them.
 */
export function startHandover() {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const { rows: [node] } = await db.execute(sql`SELECT role FROM sync_node WHERE id = 1`);
      if (node?.role !== 'branch') return;
      const { rows: [row] } = await db.execute(sql`SELECT onesoft_transfer_due() AS moved`);
      if (Number(row?.moved ?? 0) > 0) console.log(`[handover] ${row.moved} document(s) handed over to the head office`);
    } catch (error) {
      console.error('[handover] tick failed:', error instanceof Error ? error.message : error);
    } finally {
      running = false;
    }
  };
  // Each database that is a branch hands over its own documents.
  setInterval(() => void forEachDatabase('handover', tick), 60_000).unref();
  void forEachDatabase('handover', tick);
}
