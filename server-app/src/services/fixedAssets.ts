import { randomUUID } from 'node:crypto';
import { TRPCError } from '@trpc/server';
import { sql, type SQL } from 'drizzle-orm';
import { db } from '../db.js';
import { insertJournalEntry, reserveDocumentNumber, validateAccounts, type DbClient, type PostingLine } from './PostingEngine.js';
import { assertCenter, assertOpenDays } from './postingPipeline.js';

/**
 * Fixed assets.
 *
 * An asset's file holds what it was bought for. Its value then moves only by
 * documents: a properties document changes its cost, life or salvage; a
 * depreciation document wears it down; a disposal takes it out of the books.
 * A document is a draft until it is posted, and posting writes its entry.
 *
 * Depreciation is straight-line by the day (or declining: a yearly rate of the book value): what is left to depreciate (cost
 * less salvage less what was depreciated) is spread evenly over the days left
 * in the asset's life, so a change of cost or life carries on from where the
 * asset stands. The last period of an asset's life takes all that is left.
 *
 * A production machine counts instead the hours it worked, which each depreciation document gives.
 * It counts the days (the usual way: January has 31 of them, February 28), or the months, when
 * the asset says so: then each month takes the same share whatever its days, and a part of a month
 * its part of that month's days.
 */

export const SOURCE = 'fixed_asset';
export type Kind = 'properties' | 'depreciation' | 'disposal';
export const KIND_NAMES: Record<Kind, string> = { properties: 'مستند خصائص أصل ثابت', depreciation: 'مستند إهلاك أصول ثابتة', disposal: 'مستند تخلص من أصل ثابت' };
const PREFIX: Record<Kind, string> = { properties: 'FAP-', depreciation: 'FAD-', disposal: 'FAX-' };

export const refuse = (message: string, code: 'BAD_REQUEST' | 'NOT_FOUND' | 'CONFLICT' = 'BAD_REQUEST') => new TRPCError({ code, message });
const n = (value: unknown) => Number(value ?? 0);
export const cents = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
export const rowsOf = async (client: DbClient, query: SQL) => (await client.execute(query)).rows as Array<Record<string, unknown>>;

// ── Days, as YYYY-MM-DD ──
const DAY = 86_400_000;
const time = (day: string) => Date.parse(`${day}T00:00:00Z`);
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (day: string, days: number) => dayOf(time(day) + days * DAY);
export const daysBetween = (from: string, to: string) => Math.round((time(to) - time(from)) / DAY) + 1;
/** The months from one day to another, both counted: whole months as one, a part as its share of that month's days. */
export function monthsBetween(from: string, to: string): number {
  if (to < from) return 0;
  let months = 0; let [y, m] = from.split('-').map(Number);
  for (;;) {
    const first = `${y}-${String(m).padStart(2, '0')}-01`; const days = new Date(Date.UTC(y, m, 0)).getUTCDate(); const last = `${y}-${String(m).padStart(2, '0')}-${String(days).padStart(2, '0')}`;
    if (first > to) break;
    months += daysBetween(from > first ? from : first, to < last ? to : last) / days;
    if (++m > 12) { m = 1; y++; }
  }
  return months;
}
/** The last day of an asset's life: the day before the same date, life months later. */
export function lifeEnd(start: string, months: number) {
  const [y, m, d] = start.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return addDays(dayOf(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d, last))), -1);
}

export type Standing = {
  id: number; code: string; name: string; groupId: number; warehouseId: number | null; status: string; startDate: string; purchaseDate: string;
  /** Straight-line, or declining by `rate` percent of the book value a year. */ method: 'straight' | 'declining'; rate: number;
  /** What it counts: the days, the months alike, or (a production machine) the hours it worked. */ basis: 'day' | 'month' | 'usage';
  /** A machine's normal and most working hours a day. */ usageRate: number; usageMax: number;
  cost: number; salvage: number; lifeMonths: number; accumulated: number; bookValue: number;
  /** The last day depreciated, by any document (draft or posted), or before the program. */
  depreciatedTo: string | null; endOfLife: string; disposedOn: string | null;
  /** Additions to its cost worn down on their own, each from its document's date over its own life. Inside `cost` and `accumulated`. */
  additions: Addition[];
};

/**
 * Where each asset stands: posted documents count; `withDrafts` also counts
 * the drafts, which is what a new depreciation must not overlap.
 */
