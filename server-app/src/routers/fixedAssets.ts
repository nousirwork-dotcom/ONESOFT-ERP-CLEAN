import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import type { DbClient } from '../services/PostingEngine.js';
import {
  cents, depreciationOf, KIND_NAMES, lockDocument, nextNumber, postDocument, refuse, rowsOf, standing, unpostDocument, type Kind,
} from '../services/fixedAssets.js';

/** Fixed assets: groups, the asset file, opening balances, documents and their reports. */
const id = z.number().int().positive();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'التاريخ غير صحيح');
const money = z.number().min(0).max(1e13);
const account = id.nullable();
const n = (value: unknown) => Number(value ?? 0);
const text = (max: number) => z.string().trim().max(max).default('');

const groupInput = z.object({
  id: id.optional(), code: z.string().trim().min(1, 'أدخل رمز المجموعة').max(20), name: z.string().trim().min(1, 'أدخل اسم المجموعة').max(150),
  lifeMonths: z.number().int().min(1, 'العمر من شهر إلى 100 سنة').max(1200, 'العمر من شهر إلى 100 سنة'), salvagePercent: z.number().min(0).max(99.99),
  assetAccountId: account, accumulatedAccountId: account, expenseAccountId: account, resultAccountId: account, isActive: z.boolean().default(true),
});
const assetInput = z.object({
  id: id.optional(), code: text(30), name: z.string().trim().min(1, 'أدخل اسم الأصل').max(200), groupId: id, warehouseId: id.nullable(),
  costCenter: text(100), serialNo: text(100), location: text(150), custodian: text(150), supplier: text(200), purchaseRef: text(100),
  purchaseDate: day, startDate: day, cost: money, salvage: money, lifeMonths: z.number().int().min(1).max(1200), notes: text(1000),
});
const documentInput = z.object({
  id: id.optional(), kind: z.enum(['properties', 'depreciation', 'disposal']), date: day, warehouseId: id.nullable().default(null), description: text(500),
  counterAccountId: account.default(null), proceeds: money.default(0),
  lines: z.array(z.object({ assetId: id, amount: z.number().min(-1e13).max(1e13).default(0), newLifeMonths: z.number().int().min(1).max(1200).nullable().default(null), newSalvage: money.nullable().default(null), note: text(300) })).min(1, 'أضف أصلًا واحدًا على الأقل').max(5000),
});

async function own(client: DbClient, orgId: number, table: 'asset_groups' | 'fixed_assets' | 'warehouses' | 'chart_of_accounts', ids: Array<number | null | undefined>) {
  const asked = [...new Set(ids.filter((one): one is number => !!one))]; if (!asked.length) return;
  const rows = await rowsOf(client, sql`SELECT id FROM ${sql.identifier(table)} WHERE org_id = ${orgId} AND id = ANY(${`{${asked.join(',')}}`}::int[])`);
  if (rows.length !== asked.length) throw refuse('بيانات غير موجودة، حدّث الصفحة', 'NOT_FOUND');
}
/** Posted documents of an asset fix what its file can still change. */
const postedOn = async (client: DbClient, assetId: number) => n((await rowsOf(client, sql`SELECT count(*) AS c FROM asset_document_lines l JOIN asset_documents d ON d.id = l.document_id WHERE l.asset_id = ${assetId} AND d.status = 'posted'`))[0].c);

/** Depreciation lines for `assetIds` up to `to`, after what any other document already took. */
async function dueLines(client: DbClient, orgId: number, to: string, assetIds?: number[], except?: number) {
  return (await standing(client, orgId, { ids: assetIds, withDrafts: true, except })).flatMap((a) => { const due = depreciationOf(a, to); return due ? [{ asset: a, ...due }] : []; });
}

