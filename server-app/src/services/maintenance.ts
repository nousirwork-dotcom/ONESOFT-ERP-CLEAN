import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { runBackup } from './backups.js';

/**
 * «الصيانة والإصلاح» beside the backups: clearing the logs (like Aswaq's «حذف
 * كافة السجلات…»), and «اختبار سلامة البيانات», a set of read-only checks.
 */

type Row = Record<string, unknown>;
const rows = async (query: ReturnType<typeof sql>) => ((await db.execute(query)) as unknown as { rows: Row[] }).rows;

/** The logs that may be cleared. The unposting audit is kept: it is the accountability of unposting. */
export const LOGS = {
  posting: { table: 'posting_log', at: 'created_at', label: 'سجل متابعة الترحيل' },
  activity: { table: 'user_audit_logs', at: 'created_at', label: 'سجل نشاط المستخدمين' },
  security: { table: 'security_events', at: 'created_at', label: 'سجل الأحداث الأمنية' },
  sending: { table: 'document_send_logs', at: 'sent_at', label: 'سجل الإرسال' },
} as const;
export type LogKey = keyof typeof LOGS;

export async function logCounts(orgId: number) {
  const out: Array<{ key: LogKey; label: string; count: number; oldest: string | null }> = [];
  for (const [key, log] of Object.entries(LOGS) as Array<[LogKey, (typeof LOGS)[LogKey]]>) {
    const [r] = await rows(sql`SELECT count(*) AS n, min(${sql.identifier(log.at)}) AS oldest FROM ${sql.identifier(log.table)} WHERE org_id = ${orgId}`);
    out.push({ key, label: log.label, count: Number(r?.n ?? 0), oldest: r?.oldest ? new Date(String(r.oldest)).toISOString() : null });
  }
  return out;
}

/** Clears a log (all of it, or before a day), after a backup; the clearing itself is recorded. */
export async function clearLog(orgId: number, user: { id: number; name?: string }, key: LogKey, before: string | null) {
  const log = LOGS[key];
  const backup = await runBackup('before', user.id);
  if (!backup.ok && !backup.name) throw new Error(`لم يُحذف شيء: تعذّرت النسخة الاحتياطية قبل الحذف (${backup.error})`);
  const deleted = await rows(sql`
    DELETE FROM ${sql.identifier(log.table)}
    WHERE org_id = ${orgId} ${before ? sql`AND ${sql.identifier(log.at)} < ${before}::date` : sql``}
    RETURNING 1 AS x`);
  await db.execute(sql`
    INSERT INTO maintenance_log (action, detail, rows_affected, user_id, user_name)
    VALUES ('clear_log', ${`${log.label}${before ? ` قبل ${before}` : ' — الكل'} (نسخة قبل الحذف: ${backup.name})`}, ${deleted.length}, ${user.id}, ${user.name ?? null})`);
  return { deleted: deleted.length, backup: backup.name ?? null };
}

export async function maintenanceHistory() {
  return (await rows(sql`SELECT id, action, detail, rows_affected, user_name, created_at FROM maintenance_log ORDER BY id DESC LIMIT 50`))
    .map((r) => ({ id: Number(r.id), action: String(r.action), detail: String(r.detail), rows: r.rows_affected == null ? null : Number(r.rows_affected), user: r.user_name ? String(r.user_name) : null, at: new Date(String(r.created_at)).toISOString() }));
}

// ── «اختبار سلامة البيانات» ─────────────────────────────────────────────────

export type Check = { key: string; title: string; ok: boolean; warning?: boolean; count: number; note: string; details: string[] };