export type Addition = { id: number; cost: number; accumulated: number; start: string; lifeMonths: number; endOfLife: string };
/** What a depreciation line took: the asset itself, and each addition worn down on its own, by its line. */
export type Parts = { main: number; additions: Record<string, number> };

export async function standing(client: DbClient, orgId: number, opts: { ids?: number[]; asOf?: string; withDrafts?: boolean; except?: number } = {}): Promise<Standing[]> {
  const asOf = opts.asOf ?? '9999-12-31';
  /**
   * An asset's own account (one no group gives and no other asset shares): the entries and vouchers on it
   * that the asset's own documents did not make. Its cost is bought or opened there, its accumulated
   * depreciation opened there; what its documents post is counted from the documents.
   */
  const own = (column: string) => sql`(a.${sql.raw(column)} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM asset_groups g WHERE g.org_id = a.org_id AND (g.asset_account_id = a.${sql.raw(column)} OR g.accumulated_account_id = a.${sql.raw(column)})) AND (SELECT count(*) FROM fixed_assets x WHERE x.${sql.raw(column)} = a.${sql.raw(column)}) = 1)`;
  const ledger = (column: string) => sql`CASE WHEN ${own(column)} THEN COALESCE((SELECT sum(l.debit - l.credit) FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_id = a.${sql.raw(column)} AND e.status = 'posted' AND e.entry_date <= ${asOf}::date AND COALESCE(e.source_doc_type, '') <> 'fixed_asset'), 0)
      + COALESCE((SELECT sum(m.debit - m.credit) FROM pending_account_movements m WHERE m.account_id = a.${sql.raw(column)} AND m.status = 'unposted' AND m.movement_date <= ${asOf}::date AND m.source_doc_type <> 'fixed_asset'), 0) ELSE 0 END`;
  const openedOn = sql`CASE WHEN ${own('accumulated_account_id')} THEN (SELECT max(e.entry_date) FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_id = a.accumulated_account_id AND e.status = 'posted' AND e.entry_date <= ${asOf}::date AND COALESCE(e.source_doc_type, '') <> 'fixed_asset') END`;
  const counted = opts.withDrafts ? sql`d.id <> ${opts.except ?? 0}` : sql`d.status = 'posted'`;
  const countedY = opts.withDrafts ? sql`y.id <> ${opts.except ?? 0}` : sql`y.status = 'posted'`;
  const only = opts.ids ? sql`AND a.id = ANY(${`{${opts.ids.join(',') || 0}}`}::int[])` : sql``;
  const rows = await rowsOf(client, sql`
    SELECT a.id, a.code, a.name, a.group_id, a.warehouse_id, a.status, a.usage_rate, a.usage_max, to_char(COALESCE((SELECT l.new_start_date FROM asset_document_lines l JOIN asset_documents d ON d.id = l.document_id WHERE l.asset_id = a.id AND d.kind = 'properties' AND d.status = 'posted' AND d.doc_date <= ${asOf}::date AND l.new_start_date IS NOT NULL ORDER BY d.doc_date DESC, d.id DESC LIMIT 1), a.start_date), 'YYYY-MM-DD') AS start_date, to_char(a.purchase_date, 'YYYY-MM-DD') AS purchase_date,
      a.cost + ${ledger('asset_account_id')} + COALESCE((SELECT sum(l.amount) FROM asset_document_lines l JOIN asset_documents d ON d.id = l.document_id WHERE l.asset_id = a.id AND d.kind = 'properties' AND d.status = 'posted' AND d.doc_date <= ${asOf}::date), 0) AS cost,
      COALESCE((SELECT l.new_method FROM asset_document_lines l JOIN asset_documents d ON d.id = l.document_id WHERE l.asset_id = a.id AND d.kind = 'properties' AND d.status = 'posted' AND d.doc_date <= ${asOf}::date AND l.new_method IS NOT NULL ORDER BY d.doc_date DESC, d.id DESC LIMIT 1), a.method) AS method,
      COALESCE((SELECT l.new_basis FROM asset_document_lines l JOIN asset_documents d ON d.id = l.document_id WHERE l.asset_id = a.id AND d.kind = 'properties' AND d.status = 'posted' AND d.doc_date <= ${asOf}::date AND l.new_basis IS NOT NULL ORDER BY d.doc_date DESC, d.id DESC LIMIT 1), a.basis) AS basis,
      COALESCE((SELECT l.new_rate FROM asset_document_lines l JOIN asset_documents d ON d.id = l.document_id WHERE l.asset_id = a.id AND d.kind = 'properties' AND d.status = 'posted' AND d.doc_date <= ${asOf}::date AND l.new_rate IS NOT NULL ORDER BY d.doc_date DESC, d.id DESC LIMIT 1), a.rate) AS rate,
      COALESCE((SELECT l.new_salvage FROM asset_document_lines l JOIN asset_documents d ON d.id = l.document_id WHERE l.asset_id = a.id AND d.kind = 'properties' AND d.status = 'posted' AND d.doc_date <= ${asOf}::date AND l.new_salvage IS NOT NULL ORDER BY d.doc_date DESC, d.id DESC LIMIT 1), a.salvage) AS salvage,
      COALESCE((SELECT l.new_life_months FROM asset_document_lines l JOIN asset_documents d ON d.id = l.document_id WHERE l.asset_id = a.id AND d.kind = 'properties' AND d.status = 'posted' AND d.doc_date <= ${asOf}::date AND l.new_life_months IS NOT NULL ORDER BY d.doc_date DESC, d.id DESC LIMIT 1), a.life_months) AS life_months,
      CASE WHEN a.opening_date IS NULL OR a.opening_date <= ${asOf}::date THEN a.opening_accumulated ELSE 0 END - ${ledger('accumulated_account_id')}
        + COALESCE((SELECT sum(l.amount) FROM asset_document_lines l JOIN asset_documents d ON d.id = l.document_id WHERE l.asset_id = a.id AND d.kind = 'depreciation' AND ${counted} AND l.to_date <= ${asOf}::date), 0) AS accumulated,
      to_char(GREATEST(a.opening_date, ${openedOn}, (SELECT max(l.to_date) FROM asset_document_lines l JOIN asset_documents d ON d.id = l.document_id WHERE l.asset_id = a.id AND d.kind = 'depreciation' AND ${counted} AND l.to_date <= ${asOf}::date)), 'YYYY-MM-DD') AS depreciated_to,
      (SELECT to_char(d.doc_date, 'YYYY-MM-DD') FROM asset_document_lines l JOIN asset_documents d ON d.id = l.document_id WHERE l.asset_id = a.id AND d.kind = 'disposal' AND d.status = 'posted' AND d.doc_date <= ${asOf}::date LIMIT 1) AS disposed_on,
      COALESCE((SELECT json_agg(json_build_object('id', l.id, 'cost', l.amount, 'start', to_char(d.doc_date, 'YYYY-MM-DD'), 'life', l.addition_life_months,
          'acc', COALESCE((SELECT sum(((x.parts -> 'additions') ->> l.id::text)::numeric) FROM asset_document_lines x JOIN asset_documents y ON y.id = x.document_id WHERE x.asset_id = a.id AND y.kind = 'depreciation' AND ${countedY} AND x.to_date <= ${asOf}::date), 0)) ORDER BY d.doc_date, l.id)
        FROM asset_document_lines l JOIN asset_documents d ON d.id = l.document_id WHERE l.asset_id = a.id AND d.kind = 'properties' AND d.status = 'posted' AND d.doc_date <= ${asOf}::date AND l.amount > 0 AND l.addition_life_months IS NOT NULL), '[]') AS additions
    FROM fixed_assets a WHERE a.org_id = ${orgId} ${only} ORDER BY a.code, a.id`);
  return rows.map((r) => {
    const cost = n(r.cost); const accumulated = n(r.accumulated); const disposed = r.disposed_on ? String(r.disposed_on) : null;
    return {
      id: n(r.id), code: String(r.code), name: String(r.name), groupId: n(r.group_id), warehouseId: r.warehouse_id ? n(r.warehouse_id) : null, status: String(r.status),
      method: r.method === 'declining' ? 'declining' : 'straight', rate: n(r.rate), basis: r.basis === 'month' || r.basis === 'usage' ? r.basis : 'day', usageRate: n(r.usage_rate), usageMax: n(r.usage_max),
      startDate: String(r.start_date), purchaseDate: String(r.purchase_date), cost: cents(cost), salvage: cents(n(r.salvage)), lifeMonths: n(r.life_months),
      accumulated: cents(accumulated), bookValue: disposed ? 0 : cents(cost - accumulated), depreciatedTo: r.depreciated_to ? String(r.depreciated_to) : null,
      endOfLife: lifeEnd(String(r.start_date), n(r.life_months)), disposedOn: disposed,
      additions: (r.additions as Array<Record<string, unknown>>).map((x) => ({ id: n(x.id), cost: cents(n(x.cost)), accumulated: cents(n(x.acc)), start: String(x.start), lifeMonths: n(x.life), endOfLife: lifeEnd(String(x.start), n(x.life)) })),
    };
  });
}

