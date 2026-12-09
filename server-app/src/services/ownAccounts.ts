import { sql } from 'drizzle-orm';
import type { DbClient } from './PostingEngine.js';

/**
 * The accounts of a customer, a supplier or an employee: each opened in the chart under the
 * parent set for its kind, its code the parent's code, a dash and a serial (1103 → 1103-0001), so that
 * typing the code in any entry names the party, and its statement is the account's own.
 */
export type OwnKind = 'customer' | 'supplier' | 'employee';
const TABLE: Record<OwnKind, string> = { customer: 'customers', supplier: 'suppliers', employee: 'employees' };
export const KIND_LABEL: Record<OwnKind, string> = { customer: 'عميل', supplier: 'مورد', employee: 'موظف' };

const n = (v: unknown) => Number(v ?? 0);
const refuse = (message: string) => Object.assign(new Error(message), { code: 'BAD_REQUEST' });
const rows = async (client: DbClient, query: ReturnType<typeof sql>) => (await client.execute(query)).rows as Array<Record<string, unknown>>;

export type OwnSettings = { customerParent: number | null; supplierParent: number | null; employeeParent: number | null; digits: number; openOnSave: boolean };

export async function ownSettings(client: DbClient, orgId: number): Promise<OwnSettings> {
  const [s] = await rows(client, sql`SELECT customer_parent_account_id, supplier_parent_account_id, serial_digits, open_on_save FROM own_account_settings WHERE org_id = ${orgId}`);
  const [h] = await rows(client, sql`SELECT employee_parent_account_id FROM hr_settings WHERE org_id = ${orgId}`);
  const id = (v: unknown) => (v ? n(v) : null);
  return { customerParent: id(s?.customer_parent_account_id), supplierParent: id(s?.supplier_parent_account_id), employeeParent: id(h?.employee_parent_account_id), digits: s ? n(s.serial_digits) : 4, openOnSave: s ? s.open_on_save === true : true };
}

/**
 * A parent is a general, gathering account: nothing posts to it directly, every entry names the
 * party's own account under it. An account that already has entries of its own cannot become one.
 */
async function makeParent(client: DbClient, orgId: number, accountId: number | null, what: string) {
  if (!accountId) return;
  const [a] = await rows(client, sql`SELECT id, code, name, (SELECT count(*) FROM journal_entry_lines l WHERE l.account_id = c.id) AS used FROM chart_of_accounts c WHERE id = ${accountId} AND org_id = ${orgId}`);
  if (!a) throw refuse(`الحساب الأب لـ${what} غير موجود`);
  if (n(a.used) > 0) throw refuse(`الحساب ${String(a.code)} - ${String(a.name)} عليه قيود، فلا يصلح حسابًا تجميعيًا لـ${what}. اختر حسابًا عامًا بلا قيود`);
  await client.execute(sql`UPDATE chart_of_accounts SET is_parent = true, allow_posting = false WHERE id = ${accountId}`);
}

export async function saveOwnSettings(client: DbClient, orgId: number, s: OwnSettings) {
  if (new Set([s.customerParent, s.supplierParent, s.employeeParent].filter(Boolean)).size !== [s.customerParent, s.supplierParent, s.employeeParent].filter(Boolean).length) throw refuse('لكل نوع حسابه التجميعي: لا يصح حساب واحد لنوعين');
  await makeParent(client, orgId, s.customerParent, 'العملاء'); await makeParent(client, orgId, s.supplierParent, 'الموردين'); await makeParent(client, orgId, s.employeeParent, 'الموظفين');
  await client.execute(sql`INSERT INTO own_account_settings (org_id, customer_parent_account_id, supplier_parent_account_id, serial_digits, open_on_save) VALUES (${orgId}, ${s.customerParent}, ${s.supplierParent}, ${s.digits}, ${s.openOnSave})
    ON CONFLICT (org_id) DO UPDATE SET customer_parent_account_id = EXCLUDED.customer_parent_account_id, supplier_parent_account_id = EXCLUDED.supplier_parent_account_id, serial_digits = EXCLUDED.serial_digits, open_on_save = EXCLUDED.open_on_save`);
  await client.execute(sql`INSERT INTO hr_settings (org_id, employee_parent_account_id) VALUES (${orgId}, ${s.employeeParent}) ON CONFLICT (org_id) DO UPDATE SET employee_parent_account_id = EXCLUDED.employee_parent_account_id`);
}

/**
 * Opens the party's account if it has none: under its kind's parent, the next serial.
 * Returns null, leaving the party on the general account, when no parent is set and `required` is false.
 */
