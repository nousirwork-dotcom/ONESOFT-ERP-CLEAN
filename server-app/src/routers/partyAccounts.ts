import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { router, protectedProcedure, adminProcedure } from '../trpc.js';
import { db } from '../db.js';
import { rowsOf } from '../services/postingPipeline.js';

/**
 * Customer and supplier balances and statements, built from the documents.
 *
 * An invoice shows its total on one side and what was paid with it on the
 * other, so only the part left on account moves the balance. That part follows
 * the same rule as the invoice's entry (CUSTOMER_RECEIVABLE in PostingEngine).
 * Saved, unposted documents count in the live balance. Amounts are in the base
 * currency, like the entries.
 *
 * A customer's balance is debit - credit (they owe us); a supplier's is
 * credit - debit (we owe them). A party with an account of its own also has every
 * other posted entry on that account in its statement: journal entries, opening
 * entries and the like, which name the party through its account.
 */

const party = z.enum(['customer', 'supplier']);
type Party = z.infer<typeof party>;
const tableOf = (kind: Party) => sql.identifier(kind === 'customer' ? 'customers' : 'suppliers');
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const onAccount = sql`CASE WHEN invoice_type = 'debit_note' THEN total ELSE COALESCE(
  (payment_breakdown ->> 'ACCOUNT')::numeric, (payment_breakdown ->> 'ACCOUNT_AMOUNT')::numeric,
  CASE WHEN payment_method = 'credit' THEN total ELSE 0 END) END`;

/** party_id, type, id, number, date, note, debit, credit, posted, created_at */
export function movements(kind: Party, orgId: number) {
  const partyColumn = sql.identifier(`${kind}_id`);
  const vouchers = sql`
    SELECT ${partyColumn} AS party_id, 'receipt_voucher' AS type, id, voucher_number AS number, voucher_date AS date,
           description AS note, 0::numeric AS debit, COALESCE(party_amount, amount * base_rate) AS credit, is_posted AS posted, created_at
    FROM receipt_vouchers WHERE (is_posted OR NOT onesoft_is_held('receipt', id)) AND org_id = ${orgId} AND ${partyColumn} IS NOT NULL
    UNION ALL
    SELECT ${partyColumn}, 'payment_voucher', id, voucher_number, voucher_date, description, COALESCE(party_amount, amount * base_rate), 0, is_posted, created_at
    FROM payment_vouchers WHERE (is_posted OR NOT onesoft_is_held('payment', id)) AND org_id = ${orgId} AND ${partyColumn} IS NOT NULL`;
  const invoices = kind === 'customer' ? sql`
    SELECT customer_id, CASE invoice_type::text WHEN 'return' THEN 'sales_return' WHEN 'sale' THEN 'sales_invoice' ELSE invoice_type::text END,
           id, invoice_number, invoice_date, notes,
           base_rate * CASE WHEN invoice_type IN ('return', 'credit_note') THEN total - ${onAccount} ELSE total END,
           base_rate * CASE WHEN invoice_type IN ('return', 'credit_note') THEN total ELSE total - ${onAccount} END,
           is_posted, created_at
    FROM sales_invoices
    WHERE org_id = ${orgId} AND customer_id IS NOT NULL AND status NOT IN ('draft', 'cancelled')
      AND invoice_type IN ('sale', 'return', 'credit_note', 'debit_note')` : sql`
    SELECT supplier_id, CASE WHEN invoice_type = 'return' THEN 'purchase_return' ELSE 'purchase_invoice' END,
           id, invoice_number, invoice_date, notes,
           base_rate * CASE WHEN invoice_type = 'return' OR payment_method IS DISTINCT FROM 'credit' THEN total ELSE 0 END,
           base_rate * CASE WHEN invoice_type <> 'return' OR payment_method IS DISTINCT FROM 'credit' THEN total ELSE 0 END,
           is_posted, created_at
    FROM purchase_invoices
    WHERE (is_posted OR NOT onesoft_is_held('purchase', id)) AND org_id = ${orgId} AND supplier_id IS NOT NULL AND status NOT IN ('draft', 'cancelled')
      AND invoice_type IN ('invoice', 'return')`;
  // Entries on the party's own account that are not its invoices or vouchers, counted above.
  const entries = sql`
    SELECT p.id, 'journal_entry', e.id, e.entry_number, e.entry_date, COALESCE(NULLIF(l.description, ''), e.description), l.debit, l.credit, true, e.created_at
    FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN ${tableOf(kind)} p ON p.account_id = l.account_id AND p.org_id = e.org_id
    WHERE e.org_id = ${orgId} AND e.status = 'posted'
      AND COALESCE(e.source_doc_type, '') NOT IN ('sales_invoice', 'sales_return', 'credit_note', 'debit_note', 'purchase_invoice', 'purchase_return', 'receipt_voucher', 'payment_voucher', 'sales_cogs', 'purchase_to_inventory')`;
  return sql`(${vouchers} UNION ALL ${invoices} UNION ALL ${entries})`;
}

/** The sign that turns debit - credit into this party's balance. */
const sign = (kind: Party) => (kind === 'customer' ? 1 : -1);