/** One asset's depreciation from the day after it was last depreciated up to `to`; null when there is none. */
export type Usage = { /** The hours it would work in the period at its normal rate. */ normal: number; /** The most it can work in it. */ most: number; /** What is left to depreciate, over the normal hours left in its life. */ left: number; normalLeft: number; /** The period ends its life: it takes all that is left. */ last: boolean };
/**
 * A machine (counted by its hours) takes `left × hours ÷ the normal hours left in its life`: as many
 * hours as it worked, at what an hour is worth now. With no hours given it is due for the period, at 0.
 */
export function depreciationOf(asset: Standing, to: string, hours?: number | null): { from: string; to: string; amount: number; usage?: Usage; parts?: Parts } | null {
  if (asset.status === 'disposed' || asset.disposedOn) return null;
  if (!asset.additions.length) return mainDepreciation(asset, to, hours);
  // The asset without its additions worn down apart, then each of them, all over the same period.
  const apart = asset.additions; const main = mainDepreciation({ ...asset, additions: [], cost: cents(asset.cost - apart.reduce((s, a) => s + a.cost, 0)), accumulated: cents(asset.accumulated - apart.reduce((s, a) => s + a.accumulated, 0)) }, to, hours);
  const from = asset.depreciatedTo && asset.depreciatedTo >= asset.startDate ? addDays(asset.depreciatedTo, 1) : asset.startDate;
  const additions: Record<string, number> = {}; let last = main?.to ?? '';
  for (const a of apart) {
    const start = from > a.start ? from : a.start; const until = to < a.endOfLife ? to : a.endOfLife; const left = cents(a.cost - a.accumulated);
    if (until < start || left <= 0) continue;
    const amount = until === a.endOfLife ? left : cents((left * daysBetween(start, until)) / daysBetween(start, a.endOfLife));
    if (amount > 0) { additions[a.id] = amount; if (until > last) last = until; }
  }
  const extra = Object.values(additions).reduce((s, v) => s + v, 0);
  if (!main && !extra) return null;
  return { from, to: last || to, amount: cents((main?.amount ?? 0) + extra), ...(main?.usage ? { usage: main.usage } : {}), parts: { main: main?.amount ?? 0, additions } };
}

