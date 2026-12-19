import { sql } from 'drizzle-orm';
import type { DbClient } from './PostingEngine.js';

type Row = Record<string, unknown>;

/**
 * Account movements of one branch, posted and live. A movement belongs to the
 * branch of its document, else of its book.
 *
 * In the base currency they are the organization's own entries. In the branch's
 * currency (`native`), documents come back at the rate they were entered with,
 * so they show their own amounts, and anything else uses the listed rate.
 * Vouchers are then read from the voucher itself: an exchange difference exists
 * only in the organization's books. `postedOnly` leaves out unposted documents.
 */
export async function branchMovements(client: DbClient, orgId: number, warehouseId: number, native: boolean, postedOnly = false) {
  const result = await client.execute(sql`
    WITH branch AS (
      SELECT w.currency, COALESCE(c.exchange_rate, 1) AS rate
      FROM warehouses w LEFT JOIN currencies c ON c.org_id = w.org_id AND c.code = w.currency
      WHERE w.id = ${warehouseId} AND w.org_id = ${orgId}
    ), movements AS (
      SELECT 'e' || e.id AS entry_key, l.account_id, e.entry_date AS date, l.debit, l.credit, e.source_doc_type AS type, e.source_doc_id AS id, e.journal_id, l.cost_center AS cc
      FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id
      WHERE e.org_id = ${orgId} AND e.status = 'posted'
        AND e.source_doc_type IS DISTINCT FROM 'year_closing' -- of all branches, whatever book numbered it
      UNION ALL
      SELECT p.source_doc_type || p.source_doc_id, p.account_id, p.movement_date, p.debit, p.credit, p.source_doc_type, p.source_doc_id, e.journal_id, NULL::varchar
      FROM pending_account_movements p
      LEFT JOIN journal_entries e ON p.source_doc_type = 'journal_entry' AND e.id = p.source_doc_id
      WHERE p.org_id = ${orgId} AND p.status = 'unposted' AND NOT ${postedOnly}
    ), resolved AS (
      SELECT m.entry_key, m.account_id, m.date, m.debit, m.credit, m.cc,
             COALESCE(s.warehouse_id, p.warehouse_id, v.warehouse_id, n.warehouse_id, vb.warehouse_id, b.warehouse_id) AS warehouse_id,
             COALESCE(s.currency, p.currency) AS currency, COALESCE(s.base_rate, p.base_rate) AS base_rate
      FROM movements m
      LEFT JOIN stock_vouchers v ON v.id = m.id AND v.org_id = ${orgId}
        AND (m.type LIKE 'stock\\_%' OR m.type IN ('sales_cogs', 'sales_return_cogs'))
      LEFT JOIN sales_invoices s ON s.org_id = ${orgId}
        AND s.id = CASE WHEN v.id IS NULL THEN m.id ELSE v.source_doc_id END
        AND COALESCE(v.source_doc_type, m.type) IN ('sales_invoice', 'sales_return', 'credit_note', 'debit_note')
      LEFT JOIN purchase_invoices p ON p.org_id = ${orgId}
        AND p.id = CASE WHEN v.id IS NULL THEN m.id ELSE v.source_doc_id END
        AND COALESCE(v.source_doc_type, m.type) = 'purchase_invoice'
      LEFT JOIN inventory_counts n ON n.id = m.id AND n.org_id = ${orgId} AND m.type = 'inventory_count'
      LEFT JOIN receipt_vouchers rv ON rv.id = m.id AND rv.org_id = ${orgId} AND m.type = 'receipt_voucher'
      LEFT JOIN payment_vouchers pv ON pv.id = m.id AND pv.org_id = ${orgId} AND m.type = 'payment_voucher'
      LEFT JOIN document_journals vb ON vb.id = COALESCE(rv.journal_id, pv.journal_id)
      LEFT JOIN document_journals b ON b.id = m.journal_id AND b.org_id = ${orgId} AND rv.id IS NULL AND pv.id IS NULL
      WHERE NOT (${native} AND COALESCE(m.type, '') IN ('receipt_voucher', 'payment_voucher'))
    ), vouchers AS (
      SELECT 'receipt' || d.id AS entry_key, d.voucher_date AS date, d.account_id AS debit_id, d.contra_account_id AS credit_id, d.amount, d.currency, d.base_rate, d.journal_id
      FROM receipt_vouchers d WHERE d.org_id = ${orgId} AND (d.is_posted OR (NOT ${postedOnly} AND NOT onesoft_is_held('receipt', d.id)))
      UNION ALL
      SELECT 'payment' || d.id, d.voucher_date, d.contra_account_id, d.account_id, d.amount, d.currency, d.base_rate, d.journal_id
      FROM payment_vouchers d WHERE d.org_id = ${orgId} AND (d.is_posted OR (NOT ${postedOnly} AND NOT onesoft_is_held('payment', d.id)))
    )
    SELECT r.entry_key, r.account_id, r.date, r.debit / x.rate AS debit, r.credit / x.rate AS credit, r.cc
    FROM resolved r CROSS JOIN branch
    CROSS JOIN LATERAL (SELECT CASE WHEN NOT ${native} OR branch.currency IS NULL THEN 1 WHEN r.currency = branch.currency THEN r.base_rate ELSE branch.rate END AS rate) x
    WHERE r.warehouse_id = ${warehouseId}
    UNION ALL
    SELECT v.entry_key, side.account_id, v.date, side.debit * x.factor, side.credit * x.factor, NULL::varchar
    FROM vouchers v JOIN document_journals b ON b.id = v.journal_id AND b.warehouse_id = ${warehouseId} CROSS JOIN branch
    CROSS JOIN LATERAL (SELECT CASE WHEN v.currency = branch.currency THEN 1 ELSE v.base_rate / branch.rate END AS factor) x
    CROSS JOIN LATERAL (VALUES (v.debit_id, v.amount, 0::numeric), (v.credit_id, 0::numeric, v.amount)) side(account_id, debit, credit)
    WHERE ${native}
  `);
  return (result.rows as Row[]).map((row) => ({
    entryKey: String(row.entry_key),
    accountId: row.account_id === null ? null : Number(row.account_id),
    debit: String(row.debit ?? 0), credit: String(row.credit ?? 0),
    entryDate: new Date(row.date as string | Date),
    /** The line's cost centre (an id, as journal lines keep it), when it has one. */
    costCenter: row.cc == null ? null : String(row.cc),
  }));
}

