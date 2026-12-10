import { z } from 'zod';
import { openOwnAccount, ownSettings, renameOwnAccount } from '../services/ownAccounts.js';
import { sql } from 'drizzle-orm';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import type { DbClient } from '../services/PostingEngine.js';
import {
  cents, depreciationOf, inAccountRange, KIND_NAMES, lockDocument, nextNumber, postDocument, previewEntry, refuse, rowsOf, standing, unpostDocument, type Kind,
} from '../services/fixedAssets.js';

/** Fixed assets: groups, the asset file, opening balances, documents and their reports. */
const id = z.number().int().positive();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'التاريخ غير صحيح');
const money = z.number().min(0).max(1e13);
const account = id.nullable();
const n = (value: unknown) => Number(value ?? 0);
const text = (max: number) => z.string().trim().max(max).default('');

const groupInput = z.object({
  id: id.optional(), code: z.string().trim().min(1, 'أدخل رقم المجموعة').max(20), name: z.string().trim().min(1, 'أدخل اسم المجموعة').max(150), name2: text(150), parentId: id.nullable().default(null),
  autoSerial: z.boolean().default(true), firstNumber: z.number().int().min(0).max(1e12).default(1), lastNumber: z.number().int().min(0).max(1e12).default(99999), increment: z.number().int().min(1).max(1000).default(1), digits: z.number().int().min(1).max(12).default(5),
  lifeMonths: z.number().int().min(1, 'العمر من شهر إلى 100 سنة').max(1200, 'العمر من شهر إلى 100 سنة'), salvagePercent: z.number().min(0).max(99.99),
  assetAccountId: account, accumulatedAccountId: account, expenseAccountId: account, resultAccountId: account, isActive: z.boolean().default(true),
});
const assetInput = z.object({
  id: id.optional(), code: text(30), name: z.string().trim().min(1, 'أدخل اسم الأصل').max(200), name2: text(200), groupId: id, warehouseId: id.nullable(),
  assetAccountId: account.default(null), accumulatedAccountId: account.default(null), expenseAccountId: account.default(null), resultAccountId: account.default(null), expenseCostCenter: text(100),
  manufacturerNo: text(100), warrantyDate: day.nullable().default(null), warrantyTerms: text(300), insurancePolicy: text(100), insuranceExpiry: day.nullable().default(null), marketValue: money.default(0),
  costCenter: text(100), serialNo: text(100), location: text(150), custodian: text(150), supplier: text(200), purchaseRef: text(100),
  purchaseDate: day, startDate: day, cost: money, salvage: money, lifeMonths: z.number().int().min(1).max(1200), notes: text(1000),
  method: z.enum(['straight', 'declining']).default('straight'), rate: z.number().min(0.01).max(100).nullable().default(null), basis: z.enum(['day', 'month', 'usage']).default('day'),
  /** A production machine: its normal and most working hours a day, an hour's cost, and where idle time goes. */
  usageRate: z.number().min(0).max(24).default(0), usageMax: z.number().min(0).max(24).default(0), hourCost: money.default(0), idleAccountId: account.default(null), idleCostCenter: text(100),
  /** The extra description: a free text, and five described values. */ extraText: text(2000), extraValues: z.array(z.string().trim().max(300)).max(5).default([]),
});
/** A photo of an asset, as the screen reads it: an image as a data address. */
const PHOTO = /^data:image\/(png|jpeg|webp);base64,([A-Za-z\d+/]+={0,2})$/; const MOST_PHOTOS = 20;
const documentInput = z.object({
  id: id.optional(), kind: z.enum(['properties', 'depreciation', 'disposal']), date: day, warehouseId: id.nullable().default(null), description: text(500), journalId: id.nullable().default(null),
  counterAccountId: account.default(null), proceeds: money.default(0),
  lines: z.array(z.object({ assetId: id, amount: z.number().min(-1e13).max(1e13).default(0), newLifeMonths: z.number().int().min(1).max(1200).nullable().default(null), newSalvage: money.nullable().default(null), newStartDate: day.nullable().default(null), newMethod: z.enum(['straight', 'declining']).nullable().default(null), newBasis: z.enum(['day', 'month', 'usage']).nullable().default(null), /** A machine's working hours in the period. */ hours: z.number().min(0).max(1e6).nullable().default(null), /** An addition worn down on its own, over these months. */ additionLifeMonths: z.number().int().min(1).max(1200).nullable().default(null), newRate: z.number().min(0.01).max(100).nullable().default(null), note: text(300) })).min(1, 'أضف أصلًا واحدًا على الأقل').max(5000),
});

