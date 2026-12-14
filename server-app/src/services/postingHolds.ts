import { sql } from 'drizzle-orm';
import type { DbClient } from './PostingEngine.js';
import type { PostingTable } from './postingPipeline.js';

/**
 * «تعليق الترحيل» (0173): the user keeps a document from being posted, by its own
 * button or with the others, until it is released. Runs pass it over.
 */
export type Hold = { reason: string; by: string; at: string };

const toHold = (row: Record<string, unknown>): Hold => ({ reason: String(row.reason ?? ''), by: String(row.held_name ?? ''), at: new Date(String(row.held_at)).toISOString() });
export const holdText = (hold: Hold) => `الترحيل معلّق${hold.reason ? `: ${hold.reason}` : ''}${hold.by ? ` (${hold.by})` : ''}`;

export async function postingHold(client: DbClient, orgId: number, table: PostingTable, id: number): Promise<Hold | null> {
  const { rows: [row] } = await client.execute(sql`SELECT reason, held_name, held_at FROM posting_holds WHERE org_id = ${orgId} AND doc_table = ${table} AND document_id = ${id}`);
  return row ? toHold(row) : null;
}

/** Every held document of the company, by `table:id`. */
export async function postingHolds(client: DbClient, orgId: number): Promise<Map<string, Hold>> {
  const { rows } = await client.execute(sql`SELECT doc_table, document_id, reason, held_name, held_at FROM posting_holds WHERE org_id = ${orgId}`);
  return new Map(rows.map((row) => [`${row.doc_table}:${row.document_id}`, toHold(row)]));
}

export async function setPostingHold(client: DbClient, user: { id: number; orgId: number; name?: string | null }, table: PostingTable, id: number, held: boolean, reason = '') {
  if (held) await client.execute(sql`INSERT INTO posting_holds (org_id, doc_table, document_id, reason, held_by, held_name) VALUES (${user.orgId}, ${table}, ${id}, ${reason}, ${user.id}, ${user.name ?? ''})
    ON CONFLICT (org_id, doc_table, document_id) DO UPDATE SET reason = EXCLUDED.reason, held_by = EXCLUDED.held_by, held_name = EXCLUDED.held_name, held_at = now()`);
  else await client.execute(sql`DELETE FROM posting_holds WHERE org_id = ${user.orgId} AND doc_table = ${table} AND document_id = ${id}`);
}
