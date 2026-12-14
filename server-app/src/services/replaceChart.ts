import { sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import type { DbClient } from './PostingEngine.js';
import type { ChartAccount } from '../../../client-app/src/shared/lib/chartOfAccounts.js';

/**
 * One chart of accounts in place of another. Accounts nothing uses go; one that
 * entries, books, customers or assets use becomes the account of the new chart
 * chosen for it, and everything on it goes along. The entries keep their amounts:
 * what is replaced is where they stand.
 */
type Row = Record<string, unknown>;
const n = (value: unknown) => Number(value ?? 0);
const refuse = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });
const ids = (list: number[]) => sql`ARRAY[${sql.join([0, ...list].map((id) => sql`${id}`), sql`, `)}]::int[]`;

/** Lists of account ids kept in JSON, and settings that hold one each: no foreign key speaks for them. */
const ID_LISTS = [['cost_allocation_rules', 'account_ids'], ...['material_account_ids', 'purchase_account_ids', 'labour_account_ids', 'overhead_account_ids', 'wip_account_ids'].map((column) => ['production_cost_setups', column])] as const;
const TILL_ACCOUNTS = ['cashAccount', 'overAccount', 'shortAccount'] as const;
/** Parties' and assets' own accounts: opened under a gathering account, they follow it. */
const OWNERS = [['customers', 'account_id'], ['suppliers', 'account_id'], ['employees', 'account_id'], ['fixed_assets', 'asset_account_id'], ['fixed_assets', 'accumulated_account_id']] as const;

const USES: Record<string, string> = {
  journal_entry_lines: 'قيود', pending_account_movements: 'حركات غير مرحّلة', document_journals: 'دفاتر المستندات', document_types: 'أنواع المستندات', customers: 'عملاء', suppliers: 'موردون', employees: 'موظفون',
  fixed_assets: 'أصول ثابتة', asset_groups: 'مجموعات الأصول', asset_documents: 'مستندات الأصول', receipt_vouchers: 'سندات قبض', payment_vouchers: 'سندات صرف', vouchers: 'سندات', tax_definitions: 'الضرائب', payment_methods: 'وسائل الدفع',
  own_account_settings: 'الحسابات التجميعية', warehouses: 'المخازن', warehouse_account_links: 'المخازن', posting_settings: 'إعدادات الترحيل', posting_definition_lines: 'تعريفات الترحيل', fiscal_year_closings: 'إقفال السنة', loyalty_settings: 'الولاء',
  hr_settings: 'إعدادات الموارد البشرية', hr_groups: 'مجموعات الموظفين', hr_documents: 'مستندات الموظفين', analytic_codes: 'الأكواد التحليلية', production_cost_setups: 'تكاليف الإنتاج', cost_allocation_rules: 'توزيع التكاليف', pos_registers: 'نقاط البيع',
};

export type UsedAccount = {
  id: number; code: string; name: string; uses: string[]; entries: number;
  /** The new account of the same code, or of the same name; null: to be chosen. */
  suggested: string | null;
  /** The code means something else in the new chart. */
  renamed: boolean;
};
type Old = { id: number; code: string; name: string; parentId: number | null; isParent: boolean };

async function rowsOf(client: DbClient, query: ReturnType<typeof sql>) { return (await client.execute(query)).rows as Row[]; }

/** Every column that points at an account. */
async function references(client: DbClient) {
  return (await rowsOf(client, sql`
    SELECT k.conrelid::regclass::text AS "table", a.attname AS "column" FROM pg_constraint k
    JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
    WHERE k.confrelid = 'chart_of_accounts'::regclass AND k.contype = 'f' AND k.conrelid <> 'chart_of_accounts'::regclass`)).map((row) => ({ table: String(row.table), column: String(row.column) }));
}

