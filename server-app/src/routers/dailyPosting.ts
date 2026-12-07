import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import {
  newPostingRunId, POSTING_KINDS, postDocument, postingRules, postingSettings, rowsOf, type PostingKind,
} from '../services/postingPipeline.js';

/**
 * Posting center runs (decision 2026-12-06: branches save, the center posts).
 *
 * Posts the unposted documents of a period (a day, a month, any range) in an
 * order the user controls, through the posting engine (rules, checks, own
 * transaction, log). On a document that cannot be posted the run either stops,
 * so nothing after it is posted out of order (default), or records the error
 * and goes on.
 *
 * Two groupings:
 *   by_day  — day by day; inside each day, the document types in `typeOrder`
 *             (default: purchases, purchase returns, sales, sales returns).
 *   by_type — the whole period one type at a time, in `typeOrder`
 *             (e.g. all of the month's purchases, then its purchase returns,
 *             then its sales). Sales then take the average of the whole
 *             period's purchases.
 * Inside a type, documents follow their date, then the order they were saved.
 *
 * Documents the center knows it will not post (drafts, types or books whose
 * rule forbids posting, a closed period, documents with no lines) are listed
 * as excluded with the reason. They are not errors and do not stop a run.
 */

const DEFAULT_TYPE_ORDER: PostingKind[] = [...POSTING_KINDS];

type PeriodDocument = {
  type: PostingKind;
  table: 'purchase' | 'sale';
  id: number;
  number: string;
  day: string;
  party: string;
  total: number;
};
type ExcludedDocument = PeriodDocument & { reason: string };
type FailedDocument = PeriodDocument & { error: string };

const periodInput = z.object({
  fromDate: z.string(),
  toDate: z.string(),
  warehouseId: z.number().optional(),
  grouping: z.enum(['by_day', 'by_type']).default('by_day'),
  // The document types to post and their order. Types left out are not posted.
  typeOrder: z.array(z.enum(POSTING_KINDS)).min(1).default(DEFAULT_TYPE_ORDER)
    .refine((types) => new Set(types).size === types.length, 'لا يمكن تكرار نوع المستند في ترتيب الترحيل'),
});
type PeriodInput = z.infer<typeof periodInput>;

const runInput = periodInput.extend({
  onError: z.enum(['stop', 'continue']).default('stop'),
  // Post only these documents of the period (still in the run's order).
  only: z.array(z.object({ table: z.enum(['purchase', 'sale']), id: z.number().int().positive() })).optional(),
  // Lets the screen follow the run in the posting log while it works.
  runId: z.string().uuid().optional(),
});

