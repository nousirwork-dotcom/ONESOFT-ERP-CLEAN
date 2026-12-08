import { TRPCError } from '@trpc/server';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { codesOf, DOC_CODES, PRINT_FIELDS } from '../../../client-app/src/shared/lib/fieldCodes.js';
import { STARTERS } from '../../../client-app/src/shared/lib/freeDesignStarters.js';
import { groupOf } from '../../../client-app/src/shared/lib/freeDesign.js';
import { db } from '../db.js';
import { companyOf, printedBy, sampleValues, type PrintType } from '../print/data.js';
import { printSettings } from '../print/document.js';
import { dictionary, freeData, freeDesign, freeGroup } from '../print/free.js';
import { protectedProcedure, router } from '../trpc.js';

const id = z.number().int().positive();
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
  remove: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    await db.execute(sql`DELETE FROM print_designs WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`);
    return { success: true };
  }),
});
