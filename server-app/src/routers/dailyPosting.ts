import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { router, protectedProcedure, createCallerFactory } from '../trpc.js';
import { db } from '../db.js';
import { postingRouter } from './posting.js';

/**
 * Periodic posting (decision 2026-12-06: branches save, the center posts).
 *
 * Posts every unposted document of a period (a day, a month, any range) in an
 * order the user controls, through the normal posting procedures (own
 * transaction, permissions, ownership guard, cost at posting). It stops at the
 * first document that cannot be posted and reports it, so nothing after it is
 * posted out of order.
 *
 * Two groupings:
 *   by_day  — day by day; inside each day, the document types in `typeOrder`
 *             (default: purchases, purchase returns, sales, sales returns).
 *   by_type — the whole period one type at a time, in `typeOrder`
 *             (e.g. all of the month's purchases, then its purchase returns,
 *             then its sales). Sales then take the average of the whole
 *             period's purchases.
 * Inside a type, documents follow their date, then the order they were saved.
 */

export const POSTING_DOCUMENT_TYPES = ['purchase', 'purchase_return', 'sale', 'sales_return'] as const;
export type PostingDocumentType = typeof POSTING_DOCUMENT_TYPES[number];
const DEFAULT_TYPE_ORDER: PostingDocumentType[] = ['purchase', 'purchase_return', 'sale', 'sales_return'];

type PeriodDocument = {
  type: PostingDocumentType;
  table: 'purchase' | 'sale';
  id: number;
  number: string;
  day: string;
};

const periodInput = z.object({
  fromDate: z.string(),
  toDate: z.string(),
  warehouseId: z.number().optional(),
  grouping: z.enum(['by_day', 'by_type']).default('by_day'),
  // The document types to post and their order. Types left out are not posted.
  typeOrder: z.array(z.enum(POSTING_DOCUMENT_TYPES)).min(1).default(DEFAULT_TYPE_ORDER)
    .refine((types) => new Set(types).size === types.length, 'لا يمكن تكرار نوع المستند في ترتيب الترحيل'),
});
type PeriodInput = z.infer<typeof periodInput>;

function rowsOf(result: unknown): Array<Record<string, unknown>> {
  const value = result as { rows?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>;
  return Array.isArray(value) ? value : (value.rows ?? []);
}

async function unpostedDocuments(orgId: number, input: PeriodInput): Promise<PeriodDocument[]> {
  const warehouseFilter = input.warehouseId ? sql`AND d.warehouse_id = ${input.warehouseId}` : sql``;
  // Purchases: 'return' is a purchase return; orders do not post, debit notes are posted from sales.
  const purchases = rowsOf(await db.execute(sql`
    SELECT d.id, d.invoice_number AS number, to_char(d.invoice_date, 'YYYY-MM-DD') AS day, d.created_at,
           CASE WHEN d.invoice_type = 'return' THEN 'purchase_return' ELSE 'purchase' END AS type
    FROM purchase_invoices d
    LEFT JOIN document_journals j ON j.id = d.journal_id
    WHERE d.org_id = ${orgId}
      AND d.is_posted = false
      AND d.status::text NOT IN ('draft', 'cancelled')
      AND COALESCE(d.invoice_type, 'invoice') IN ('invoice', 'return')
      AND COALESCE(j.posting_mode, 'manual') <> 'disabled'
      AND d.invoice_date::date BETWEEN ${input.fromDate}::date AND ${input.toDate}::date
      ${warehouseFilter}
  `));
  // Sales: returns and credit notes are sales returns; debit notes are sales.
  const sales = rowsOf(await db.execute(sql`
    SELECT d.id, d.invoice_number AS number, to_char(d.invoice_date, 'YYYY-MM-DD') AS day, d.created_at,
           CASE WHEN d.invoice_type::text IN ('return', 'credit_note') THEN 'sales_return' ELSE 'sale' END AS type
    FROM sales_invoices d
    LEFT JOIN document_journals j ON j.id = d.journal_id
    WHERE d.org_id = ${orgId}
      AND d.is_posted = false
      AND d.status::text NOT IN ('draft', 'cancelled')
      AND d.invoice_type::text IN ('sale', 'return', 'credit_note', 'debit_note')
      AND COALESCE(j.posting_mode, 'manual') <> 'disabled'
      AND d.invoice_date::date BETWEEN ${input.fromDate}::date AND ${input.toDate}::date
      ${warehouseFilter}
  `));
  const toDoc = (table: PeriodDocument['table']) => (row: Record<string, unknown>) => ({
    type: String(row.type) as PostingDocumentType,
    table,
    id: Number(row.id),
    number: String(row.number ?? ''),
    day: String(row.day),
    savedAt: new Date(String(row.created_at)).getTime(),
  });
  const rank = new Map(input.typeOrder.map((type, index) => [type, index]));
  const all = [...purchases.map(toDoc('purchase')), ...sales.map(toDoc('sale'))]
    .filter((doc) => rank.has(doc.type));
  all.sort((a, b) => {
    const byType = rank.get(a.type)! - rank.get(b.type)!;
    const byDay = a.day.localeCompare(b.day);
    const primary = input.grouping === 'by_day' ? (byDay || byType) : (byType || byDay);
    return primary || a.savedAt - b.savedAt || a.id - b.id;
  });
  return all.map(({ savedAt: _savedAt, ...doc }) => doc);
}

const createPostingCaller = createCallerFactory(postingRouter);

export const dailyPostingRouter = router({
  /** What a periodic posting run would post, in order, without posting anything. */
  preview: protectedProcedure
    .input(periodInput)
    .query(async ({ ctx, input }) => {
      const documents = await unpostedDocuments(ctx.user.orgId, input);
      return { documents, count: documents.length };
    }),

  /** Posts the period in the chosen grouping and document-type order. */
  run: protectedProcedure
    .input(periodInput)
    .mutation(async ({ ctx, input }) => {
      const documents = await unpostedDocuments(ctx.user.orgId, input);
      const posting = createPostingCaller(ctx);
      const posted: PeriodDocument[] = [];
      for (const doc of documents) {
        try {
          if (doc.table === 'purchase') {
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
