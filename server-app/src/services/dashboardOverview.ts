import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { cashAccountIds } from './cashAccounts.js';
import { movements } from '../routers/partyAccounts.js';

/**
 * The home page's figures, all from the documents as they stand: saved and
 * not yet posted ones count, cancelled ones do not. Amounts are in the base
 * currency. Days are the server's days.
 */
const n = (value: unknown) => Number(value ?? 0);
const rows = async (query: ReturnType<typeof sql>) => (await db.execute(query)).rows as Array<Record<string, unknown>>;

export async function dashboardOverview(orgId: number, days: number) {
  const sales = (from: ReturnType<typeof sql>, to: ReturnType<typeof sql>) => sql`SELECT COALESCE(sum(CASE WHEN invoice_type = 'return' THEN -total ELSE total END * base_rate), 0) AS total, count(*) FILTER (WHERE invoice_type = 'sale') AS count FROM sales_invoices WHERE org_id = ${orgId} AND status <> 'cancelled' AND invoice_type IN ('sale', 'return') AND invoice_date >= ${from} AND invoice_date < ${to}`;
  const [[today], [yesterday], [month], [lastMonth], [bought], [boughtBefore]] = await Promise.all([
    rows(sales(sql`current_date`, sql`current_date + 1`)),
    rows(sales(sql`current_date - 1`, sql`current_date`)),
    rows(sales(sql`date_trunc('month', current_date)`, sql`current_date + 1`)),
    // The same days of last month, so the two compare fairly.
    rows(sales(sql`date_trunc('month', current_date) - interval '1 month'`, sql`current_date + 1 - interval '1 month'`)),
    rows(sql`SELECT COALESCE(sum(CASE WHEN invoice_type::text = 'return' THEN -total ELSE total END * base_rate), 0) AS total, count(*) AS count FROM purchase_invoices WHERE org_id = ${orgId} AND status::text <> 'cancelled' AND invoice_date >= date_trunc('month', current_date)`),
    rows(sql`SELECT COALESCE(sum(CASE WHEN invoice_type::text = 'return' THEN -total ELSE total END * base_rate), 0) AS total FROM purchase_invoices WHERE org_id = ${orgId} AND status::text <> 'cancelled' AND invoice_date >= date_trunc('month', current_date) - interval '1 month' AND invoice_date < current_date + 1 - interval '1 month'`),
  ]);

  // Sales and purchases by day, every day shown even without any.
  const trend = await rows(sql`SELECT to_char(d, 'YYYY-MM-DD') AS day,
      (SELECT COALESCE(sum(CASE WHEN invoice_type = 'return' THEN -total ELSE total END * base_rate), 0) FROM sales_invoices s WHERE s.org_id = ${orgId} AND s.status <> 'cancelled' AND s.invoice_type IN ('sale', 'return') AND s.invoice_date >= d AND s.invoice_date < d + interval '1 day') AS sales,
      (SELECT COALESCE(sum(CASE WHEN invoice_type::text = 'return' THEN -total ELSE total END * base_rate), 0) FROM purchase_invoices p WHERE p.org_id = ${orgId} AND p.status::text <> 'cancelled' AND p.invoice_date >= d AND p.invoice_date < d + interval '1 day') AS purchases
    FROM generate_series(current_date - ${days - 1}::int, current_date, interval '1 day') d ORDER BY d`);

  // Safes and banks: posted entries and what saved documents will post.
  const accounts = await rows(sql`SELECT id, parent_id, name, account_type, opening_balance, opening_balance_type FROM chart_of_accounts WHERE org_id = ${orgId}`);
  const books = await rows(sql`SELECT cash_account_id FROM document_journals WHERE org_id = ${orgId} AND cash_account_id IS NOT NULL`);
  const cashIds = [...cashAccountIds(accounts.map((a) => ({ id: n(a.id), parentId: a.parent_id ? n(a.parent_id) : null, name: String(a.name), accountType: String(a.account_type) })), books.map((b) => n(b.cash_account_id)))];
  let cash = 0;
  if (cashIds.length) {
    const list = sql`${`{${cashIds.join(',')}}`}::int[]`;
    const [moved] = await rows(sql`SELECT
        (SELECT COALESCE(sum(l.debit - l.credit), 0) FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.org_id = ${orgId} AND e.status = 'posted' AND l.account_id = ANY(${list})) +
        (SELECT COALESCE(sum(debit - credit), 0) FROM pending_account_movements WHERE org_id = ${orgId} AND status = 'unposted' AND account_id = ANY(${list})) AS total`);
    cash = n(moved.total) + accounts.filter((a) => cashIds.includes(n(a.id))).reduce((sum, a) => sum + n(a.opening_balance) * (a.opening_balance_type === 'credit' ? -1 : 1), 0);
  }

  // What customers owe and what is owed to suppliers.
  const owed = async (kind: 'customer' | 'supplier') => {
    const sign = kind === 'customer' ? 1 : -1;
    const list = await rows(sql`SELECT p.id, p.name, p.opening_balance + ${sign} * COALESCE(m.balance, 0) AS balance, ${kind === 'customer' ? sql`p.credit_limit` : sql`0`} AS credit_limit
      FROM ${sql.identifier(`${kind}s`)} p LEFT JOIN (SELECT party_id, sum(debit - credit) AS balance FROM ${movements(kind, orgId)} x GROUP BY party_id) m ON m.party_id = p.id WHERE p.org_id = ${orgId}`);
    const positive = list.filter((p) => n(p.balance) > 0.005).sort((a, b) => n(b.balance) - n(a.balance));
    return { total: positive.reduce((sum, p) => sum + n(p.balance), 0), count: positive.length, top: positive.slice(0, 3).map((p) => ({ id: n(p.id), name: String(p.name), balance: n(p.balance) })), overLimit: positive.filter((p) => n(p.credit_limit) > 0 && n(p.balance) > n(p.credit_limit)).length };
  };
  const [customers, suppliers] = await Promise.all([owed('customer'), owed('supplier')]);

  // What needs someone's attention.
  const [attention] = await rows(sql`SELECT
      (SELECT count(*) FROM sales_invoices WHERE org_id = ${orgId} AND NOT is_posted AND status <> 'cancelled' AND status <> 'draft') AS sales,
      (SELECT count(*) FROM purchase_invoices WHERE org_id = ${orgId} AND NOT is_posted AND status::text NOT IN ('cancelled', 'draft')) AS purchases,
      (SELECT count(*) FROM receipt_vouchers WHERE org_id = ${orgId} AND NOT is_posted AND status::text NOT IN ('cancelled', 'draft')) + (SELECT count(*) FROM payment_vouchers WHERE org_id = ${orgId} AND NOT is_posted AND status::text NOT IN ('cancelled', 'draft')) AS vouchers,
      (SELECT count(*) FROM stock_vouchers WHERE org_id = ${orgId} AND type::text = 'transfer' AND receipt_status = 'pending') AS transfers,
      (SELECT count(*) FROM (SELECT p.id FROM products p JOIN inventory i ON i.product_id = p.id AND i.org_id = p.org_id WHERE p.org_id = ${orgId} AND p.is_active GROUP BY p.id HAVING sum(i.quantity) < 0) x) AS negative,
      (SELECT count(*) FROM (SELECT p.id FROM products p LEFT JOIN inventory i ON i.product_id = p.id AND i.org_id = p.org_id WHERE p.org_id = ${orgId} AND p.is_active AND COALESCE(p.min_stock, 0) > 0 GROUP BY p.id, p.min_stock HAVING COALESCE(sum(i.quantity), 0) BETWEEN 0 AND p.min_stock) x) AS low,
      (SELECT count(*) FROM pos_sessions WHERE org_id = ${orgId} AND closed_at IS NULL AND opened_at::date < current_date) AS sessions`);

  const top = await rows(sql`SELECT it.product_name AS name, sum(it.quantity * CASE WHEN i.invoice_type = 'return' THEN -1 ELSE 1 END) AS quantity, sum(it.total * i.base_rate * CASE WHEN i.invoice_type = 'return' THEN -1 ELSE 1 END) AS total
    FROM sales_invoice_items it JOIN sales_invoices i ON i.id = it.invoice_id WHERE i.org_id = ${orgId} AND i.status <> 'cancelled' AND i.invoice_type IN ('sale', 'return') AND i.invoice_date >= date_trunc('month', current_date)
    GROUP BY it.product_id, it.product_name HAVING sum(it.total) > 0 ORDER BY 3 DESC LIMIT 5`);
  const recent = await rows(sql`SELECT id, invoice_number, invoice_type, COALESCE(customer_name, '') AS customer, total * base_rate AS total, is_posted, to_char(created_at, 'YYYY-MM-DD HH24:MI') AS at
    FROM sales_invoices WHERE org_id = ${orgId} AND status <> 'cancelled' AND invoice_type IN ('sale', 'return') ORDER BY created_at DESC LIMIT 6`);

  const change = (now: number, before: number) => (before > 0.005 ? ((now - before) / before) * 100 : null);
  return {
    today: { total: n(today.total), count: n(today.count), change: change(n(today.total), n(yesterday.total)) },
    month: { total: n(month.total), count: n(month.count), change: change(n(month.total), n(lastMonth.total)) },
    purchases: { total: n(bought.total), count: n(bought.count), change: change(n(bought.total), n(boughtBefore.total)) },
    cash, cashAccounts: cashIds.length, customers, suppliers,
    attention: { sales: n(attention.sales), purchases: n(attention.purchases), vouchers: n(attention.vouchers), transfers: n(attention.transfers), negative: n(attention.negative), low: n(attention.low), sessions: n(attention.sessions) },
    trend: trend.map((d) => ({ day: String(d.day), sales: n(d.sales), purchases: n(d.purchases) })),
    top: top.map((p) => ({ name: String(p.name), quantity: n(p.quantity), total: n(p.total) })),
    recent: recent.map((r) => ({ id: n(r.id), number: String(r.invoice_number ?? ''), back: r.invoice_type === 'return', customer: String(r.customer), total: n(r.total), posted: r.is_posted === true, at: String(r.at) })),
  };
}
