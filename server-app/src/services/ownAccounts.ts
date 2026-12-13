import { sql } from 'drizzle-orm';
import type { DbClient } from './PostingEngine.js';

/**
 * The accounts of a customer, a supplier or an employee: each opened in the chart under the
 * parent set for its kind, its code the parent's code, a dash and a serial (1103 → 1103-0001), so that
 * typing the code in any entry names the party, and its statement is the account's own.
 */
export type OwnKind = 'customer' | 'supplier' | 'employee' | 'asset';
const TABLE: Record<OwnKind, string> = { customer: 'customers', supplier: 'suppliers', employee: 'employees', asset: 'fixed_assets' };
/** A fixed asset's own account is its cost account. */
const COLUMN: Record<OwnKind, string> = { customer: 'account_id', supplier: 'account_id', employee: 'account_id', asset: 'asset_account_id' };
export const KIND_LABEL: Record<OwnKind, string> = { customer: 'عميل', supplier: 'مورد', employee: 'موظف', asset: 'أصل ثابت' };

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
export async function makeParent(client: DbClient, orgId: number, accountId: number | null, what: string) {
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
  const table = sql.raw(TABLE[kind]); const column = sql.raw(COLUMN[kind]);
  const [p] = await rows(client, sql`SELECT id, name, ${column} AS account_id${kind === 'asset' ? sql`, group_id` : kind === 'employee' ? sql`, parent_account_id` : sql`, (SELECT j.party_parent_account_id FROM document_journals j WHERE j.id = journal_id) AS book_parent`} FROM ${table} WHERE id = ${partyId} AND org_id = ${orgId} FOR UPDATE`);
  if (!p) throw refuse('الملف غير موجود');
  const s = await ownSettings(client, orgId);
  if (kind === 'asset') {
    const groupAccount = await assetGroupAccount(client, n(p.group_id));
    // An asset given its group's account (the default) still opens one of its own.
    if (p.account_id && n(p.account_id) !== groupAccount) { await openAccumulated(client, orgId, n(p.id), String(p.name), n(p.group_id), s.digits); return { accountId: n(p.account_id), created: false }; }
    if (!groupAccount) { if (required) throw refuse('حدد حساب الأصول لمجموعة الأصل أولًا'); return null; }
    const [g] = await rows(client, sql`SELECT code, name, is_parent, (SELECT count(*) FROM journal_entry_lines l WHERE l.account_id = c.id) AS used FROM chart_of_accounts c WHERE id = ${groupAccount}`);
    if (n(g.used) > 0 && g.is_parent !== true) { if (required) throw refuse(`حساب المجموعة ${String(g.code)} - ${String(g.name)} عليه قيود، فلا يصير تجميعيًا. الأصل يبقى على حساب مجموعته`); return null; }
    const opened = await openUnder(client, orgId, kind, n(p.id), String(p.name), groupAccount, s.digits);
    await openAccumulated(client, orgId, n(p.id), String(p.name), n(p.group_id), s.digits);
    // The group's account now gathers: every other asset that posted to it opens its own too.
    if (g.is_parent !== true) {
      const others = await rows(client, sql`SELECT a.id FROM fixed_assets a WHERE a.org_id = ${orgId} AND a.id <> ${p.id} AND (a.asset_account_id = ${groupAccount} OR a.asset_account_id IS NULL) ORDER BY a.code, a.id`);
      for (const o of others) if (await assetGroupAccount(client, n((await rows(client, sql`SELECT group_id FROM fixed_assets WHERE id = ${o.id}`))[0].group_id)) === groupAccount) await openOwnAccount(client, orgId, 'asset', n(o.id), true);
    }
    return opened;
  }
  if (p.account_id) return { accountId: n(p.account_id), created: false };
  // A customer or supplier opens under its book's account (0167), else the old general one.
  const parentId = kind === 'employee' ? (p.parent_account_id ? n(p.parent_account_id) : s.employeeParent)
    : (p.book_parent ? n(p.book_parent) : kind === 'customer' ? s.customerParent : s.supplierParent);
  if (!parentId) { if (required) throw refuse(kind === 'employee' ? 'حدد الحساب التجميعي لحسابات الموظفين في إعدادات الموارد البشرية أو في ملف الموظف' : `حدد الحساب الأب لحسابات ${kind === 'customer' ? 'العملاء' : 'الموردين'} في إعدادات حسابات الملفات`); return null; }
  return openUnder(client, orgId, kind, n(p.id), String(p.name), parentId, s.digits);
}

