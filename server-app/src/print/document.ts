import { sql } from 'drizzle-orm';
import { footHtml, signaturesFor } from '../../../client-app/src/shared/lib/signatures.js';
import { z } from 'zod';
import { designPage, groupFor } from '../../../client-app/src/shared/lib/freeDesign.js';
import { db } from '../db.js';
import { fillCodes, freeData, freeDesignOf, isFree } from './free.js';
import { SHIPPED } from '../routers/documentTemplates.js';
import { purchaseScreen, salesScreen, type ScreenKey } from '../lib/permissions.js';
import { companyOf, documentValues, printedBy, PRINT_TYPES, type PrintType } from './data.js';
import { designOf, printOptions, printPage, type Printed, type PrintOptions } from './library.js';

/** A stored document with its design: for the print window, messages and the customer's page. */

export const printTypes = Object.keys(PRINT_TYPES) as [PrintType, ...PrintType[]];
export const designsSchema = z.partialRecord(z.enum(printTypes), z.string().max(20)).superRefine((designs, ctx) => {
  for (const [type, code] of Object.entries(designs)) if (code && !isFree(code) && !designOf(code)?.types.includes(type)) ctx.addIssue({ code: 'custom', message: `النموذج ${code} غير مخصص لـ«${PRINT_TYPES[type as PrintType]}»` });
});
export type Designs = z.infer<typeof designsSchema>;
/** One set that goes together, for who has chosen nothing. */
export const STANDARD: Designs = {
  out_invoice: 'std-gold', out_refund: 'std-gold', quotation: 'std-gold', sale_order: 'std-gold', in_invoice: 'std-gold', in_refund: 'std-gold', purchase_order: 'std-gold', payment_in: 'std-voucher', payment_out: 'std-voucher', journal_entry: 'std-journal', pos_receipt: 'std-receipt', picking_in: 'std-stock', picking_out: 'std-stock', picking_int: 'std-stock', confirmation: 'confirm1',
};
/** What the template designer draws, by its names. */
const DESIGNER: Partial<Record<PrintType, string>> = { out_invoice: 'sales_invoice', out_refund: 'sales_return', in_invoice: 'purchase_invoice', in_refund: 'purchase_return', purchase_order: 'purchase_order', payment_in: 'receipt_voucher', payment_out: 'payment_voucher' };
/** The documents whose template someone made or changed in the designer: these keep it until a design is chosen. */
async function drawnByHand(orgId: number): Promise<Designs> {
  const { rows } = await db.execute(sql`SELECT doc_type, code, layout_json, updated_at > created_at + interval '1 minute' AS changed FROM document_templates WHERE org_id = ${orgId} AND is_default AND is_active`);
  const own = new Set(rows.filter((t) => { const shipped = SHIPPED[t.doc_type as string]; return t.layout_json && t.layout_json !== shipped?.layout && (t.code !== shipped?.code || t.changed); }).map((t) => t.doc_type));
  return Object.fromEntries(Object.entries(DESIGNER).filter(([, name]) => own.has(name)).map(([type]) => [type, '']));
}
/** Only what was chosen; '' is the designer's template. */
export async function chosenDesigns(orgId: number): Promise<Designs> {
  const { rows: [row] } = await db.execute(sql`SELECT designs FROM print_settings WHERE org_id = ${orgId}`);
  const designs = designsSchema.safeParse(row?.designs ?? {}); return designs.success ? designs.data : {};
}
export async function chooseDesigns(orgId: number, input: Designs): Promise<void> {
  const value = JSON.stringify({ ...(await chosenDesigns(orgId)), ...input });
  await db.execute(sql`INSERT INTO print_settings (org_id, designs) VALUES (${orgId}, ${value}::jsonb) ON CONFLICT (org_id) DO UPDATE SET designs = EXCLUDED.designs`);
}
export async function printSettings(orgId: number): Promise<{ designs: Designs; options: PrintOptions }> {
  const { rows: [row] } = await db.execute(sql`SELECT options FROM print_settings WHERE org_id = ${orgId}`);
  const options = printOptions.safeParse(row?.options ?? {});
  return { designs: { ...STANDARD, ...(await drawnByHand(orgId)), ...(await chosenDesigns(orgId)) }, options: options.success ? options.data : printOptions.parse({}) };
}

export const documentRef = z.object({ kind: z.enum(['sale', 'purchase', 'stock', 'receipt', 'payment', 'journal', 'customer', 'supplier']), id: z.number().int().positive(), /** The 80 mm receipt of a sale. */ receipt: z.boolean().default(false), toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });
export type DocumentRef = z.infer<typeof documentRef>;
type Found = { type: PrintType; screen: ScreenKey; branch: number | null; bookDesign: string; /** The book's other design, one press away in the print window. */ second: string; draft: boolean; number: string };
const TABLES = { sale: 'sales_invoices', purchase: 'purchase_invoices', stock: 'stock_vouchers', receipt: 'receipt_vouchers', payment: 'payment_vouchers', journal: 'journal_entries', customer: 'customers', supplier: 'suppliers' };

