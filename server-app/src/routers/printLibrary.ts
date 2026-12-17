import { TRPCError } from '@trpc/server';
import { sql } from 'drizzle-orm';
import { footHtml, readSignatures, signaturesFor } from '../../../client-app/src/shared/lib/signatures.js';
import { z } from 'zod';
import { designPage, groupFor, groupOf, type Design, type Group } from '../../../client-app/src/shared/lib/freeDesign.js';
import { fillCodes, freeData, freeDesign, freeDesignOf, isFree } from '../print/free.js';
import { STARTERS } from '../../../client-app/src/shared/lib/freeDesignStarters.js';
import { protectedProcedure, router } from '../trpc.js';
import { db } from '../db.js';
import { can, forbid, isAdmin, rightsOf, SCREENS, worksIn } from '../lib/permissions.js';
import { companyOf, printedBy, PRINT_TYPES, sampleValues } from '../print/data.js';
import { chooseDesigns, designsSchema, documentRef, findDocument, printDocument, printSettings, printTypes, receiptText, STANDARD } from '../print/document.js';
import { DESIGNS, designOf, printOptions, printPage, withFonts } from '../print/library.js';
import { pdfOf } from '../services/pdf.js';

export const printLibraryRouter = router({
  catalogue: protectedProcedure.query(async ({ ctx }) => {
    const { rows } = await db.execute(sql`SELECT id, kind, name, design, base FROM print_designs WHERE org_id = ${ctx.user.orgId} ORDER BY id DESC`);
    const mine = rows.filter((row) => !row.base).flatMap((row) => { const free = freeDesign.safeParse(row.design); return free.success ? [{ code: `my-${row.id}`, name: String(row.name), category: 'mine' as const, changed: false, picture: '', types: [...groupOf(row.kind as Group).types] as string[], paper: free.data.paper as string, free: free.data as Design | null }] : []; });
    const standard = STARTERS.map((one) => { const own = freeDesign.safeParse(rows.find((row) => row.base === one.id)?.design); return { code: `std-${one.id}`, name: one.name, category: 'standard' as const, changed: own.success, picture: '', types: [...groupOf(one.group).types] as string[], paper: one.design.paper as string, free: (own.success ? own.data : one.design) as Design | null }; });
    return {
      types: printTypes.map((type) => ({ type, label: PRINT_TYPES[type] })),
      designs: [...mine, ...standard, ...DESIGNS.map(({ code, category, picture, types, paper }) => ({ code, name: code, category, changed: false, picture, types: types.filter((type) => type in PRINT_TYPES) as string[], paper: `${paper.size}${paper.landscape ? ' بالعرض' : ''}`, free: null as Design | null }))],
    };
  }),
  settings: protectedProcedure.query(async ({ ctx }) => ({ ...(await printSettings(ctx.user.orgId)), standard: STANDARD })),
  saveDesigns: protectedProcedure.input(designsSchema).mutation(async ({ ctx, input }) => {
    for (const [type, code] of Object.entries(input)) if (isFree(code) && (await freeDesignOf(ctx.user.orgId, code))?.group !== groupFor(type)) throw new TRPCError({ code: 'BAD_REQUEST', message: 'التصميم لا يناسب هذا المستند أو تم حذفه' });
    await chooseDesigns(ctx.user.orgId, input);
    return { success: true };
  }),
  saveOptions: protectedProcedure.input(printOptions).mutation(async ({ ctx, input }) => {
    await db.execute(sql`INSERT INTO print_settings (org_id, options) VALUES (${ctx.user.orgId}, ${JSON.stringify(input)}::jsonb) ON CONFLICT (org_id) DO UPDATE SET options = EXCLUDED.options`);
    return { success: true };
  }),
  /** A design with sample data, and options and signatures that need not be saved. Without a design, the document's own. */
  preview: protectedProcedure.input(z.object({ design: z.string().max(20).optional(), signatures: z.unknown().optional(), type: z.enum(printTypes).optional(), options: printOptions.optional() })).mutation(async ({ ctx, input }) => {
    const own = input.design || !input.type ? undefined : (await printSettings(ctx.user.orgId)).designs[input.type] || STANDARD[input.type];
    const free = await freeDesignOf(ctx.user.orgId, input.design ?? own) ?? (input.type && isFree(own) ? await freeDesignOf(ctx.user.orgId, STANDARD[input.type]) : null);
    if (free) {
      const type = (input.type && groupFor(input.type) === free.group ? input.type : groupOf(free.group).types[0]) as (typeof printTypes)[number]; const company = await companyOf(ctx.user.orgId, (await printSettings(ctx.user.orgId)).options);
      return designPage(free.design, await freeData(ctx.user.orgId, type, { ...(await sampleValues(company, type)), ...printedBy(ctx.user) }, company), { title: free.name, foot: free.group === 'receipt' ? '' : footHtml({ signs: signaturesFor(input.signatures ? readSignatures(input.signatures) : company.signatures, type) }) });
    }
    const design = designOf(input.design ?? own ?? ''); const type = input.type && design?.types.includes(input.type) ? input.type : design?.types.find((one) => one in PRINT_TYPES && !['quotation', 'sale_order'].includes(one)) as typeof input.type;
    if (!design || !type) throw new TRPCError({ code: 'NOT_FOUND', message: 'النموذج غير موجود في المكتبة' });
    const options = input.options ?? (await printSettings(ctx.user.orgId)).options; const company = await companyOf(ctx.user.orgId, options);
    const values = { ...(await sampleValues(company, type)), ...printedBy(ctx.user) };
    const printed = printPage(design.code, values, options, { title: design.code, stamp: company.stamp, signs: signaturesFor(input.signatures ? readSignatures(input.signatures) : company.signatures, type) });
    return { ...printed, html: fillCodes(printed.html, (await freeData(ctx.user.orgId, type, values, company)).fields) };
  }),
  document: protectedProcedure.input(documentRef.extend({ design: z.string().max(20).optional() })).query(async ({ ctx, input }) => {
    const found = await findDocument(ctx.user.orgId, input);
    if (!found || (found.branch && !await worksIn(ctx.user, found.branch))) throw new TRPCError({ code: 'NOT_FOUND', message: 'المستند غير موجود' });
    const rights = isAdmin(ctx.user) ? null : await rightsOf(ctx.user);
    if (rights && !can(rights, found.screen, 'print') && !(found.type === 'confirmation' && can(rights, 'reports', 'view'))) throw forbid(`ليس لديك صلاحية «طباعة» في «${SCREENS[found.screen][1]}»`);
    return printDocument(ctx.user.orgId, ctx.user, input, found, input.design);
  }),
  /** A receipt as plain text and numbers, for a printer that prints its own letters. */
  receiptText: protectedProcedure.input(documentRef).query(async ({ ctx, input }) => {
    const found = await findDocument(ctx.user.orgId, input);
    if (!found || (found.branch && !await worksIn(ctx.user, found.branch))) throw new TRPCError({ code: 'NOT_FOUND', message: 'المستند غير موجود' });
    const rights = isAdmin(ctx.user) ? null : await rightsOf(ctx.user);
    if (rights && !can(rights, found.screen, 'print')) throw forbid(`ليس لديك صلاحية «طباعة» في «${SCREENS[found.screen][1]}»`);
    return receiptText(ctx.user.orgId, ctx.user, input, found);
  }),
  /** The printed page as a PDF file, to save without a printer. */
  pdf: protectedProcedure.input(documentRef).mutation(async ({ ctx, input }) => {
    const found = await findDocument(ctx.user.orgId, input);
    if (!found || (found.branch && !await worksIn(ctx.user, found.branch))) throw new TRPCError({ code: 'NOT_FOUND', message: 'المستند غير موجود' });
    const rights = isAdmin(ctx.user) ? null : await rightsOf(ctx.user);
    if (rights && !can(rights, found.screen, 'print')) throw forbid(`ليس لديك صلاحية «طباعة» في «${SCREENS[found.screen][1]}»`);
    const printed = await printDocument(ctx.user.orgId, ctx.user, input, found);
    if (!printed) throw new TRPCError({ code: 'BAD_REQUEST', message: 'تصميم هذا المستند يُرسم في الشاشة: اطبعه من «A4» واختر «حفظ كـ PDF».' });
    const file = await pdfOf(withFonts(printed.html)).catch((error: Error) => { throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: `تعذر إنشاء ملف PDF: ${error.message}` }); });
    return { name: `${(found.number || 'مستند').replace(/[\\/:*?"<>|]+/g, '-')}.pdf`, data: file.toString('base64') };
  }),
});
