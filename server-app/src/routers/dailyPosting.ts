import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import {
  documentsOfRun, holdPosting, KIND_TABLE, newPostingRunId, POSTING_KINDS, postDocument, postingRules, postingSettings, rowsOf,
  testDocument, unpostDocument, type PostingKind,
} from '../services/postingPipeline.js';
import { holdText, postingHold, postingHolds } from '../services/postingHolds.js';
import { countWarnings, documentWarnings, financialWarnings, stockVoucherWarnings } from '../services/postingChecks.js';

/**
 * Posting center runs (decision 2026-12-06: branches save, the center posts).
 *
 * Posts the unposted documents of a period (a day, a month, any range) in an
 * order the user controls, through the posting engine (rules, checks, own
 * transaction, log). On a document that cannot be posted the run either stops,
 * so nothing after it is posted out of order (default), or records the error
 * and goes on.
 *
 * Three groupings:
 *   by_day  — day by day; inside each day, the document types in `typeOrder`
 *             (default: POSTING_KINDS, what brings stock in first).
 *   by_type — the whole period one type at a time, in `typeOrder`
 *             (e.g. all of the month's purchases, then its purchase returns,
 *             then its sales). Sales then take the average of the whole
 *             period's purchases.
 *   by_entry — in the order the documents were saved, whatever their type.
 * Inside a type, documents follow their date, then the order they were saved.
 *
 * Documents the center knows it will not post (drafts, types or books whose
 * rule forbids posting, a closed period, documents with no lines) are listed
 * as excluded with the reason. They are not errors and do not stop a run.
 */

const DEFAULT_TYPE_ORDER: PostingKind[] = [...POSTING_KINDS];

const DOCUMENT_TABLES = ['purchase', 'sale', 'stock', 'receipt', 'payment', 'entry', 'count'] as const;

type PeriodDocument = {
  type: PostingKind;
  table: typeof DOCUMENT_TABLES[number];
  id: number;
  number: string;
  day: string;
  party: string;
  total: number;
};
type ExcludedDocument = PeriodDocument & { reason: string; /** Left out by «تعليق الترحيل». */ onHold: boolean };

const documentInput = z.object({ table: z.enum(DOCUMENT_TABLES), id: z.number().int().positive() });

const periodInput = z.object({
  fromDate: z.string(),
  toDate: z.string(),
  warehouseId: z.number().optional(),
  grouping: z.enum(['by_day', 'by_type', 'by_entry']).default('by_day'),
  // Document numbers, compared naturally (S9 before S10).
  fromNumber: z.string().trim().max(100).optional(),
  toNumber: z.string().trim().max(100).optional(),
  // The document types to post and their order. Types left out are not posted.
  typeOrder: z.array(z.enum(POSTING_KINDS)).min(1).default(DEFAULT_TYPE_ORDER)
    .refine((types) => new Set(types).size === types.length, 'لا يمكن تكرار نوع المستند في ترتيب الترحيل'),
});
type PeriodInput = z.infer<typeof periodInput>;

const runInput = periodInput.extend({
  onError: z.enum(['stop', 'continue']).default('stop'),
  // Post only these documents of the period (still in the run's order).
  only: z.array(z.object({ table: z.enum(DOCUMENT_TABLES), id: z.number().int().positive() })).optional(),
  // Check the documents: try each one and roll it back (nothing is posted), and list what is missing in it.
  testOnly: z.boolean().default(false),
  // Lets the screen follow, stop and undo the run.
  runId: z.string().uuid().optional(),
});

/** Runs in progress in this server process, kept a while after they end. */
type RunState = {
  orgId: number; total: number; posted: number; failed: number;
  current: string | null; startedAt: number; endedAt: number | null; stopRequested: boolean;
};
const runs = new Map<string, RunState>();
const RUN_KEPT_MS = 10 * 60 * 1000;
const runOf = (orgId: number, runId: string) => {
  const run = runs.get(runId);
  return run?.orgId === orgId ? run : undefined;
};
/**
 * Goes through the documents in order, keeping the counters the screen follows
 * and stopping between documents when asked to.
 */
