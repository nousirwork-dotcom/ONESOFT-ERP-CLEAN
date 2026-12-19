/**
 * Unposted sales documents saved before amounts were kept to the halala may have saved rows (pending_account_movements,
 * which the trial balance reads with «تضمين الحركات غير المرحلة») a fraction of a halala out. Run at startup in each
 * database: those documents' rows are written again by the same code saving them does, now rounded and balanced.
 * Posted documents are not touched (their entries were posted as they were).
 */
import { and, eq, inArray } from 'drizzle-orm';
import { purchaseInvoices, salesInvoices } from '../schema.js';
import type { DbClient } from './PostingEngine.js';
import { writePurchaseAccountRows, writeSalesAccountRows } from './bookLinks.js';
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

/** The same for unposted purchases and their returns: their entry is kept to the halala since d3224738. */
export async function rebalanceSavedPurchaseRows(client: DbClient = db): Promise<number> {
  const { rows } = await client.execute(`
    SELECT source_doc_id AS id FROM pending_account_movements
    WHERE status = 'unposted' AND source_doc_type = 'purchase_invoice'
    GROUP BY source_doc_id HAVING ABS(SUM(debit) - SUM(credit)) > 0.00001 OR BOOL_OR(debit * 100 <> TRUNC(debit * 100) OR credit * 100 <> TRUNC(credit * 100))` as any) as unknown as { rows: Array<{ id: number }> };
  const ids = rows.map((r) => Number(r.id));
  if (!ids.length) return 0;
  const invoices = await client.select().from(purchaseInvoices).where(and(inArray(purchaseInvoices.id, ids), eq(purchaseInvoices.isPosted, false)));
  for (const invoice of invoices) await client.transaction((tx) => writePurchaseAccountRows(tx as any, invoice, invoice.orgId));
  return invoices.length;
}