async function writeDocument(client: DbClient, user: { id: number; orgId: number }, input: z.infer<typeof documentInput> & { lines: Array<{ assetId: number; amount: number; from?: string; to?: string; newLifeMonths: number | null; newSalvage: number | null; note: string }> }) {
  let docId = input.id;
  if (docId) {
    const doc = await lockDocument(client, user.orgId, docId);
    if (doc.status !== 'draft') throw refuse('المستند مرحّل. فك الترحيل قبل التعديل', 'CONFLICT');
    if (doc.kind !== input.kind) throw refuse('لا يمكن تغيير نوع المستند');
    await client.execute(sql`UPDATE asset_documents SET doc_date = ${input.date}::date, warehouse_id = ${input.warehouseId}, description = ${input.description}, counter_account_id = ${input.counterAccountId}, proceeds = ${input.proceeds} WHERE id = ${docId}`);
    await client.execute(sql`DELETE FROM asset_document_lines WHERE document_id = ${docId}`);
  } else {
    const number = await nextNumber(client, user.orgId, input.kind);
    const [made] = await rowsOf(client, sql`INSERT INTO asset_documents (org_id, number, kind, doc_date, warehouse_id, description, counter_account_id, proceeds, user_id) VALUES (${user.orgId}, ${number}, ${input.kind}, ${input.date}::date, ${input.warehouseId}, ${input.description}, ${input.counterAccountId}, ${input.proceeds}, ${user.id}) RETURNING id`);
    docId = n(made.id);
  }
  for (const l of input.lines) await client.execute(sql`INSERT INTO asset_document_lines (document_id, org_id, asset_id, amount, from_date, to_date, new_life_months, new_salvage, note) VALUES (${docId}, ${user.orgId}, ${l.assetId}, ${cents(l.amount)}, ${l.from ?? null}::date, ${l.to ?? null}::date, ${l.newLifeMonths}, ${l.newSalvage}, ${l.note})`);
  return docId;
}