/**
 * What a voucher takes off its party's balance, in the base currency: what it
 * settles goes at the average rate the open balance was recorded with, and
 * anything beyond it (an advance) at the voucher's own rate.
 */
export async function settledBaseAmount(tx: DbClient, orgId: number, voucher: {
  kind: 'receipt' | 'payment'; customerId: number | null; supplierId: number | null;
  currency: string | null; amount: string; baseRate: string;
}): Promise<number> {
  const amount = Number(voucher.amount);
  const rate = Number(voucher.baseRate);
  if (!voucher.currency || (!voucher.customerId && !voucher.supplierId)) return amount * rate;
  const party = voucher.customerId ? sql`customer_id = ${voucher.customerId}` : sql`supplier_id = ${voucher.supplierId}`;
  const invoices = voucher.customerId ? sql`
      SELECT base_rate, CASE WHEN invoice_type IN ('return', 'credit_note') THEN -1 ELSE 1 END
        * CASE WHEN invoice_type = 'debit_note' THEN total ELSE COALESCE((payment_breakdown ->> 'ACCOUNT')::numeric,
            (payment_breakdown ->> 'ACCOUNT_AMOUNT')::numeric, CASE WHEN payment_method = 'credit' THEN total ELSE 0 END) END AS amount
      FROM sales_invoices WHERE invoice_type IN ('sale', 'return', 'credit_note', 'debit_note')` : sql`
      SELECT base_rate, CASE WHEN invoice_type = 'return' THEN 1 ELSE -1 END * CASE WHEN payment_method = 'credit' THEN total ELSE 0 END AS amount
      FROM purchase_invoices WHERE invoice_type IN ('invoice', 'return')`;
  const own = sql`org_id = ${orgId} AND ${party} AND currency = ${voucher.currency} AND is_posted`;
  const result = await tx.execute(sql`
    SELECT COALESCE(sum(amount), 0) AS open, COALESCE(sum(base), 0) AS base FROM (
      SELECT amount, amount * base_rate AS base FROM (${invoices} AND ${own}) i
      UNION ALL SELECT -amount, -COALESCE(party_amount, amount * base_rate) FROM receipt_vouchers WHERE ${own}
      UNION ALL SELECT amount, COALESCE(party_amount, amount * base_rate) FROM payment_vouchers WHERE ${own}
    ) movements
  `);
  const open = Number(result.rows[0].open);
  // A receipt settles what they owe us; a payment settles what we owe them.
  const owed = voucher.kind === 'receipt' ? open : -open;
  if (owed <= 0.0001) return amount * rate;
  const settled = Math.min(owed, amount);
  return settled * (Number(result.rows[0].base) / open) + (amount - settled) * rate;
}
