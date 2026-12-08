import { TRPCError } from '@trpc/server';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { groupOf } from '../../../client-app/src/shared/lib/freeDesign.js';
import { db } from '../db.js';
import { companyOf, printedBy, sampleValues, type PrintType } from '../print/data.js';
import { printSettings } from '../print/document.js';
import { freeData, freeDesign, freeGroup } from '../print/free.js';
import { protectedProcedure, router } from '../trpc.js';

const id = z.number().int().positive();
export const printDesignsRouter = router({
  /** The company's own name, logo and stamp over sample documents, for the designer. */
  sample: protectedProcedure.input(z.object({ group: freeGroup })).query(async ({ ctx, input }) => {
    const company = await companyOf(ctx.user.orgId, (await printSettings(ctx.user.orgId)).options); const type = groupOf(input.group).types[0] as PrintType;
    const data = freeData(type, { ...(await sampleValues(company, type)), ...printedBy(ctx.user) }, company);
    // Figures of a real size, and what is often long or missing.
    return { ...data, fields: { ...data.fields, notes: data.fields.notes || 'البضاعة المباعة ترد خلال 7 أيام', company_vat: data.fields.company_vat || '300000000000003', company_cr: data.fields.company_cr || '1010000000', company_phone: data.fields.company_phone || '0500000000', company_address: data.fields.company_address || 'الرياض، حي العليا' } };
  }),
  save: protectedProcedure.input(z.object({ id: id.optional(), group: freeGroup, name: z.string().trim().min(1, 'اكتب اسم التصميم').max(100), design: freeDesign })).mutation(async ({ ctx, input }) => {
    const design = JSON.stringify(input.design);
    const { rows: [row] } = input.id ? await db.execute(sql`UPDATE print_designs SET name = ${input.name}, design = ${design}::jsonb, updated_at = now() WHERE id = ${input.id} AND org_id = ${ctx.user.orgId} AND kind = ${input.group} RETURNING id`)
      : await db.execute(sql`INSERT INTO print_designs (org_id, kind, name, design) VALUES (${ctx.user.orgId}, ${input.group}, ${input.name}, ${design}::jsonb) RETURNING id`);
    if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'التصميم ده اتحذف. احفظه كتصميم جديد.' });
    return { id: Number(row.id) };
  }),
  remove: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    await db.execute(sql`DELETE FROM print_designs WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`);
    return { success: true };
  }),
});