async function executeRun<T extends { number: string }>(
  orgId: number, runId: string, documents: T[], stopOnError: boolean, work: (doc: T) => Promise<unknown>,
) {
  if (runs.has(runId)) throw new Error('العملية دي بدأت بالفعل');
  const state: RunState = {
    orgId, total: documents.length, posted: 0, failed: 0,
    current: null, startedAt: Date.now(), endedAt: null, stopRequested: false,
  };
  runs.set(runId, state);
  const done: T[] = [];
  const failed: Array<T & { error: string }> = [];
  for (const doc of documents) {
    if (state.stopRequested) break;
    state.current = doc.number;
    try {
      await work(doc);
      done.push(doc);
      state.posted += 1;
    } catch (error) {
      failed.push({ ...doc, error: error instanceof Error ? error.message : String(error) });
      state.failed += 1;
      if (stopOnError) break;
    }
  }
  state.current = null;
  state.endedAt = Date.now();
  setTimeout(() => runs.delete(runId), RUN_KEPT_MS).unref();
  return {
    runId, done, failed,
    total: documents.length,
    stoppedByUser: state.stopRequested && done.length + failed.length < documents.length,
    durationMs: state.endedAt - state.startedAt,
    stoppedAt: stopOnError ? failed[0] ?? null : null,
  };
}

/** The engine's name for a document's table. */
const engineTable = (table: PeriodDocument['table']) => (table === 'sale' ? 'sales' : table);

const unpostTarget = z.object({
  kind: z.enum(POSTING_KINDS),
  number: z.string().trim().min(1).max(100),
  // false = every branch's later documents, not only those of the target's
  // warehouse (and of the warehouses later transfers connect it to).
  sameWarehouse: z.boolean().default(true),
});

/**
 * What to unpost to get back to before a document was posted: everything
 * posted after it, then the document itself, last posted first.
 */