/** The cost account (or the accumulated depreciation one) an asset's group gives it: the group's own, or the nearest up the tree. */
export async function assetGroupAccount(client: DbClient, groupId: number, column: 'asset_account_id' | 'accumulated_account_id' = 'asset_account_id') {
  const c = sql.raw(column);
  const [r] = await rows(client, sql`WITH RECURSIVE up AS (SELECT id, parent_id, ${c} AS account, 0 AS depth FROM asset_groups WHERE id = ${groupId} UNION ALL SELECT g.id, g.parent_id, g.${c}, up.depth + 1 FROM asset_groups g JOIN up ON g.id = up.parent_id WHERE up.depth < 20) SELECT account FROM up WHERE account IS NOT NULL ORDER BY depth LIMIT 1`);
  return r ? n(r.account) : null;
}

/** An asset's accumulated depreciation account of its own, when its group's can gather (no entries of its own). */
async function openAccumulated(client: DbClient, orgId: number, assetId: number, name: string, groupId: number, digits: number) {
  const parentId = await assetGroupAccount(client, groupId, 'accumulated_account_id'); if (!parentId) return;
  const [p] = await rows(client, sql`SELECT accumulated_account_id FROM fixed_assets WHERE id = ${assetId}`);
  if (p.accumulated_account_id && n(p.accumulated_account_id) !== parentId) return;
  const [g] = await rows(client, sql`SELECT is_parent, (SELECT count(*) FROM journal_entry_lines l WHERE l.account_id = c.id) AS used FROM chart_of_accounts c WHERE id = ${parentId}`);
  if (n(g.used) > 0 && g.is_parent !== true) return;
  const [parent] = await rows(client, sql`SELECT id, code, account_type, nature, level FROM chart_of_accounts WHERE id = ${parentId} AND org_id = ${orgId} FOR UPDATE`);
  const code = await nextCode(client, orgId, String(parent.code), digits);
  const [made] = await rows(client, sql`INSERT INTO chart_of_accounts (org_id, code, name, parent_id, level, account_type, nature, is_parent, allow_posting, is_active, record_type)
    VALUES (${orgId}, ${code}, ${`مجمع إهلاك ${name}`}, ${parent.id}, ${n(parent.level) + 1}, ${parent.account_type}, ${parent.nature ?? 'credit'}, false, true, true, 'user') RETURNING id`);
  await client.execute(sql`UPDATE chart_of_accounts SET is_parent = true, allow_posting = false WHERE id = ${parent.id}`);
  await client.execute(sql`UPDATE fixed_assets SET accumulated_account_id = ${made.id} WHERE id = ${assetId}`);
  // The group's accumulated account now gathers: the other assets that used it open theirs.
  const others = await rows(client, sql`SELECT id, name, group_id FROM fixed_assets WHERE org_id = ${orgId} AND id <> ${assetId} AND (accumulated_account_id = ${parentId} OR accumulated_account_id IS NULL)`);
  for (const o of others) if (await assetGroupAccount(client, n(o.group_id), 'accumulated_account_id') === parentId) await openAccumulated(client, orgId, n(o.id), String(o.name), n(o.group_id), digits);
}

