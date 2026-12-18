/**
 * A new branch's books, from a branch that has them: one for each of that branch's books, its branch number in the
 * code, prefix and name changed to the new one's (inv.04. → inv.05., SJ4 → SJ5), numbering from 1, the rest of its
 * settings copied. Proposed first (the add-branch screen shows them to change), then saved with the branch.
 */
import { and, eq } from 'drizzle-orm';
import { documentJournals, warehouses } from '../schema.js';
import type { DbClient } from '../services/PostingEngine.js';

/** The branch number in a code: its last digits ("004" → 4, "B12" → 12). */
const numberOf = (code: string | null | undefined) => { const m = /(\d+)(?!.*\d)/.exec(code ?? ''); return m ? Number(m[1]) : null; };

/** The last run of digits worth `from` becomes `to`, as wide as it was ("04" → "05", "4" → "5"); null if there is none. */
function renumber(text: string | null | undefined, from: number, to: number): string | null {
  if (!text) return null;
  const re = /\d+/g; let last: RegExpExecArray | null = null; let m: RegExpExecArray | null;
  while ((m = re.exec(text))) if (Number(m[0]) === from) last = m;
  if (!last) return null;
  return text.slice(0, last.index) + String(to).padStart(last[0].length, '0') + text.slice(last.index + last[0].length);
}

export type ProposedBook = {
  sourceId: number; docType: string; name: string; code: string; prefix: string; firstNumber: number; numDigits: number;
  /** Prefix or code already used by another book of the same kind. */
  taken: boolean;
  /** The branch number was not found in the source's prefix: it needs a look. */
  unchanged: boolean;
  /** It carries a cash or bank account, which usually differs between branches. */
  cash: boolean;
};

export async function proposeBranchBooks(client: DbClient, orgId: number, fromWarehouseId: number, newCode: string, newName: string): Promise<ProposedBook[]> {
  const source = (await (client as any).query.warehouses.findFirst({ where: and(eq(warehouses.id, fromWarehouseId), eq(warehouses.orgId, orgId)) })) as typeof warehouses.$inferSelect | undefined;
  if (!source) throw new Error('الفرع المنسوخ منه غير موجود');
  const from = numberOf(source.code), to = numberOf(newCode);
  const books = (await (client as any).select().from(documentJournals)
    .where(and(eq(documentJournals.orgId, orgId), eq(documentJournals.warehouseId, fromWarehouseId), eq(documentJournals.isActive, true)))
    .orderBy(documentJournals.docType, documentJournals.sortOrder, documentJournals.id)) as Array<typeof documentJournals.$inferSelect>;
  const all = (await (client as any).select({ id: documentJournals.id, docType: documentJournals.docType, code: documentJournals.code, prefix: documentJournals.numberPrefix })
    .from(documentJournals).where(eq(documentJournals.orgId, orgId))) as Array<{ id: number; docType: string; code: string | null; prefix: string | null }>;
  const swap = (text: string | null | undefined) => (from != null && to != null ? renumber(text, from, to) : null);
  const proposed = books.map((b) => {
    const prefix = swap(b.numberPrefix);
    const code = swap(b.code);
    let name = swap(b.name) ?? b.name;
    if (source.name && name.includes(source.name.trim())) name = name.replace(source.name.trim(), newName.trim() || source.name);
    return {
      sourceId: b.id, docType: b.docType, name, code: code ?? b.code ?? '', prefix: prefix ?? b.numberPrefix ?? '',
      firstNumber: 1, numDigits: b.numDigits ?? 6, unchanged: prefix == null, taken: false,
      cash: !!(b.cashAccountId || (b as any).bankAccountId),
    };
  });
  for (const p of proposed) p.taken = clash(p, proposed, all);
  return proposed;
}

/** Another book of the same kind with this prefix (or code), whether saved already or proposed beside it. */
function clash(p: { sourceId: number; docType: string; prefix: string; code: string }, proposed: Array<{ sourceId: number; docType: string; prefix: string; code: string }>,
  all: Array<{ docType: string; code: string | null; prefix: string | null }>) {
  const same = (a?: string | null, b?: string | null) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
  return all.some((b) => b.docType === p.docType && (same(b.prefix, p.prefix) || same(b.code, p.code)))
    || proposed.some((o) => o.sourceId !== p.sourceId && o.docType === p.docType && (same(o.prefix, p.prefix) || same(o.code, p.code)));
}

export type ChosenBook = { sourceId: number; name: string; code: string; prefix: string; firstNumber: number; numDigits: number };

/** Saves the chosen books for the new branch, inside the transaction that saves the branch: all or none. */
export async function createBranchBooks(tx: DbClient, orgId: number, fromWarehouseId: number, warehouseId: number, chosen: ChosenBook[]) {
  if (chosen.length === 0) return [];
  const sources = (await (tx as any).select().from(documentJournals)
    .where(and(eq(documentJournals.orgId, orgId), eq(documentJournals.warehouseId, fromWarehouseId)))) as Array<typeof documentJournals.$inferSelect>;
  const all = (await (tx as any).select({ docType: documentJournals.docType, code: documentJournals.code, prefix: documentJournals.numberPrefix })
    .from(documentJournals).where(eq(documentJournals.orgId, orgId))) as Array<{ docType: string; code: string | null; prefix: string | null }>;
  const made: number[] = [];
  const planned = chosen.map((c) => ({ ...c, docType: sources.find((s) => s.id === c.sourceId)?.docType ?? '' }));
  for (const c of planned) {
    const source = sources.find((s) => s.id === c.sourceId);
    if (!source) throw new Error('أحد دفاتر الفرع المنسوخ منه لم يعد موجودًا؛ أعد فتح الشاشة');
    if (!c.name.trim() || !c.prefix.trim()) throw new Error(`دفتر «${source.name}»: الاسم والبادئة مطلوبان`);
    if (clash({ ...c, docType: source.docType }, planned, all)) throw new Error(`البادئة ${c.prefix} أو الكود ${c.code} مستخدم في دفتر آخر من نفس النوع`);
    const { id: _id, createdAt: _c, updatedAt: _u, ...copy } = source;
    const [row] = await (tx as any).insert(documentJournals).values({
      ...copy,
      warehouseId, name: c.name.trim(), code: c.code.trim() || null, numberPrefix: c.prefix.trim(),
      firstNumber: Math.max(1, Math.floor(c.firstNumber || 1)), numDigits: Math.min(12, Math.max(1, Math.floor(c.numDigits || 6))),
      currentSeq: 0, draftCurrentSeq: 0,
      // Machine- and site-specific: the new branch's own, set on its own screens.
      zatcaPosUnitId: null, siteId: null,
      foundationKey: null, includeInFoundation: false, recordPolicy: 'flexible',
    }).returning({ id: documentJournals.id });
    made.push(row.id);
  }
  return made;
}
