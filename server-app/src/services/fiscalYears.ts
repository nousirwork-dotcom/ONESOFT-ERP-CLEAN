import { sql } from 'drizzle-orm';
import type { DbClient } from './PostingEngine.js';
import { assertPostableAccounts } from './financialPosting.js';
import { postingSettings } from './postingPipeline.js';

/** Account types a year ends with: closing takes them to zero. */
export const PROFIT_TYPES = ['revenue', 'income', 'expenses', 'expense', 'cogs'] as const;

/** A day, some years and days away. */
export function moveDay(day: string, years: number, days: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y + years, m - 1, d + days)).toISOString().slice(0, 10);
}

export const dayAfter = (value: string) => moveDay(value, 0, 1);
export const today = () => new Date().toLocaleDateString('en-CA');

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

/** The day of the oldest or the newest recorded movement. */
async function movementDay(client: DbClient, orgId: number, which: 'min' | 'max'): Promise<string | null> {
  const day = sql.raw(which);
  const { rows: [row] } = await client.execute(sql`
    SELECT to_char(${sql.raw(which === 'min' ? 'LEAST' : 'GREATEST')}(
      (SELECT ${day}(entry_date) FROM journal_entries WHERE org_id = ${orgId} AND status <> 'cancelled'),
      (SELECT ${day}(invoice_date) FROM sales_invoices WHERE org_id = ${orgId} AND status IS DISTINCT FROM 'cancelled'),
      (SELECT ${day}(invoice_date) FROM purchase_invoices WHERE org_id = ${orgId} AND status IS DISTINCT FROM 'cancelled'),
      (SELECT ${day}(voucher_date) FROM receipt_vouchers WHERE org_id = ${orgId}),
      (SELECT ${day}(voucher_date) FROM payment_vouchers WHERE org_id = ${orgId}),
      (SELECT ${day}(voucher_date) FROM stock_vouchers WHERE org_id = ${orgId})), 'YYYY-MM-DD') AS day
  `);
  return row.day ? String(row.day) : null;
}
export const firstMovement = (client: DbClient, orgId: number) => movementDay(client, orgId, 'min');

/** Run after the years change: none of them may leave recorded documents out. */
export async function assertMovementsCovered(client: DbClient, orgId: number) {
  const newest = await movementDay(client, orgId, 'max');
  const last = (await fiscalYears(client, orgId)).opened.at(-1)!.to;
  if (newest && newest > last) throw new Error(`فيه حركات مسجلة حتى ${newest}، فالسنين المالية ما ينفعش تنتهي ${last}`);
}

type Year = { from: string; to: string; label: string };
const yearBetween = (from: string, to: string): Year => ({ from, to, label: yearLabel(from, to) });

/** The closed years, then the chosen ones, then 12-month ones up to today; each starts the day after the last. */
export async function fiscalYears(client: DbClient, orgId: number, first = firstMovement) {
  const closed = await closedYears(client, orgId);
  const { fiscalFrom, fiscalEnds } = await postingSettings(orgId, client);
  const from = closed.length ? dayAfter(closed[closed.length - 1].end)
    : fiscalFrom ?? `${(await first(client, orgId) ?? today()).slice(0, 4)}-01-01`;
  const opened: Year[] = [];
  const chosen = fiscalEnds.filter((end) => end > from);
  for (let start = from; chosen.length || !opened.length || start <= today(); start = dayAfter(opened[opened.length - 1].to)) {
    opened.push(yearBetween(start, chosen.shift() ?? moveDay(start, 1, -1)));
  }
  return { closed, opened, open: opened[0], fiscalFrom, chosenCount: fiscalEnds.filter((end) => end > from).length,
    all: [...closed.map((row): Year => ({ from: row.from, to: row.end, label: row.label })), ...opened] };
}

/**
 * A document is saved only inside the fiscal years. The current year is always
 * one of them. Checked for the date being saved, so a wrong old one can be fixed.
 */
export async function assertFiscalDay(client: DbClient, orgId: number, date: string | Date | null | undefined) {
  if (!date) return;
  const day = (typeof date === 'string' ? date : date.toISOString()).slice(0, 10);
  // The last year does not depend on the oldest movement, so it is not looked up.
  const { closed, opened, fiscalFrom } = await fiscalYears(client, orgId, async () => null);
  const last = opened[opened.length - 1].to;
  if (day > last) throw new Error(`تاريخ المستند ${day} بعد آخر سنة مالية (${last}). راجع التاريخ، أو ضيف السنة من شاشة الفترات المحاسبية وإقفال السنة المالية`);
  if (!closed.length && fiscalFrom && day < fiscalFrom) throw new Error(`تاريخ المستند ${day} قبل بداية أول سنة مالية (${fiscalFrom})`);
}
