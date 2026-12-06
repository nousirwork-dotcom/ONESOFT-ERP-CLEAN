import { sql } from 'drizzle-orm';

type SqlExecutor = { execute: (query: ReturnType<typeof sql>) => Promise<unknown> };

/**
 * Marks the current transaction as a posting / unposting operation.
 *
 * Branches only save; posting happens at the center (decision 2026-12-06).
 * The journal ownership guard (migration 0101_branch_journal_ownership) reads
 * this flag: on the center it allows posting a branch's documents into the
 * branch's journals, and on a branch server it refuses posting altogether.
 * The setting is transaction-local, so it ends with the transaction.
 */
export async function enterPostingMode(tx: SqlExecutor): Promise<void> {
  await tx.execute(sql`SELECT set_config('onesoft.posting', 'on', true)`);
}
