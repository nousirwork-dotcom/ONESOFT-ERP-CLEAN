import { sql } from 'drizzle-orm';
import type { DbClient } from './PostingEngine.js';
import { assertPostableAccounts } from './financialPosting.js';

/** Account types a year ends with: closing takes them to zero. */
export const PROFIT_TYPES = ['revenue', 'income', 'expenses', 'expense', 'cogs'] as const;

/** A day, some years and days away. */
export function moveDay(day: string, years: number, days: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y + years, m - 1, d + days)).toISOString().slice(0, 10);
}

/** The name people know a fiscal year by. */
export function yearLabel(from: string, to: string): string {
  const [first, second] = [from.slice(0, 4), to.slice(0, 4)];
  if (first !== second) return `${first}/${second}`;
  return from.endsWith('-01-01') && to.endsWith('-12-31') ? first : `${first} (حتى ${to})`;
}

/** Remembers where the profit of closed years goes: an equity account entries can use. */
export async function setRetainedAccount(client: DbClient, orgId: number, userId: number, accountId: number | null) {
  if (accountId) {
    const [account] = (await client.execute(sql`SELECT account_type FROM chart_of_accounts WHERE id = ${accountId} AND org_id = ${orgId}`)).rows;
    if (account?.account_type !== 'equity') throw new Error('حساب أرباح سنوات سابقة لازم يكون من حقوق الملكية');
    await assertPostableAccounts(client, orgId, [accountId]);
  }
  await client.execute(sql`
    INSERT INTO posting_settings (org_id, retained_account_id, updated_by) VALUES (${orgId}, ${accountId}, ${userId})
    ON CONFLICT (org_id) DO UPDATE SET retained_account_id = EXCLUDED.retained_account_id, updated_by = EXCLUDED.updated_by, updated_at = now()
  `);
}

export const YEAR_CLOSING = 'year_closing';

export type ClosedYear = { from: string; end: string; label: string; entryId: number | null; entryNumber: string | null; retainedAccountId: number; netProfit: number };

/** Oldest first. */
export async function closedYears(client: DbClient, orgId: number): Promise<ClosedYear[]> {
  const result = await client.execute(sql`
    SELECT to_char(c.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(c.ends_on, 'YYYY-MM-DD') AS ends_on, c.journal_entry_id, c.retained_account_id, c.net_profit, e.entry_number
    FROM fiscal_year_closings c LEFT JOIN journal_entries e ON e.id = c.journal_entry_id
    WHERE c.org_id = ${orgId} ORDER BY c.ends_on
  `);
  return (result.rows as Array<Record<string, unknown>>).map((row) => ({
    from: String(row.starts_on),
    end: String(row.ends_on),
    label: yearLabel(String(row.starts_on), String(row.ends_on)),
    entryId: row.journal_entry_id ? Number(row.journal_entry_id) : null,
    entryNumber: row.entry_number ? String(row.entry_number) : null,
    retainedAccountId: Number(row.retained_account_id),
    netProfit: Number(row.net_profit),
  }));
}