async function own(client: DbClient, orgId: number, table: 'asset_groups' | 'fixed_assets' | 'warehouses' | 'chart_of_accounts', ids: Array<number | null | undefined>) {
  const asked = [...new Set(ids.filter((one): one is number => !!one))]; if (!asked.length) return;
  const rows = await rowsOf(client, sql`SELECT id FROM ${sql.identifier(table)} WHERE org_id = ${orgId} AND id = ANY(${`{${asked.join(',')}}`}::int[])`);
  if (rows.length !== asked.length) throw refuse('بيانات غير موجودة، حدّث الصفحة', 'NOT_FOUND');
}
/** Posted documents of an asset fix what its file can still change. */
const postedOn = async (client: DbClient, assetId: number) => n((await rowsOf(client, sql`SELECT count(*) AS c FROM asset_document_lines l JOIN asset_documents d ON d.id = l.document_id WHERE l.asset_id = ${assetId} AND d.status = 'posted'`))[0].c);

/** Depreciation lines for `assetIds` up to `to`, after what any other document already took. */
async function dueLines(client: DbClient, orgId: number, to: string, assetIds?: number[], except?: number, hours?: Map<number, number | null>) {
  return (await standing(client, orgId, { ids: assetIds, withDrafts: true, except })).flatMap((a) => { const due = depreciationOf(a, to, hours?.get(a.id)); return due ? [{ asset: a, ...due }] : []; });
}

async function writeDocument(client: DbClient, user: { id: number; orgId: number }, input: z.infer<typeof documentInput> & { lines: Array<{ assetId: number; amount: number; from?: string; to?: string; newLifeMonths: number | null; newSalvage: number | null; newStartDate?: string | null; newMethod?: string | null; newBasis?: string | null; newRate?: number | null; hours?: number | null; additionLifeMonths?: number | null; parts?: unknown; note: string }> }) {
  let docId = input.id;
  if (docId) {
    const doc = await lockDocument(client, user.orgId, docId);
    if (doc.status !== 'draft') throw refuse('المستند مرحّل. فك الترحيل قبل التعديل', 'CONFLICT');
    if (doc.kind !== input.kind) throw refuse('لا يمكن تغيير نوع المستند');
    await client.execute(sql`UPDATE asset_documents SET doc_date = ${input.date}::date, warehouse_id = ${input.warehouseId}, description = ${input.description}, counter_account_id = ${input.counterAccountId}, proceeds = ${input.proceeds} WHERE id = ${docId}`);
    await client.execute(sql`DELETE FROM asset_document_lines WHERE document_id = ${docId}`);
  } else {
    if (input.journalId) { const [book] = await rowsOf(client, sql`SELECT doc_type FROM document_journals WHERE id = ${input.journalId} AND org_id = ${user.orgId} AND is_active`); if (!book || String(book.doc_type) !== `asset_${input.kind}`) throw refuse('الدفتر لا يخص هذا النوع من المستندات'); }
    const number = await nextNumber(client, user.orgId, input.kind, input.journalId);
    const [made] = await rowsOf(client, sql`INSERT INTO asset_documents (org_id, number, kind, doc_date, warehouse_id, description, counter_account_id, proceeds, user_id, journal_id) VALUES (${user.orgId}, ${number}, ${input.kind}, ${input.date}::date, ${input.warehouseId}, ${input.description}, ${input.counterAccountId}, ${input.proceeds}, ${user.id}, ${input.journalId ?? null}) RETURNING id`);
    docId = n(made.id);
  }
  for (const l of input.lines) await client.execute(sql`INSERT INTO asset_document_lines (document_id, org_id, asset_id, amount, from_date, to_date, new_life_months, new_salvage, new_start_date, new_method, new_basis, new_rate, usage_hours, addition_life_months, parts, note) VALUES (${docId}, ${user.orgId}, ${l.assetId}, ${cents(l.amount)}, ${l.from ?? null}::date, ${l.to ?? null}::date, ${l.newLifeMonths}, ${l.newSalvage}, ${l.newStartDate ?? null}::date, ${l.newMethod ?? null}, ${l.newBasis ?? null}, ${l.newRate ?? null}, ${l.hours ?? null}, ${l.additionLifeMonths ?? null}, ${l.parts ? JSON.stringify(l.parts) : null}::jsonb, ${l.note})`);
  return docId;
}

