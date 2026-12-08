import { TRPCError } from '@trpc/server';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DESIGN_FILE, DESIGN_FILE_VERSION, type DesignFile } from '../../../client-app/src/shared/lib/designFile.js';
import { codesOf, DOC_CODES, PRINT_FIELDS } from '../../../client-app/src/shared/lib/fieldCodes.js';
import { STARTERS } from '../../../client-app/src/shared/lib/freeDesignStarters.js';
import { groupOf } from '../../../client-app/src/shared/lib/freeDesign.js';
import { db } from '../db.js';
import { companyOf, printedBy, sampleValues, type PrintType } from '../print/data.js';
import { chooseDesigns, printSettings, type Designs } from '../print/document.js';
import { dictionary, freeData, freeDesign, freeGroup } from '../print/free.js';
import { protectedProcedure, router } from '../trpc.js';

const id = z.number().int().positive();
const fileDesign = z.object({
  base: z.string().max(20), group: freeGroup, name: z.string().trim().min(1).max(100), design: freeDesign, uses: z.array(z.string().max(30)).max(30),
  fields: z.array(z.object({ code: z.string().max(50).regex(/^[A-Z0-9_]+$/), nameAr: z.string().min(1).max(150), nameEn: z.string().min(1).max(150), fieldType: z.string().min(1).max(50), category: z.string().min(1).max(80) })).max(200),
});
export const printDesignsRouter = router({
  /** The company's own name, logo and stamp over sample documents, for the designer. */
  sample: protectedProcedure.input(z.object({ group: freeGroup })).query(async ({ ctx, input }) => {
    const company = await companyOf(ctx.user.orgId, (await printSettings(ctx.user.orgId)).options); const type = groupOf(input.group).types[0] as PrintType;
    const data = await freeData(ctx.user.orgId, type, { ...(await sampleValues(company, type)), ...printedBy(ctx.user) }, company);
    // Figures of a real size, and what is often long or missing.
    const usual: Record<string, string> = { notes: 'البضاعة المباعة ترد خلال 7 أيام', company_vat: '300000000000003', company_cr: '1010000000', company_phone: '0500000000', company_address: 'الرياض، حي العليا' };
    for (const [name, value] of Object.entries(usual)) if (!data.fields[name]) data.fields[name] = data.fields[DOC_CODES[name]] = value;
    return data;
  }),
  /** The dictionary's fields that this kind of document has, for its page and for its line. */
  fields: protectedProcedure.input(z.object({ group: freeGroup })).query(async ({ ctx, input }) => {
    const own = groupOf(input.group); const known = await dictionary(ctx.user.orgId); const named = new Map([...PRINT_FIELDS.map(([code, name]) => [code, name] as const), ...known.map((one) => [one.code, one.name] as const)]); const trade = input.group === 'commercial' || input.group === 'receipt';
    const list = (names: Record<string, string>, line: boolean) => Object.entries(names).map(([name, label]) => { const code = codesOf(input.group, line)[name]; return { code, label: named.get(code) ?? label, mine: false }; });
    const page = list(own.fields, false); const listed = new Set(page.map((one) => one.code));
    const people = known.filter((one) => one.system && !listed.has(one.code) && ((trade || input.group === 'voucher') && /^(CUSTOMER|VENDOR)_/.test(one.code) || /^PRINT_(DATE|TIME)$/.test(one.code) || trade && one.category === 'Payment Fields'));
    return { page: [...known.filter((one) => !one.system && (one.category !== 'Payment Fields' || trade)).map((one) => ({ code: one.code, label: one.name, mine: true })), ...page, ...people.map((one) => ({ code: one.code, label: one.name, mine: false }))], line: list(own.line, true) };
  }),
  save: protectedProcedure.input(z.object({ id: id.optional(), group: freeGroup, name: z.string().trim().min(1, 'أدخل اسم التصميم').max(100), design: freeDesign, /** One of the program's designs, changed under its own name. */ base: z.string().max(20).optional() })).mutation(async ({ ctx, input }) => {
    const design = JSON.stringify(input.design);
    if (input.base) {
      if (STARTERS.find((one) => one.id === input.base)?.group !== input.group) throw new TRPCError({ code: 'BAD_REQUEST', message: 'النموذج الأساسي غير موجود' });
      const { rows: [own] } = await db.execute(sql`INSERT INTO print_designs (org_id, kind, name, design, base) VALUES (${ctx.user.orgId}, ${input.group}, ${input.name}, ${design}::jsonb, ${input.base}) ON CONFLICT (org_id, base) WHERE base <> '' DO UPDATE SET design = EXCLUDED.design, updated_at = now() RETURNING id`);
      return { id: Number(own.id) };
    }
    const { rows: [row] } = input.id ? await db.execute(sql`UPDATE print_designs SET name = ${input.name}, design = ${design}::jsonb, updated_at = now() WHERE id = ${input.id} AND org_id = ${ctx.user.orgId} AND kind = ${input.group} AND base = '' RETURNING id`)
      : await db.execute(sql`INSERT INTO print_designs (org_id, kind, name, design) VALUES (${ctx.user.orgId}, ${input.group}, ${input.name}, ${design}::jsonb) RETURNING id`);
    if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'تم حذف هذا التصميم. احفظه كتصميم جديد.' });
    return { id: Number(row.id) };
  }),
  /** The program's design as it came. */
  restore: protectedProcedure.input(z.object({ base: z.string().min(1).max(20) })).mutation(async ({ ctx, input }) => {
    await db.execute(sql`DELETE FROM print_designs WHERE base = ${input.base} AND org_id = ${ctx.user.orgId}`);
    return { success: true };
  }),
  /** The company's designs as a file: one by its code, or all that it drew or changed. */
  exportFile: protectedProcedure.input(z.object({ code: z.string().max(20).optional() })).query(async ({ ctx, input }): Promise<DesignFile> => {
    const { orgId } = ctx.user; const { designs: used } = await printSettings(orgId);
    const { rows } = await db.execute(sql`SELECT id, kind, name, design, base FROM print_designs WHERE org_id = ${orgId} ORDER BY id`);
    const { rows: own } = await db.execute(sql`SELECT code, name_ar AS "nameAr", name_en AS "nameEn", field_type AS "fieldType", category FROM field_dictionary WHERE org_id = ${orgId} AND NOT is_system AND is_active`);
    const designs = rows.flatMap((row) => {
      const code = row.base ? `std-${row.base}` : `my-${row.id}`; const design = freeDesign.safeParse(row.design); if (!design.success || (input.code && input.code !== code)) return [];
      const texts = design.data.pieces.map((p) => `${p.text ?? ''} {${p.when?.field ?? ''}}`).join(' ');
      return [{ base: String(row.base), group: row.kind as DesignFile['designs'][number]['group'], name: STARTERS.find((one) => one.id === row.base)?.name ?? String(row.name), design: design.data, uses: Object.keys(used).filter((type) => used[type as PrintType] === code), fields: own.filter((one) => texts.includes(`{${one.code}}`)) as DesignFile['designs'][number]['fields'] }];
    });
    if (!designs.length) throw new TRPCError({ code: 'NOT_FOUND', message: 'لا توجد تصميمات محفوظة أو نماذج معدّلة لتصديرها' });
    return { app: DESIGN_FILE, version: DESIGN_FILE_VERSION, designs };
  }),
  /** One design of a file, so that pictures do not make a request too big. Sending it again adds nothing. */
  importOne: protectedProcedure.input(z.object({ item: z.unknown(), /** What has the same name here: replaced, or kept beside the new one. */ replace: z.boolean(), /** Print with it what it printed there. */ approve: z.boolean() })).mutation(async ({ ctx, input }) => {
    const parsed = fileDesign.safeParse(input.item); if (!parsed.success) throw new TRPCError({ code: 'BAD_REQUEST', message: 'النموذج غير صالح أو صادر من إصدار أحدث' });
    const item = parsed.data; const { orgId } = ctx.user; const design = JSON.stringify(item.design); const starter = STARTERS.find((one) => one.id === item.base && one.group === item.group);
    const done = await db.transaction(async (tx) => {
      // Two imports at once would both find the name free.
      await tx.execute(sql`SELECT id FROM organizations WHERE id = ${orgId} FOR UPDATE`);
      const blank: string[] = [];
      for (const one of item.fields) {
        const { rows } = await tx.execute(sql`INSERT INTO field_dictionary (org_id, code, name_ar, name_en, field_type, category) SELECT ${orgId}, ${one.code}, ${one.nameAr}, ${one.nameEn}, ${one.fieldType}, ${one.category} WHERE NOT EXISTS (SELECT 1 FROM field_dictionary WHERE org_id = ${orgId} AND code = ${one.code}) RETURNING id`);
        if (rows.length && one.category !== 'Payment Fields') blank.push(one.nameAr);
      }
      if (starter) {
        const { rows: [now] } = await tx.execute(sql`SELECT design = ${design}::jsonb AS same FROM print_designs WHERE org_id = ${orgId} AND base = ${starter.id}`);
        if (!now || now.same || input.replace) {
          const { rows: [plain] } = await tx.execute(sql`SELECT ${JSON.stringify(starter.design)}::jsonb = ${design}::jsonb AS same`);
          if (plain.same) await tx.execute(sql`DELETE FROM print_designs WHERE org_id = ${orgId} AND base = ${starter.id}`);
          else await tx.execute(sql`INSERT INTO print_designs (org_id, kind, name, design, base) VALUES (${orgId}, ${item.group}, ${starter.name}, ${design}::jsonb, ${starter.id}) ON CONFLICT (org_id, base) WHERE base <> '' DO UPDATE SET design = EXCLUDED.design, updated_at = now()`);
          return { code: `std-${starter.id}`, blank };
        }
      }
      const { rows: mine } = await tx.execute(sql`SELECT id, name, design = ${design}::jsonb AS same FROM print_designs WHERE org_id = ${orgId} AND kind = ${item.group} AND base = '' ORDER BY updated_at DESC, id DESC`);
      const named = (name: string) => mine.filter((one) => one.name === name); let name = item.name;
      for (let copy = 2; ; copy++) {
        const there = named(name); const same = there.find((one) => one.same); if (same) return { code: `my-${same.id}`, blank };
        if (!there.length) break;
        if (input.replace) { await tx.execute(sql`UPDATE print_designs SET design = ${design}::jsonb, updated_at = now() WHERE id = ${Number(there[0].id)} AND org_id = ${orgId}`); return { code: `my-${there[0].id}`, blank }; }
        name = `${item.name.slice(0, 92)} (${copy})`;
      }
      const { rows: [made] } = await tx.execute(sql`INSERT INTO print_designs (org_id, kind, name, design) VALUES (${orgId}, ${item.group}, ${name}, ${design}::jsonb) RETURNING id`);
      return { code: `my-${made.id}`, blank };
    });
    const uses = (groupOf(item.group).types as readonly string[]).filter((type) => item.uses.includes(type));
    if (input.approve && uses.length) await chooseDesigns(orgId, Object.fromEntries(uses.map((type) => [type, done.code])) as Designs);
    return done;
  }),
  remove: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    await db.execute(sql`DELETE FROM print_designs WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`);
    return { success: true };
  }),
});