async function read(client: DbClient, orgId: number) {
  const accounts = (await rowsOf(client, sql`SELECT id, code, name, parent_id, is_parent, is_active FROM chart_of_accounts WHERE org_id = ${orgId}`))
    .map((row) => ({ id: n(row.id), code: String(row.code), name: String(row.name), parentId: row.parent_id ? n(row.parent_id) : null, isParent: row.is_parent === true, isActive: row.is_active !== false }));
  const mine = new Set(accounts.map((account) => account.id));
  const uses = new Map<number, Map<string, number>>();
  const use = (id: number, table: string, count = 1) => { if (!mine.has(id)) return; const of = uses.get(id) ?? new Map<string, number>(); of.set(table, (of.get(table) ?? 0) + count); uses.set(id, of); };
  const refs = await references(client);
  for (const { table, column } of refs) for (const row of await rowsOf(client, sql`SELECT ${sql.identifier(column)} AS id, count(*) AS count FROM ${sql.identifier(table)} WHERE ${sql.identifier(column)} IS NOT NULL GROUP BY 1`)) use(n(row.id), table, n(row.count));
  for (const row of await rowsOf(client, sql`SELECT payment_types_config AS config FROM document_journals WHERE org_id = ${orgId} AND is_active AND payment_types_config IS NOT NULL`)) {
    for (const [, id] of JSON.stringify(row.config).matchAll(/"accountId":(\d+)/g)) use(Number(id), 'document_journals');
  }
  for (const [table, column] of ID_LISTS) for (const row of await rowsOf(client, sql`SELECT ${sql.identifier(column)} AS list FROM ${sql.identifier(table)} WHERE org_id = ${orgId}`)) for (const id of (row.list ?? []) as number[]) use(n(id), table);
  for (const row of await rowsOf(client, sql`SELECT settings FROM pos_registers WHERE org_id = ${orgId}`)) for (const key of TILL_ACCOUNTS) { const id = n((row.settings as Row | null)?.[key]); if (id) use(id, 'pos_registers'); }
  // An own account follows the one it was opened under, so it is that one that needs a place.
  const own = new Set<number>();
  for (const [table, column] of OWNERS) for (const row of await rowsOf(client, sql`SELECT DISTINCT ${sql.identifier(column)} AS id FROM ${sql.identifier(table)} WHERE org_id = ${orgId} AND ${sql.identifier(column)} IS NOT NULL`)) own.add(n(row.id));
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const followers = accounts.filter((account) => { const parent = account.parentId ? byId.get(account.parentId) : undefined; return own.has(account.id) && !account.isParent && parent && account.code.startsWith(parent.code) && account.code.length > parent.code.length; });
  for (const account of followers) use(account.parentId!, 'own_account_settings');
  return { accounts, uses, refs, followers };
}