/** The asset's own depreciation, without additions worn down apart. */
function mainDepreciation(asset: Standing, to: string, hours?: number | null): { from: string; to: string; amount: number; usage?: Usage } | null {
  const from = asset.depreciatedTo && asset.depreciatedTo >= asset.startDate ? addDays(asset.depreciatedTo, 1) : asset.startDate;
  const until = to < asset.endOfLife ? to : asset.endOfLife;
  const left = cents(asset.cost - asset.salvage - asset.accumulated);
  if (until < from || left <= 0) return null;
  if (asset.basis === 'usage') {
    const days = daysBetween(from, until); const normalLeft = asset.usageRate * daysBetween(from, asset.endOfLife); const last = until === asset.endOfLife;
    const amount = last ? left : !hours || normalLeft <= 0 ? 0 : Math.min(left, cents((left * hours) / normalLeft));
    return { from, to: until, amount, usage: { normal: cents(asset.usageRate * days), most: cents((asset.usageMax || 24) * days), left, normalLeft, last } };
  }
  // Declining: the yearly rate of what the asset is worth, by the day, never below its salvage.
  const span = asset.basis === 'month' ? monthsBetween : daysBetween; const year = asset.basis === 'month' ? 12 : 365;
  const share = asset.method === 'declining' && asset.rate > 0 ? Math.min(left, cents(((asset.cost - asset.accumulated) * asset.rate * span(from, until)) / (100 * year))) : null;
  const amount = until === asset.endOfLife ? left : share ?? cents((left * span(from, until)) / span(from, asset.endOfLife));
  return amount > 0 ? { from, to: until, amount } : null;
}

/** The book a document takes its number from when none is chosen: the first active one of its type. */
export async function defaultBook(client: DbClient, orgId: number, docType: string) {
  const [b] = (await client.execute(sql`SELECT id FROM document_journals WHERE org_id = ${orgId} AND doc_type = ${docType} AND is_active ORDER BY sort_order, id LIMIT 1`)).rows as Array<{ id: number }>;
  return b ? Number(b.id) : null;
}

