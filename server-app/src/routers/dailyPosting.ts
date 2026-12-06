import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { router, protectedProcedure, createCallerFactory } from '../trpc.js';
import { db } from '../db.js';
import { postingRouter } from './posting.js';

/**
 * Daily posting (decision 2026-12-06: branches save, the center posts).
 *
 * Posts every unposted document day by day, oldest day first. Within a day:
 * purchases first, then sales, each group in the order the documents were
 * saved. A sale therefore takes its cost after the same day's purchases were
 * posted, even when the sale was saved before the purchase.
 *
 * Each document is posted by the normal posting procedure (its own
 * transaction, permissions, ownership guard and cost rules). The run stops at
 * the first document that cannot be posted and reports it, so nothing after it
 * is posted out of order.
 */

type DayDocument = { kind: 'purchase' | 'sale'; id: number; number: string; day: string };

const SALES_TYPES_TO_POST = ['sale', 'return', 'credit_note', 'debit_note'];

function rowsOf(result: unknown): Array<Record<string, unknown>> {
  const value = result as { rows?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>;
  return Array.isArray(value) ? value : (value.rows ?? []);
}

async function unpostedDocuments(orgId: number, fromDate: string, toDate: string, warehouseId?: number): Promise<DayDocument[]> {
  const warehouseFilter = warehouseId ? sql`AND d.warehouse_id = ${warehouseId}` : sql``;
  const purchases = rowsOf(await db.execute(sql`
    SELECT d.id, d.invoice_number AS number, to_char(d.invoice_date, 'YYYY-MM-DD') AS day, d.created_at
    FROM purchase_invoices d
    LEFT JOIN document_journals j ON j.id = d.journal_id
    WHERE d.org_id = ${orgId}
      AND d.is_posted = false
      AND d.status::text NOT IN ('draft', 'cancelled')
      AND COALESCE(d.invoice_type, 'invoice') <> 'debit_note'
      AND COALESCE(j.posting_mode, 'manual') <> 'disabled'
      AND d.invoice_date::date BETWEEN ${fromDate}::date AND ${toDate}::date
      ${warehouseFilter}
  `));
  const sales = rowsOf(await db.execute(sql`
    SELECT d.id, d.invoice_number AS number, to_char(d.invoice_date, 'YYYY-MM-DD') AS day, d.created_at
    FROM sales_invoices d
    LEFT JOIN document_journals j ON j.id = d.journal_id
    WHERE d.org_id = ${orgId}
      AND d.is_posted = false
      AND d.status::text NOT IN ('draft', 'cancelled')
      AND d.invoice_type::text IN (${sql.join(SALES_TYPES_TO_POST.map((type) => sql`${type}`), sql`, `)})
      AND COALESCE(j.posting_mode, 'manual') <> 'disabled'
      AND d.invoice_date::date BETWEEN ${fromDate}::date AND ${toDate}::date
      ${warehouseFilter}
  `));
  const toDoc = (kind: DayDocument['kind']) => (row: Record<string, unknown>) => ({
    kind,
    id: Number(row.id),
    number: String(row.number ?? ''),
    day: String(row.day),
    savedAt: new Date(String(row.created_at)).getTime(),
  });
  const all = [...purchases.map(toDoc('purchase')), ...sales.map(toDoc('sale'))];
  // Day ascending; purchases before sales; then save order (created_at, id).
  all.sort((a, b) =>
    a.day.localeCompare(b.day)
    || (a.kind === b.kind ? 0 : a.kind === 'purchase' ? -1 : 1)
    || a.savedAt - b.savedAt
    || a.id - b.id);
  return all.map(({ savedAt: _savedAt, ...doc }) => doc);
}

const createPostingCaller = createCallerFactory(postingRouter);

export const dailyPostingRouter = router({
  /** What a daily posting run would post, in order, without posting anything. */
  preview: protectedProcedure
    .input(z.object({ fromDate: z.string(), toDate: z.string(), warehouseId: z.number().optional() }))
    .query(async ({ ctx, input }) => {
      const documents = await unpostedDocuments(ctx.user.orgId, input.fromDate, input.toDate, input.warehouseId);
      return { documents, count: documents.length };
    }),

  /** Posts the period day by day: purchases, then sales, in save order. */
  run: protectedProcedure
    .input(z.object({ fromDate: z.string(), toDate: z.string(), warehouseId: z.number().optional() }))
    .mutation(async ({ ctx, input }) => {
      const documents = await unpostedDocuments(ctx.user.orgId, input.fromDate, input.toDate, input.warehouseId);
      const posting = createPostingCaller(ctx);
      const posted: DayDocument[] = [];
      for (const doc of documents) {
        try {
          if (doc.kind === 'purchase') {
            await posting.postPurchaseInvoice({ invoiceId: doc.id });
          } else {
            await posting.postSalesInvoice({ invoiceId: doc.id });
          }
          posted.push(doc);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return {
            completed: false,
            posted,
            postedCount: posted.length,
            remaining: documents.length - posted.length,
            stoppedAt: { ...doc, error: message },
          };
        }
      }
      return { completed: true, posted, postedCount: posted.length, remaining: 0, stoppedAt: null };
    }),
});