const plain = (name: string) => name.replace(/[\sـ()]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');

/** What replacing the chart would do: how many accounts go and come, and the used ones that need a place in the new one. */
export async function chartPlan(client: DbClient, orgId: number, chart: ChartAccount[]) {
  const { accounts, uses, followers } = await read(client, orgId);
  const following = new Set(followers.map((account) => account.id));
  const byCode = new Map(chart.map((account) => [account.code, account]));
  const byName = new Map(chart.map((account) => [plain(account.name), account]));
  const used: UsedAccount[] = accounts.filter((account) => uses.has(account.id) && !following.has(account.id)).map((account) => {
    const same = byCode.get(account.code); const named = byName.get(plain(account.name));
    const of = uses.get(account.id)!;
    return {
      id: account.id, code: account.code, name: account.name, entries: (of.get('journal_entry_lines') ?? 0) + (of.get('pending_account_movements') ?? 0), uses: [...new Set([...of.keys()].map((table) => USES[table] ?? table))],
      // The same name at another code is the same account moved; the same code under another name may not be.
      suggested: (named ?? same)?.code ?? null, renamed: Boolean(same && plain(same.name) !== plain(account.name)),
    };
  }).sort((a, b) => (a.code < b.code ? -1 : 1));
  const codes = new Set(accounts.filter((account) => account.isActive).map((account) => account.code));
  return { used, now: accounts.filter((account) => account.isActive).length, following: followers.length, added: chart.filter((account) => !codes.has(account.code)).length, total: chart.length };
}

/** Everything that points at an account points at the one that takes its place: entries, instant rows, links and settings. */
async function moveUses(client: DbClient, orgId: number, refs: Array<{ table: string; column: string }>, places: Map<number, number>) {
  for (const [from, to] of places) for (const { table, column } of refs) {
    if (table === 'pending_account_movements') {
      // One row per document and account: two that meet on one account are added up.
      await client.execute(sql`UPDATE pending_account_movements t SET debit = t.debit + f.debit, credit = t.credit + f.credit FROM pending_account_movements f
        WHERE f.account_id = ${from} AND t.account_id = ${to} AND f.org_id = t.org_id AND f.source_doc_type = t.source_doc_type AND f.source_doc_id = t.source_doc_id`);
      await client.execute(sql`DELETE FROM pending_account_movements f USING pending_account_movements t
        WHERE f.account_id = ${from} AND t.account_id = ${to} AND f.org_id = t.org_id AND f.source_doc_type = t.source_doc_type AND f.source_doc_id = t.source_doc_id`);
    }
    await client.execute(sql`UPDATE ${sql.identifier(table)} SET ${sql.identifier(column)} = ${to} WHERE ${sql.identifier(column)} = ${from}`);
  }
  const codeOf = new Map((await rowsOf(client, sql`SELECT id, code FROM chart_of_accounts WHERE org_id = ${orgId}`)).map((row) => [n(row.id), String(row.code)]));
  const moved = (id: number) => places.get(id) ?? id;
  const relink = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(relink);
    if (!value || typeof value !== 'object') return value;
    const next = Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, relink(inner)])) as Row;
    if (typeof next.accountId === 'number') { next.accountId = moved(next.accountId); if ('accountCode' in next) next.accountCode = codeOf.get(next.accountId as number) ?? null; }
    return next;
  };
  const changed = async (table: string, column: string, change: (value: unknown) => unknown) => {
    for (const row of await rowsOf(client, sql`SELECT id, ${sql.identifier(column)} AS value FROM ${sql.identifier(table)} WHERE org_id = ${orgId} AND ${sql.identifier(column)} IS NOT NULL`)) {
      const next = JSON.stringify(change(row.value));
      if (next !== JSON.stringify(row.value)) await client.execute(sql`UPDATE ${sql.identifier(table)} SET ${sql.identifier(column)} = ${next}::jsonb WHERE id = ${n(row.id)}`);
    }
  };
  await changed('document_journals', 'payment_types_config', relink);
  for (const [table, column] of ID_LISTS) await changed(table, column, (list) => [...new Set((list as number[]).map((id) => moved(n(id))))]);
  await changed('pos_registers', 'settings', (settings) => ({ ...(settings as Row), ...Object.fromEntries(TILL_ACCOUNTS.filter((key) => (settings as Row)[key]).map((key) => [key, moved(n((settings as Row)[key]))])) }));
}

const MOVEMENTS = ['journal_entry_lines', 'pending_account_movements'];
/** What stands on one account: its movements, and the screens that link to it. `refused`: why it cannot be deleted at all. */
export async function accountUsage(client: DbClient, orgId: number, id: number) {
  const { accounts, uses } = await read(client, orgId);
  const account = accounts.find((row) => row.id === id && row.isActive);
  if (!account) throw new TRPCError({ code: 'NOT_FOUND', message: 'الحساب غير موجود' });
  const of = uses.get(id) ?? new Map<string, number>();
  const owner = OWNERS.map(([table]) => table).find((table) => of.has(table));
  const refused = accounts.some((row) => row.parentId === id && row.isActive) ? 'تحت الحساب حسابات أخرى. احذفها أو انقلها أولًا.'
    : owner ? `هذا حساب خاص ضمن «${USES[owner]}»، ويُحذف مع ملف صاحبه.` : null;
  return {
    refused, uses: [...of.keys()], entries: MOVEMENTS.reduce((sum, table) => sum + (of.get(table) ?? 0), 0),
    links: [...new Set([...of.keys()].filter((table) => !MOVEMENTS.includes(table)).map((table) => USES[table] ?? table))],
  };
}

