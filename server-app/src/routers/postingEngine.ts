import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { router, protectedProcedure, adminProcedure } from '../trpc.js';
import { db } from '../db.js';
import { closedYears } from '../services/fiscalYears.js';
import { assertPostableAccounts } from '../services/financialPosting.js';
import {
  KIND_BOOK_TYPES, POSTING_KINDS, POSTING_MODES, postingRules, postingSettings, rowsOf,
  type PostingKind,
} from '../services/postingPipeline.js';

/** The accounts each type of book posts to, and the columns that hold them. */
const ACCOUNT_COLUMNS = {
  purchase: 'purchase_account_id', supplier: 'supplier_account_id', cash: 'cash_account_id', tax: 'tax_account_id',
  discount: 'discount_account_id', sales: 'sales_account_id', customer: 'credit_account_id',
  inventory: 'inventory_account_id', cost: 'cogs_account_id',
} as const;
type AccountField = keyof typeof ACCOUNT_COLUMNS;
const ACCOUNT_FIELDS = Object.keys(ACCOUNT_COLUMNS) as [AccountField, ...AccountField[]];
const BOOK_ACCOUNTS: Record<string, AccountField[]> = {
  purchase_invoice: ['purchase', 'supplier', 'cash', 'tax', 'discount'],
  purchase_return: ['purchase', 'supplier', 'cash', 'tax', 'discount'],
  sales_invoice: ['sales', 'customer', 'cash', 'tax', 'discount'],
  sales_return: ['sales', 'customer', 'cash', 'tax', 'discount'],
  stock_receipt_items: ['inventory', 'purchase', 'cost'],
  stock_issue_items: ['inventory', 'cost'],
  inventory_count: ['inventory', 'cost'],
};