export const fixedAssetsRouter = router({
  // ── Groups ──
  /** The groups as a tree: each with its level, from the roots down. */
  groups: protectedProcedure.query(async ({ ctx }) => {
    const rows = await rowsOf(db, sql`SELECT g.*, (SELECT count(*) FROM fixed_assets a WHERE a.group_id = g.id) AS assets, (SELECT count(*) FROM asset_groups c WHERE c.parent_id = g.id) AS children FROM asset_groups g WHERE g.org_id = ${ctx.user.orgId} ORDER BY g.code`);
    const byId = new Map(rows.map((g) => [n(g.id), g])); const level = (g: Record<string, unknown>, seen = 0): number => (g.parent_id && seen < 20 ? level(byId.get(n(g.parent_id)) ?? {}, seen + 1) + 1 : 1);
    const idOf = (v: unknown) => (v ? n(v) : null);
    return rows.map((g) => ({
      id: n(g.id), code: String(g.code), name: String(g.name), name2: String(g.name2), parentId: idOf(g.parent_id), level: level(g), autoSerial: g.auto_serial === true, firstNumber: n(g.first_number), lastNumber: n(g.last_number), increment: n(g.increment), digits: n(g.digits), currentSeq: n(g.current_seq),
      lifeMonths: n(g.life_months), salvagePercent: n(g.salvage_percent), assetAccountId: idOf(g.asset_account_id), accumulatedAccountId: idOf(g.accumulated_account_id), expenseAccountId: idOf(g.expense_account_id), resultAccountId: idOf(g.result_account_id),
      isActive: g.is_active === true, assets: n(g.assets), children: n(g.children),
    }));
  }),
  saveGroup: protectedProcedure.input(groupInput).mutation(async ({ ctx, input }) => {
    const { orgId } = ctx.user; await own(db, orgId, 'chart_of_accounts', [input.assetAccountId, input.accumulatedAccountId, input.expenseAccountId, input.resultAccountId]);
    const [same] = await rowsOf(db, sql`SELECT id FROM asset_groups WHERE org_id = ${orgId} AND code = ${input.code} AND id <> ${input.id ?? 0}`); if (same) throw refuse('رقم المجموعة مستخدم', 'CONFLICT');
    if (input.lastNumber < input.firstNumber) throw refuse('آخر رقم أصغر من أول رقم');
    if (input.parentId) {
      await own(db, orgId, 'asset_groups', [input.parentId]);
      // A group cannot sit under itself or under one of its own.
      const [loop] = await rowsOf(db, sql`WITH RECURSIVE up AS (SELECT id, parent_id FROM asset_groups WHERE id = ${input.parentId} UNION ALL SELECT g.id, g.parent_id FROM asset_groups g JOIN up ON g.id = up.parent_id) SELECT 1 FROM up WHERE id = ${input.id ?? 0} LIMIT 1`);
      if (loop) throw refuse('لا تصب المجموعة في نفسها أو في مجموعة تحتها');
    }
    const values = sql`${input.code}, ${input.name}, ${input.name2}, ${input.parentId}, ${input.autoSerial}, ${input.firstNumber}, ${input.lastNumber}, ${input.increment}, ${input.digits}, ${input.lifeMonths}, ${input.salvagePercent}, ${input.assetAccountId}, ${input.accumulatedAccountId}, ${input.expenseAccountId}, ${input.resultAccountId}, ${input.isActive}`;
    const columns = sql`code, name, name2, parent_id, auto_serial, first_number, last_number, increment, digits, life_months, salvage_percent, asset_account_id, accumulated_account_id, expense_account_id, result_account_id, is_active`;
    if (input.id) { await own(db, orgId, 'asset_groups', [input.id]); await db.execute(sql`UPDATE asset_groups SET (${columns}) = (${values}) WHERE id = ${input.id}`); return { id: input.id }; }
    const [made] = await rowsOf(db, sql`INSERT INTO asset_groups (org_id, ${columns}) VALUES (${orgId}, ${values}) RETURNING id`);
    return { id: n(made.id) };
  }),
  removeGroup: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    const [used] = await rowsOf(db, sql`SELECT 1 FROM fixed_assets WHERE group_id = ${input.id} LIMIT 1`); if (used) throw refuse('في المجموعة أصول. انقلها أو أوقف المجموعة بدل حذفها', 'CONFLICT');
    const [child] = await rowsOf(db, sql`SELECT 1 FROM asset_groups WHERE parent_id = ${input.id} LIMIT 1`); if (child) throw refuse('تصب فيها مجموعات أخرى', 'CONFLICT');
    await db.execute(sql`DELETE FROM asset_groups WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`); return { success: true };
  }),

  // ── The asset file ──
  /** Every asset as it stands on `asOf` (today when left out). */
  list: protectedProcedure.input(z.object({ asOf: day.optional() }).default({})).query(async ({ ctx, input }) => {
    const stand = await standing(db, ctx.user.orgId, { asOf: input.asOf });
    const extra = new Map((await rowsOf(db, sql`SELECT a.id, a.serial_no, a.location, a.custodian, a.cost_center, to_char(a.warranty_date, 'YYYY-MM-DD') AS warranty_day, to_char(a.insurance_expiry, 'YYYY-MM-DD') AS insurance_day, g.name AS group_name, w.name AS warehouse FROM fixed_assets a JOIN asset_groups g ON g.id = a.group_id LEFT JOIN warehouses w ON w.id = a.warehouse_id WHERE a.org_id = ${ctx.user.orgId}`)).map((r) => [n(r.id), r]));
    return stand.filter((a) => !input.asOf || a.purchaseDate <= input.asOf).map((a) => { const r = extra.get(a.id)!; return { ...a, groupName: String(r.group_name), warehouse: String(r.warehouse ?? ''), serialNo: String(r.serial_no), location: String(r.location), custodian: String(r.custodian), costCenter: String(r.cost_center), warrantyDate: r.warranty_day ? String(r.warranty_day) : null, insuranceExpiry: r.insurance_day ? String(r.insurance_day) : null }; });
  }),
  get: protectedProcedure.input(z.object({ id })).query(async ({ ctx, input }) => {
    const [a] = await rowsOf(db, sql`SELECT *, to_char(purchase_date, 'YYYY-MM-DD') AS purchase_day, to_char(start_date, 'YYYY-MM-DD') AS start_day, to_char(opening_date, 'YYYY-MM-DD') AS opening_day, to_char(warranty_date, 'YYYY-MM-DD') AS warranty_day, to_char(insurance_expiry, 'YYYY-MM-DD') AS insurance_day FROM fixed_assets WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`);
    if (!a) throw refuse('الأصل غير موجود', 'NOT_FOUND');
    const [now] = await standing(db, ctx.user.orgId, { ids: [input.id] });
    const history = (await rowsOf(db, sql`SELECT d.id, d.number, d.kind, d.status, to_char(d.doc_date, 'YYYY-MM-DD') AS day, l.amount, to_char(l.from_date, 'YYYY-MM-DD') AS from_day, to_char(l.to_date, 'YYYY-MM-DD') AS to_day, l.new_life_months, l.new_salvage, l.addition_life_months FROM asset_document_lines l JOIN asset_documents d ON d.id = l.document_id WHERE l.asset_id = ${input.id} ORDER BY d.doc_date, d.id`)).map((h) => ({ id: n(h.id), number: String(h.number), kind: h.kind as Kind, posted: h.status === 'posted', date: String(h.day), amount: n(h.amount), from: h.from_day ? String(h.from_day) : null, to: h.to_day ? String(h.to_day) : null, newLifeMonths: h.new_life_months ? n(h.new_life_months) : null, newSalvage: h.new_salvage === null ? null : n(h.new_salvage), additionLife: h.addition_life_months ? n(h.addition_life_months) : null }));
    const idOf = (v: unknown) => (v ? n(v) : null);
    return {
      id: n(a.id), code: String(a.code), name: String(a.name), name2: String(a.name2), groupId: n(a.group_id), warehouseId: idOf(a.warehouse_id), costCenter: String(a.cost_center), expenseCostCenter: String(a.expense_cost_center), serialNo: String(a.serial_no), location: String(a.location), custodian: String(a.custodian), supplier: String(a.supplier), purchaseRef: String(a.purchase_ref),
      purchaseDate: String(a.purchase_day), startDate: String(a.start_day), cost: n(a.cost), salvage: n(a.salvage), lifeMonths: n(a.life_months), method: (a.method === 'declining' ? 'declining' : 'straight') as 'straight' | 'declining', rate: a.rate === null ? null : n(a.rate), basis: (a.basis === 'month' || a.basis === 'usage' ? a.basis : 'day') as 'day' | 'month' | 'usage', usageRate: n(a.usage_rate), usageMax: n(a.usage_max), hourCost: n(a.hour_cost), idleAccountId: idOf(a.idle_account_id), idleCostCenter: String(a.idle_cost_center ?? ''), notes: String(a.notes), extraText: String(a.extra_text ?? ''), extraValues: (Array.isArray(a.extra_values) ? a.extra_values : []).map(String).slice(0, 5), openingAccumulated: n(a.opening_accumulated), openingDate: a.opening_day ? String(a.opening_day) : null,
      assetAccountId: idOf(a.asset_account_id), accumulatedAccountId: idOf(a.accumulated_account_id), expenseAccountId: idOf(a.expense_account_id), resultAccountId: idOf(a.result_account_id),
      manufacturerNo: String(a.manufacturer_no), warrantyDate: a.warranty_day ? String(a.warranty_day) : null, warrantyTerms: String(a.warranty_terms), insurancePolicy: String(a.insurance_policy), insuranceExpiry: a.insurance_day ? String(a.insurance_day) : null, marketValue: n(a.market_value),
      locked: await postedOn(db, input.id) > 0, standing: now, history,
    };
  }),
  /** The number a new asset of the group would take, to show when the group is chosen. Saving takes it for good. */
  nextCode: protectedProcedure.input(z.object({ groupId: id })).query(async ({ ctx, input }) => {
    const orgId = ctx.user.orgId;
    const [g] = await rowsOf(db, sql`SELECT auto_serial, first_number, last_number, increment, digits, current_seq FROM asset_groups WHERE id = ${input.groupId} AND org_id = ${orgId}`);
    if (!g) throw refuse('المجموعة غير موجودة', 'NOT_FOUND');
    if (!g.auto_serial) { const [row] = await rowsOf(db, sql`SELECT COALESCE(max(substring(code FROM '^FA-([0-9]{1,9})$')::bigint), 0) + 1 AS next FROM fixed_assets WHERE org_id = ${orgId}`); return { code: `FA-${String(n(row.next)).padStart(5, '0')}`, auto: false }; }
    for (let next = Math.max(n(g.current_seq) + n(g.increment), n(g.first_number)); next <= n(g.last_number); next += n(g.increment)) {
      const code = String(next).padStart(n(g.digits), '0'); const [taken] = await rowsOf(db, sql`SELECT 1 FROM fixed_assets WHERE org_id = ${orgId} AND code = ${code}`); if (!taken) return { code, auto: true };
    }
    return { code: '', auto: true };
  }),
  saveAsset: protectedProcedure.input(assetInput).mutation(({ ctx, input }) => db.transaction(async (tx) => {
    const client = tx as unknown as DbClient; const { orgId } = ctx.user;
    await own(client, orgId, 'asset_groups', [input.groupId]); await own(client, orgId, 'warehouses', [input.warehouseId]); await own(client, orgId, 'chart_of_accounts', [input.assetAccountId, input.accumulatedAccountId, input.expenseAccountId, input.resultAccountId, input.idleAccountId]);
    if (input.basis === 'usage' && !(input.usageRate > 0)) throw refuse('أدخل معدل عمل الآلة باليوم (ساعة)');
    if (input.usageMax && input.usageMax < input.usageRate) throw refuse('أقصى عمل للآلة في اليوم أقل من معدل عملها');
    if (input.startDate < input.purchaseDate) throw refuse('تاريخ بدء الإهلاك يجب ألا يسبق تاريخ الشراء');
    if (input.cost > 0 && input.salvage > input.cost) throw refuse('قيمة الخردة أكبر من تكلفة الأصل');
    let code = input.code;
    if (!code) {
      // The group's own numbering, or else FA-.
      const [g] = await rowsOf(client, sql`SELECT auto_serial, first_number, last_number, increment, digits, current_seq FROM asset_groups WHERE id = ${input.groupId} FOR UPDATE`);
      if (g.auto_serial) {
        let next = Math.max(n(g.current_seq) + n(g.increment), n(g.first_number));
        for (;; next += n(g.increment)) { if (next > n(g.last_number)) throw refuse('انتهت أرقام المجموعة: زد آخر رقم فيها'); code = String(next).padStart(n(g.digits), '0'); const [taken] = await rowsOf(client, sql`SELECT 1 FROM fixed_assets WHERE org_id = ${orgId} AND code = ${code}`); if (!taken) break; }
        await client.execute(sql`UPDATE asset_groups SET current_seq = ${next} WHERE id = ${input.groupId}`);
      } else {
        await client.execute(sql`SELECT pg_advisory_xact_lock(7141, ${orgId})`);
        const [row] = await rowsOf(client, sql`SELECT COALESCE(max(substring(code FROM '^FA-([0-9]{1,9})$')::bigint), 0) + 1 AS next FROM fixed_assets WHERE org_id = ${orgId}`); code = `FA-${String(n(row.next)).padStart(5, '0')}`;
      }
    }
    const [same] = await rowsOf(client, sql`SELECT id FROM fixed_assets WHERE org_id = ${orgId} AND code = ${code} AND id <> ${input.id ?? 0}`); if (same) throw refuse('رقم الأصل مستخدم', 'CONFLICT');
    if (input.code && /^\d{1,15}$/.test(code)) await client.execute(sql`UPDATE asset_groups SET current_seq = ${Number(code)} WHERE id = ${input.groupId} AND auto_serial AND ${Number(code)} BETWEEN first_number AND last_number AND ${Number(code)} > current_seq AND (${Number(code)} - first_number) % GREATEST(increment, 1) = 0`);
    const info = sql`${input.method}, ${input.method === 'declining' ? input.rate : null}, ${input.basis}, ${input.extraText}, ${JSON.stringify(input.extraValues)}::jsonb, ${input.usageRate}, ${input.usageMax}, ${input.hourCost}, ${input.idleAccountId}, ${input.idleCostCenter}, ${code}, ${input.name}, ${input.name2}, ${input.warehouseId}, ${input.costCenter}, ${input.expenseCostCenter}, ${input.serialNo}, ${input.location}, ${input.custodian}, ${input.supplier}, ${input.purchaseRef}, ${input.notes}, ${input.assetAccountId}, ${input.accumulatedAccountId}, ${input.expenseAccountId}, ${input.resultAccountId}, ${input.manufacturerNo}, ${input.warrantyDate}::date, ${input.warrantyTerms}, ${input.insurancePolicy}, ${input.insuranceExpiry}::date, ${input.marketValue}`;
    const infoColumns = sql`method, rate, basis, extra_text, extra_values, usage_rate, usage_max, hour_cost, idle_account_id, idle_cost_center, code, name, name2, warehouse_id, cost_center, expense_cost_center, serial_no, location, custodian, supplier, purchase_ref, notes, asset_account_id, accumulated_account_id, expense_account_id, result_account_id, manufacturer_no, warranty_date, warranty_terms, insurance_policy, insurance_expiry, market_value`;
    if (input.id) {
      const [was] = await rowsOf(client, sql`SELECT group_id, cost, salvage, life_months, to_char(purchase_date, 'YYYY-MM-DD') AS purchase_day, to_char(start_date, 'YYYY-MM-DD') AS start_day FROM fixed_assets WHERE id = ${input.id} AND org_id = ${orgId} FOR UPDATE`);
      if (!was) throw refuse('الأصل غير موجود', 'NOT_FOUND');
      const valueChanged = n(was.group_id) !== input.groupId || n(was.cost) !== input.cost || n(was.salvage) !== input.salvage || n(was.life_months) !== input.lifeMonths || String(was.purchase_day) !== input.purchaseDate || String(was.start_day) !== input.startDate;
      if (valueChanged && await postedOn(client, input.id)) throw refuse('للأصل مستندات مرحّلة: غيّر التكلفة أو العمر أو الخردة بمستند خصائص أصل ثابت', 'CONFLICT');
      const [old] = await rowsOf(client, sql`SELECT name FROM fixed_assets WHERE id = ${input.id}`);
      await client.execute(sql`UPDATE fixed_assets SET (${infoColumns}, group_id, purchase_date, start_date, cost, salvage, life_months) = (${info}, ${input.groupId}, ${input.purchaseDate}::date, ${input.startDate}::date, ${input.cost}, ${input.salvage}, ${input.lifeMonths}) WHERE id = ${input.id}`);
      await renameOwnAccount(client, orgId, 'asset', input.id, String(old.name), input.name);
      return { id: input.id, code };
    }
    const [made] = await rowsOf(client, sql`INSERT INTO fixed_assets (${infoColumns}, org_id, group_id, purchase_date, start_date, cost, salvage, life_months) VALUES (${info}, ${orgId}, ${input.groupId}, ${input.purchaseDate}::date, ${input.startDate}::date, ${input.cost}, ${input.salvage}, ${input.lifeMonths}) RETURNING id`);
    if ((await ownSettings(client, orgId)).openOnSave) await openOwnAccount(client, orgId, 'asset', n(made.id));
    return { id: n(made.id), code };
  })),
  /** The photos of an asset, oldest first: their addresses. */
  photos: protectedProcedure.input(z.object({ assetId: id })).query(async ({ ctx, input }) => (await rowsOf(db, sql`SELECT id FROM asset_photos WHERE org_id = ${ctx.user.orgId} AND asset_id = ${input.assetId} ORDER BY id`)).map((p) => ({ id: n(p.id), url: `/api/asset-photos/${n(p.id)}` }))),
  addPhoto: protectedProcedure.input(z.object({ assetId: id, image: z.string().max(4_000_000, 'الصورة كبيرة: الحد 3 ميجابايت') })).mutation(async ({ ctx, input }) => {
    const found = PHOTO.exec(input.image); if (!found) throw refuse('الملف ليس صورة صالحة (PNG أو JPEG أو WebP)');
    await own(db, ctx.user.orgId, 'fixed_assets', [input.assetId]);
    const [count] = await rowsOf(db, sql`SELECT count(*) AS c FROM asset_photos WHERE org_id = ${ctx.user.orgId} AND asset_id = ${input.assetId}`); if (n(count.c) >= MOST_PHOTOS) throw refuse(`للأصل ${MOST_PHOTOS} صورة، وهو الحد`);
    const [made] = await rowsOf(db, sql`INSERT INTO asset_photos (org_id, asset_id, type, data, created_by) VALUES (${ctx.user.orgId}, ${input.assetId}, ${`image/${found[1]}`}, decode(${found[2]}, 'base64'), ${ctx.user.id}) RETURNING id`);
    return { id: n(made.id) };
  }),
  removePhoto: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => { await db.execute(sql`DELETE FROM asset_photos WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`); return { ok: true }; }),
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
    const lines = (await rowsOf(db, sql`SELECT l.*, to_char(l.from_date, 'YYYY-MM-DD') AS from_day, to_char(l.to_date, 'YYYY-MM-DD') AS to_day, to_char(l.new_start_date, 'YYYY-MM-DD') AS start_day, a.code, a.name FROM asset_document_lines l JOIN fixed_assets a ON a.id = l.asset_id WHERE l.document_id = ${input.id} ORDER BY a.code`)).map((l) => ({ newStartDate: l.start_day ? String(l.start_day) : null, newMethod: l.new_method ? String(l.new_method) as 'straight' | 'declining' : null, newBasis: l.new_basis ? String(l.new_basis) as 'day' | 'month' | 'usage' : null, additionLifeMonths: l.addition_life_months ? n(l.addition_life_months) : null, hours: l.usage_hours === null || l.usage_hours === undefined ? null : n(l.usage_hours), newRate: l.new_rate === null ? null : n(l.new_rate), assetId: n(l.asset_id), code: String(l.code), name: String(l.name), amount: n(l.amount), from: l.from_day ? String(l.from_day) : null, to: l.to_day ? String(l.to_day) : null, newLifeMonths: l.new_life_months ? n(l.new_life_months) : null, newSalvage: l.new_salvage === null ? null : n(l.new_salvage), note: String(l.note) }));
    return { id: n(d.id), number: String(d.number), kind: d.kind as Kind, posted: d.status === 'posted', date: String(d.day), journalId: d.journal_id ? n(d.journal_id) : null, warehouseId: d.warehouse_id ? n(d.warehouse_id) : null, description: String(d.description), counterAccountId: d.counter_account_id ? n(d.counter_account_id) : null, proceeds: n(d.proceeds), entryNumber: d.entry_number ? String(d.entry_number) : null, lines };
  }),
  /** What a depreciation up to `to` would take, before it is saved. */
  dueDepreciation: protectedProcedure.input(z.object({ to: day, assetIds: z.array(id).max(5000).optional(), groupId: id.optional(), warehouseId: id.optional(), except: id.optional(), fromAccount: text(30), toAccount: text(30) })).query(async ({ ctx, input }) => {
    const all = await dueLines(db, ctx.user.orgId, input.to, input.assetIds, input.except); const inRange = await inAccountRange(db, all.map((l) => l.asset.id), input.fromAccount, input.toAccount); const lines = all.filter((l) => inRange.has(l.asset.id));
    return lines.filter((l) => (!input.groupId || l.asset.groupId === input.groupId) && (!input.warehouseId || l.asset.warehouseId === input.warehouseId)).map((l) => ({ assetId: l.asset.id, code: l.asset.code, name: l.asset.name, from: l.from, to: l.to, amount: l.amount, bookValue: l.asset.bookValue, usage: l.usage ?? null }));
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
      const due = new Map((await dueLines(client, orgId, input.date, input.lines.map((l) => l.assetId), input.id, new Map(input.lines.map((l) => [l.assetId, l.hours])))).map((l) => [l.asset.id, l]));
      for (const l of input.lines) { const d = due.get(l.assetId); if (!d?.usage) continue; const a = d.asset;
        if (l.hours === null && !d.usage.last) throw refuse(`أدخل ساعات تشغيل الآلة ${a.code} من ${d.from} إلى ${d.to} (صفر إذا توقفت)`);
        if ((l.hours ?? 0) > d.usage.most) throw refuse(`ساعات تشغيل الآلة ${a.code} أكثر من أقصى عمل لها في الفترة (${d.usage.most} ساعة)`); }
      lines = input.lines.flatMap((l) => { const d = due.get(l.assetId); return d ? [{ ...l, amount: d.amount, from: d.from, to: d.to, hours: d.usage ? l.hours ?? 0 : null, additionLifeMonths: null, parts: d.parts }] : []; });
      if (!lines.length) throw refuse('لا يوجد إهلاك مستحق لهذه الأصول حتى هذا التاريخ');
    } else if (input.kind === 'properties') {
      for (const l of lines) { const a = stand.get(l.assetId)!; if (!l.amount && l.newLifeMonths === null && l.newSalvage === null && !l.newStartDate && !l.newMethod && !l.newBasis && l.newRate === null) throw refuse(`حدد ما يتغير في الأصل ${a.code}`); if (l.additionLifeMonths && !(l.amount > 0)) throw refuse(`عمر الإضافة المستقل لزيادة في تكلفة الأصل ${a.code} فقط`); if (l.newBasis === 'usage' && !(a.usageRate > 0)) throw refuse(`حدد معدل عمل الآلة ${a.code} في ملفها قبل حساب إهلاكها بساعات التشغيل`); if ((l.newMethod ?? a.method) === 'declining' && !(l.newRate ?? a.rate)) throw refuse(`حدد نسبة الإهلاك المتناقص للأصل ${a.code}`); if (l.newStartDate && l.newStartDate < a.purchaseDate) throw refuse(`بداية إهلاك الأصل ${a.code} قبل تاريخ شرائه`); if (a.cost + l.amount < 0) throw refuse(`تكلفة الأصل ${a.code} لا تصبح بالسالب`); if (l.amount && !input.counterAccountId) throw refuse('حدد الحساب المقابل لتغيير القيمة'); }
    } else {
      lines = lines.map((l) => ({ ...l, amount: stand.get(l.assetId)!.bookValue, newLifeMonths: null, newSalvage: null, newStartDate: null, newMethod: null, newRate: null }));
      if (input.proceeds > 0 && !input.counterAccountId) throw refuse('حدد الحساب الذي يستلم ثمن البيع');
    }
    return { id: await writeDocument(client, ctx.user, { ...input, lines }) };
  })),
  /** «إصدار مستندات الإهلاك»: one document with every asset due up to `to`. */
  /** «إصدار مستندات الإهلاك»: a document for each month up to `to`, with every asset due in it. */
  issueDepreciation: protectedProcedure.input(z.object({ to: day, groupId: id.optional(), warehouseId: id.optional(), fromCode: text(30), toCode: text(30), fromAccount: text(30), toAccount: text(30), journalId: id.nullable().default(null), /** The most assets a document takes; more make more documents. */ size: z.number().int().min(1).max(1000).default(50), post: z.boolean().default(false), description: text(500) })).mutation(async ({ ctx, input }) => {
    // A machine's hours are not known here: it is depreciated by a document that gives them.
    const fits = (l: { asset: { groupId: number; warehouseId: number | null; code: string; basis: string } }) => l.asset.basis !== 'usage' && (!input.groupId || l.asset.groupId === input.groupId) && (!input.warehouseId || l.asset.warehouseId === input.warehouseId) && (!input.fromCode || l.asset.code >= input.fromCode) && (!input.toCode || l.asset.code <= input.toCode);
    let machines = 0;
    const made = await db.transaction(async (tx) => {
      const client = tx as unknown as DbClient; await client.execute(sql`SELECT pg_advisory_xact_lock(7142, ${ctx.user.orgId})`);
      const every = await dueLines(client, ctx.user.orgId, input.to); const inRange = await inAccountRange(client, every.map((l) => l.asset.id), input.fromAccount, input.toAccount); const all = every.filter((l) => inRange.has(l.asset.id)); machines = all.filter((l) => l.asset.basis === 'usage').length;
      const first = all.filter(fits).map((l) => l.from).sort()[0];
      if (!first) throw refuse(machines ? `لا يوجد إهلاك مستحق حتى هذا التاريخ إلا لـ${machines} آلة إنتاج: تُهلك بمستند إهلاك تُدخل فيه ساعات تشغيلها` : 'لا يوجد إهلاك مستحق حتى هذا التاريخ');
      const docs: Array<{ id: number; month: string; assets: number; total: number; lines: Array<{ code: string; name: string; amount: number }> }> = [];
      for (let month = first.slice(0, 7); month <= input.to.slice(0, 7);) {
        const [y, m] = month.split('-').map(Number); const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); const until = monthEnd < input.to ? monthEnd : input.to;
        const due = (await dueLines(client, ctx.user.orgId, until)).filter((l) => fits(l) && inRange.has(l.asset.id));
        for (let at = 0; at < due.length; at += input.size) {
          const part = due.slice(at, at + input.size);
          const id = await writeDocument(client, ctx.user, { kind: 'depreciation', date: until, warehouseId: input.warehouseId ?? null, description: input.description || `إهلاك شهر ${month}`, journalId: input.journalId, counterAccountId: null, proceeds: 0, lines: part.map((d) => ({ assetId: d.asset.id, amount: d.amount, from: d.from, to: d.to, newLifeMonths: null, newSalvage: null, newStartDate: null, newMethod: null, newBasis: null, newRate: null, hours: null, additionLifeMonths: null, parts: d.parts, note: '' })) });
          docs.push({ id, month, assets: part.length, total: cents(part.reduce((sum, d) => sum + d.amount, 0)), lines: part.map((d) => ({ code: d.asset.code, name: d.asset.name, amount: d.amount })) });
        }
        month = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
      }
      return docs;
    });
    const entries: string[] = []; if (input.post) for (const d of made) { const posted = await postDocument(ctx.user, d.id); if (posted.entryNumber) entries.push(posted.entryNumber); }
    return { id: made[0].id, documents: made.length, months: made.map((d) => d.month), assets: Math.max(...made.map((d) => d.assets)), total: cents(made.reduce((sum, d) => sum + d.total, 0)), entryNumber: entries.join('، ') || null, machines,
      issued: await (async () => { const docs = new Map((await rowsOf(db, sql`SELECT id, number, status FROM asset_documents WHERE id = ANY(${`{${made.map((d) => d.id).join(',')}}`}::int[])`)).map((r) => [n(r.id), r])); return made.map((d) => ({ ...d, number: String(docs.get(d.id)?.number ?? ''), posted: docs.get(d.id)?.status === 'posted' })); })() };
  }),
  /** What a draft would post. */
  previewEntry: protectedProcedure.input(z.object({ id })).query(({ ctx, input }) => previewEntry(ctx.user.orgId, input.id)),
  removeDocument: protectedProcedure.input(z.object({ id })).mutation(({ ctx, input }) => db.transaction(async (tx) => {
    const client = tx as unknown as DbClient; const doc = await lockDocument(client, ctx.user.orgId, input.id);
    if (doc.status !== 'draft') throw refuse('المستند مرحّل. فك الترحيل قبل الحذف', 'CONFLICT');
    await client.execute(sql`DELETE FROM asset_documents WHERE id = ${doc.id}`); return { success: true };
  })),
  post: protectedProcedure.input(z.object({ id })).mutation(({ ctx, input }) => postDocument(ctx.user, input.id)),
  unpost: protectedProcedure.input(z.object({ id, reason: text(500) })).mutation(({ ctx, input }) => unpostDocument(ctx.user, input.id, input.reason)),
});