type StatementInput = { kind: Party; id: number; fromDate?: string; toDate?: string; postedOnly?: boolean; /** Documents paid in full on the spot, which leave the balance as it was. */ includeCash?: boolean };
export async function statementOf(orgId: number, input: StatementInput) {
  const [owner] = rowsOf(await db.execute(sql`
    SELECT id, code, name, phone, tax_number, opening_balance FROM ${tableOf(input.kind)}
    WHERE id = ${input.id} AND org_id = ${orgId}
  `));
  if (!owner) throw new Error(input.kind === 'customer' ? 'العميل غير موجود' : 'المورد غير موجود');
  const rows = rowsOf(await db.execute(sql`
    SELECT type, id, number, to_char(date, 'YYYY-MM-DD') AS day, note, debit, credit, posted
    FROM ${movements(input.kind, orgId)} x
    WHERE party_id = ${input.id}
      AND ${input.toDate ? sql`date::date <= ${input.toDate}::date` : sql`true`}
      AND ${input.postedOnly ? sql`posted` : sql`true`}
    ORDER BY date::date, created_at, type, id
  `));
  let balance = Number(owner.opening_balance);
  let opening = balance;
  const lines = [];
  for (const row of rows) {
    const debit = Number(row.debit);
    const credit = Number(row.credit);
    balance += sign(input.kind) * (debit - credit);
    if (input.fromDate && String(row.day) < input.fromDate) {
      opening = balance;
      continue;
    }
    if (!input.includeCash && Math.abs(debit - credit) < 0.005) continue;
    lines.push({
      type: String(row.type), id: Number(row.id), number: String(row.number ?? ''), day: String(row.day),
      note: String(row.note ?? ''), debit, credit, balance, posted: row.posted === true,
    });
  }
  return {
    party: {
      id: Number(owner.id), code: String(owner.code ?? ''), name: String(owner.name), phone: String(owner.phone ?? ''),
      taxNumber: String(owner.tax_number ?? ''), openingBalance: Number(owner.opening_balance),
    },
    opening,
    lines,
    totalDebit: lines.reduce((sum, line) => sum + line.debit, 0),
    totalCredit: lines.reduce((sum, line) => sum + line.credit, 0),
    closing: balance,
  };
}

export const partyAccountsRouter = router({
  balances: protectedProcedure
    .input(z.object({ kind: party, toDate: day.optional(), postedOnly: z.boolean().default(false) }))
    .query(async ({ ctx, input }) => {
      const rows = rowsOf(await db.execute(sql`
        SELECT p.id, p.code, p.name, p.phone, p.is_active, p.opening_balance,
               ${input.kind === 'customer' ? sql`p.credit_limit` : sql`0`} AS credit_limit,
               COALESCE(m.debit, 0) AS debit, COALESCE(m.credit, 0) AS credit, COALESCE(m.unposted, 0) AS unposted,
               to_char(m.last_date, 'YYYY-MM-DD') AS last_day
        FROM ${tableOf(input.kind)} p
        LEFT JOIN (
          SELECT party_id, sum(debit) AS debit, sum(credit) AS credit, max(date) AS last_date,
                 sum(debit - credit) FILTER (WHERE NOT posted) AS unposted
          FROM ${movements(input.kind, ctx.user.orgId)} x
          WHERE ${input.toDate ? sql`date::date <= ${input.toDate}::date` : sql`true`}
            AND ${input.postedOnly ? sql`posted` : sql`true`}
          GROUP BY party_id
        ) m ON m.party_id = p.id
        WHERE p.org_id = ${ctx.user.orgId}
        ORDER BY p.name, p.id
      `));
      return rows.map((row) => {
        const balance = Number(row.opening_balance) + sign(input.kind) * (Number(row.debit) - Number(row.credit));
        return {
          id: Number(row.id),
          code: String(row.code ?? ''),
          name: String(row.name),
          phone: String(row.phone ?? ''),
          isActive: row.is_active === true,
          opening: Number(row.opening_balance),
          debit: Number(row.debit),
          credit: Number(row.credit),
          balance,
          unposted: sign(input.kind) * Number(row.unposted),
          creditLimit: Number(row.credit_limit ?? 0),
          lastDay: row.last_day ? String(row.last_day) : null,
        };
      }).filter((row) => row.isActive || Math.abs(row.balance) > 0.005);
    }),

  statement: protectedProcedure
    .input(z.object({
      kind: party, id: z.number().int().positive(), fromDate: day.optional(), toDate: day.optional(),
      postedOnly: z.boolean().default(false),
      includeCash: z.boolean().default(false),
    }))
    .query(({ ctx, input }) => statementOf(ctx.user.orgId, input)),

  setOpeningBalance: adminProcedure
    .input(z.object({ kind: party, id: z.number().int().positive(), amount: z.number().finite() }))
    .mutation(async ({ ctx, input }) => {
      const updated = rowsOf(await db.execute(sql`
        UPDATE ${tableOf(input.kind)} SET opening_balance = ${input.amount.toFixed(4)}::numeric
        WHERE id = ${input.id} AND org_id = ${ctx.user.orgId} RETURNING id
      `));
      if (!updated.length) throw new Error('السجل غير موجود');
      return { success: true };
    }),
});