export async function nextNumber(client: DbClient, orgId: number, kind: Kind, journalId?: number | null) {
  const book = journalId ?? await defaultBook(client, orgId, `asset_${kind}`);
  if (book) return (await reserveDocumentNumber(book, orgId, client)).number;
  await client.execute(sql`SELECT pg_advisory_xact_lock(7140, ${orgId})`);
  const [row] = await rowsOf(client, sql`SELECT COALESCE(max(substring(number FROM ${`^${PREFIX[kind]}([0-9]{1,9})$`})::bigint), 0) + 1 AS next FROM asset_documents WHERE org_id = ${orgId} AND kind = ${kind}`);
  return `${PREFIX[kind]}${String(n(row.next)).padStart(5, '0')}`;
}

/** An asset's own accounts and centers; what it leaves empty comes from its group. */
type Accounts = { code: string; asset: number | null; accumulated: number | null; expense: number | null; result: number | null; assetCenter: string; expenseCenter: string };
/** The assets of these whose asset account's code is in the range (either end may be left open). */
export async function inAccountRange(client: DbClient, ids: number[], from: string, to: string): Promise<Set<number>> {
  if (!from && !to) return new Set(ids);
  const accounts = await accountsOf(client, ids); const accountIds = [...new Set([...accounts.values()].map((a) => a.asset).filter((x): x is number => !!x))];
  const codes = new Map((await rowsOf(client, sql`SELECT id, code FROM chart_of_accounts WHERE id = ANY(${`{${accountIds.join(',') || 0}}`}::int[])`)).map((r) => [n(r.id), String(r.code)]));
  return new Set(ids.filter((id) => { const code = codes.get(accounts.get(id)?.asset ?? 0); return !!code && (!from || code >= from) && (!to || code <= to); }));
}
async function accountsOf(client: DbClient, ids: number[]) {
  const rows = await rowsOf(client, sql`SELECT a.id, a.code, a.group_id, a.asset_account_id, a.accumulated_account_id, a.expense_account_id, a.result_account_id, a.cost_center, a.expense_cost_center FROM fixed_assets a WHERE a.id = ANY(${`{${ids.join(',') || 0}}`}::int[])`);
  // A group without an account takes the one of the group it sits under.
  const groups = new Map((await rowsOf(client, sql`SELECT id, parent_id, asset_account_id, accumulated_account_id, expense_account_id, result_account_id FROM asset_groups WHERE id IN (SELECT group_id FROM fixed_assets WHERE id = ANY(${`{${ids.join(',') || 0}}`}::int[])) OR org_id = (SELECT org_id FROM fixed_assets WHERE id = ${ids[0] ?? 0})`)).map((g) => [n(g.id), g]));
  const id = (v: unknown) => (v ? n(v) : null);
  const up = (groupId: number, column: string): number | null => { for (let g = groups.get(groupId), hops = 0; g && hops < 20; g = g.parent_id ? groups.get(n(g.parent_id)) : undefined, hops++) if (g[column]) return n(g[column]); return null; };
  return new Map<number, Accounts>(rows.map((r) => { const g = n(r.group_id); return [n(r.id), { code: String(r.code), asset: id(r.asset_account_id) ?? up(g, 'asset_account_id'), accumulated: id(r.accumulated_account_id) ?? up(g, 'accumulated_account_id'), expense: id(r.expense_account_id) ?? up(g, 'expense_account_id'), result: id(r.result_account_id) ?? up(g, 'result_account_id'), assetCenter: String(r.cost_center ?? ''), expenseCenter: String(r.expense_cost_center ?? '') }]; }));
}
const need = (a: Accounts, account: 'asset' | 'accumulated' | 'expense' | 'result', label: string) => { const id = a[account]; if (!id) throw refuse(`حدد ${label} في ملف الأصل ${a.code} أو في مجموعته`); return id; };