async function documentsBackTo(orgId: number, input: z.infer<typeof unpostTarget>) {
  const table = KIND_TABLE[input.kind];
  const rows = rowsOf(await db.execute(sql`
    WITH posted AS (
      SELECT 'sale' AS source, d.id, d.invoice_number AS number, d.invoice_date, d.warehouse_id, d.customer_name AS party, d.total * d.base_rate AS total,
             NULL::integer AS to_warehouse_id, d.posting_seq AS seq, j.allow_unpost,
             CASE WHEN d.invoice_type::text IN ('return', 'credit_note') THEN 'sales_return' WHEN d.invoice_type::text = 'order' THEN 'sales_order' WHEN d.invoice_type::text = 'quote' THEN 'sales_quote' ELSE 'sale' END AS type
      FROM sales_invoices d LEFT JOIN document_journals j ON j.id = d.journal_id
      WHERE d.org_id = ${orgId} AND d.is_posted
      UNION ALL
      SELECT 'purchase', d.id, d.invoice_number, d.invoice_date, d.warehouse_id, d.supplier_name, d.total * d.base_rate,
             NULL::integer, d.posting_seq, j.allow_unpost,
             CASE d.invoice_type WHEN 'return' THEN 'purchase_return' WHEN 'order' THEN 'purchase_order' WHEN 'quote' THEN 'purchase_quote' ELSE 'purchase' END
      FROM purchase_invoices d LEFT JOIN document_journals j ON j.id = d.journal_id
      WHERE d.org_id = ${orgId} AND d.is_posted
      UNION ALL
      SELECT 'stock', d.id, d.voucher_number, d.voucher_date, d.warehouse_id, d.reason, d.total_cost,
             d.to_warehouse_id, d.posting_seq, j.allow_unpost, 'stock_' || d.type::text
      FROM stock_vouchers d LEFT JOIN document_journals j ON j.id = d.source_journal_id
      WHERE d.org_id = ${orgId} AND d.is_posted AND d.source_doc_id IS NULL AND d.posting_seq IS NOT NULL
      UNION ALL
      SELECT 'count', d.id, d.count_number, d.created_at, d.warehouse_id, d.notes, 0,
             NULL, d.posting_seq, j.allow_unpost, 'inventory_count'
      FROM inventory_counts d LEFT JOIN document_journals j ON j.id = d.journal_id
      WHERE d.org_id = ${orgId} AND d.is_posted AND d.posting_seq IS NOT NULL
      UNION ALL
      SELECT 'receipt', d.id, d.voucher_number, d.voucher_date, j.warehouse_id, d.received_from, d.amount * d.base_rate,
             NULL, d.posting_seq, j.allow_unpost, 'receipt_voucher'
      FROM receipt_vouchers d LEFT JOIN document_journals j ON j.id = d.journal_id
      WHERE d.org_id = ${orgId} AND d.is_posted
      UNION ALL
      SELECT 'payment', d.id, d.voucher_number, d.voucher_date, j.warehouse_id, d.paid_to, d.amount * d.base_rate,
             NULL, d.posting_seq, j.allow_unpost, 'payment_voucher'
      FROM payment_vouchers d LEFT JOIN document_journals j ON j.id = d.journal_id
      WHERE d.org_id = ${orgId} AND d.is_posted
      UNION ALL
      SELECT 'entry', d.id, d.entry_number, d.entry_date, j.warehouse_id, d.description, d.total_debit,
             NULL, d.posting_seq, j.allow_unpost, 'journal_entry'
      FROM journal_entries d LEFT JOIN document_journals j ON j.id = d.journal_id
      WHERE d.org_id = ${orgId} AND d.status::text = 'posted' AND d.entry_type = 'manual'
    ), target AS (
      SELECT * FROM posted WHERE source = ${table === 'sales' ? 'sale' : table} AND type = ${input.kind} AND number = ${input.number}
      ORDER BY seq DESC NULLS LAST LIMIT 1
    )
    SELECT p.*, to_char(p.invoice_date, 'YYYY-MM-DD') AS day
    FROM posted p, target t
    WHERE p.seq > t.seq OR (p.source = t.source AND p.id = t.id)
    ORDER BY p.seq, p.id
  `));
  if (!rows.length) throw new Error('لا يوجد مستند مرحّل بهذا النوع والرقم');
  // Oldest first: a transfer ties its two warehouses together from then on.
  const tied = new Set<unknown>();
  const affected = !input.sameWarehouse ? rows : rows.filter((row, index) => {
    const own = [row.warehouse_id, ...(row.to_warehouse_id ? [row.to_warehouse_id] : [])];
    if (index > 0 && !own.some((id) => tied.has(id))) return false;
    own.forEach((id) => tied.add(id));
    return true;
  });
  const [rules, { closedUntil }] = await Promise.all([postingRules(orgId), postingSettings(orgId)]);
  return affected.reverse().map((row) => {
    const type = String(row.type) as PostingKind;
    const day = String(row.day);
    return {
      type, day,
      table: String(row.source) as PeriodDocument['table'],
      id: Number(row.id),
      number: String(row.number ?? ''),
      party: String(row.party ?? ''),
      total: Number(row.total ?? 0),
      blocked: closedUntil && day <= closedUntil ? `الفترة مقفولة حتى ${closedUntil}`
        : !rules[type].allowUnpost || row.allow_unpost === false ? 'فك الترحيل ممنوع لهذا النوع أو الدفتر' : null,
    };
  });
}

const compareNumbers = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;