/** Opens the party's account under the parent, which becomes a gathering account. */
async function openUnder(client: DbClient, orgId: number, kind: OwnKind, partyId: number, name: string, parentId: number, digits: number) {
  const table = sql.raw(TABLE[kind]); const column = sql.raw(COLUMN[kind]);
  const [parent] = await rows(client, sql`SELECT id, code, account_type, nature, level FROM chart_of_accounts WHERE id = ${parentId} AND org_id = ${orgId} FOR UPDATE`);
  if (!parent) throw refuse('الحساب الأب غير موجود');
  const code = await nextCode(client, orgId, String(parent.code), digits);
  const [made] = await rows(client, sql`INSERT INTO chart_of_accounts (org_id, code, name, parent_id, level, account_type, nature, is_parent, allow_posting, is_active, record_type)
    VALUES (${orgId}, ${code}, ${name}, ${parent.id}, ${n(parent.level) + 1}, ${parent.account_type}, ${parent.nature ?? 'debit'}, false, true, true, 'user') RETURNING id`);
  await client.execute(sql`UPDATE chart_of_accounts SET is_parent = true, allow_posting = false WHERE id = ${parent.id}`);
  await client.execute(sql`UPDATE ${table} SET ${column} = ${made.id} WHERE id = ${partyId}`);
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
  await client.execute(sql`UPDATE chart_of_accounts c SET name = ${newName} FROM ${table} p WHERE p.id = ${partyId} AND p.org_id = ${orgId} AND c.id = p.${sql.raw(COLUMN[kind])} AND c.name = ${oldName} AND NOT c.is_parent`);
}

/** Who owns each account: what the account search shows beside a code, and searches by. */
export async function accountOwners(client: DbClient, orgId: number) {
  const list = await rows(client, sql`SELECT o.*, a.code AS account_code, a.name AS account_name FROM (
    SELECT 'customer' AS kind, id, code, name, phone, tax_number AS tax, account_id FROM customers WHERE org_id = ${orgId} AND account_id IS NOT NULL
    UNION ALL SELECT 'supplier', id, code, name, phone, tax_number, account_id FROM suppliers WHERE org_id = ${orgId} AND account_id IS NOT NULL
    UNION ALL SELECT 'employee', id, code, name, phone, id_number, account_id FROM employees WHERE org_id = ${orgId} AND account_id IS NOT NULL
    UNION ALL SELECT 'asset', id, code, name, 'تكلفة', serial_no, asset_account_id FROM fixed_assets WHERE org_id = ${orgId} AND asset_account_id IS NOT NULL
    UNION ALL SELECT 'asset', id, code, name, 'مجمع إهلاك', serial_no, accumulated_account_id FROM fixed_assets WHERE org_id = ${orgId} AND accumulated_account_id IS NOT NULL) o
    JOIN chart_of_accounts a ON a.id = o.account_id AND NOT a.is_parent AND NOT EXISTS (SELECT 1 FROM asset_groups g WHERE g.asset_account_id = a.id OR g.accumulated_account_id = a.id)`);
  return list.map((r) => ({ accountId: n(r.account_id), kind: r.kind as OwnKind, label: r.kind === 'asset' ? `أصل - ${String(r.phone)}` : KIND_LABEL[r.kind as OwnKind], partyId: n(r.id), accountCode: String(r.account_code), accountName: String(r.account_name), code: String(r.code ?? ''), name: String(r.name ?? ''), phone: r.kind === 'asset' ? '' : String(r.phone ?? ''), tax: String(r.tax ?? '') }));
}

/** The account a party posts to: its own, or null for the general one. */
export async function ownAccountOf(client: DbClient, orgId: number, kind: OwnKind, partyId: number | null | undefined) {
  if (!partyId) return null;
  const [p] = await rows(client, sql`SELECT ${sql.raw(COLUMN[kind])} AS account_id FROM ${sql.raw(TABLE[kind])} WHERE id = ${partyId} AND org_id = ${orgId}`);
  return p?.account_id ? n(p.account_id) : null;
}