/** Posting engine screens: rules per document type, book exceptions, accounts, log. */
export const postingEngineRouter = router({
  rules: protectedProcedure.query(async ({ ctx }) => {
    const orgId = ctx.user.orgId;
    const [rules, settings] = await Promise.all([postingRules(orgId), postingSettings(orgId)]);
    const books = rowsOf(await db.execute(sql`
      SELECT id, code, name, doc_type, posting_rule_mode, allow_unpost
      FROM document_journals
      WHERE org_id = ${orgId} AND is_active = true
      ORDER BY doc_type, sort_order, code, id
    `));
    return {
      canEdit: ctx.user.role === 'admin' || ctx.user.role === 'superadmin',
      settings,
      kinds: POSTING_KINDS.map((kind) => ({
        kind,
        ...rules[kind],
        books: books.filter((book) => KIND_BOOK_TYPES[kind].includes(String(book.doc_type))).map((book) => ({
          id: Number(book.id),
          code: String(book.code ?? ''),
          name: String(book.name ?? ''),
          mode: book.posting_rule_mode ? String(book.posting_rule_mode) : null,
          allowUnpost: book.allow_unpost !== false,
        })),
      })),
    };
  }),

  setRule: adminProcedure
    .input(z.object({ kind: z.enum(POSTING_KINDS), mode: z.enum(POSTING_MODES), allowUnpost: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      await db.execute(sql`
        INSERT INTO posting_rules (org_id, doc_kind, mode, allow_unpost, updated_by)
        VALUES (${ctx.user.orgId}, ${input.kind}, ${input.mode}, ${input.allowUnpost}, ${ctx.user.id})
        ON CONFLICT (org_id, doc_kind) DO UPDATE
          SET mode = EXCLUDED.mode, allow_unpost = EXCLUDED.allow_unpost,
              updated_by = EXCLUDED.updated_by, updated_at = now()
      `);
      return { success: true };
    }),

  /** A book's exception; mode null = follow the document type's rule. */
  setBook: adminProcedure
    .input(z.object({ journalId: z.number().int().positive(), mode: z.enum(POSTING_MODES).nullable(), allowUnpost: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const updated = rowsOf(await db.execute(sql`
        UPDATE document_journals
        SET posting_rule_mode = ${input.mode}, allow_unpost = ${input.allowUnpost}, updated_at = now()
        WHERE id = ${input.journalId} AND org_id = ${ctx.user.orgId}
        RETURNING id
      `));
      if (!updated.length) throw new Error('الدفتر غير موجود');
      return { success: true };
    }),

  setSettings: adminProcedure
    .input(z.object({
      closedUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
      requirePostedStock: z.boolean(),
    }))
    .mutation(async ({ ctx, input }) => {
      const closedYear = (await closedYears(db, ctx.user.orgId)).at(-1);
      if (closedYear && (input.closedUntil ?? '') < closedYear.end) {
        throw new Error(`سنة ${closedYear.label} مقفولة؛ افتحها من شاشة الفترات المحاسبية وإقفال السنة المالية أولًا`);
      }
      await db.execute(sql`
        INSERT INTO posting_settings (org_id, closed_until, require_posted_stock, updated_by)
        VALUES (${ctx.user.orgId}, ${input.closedUntil}::date, ${input.requirePostedStock}, ${ctx.user.id})
        ON CONFLICT (org_id) DO UPDATE
          SET closed_until = EXCLUDED.closed_until, require_posted_stock = EXCLUDED.require_posted_stock,
              updated_by = EXCLUDED.updated_by, updated_at = now()
      `);
      return { success: true };
    }),

  /** Where the difference goes when a foreign invoice is settled at another rate. */
  setFxAccount: adminProcedure
    .input(z.object({ accountId: z.number().int().positive().nullable() }))
    .mutation(async ({ ctx, input }) => {
      if (input.accountId) await assertPostableAccounts(db, ctx.user.orgId, [input.accountId]);
      await db.execute(sql`
        INSERT INTO posting_settings (org_id, fx_account_id, updated_by) VALUES (${ctx.user.orgId}, ${input.accountId}, ${ctx.user.id})
        ON CONFLICT (org_id) DO UPDATE SET fx_account_id = EXCLUDED.fx_account_id, updated_by = EXCLUDED.updated_by, updated_at = now()
      `);
      return { success: true };
    }),

  bookAccounts: protectedProcedure.query(async ({ ctx }) => {
    const books = rowsOf(await db.execute(sql`
      SELECT * FROM document_journals WHERE org_id = ${ctx.user.orgId} AND is_active = true ORDER BY doc_type, sort_order, code, id
    `));
    return {
      canEdit: ctx.user.role === 'admin' || ctx.user.role === 'superadmin',
      types: Object.entries(BOOK_ACCOUNTS).map(([type, fields]) => ({
        type, fields,
        books: books.filter((book) => book.doc_type === type).map((book) => ({
          id: Number(book.id), code: String(book.code ?? ''), name: String(book.name ?? ''),
          accounts: Object.fromEntries(fields.map((field) => [field, book[ACCOUNT_COLUMNS[field]] ? Number(book[ACCOUNT_COLUMNS[field]]) : null])) as Partial<Record<AccountField, number | null>>,
        })),
      })).filter((group) => group.books.length),
    };
  }),

  /** Sets one account in one or more books. */
  setBookAccount: adminProcedure
    .input(z.object({
      journalIds: z.array(z.number().int().positive()).min(1).max(500),
      field: z.enum(ACCOUNT_FIELDS),
      accountId: z.number().int().positive().nullable(),
    }))
    .mutation(async ({ ctx, input }) => {
      if (input.accountId) await assertPostableAccounts(db, ctx.user.orgId, [input.accountId]);
      await db.execute(sql`
        UPDATE document_journals SET ${sql.identifier(ACCOUNT_COLUMNS[input.field])} = ${input.accountId}, updated_at = now()
        WHERE org_id = ${ctx.user.orgId} AND id IN (${sql.join(input.journalIds.map((id) => sql`${id}`), sql`, `)})
      `);
      return { success: true };
    }),

  log: protectedProcedure
    .input(z.object({
      kind: z.enum(POSTING_KINDS).optional(),
      failedOnly: z.boolean().default(false),
      search: z.string().trim().max(100).optional(),
      beforeId: z.number().int().positive().optional(),
    }))
    .query(async ({ ctx, input }) => {
      const limit = 100;
      const rows = rowsOf(await db.execute(sql`
        SELECT id, doc_kind, document_number, to_char(document_date, 'YYYY-MM-DD') AS day, action, "trigger",
               succeeded, error, entry_number, user_name, created_at
        FROM posting_log
        WHERE org_id = ${ctx.user.orgId}
          ${input.kind ? sql`AND doc_kind = ${input.kind}` : sql``}
          ${input.failedOnly ? sql`AND succeeded = false` : sql``}
          ${input.search ? sql`AND position(lower(${input.search}) in lower(document_number)) > 0` : sql``}
          ${input.beforeId ? sql`AND id < ${input.beforeId}` : sql``}
        ORDER BY id DESC LIMIT ${limit + 1}
      `));
      return {
        hasMore: rows.length > limit,
        entries: rows.slice(0, limit).map((row) => ({
          id: Number(row.id),
          kind: String(row.doc_kind) as PostingKind,
          number: String(row.document_number ?? ''),
          day: row.day ? String(row.day) : '',
          action: String(row.action) as 'post' | 'unpost',
          trigger: String(row.trigger) as 'manual' | 'periodic' | 'auto',
          succeeded: row.succeeded === true,
          error: row.error ? String(row.error) : null,
          entryNumber: row.entry_number ? String(row.entry_number) : null,
          userName: row.user_name ? String(row.user_name) : '',
          at: new Date(String(row.created_at)).toISOString(),
        })),
      };
    }),
});
