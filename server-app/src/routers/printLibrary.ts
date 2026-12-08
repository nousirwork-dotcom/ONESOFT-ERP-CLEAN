import { TRPCError } from '@trpc/server';
import { sql } from 'drizzle-orm';
import { readSignatures, signaturesFor } from '../../../client-app/src/shared/lib/signatures.js';
import { z } from 'zod';
import { protectedProcedure, router } from '../trpc.js';
import { db } from '../db.js';
import { can, forbid, isAdmin, rightsOf, SCREENS, worksIn } from '../lib/permissions.js';
import { companyOf, printedBy, PRINT_TYPES, sampleValues } from '../print/data.js';
import { chosenDesigns, designsSchema, documentRef, findDocument, printDocument, printSettings, printTypes, STANDARD } from '../print/document.js';
import { DESIGNS, designOf, printOptions, printPage } from '../print/library.js';

export const printLibraryRouter = router({
  catalogue: protectedProcedure.query(() => ({
    types: printTypes.map((type) => ({ type, label: PRINT_TYPES[type] })),
    designs: DESIGNS.map(({ code, category, picture, types, paper }) => ({ code, category, picture, types: types.filter((type) => type in PRINT_TYPES), paper: `${paper.size}${paper.landscape ? ' بالعرض' : ''}` })),
  })),
  settings: protectedProcedure.query(({ ctx }) => printSettings(ctx.user.orgId)),
  saveDesigns: protectedProcedure.input(designsSchema).mutation(async ({ ctx, input }) => {
    const value = JSON.stringify({ ...(await chosenDesigns(ctx.user.orgId)), ...input });
    await db.execute(sql`INSERT INTO print_settings (org_id, designs) VALUES (${ctx.user.orgId}, ${value}::jsonb) ON CONFLICT (org_id) DO UPDATE SET designs = EXCLUDED.designs`);
    return { success: true };
  }),
  saveOptions: protectedProcedure.input(printOptions).mutation(async ({ ctx, input }) => {
    await db.execute(sql`INSERT INTO print_settings (org_id, options) VALUES (${ctx.user.orgId}, ${JSON.stringify(input)}::jsonb) ON CONFLICT (org_id) DO UPDATE SET options = EXCLUDED.options`);
    return { success: true };
  }),
  /** A design with sample data, and options and signatures that need not be saved. Without a design, the document's own. */
  preview: protectedProcedure.input(z.object({ design: z.string().max(20).optional(), signatures: z.unknown().optional(), type: z.enum(printTypes).optional(), options: printOptions.optional() })).mutation(async ({ ctx, input }) => {
    const own = input.design || !input.type ? undefined : (await printSettings(ctx.user.orgId)).designs[input.type] || STANDARD[input.type];
    const design = designOf(input.design ?? own ?? ''); const type = input.type && design?.types.includes(input.type) ? input.type : design?.types.find((one) => one in PRINT_TYPES && !['quotation', 'sale_order'].includes(one)) as typeof input.type;
    if (!design || !type) throw new TRPCError({ code: 'NOT_FOUND', message: 'النموذج غير موجود في المكتبة' });
    const options = input.options ?? (await printSettings(ctx.user.orgId)).options; const company = await companyOf(ctx.user.orgId, options);
    return printPage(design.code, { ...(await sampleValues(company, type)), ...printedBy(ctx.user) }, options, { title: design.code, stamp: company.stamp, signs: signaturesFor(input.signatures ? readSignatures(input.signatures) : company.signatures, type) });
  }),
  document: protectedProcedure.input(documentRef.extend({ design: z.string().max(20).optional() })).query(async ({ ctx, input }) => {
    const found = await findDocument(ctx.user.orgId, input);
    if (!found || (found.branch && !await worksIn(ctx.user, found.branch))) throw new TRPCError({ code: 'NOT_FOUND', message: 'المستند غير موجود' });
    const rights = isAdmin(ctx.user) ? null : await rightsOf(ctx.user);
    if (rights && !can(rights, found.screen, 'print') && !(found.type === 'confirmation' && can(rights, 'reports', 'view'))) throw forbid(`ليس لديك صلاحية «طباعة» في «${SCREENS[found.screen][1]}»`);
    return printDocument(ctx.user.orgId, ctx.user, input, found, input.design);
  }),
});