export const fixedAssetsRouter = router({
  // ── Groups ──
  groups: protectedProcedure.query(async ({ ctx }) => (await rowsOf(db, sql`SELECT g.*, (SELECT count(*) FROM fixed_assets a WHERE a.group_id = g.id) AS assets FROM asset_groups g WHERE g.org_id = ${ctx.user.orgId} ORDER BY g.code`)).map((g) => ({
    id: n(g.id), code: String(g.code), name: String(g.name), lifeMonths: n(g.life_months), salvagePercent: n(g.salvage_percent), assetAccountId: g.asset_account_id ? n(g.asset_account_id) : null,
    accumulatedAccountId: g.accumulated_account_id ? n(g.accumulated_account_id) : null, expenseAccountId: g.expense_account_id ? n(g.expense_account_id) : null, resultAccountId: g.result_account_id ? n(g.result_account_id) : null,
    isActive: g.is_active === true, assets: n(g.assets),
  }))),
  saveGroup: protectedProcedure.input(groupInput).mutation(async ({ ctx, input }) => {
    const { orgId } = ctx.user; await own(db, orgId, 'chart_of_accounts', [input.assetAccountId, input.accumulatedAccountId, input.expenseAccountId, input.resultAccountId]);
    const [same] = await rowsOf(db, sql`SELECT id FROM asset_groups WHERE org_id = ${orgId} AND code = ${input.code} AND id <> ${input.id ?? 0}`); if (same) throw refuse('رمز المجموعة مستخدم', 'CONFLICT');
    const values = sql`${input.code}, ${input.name}, ${input.lifeMonths}, ${input.salvagePercent}, ${input.assetAccountId}, ${input.accumulatedAccountId}, ${input.expenseAccountId}, ${input.resultAccountId}, ${input.isActive}`;
    if (input.id) { await own(db, orgId, 'asset_groups', [input.id]); await db.execute(sql`UPDATE asset_groups SET (code, name, life_months, salvage_percent, asset_account_id, accumulated_account_id, expense_account_id, result_account_id, is_active) = (${values}) WHERE id = ${input.id}`); return { id: input.id }; }
    const [made] = await rowsOf(db, sql`INSERT INTO asset_groups (org_id, code, name, life_months, salvage_percent, asset_account_id, accumulated_account_id, expense_account_id, result_account_id, is_active) VALUES (${orgId}, ${values}) RETURNING id`);
    return { id: n(made.id) };
  }),
  removeGroup: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    const [used] = await rowsOf(db, sql`SELECT 1 FROM fixed_assets WHERE group_id = ${input.id} LIMIT 1`); if (used) throw refuse('في المجموعة أصول. انقلها أو أوقف المجموعة بدل حذفها', 'CONFLICT');
    await db.execute(sql`DELETE FROM asset_groups WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`); return { success: true };
  }),

  // ── The asset file ──
  /** Every asset as it stands on `asOf` (today when left out). */
  list: protectedProcedure.input(z.object({ asOf: day.optional() }).default({})).query(async ({ ctx, input }) => {
    const stand = await standing(db, ctx.user.orgId, { asOf: input.asOf });
    const extra = new Map((await rowsOf(db, sql`SELECT a.id, a.serial_no, a.location, a.custodian, a.cost_center, g.name AS group_name, w.name AS warehouse FROM fixed_assets a JOIN asset_groups g ON g.id = a.group_id LEFT JOIN warehouses w ON w.id = a.warehouse_id WHERE a.org_id = ${ctx.user.orgId}`)).map((r) => [n(r.id), r]));
    return stand.filter((a) => !input.asOf || a.purchaseDate <= input.asOf).map((a) => { const r = extra.get(a.id)!; return { ...a, groupName: String(r.group_name), warehouse: String(r.warehouse ?? ''), serialNo: String(r.serial_no), location: String(r.location), custodian: String(r.custodian), costCenter: String(r.cost_center) }; });
  }),
  get: protectedProcedure.input(z.object({ id })).query(async ({ ctx, input }) => {
    const [a] = await rowsOf(db, sql`SELECT *, to_char(purchase_date, 'YYYY-MM-DD') AS purchase_day, to_char(start_date, 'YYYY-MM-DD') AS start_day, to_char(opening_date, 'YYYY-MM-DD') AS opening_day FROM fixed_assets WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`);
    if (!a) throw refuse('الأصل غير موجود', 'NOT_FOUND');
    const [now] = await standing(db, ctx.user.orgId, { ids: [input.id] });
    const history = (await rowsOf(db, sql`SELECT d.id, d.number, d.kind, d.status, to_char(d.doc_date, 'YYYY-MM-DD') AS day, l.amount, to_char(l.from_date, 'YYYY-MM-DD') AS from_day, to_char(l.to_date, 'YYYY-MM-DD') AS to_day, l.new_life_months, l.new_salvage FROM asset_document_lines l JOIN asset_documents d ON d.id = l.document_id WHERE l.asset_id = ${input.id} ORDER BY d.doc_date, d.id`)).map((h) => ({ id: n(h.id), number: String(h.number), kind: h.kind as Kind, posted: h.status === 'posted', date: String(h.day), amount: n(h.amount), from: h.from_day ? String(h.from_day) : null, to: h.to_day ? String(h.to_day) : null, newLifeMonths: h.new_life_months ? n(h.new_life_months) : null, newSalvage: h.new_salvage === null ? null : n(h.new_salvage) }));
    return {
      id: n(a.id), code: String(a.code), name: String(a.name), groupId: n(a.group_id), warehouseId: a.warehouse_id ? n(a.warehouse_id) : null, costCenter: String(a.cost_center), serialNo: String(a.serial_no), location: String(a.location), custodian: String(a.custodian), supplier: String(a.supplier), purchaseRef: String(a.purchase_ref),
      purchaseDate: String(a.purchase_day), startDate: String(a.start_day), cost: n(a.cost), salvage: n(a.salvage), lifeMonths: n(a.life_months), notes: String(a.notes), openingAccumulated: n(a.opening_accumulated), openingDate: a.opening_day ? String(a.opening_day) : null,
      locked: await postedOn(db, input.id) > 0, standing: now, history,
    };
  }),
  saveAsset: protectedProcedure.input(assetInput).mutation(({ ctx, input }) => db.transaction(async (tx) => {
    const client = tx as unknown as DbClient; const { orgId } = ctx.user;
    await own(client, orgId, 'asset_groups', [input.groupId]); await own(client, orgId, 'warehouses', [input.warehouseId]);
    if (input.startDate < input.purchaseDate) throw refuse('تاريخ بدء الإهلاك يجب ألا يسبق تاريخ الشراء');
    if (input.salvage > input.cost) throw refuse('قيمة الخردة أكبر من تكلفة الأصل');
    await client.execute(sql`SELECT pg_advisory_xact_lock(7141, ${orgId})`);
    let code = input.code;
    if (!code) { const [row] = await rowsOf(client, sql`SELECT COALESCE(max(substring(code FROM '^FA-([0-9]{1,9})$')::bigint), 0) + 1 AS next FROM fixed_assets WHERE org_id = ${orgId}`); code = `FA-${String(n(row.next)).padStart(5, '0')}`; }
    const [same] = await rowsOf(client, sql`SELECT id FROM fixed_assets WHERE org_id = ${orgId} AND code = ${code} AND id <> ${input.id ?? 0}`); if (same) throw refuse('رمز الأصل مستخدم', 'CONFLICT');
    const info = sql`${code}, ${input.name}, ${input.warehouseId}, ${input.costCenter}, ${input.serialNo}, ${input.location}, ${input.custodian}, ${input.supplier}, ${input.purchaseRef}, ${input.notes}`;
    if (input.id) {
      const [was] = await rowsOf(client, sql`SELECT group_id, cost, salvage, life_months, to_char(purchase_date, 'YYYY-MM-DD') AS purchase_day, to_char(start_date, 'YYYY-MM-DD') AS start_day FROM fixed_assets WHERE id = ${input.id} AND org_id = ${orgId} FOR UPDATE`);
      if (!was) throw refuse('الأصل غير موجود', 'NOT_FOUND');
      const valueChanged = n(was.group_id) !== input.groupId || n(was.cost) !== input.cost || n(was.salvage) !== input.salvage || n(was.life_months) !== input.lifeMonths || String(was.purchase_day) !== input.purchaseDate || String(was.start_day) !== input.startDate;
      if (valueChanged && await postedOn(client, input.id)) throw refuse('للأصل مستندات مرحّلة: غيّر التكلفة أو العمر أو الخردة بمستند خصائص أصل ثابت', 'CONFLICT');
      await client.execute(sql`UPDATE fixed_assets SET (code, name, warehouse_id, cost_center, serial_no, location, custodian, supplier, purchase_ref, notes, group_id, purchase_date, start_date, cost, salvage, life_months) = (${info}, ${input.groupId}, ${input.purchaseDate}::date, ${input.startDate}::date, ${input.cost}, ${input.salvage}, ${input.lifeMonths}) WHERE id = ${input.id}`);
      return { id: input.id, code };
    }
    const [made] = await rowsOf(client, sql`INSERT INTO fixed_assets (code, name, warehouse_id, cost_center, serial_no, location, custodian, supplier, purchase_ref, notes, org_id, group_id, purchase_date, start_date, cost, salvage, life_months) VALUES (${info}, ${orgId}, ${input.groupId}, ${input.purchaseDate}::date, ${input.startDate}::date, ${input.cost}, ${input.salvage}, ${input.lifeMonths}) RETURNING id`);
    return { id: n(made.id), code };
  })),
  removeAsset: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    const [used] = await rowsOf(db, sql`SELECT d.number FROM asset_document_lines l JOIN asset_documents d ON d.id = l.document_id WHERE l.asset_id = ${input.id} LIMIT 1`);
    if (used) throw refuse(`الأصل في المستند ${String(used.number)}. احذفه من المستند أولًا`, 'CONFLICT');
    await db.execute(sql`DELETE FROM fixed_assets WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`); return { success: true };
  }),

  /** Depreciation from before the program, up to `date`. Only for assets nothing was posted on yet. */
  saveOpening: protectedProcedure.input(z.object({ date: day, rows: z.array(z.object({ assetId: id, accumulated: money })).min(1).max(5000) })).mutation(({ ctx, input }) => db.transaction(async (tx) => {
    const client = tx as unknown as DbClient; await own(client, ctx.user.orgId, 'fixed_assets', input.rows.map((r) => r.assetId));
    const stand = new Map((await standing(client, ctx.user.orgId, { ids: input.rows.map((r) => r.assetId), withDrafts: true })).map((a) => [a.id, a]));
    for (const row of input.rows) {
      const a = stand.get(row.assetId)!;
      const [doc] = await rowsOf(client, sql`SELECT d.number FROM asset_document_lines l JOIN asset_documents d ON d.id = l.document_id WHERE l.asset_id = ${a.id} AND d.kind = 'depreciation' LIMIT 1`);
      if (doc) throw refuse(`للأصل ${a.code} مستند إهلاك (${String(doc.number)})، فرصيده الافتتاحي ثابت`, 'CONFLICT');
      if (row.accumulated > a.cost - a.salvage + 0.005) throw refuse(`المجمع الافتتاحي للأصل ${a.code} أكبر من قيمته القابلة للإهلاك`);
      if (input.date < a.startDate && row.accumulated > 0) throw refuse(`تاريخ الأرصدة قبل بدء إهلاك الأصل ${a.code}`);
      await client.execute(sql`UPDATE fixed_assets SET opening_accumulated = ${row.accumulated}, opening_date = ${row.accumulated > 0 ? input.date : null}::date WHERE id = ${a.id}`);
    }
    return { success: true };
  })),

  // ── Documents ──
  documents: protectedProcedure.input(z.object({ kind: z.enum(['properties', 'depreciation', 'disposal']).optional(), from: day.optional(), to: day.optional() }).default({})).query(async ({ ctx, input }) => (await rowsOf(db, sql`
    SELECT d.id, d.number, d.kind, d.status, to_char(d.doc_date, 'YYYY-MM-DD') AS day, d.description, d.proceeds, w.name AS warehouse, u.name AS user_name, e.entry_number,
      (SELECT count(*) FROM asset_document_lines l WHERE l.document_id = d.id) AS assets, (SELECT COALESCE(sum(l.amount), 0) FROM asset_document_lines l WHERE l.document_id = d.id) AS total
    FROM asset_documents d LEFT JOIN warehouses w ON w.id = d.warehouse_id LEFT JOIN users u ON u.id = d.user_id LEFT JOIN journal_entries e ON e.id = d.journal_entry_id
    WHERE d.org_id = ${ctx.user.orgId} ${input.kind ? sql`AND d.kind = ${input.kind}` : sql``} ${input.from ? sql`AND d.doc_date >= ${input.from}::date` : sql``} ${input.to ? sql`AND d.doc_date <= ${input.to}::date` : sql``}
    ORDER BY d.doc_date DESC, d.id DESC LIMIT 2000`)).map((d) => ({ id: n(d.id), number: String(d.number), kind: d.kind as Kind, kindName: KIND_NAMES[d.kind as Kind], posted: d.status === 'posted', date: String(d.day), description: String(d.description), proceeds: n(d.proceeds), warehouse: String(d.warehouse ?? ''), user: String(d.user_name ?? ''), entryNumber: d.entry_number ? String(d.entry_number) : null, assets: n(d.assets), total: n(d.total) }))),
  document: protectedProcedure.input(z.object({ id })).query(async ({ ctx, input }) => {
    const [d] = await rowsOf(db, sql`SELECT d.*, to_char(d.doc_date, 'YYYY-MM-DD') AS day, e.entry_number FROM asset_documents d LEFT JOIN journal_entries e ON e.id = d.journal_entry_id WHERE d.id = ${input.id} AND d.org_id = ${ctx.user.orgId}`);
    if (!d) throw refuse('المستند غير موجود', 'NOT_FOUND');
    const lines = (await rowsOf(db, sql`SELECT l.*, to_char(l.from_date, 'YYYY-MM-DD') AS from_day, to_char(l.to_date, 'YYYY-MM-DD') AS to_day, a.code, a.name FROM asset_document_lines l JOIN fixed_assets a ON a.id = l.asset_id WHERE l.document_id = ${input.id} ORDER BY a.code`)).map((l) => ({ assetId: n(l.asset_id), code: String(l.code), name: String(l.name), amount: n(l.amount), from: l.from_day ? String(l.from_day) : null, to: l.to_day ? String(l.to_day) : null, newLifeMonths: l.new_life_months ? n(l.new_life_months) : null, newSalvage: l.new_salvage === null ? null : n(l.new_salvage), note: String(l.note) }));
    return { id: n(d.id), number: String(d.number), kind: d.kind as Kind, posted: d.status === 'posted', date: String(d.day), warehouseId: d.warehouse_id ? n(d.warehouse_id) : null, description: String(d.description), counterAccountId: d.counter_account_id ? n(d.counter_account_id) : null, proceeds: n(d.proceeds), entryNumber: d.entry_number ? String(d.entry_number) : null, lines };
  }),
  /** What a depreciation up to `to` would take, before it is saved. */
  dueDepreciation: protectedProcedure.input(z.object({ to: day, assetIds: z.array(id).max(5000).optional(), groupId: id.optional(), warehouseId: id.optional(), except: id.optional() })).query(async ({ ctx, input }) => {
    const lines = await dueLines(db, ctx.user.orgId, input.to, input.assetIds, input.except);
    return lines.filter((l) => (!input.groupId || l.asset.groupId === input.groupId) && (!input.warehouseId || l.asset.warehouseId === input.warehouseId)).map((l) => ({ assetId: l.asset.id, code: l.asset.code, name: l.asset.name, from: l.from, to: l.to, amount: l.amount, bookValue: l.asset.bookValue }));
  }),
  saveDocument: protectedProcedure.input(documentInput).mutation(({ ctx, input }) => db.transaction(async (tx) => {
    const client = tx as unknown as DbClient; const { orgId } = ctx.user;
    await own(client, orgId, 'fixed_assets', input.lines.map((l) => l.assetId)); await own(client, orgId, 'warehouses', [input.warehouseId]); await own(client, orgId, 'chart_of_accounts', [input.counterAccountId]);
    if (new Set(input.lines.map((l) => l.assetId)).size !== input.lines.length) throw refuse('الأصل مكرر في المستند');
    const stand = new Map((await standing(client, orgId, { ids: input.lines.map((l) => l.assetId) })).map((a) => [a.id, a]));
    for (const l of input.lines) { const a = stand.get(l.assetId)!; if (a.status === 'disposed') throw refuse(`الأصل ${a.code} تم التخلص منه`); }
    let lines = input.lines.map((l) => ({ ...l, from: undefined as string | undefined, to: undefined as string | undefined }));
    if (input.kind === 'depreciation') {
      // Worked out here, after what the other documents took; this one's old lines go first.
      const due = new Map((await dueLines(client, orgId, input.date, input.lines.map((l) => l.assetId), input.id)).map((l) => [l.asset.id, l]));
      lines = input.lines.flatMap((l) => { const d = due.get(l.assetId); return d ? [{ ...l, amount: d.amount, from: d.from, to: d.to }] : []; });
      if (!lines.length) throw refuse('لا يوجد إهلاك مستحق لهذه الأصول حتى هذا التاريخ');
    } else if (input.kind === 'properties') {
      for (const l of lines) { const a = stand.get(l.assetId)!; if (!l.amount && l.newLifeMonths === null && l.newSalvage === null) throw refuse(`حدد ما يتغير في الأصل ${a.code}`); if (a.cost + l.amount < 0) throw refuse(`تكلفة الأصل ${a.code} لا تصبح بالسالب`); if (l.amount && !input.counterAccountId) throw refuse('حدد الحساب المقابل لتغيير القيمة'); }
    } else {
      lines = lines.map((l) => ({ ...l, amount: stand.get(l.assetId)!.bookValue, newLifeMonths: null, newSalvage: null }));
      if (input.proceeds > 0 && !input.counterAccountId) throw refuse('حدد الحساب الذي يستلم ثمن البيع');
    }
    return { id: await writeDocument(client, ctx.user, { ...input, lines }) };
  })),
  /** «إصدار مستندات الإهلاك»: one document with every asset due up to `to`. */
  issueDepreciation: protectedProcedure.input(z.object({ to: day, groupId: id.optional(), warehouseId: id.optional(), post: z.boolean().default(false), description: text(500) })).mutation(async ({ ctx, input }) => {
    const made = await db.transaction(async (tx) => {
      const client = tx as unknown as DbClient; await client.execute(sql`SELECT pg_advisory_xact_lock(7142, ${ctx.user.orgId})`);
      const due = (await dueLines(client, ctx.user.orgId, input.to)).filter((l) => (!input.groupId || l.asset.groupId === input.groupId) && (!input.warehouseId || l.asset.warehouseId === input.warehouseId));
      if (!due.length) throw refuse('لا يوجد إهلاك مستحق حتى هذا التاريخ');
      const id = await writeDocument(client, ctx.user, { kind: 'depreciation', date: input.to, warehouseId: input.warehouseId ?? null, description: input.description || `إهلاك حتى ${input.to}`, counterAccountId: null, proceeds: 0, lines: due.map((d) => ({ assetId: d.asset.id, amount: d.amount, from: d.from, to: d.to, newLifeMonths: null, newSalvage: null, note: '' })) });
      return { id, assets: due.length, total: cents(due.reduce((sum, d) => sum + d.amount, 0)) };
    });
    const posted = input.post ? await postDocument(ctx.user, made.id) : null;
    return { ...made, entryNumber: posted?.entryNumber ?? null };
  }),
  removeDocument: protectedProcedure.input(z.object({ id })).mutation(({ ctx, input }) => db.transaction(async (tx) => {
    const client = tx as unknown as DbClient; const doc = await lockDocument(client, ctx.user.orgId, input.id);
    if (doc.status !== 'draft') throw refuse('المستند مرحّل. فك الترحيل قبل الحذف', 'CONFLICT');
    await client.execute(sql`DELETE FROM asset_documents WHERE id = ${doc.id}`); return { success: true };
  })),
  post: protectedProcedure.input(z.object({ id })).mutation(({ ctx, input }) => postDocument(ctx.user, input.id)),
  unpost: protectedProcedure.input(z.object({ id, reason: text(500) })).mutation(({ ctx, input }) => unpostDocument(ctx.user, input.id, input.reason)),
});