type Doc = { id: number; orgId: number; number: string; kind: Kind; date: string; status: string; counter: number | null; proceeds: number; description: string; entry: number | null };
export async function lockDocument(client: DbClient, orgId: number, id: number): Promise<Doc> {
  const [d] = await rowsOf(client, sql`SELECT id, org_id, number, kind, to_char(doc_date, 'YYYY-MM-DD') AS doc_date, status, counter_account_id, proceeds, description, journal_entry_id FROM asset_documents WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`);
  if (!d) throw refuse('المستند غير موجود', 'NOT_FOUND');
  return { id: n(d.id), orgId: n(d.org_id), number: String(d.number), kind: d.kind as Kind, date: String(d.doc_date), status: String(d.status), counter: d.counter_account_id ? n(d.counter_account_id) : null, proceeds: n(d.proceeds), description: String(d.description), entry: d.journal_entry_id ? n(d.journal_entry_id) : null };
}
const linesOf = async (client: DbClient, documentId: number) => (await rowsOf(client, sql`SELECT l.id, l.asset_id, l.amount, to_char(l.from_date, 'YYYY-MM-DD') AS from_date, to_char(l.to_date, 'YYYY-MM-DD') AS to_date, l.new_life_months, l.new_salvage, a.group_id, a.code, a.name FROM asset_document_lines l JOIN fixed_assets a ON a.id = l.asset_id WHERE l.document_id = ${documentId} ORDER BY a.id`)).map((l) => ({ id: n(l.id), assetId: n(l.asset_id), amount: n(l.amount), from: l.from_date ? String(l.from_date) : null, to: l.to_date ? String(l.to_date) : null, groupId: n(l.group_id), code: String(l.code), name: String(l.name) }));

/** A later posted document on the same assets: undoing this one would leave it standing on nothing. */
async function assertLast(client: DbClient, doc: Doc, assetIds: number[]) {
  const [later] = await rowsOf(client, sql`SELECT d.number FROM asset_documents d JOIN asset_document_lines l ON l.document_id = d.id WHERE d.org_id = ${doc.orgId} AND d.status = 'posted' AND d.id <> ${doc.id} AND l.asset_id = ANY(${`{${assetIds.join(',') || 0}}`}::int[]) AND (d.doc_date > ${doc.date}::date OR (d.doc_date = ${doc.date}::date AND d.id > ${doc.id})) LIMIT 1`);
  if (later) throw refuse(`فك ترحيل المستند ${String(later.number)} أولًا، فهو بعده على نفس الأصول`, 'CONFLICT');
}

type Line = PostingLine & { costCenter?: string };
const line = (accountId: number, debit: number, credit: number, description: string, costCenter = ''): Line => ({ accountId, accountCode: '', accountName: '', debit: debit.toFixed(4), credit: credit.toFixed(4), description, costCenter });