/** Deletes an account; one in use only with another to take its place, where everything on it goes first. */
export async function deleteAccount(client: DbClient, orgId: number, id: number, moveTo?: number): Promise<{ moved: boolean }> {
  await client.execute(sql`SELECT pg_advisory_xact_lock(hashtext('chart_of_accounts'), ${orgId})`);
  const usage = await accountUsage(client, orgId, id);
  if (usage.refused) throw refuse(usage.refused);
  if (usage.uses.length) {
    if (!moveTo) throw refuse(`على الحساب حركة أو ارتباط (${[...(usage.entries ? [`${usage.entries} حركة`] : []), ...usage.links].join('، ')}). حدد الحساب الذي يحل محله أولًا`);
    const [from] = await rowsOf(client, sql`SELECT is_parent FROM chart_of_accounts WHERE id = ${id} AND org_id = ${orgId}`);
    const [to] = await rowsOf(client, sql`SELECT id, is_parent, allow_posting FROM chart_of_accounts WHERE id = ${moveTo} AND org_id = ${orgId} AND is_active`);
    if (!to || moveTo === id) throw refuse('الحساب البديل غير موجود');
    if (usage.entries && !from.is_parent && (to.is_parent || to.allow_posting === false)) throw refuse('الحساب البديل لا يقبل القيود، فاختر حسابًا فرعيًا');
    await moveUses(client, orgId, await references(client), new Map([[id, moveTo]]));
  }
  await client.execute(sql`DELETE FROM chart_of_accounts WHERE id = ${id} AND org_id = ${orgId}`);
  return { moved: usage.uses.length > 0 };
}