const money = (n: unknown) => Number(n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Read-only checks of the company's data and of the database itself. */
export async function integrityChecks(orgId: number): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (key: string, title: string, found: Row[], describe: (r: Row) => string, note: string, warning = false) =>
    checks.push({ key, title, ok: found.length === 0, warning: found.length > 0 && warning, count: found.length, note, details: found.slice(0, 20).map(describe) });

  add('unbalanced-entries', 'توازن القيود', await rows(sql`
    SELECT e.entry_number, sum(l.debit) AS d, sum(l.credit) AS c FROM journal_entries e JOIN journal_entry_lines l ON l.entry_id = e.id
    WHERE e.org_id = ${orgId} AND e.status = 'posted' GROUP BY e.id, e.entry_number HAVING abs(sum(l.debit) - sum(l.credit)) > 0.005 LIMIT 200`),
    (r) => `القيد ${String(r.entry_number)}: مدين ${money(r.d)} ≠ دائن ${money(r.c)}`, 'كل قيد مرحّل مدينه يساوي دائنه.');

  const [tb] = await rows(sql`SELECT COALESCE(sum(l.debit), 0) AS d, COALESCE(sum(l.credit), 0) AS c FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.org_id = ${orgId} AND e.status = 'posted'`);
  add('trial-balance', 'توازن ميزان المراجعة', Math.abs(Number(tb.d) - Number(tb.c)) > 0.005 ? [tb] : [],
    (r) => `إجمالي المدين ${money(r.d)} ≠ إجمالي الدائن ${money(r.c)}`, 'إجمالي المدين يساوي إجمالي الدائن في القيود المرحّلة.');

  add('posted-without-entry', 'مستندات مرحّلة بلا قيد', await rows(sql`
    SELECT 'فاتورة مبيعات' AS kind, d.invoice_number AS number FROM sales_invoices d
      WHERE d.org_id = ${orgId} AND d.is_posted AND (d.posted_journal_entry_id IS NULL OR NOT EXISTS (SELECT 1 FROM journal_entries e WHERE e.id = d.posted_journal_entry_id))
    UNION ALL
    SELECT 'فاتورة مشتريات', d.invoice_number FROM purchase_invoices d
      WHERE d.org_id = ${orgId} AND d.is_posted AND (d.posted_journal_entry_id IS NULL OR NOT EXISTS (SELECT 1 FROM journal_entries e WHERE e.id = d.posted_journal_entry_id))
    LIMIT 200`), (r) => `${String(r.kind)} ${String(r.number)}`, 'كل فاتورة مرحّلة لها قيدها.');

  add('orphan-entries', 'قيود يتيمة بلا مستندها', await rows(sql`
    SELECT e.entry_number, e.source_doc_type, e.source_doc_number FROM journal_entries e
    WHERE e.org_id = ${orgId} AND e.source_doc_id IS NOT NULL AND (
      (e.source_doc_type = 'sales_invoice' AND NOT EXISTS (SELECT 1 FROM sales_invoices d WHERE d.id = e.source_doc_id))
      OR (e.source_doc_type = 'purchase_invoice' AND NOT EXISTS (SELECT 1 FROM purchase_invoices d WHERE d.id = e.source_doc_id)))
    LIMIT 200`), (r) => `القيد ${String(r.entry_number)} من ${String(r.source_doc_type)} ${String(r.source_doc_number ?? '')} المحذوف`, 'كل قيد مولَّد من فاتورة فاتورته موجودة.');

  add('gathering-postings', 'قيود على حسابات تجميعية', await rows(sql`
    SELECT DISTINCT a.code, a.name FROM journal_entry_lines l JOIN chart_of_accounts a ON a.id = l.account_id JOIN journal_entries e ON e.id = l.entry_id
    WHERE e.org_id = ${orgId} AND e.status = 'posted' AND a.is_parent LIMIT 200`),
    (r) => `${String(r.code)} — ${String(r.name)}`, 'الحساب التجميعي لا يُقيَّد عليه مباشرة؛ القيد على حساباته الفرعية.');

  add('duplicate-numbers', 'أرقام مستندات مكررة في نفس الدفتر', await rows(sql`
    SELECT j.name AS book, d.invoice_number AS number, count(*) AS n FROM sales_invoices d JOIN document_journals j ON j.id = d.journal_id
    WHERE d.org_id = ${orgId} AND d.status::text NOT IN ('draft', 'cancelled') AND d.invoice_number IS NOT NULL
    GROUP BY j.name, d.journal_id, d.invoice_number HAVING count(*) > 1 LIMIT 200`),
    (r) => `${String(r.number)} في «${String(r.book)}» (${String(r.n)} مرات)`, 'لا يتكرر رقم فاتورة مبيعات في دفترها.');

  add('negative-stock', 'أرصدة مخزون سالبة', await rows(sql`
    SELECT p.code, p.name, w.name AS store, i.quantity FROM inventory i JOIN products p ON p.id = i.product_id LEFT JOIN warehouses w ON w.id = i.warehouse_id
    WHERE i.org_id = ${orgId} AND i.quantity < 0 ORDER BY i.quantity LIMIT 200`),
    (r) => `${String(r.code)} ${String(r.name)} في ${String(r.store ?? '—')}: ${Number(r.quantity)}`, 'تنبيه: صنف رصيده سالب (بيع بلا رصيد أو حركة ناقصة).', true);

  add('database-indexes', 'سلامة قاعدة البيانات (الفهارس)', await rows(sql`
    SELECT c.relname FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND (NOT i.indisvalid OR NOT i.indisready)`),
    (r) => `فهرس تالف أو غير مكتمل: ${String(r.relname)}`, 'كل فهارس الجداول سليمة وجاهزة.');

  const [backup] = await rows(sql`SELECT max(started_at) AS at FROM backup_runs WHERE ok AND kind <> 'recover'`);
  const lastAt = backup?.at ? new Date(String(backup.at)) : null;
  add('backup-fresh', 'حداثة النسخ الاحتياطي', !lastAt || Date.now() - lastAt.getTime() > 26 * 3600_000 ? [{ at: lastAt }] : [],
    () => (lastAt ? `آخر نسخة ناجحة ${lastAt.toISOString().slice(0, 16).replace('T', ' ')}` : 'لا توجد نسخة احتياطية ناجحة بعد'), 'آخر نسخة احتياطية ناجحة خلال يوم.', true);

  const [node] = await rows(sql`SELECT role FROM sync_node WHERE id = 1`);
  if (node?.role && node.role !== 'standalone') {
    add('sync-stuck', 'تغييرات مزامنة عالقة', await rows(sql`
      SELECT table_name, count(*) AS n, min(created_at) AS since FROM sync_outbox WHERE sent_at IS NULL AND created_at < now() - interval '1 hour' GROUP BY table_name`),
      (r) => `${String(r.n)} تغيير في ${String(r.table_name)} منذ ${new Date(String(r.since)).toISOString().slice(0, 16).replace('T', ' ')}`, 'لا تغييرات تنتظر الإرسال أكثر من ساعة.', true);
  }
  return checks;
}
