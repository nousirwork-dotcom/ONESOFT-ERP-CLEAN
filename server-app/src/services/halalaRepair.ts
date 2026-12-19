/**
 * Unposted sales documents saved before amounts were kept to the halala may have saved rows (pending_account_movements,
 * which the trial balance reads with «تضمين الحركات غير المرحلة») a fraction of a halala out. Run at startup in each
 * database: those documents' rows are written again by the same code saving them does, now rounded and balanced.
 * Posted documents are not touched (their entries were posted as they were).
 */
import { and, eq, inArray } from 'drizzle-orm';
import { salesInvoices } from '../schema.js';
import type { DbClient } from './PostingEngine.js';
import { writeSalesAccountRows } from './bookLinks.js';
import { db } from '../db.js';

export async function rebalanceSavedSalesRows(client: DbClient = db): Promise<number> {
  const { rows } = await client.execute(`
    SELECT source_doc_id AS id FROM pending_account_movements
    WHERE status = 'unposted' AND source_doc_type IN ('sales_invoice', 'sales_return')
    GROUP BY source_doc_id HAVING ABS(SUM(debit) - SUM(credit)) > 0.00001` as any) as unknown as { rows: Array<{ id: number }> };
  const ids = rows.map((r) => Number(r.id));
  if (!ids.length) return 0;
  const invoices = await client.select().from(salesInvoices).where(and(inArray(salesInvoices.id, ids), eq(salesInvoices.isPosted, false)));
  for (const invoice of invoices) await client.transaction((tx) => writeSalesAccountRows(tx as any, invoice, invoice.orgId));
  return invoices.length;
}