/** What it is, and the right and branch it belongs to. */
export async function findDocument(orgId: number, ref: DocumentRef): Promise<Found | null> {
  const { rows: [d] } = await db.execute(sql`SELECT to_jsonb(d) AS d, b.print_template AS book, b.print_template_2 AS second FROM ${sql.identifier(TABLES[ref.kind])} d LEFT JOIN document_journals b ON b.id = (to_jsonb(d) ->> 'journal_id')::int AND b.org_id = d.org_id WHERE d.id = ${ref.id} AND d.org_id = ${orgId}`);
  if (!d) return null;
  const row = d.d as Record<string, any>; const base = { branch: row.warehouse_id ?? null, bookDesign: String(d.book ?? ''), second: String(d.second ?? ''), draft: row.status === 'draft', number: String(row.invoice_number ?? row.voucher_number ?? row.entry_number ?? row.name ?? '') };
  switch (ref.kind) {
    case 'sale': return { ...base, screen: salesScreen(row.invoice_type), type: ref.receipt && row.invoice_type === 'sale' ? 'pos_receipt' : ({ return: 'out_refund', credit_note: 'out_refund', quote: 'quotation', order: 'sale_order' } as Record<string, PrintType>)[row.invoice_type] ?? 'out_invoice' };
    case 'purchase': return { ...base, screen: purchaseScreen(row.invoice_type), type: row.invoice_type === 'return' ? 'in_refund' : row.invoice_type === 'invoice' ? 'in_invoice' : 'purchase_order' };
    case 'stock': return { ...base, screen: `stock_${row.type}` as ScreenKey, type: row.type === 'receipt' ? 'picking_in' : row.type === 'issue' ? 'picking_out' : 'picking_int' };
    case 'receipt': return { ...base, screen: 'receipt_voucher', type: 'payment_in' };
    case 'payment': return { ...base, screen: 'payment_voucher', type: 'payment_out' };
    case 'journal': return { ...base, screen: 'journal_entry', type: 'journal_entry' };
    default: return { ...base, screen: ref.kind === 'customer' ? 'customers' : 'suppliers', type: 'confirmation' };
  }
}

/** The short number a customer is called by, when the register prints it: the kitchen's ticket, or in a store the day's count. */
async function orderNumber(orgId: number, invoiceId: number): Promise<string> {
  const { rows: [o] } = await db.execute(sql`SELECT r.settings ->> 'kitchen' = 'true' AS kitchen, (SELECT min(k.number) FROM pos_tickets k WHERE k.order_uuid = o.uuid AND NOT k.hidden) AS ticket, (SELECT count(*) FROM pos_orders x JOIN pos_sessions z ON z.id = x.session_id JOIN sales_invoices i ON i.id = x.invoice_id WHERE z.register_id = r.id AND x.day = o.day AND x.state = 'paid' AND i.invoice_type = 'sale' AND x.invoice_id <= o.invoice_id) AS nth FROM pos_orders o JOIN pos_sessions s ON s.id = o.session_id JOIN pos_registers r ON r.id = s.register_id WHERE o.invoice_id = ${invoiceId} AND o.org_id = ${orgId} AND r.settings ->> 'receiptOrderNo' = 'true'`);
  return o ? String((o.kitchen ? o.ticket : o.nth) ?? '') : '';
}
const withOrderNumber = (html: string, number: string) => (number ? html.replace(/<body[^>]*>/, (body) => `${body}<div style="text-align:center;font:bold 22px Tahoma;border:2px solid #000;margin:0 0 6px;padding:4px">رقم الطلب ${number}</div>`) : html);

/** null: it has the designer's template, which the screen draws. `design` tries another without saving it. */
export async function printDocument(orgId: number, user: { name?: string | null }, ref: DocumentRef, found: Found, design?: string): Promise<(Printed & { design: string; type: PrintType; number: string; branch: number | null; second: string }) | null> {
  const { designs, options } = await printSettings(orgId); const { type } = found;
  const fits = (one?: string) => !!one && !!designOf(one)?.types.includes(type);
  // A book may name a template of the old designer instead.
  let code = [design, found.bookDesign].find((one) => one && (isFree(one) || fits(one))) ?? (found.bookDesign && DESIGNER[type] ? '' : designs[type]);
  const ours = async (one?: string) => { const free = await freeDesignOf(orgId, one); return free && free.group === groupFor(type) ? free : null; }; let own = await ours(code);
  // A design of the user that was deleted: back to the usual one.
  if (isFree(code) && !own) own = await ours(code = STANDARD[type]);
  const second = found.second !== code && (fits(found.second) || await ours(found.second)) ? found.second : '';
  if (!code) return null;
  const company = await companyOf(orgId, options); const values = await documentValues(orgId, company, type, ref.id, { supplier: ref.kind === 'supplier', toDate: ref.toDate });
  if (!values) return null;
  const data = await freeData(orgId, type, { ...values, ...printedBy(user) }, company);
  const order = type === 'pos_receipt' ? await orderNumber(orgId, ref.id) : '';
  if (own && code) { const drawn = designPage(own.design, data, { title: found.number, draft: found.draft && options.draftWord, foot: own.group === 'receipt' ? '' : footHtml({ signs: signaturesFor(company.signatures, type) }) }); return { ...drawn, html: withOrderNumber(drawn.html, order), design: code, type, number: found.number, branch: found.branch, second }; }
  const printed = printPage(code, { ...values, ...printedBy(user) }, options, { title: found.number, draft: found.draft, stamp: company.stamp, signs: signaturesFor(company.signatures, type) });
  return { ...printed, html: withOrderNumber(fillCodes(printed.html, data.fields), order), design: code, type, number: found.number, branch: found.branch, second };
}
