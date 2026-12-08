import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { approvalNeeded, can, forbid, isAdmin, rightsOf, type PermissionUser, type ScreenKey } from '../lib/permissions.js';
import type { DbClient } from './PostingEngine.js';
import type { PostingTable } from './postingPipeline.js';

/**
 * Approval of documents (0116). A document saved by someone whose documents are
 * approved first is held: the caller leaves out its effect on stock and
 * accounts, the posting engine refuses it, and approving does both.
 */

export type HeldDocument = {
  table: PostingTable; id: number; screen: ScreenKey; number: string; date: Date | string;
  /** In the base currency; null when the document has no value of its own, and then no amount limit applies. */
  amount: number | null;
  warehouseId?: number | null; journalId?: number | null;
};
type Person = PermissionUser & { name?: string | null };

const latest = async (tx: DbClient, orgId: number, table: PostingTable, id: number, lock = false) => {
  const { rows: [row] } = await tx.execute(sql`
    SELECT id, status, reason FROM document_approvals WHERE org_id = ${orgId} AND doc_table = ${table} AND document_id = ${id}
    ORDER BY id DESC LIMIT 1 ${lock ? sql`FOR UPDATE` : sql``}
  `);
  return row as { id: number; status: 'pending' | 'approved' | 'rejected'; reason: string | null } | undefined;
};

/** Call while saving, inside its transaction. True: the document waits, so it must have no effect yet. */
export async function holdForApproval(tx: DbClient, user: Person, doc: HeldDocument): Promise<boolean> {
  const last = await latest(tx, user.orgId, doc.table, doc.id, true);
  const day = (doc.date instanceof Date ? doc.date : new Date(doc.date)).toLocaleDateString('en-CA');
  if (!await approvalNeeded(user, doc.screen, doc.amount)) {
    // Saved by someone who needs no approval: their save approves it.
    if (last && last.status !== 'approved') {
      await tx.execute(sql`UPDATE document_approvals SET status = 'approved', decided_by = ${user.id}, decided_name = ${user.name ?? ''}, decided_at = now() WHERE id = ${last.id}`);
    }
    return false;
  }
  const values = sql`${doc.screen}, ${doc.number}, ${day}::date, ${doc.amount}::numeric, ${doc.warehouseId ?? null}::int, ${doc.journalId ?? null}::int, ${user.id}, ${user.name ?? ''}`;
  const columns = sql`screen, document_number, document_date, amount, warehouse_id, journal_id, requested_by, requested_name`;
  if (last?.status === 'pending') {
    await tx.execute(sql`UPDATE document_approvals SET (${columns}) = (${values}), requested_at = now(), revision = revision + 1 WHERE id = ${last.id}`);
  } else {
    await tx.execute(sql`INSERT INTO document_approvals (org_id, doc_table, document_id, ${columns}) VALUES (${user.orgId}, ${doc.table}, ${doc.id}, ${values})`);
  }
  return true;
}

export async function isHeld(tx: DbClient, orgId: number, table: PostingTable, id: number): Promise<boolean> {
  const last = await latest(tx, orgId, table, id);
  return !!last && last.status !== 'approved';
}

export async function assertNotHeld(tx: DbClient, orgId: number, table: PostingTable, id: number) {
  const last = await latest(tx, orgId, table, id);
  if (last?.status === 'pending') throw new Error('المستند بانتظار الاعتماد. يترحّل بعد اعتماده من شاشة الاعتمادات');
  if (last?.status === 'rejected') throw new Error(`المستند مرفوض: ${last.reason ?? ''}. عدّله واحفظه عشان يتبعت للاعتماد تاني`);
}

/** With the document deleted, or taken back to be worked on. */
export const dropApproval = (tx: DbClient, orgId: number, table: PostingTable, id: number) =>
  tx.execute(sql`DELETE FROM document_approvals WHERE org_id = ${orgId} AND doc_table = ${table} AND document_id = ${id} AND status <> 'approved'`);

/** Where each document of a list stands. */
export async function withApproval<T extends { id: number }>(orgId: number, table: PostingTable, rows: T[]) {
  const { rows: found } = await db.execute(sql`
    SELECT DISTINCT ON (document_id) document_id, status, reason FROM document_approvals
    WHERE org_id = ${orgId} AND doc_table = ${table} AND document_id = ANY(${`{${rows.map((row) => row.id).join(',')}}`}::int[])
    ORDER BY document_id, id DESC
  `);
  const held = new Map(found.filter((row) => row.status !== 'approved').map((row) => [Number(row.document_id), row]));
  return rows.map((row) => ({
    ...row,
    approval: (held.get(row.id)?.status ?? null) as 'pending' | 'rejected' | null,
    approvalReason: (held.get(row.id)?.reason ?? null) as string | null,
  }));
}

/** Saving over a document takes the edit right, unless it is the user's own. */
export async function assertMayReplace(user: PermissionUser, screen: ScreenKey, ownerId: number | null | undefined) {
  if (isAdmin(user) || ownerId === user.id) return;
  if (!can(await rightsOf(user), screen, 'edit')) throw forbid('ليس لديك صلاحية تعديل مستند غيرك');
}
