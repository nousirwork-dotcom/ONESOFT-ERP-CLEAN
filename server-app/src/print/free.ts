import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { BANDS, CONDITIONS, DASHES, FONTS, groupFor, GROUPS, KINDS, PAID_STATES, PAPERS, type Design, type DesignData, type Group } from '../../../client-app/src/shared/lib/freeDesign.js';
import { STARTERS } from '../../../client-app/src/shared/lib/freeDesignStarters.js';
import { asCodes, codesOf, DOC_CODES, NEVER_PRINTED } from '../../../client-app/src/shared/lib/fieldCodes.js';
import { db } from '../db.js';
import type { Company, PrintType } from './data.js';

/** The program's designs ("std-<name>"), which a user may change, and the user's own ("my-<id>"), beside the library's. */

const keys = <T extends object>(value: T) => Object.keys(value) as [keyof T & string, ...Array<keyof T & string>];
const mm = (least: number, most: number) => z.number().min(least).max(most);
const colour = z.string().regex(/^(main|#[\da-f]{3,8})$/i, 'اللون غير صحيح').optional();
export const freeGroup = z.enum([...keys(GROUPS), 'receipt']);
export const freeDesign = z.object({
  paper: z.enum(keys(PAPERS)), landscape: z.boolean(), font: z.enum(keys(FONTS)), color: z.string().regex(/^#[\da-f]{3,8}$/i, 'اللون غير صحيح'), rows: z.number().int().min(0).max(60), arabicDigits: z.boolean().optional(),
  bands: z.object({ header: mm(0, 280), columns: mm(0, 60), line: mm(0, 120), footer: mm(0, 250) }),
  pieces: z.array(z.object({
    id: z.string().max(40), band: z.enum(keys(BANDS)), kind: z.enum(keys(KINDS)), x: mm(-50, 400), y: mm(-50, 400), w: mm(0.1, 400), h: mm(0.1, 400), text: z.string().max(3000).optional(), size: mm(4, 80).optional(), bold: z.boolean().optional(), align: z.enum(['right', 'center', 'left']).optional(), top: z.boolean().optional(),
    color: colour, fill: colour, edge: colour, border: mm(0, 5).optional(), src: z.string().max(3_000_000, 'الصورة كبيرة').regex(/^data:image\/(png|jpe?g|webp|svg\+xml);base64,[A-Za-z\d+/=]+$/, 'الصورة غير صالحة').optional(),
    font: z.enum(keys(FONTS)).optional(), italic: z.boolean().optional(), underline: z.boolean().optional(), spacing: mm(0.5, 5).optional(), dash: z.enum(keys(DASHES)).optional(), radius: mm(0, 200).optional(), angle: mm(-360, 360).optional(), opacity: mm(0, 100).optional(), group: z.string().max(40).optional(),
    when: z.object({ field: z.string().max(60), is: z.enum(keys(CONDITIONS)), value: z.string().max(200).optional(), close: z.boolean().optional() }).optional(),
  })).max(500, 'يتجاوز التصميم 500 عنصر'),
}) satisfies z.ZodType<Design>;

const starterOf = (code: string | undefined) => STARTERS.find((one) => `std-${one.id}` === code);
export const isFree = (code: string | undefined) => /^my-\d{1,9}$/.test(code ?? '') || !!starterOf(code);
export async function freeDesignOf(orgId: number, code: string | undefined): Promise<{ name: string; group: Group; design: Design } | null> {
  if (!isFree(code)) return null;
  const starter = starterOf(code);
  const { rows: [row] } = await db.execute(sql`SELECT name, kind, design FROM print_designs WHERE org_id = ${orgId} AND ${starter ? sql`base = ${starter.id}` : sql`base = '' AND id = ${Number(code!.slice(3))}`}`);
  const design = freeDesign.safeParse(row?.design); return design.success ? { name: String(row.name), group: (starter?.group ?? row.kind) as Group, design: design.data } : starter ?? null;
}

type Values = Record<string, any>;
const s = (value: unknown) => (value === null || value === undefined || value === false ? '' : String(value));
const amount = (value: unknown) => Number(s(value).replace(/,/g, ''));
const ISSUED: PrintType[] = ['out_invoice', 'out_refund', 'in_invoice', 'in_refund', 'pos_receipt'];
const addressOf = (p: Values | undefined) => [[p?.building, p?.street].filter(Boolean).join(' '), p?.district, p?.city, p?.zip].filter(Boolean).join(' - ');
const CODE = /\{([A-Z][A-Z0-9_]*)\}/g;
/** The dictionary's fields that print. Those of the user hold a value of their own. */
export async function dictionary(orgId: number): Promise<Array<{ code: string; name: string; category: string; value: string; system: boolean }>> {
  const { rows } = await db.execute(sql`SELECT code, name_ar, category, value, is_system FROM field_dictionary WHERE org_id = ${orgId} AND is_active ORDER BY sort_order, code`);
  return rows.filter((row) => !NEVER_PRINTED.includes(String(row.code))).map((row) => ({ code: String(row.code), name: String(row.name_ar), category: String(row.category), value: String(row.value), system: Boolean(row.is_system) }));
}
/** Codes written in a page that is already drawn, such as in the print options' texts. Words it does not know stay. */
export const fillCodes = (html: string, fields: Record<string, string>) => html.replace(CODE, (all, code) => (Object.hasOwn(fields, code) ? fields[code].replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`) : all));

/** What the library's designs get, by the short names and by the dictionary's codes. */
export async function freeData(orgId: number, type: PrintType, v: Values, company: Company): Promise<DesignData> {
  const group = groupFor(type); const co = company.values.co; const own = group === 'commercial' || group === 'receipt' ? (['in_invoice', 'in_refund', 'purchase_order'].includes(type) ? company.seller : v.seller) : company.seller;
  const party = v.party ?? v.customer ?? {}; const contact = v.party_x ?? v.cu_x ?? {};
  const fields: Values = {
    title: v.title_ar, title_en: v.title_en, number: v.invoice_no, date: v.date, notes: v.remark ?? v.narration, printed_by: v.printed_by, printed_at: v.print_dt,
    company: own?.name || company.values.company_name_ar, company_en: company.values.company_name_en === own?.name ? '' : company.values.company_name_en, company_vat: own?.vat, company_cr: company.seller.registry, company_phone: co.phone, company_email: co.email, company_address: company.contact.address,
    party_label: v.party_label_ar, party: v.party_name ?? party.name, party_vat: v.party_vat ?? party.vat, party_code: v.party_ref ?? contact.ref, party_phone: contact.mobile || contact.phone, party_address: contact.address,
    datetime: v.invoice_dt, due: v.due_date, payment: v.payment_type, warehouse: v.warehouse, salesman: v.salesman, order_ref: v.order_ref ?? v.ref, origin: v.origin_invoice, subtotal: v.before_discount, discount: v.discount, untaxed: v.untaxed, tax: v.tax, total: v.total, status: ISSUED.includes(type) && v.is_posted !== false ? PAID_STATES[!(amount(v.amount_residual) > 0) ? 0 : amount(v.amount_paid) > 0 ? 1 : 2] : '', paid: v.amount_paid, remaining: v.amount_residual, words: v.words, words_en: v.words_en, currency: v.currency_symbol, items: v.items_count, quantity: v.qty_total,
    number_label: v.no_label_ar && `${v.no_label_ar}  ${v.no_label_en}`, date_label: v.date_label_ar && `${v.date_label_ar}  ${v.date_label_en}`, supply: v.delivery_date, supply_label: v.supply_label_ar && `${v.supply_label_ar}  ${v.supply_label_en}`, reference_label: v.origin_invoice ? 'الفاتورة الأصلية  Original Invoice' : 'رقم الطلب  Order Ref', reference: v.origin_invoice || v.order_ref,
    seller: v.seller?.name, seller_vat: v.seller?.vat, seller_cr: v.seller?.registry, seller_address: addressOf(v.seller), seller_phone: v.seller_contact?.phone, buyer: v.customer?.name, buyer_vat: v.customer?.vat, buyer_code: v.cu_x?.ref, buyer_address: addressOf(v.customer), buyer_phone: v.cu_x?.mobile || v.cu_x?.phone,
    amount: v.amount, method: v.method, check_no: v.check_no, about: v.about, from: v.stock?.src, to: v.stock?.dest, kind: v.kind_ar, book: v.journal, debit: v.total_debit, credit: v.total_credit,
  };
  const rows: Values[] = group === 'stock' ? v.stock.lines.map((line: Values) => ({ ...line, unit: line.uom, qty: line.done })) : group === 'journal' ? v.lines.map((line: Values) => ({ ...line, name: line.account, note: line.label, cost: line.analytic }))
    : (v.lines ?? []).map(({ values: line }: Values) => ({ no: line.no, barcode: line.barcode, code: line.sku, full: s(line.name), name: s(line.name).replace(`[${line.sku}] `, ''), unit: line.uom, qty: line.quantity, price: line.unit_price, discount: line.discount, discount_pct: `${line.discount_pct}%`, taxable: line.taxable, tax_pct: line.tax_label, tax: line.tax_amount, total: line.total }));
  const texts = (from: Values) => Object.fromEntries(Object.entries(from).map(([key, value]) => [key, s(value)]));
  const coded = (from: Values, line: boolean) => Object.fromEntries(Object.entries(codesOf(group, line)).filter(([name]) => name in from).map(([name, code]) => [code, from[name]]));
  const purchase = ['in_invoice', 'in_refund', 'purchase_order', 'picking_in', 'payment_out'].includes(type); const both = group === 'voucher'; const person = (on: boolean) => (on ? fields : {} as Values);
  const customer = person(!purchase || both); const vendor = person(purchase || both); const [printDay = '', printTime = ''] = s(v.print_dt).split(' ');
  const codes: Record<string, string> = { ...texts(coded(fields, false)), ...texts({
    INVOICE_NO: fields.number, INVOICE_DATE: fields.date, CUSTOMER_CODE: customer.party_code, CUSTOMER_NAME: customer.party, CUSTOMER_MOBILE: customer.party_phone, CUSTOMER_PHONE: customer.party_phone, CUSTOMER_EMAIL: purchase ? '' : v.customer_email, CUSTOMER_VAT: customer.party_vat, CUSTOMER_ADDRESS: customer.party_address,
    VENDOR_CODE: vendor.party_code, VENDOR_NAME: vendor.party, VENDOR_MOBILE: vendor.party_phone, VENDOR_VAT: vendor.party_vat, PAYMENT_TOTAL: fields.paid, PRINT_DATE: printDay, PRINT_TIME: printTime,
  }) };
  const paid = (v.payment_codes ?? {}) as Record<string, string>;
  for (const one of await dictionary(orgId)) {
    // A payment method's code is what was paid with it.
    if (one.category === 'Payment Fields' && !(one.code in codes)) codes[one.code] = paid[one.code] ?? paid[one.code.replace(/_AMOUNT$/, '')] ?? paid[`${one.code}_AMOUNT`] ?? '';
    else if (!one.system && (one.value || !(one.code in codes))) codes[one.code] = one.value;
  }
  // A value may name other fields, and those may name more, but not without end.
  for (let depth = 0; depth < 3; depth++) for (const [code, value] of Object.entries(codes)) if (value.includes('{')) codes[code] = asCodes(value, DOC_CODES).replace(CODE, (all, name) => (name === code ? '' : codes[name] ?? all));
  return { fields: { ...texts(fields), ...codes }, lines: rows.map((row) => ({ ...texts(row), ...texts(coded(row, true)) })), pictures: { logo: s(company.values.company_logo), qr: s(v.qr), stamp: company.stamp } };
}