/** The entry a document writes; checks first that its assets allow it. */
async function entryLines(client: DbClient, doc: Doc): Promise<Line[]> {
  const lines = await linesOf(client, doc.id); if (!lines.length) throw refuse('المستند بدون أصول');
  const accounts = await accountsOf(client, lines.map((l) => l.assetId)); const out: Line[] = []; const text = `${KIND_NAMES[doc.kind]} ${doc.number}`;
  const stand = new Map((await standing(client, doc.orgId, { ids: lines.map((l) => l.assetId) })).map((a) => [a.id, a]));
  for (const l of lines) { const a = stand.get(l.assetId)!; if (a.disposedOn) throw refuse(`الأصل ${a.code} تم التخلص منه في ${a.disposedOn}`); if (doc.date < a.purchaseDate) throw refuse(`تاريخ المستند قبل تاريخ شراء الأصل ${a.code}`); }
  if (doc.kind === 'depreciation') {
    // One pair of lines for each expense, accumulated account and center.
    const sums = new Map<string, { expense: number; accumulated: number; center: string; amount: number }>();
    for (const l of lines) { const a = accounts.get(l.assetId)!; const expense = need(a, 'expense', 'حساب الاستهلاك'); const accumulated = need(a, 'accumulated', 'حساب مجمع الإهلاك'); const key = `${expense}|${accumulated}|${a.expenseCenter}`; const one = sums.get(key) ?? { expense, accumulated, center: a.expenseCenter, amount: 0 }; one.amount += l.amount; sums.set(key, one); }
    for (const one of sums.values()) if (cents(one.amount) > 0) out.push(line(one.expense, cents(one.amount), 0, text, one.center), line(one.accumulated, 0, cents(one.amount), text));
  } else if (doc.kind === 'properties') {
    for (const l of lines) { if (!l.amount) continue; const a = accounts.get(l.assetId)!; if (!doc.counter) throw refuse('حدد الحساب المقابل لتغيير قيمة الأصل'); const asset = need(a, 'asset', 'حساب الأصل'); const about = `${text} - ${l.code} ${l.name}`; out.push(l.amount > 0 ? line(asset, l.amount, 0, about, a.assetCenter) : line(doc.counter, -l.amount, 0, about), l.amount > 0 ? line(doc.counter, 0, l.amount, about) : line(asset, 0, -l.amount, about, a.assetCenter)); }
  } else {
    if (doc.proceeds > 0 && !doc.counter) throw refuse('حدد الحساب الذي يستلم ثمن البيع');
    // A disposal's price is shared among its assets by their book value.
    const parts = lines.map((l) => stand.get(l.assetId)!); const book = parts.reduce((sum, a) => sum + (a.cost - a.accumulated), 0);
    for (const a of parts) {
      if (depreciationOf(a, doc.date)) throw refuse(`رحّل إهلاك الأصل ${a.code} حتى ${doc.date} قبل التخلص منه`);
      const g = accounts.get(a.id)!; const about = `${text} - ${a.code} ${a.name}`; const price = book > 0 ? cents(doc.proceeds * ((a.cost - a.accumulated) / book)) : cents(doc.proceeds / parts.length);
      const result = cents(price - (a.cost - a.accumulated));
      if (a.accumulated > 0) out.push(line(need(g, 'accumulated', 'حساب مجمع الإهلاك'), a.accumulated, 0, about));
      if (price > 0) out.push(line(doc.counter!, price, 0, about));
      if (result < 0) out.push(line(need(g, 'result', 'حساب أرباح وخسائر التخلص'), -result, 0, about, g.assetCenter));
      out.push(line(need(g, 'asset', 'حساب الأصل'), 0, a.cost, about, g.assetCenter));
      if (result > 0) out.push(line(need(g, 'result', 'حساب أرباح وخسائر التخلص'), 0, result, about, g.assetCenter));
      await client.execute(sql`UPDATE asset_document_lines SET amount = ${cents(a.cost - a.accumulated)} WHERE document_id = ${doc.id} AND asset_id = ${a.id}`);
    }
    // What rounding the shares leaves, on the last result line.
    const off = cents(out.reduce((sum, l) => sum + Number(l.debit) - Number(l.credit), 0));
    if (off) { const g = accounts.get(parts.at(-1)!.id)!; out.push(off > 0 ? line(need(g, 'result', 'حساب أرباح وخسائر التخلص'), 0, off, text) : line(need(g, 'result', 'حساب أرباح وخسائر التخلص'), -off, 0, text)); }
  }
  return out.filter((l) => Number(l.debit) > 0 || Number(l.credit) > 0);
}

/** The entry a draft would write, with each account's code and name. */
export async function previewEntry(orgId: number, id: number) {
  return db.transaction(async (tx) => {
    const client = tx as unknown as DbClient; const doc = await lockDocument(client, orgId, id); const lines = await entryLines(client, doc);
    const names = new Map((await rowsOf(client, sql`SELECT id, code, name FROM chart_of_accounts WHERE id = ANY(${`{${lines.map((l) => l.accountId).join(',') || 0}}`}::int[])`)).map((a) => [n(a.id), a]));
    return lines.map((l) => ({ code: String(names.get(n(l.accountId))?.code ?? ''), name: String(names.get(n(l.accountId))?.name ?? ''), debit: Number(l.debit), credit: Number(l.credit), description: l.description, costCenter: l.costCenter ?? '' }));
  });
}

export async function postDocument(user: { id: number; orgId: number }, id: number) {
  return db.transaction(async (tx) => {
    const client = tx as unknown as DbClient; await assertCenter(client);
    const doc = await lockDocument(client, user.orgId, id);
    if (doc.status === 'posted') throw refuse('المستند مرحّل بالفعل', 'CONFLICT');
    await assertOpenDays(client, user.orgId, doc.date);
    const lines = await entryLines(client, doc);
    let entry: { id: number; entryNumber: string } | null = null;
    if (lines.length) {
      await validateAccounts(lines.map((l) => l.accountId), client);
      entry = await insertJournalEntry({ orgId: user.orgId, userId: user.id, date: new Date(`${doc.date}T12:00:00`), description: doc.description || `${KIND_NAMES[doc.kind]} ${doc.number}`, reference: doc.number, sourceDocType: SOURCE, sourceDocId: doc.id, sourceDocNumber: doc.number, lines, tx: client });
      // The entry's lines keep the order they were given in: each takes its center.
      for (const [i, l] of lines.entries()) if (l.costCenter) await client.execute(sql`UPDATE journal_entry_lines SET cost_center = ${l.costCenter} WHERE entry_id = ${entry.id} AND sort_order = ${i}`);
    }
    await client.execute(sql`UPDATE asset_documents SET status = 'posted', posted_at = now(), journal_entry_id = ${entry?.id ?? null} WHERE id = ${doc.id}`);
    if (doc.kind === 'disposal') await client.execute(sql`UPDATE fixed_assets SET status = 'disposed' WHERE id IN (SELECT asset_id FROM asset_document_lines WHERE document_id = ${doc.id})`);
    return { entryNumber: entry?.entryNumber ?? null };
  });
}