async function periodDocuments(orgId: number, input: PeriodInput) {
  const warehouseFilter = input.warehouseId ? sql`AND d.warehouse_id = ${input.warehouseId}` : sql``;
  // Purchases: 'return' is a purchase return; orders do not post, debit notes are posted from sales.
  const purchases = rowsOf(await db.execute(sql`
    SELECT d.id, d.invoice_number AS number, to_char(d.invoice_date, 'YYYY-MM-DD') AS day, d.created_at,
           d.status::text AS status, d.supplier_name AS party, d.total, j.posting_rule_mode,
           EXISTS (SELECT 1 FROM purchase_invoice_items i WHERE i.invoice_id = d.id) AS has_lines,
           CASE WHEN d.invoice_type = 'return' THEN 'purchase_return' ELSE 'purchase' END AS type
    FROM purchase_invoices d
    LEFT JOIN document_journals j ON j.id = d.journal_id
    WHERE d.org_id = ${orgId}
      AND d.is_posted = false
      AND d.status::text <> 'cancelled'
      AND COALESCE(d.invoice_type, 'invoice') IN ('invoice', 'return')
      AND d.invoice_date::date BETWEEN ${input.fromDate}::date AND ${input.toDate}::date
      ${warehouseFilter}
  `));
  // Sales: returns and credit notes are sales returns; debit notes are sales.
  const sales = rowsOf(await db.execute(sql`
    SELECT d.id, d.invoice_number AS number, to_char(d.invoice_date, 'YYYY-MM-DD') AS day, d.created_at,
           d.status::text AS status, d.customer_name AS party, d.total, j.posting_rule_mode,
           EXISTS (SELECT 1 FROM sales_invoice_items i WHERE i.invoice_id = d.id) AS has_lines,
           CASE WHEN d.invoice_type::text IN ('return', 'credit_note') THEN 'sales_return' ELSE 'sale' END AS type
    FROM sales_invoices d
    LEFT JOIN document_journals j ON j.id = d.journal_id
    WHERE d.org_id = ${orgId}
      AND d.is_posted = false
      AND d.status::text <> 'cancelled'
      AND d.invoice_type::text IN ('sale', 'return', 'credit_note', 'debit_note')
      AND d.invoice_date::date BETWEEN ${input.fromDate}::date AND ${input.toDate}::date
      ${warehouseFilter}
  `));
  const [rules, { closedUntil }] = await Promise.all([postingRules(orgId), postingSettings(orgId)]);
  const excludedReason = (row: Record<string, unknown>): string | null => {
    const bookMode = row.posting_rule_mode;
    if (row.status === 'draft') return 'مسودة لم تُعتمد بعد. اعتمدها ثم رحّلها.';
    if (row.has_lines !== true) return 'المستند بلا أي سطر، فلا يوجد ما يُرحَّل. راجعه مع المحاسب.';
    if (closedUntil && String(row.day) <= closedUntil) return `الفترة مقفولة حتى ${closedUntil}.`;
    if (bookMode === 'disabled') return 'الترحيل ممنوع لدفتر هذا المستند حسب قواعد الترحيل.';
    if (!bookMode && rules[String(row.type) as PostingKind].mode === 'disabled') return 'الترحيل ممنوع لهذا النوع حسب قواعد الترحيل.';
    return null;
  };
  const toDoc = (table: PeriodDocument['table']) => (row: Record<string, unknown>) => ({
    doc: {
      type: String(row.type) as PostingKind,
      table,
      id: Number(row.id),
      number: String(row.number ?? ''),
      day: String(row.day),
      party: String(row.party ?? ''),
      total: Number(row.total ?? 0),
    } satisfies PeriodDocument,
    reason: excludedReason(row),
    savedAt: new Date(String(row.created_at)).getTime(),
  });
  const rank = new Map(input.typeOrder.map((type, index) => [type, index]));
  const all = [...purchases.map(toDoc('purchase')), ...sales.map(toDoc('sale'))]
    .filter(({ doc }) => rank.has(doc.type));
  all.sort((a, b) => {
    const byType = rank.get(a.doc.type)! - rank.get(b.doc.type)!;
    const byDay = a.doc.day.localeCompare(b.doc.day);
    const primary = input.grouping === 'by_day' ? (byDay || byType) : (byType || byDay);
    return primary || a.savedAt - b.savedAt || a.doc.id - b.doc.id;
  });
  const documents: PeriodDocument[] = [];
  const excluded: ExcludedDocument[] = [];
  for (const { doc, reason } of all) {
    if (reason) excluded.push({ ...doc, reason });
    else documents.push(doc);
  }
  return { documents, excluded };
}

export const dailyPostingRouter = router({
  /** What a run would post, in order, and what it leaves out and why. Posts nothing. */
  preview: protectedProcedure
    .input(periodInput)
    .query(async ({ ctx, input }) => {
      const { documents, excluded } = await periodDocuments(ctx.user.orgId, input);
      return { documents, count: documents.length, excluded };
    }),

  /** Posts the period in the chosen grouping and document-type order. */
  run: protectedProcedure
    .input(runInput)
    .mutation(async ({ ctx, input }) => {
      const { documents: waiting } = await periodDocuments(ctx.user.orgId, input);
      const only = input.only && new Set(input.only.map((doc) => `${doc.table}:${doc.id}`));
      const documents = only ? waiting.filter((doc) => only.has(`${doc.table}:${doc.id}`)) : waiting;
      const runId = input.runId ?? newPostingRunId();
      const posted: PeriodDocument[] = [];
      const failed: FailedDocument[] = [];
      for (const doc of documents) {
        try {
          await postDocument(ctx.user, doc.table === 'purchase' ? 'purchase' : 'sales', doc.id, { trigger: 'periodic', runId });
          posted.push(doc);
        } catch (error) {
          failed.push({ ...doc, error: error instanceof Error ? error.message : String(error) });
          if (input.onError === 'stop') break;
        }
      }
      return {
        runId,
        completed: failed.length === 0,
        total: documents.length,
        posted,
        postedCount: posted.length,
        failed,
        // Not reached because the run stopped, plus what failed.
        remaining: documents.length - posted.length,
        stoppedAt: input.onError === 'stop' ? failed[0] ?? null : null,
      };
    }),

  /** Live counters of a run in progress, from the posting log. */
  progress: protectedProcedure
    .input(z.object({ runId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const [row] = rowsOf(await db.execute(sql`
        SELECT count(*) FILTER (WHERE succeeded) AS posted, count(*) FILTER (WHERE NOT succeeded) AS failed
        FROM posting_log WHERE org_id = ${ctx.user.orgId} AND run_id = ${input.runId}::uuid
      `));
      return { posted: Number(row?.posted ?? 0), failed: Number(row?.failed ?? 0) };
    }),
});
