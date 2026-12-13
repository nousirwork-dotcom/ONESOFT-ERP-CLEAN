import { TRPCError } from '@trpc/server';
import { sql } from 'drizzle-orm';
import type { DbClient } from './PostingEngine.js';
import { assertBook, type PermissionUser } from '../lib/permissions.js';

/**
 * Customers' and suppliers' books (migration 0167). A new customer or supplier
 * is added from a book: its code is the book's next number, and its own account
 * opens under the book's gathering account («حساب الأستاذ»).
 */

export type PartyKind = 'customer' | 'supplier';
const BOOK_TYPE: Record<PartyKind, string> = { customer: 'customers_journal', supplier: 'suppliers_journal' };
const LABEL: Record<PartyKind, string> = { customer: 'العملاء', supplier: 'الموردين' };

type Row = Record<string, unknown>;
const rows = async (client: DbClient, query: ReturnType<typeof sql>) => ((await client.execute(query)) as unknown as { rows: Row[] }).rows;
const refuse = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });

export type PartyBook = { id: number; name: string; parentAccountId: number | null };

/**
 * The book a new party is added from: the one chosen; else its document's
 * branch's (a customer added from an invoice); else the only one usable here.
 * None (no such books at all): the party is added as before, without one.
 * A book is used only from its site's database, and only by whom it is given to.
 */
export async function partyBook(client: DbClient, user: PermissionUser, kind: PartyKind, journalId?: number | null, warehouseId?: number | null): Promise<PartyBook | null> {
  const books = await rows(client, sql`
    SELECT j.id, j.name, j.warehouse_id, j.party_parent_account_id,
           onesoft_journal_site(j.id) AS site, onesoft_self_site() AS self, n.role,
           EXISTS (SELECT 1 FROM sync_sites s WHERE s.id = onesoft_journal_site(j.id) AND s.node_id IS NOT NULL) AS registered
    FROM document_journals j, sync_node n
    WHERE j.org_id = ${user.orgId} AND j.doc_type = ${BOOK_TYPE[kind]} AND j.is_active AND n.id = 1
    ORDER BY j.sort_order, j.id`);
  const here = (book: Row) => book.role === 'branch' ? Number(book.site) === Number(book.self)
    : book.role === 'center' ? Number(book.site) === 0 || book.registered !== true : true;
  let chosen: Row | undefined;
  if (journalId) {
    chosen = books.find((book) => Number(book.id) === journalId);
    if (!chosen) throw refuse(`دفتر ${LABEL[kind]} غير موجود`);
    if (!here(chosen)) throw refuse(`دفتر «${String(chosen.name)}» تابع لموقع آخر: يُضاف منه من سيرفر موقعه فقط`);
  } else {
    const usable = books.filter(here);
    chosen = (warehouseId ? usable.find((book) => Number(book.warehouse_id) === warehouseId) : undefined) ?? (usable.length === 1 ? usable[0] : undefined);
    if (!chosen && usable.length > 1) throw refuse(`اختر دفتر ${LABEL[kind]}`);
  }
  if (!chosen) return null;
  await assertBook(user, Number(chosen.id));
  return { id: Number(chosen.id), name: String(chosen.name), parentAccountId: chosen.party_parent_account_id ? Number(chosen.party_parent_account_id) : null };
}

/** The book needs its gathering account before a party is added from it. */
export function assertPartyParent(kind: PartyKind, book: PartyBook) {
  if (!book.parentAccountId) throw refuse(`حدد الحساب التجميعي في «الروابط المحاسبية» لدفتر ${LABEL[kind]} «${book.name}»`);
}

/**
 * Takes the book's next number: one statement both locks the book and
 * advances its counter, so two sessions never get the same number.
 */
export async function takeBookNumber(client: DbClient, orgId: number, journalId: number): Promise<string> {
  const [journal] = await rows(client, sql`
    UPDATE document_journals SET
      current_seq = LEAST(CASE WHEN current_seq = 0 THEN first_number ELSE GREATEST(current_seq + increment, first_number) END, last_number),
      updated_at = now()
    WHERE id = ${journalId} AND org_id = ${orgId} AND is_active
    RETURNING current_seq, first_number, number_prefix, num_digits, include_year`);
  if (!journal) throw new Error('الدفتر غير موجود أو غير فعال');
  const seq = Number(journal.current_seq ?? journal.first_number ?? 1);
  const prefix = String(journal.number_prefix ?? 'INV');
  const part = String(seq).padStart(Number(journal.num_digits ?? 6), '0');
  return journal.include_year === true ? `${prefix}${new Date().getFullYear()}-${part}` : `${prefix}${part}`;
}