export async function unpostDocument(user: { id: number; orgId: number }, id: number, reason = '') {
  return db.transaction(async (tx) => {
    const client = tx as unknown as DbClient; await assertCenter(client);
    const doc = await lockDocument(client, user.orgId, id);
    if (doc.status !== 'posted') throw refuse('المستند غير مرحّل', 'CONFLICT');
    await assertOpenDays(client, user.orgId, doc.date);
    await assertLast(client, doc, (await linesOf(client, doc.id)).map((l) => l.assetId));
    const deleted = doc.entry ? await rowsOf(client, sql`DELETE FROM journal_entries WHERE id = ${doc.entry} AND org_id = ${user.orgId} RETURNING id, entry_number, journal_id`) : [];
    await client.execute(sql`UPDATE asset_documents SET status = 'draft', posted_at = NULL, journal_entry_id = NULL WHERE id = ${doc.id}`);
    if (doc.kind === 'disposal') await client.execute(sql`UPDATE fixed_assets SET status = 'active' WHERE id IN (SELECT asset_id FROM asset_document_lines WHERE document_id = ${doc.id})`);
    await client.execute(sql`INSERT INTO unpost_audit (org_id, posting_batch_id, source_document_type, source_document_id, source_document_number, user_id, reason, deleted_documents)
      VALUES (${user.orgId}, ${randomUUID()}, ${SOURCE}, ${doc.id}, ${doc.number}, ${user.id}, ${reason || null}, ${JSON.stringify(deleted.map((e) => ({ documentType: 'journal_entry', documentId: n(e.id), documentNumber: String(e.entry_number), journalId: e.journal_id ?? null })))}::jsonb)`);
    return { success: true };
  });
}

/**
 * An entry or a voucher that names a fixed asset's own account (its cost, or its accumulated
 * depreciation) is part of what the asset's documents were worked out from: once the asset has a
 * depreciation, properties or disposal document, the entry cannot be changed, deleted or unposted
 * until those documents are taken away.
 */
export async function assertAssetsFree(client: DbClient, orgId: number, source: { table: 'entry' | 'receipt' | 'payment'; id: number }) {
  const accounts = source.table === 'entry'
    ? sql`SELECT account_id FROM journal_entry_lines WHERE entry_id = ${source.id} UNION SELECT account_id FROM pending_account_movements WHERE org_id = ${orgId} AND source_doc_type = 'journal_entry' AND source_doc_id = ${source.id}`
    : sql`SELECT unnest(ARRAY[account_id, contra_account_id]) FROM ${sql.raw(source.table === 'receipt' ? 'receipt_vouchers' : 'payment_vouchers')} WHERE id = ${source.id} AND org_id = ${orgId}`;
  const held = await rowsOf(client, sql`SELECT a.code, a.name, string_agg(DISTINCT d.number, '، ' ORDER BY d.number) AS documents
    FROM fixed_assets a JOIN asset_document_lines l ON l.asset_id = a.id JOIN asset_documents d ON d.id = l.document_id
    WHERE a.org_id = ${orgId} AND (a.asset_account_id IN (${accounts}) OR a.accumulated_account_id IN (${accounts}))
      AND NOT EXISTS (SELECT 1 FROM asset_groups g WHERE g.org_id = a.org_id AND (g.asset_account_id IN (a.asset_account_id, a.accumulated_account_id) OR g.accumulated_account_id IN (a.asset_account_id, a.accumulated_account_id)))
    GROUP BY a.id, a.code, a.name ORDER BY a.code`);
  if (held.length) throw refuse(`على هذا المستند حساب الأصل ${held.map((a) => `${String(a.code)} ${String(a.name)}`).join('، ')}، وللأصل مستندات: ${held.map((a) => String(a.documents)).join('، ')}. لا يتغير ولا يُحذف ولا يُفك ترحيله قبل حذف مستندات الأصل`, 'CONFLICT');
}