/** Puts the chart in place, in the transaction it is given. `places`: the code in the new chart of each used account, by its id. */
export async function replaceChart(client: DbClient, orgId: number, chart: ChartAccount[], places: Record<string, string>, isBase = false) {
  await client.execute(sql`SELECT pg_advisory_xact_lock(hashtext('chart_of_accounts'), ${orgId})`);
  const totals = async () => JSON.stringify(await rowsOf(client, sql`
    SELECT (SELECT count(*) FROM journal_entry_lines WHERE org_id = ${orgId}) AS lines, (SELECT count(account_id) FROM journal_entry_lines WHERE org_id = ${orgId}) AS on_accounts,
      (SELECT sum(debit) FROM journal_entry_lines WHERE org_id = ${orgId}) AS debit, (SELECT sum(credit) FROM journal_entry_lines WHERE org_id = ${orgId}) AS credit,
      (SELECT count(account_id) FROM pending_account_movements WHERE org_id = ${orgId}) AS instant`));
  const before = await totals();
  const { accounts, uses, refs, followers } = await read(client, orgId);
  const following = new Set(followers.map((account) => account.id));
  const target = new Map(chart.map((account) => [account.code, account]));

  const keep = new Map<string, number>(); const merged = new Map<number, number>(); const placed = new Map<number, string>(); const missing: string[] = [];
  const main: Old[] = accounts.filter((account) => !following.has(account.id));
  // The account that has entries keeps its own row, and one that keeps its code before one that moves to it.
  const usedOf = (account: Old) => (uses.get(account.id)?.get('journal_entry_lines') ?? 0) + (uses.get(account.id)?.get('pending_account_movements') ?? 0);
  for (const account of main.filter((one) => uses.has(one.id)).sort((a, b) => Number(places[b.id] === b.code) - Number(places[a.id] === a.code) || usedOf(b) - usedOf(a))) {
    const code = places[account.id];
    const to = code ? target.get(code) : undefined;
    if (!to) { missing.push(`${account.code} ${account.name}`); continue; }
    if (to.isParent && !account.isParent && usedOf(account)) throw refuse(`على الحساب ${account.code} «${account.name}» قيود، فلا ينتقل إلى حساب عام: اختر له حسابًا فرعيًا بدل ${to.code} «${to.name}»`);
    if (!to.isParent && followers.some((own) => own.parentId === account.id) && main.some((other) => other.id !== account.id && usedOf(other) && places[other.id] === code)) throw refuse(`الحساب ${to.code} «${to.name}» ستصب فيه حسابات فرعية، فلا ينتقل إليه حساب عليه قيود`);
    placed.set(account.id, to.code);
    if (keep.has(to.code)) merged.set(account.id, keep.get(to.code)!); else keep.set(to.code, account.id);
  }
  if (missing.length) throw refuse(`اختر مقابلًا في الدليل الجديد لهذه الحسابات المستخدمة: ${missing.slice(0, 10).join('، ')}${missing.length > 10 ? ` و${missing.length - 10} غيرها` : ''}`);
  for (const account of main) if (!uses.has(account.id) && account.code && target.has(account.code) && !keep.has(account.code)) keep.set(account.code, account.id);

  // Every old code steps aside first, so that a new one is never taken twice.
  await client.execute(sql`UPDATE chart_of_accounts SET code = 'old-' || id, system_key = NULL WHERE org_id = ${orgId}`);
  const idOf = new Map<string, number>();
  for (const account of chart) {
    const values = { parent: account.parentCode ? idOf.get(account.parentCode)! : null, kind: !isBase ? 'user' : account.level === 1 ? 'system_protected' : account.isParent ? 'system_editable' : 'system_flexible' };
    const id = keep.get(account.code);
    const [row] = id
      ? await rowsOf(client, sql`UPDATE chart_of_accounts SET code = ${account.code}, name = ${account.name}, name_en = ${account.nameEn}, parent_id = ${values.parent}, level = ${account.level}, account_type = ${account.type}, nature = ${account.nature},
          is_parent = ${account.isParent}, allow_posting = ${!account.isParent}, record_type = ${values.kind}, system_key = ${`acct.${account.code}`}, is_active = true WHERE id = ${id} RETURNING id`)
      : await rowsOf(client, sql`INSERT INTO chart_of_accounts (org_id, code, name, name_en, parent_id, level, account_type, nature, is_parent, allow_posting, record_type, system_key)
          VALUES (${orgId}, ${account.code}, ${account.name}, ${account.nameEn}, ${values.parent}, ${account.level}, ${account.type}, ${account.nature}, ${account.isParent}, ${!account.isParent}, ${values.kind}, ${`acct.${account.code}`}) RETURNING id`);
    idOf.set(account.code, n(row.id));
  }
  const oldCode = new Map(accounts.map((account) => [account.id, account.code]));
  const taken = new Set(chart.map((account) => account.code));
  for (const own of followers) {
    const to = target.get(placed.get(own.parentId!)!)!;
    let tail = own.code.slice(oldCode.get(own.parentId!)!.length);
    // Two gathering accounts made one: the second's serials go on after the first's.
    while (taken.has(to.code + tail)) tail = /\d$/.test(tail) ? tail.replace(/\d+$/, (serial) => String(Number(serial) + 1).padStart(serial.length, '0')) : `${tail}-1`;
    const code = to.code + tail;
    if (code.length > 50) throw refuse(`الكود ${code} لحساب «${own.name}» أطول من 50 خانة`);
    taken.add(code);
    await client.execute(sql`UPDATE chart_of_accounts SET code = ${code}, parent_id = ${idOf.get(to.code)!}, level = ${to.level + 1}, account_type = ${to.type}, nature = ${to.nature} WHERE id = ${own.id}`);
    await client.execute(sql`UPDATE chart_of_accounts SET is_parent = true, allow_posting = false WHERE id = ${idOf.get(to.code)!}`);
  }

  await moveUses(client, orgId, refs, merged);

  const stays = new Set([...idOf.values(), ...following]);
  const gone = accounts.filter((account) => !stays.has(account.id)).map((account) => account.id);
  for (const { table, column } of refs) {
    const [left] = await rowsOf(client, sql`SELECT count(*) AS count FROM ${sql.identifier(table)} WHERE ${sql.identifier(column)} = ANY(${ids(gone)})`);
    if (n(left.count)) throw new Error(`accounts still in use: ${table}.${column}`);
  }
  await client.execute(sql`DELETE FROM chart_of_accounts WHERE org_id = ${orgId} AND id = ANY(${ids(gone)})`);
  const after = JSON.parse(await totals()) as Row[]; const was = JSON.parse(before) as Row[];
  // Instant rows that met on one account became one; entries lose nothing.
  if (['lines', 'on_accounts', 'debit', 'credit'].some((key) => String(after[0][key]) !== String(was[0][key]))) throw new Error('replacing the chart moved the totals');
  return { accounts: chart.length + followers.length, deleted: gone.length, merged: merged.size };
}
