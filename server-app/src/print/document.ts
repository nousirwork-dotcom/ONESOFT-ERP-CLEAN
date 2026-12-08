import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db.js';
import { purchaseScreen, salesScreen, type ScreenKey } from '../lib/permissions.js';
import { companyOf, documentValues, printedBy, PRINT_TYPES, type PrintType } from './data.js';
import { designOf, printOptions, printPage, type Printed, type PrintOptions } from './library.js';

/** A stored document with its design: for the print window, messages and the customer's page. */

export const printTypes = Object.keys(PRINT_TYPES) as [PrintType, ...PrintType[]];
export const designsSchema = z.partialRecord(z.enum(printTypes), z.string().max(20)).superRefine((designs, ctx) => {
  for (const [type, code] of Object.entries(designs)) if (code && !designOf(code)?.types.includes(type)) ctx.addIssue({ code: 'custom', message: `النموذج ${code} مش لـ«${PRINT_TYPES[type as PrintType]}»` });
});
export type Designs = z.infer<typeof designsSchema>;
/** These had no printing of their own before the library. */
const STANDARD: Designs = { quotation: 'os53', sale_order: 'os53', pos_receipt: 'pos2', picking_in: 'stin1', picking_out: 'stout1', picking_int: 'stint1', confirmation: 'confirm1' };
export async function printSettings(orgId: number): Promise<{ designs: Designs; options: PrintOptions }> {
  const { rows: [row] } = await db.execute(sql`SELECT designs, options FROM print_settings WHERE org_id = ${orgId}`);
  const designs = designsSchema.safeParse(row?.designs ?? {}); const options = printOptions.safeParse(row?.options ?? {});
  return { designs: { ...STANDARD, ...(designs.success ? designs.data : {}) }, options: options.success ? options.data : printOptions.parse({}) };
}

export const documentRef = z.object({ kind: z.enum(['sale', 'purchase', 'stock', 'receipt', 'payment', 'journal', 'customer', 'supplier']), id: z.number().int().positive(), /** The 80 mm receipt of a sale. */ receipt: z.boolean().default(false), toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });
export type DocumentRef = z.infer<typeof documentRef>;
type Found = { type: PrintType; screen: ScreenKey; branch: number | null; bookDesign: string; draft: boolean; number: string };
const TABLES = { sale: 'sales_invoices', purchase: 'purchase_invoices', stock: 'stock_vouchers', receipt: 'receipt_vouchers', payment: 'payment_vouchers', journal: 'journal_entries', customer: 'customers', supplier: 'suppliers' };

/** What it is, and the right and branch it belongs to. */
export async function findDocument(orgId: number, ref: DocumentRef): Promise<Found | null> {
  const { rows: [d] } = await db.execute(sql`SELECT to_jsonb(d) AS d, (SELECT j.print_template FROM document_journals j WHERE j.id = (to_jsonb(d) ->> 'journal_id')::int AND j.org_id = d.org_id) AS book FROM ${sql.identifier(TABLES[ref.kind])} d WHERE d.id = ${ref.id} AND d.org_id = ${orgId}`);
  if (!d) return null;
  const row = d.d as Record<string, any>; const base = { branch: row.warehouse_id ?? null, bookDesign: String(d.book ?? ''), draft: row.status === 'draft', number: String(row.invoice_number ?? row.voucher_number ?? row.entry_number ?? row.name ?? '') };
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

/** null: no design is chosen, so the screen prints it as before. `design` tries another without saving it. */
export async function printDocument(orgId: number, user: { name?: string | null }, ref: DocumentRef, found: Found, design?: string): Promise<(Printed & { design: string; type: PrintType; number: string; branch: number | null }) | null> {
  const { designs, options } = await printSettings(orgId); const { type } = found;
  const code = [design, found.bookDesign, designs[type]].find((one) => one && designOf(one)?.types.includes(type));
  if (!code) return null;
  const company = await companyOf(orgId, options); const values = await documentValues(orgId, company, type, ref.id, { supplier: ref.kind === 'supplier', toDate: ref.toDate });
  if (!values) return null;
  const printed = printPage(code, { ...values, ...printedBy(user) }, options, { title: found.number, draft: found.draft, stamp: company.stamp, signature: company.signature });
  return { ...printed, design: code, type, number: found.number, branch: found.branch };
}
