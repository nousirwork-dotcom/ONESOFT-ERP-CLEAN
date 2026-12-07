import { sql } from 'drizzle-orm';
import type { DbClient } from './PostingEngine.js';
import { assertPostableAccounts } from './financialPosting.js';

/** Account types a year ends with: closing takes them to zero. */
export const PROFIT_TYPES = ['revenue', 'income', 'expenses', 'expense', 'cogs'] as const;

/** A fiscal year by the calendar year it starts in: its days, and the name people know it by. */
export function fiscalYear(year: number, startMonth: number) {
  return {
    from: `${year}-${String(startMonth).padStart(2, '0')}-01`,
    to: new Date(Date.UTC(year + 1, startMonth - 1, 0)).toISOString().slice(0, 10),
    label: startMonth === 1 ? String(year) : `${year}/${year + 1}`,
  };
}

/** The fiscal year a day (YYYY-MM-DD) falls in. */
export const fiscalYearOf = (day: string, startMonth: number) => Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < startMonth ? 1 : 0);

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

export type ClosedYear = { year: number; end: string; label: string; entryId: number | null; entryNumber: string | null; retainedAccountId: number; netProfit: number };

/** Oldest first. */
export async function closedYears(client: DbClient, orgId: number): Promise<ClosedYear[]> {
  const result = await client.execute(sql`
    SELECT c.year, c.journal_entry_id, c.retained_account_id, c.net_profit, e.entry_number, s.fiscal_start_month
    FROM fiscal_year_closings c LEFT JOIN journal_entries e ON e.id = c.journal_entry_id
    LEFT JOIN posting_settings s ON s.org_id = c.org_id
    WHERE c.org_id = ${orgId} ORDER BY c.year
  `);
  return (result.rows as Array<Record<string, unknown>>).map((row) => ({ row, days: fiscalYear(Number(row.year), Number(row.fiscal_start_month ?? 1)) })).map(({ row, days }) => ({
    year: Number(row.year),
    end: days.to,
    label: days.label,
    entryId: row.journal_entry_id ? Number(row.journal_entry_id) : null,
    entryNumber: row.entry_number ? String(row.entry_number) : null,
    retainedAccountId: Number(row.retained_account_id),
    netProfit: Number(row.net_profit),
  }));
}