export async function openOwnAccount(client: DbClient, orgId: number, kind: OwnKind, partyId: number, required = false): Promise<{ accountId: number; created: boolean } | null> {
  const table = sql.raw(TABLE[kind]);
  const [p] = await rows(client, sql`SELECT id, name, account_id FROM ${table} WHERE id = ${partyId} AND org_id = ${orgId} FOR UPDATE`);
  if (!p) throw refuse('الملف غير موجود');
  if (p.account_id) return { accountId: n(p.account_id), created: false };
  const s = await ownSettings(client, orgId); const parentId = kind === 'customer' ? s.customerParent : kind === 'supplier' ? s.supplierParent : s.employeeParent;
  if (!parentId) { if (required) throw refuse(`حدد الحساب الأب لحسابات ${kind === 'customer' ? 'العملاء' : kind === 'supplier' ? 'الموردين' : 'الموظفين'} في إعدادات حسابات الملفات`); return null; }
  const [parent] = await rows(client, sql`SELECT id, code, account_type, nature, level FROM chart_of_accounts WHERE id = ${parentId} AND org_id = ${orgId} FOR UPDATE`);
  if (!parent) throw refuse('الحساب الأب غير موجود');
  const code = await nextCode(client, orgId, String(parent.code), s.digits);
  const [made] = await rows(client, sql`INSERT INTO chart_of_accounts (org_id, code, name, parent_id, level, account_type, nature, is_parent, allow_posting, is_active, record_type)
    VALUES (${orgId}, ${code}, ${String(p.name)}, ${parent.id}, ${n(parent.level) + 1}, ${parent.account_type}, ${parent.nature ?? 'debit'}, false, true, true, 'user') RETURNING id`);
  await client.execute(sql`UPDATE chart_of_accounts SET is_parent = true, allow_posting = false WHERE id = ${parent.id}`);
  await client.execute(sql`UPDATE ${table} SET account_id = ${made.id} WHERE id = ${p.id}`);
  return { accountId: n(made.id), created: true };
}

/** The parent's code, a dash, and the next free serial of the set digits; codes taken anywhere in the chart are skipped. */
async function nextCode(client: DbClient, orgId: number, parentCode: string, digits: number) {
  const [last] = await rows(client, sql`SELECT max(substring(code FROM ${`^${parentCode.replace(/[.*+?^${}()|[]]/g, '$&')}-([0-9]{${digits}})$`})::bigint) AS seq FROM chart_of_accounts WHERE org_id = ${orgId}`);
  for (let seq = n(last.seq) + 1; ; seq++) {
    if (String(seq).length > digits) throw refuse(`امتلأت أرقام الحساب الأب ${parentCode}: زد عدد خانات المسلسل`);
    const code = `${parentCode}-${String(seq).padStart(digits, '0')}`;
    const [taken] = await rows(client, sql`SELECT 1 FROM chart_of_accounts WHERE org_id = ${orgId} AND code = ${code}`);
    if (!taken) return code;
  }
}

/** A party renamed: its account follows, unless someone gave the account a name of its own. */
export async function renameOwnAccount(client: DbClient, orgId: number, kind: OwnKind, partyId: number, oldName: string, newName: string) {
  if (!newName || oldName === newName) return;
  const table = sql.raw(TABLE[kind]);
  await client.execute(sql`UPDATE chart_of_accounts c SET name = ${newName} FROM ${table} p WHERE p.id = ${partyId} AND p.org_id = ${orgId} AND c.id = p.account_id AND c.name = ${oldName}`);
}

/** Who owns each account: what the account search shows beside a code, and searches by. */
export async function accountOwners(client: DbClient, orgId: number) {
  const list = await rows(client, sql`SELECT o.*, a.code AS account_code, a.name AS account_name FROM (
    SELECT 'customer' AS kind, id, code, name, phone, tax_number AS tax, account_id FROM customers WHERE org_id = ${orgId} AND account_id IS NOT NULL
    UNION ALL SELECT 'supplier', id, code, name, phone, tax_number, account_id FROM suppliers WHERE org_id = ${orgId} AND account_id IS NOT NULL
    UNION ALL SELECT 'employee', id, code, name, phone, id_number, account_id FROM employees WHERE org_id = ${orgId} AND account_id IS NOT NULL) o JOIN chart_of_accounts a ON a.id = o.account_id`);
  return list.map((r) => ({ accountId: n(r.account_id), kind: r.kind as OwnKind, label: KIND_LABEL[r.kind as OwnKind], partyId: n(r.id), accountCode: String(r.account_code), accountName: String(r.account_name), code: String(r.code ?? ''), name: String(r.name ?? ''), phone: String(r.phone ?? ''), tax: String(r.tax ?? '') }));
}

/** The account a party posts to: its own, or null for the general one. */
export async function ownAccountOf(client: DbClient, orgId: number, kind: OwnKind, partyId: number | null | undefined) {
  if (!partyId) return null;
  const [p] = await rows(client, sql`SELECT account_id FROM ${sql.raw(TABLE[kind])} WHERE id = ${partyId} AND org_id = ${orgId}`);
  return p?.account_id ? n(p.account_id) : null;
}
