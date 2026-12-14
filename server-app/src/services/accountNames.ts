import { inArray } from 'drizzle-orm';
import { db } from '../db.js';
import { chartOfAccounts } from '../schema.js';

/**
 * An entry's lines with their accounts as the chart has them now: a line keeps
 * the code and the name it was written with, and either may have changed since.
 */
export async function withAccountNow<T extends { accountId: number | null; accountCode: string | null; accountName: string | null }>(lines: T[]): Promise<T[]> {
  const ids = [...new Set(lines.map((line) => line.accountId).filter((id): id is number => Boolean(id)))];
  if (!ids.length) return lines;
  const accounts = new Map((await db.select({ id: chartOfAccounts.id, code: chartOfAccounts.code, name: chartOfAccounts.name }).from(chartOfAccounts).where(inArray(chartOfAccounts.id, ids))).map((account) => [account.id, account]));
  return lines.map((line) => { const account = accounts.get(line.accountId ?? 0); return account ? { ...line, accountCode: account.code, accountName: account.name } : line; });
}
