/**
 * The categories kept for each type of book («تصنيف الدفتر»): added, renamed
 * and removed here, so a book chooses one rather than spelling it anew. Until
 * a type's list is first changed it is the suggested one. Renaming a category
 * renames it on its books; one a book is on is not removed.
 */
import { TRPCError } from '@trpc/server';
import { and, eq, sql } from 'drizzle-orm';
import { documentJournals } from '../schema.js';
import { rowsOf } from './postingPipeline.js';
import type { DbClient } from './PostingEngine.js';
import { SUGGESTED_CATEGORIES, categoryOf, systemBookIds } from '../../../client-app/src/shared/lib/bookCategories.js';

type Lists = Record<string, string[]>;

async function storedLists(client: DbClient, orgId: number): Promise<Lists> {
  const [row] = rowsOf(await client.execute(sql`SELECT book_categories FROM posting_settings WHERE org_id = ${orgId}`));
  const value = row?.book_categories;
  return value && typeof value === 'object' ? value as Lists : {};
}

/** Each type's list: kept, or suggested; with any category a book is on that it lacks. */
export async function bookCategories(client: DbClient, orgId: number): Promise<Lists> {
  const [stored, books] = await Promise.all([storedLists(client, orgId), orgBooks(client, orgId)]);
  const lists: Lists = {};
  for (const type of new Set([...Object.keys(SUGGESTED_CATEGORIES), ...Object.keys(stored), ...books.map((book) => book.docType)])) {
    const used = books.filter((book) => book.docType === type).map((book) => book.category).filter(Boolean);
    lists[type] = [...new Set([...(stored[type] ?? SUGGESTED_CATEGORIES[type] ?? []), ...used])];
  }
  return lists;
}

async function orgBooks(client: DbClient, orgId: number) {
  const books = await client.query.documentJournals.findMany({ where: eq(documentJournals.orgId, orgId) });
  const system = systemBookIds(books);
  return books.map((book) => ({ ...book, category: categoryOf(book, system.has(book.id)) }));
}

async function keep(client: DbClient, orgId: number, docType: string, list: string[]) {
  await client.execute(sql`
    INSERT INTO posting_settings (org_id, book_categories) VALUES (${orgId}, jsonb_build_object(${docType}::text, ${JSON.stringify(list)}::jsonb))
    ON CONFLICT (org_id) DO UPDATE SET book_categories = posting_settings.book_categories || jsonb_build_object(${docType}::text, ${JSON.stringify(list)}::jsonb), updated_at = now()
  `);
}

const clean = (name: string) => name.replace(/\s+/g, ' ').trim();
const fail = (message: string) => { throw new TRPCError({ code: 'BAD_REQUEST', message }); };

export async function addBookCategory(client: DbClient, orgId: number, docType: string, name: string) {
  const category = clean(name);
  if (!category) fail('اكتب اسم التصنيف');
  const list = (await bookCategories(client, orgId))[docType] ?? [];
  if (list.includes(category)) fail(`التصنيف «${category}» موجود بالفعل`);
  await keep(client, orgId, docType, [...list, category]);
}

/** The new name goes to the list and to every book of the type on the old one. */
export async function renameBookCategory(client: DbClient, orgId: number, docType: string, from: string, to: string) {
  const category = clean(to);
  if (!category) fail('اكتب اسم التصنيف');
  const list = (await bookCategories(client, orgId))[docType] ?? [];
  if (!list.includes(from)) fail(`التصنيف «${from}» غير موجود`);
  if (category === from) return;
  if (list.includes(category)) fail(`التصنيف «${category}» موجود بالفعل`);
  await keep(client, orgId, docType, list.map((name) => name === from ? category : name));
  for (const book of (await orgBooks(client, orgId)).filter((book) => book.docType === docType && book.category === from)) {
    await client.update(documentJournals)
      .set({ optionsConfig: { ...(book.optionsConfig as object | null ?? {}), category }, updatedAt: new Date() })
      .where(and(eq(documentJournals.id, book.id), eq(documentJournals.orgId, orgId)));
  }
}

export async function removeBookCategory(client: DbClient, orgId: number, docType: string, name: string) {
  const books = (await orgBooks(client, orgId)).filter((book) => book.docType === docType && book.category === name);
  if (books.length) fail(`لا يمكن حذف التصنيف «${name}» لأن عليه ${books.length === 1 ? 'دفترًا' : `${books.length} دفاتر`}: ${books.map((book) => book.name).join('، ')}. غيّر تصنيفها أولًا`);
  const list = (await bookCategories(client, orgId))[docType] ?? [];
  await keep(client, orgId, docType, list.filter((category) => category !== name));
}