export async function periodDocuments(orgId: number, input: PeriodInput) {
  const warehouseFilter = input.warehouseId ? sql`AND d.warehouse_id = ${input.warehouseId}` : sql``;
  // Purchases: 'return' is a purchase return; orders do not post, debit notes are posted from sales.
  const purchases = rowsOf(await db.execute(sql`
    SELECT d.id, d.invoice_number AS number, to_char(d.invoice_date, 'YYYY-MM-DD') AS day, d.created_at, d.owner_site_id AS owner_site,
           d.status::text AS status, d.supplier_name AS party, d.total * d.base_rate AS total, j.posting_rule_mode,
           EXISTS (SELECT 1 FROM purchase_invoice_items i WHERE i.invoice_id = d.id) AS has_lines,
           CASE d.invoice_type WHEN 'return' THEN 'purchase_return' WHEN 'order' THEN 'purchase_order' WHEN 'quote' THEN 'purchase_quote' ELSE 'purchase' END AS type
    FROM purchase_invoices d
    LEFT JOIN document_journals j ON j.id = d.journal_id
    WHERE d.org_id = ${orgId}
      AND d.is_posted = false
      AND d.status::text <> 'cancelled'
      AND COALESCE(d.invoice_type, 'invoice') IN ('invoice', 'return', 'order', 'quote')
      AND d.invoice_date::date BETWEEN ${input.fromDate}::date AND ${input.toDate}::date
      ${warehouseFilter}
  `));
  // Sales: returns and credit notes are sales returns; debit notes are sales.
  const sales = rowsOf(await db.execute(sql`
    SELECT d.id, d.invoice_number AS number, to_char(d.invoice_date, 'YYYY-MM-DD') AS day, d.created_at, d.owner_site_id AS owner_site,
           d.status::text AS status, d.customer_name AS party, d.total * d.base_rate AS total, j.posting_rule_mode,
           EXISTS (SELECT 1 FROM sales_invoice_items i WHERE i.invoice_id = d.id) AS has_lines,
           CASE WHEN d.invoice_type::text IN ('return', 'credit_note') THEN 'sales_return' WHEN d.invoice_type::text = 'order' THEN 'sales_order' WHEN d.invoice_type::text = 'quote' THEN 'sales_quote' ELSE 'sale' END AS type
    FROM sales_invoices d
    LEFT JOIN document_journals j ON j.id = d.journal_id
    WHERE d.org_id = ${orgId}
      AND d.is_posted = false
      AND d.status::text <> 'cancelled'
      AND d.invoice_type::text IN ('sale', 'return', 'credit_note', 'debit_note', 'order', 'quote')
      AND d.invoice_date::date BETWEEN ${input.fromDate}::date AND ${input.toDate}::date
      ${warehouseFilter}
  `));
  // Vouchers generated by posting an invoice are part of that invoice.
  const vouchers = rowsOf(await db.execute(sql`
    SELECT d.id, d.voucher_number AS number, to_char(d.voucher_date, 'YYYY-MM-DD') AS day, d.created_at, d.owner_site_id AS owner_site,
           d.status, d.reason AS party, d.total_cost AS total, j.posting_rule_mode,
           EXISTS (SELECT 1 FROM stock_voucher_items i WHERE i.voucher_id = d.id) AS has_lines,
           'stock_' || d.type::text AS type, d.receipt_status
    FROM stock_vouchers d
    LEFT JOIN document_journals j ON j.id = d.source_journal_id
    WHERE d.org_id = ${orgId}
      AND d.is_posted = false
      AND d.source_doc_id IS NULL
      AND d.status <> 'cancelled'
      AND d.voucher_date::date BETWEEN ${input.fromDate}::date AND ${input.toDate}::date
      ${warehouseFilter}
  `));
  const counts = rowsOf(await db.execute(sql`
    SELECT d.id, d.count_number AS number, to_char(d.created_at, 'YYYY-MM-DD') AS day, d.created_at, d.owner_site_id AS owner_site, d.status::text AS status,
           d.notes AS party, 0 AS total, j.posting_rule_mode, 'inventory_count' AS type,
           EXISTS (SELECT 1 FROM inventory_count_items i WHERE i.count_id = d.id) AS has_lines
    FROM inventory_counts d LEFT JOIN document_journals j ON j.id = d.journal_id
    WHERE d.org_id = ${orgId} AND d.is_posted = false AND d.status::text <> 'cancelled'
      AND d.created_at::date BETWEEN ${input.fromDate}::date AND ${input.toDate}::date ${warehouseFilter}
  `));
  // Vouchers and entries belong to their book's warehouse.
  const bookWarehouse = input.warehouseId ? sql`AND j.warehouse_id = ${input.warehouseId}` : sql``;
  const financial = rowsOf(await db.execute(sql`
    SELECT d.*, to_char(d.date, 'YYYY-MM-DD') AS day, j.posting_rule_mode
    FROM (
      SELECT 'receipt' AS source, 'receipt_voucher' AS type, id, org_id, voucher_number AS number, voucher_date AS date, created_at,
             status, received_from AS party, amount * base_rate AS total, journal_id, true AS has_lines, owner_site_id AS owner_site
      FROM receipt_vouchers WHERE is_posted = false
      UNION ALL
      SELECT 'payment', 'payment_voucher', id, org_id, voucher_number, voucher_date, created_at,
             status, paid_to, amount * base_rate, journal_id, true, owner_site_id
      FROM payment_vouchers WHERE is_posted = false
      UNION ALL
      SELECT 'entry', 'journal_entry', e.id, e.org_id, e.entry_number, e.entry_date, e.created_at,
             e.status::text, e.description, e.total_debit, e.journal_id,
             EXISTS (SELECT 1 FROM journal_entry_lines i WHERE i.entry_id = e.id), e.owner_site_id
      FROM journal_entries e WHERE e.entry_type = 'manual' AND e.status::text IN ('draft', 'unposted')
    ) d
    LEFT JOIN document_journals j ON j.id = d.journal_id
    WHERE d.org_id = ${orgId} AND d.date::date BETWEEN ${input.fromDate}::date AND ${input.toDate}::date ${bookWarehouse}
  `));
  const [rules, { closedUntil }, { rows: sites }] = await Promise.all([
    postingRules(orgId), postingSettings(orgId),
    db.execute(sql`SELECT id, name, onesoft_self_site() AS self FROM sync_sites`),
  ]);
  const self = Number(sites[0]?.self ?? 0);
  const siteName = new Map(sites.map((row) => [Number(row.id), String(row.name)]));
  const { rows: open } = await db.execute(sql`
    SELECT DISTINCT ON (doc_table, document_id) doc_table, document_id, status FROM document_approvals
    WHERE org_id = ${orgId} ORDER BY doc_table, document_id, id DESC`);
  const held = new Map(open.filter((row) => row.status !== 'approved').map((row) => [`${row.doc_table}:${row.document_id}`, row.status]));
  const onHold = await postingHolds(db, orgId);
  const excludedReason = (row: Record<string, unknown>): string | null => {
    const bookMode = row.posting_rule_mode;
    if (row.status === 'draft') return 'مسودة لم تُعتمد بعد. اعتمدها ثم رحّلها.';
    if (Number(row.owner_site ?? 0) !== self) return `في مراجعة «${siteName.get(Number(row.owner_site)) ?? 'الفرع'}»: لم يُسلَّم للمركز الرئيسي بعد.`;
    if (row.has_lines !== true) return 'المستند بلا أي سطر، فلا يوجد ما يُرحَّل. راجعه مع المحاسب.';
    // A transfer into a warehouse that receives by approval posts once accepted; until then it holds no one else back.
    if (row.receipt_status === 'pending') return 'سند تحويل بانتظار موافقة المستلم؛ يُرحَّل بعد قبوله.';
    if (row.receipt_status === 'rejected') return 'سند تحويل رفضه المستلم؛ يعدّله المرسِل ويرسله مرة أخرى أو يحذفه.';
    if (closedUntil && String(row.day) <= closedUntil) return `الفترة مقفولة حتى ${closedUntil}.`;
    if (bookMode === 'disabled') return 'الترحيل ممنوع لدفتر هذا المستند حسب قواعد الترحيل.';
    if (!bookMode && rules[String(row.type) as PostingKind].mode === 'disabled') return 'الترحيل ممنوع لهذا النوع حسب قواعد الترحيل.';
    return null;
  };
  const toDoc = (table: PeriodDocument['table']) => (row: Record<string, unknown>) => ({
    hold: onHold.get(`${engineTable(table)}:${row.id}`) ?? null,
    doc: {
      type: String(row.type) as PostingKind,
      table,
      id: Number(row.id),
      number: String(row.number ?? ''),
      day: String(row.day),
      party: String(row.party ?? ''),
      total: Number(row.total ?? 0),
    } satisfies PeriodDocument,
    reason: excludedReason(row) ?? ({ pending: 'بانتظار الاعتماد من شاشة الاعتمادات.', rejected: 'مرفوض من المعتمد، ولسه ما اتعدّلش.' } as Record<string, string>)[String(held.get(`${engineTable(table)}:${row.id}`))] ?? null,
    savedAt: new Date(String(row.created_at)).getTime(),
  });
  const rank = new Map(input.typeOrder.map((type, index) => [type, index]));
  const all = [...purchases.map(toDoc('purchase')), ...sales.map(toDoc('sale')), ...vouchers.map(toDoc('stock')), ...counts.map(toDoc('count')),
    ...financial.map((row) => toDoc(String(row.source) as PeriodDocument['table'])(row))]
    .filter(({ doc }) => rank.has(doc.type)
      && (!input.fromNumber || compareNumbers(doc.number, input.fromNumber) >= 0)
      && (!input.toNumber || compareNumbers(doc.number, input.toNumber) <= 0));
  all.sort((a, b) => {
    if (input.grouping === 'by_entry') return a.savedAt - b.savedAt || a.doc.id - b.doc.id;
    const byType = rank.get(a.doc.type)! - rank.get(b.doc.type)!;
    const byDay = a.doc.day.localeCompare(b.doc.day);
    const primary = input.grouping === 'by_day' ? (byDay || byType) : (byType || byDay);
    return primary || a.savedAt - b.savedAt || a.doc.id - b.doc.id;
  });
  const documents: PeriodDocument[] = [];
  const excluded: ExcludedDocument[] = [];
  for (const { doc, reason, hold } of all) {
    const left = [hold && `${holdText(hold)}.`, reason].filter(Boolean).join(' ');
    if (left) excluded.push({ ...doc, reason: left, onHold: !!hold });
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
      const outcome = await executeRun(ctx.user.orgId, runId, documents, input.onError === 'stop', (doc) => {
        const table = engineTable(doc.table);
        return input.testOnly
          ? testDocument(ctx.user, table, doc.id)
          : postDocument(ctx.user, table, doc.id, { trigger: 'periodic', runId });
      });
      const { done: posted, failed } = outcome;
      const warnings: Array<PeriodDocument & { warnings: string[] }> = [];
      if (input.testOnly) {
        const reached = [...posted, ...failed.map(({ error: _error, ...doc }) => doc)];
        const idsOf = (table: PeriodDocument['table']) => reached.filter((doc) => doc.table === table).map((doc) => doc.id);
        const found = {
          sale: await documentWarnings(ctx.user.orgId, 'sales', idsOf('sale')),
          purchase: await documentWarnings(ctx.user.orgId, 'purchase', idsOf('purchase')),
          stock: await stockVoucherWarnings(ctx.user.orgId, idsOf('stock')),
          count: await countWarnings(ctx.user.orgId, idsOf('count')),
          receipt: await financialWarnings(ctx.user.orgId, 'receipt', idsOf('receipt')),
          payment: await financialWarnings(ctx.user.orgId, 'payment', idsOf('payment')),
          entry: await financialWarnings(ctx.user.orgId, 'entry', idsOf('entry')),
        };
        for (const doc of reached) {
          const own = found[doc.table].get(doc.id);
          if (own) warnings.push({ ...doc, warnings: own });
        }
      }
      return {
        runId,
        testOnly: input.testOnly,
        stoppedByUser: outcome.stoppedByUser,
        durationMs: outcome.durationMs,
        completed: posted.length === documents.length,
        total: documents.length,
        posted,
        postedCount: posted.length,
        failed,
        warnings,
        // Not reached because the run stopped, plus what failed.
        remaining: documents.length - posted.length,
        stoppedAt: outcome.stoppedAt,
      };
    }),

  /** Whether a document's posting is on hold, and why. */
  holdOf: protectedProcedure.input(documentInput).query(({ ctx, input }) => postingHold(db, ctx.user.orgId, engineTable(input.table), input.id)),

  /** «تعليق الترحيل»: runs pass the document over, and its own button refuses, until it is released. */
  postHold: protectedProcedure
    .input(documentInput.extend({ held: z.boolean(), reason: z.string().trim().max(300).optional() }))
    .mutation(async ({ ctx, input }) => { await holdPosting(ctx.user, engineTable(input.table), input.id, input.held, input.reason); return { held: input.held }; }),

  /** Live counters of a run in progress. */
  progress: protectedProcedure
    .input(z.object({ runId: z.string().uuid() }))
    .query(({ ctx, input }) => {
      const run = runOf(ctx.user.orgId, input.runId);
      return {
        posted: run?.posted ?? 0,
        failed: run?.failed ?? 0,
        current: run?.current ?? null,
        elapsedMs: run ? (run.endedAt ?? Date.now()) - run.startedAt : 0,
      };
    }),

  /** Stops a run after the document it is working on. What was posted stays posted. */
  stop: protectedProcedure
    .input(z.object({ runId: z.string().uuid() }))
    .mutation(({ ctx, input }) => {
      const run = runOf(ctx.user.orgId, input.runId);
      if (run) run.stopRequested = true;
      return { stopping: !!run && run.endedAt === null };
    }),

  /**
   * Unposts what a run posted, last document first, through the engine (so the
   * unpost rules apply). Stops at the first document that cannot be unposted.
   */
  undo: protectedProcedure
    .input(z.object({ runId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      if (runOf(ctx.user.orgId, input.runId)?.endedAt === null) throw new Error('أوقف الترحيل الأول ثم تراجع');
      const documents = await documentsOfRun(ctx.user.orgId, input.runId, 'post');
      let undone = 0;
      for (const doc of documents) {
        try {
          await unpostDocument(ctx.user, doc.table, doc.id, 'تراجع عن عملية ترحيل');
          undone += 1;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return { undone, remaining: documents.length - undone, stoppedAt: { type: doc.type, number: doc.number, day: doc.day, error: message } };
        }
      }
      return { undone, remaining: 0, stoppedAt: null };
    }),

  /** Everything that has to be unposted to unpost a document, in order. Changes nothing. */
  unpostPreview: protectedProcedure
    .input(unpostTarget)
    .query(async ({ ctx, input }) => ({ documents: await documentsBackTo(ctx.user.orgId, input) })),

  /** Unposts back to (and including) a document; stops at the first that is refused. */
  unpostRun: protectedProcedure
    .input(unpostTarget.extend({ runId: z.string().uuid(), expected: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const documents = await documentsBackTo(ctx.user.orgId, input);
      if (documents.length !== input.expected) throw new Error('المستندات المرحّلة اتغيرت بعد المعاينة. اعمل معاينة تاني');
      const blocked = documents.find((doc) => doc.blocked);
      if (blocked) throw new Error(`${blocked.number}: ${blocked.blocked}`);
      return executeRun(ctx.user.orgId, input.runId, documents, true, (doc) =>
        unpostDocument(ctx.user, engineTable(doc.table), doc.id, `إلغاء ترحيل حتى ${input.number}`, input.runId));
    }),

  /** Posts again what an unpost run unposted, in the original posting order. */
  repost: protectedProcedure
    .input(z.object({ runId: z.string().uuid(), newRunId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      if (runOf(ctx.user.orgId, input.runId)?.endedAt === null) throw new Error('أوقف العملية الأول ثم تراجع');
      const documents = await documentsOfRun(ctx.user.orgId, input.runId, 'unpost');
      return executeRun(ctx.user.orgId, input.newRunId, documents, true, (doc) =>
        postDocument(ctx.user, doc.table, doc.id, { trigger: 'periodic', runId: input.newRunId }));
    }),
});
