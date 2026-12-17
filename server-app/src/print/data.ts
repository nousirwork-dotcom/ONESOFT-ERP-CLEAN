import { readSignatures, type Signature } from '../../../client-app/src/shared/lib/signatures.js';
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import { sql, type SQL } from 'drizzle-orm';
import { generateQrContent, type QrSystem } from '../../../client-app/src/shared/lib/qrUtils.js';
import { db } from '../db.js';
import { statementOf } from '../routers/partyAccounts.js';
import { baseCurrencyCode } from '../services/baseCurrency.js';
import type { PrintOptions } from './library.js';
import { amountInWords } from './words.js';

/**
 * What the designs print, shaped the way the OneSoft Document Templates module
 * gives it to them. Reading only: printing changes nothing.
 */

type Row = Record<string, any>;
type Values = Record<string, any>;
/** The documents, by the names the library uses. */
export const PRINT_TYPES = {
  out_invoice: 'فاتورة مبيعات', out_refund: 'مردود مبيعات وإشعار دائن', quotation: 'عرض سعر', sale_order: 'أمر بيع', pos_receipt: 'إيصال 80 مم لفاتورة المبيعات',
  in_invoice: 'فاتورة مشتريات', in_refund: 'مردود مشتريات', purchase_order: 'أمر شراء', picking_in: 'سند توريد أصناف', picking_out: 'سند صرف أصناف', picking_int: 'تحويل مخزني',
  payment_in: 'سند قبض', payment_out: 'سند صرف', journal_entry: 'قيد يومية', confirmation: 'مصادقة رصيد عميل أو مورد',
} as const;
export type PrintType = keyof typeof PRINT_TYPES;

const read = async (query: SQL): Promise<Row[]> => (await db.execute(query)).rows as Row[];
const s = (value: unknown) => (value === null || value === undefined ? '' : String(value).trim());
const n = (value: unknown) => Number(value) || 0;
const money = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const quantity = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const price = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const join = (parts: unknown[], by = ' - ') => parts.map((part) => (part === false ? '' : s(part))).filter(Boolean).join(by);
const slashes = (day: string) => day.replace(/-/g, '/');
const SYMBOLS: Record<string, string> = { SAR: 'ر.س', EGP: 'ج.م', AED: 'د.إ', USD: '$', EUR: '€', KWD: 'د.ك', QAR: 'ر.ق', BHD: 'د.ب', OMR: 'ر.ع', JOD: 'د.أ', YER: 'ر.ي' };
const isArabic = (value: unknown) => /[؀-ۿݐ-ݿﭐ-ﻼ]/.test(s(value));

/** No party: cash customers. */
const NOBODY = { name: '', building: '', street: '', district: '', city: '', country: '', zip: '', additional: '', vat: '', other_id: '', registry: '' };
const NO_CONTACT = { ref: '', parent: '', phone: '', mobile: '', is_company: false, class_label: '', address: '' };
const partyOf = (p: Row | undefined, name: unknown, vat: unknown) => ({ ...NOBODY, name: s(name) || s(p?.name), building: s(p?.building_number), street: s(p?.address), city: s(p?.city), country: p ? 'السعودية' : '', zip: s(p?.postal_code), additional: s(p?.additional_number) || s(p?.short_address), vat: s(vat) || s(p?.tax_number), other_id: s(p?.registration_number) || s(p?.code), registry: s(p?.registration_number) });
const contactOf = (p: Row | undefined, company: boolean) => ({ ...NO_CONTACT, ref: s(p?.code), phone: s(p?.phone), mobile: s(p?.whatsapp_phone) || s(p?.phone), is_company: company, class_label: company ? 'Company / شركة' : 'Individual / أفراد', address: join([p?.address, p?.city], '، ') });

// ── The company ───────────────────────────────────────────────────────────────

const image = (value: unknown) => (typeof value === 'string' && /^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,/.test(value) ? value : '');
function uploaded(url: unknown): string {
  const name = /^\/uploads\/([\w./-]+\.(png|jpe?g|webp|gif))$/i.exec(s(url)); if (!name || name[1].includes('..')) return '';
  const folder = process.env.UPLOADS_DIR ?? (process.platform === 'win32' ? path.join(process.env.PROGRAMDATA || 'C:\\ProgramData', 'OneSoft', 'uploads') : path.join(process.cwd(), 'uploads'));
  const file = path.join(folder, name[1]);
  return fs.existsSync(file) ? `data:image/${name[2].toLowerCase().replace('jpg', 'jpeg')};base64,${fs.readFileSync(file).toString('base64')}` : '';
}
export type Company = { values: Values; seller: Values; contact: Values; currency: string; stamp: string; signatures: Signature[] };
export async function companyOf(orgId: number, o: PrintOptions): Promise<Company> {
  const [[org], settings, currency] = await Promise.all([read(sql`SELECT * FROM organizations WHERE id = ${orgId}`), read(sql`SELECT key, value FROM app_settings WHERE org_id = ${orgId} AND key IN ('logo_stamp_settings', 'signature_settings')`), baseCurrencyCode(db, orgId)]);
  const json = (key: string): Row => { try { return JSON.parse(settings.find((row) => row.key === key)?.value ?? '{}') ?? {}; } catch { return {}; } };
  const cfg: Row = org.zatca_config ?? {}; const images = json('logo_stamp_settings');
  const name = o.nameAr || s(org.name); const nameEn = o.nameEn || s(cfg.englishName ?? cfg.businessNameEn ?? org.name_en) || name;
  const c = { vat: s(org.tax_number) || s(cfg.vatNumber), cr: s(cfg.commercialReg ?? cfg.crNumber) || s(org.commercial_reg), phone: s(cfg.phone) || s(org.phone), email: s(cfg.email) || s(org.email), street: s(cfg.street ?? cfg.streetName) || s(org.address), district: s(cfg.district), city: s(cfg.city), zip: s(cfg.postalCode), building: s(cfg.buildingNumber), additional: s(cfg.additionalNumber), country: /^(SA|Saudi)/i.test(s(cfg.country)) || !s(cfg.country) ? 'السعودية' : s(cfg.country) };
  const seller = { ...NOBODY, name, building: c.building, street: c.street, district: c.district, city: c.city, country: c.country, zip: c.zip, additional: c.additional, vat: c.vat, other_id: c.cr, registry: c.cr };
  const contact = { ...NO_CONTACT, phone: c.phone, mobile: c.phone, is_company: true, class_label: 'Company / شركة', address: join([c.street, c.district, c.city], '، ') };
  return {
    seller, contact, currency, stamp: image(images.officialStamp), signatures: readSignatures(json('signature_settings')),
    values: {
      company_name_ar: name, company_name_en: nameEn, company_logo: (!o.hideLogo && (image(images.companyLogo) || uploaded(org.theme_settings?.logo_url) || image(org.logo))) || false, is_ar: isArabic, is_ar_lang: true, seller_name: name, seller_contact: { phone: c.phone, email: c.email },
      co: {
        ...c, mobile: c.phone, fax: '', website: '', street2: c.district, tagline_ar: o.taglineAr, tagline_en: o.taglineEn, show_print_info: o.showPrintInfo, addr_street: join([c.city, c.district, c.street]), addr_national: join([c.building && `مبنى ${c.building}`, c.additional && `رقم إضافي ${c.additional}`]), addr_postal: join([c.zip && `الرمز البريدي ${c.zip}`, c.country]),
        footer: o.footer, footer_html: o.footer || false, footer_auto: { contact: join([c.email, c.phone], '  |  '), banks: '' }, banks: [],
      },
    },
  };
}
export const printedBy = (user: { name?: string | null }) => { const now = new Date(); const day = now.toLocaleDateString('en-CA'); const time = now.toTimeString().slice(0, 8); return { printed_by: s(user.name), print_dt: `${day} ${time}`, print_dt_ymd: `${slashes(day)} ${time}` }; };

// ── Invoices, orders, quotations ──────────────────────────────────────────────

type Labels = [ar: string, en: string, no: string, noEn: string, date: string, dateEn: string, due: string, dueEn: string, supply: string, supplyEn: string, pay: string, payEn: string];
const DUE = ['تاريخ الاستحقاق', 'Due Date'] as const; const SUPPLY = ['تاريخ التوريد', 'Supply Date'] as const; const PAY = ['نوع السند', 'Payment'] as const; const RECEIVED = ['تاريخ الاستلام', 'Receipt Date'] as const;
const LABELS: Record<string, Labels> = {
  sale: ['فاتورة ضريبية', 'TAX INVOICE', 'رقم الفاتورة', 'Invoice No', 'تاريخ الفاتورة', 'Invoice Date', ...DUE, ...SUPPLY, ...PAY],
  return: ['مردود مبيعات - إشعار دائن', 'SALES RETURN - CREDIT NOTE', 'رقم المردود', 'Return No', 'تاريخ المردود', 'Return Date', ...DUE, ...SUPPLY, ...PAY],
  credit_note: ['إشعار دائن', 'CREDIT NOTE', 'رقم الإشعار', 'Note No', 'تاريخ الإشعار', 'Note Date', ...DUE, ...SUPPLY, ...PAY], debit_note: ['إشعار مدين', 'DEBIT NOTE', 'رقم الإشعار', 'Note No', 'تاريخ الإشعار', 'Note Date', ...DUE, ...SUPPLY, ...PAY],
  quote: ['عرض سعر', 'QUOTATION', 'رقم العرض', 'Quotation No', 'تاريخ العرض', 'Quotation Date', 'صالح حتى', 'Valid Until', 'تاريخ التسليم', 'Delivery Date', 'شروط الدفع', 'Payment Terms'], order: ['أمر بيع', 'SALES ORDER', 'رقم الأمر', 'Order No', 'تاريخ الأمر', 'Order Date', 'صالح حتى', 'Valid Until', 'تاريخ التسليم', 'Delivery Date', 'شروط الدفع', 'Payment Terms'],
  bill: ['فاتورة مشتريات', 'VENDOR BILL', 'رقم الفاتورة', 'Bill No', 'تاريخ الفاتورة', 'Bill Date', ...DUE, ...RECEIVED, ...PAY], bill_return: ['مردود مشتريات', 'PURCHASE RETURN', 'رقم المردود', 'Return No', 'تاريخ المردود', 'Return Date', ...DUE, ...RECEIVED, ...PAY],
  purchase_order: ['أمر شراء', 'PURCHASE ORDER', 'رقم الأمر', 'Order No', 'تاريخ الأمر', 'Order Date', 'تاريخ الاستحقاق', 'Due Date', 'الاستلام المتوقع', 'Expected Arrival', 'شروط الدفع', 'Payment Terms'],
  receipt: ['سند استلام مخزني', 'GOODS RECEIPT NOTE', 'رقم السند', 'Receipt No', 'تاريخ السند', 'Date', 'تاريخ التنفيذ', 'Done On', 'المستودع', 'Warehouse', 'نوع العملية', 'Operation'], issue: ['سند صرف مخزني', 'GOODS ISSUE NOTE', 'رقم السند', 'Issue No', 'تاريخ السند', 'Date', 'تاريخ التنفيذ', 'Done On', 'المستودع', 'Warehouse', 'نوع العملية', 'Operation'],
  transfer: ['سند تحويل مخزني', 'INTERNAL TRANSFER', 'رقم السند', 'Transfer No', 'تاريخ السند', 'Date', 'تاريخ التنفيذ', 'Done On', 'المستودع', 'Warehouse', 'نوع العملية', 'Operation'],
  revaluation: ['سند تقييم المخزون', 'INVENTORY REVALUATION', 'رقم السند', 'Voucher No', 'تاريخ السند', 'Date', 'تاريخ التنفيذ', 'Done On', 'المستودع', 'Warehouse', 'نوع العملية', 'Operation'],
};
const labels = (kind: string) => {
  const v = LABELS[kind]; const stock = ['receipt', 'issue', 'transfer', 'revaluation'].includes(kind);
  return { doc_kind: kind, title_ar: v[0], title_en: v[1], no_label_ar: v[2], no_label_en: v[3], date_label_ar: v[4], date_label_en: v[5], due_label_ar: v[6], due_label_en: v[7], supply_label_ar: v[8], supply_label_en: v[9], pay_label_ar: v[10], pay_label_en: v[11], is_invoice: ['sale', 'return', 'credit_note', 'debit_note'].includes(kind), no_prices: stock, seller_label_ar: 'المورد', seller_label_en: 'Seller', buyer_label_ar: 'العميل', buyer_label_en: 'Customer' };
};

const unitTotals = (lines: Array<{ unit: string; quantity: number }>) => { const sums = new Map<string, number>(); for (const line of lines) sums.set(line.unit, (sums.get(line.unit) ?? 0) + line.quantity); return [...sums].map(([unit, sum]) => `${quantity(sum)} ${unit}`.trim()).join(' | '); };
function itemValues(item: Row, no: number): Values {
  const count = n(item.quantity); const before = count * n(item.unit_price); const discount = n(item.discount_amount); const sku = s(item.product_code); const name = s(item.product_name); const tax = n(item.tax_amount);
  return {
    no, sku, barcode: s(item.product_barcode), name: sku && !name.includes(sku) ? `[${sku}] ${name}` : name, quantity: quantity(count), unit_price: price(n(item.unit_price)), unit_price_tax: price(Math.round(n(item.unit_price) * (1 + n(item.tax_percent) / 100) * 100) / 100), discount: money(discount), taxable: money(before - discount), tax_label: `${n(item.tax_percent)}%`, discount_pct: String(Number(n(item.discount_percent).toFixed(2))), tax_amount: money(tax), total: money(before - discount + tax),
    uom: s(item.unit), uom_en: s(item.unit), before_disc: money(before), disc_amount: money(discount ? -discount : 0), after_disc: money(before - discount), name_ar: '',
  };
}

/** The invoice's code for the tax authority. A phase two invoice carries its signed one; another is never made up for it. */
export async function saleQr(orgId: number, d: Row): Promise<{ image: string | false; missing: boolean; text?: string }> {
  const [[settings], base] = await Promise.all([read(sql`SELECT country_system, custom_format FROM qr_settings WHERE org_id = ${orgId} AND is_enabled AND show_on_sales_invoice LIMIT 1`), baseCurrencyCode(db, orgId)]);
  if (!settings || d.status === 'draft' || !s(d.seller_legal_name) || !s(d.seller_tax_number)) return { image: false, missing: false };
  const zatca = settings.country_system === 'zatca'; const rate = base === 'SAR' && d.currency !== base ? n(d.base_rate) : 1;
  const content = zatca && s(d.zatca_qr_code) ? s(d.zatca_qr_code) : zatca && d.phase2 ? '' : generateQrContent(settings.country_system as QrSystem, {
    sellerName: s(d.seller_legal_name), taxNumber: s(d.seller_tax_number), invoiceDateTime: `${d.day}T${d.time}`, totalAmount: n(d.total) * rate, vatAmount: n(d.tax_amount) * rate, invoiceNumber: s(d.invoice_number), buyerName: s(d.customer_name), buyerTaxNumber: s(d.customer_tax_number),
  }, s(settings.custom_format) || undefined);
  return { image: content ? await QRCode.toDataURL(content, { scale: 8, margin: 4, errorCorrectionLevel: 'M' }) : false, missing: !content, text: content };
}

async function trade(orgId: number, company: Company, id: number, purchase: boolean): Promise<Values | null> {
  const table = sql.identifier(purchase ? 'purchase_invoices' : 'sales_invoices'); const party = sql.identifier(purchase ? 'suppliers' : 'customers'); const partyId = sql.identifier(purchase ? 'supplier_id' : 'customer_id');
  const [[d], items, methods] = await Promise.all([
    read(sql`SELECT d.*, to_char(d.invoice_date, 'YYYY-MM-DD') AS day, to_char(d.created_at, 'HH24:MI:SS') AS time, to_char(d.due_date, 'YYYY-MM-DD') AS due, w.name AS warehouse, u.name AS seller_name, j.code AS book, row_to_json(p) AS party
      ${purchase ? sql`` : sql`, o.invoice_number AS origin, j.zatca_pos_unit_id IS NOT NULL OR (d.zatca_qr_code <> '' AND d.zatca_xml <> '' AND d.zatca_hash <> '') AS phase2`}
      FROM ${table} d LEFT JOIN warehouses w ON w.id = d.warehouse_id LEFT JOIN users u ON u.id = ${purchase ? sql`d.user_id` : sql`COALESCE(d.seller_user_id, d.user_id)`} LEFT JOIN document_journals j ON j.id = d.journal_id LEFT JOIN ${party} p ON p.id = d.${partyId}
      ${purchase ? sql`` : sql`LEFT JOIN sales_invoices o ON o.id = COALESCE(d.source_document_id, d.ref_invoice_id) AND o.org_id = d.org_id`} WHERE d.id = ${id} AND d.org_id = ${orgId}`),
    read(sql`SELECT i.*, p.barcode AS product_barcode FROM ${sql.identifier(purchase ? 'purchase_invoice_items' : 'sales_invoice_items')} i LEFT JOIN products p ON p.id = i.product_id AND p.org_id = i.org_id WHERE i.invoice_id = ${id} AND i.org_id = ${orgId} ORDER BY i.sort_order, i.id`), read(sql`SELECT code, name_ar FROM payment_methods WHERE org_id = ${orgId}`),
  ]);
  if (!d) return null;
  const kind = purchase ? (d.invoice_type === 'return' ? 'bill_return' : d.invoice_type === 'invoice' ? 'bill' : 'purchase_order') : d.invoice_type;
  const paid = Object.entries((d.payment_breakdown ?? {}) as Record<string, unknown>).filter(([code, value]) => n(value) > 0 && code !== 'ACCOUNT_AMOUNT' && code !== 'ACCOUNT').map(([code, value]) => ({ name: s(methods.find((m) => m.code === code)?.name_ar) || code, value: n(value) }));
  const methodName = ({ cash: 'نقدي', bank: 'تحويل بنكي', credit: 'آجل', check: 'شيك', other: 'بطاقة' } as Row)[d.payment_method] ?? 'نقدي'; const total = n(d.total); const credit = d.payment_method === 'credit' || (d.payment_breakdown && n(d.payment_breakdown.ACCOUNT ?? d.payment_breakdown.ACCOUNT_AMOUNT) > 0.005);
  const payment = paid.length ? [...paid.map((p) => p.name), ...(credit ? ['آجل'] : [])].join(' + ') : methodName; const settled = !credit; const received = paid.length ? paid.reduce((sum, p) => sum + p.value, 0) : settled ? total : n(d.paid_amount);
  const words = amountInWords(total, s(d.currency) || company.currency); const qr = purchase || !['sale', 'return', 'credit_note', 'debit_note'].includes(kind) ? { image: false as const, missing: false } : await saleQr(orgId, d);
  const other = partyOf(d.party ?? undefined, purchase ? d.supplier_name : d.customer_name, d.customer_tax_number); const otherContact = contactOf(d.party ?? undefined, !!other.vat);
  if (!purchase && !other.name) other.name = 'عميل نقدي';
  const simplified = !purchase && kind === 'sale' && d.zatca_invoice_type !== 'standard'; const name = labels(kind);
  if (kind === 'sale') Object.assign(name, !company.seller.vat && !s(d.seller_tax_number) ? { title_ar: 'فاتورة مبيعات', title_en: 'SALES INVOICE' } : simplified ? { title_ar: 'فاتورة ضريبية مبسطة', title_en: 'SIMPLIFIED TAX INVOICE' } : {});
  const order = join([d.based_on_number ?? d.supplier_invoice_number]); const back = ['return', 'credit_note', 'bill_return'].includes(kind);
  const values: Values = {
    ...company.values, ...name, seller: { ...company.seller, ...(!purchase && s(d.seller_legal_name) ? { name: s(d.seller_legal_name), vat: s(d.seller_tax_number) || company.seller.vat } : {}) }, customer: other, cu_x: otherContact, customer_email: s(d.party?.email),
    invoice_no: s(d.invoice_number), date: d.day, date_ymd: slashes(d.day), delivery_date: d.day, due_date: s(d.due), invoice_dt: `${d.day} ${d.time}`, invoice_dt_ymd: `${slashes(d.day)} ${d.time}`, payment_type: payment, payment_type_f: payment, payment_term: payment, is_paid: settled,
    warehouse: s(d.warehouse), salesman: s(d.seller_name), remark: join([back && d.origin && `الفاتورة الأصلية: ${d.origin}`, d.notes]), is_refund: back, origin_invoice: s(d.origin), lines: items.map((item, i) => ({ type: 'product', values: itemValues(item, i + 1) })), items_count: items.length, qty_total: unitTotals(items.map((item) => ({ unit: s(item.unit), quantity: n(item.quantity) }))),
    before_discount: money(n(d.subtotal)), discount: money(n(d.discount_amount)), untaxed: money(total - n(d.tax_amount)), tax: money(n(d.tax_amount)), total: money(total), words: words.ar, words_en: words.en, currency_symbol: SYMBOLS[s(d.currency) || company.currency] ?? s(d.currency), amount_residual: money(Math.max(0, total - received)), amount_paid: money(Math.min(total, received)),
    qr: qr.image, qr_text: ('text' in qr && qr.text) || '', needs_qr_warning: qr.missing, is_posted: d.status !== 'draft', order_ref: order, customer_ref: order, delivery_refs: '', journal_code: s(d.book), shipping_address: otherContact.address, barcode: false, payments: paid.map((p) => ({ name: p.name, amount: money(p.value) })), payment_codes: d.payment_breakdown ? Object.fromEntries(Object.entries(d.payment_breakdown as Row).filter(([, value]) => n(value) > 0).map(([code, value]) => [code, money(n(value))])) : { [credit ? 'ACCOUNT' : d.payment_method === 'bank' ? 'BANK' : d.payment_method === 'cash' ? 'CASH' : 'OTHER']: money(total) }, job: {},
  };
  return purchase ? asPurchase(values, company) : { ...values, party: values.customer, party_x: values.cu_x, party_label_ar: 'العميل', party_label_en: 'Customer', party_name: other.name };
}
/** The vendor sells, the company buys. */
const asPurchase = (d: Values, company: Company): Values => ({ ...d, seller: d.customer, seller_x: d.cu_x, seller_name: d.customer.name, seller_contact: { phone: d.cu_x.phone, email: d.customer_email }, party: d.customer, party_x: d.cu_x, party_name: d.customer.name, party_label_ar: 'المورد', party_label_en: 'Supplier', customer: company.seller, cu_x: company.contact, customer_email: company.values.co.email });

// ── Stock ─────────────────────────────────────────────────────────────────────

const SIGNS: Row = { receipt: ['أمين المستودع', 'Storekeeper', 'المورد / المسلِّم', 'Delivered by', 'المعتمد', 'Approved by'], issue: ['أمين المستودع', 'Storekeeper', 'المستلم', 'Received by', 'السائق / الناقل', 'Driver'], transfer: ['المستودع المرسل', 'Sent by', 'المستودع المستلم', 'Received by', 'المعتمد', 'Approved by'] };
async function stock(orgId: number, company: Company, id: number): Promise<Values | null> {
  const [[d], items] = await Promise.all([
    read(sql`SELECT v.*, to_char(v.voucher_date, 'YYYY-MM-DD') AS day, to_char(v.posted_at, 'YYYY-MM-DD') AS done, w.name AS warehouse, t.name AS other, u.name AS user_name, row_to_json(p) AS party FROM stock_vouchers v LEFT JOIN warehouses w ON w.id = v.warehouse_id LEFT JOIN warehouses t ON t.id = v.to_warehouse_id LEFT JOIN users u ON u.id = v.user_id LEFT JOIN suppliers p ON p.id = v.supplier_id WHERE v.id = ${id} AND v.org_id = ${orgId}`),
    read(sql`SELECT * FROM stock_voucher_items WHERE voucher_id = ${id} AND org_id = ${orgId} ORDER BY sort_order, id`),
  ]);
  if (!d) return null;
  const kind = String(d.type); const code = ({ receipt: 'incoming', issue: 'outgoing' } as Row)[kind] ?? 'internal'; const partner = d.party ? { name: s(d.party.name), phone: s(d.party.phone), address: s(d.party.address), vat: s(d.party.tax_number), ref: s(d.party.code) } : false; const done = d.done || d.day;
  const lines = items.map((item, i) => ({ no: i + 1, code: s(item.product_code), name: s(item.product_name), lot: join([item.batch_number, item.expiry_date], ' / '), src: '', dest: '', uom: s(item.unit), demand: quantity(Math.abs(n(item.quantity))), done: quantity(Math.abs(n(item.quantity))) }));
  const lots = lines.some((line) => line.lot); const totals = unitTotals(items.map((item) => ({ unit: s(item.unit), quantity: Math.abs(n(item.quantity)) }))); const label = code === 'incoming' ? ['المورد', 'Vendor'] : ['الجهة', 'Contact']; const operation = LABELS[kind][0]; const note = join([d.reason, d.notes]);
  const values: Values = {
    ...company.values, ...labels(kind), seller: company.seller, customer: partner ? partyOf(d.party, d.party.name, '') : company.seller, cu_x: partner ? contactOf(d.party, true) : company.contact, customer_email: '', invoice_no: s(d.voucher_number), date: d.day, date_ymd: slashes(d.day), invoice_dt: d.day, invoice_dt_ymd: slashes(d.day), delivery_date: s(d.warehouse) || '-', due_date: done, payment_type: operation, payment_type_f: operation, payment_term: operation, is_paid: false,
    warehouse: s(d.warehouse), salesman: s(d.user_name), remark: note, is_refund: false, origin_invoice: '', items_count: lines.length, qty_total: totals, before_discount: '', discount: '0', untaxed: '', tax: '', total: '', words: '', words_en: '', currency_symbol: '', amount_residual: '', amount_paid: '', qr: false, needs_qr_warning: false, is_posted: true, order_ref: s(d.source_doc_number), customer_ref: s(d.source_doc_number), delivery_refs: '', journal_code: '', shipping_address: '', barcode: false, payments: [],
    lines: lines.map((line) => ({ type: 'product', values: { no: line.no, sku: line.code, name: line.name + (line.lot ? ` (${line.lot})` : ''), uom: line.uom, uom_en: line.uom, demand: line.demand, done: line.done, quantity: line.done, unit_price: '', discount: '', taxable: '', tax_label: '', discount_pct: '', tax_amount: '', total: '', before_disc: '', disc_amount: '0', after_disc: '', name_ar: '' } })),
    source_location: code === 'incoming' ? (partner ? partner.name : '') : s(d.warehouse), dest_location: code === 'internal' ? s(d.other) : code === 'incoming' ? s(d.warehouse) : '',
    stock: { code, is_return: false, return_of: '', operation, warehouse: s(d.warehouse), src: code === 'incoming' ? (partner ? partner.name : '-') : s(d.warehouse), dest: code === 'internal' ? s(d.other) : code === 'incoming' ? s(d.warehouse) : s(d.reason) || '-', scheduled: d.day, done_on: done, origin: s(d.source_doc_number), state: d.status === 'cancelled' ? 'ملغي' : d.is_posted ? 'مرحّل' : 'محفوظ', is_done: true, responsible: s(d.user_name), carrier: '', tracking: '', partner, partner_label_ar: label[0], partner_label_en: label[1], lines, items_count: lines.length, qty_demand: totals, qty_done: totals, has_lots: lots, show_src: false, show_dest: false, signatures: SIGNS[kind], note, widths: { no: 5, code: 12, lot: lots ? 13 : 0, src: 0, dest: 0, uom: 8, demand: 10, done: 10, desc: lots ? 42 : 55 } },
  };
  if (kind === 'receipt' && partner) return { ...asPurchase(values, company), buyer_label_ar: 'المستلم', buyer_label_en: 'Received by' };
  const place = (name: string) => ({ ...NOBODY, name }); const to = code === 'internal' ? s(d.other) : code === 'incoming' ? s(d.warehouse) : s(d.reason) || '-';
  return { ...values, seller: place(s(d.warehouse)), seller_name: s(d.warehouse), customer: place(to), seller_label_ar: 'من', seller_label_en: 'From', buyer_label_ar: 'إلى', buyer_label_en: 'To', party: place(to), party_x: NO_CONTACT, party_name: to, party_label_ar: 'إلى', party_label_en: 'To' };
}

// ── Vouchers, entries, confirmations ──────────────────────────────────────────

const voucherBase = (company: Company, inbound: boolean): Values => ({
  ...company.values, title_ar: inbound ? 'سند قبض' : 'سند صرف', title_en: inbound ? 'Receipt Voucher' : 'Payment Voucher', party_label_ar: inbound ? 'استلمنا من السيد / السادة' : 'صرفنا إلى السيد / السادة', party_label_en: inbound ? 'Received from' : 'Paid to', party_verb_ar: inbound ? 'استلمنا من' : 'صرفنا إلى',
  title_spaced_ar: inbound ? 'ســـنـــد قـــبـــض' : 'ســـنـــد صـــــرف', about_label_ar: 'وذلك مقابل', method_label_ar: 'طريقة الدفع', receiver_ar: 'المستلم', sign_left_ar: 'ختم المؤسسة', sign_right_ar: 'توقيع المستلم', sign_right_en: 'Received by', is_inbound: inbound, no_prices: false, qr: false, is_posted: true, needs_qr_warning: false, lines: [],
});
async function voucher(orgId: number, company: Company, id: number, inbound: boolean): Promise<Values | null> {
  const [d] = await read(sql`SELECT v.*, to_char(v.voucher_date, 'YYYY-MM-DD') AS day, a.name AS account, COALESCE(row_to_json(c), row_to_json(p)) AS party FROM ${sql.identifier(inbound ? 'receipt_vouchers' : 'payment_vouchers')} v LEFT JOIN chart_of_accounts a ON a.id = v.account_id LEFT JOIN customers c ON c.id = v.customer_id LEFT JOIN suppliers p ON p.id = v.supplier_id WHERE v.id = ${id} AND v.org_id = ${orgId}`);
  if (!d) return null;
  const currency = s(d.currency) || company.currency; const method = ({ cash: 'نقدي', check: 'شيك', bank: 'تحويل بنكي', credit: 'آجل', other: 'بطاقة / أخرى' } as Row)[d.payment_method] ?? s(d.payment_method); const name = s(inbound ? d.received_from : d.paid_to) || s(d.party?.name);
  return { ...voucherBase(company, inbound), invoice_no: s(d.voucher_number), odoo_no: s(d.voucher_number), date: d.day, date_ymd: slashes(d.day), party_name: name, party_vat: s(d.party?.tax_number), party_ref: s(d.party?.code), amount: money(n(d.amount)), currency_symbol: SYMBOLS[currency] ?? currency, words: amountInWords(n(d.amount), currency).ar, about: join([d.description, d.notes]), method: join([method, d.payment_method !== 'cash' && d.bank_account]), check_no: s(d.check_number), customer: partyOf(d.party ?? undefined, name, ''), cu_x: contactOf(d.party ?? undefined, false) };
}

const journalBase = (company: Company): Values => ({ ...company.values, title_ar: 'سند قيد', title_en: 'Journal Voucher', qr: false, needs_qr_warning: false, signs: [['المحاسب', 'Accountant'], ['المراجع', 'Reviewed by'], ['المدير المالي', 'Finance Manager'], ['المدير العام', 'General Manager']].map(([ar, en]) => ({ ar, en })) });
const SOURCES: Row = { sales_invoice: 'فاتورة مبيعات', sales_return: 'مردود مبيعات', purchase_invoice: 'فاتورة مشتريات', purchase_return: 'مردود مشتريات', receipt_voucher: 'سند قبض', payment_voucher: 'سند صرف' };
async function journal(orgId: number, company: Company, id: number): Promise<Values | null> {
  const [[d], rows] = await Promise.all([
    read(sql`SELECT e.*, to_char(e.entry_date, 'YYYY-MM-DD') AS day, to_char(e.created_at, 'YYYY-MM-DD') AS made, u.name AS user_name, j.name AS book, j.code AS book_code FROM journal_entries e LEFT JOIN users u ON u.id = e.user_id LEFT JOIN document_journals j ON j.id = e.journal_id WHERE e.id = ${id} AND e.org_id = ${orgId}`),
    read(sql`SELECT l.*, a.code AS code, a.name AS name FROM journal_entry_lines l LEFT JOIN chart_of_accounts a ON a.id = l.account_id WHERE l.entry_id = ${id} AND l.org_id = ${orgId} ORDER BY l.sort_order, l.id`),
  ]);
  if (!d) return null;
  const debit = rows.reduce((sum, row) => sum + n(row.debit), 0); const credit = rows.reduce((sum, row) => sum + n(row.credit), 0);
  return {
    ...journalBase(company), invoice_no: s(d.entry_number), date: d.day, date_ymd: slashes(d.day), journal: s(d.book) || 'اليومية العامة', journal_code: s(d.book_code), ref: join([d.reference, d.source_doc_number]), narration: s(d.description), kind_ar: SOURCES[d.source_doc_type] ?? 'قيد يومية', partner: '', state_ar: ({ draft: 'مسودة', posted: 'مرحّل', cancelled: 'ملغي', unposted: 'غير مرحّل' } as Row)[d.status] ?? '', is_posted: d.status !== 'draft', created_by: s(d.user_name), created_on: d.made,
    lines: rows.map((row, i) => ({ no: i + 1, code: s(row.code) || s(row.account_code), account: s(row.name) || s(row.account_name), partner: '', label: s(row.description), analytic: s(row.cost_center), currency: company.currency, rate: '1.00', due: '', debit: n(row.debit) ? money(n(row.debit)) : '', credit: n(row.credit) ? money(n(row.credit)) : '', amount_currency: '' })), foreign: false, line_count: rows.length,
    total_debit: money(debit), total_credit: money(credit), balanced: Math.abs(debit - credit) < 0.005, currency_symbol: SYMBOLS[company.currency] ?? company.currency, currency_name: company.currency, words: amountInWords(debit, company.currency).ar,
  };
}

const confirmationData = (company: Company, customer: boolean, day: string) => ({ company: { name: company.values.company_name_ar, cr: company.seller.registry, vat: company.seller.vat, logo: company.values.company_logo, address: company.contact.address, phone: company.contact.phone, email: company.values.co.email }, auditor: { auditor_name: '', auditor_attention: '', auditor_address: '', auditor_email: '' }, letter_date: new Date().toLocaleDateString('en-CA'), balance_date: day, balance_date_long: day, currency: SYMBOLS[company.currency] ?? company.currency, party_ar: customer ? 'عميل' : 'مورد', account_kind_ar: customer ? 'عميل' : 'مورد', silence: 'وفي حالة عدم الرد خلال خمسة عشر يومًا من تاريخه يعتبر الرصيد صحيحًا.' });
async function confirmation(orgId: number, company: Company, id: number, customer: boolean, toDate?: string): Promise<Values> {
  const day = toDate ?? new Date().toLocaleDateString('en-CA'); const statement = await statementOf(orgId, { kind: customer ? 'customer' : 'supplier', id, toDate: day, includeCash: true });
  const [address] = await read(sql`SELECT address FROM ${sql.identifier(customer ? 'customers' : 'suppliers')} WHERE id = ${id} AND org_id = ${orgId}`); const balance = statement.closing; const theyOwe = (balance > 0) === customer;
  return { invoice_no: statement.party.code, data: confirmationData(company, customer, day), l: { name: statement.party.name, code: statement.party.code, vat: statement.party.taxNumber, address: s(address?.address), balance: money(Math.abs(balance)), side_ar: Math.abs(balance) < 0.005 ? '' : theyOwe ? 'مدين' : 'دائن', side_en: Math.abs(balance) < 0.005 ? '' : theyOwe ? 'Debit' : 'Credit', words: amountInWords(balance, company.currency).ar, moves: statement.lines.length } };
}

/** null: there is no such document. */
export async function documentValues(orgId: number, company: Company, type: PrintType, id: number, extra: { supplier?: boolean; toDate?: string } = {}): Promise<Values | null> {
  if (type === 'in_invoice' || type === 'in_refund' || type === 'purchase_order') return trade(orgId, company, id, true);
  if (type.startsWith('picking')) return stock(orgId, company, id);
  if (type === 'payment_in' || type === 'payment_out') return voucher(orgId, company, id, type === 'payment_in');
  if (type === 'journal_entry') return journal(orgId, company, id);
  if (type === 'confirmation') return confirmation(orgId, company, id, !extra.supplier, extra.toDate);
  return trade(orgId, company, id, false);
}

// ── Sample data, for the library ──────────────────────────────────────────────

export async function sampleValues(company: Company, type: PrintType): Promise<Values> {
  const currency = company.currency; const symbol = SYMBOLS[currency] ?? currency; const day = '2026-10-12';
  if (type === 'payment_in' || type === 'payment_out') { const inbound = type === 'payment_in'; return { ...voucherBase(company, inbound), invoice_no: '0094', odoo_no: '0094', date: day, date_ymd: slashes(day), party_name: inbound ? 'مؤسسة العميل التجريبي' : 'شركة المورد التجريبي', party_vat: '300000000000003', party_ref: '1005', amount: money(5750), currency_symbol: symbol, words: amountInWords(5750, currency).ar, about: 'فاتورة رقم 107', method: 'نقدي', check_no: '', customer: NOBODY, cu_x: NO_CONTACT }; }
  if (type === 'journal_entry') {
    const rows: Array<[string, string, string, string, number, number]> = [['101001', 'الصندوق الرئيسي', '', 'تحصيل نقدي من العميل', 11500, 0], ['101101', 'البنك - الحساب الجاري', '', 'إيداع شيك رقم 4587', 5750, 0], ['121001', 'العملاء', 'مؤسسة العميل التجريبي', 'سداد فاتورة', 0, 17250], ['520101', 'مصروف الكهرباء', '', 'فاتورة كهرباء', 1840, 0], ['201001', 'الموردون', 'شركة المورد التجريبي', 'مستحق كهرباء', 0, 1840]];
    return { ...journalBase(company), invoice_no: 'JV-00042', date: day, date_ymd: slashes(day), journal: 'اليومية العامة', journal_code: 'GL', ref: 'تسوية', narration: 'قيد تجريبي للمعاينة.', kind_ar: 'قيد يومية', partner: '', state_ar: 'مرحّل', is_posted: true, created_by: '', created_on: day, lines: rows.map(([code, account, partner, label, debit, credit], i) => ({ no: i + 1, code, account, partner, label, analytic: code.startsWith('5') ? 'الإدارة العامة' : '', currency, rate: '1.00', due: '', debit: debit ? money(debit) : '', credit: credit ? money(credit) : '', amount_currency: '' })), foreign: false, line_count: rows.length, total_debit: money(19090), total_credit: money(19090), balanced: true, currency_symbol: symbol, currency_name: currency, words: amountInWords(19090, currency).ar };
  }
  if (type === 'confirmation') return { invoice_no: '', data: confirmationData(company, true, day), l: { name: 'شركة العميل التجريبي', code: '1005', vat: '300000000000003', address: 'طريق الملك فهد، الرياض', balance: money(17250), side_ar: 'مدين', side_en: 'Debit', words: amountInWords(17250, currency).ar, moves: 12 } };
  const purchase = ['in_invoice', 'in_refund', 'purchase_order'].includes(type); const kind = ({ out_invoice: 'sale', pos_receipt: 'sale', out_refund: 'return', quotation: 'quote', sale_order: 'order', in_invoice: 'bill', in_refund: 'bill_return', purchase_order: 'purchase_order', picking_in: 'receipt', picking_out: 'issue', picking_int: 'transfer' } as Row)[type] as string;
  const other = { ...NOBODY, name: purchase || type === 'picking_in' ? 'شركة المورد التجريبي' : 'شركة العميل التجريبي', building: '1234', street: 'طريق الملك فهد', district: 'العليا', city: 'الرياض', country: 'السعودية', zip: '12345', additional: '5678', vat: '300000000000003', other_id: '1005', registry: '1010000000' }; const contact = { ...NO_CONTACT, ref: '1005', phone: '0500000000', mobile: '0500000000', is_company: true, class_label: 'Company / شركة', address: 'طريق الملك فهد، العليا، الرياض' };
  const items = [['30001', 'صنف تجريبي أول', 2, 100], ['30002', 'صنف تجريبي ثاني', 5, 40]].map(([product_code, product_name, quantity, unit_price], i) => itemValues({ product_code, product_name, quantity, unit_price, unit: 'حبة', discount_amount: i ? 20 : 0, discount_percent: i ? 10 : 0, tax_percent: 15, tax_amount: i ? 27 : 30 }, i + 1)); const words = amountInWords(437, currency); const isStock = type.startsWith('picking');
  const lines = items.map((item, i) => ({ no: i + 1, code: item.sku, name: `صنف تجريبي ${i + 1}`, lot: i ? 'LOT-014' : '', src: '', dest: '', uom: 'حبة', demand: item.quantity, done: item.quantity })); const code = ({ picking_in: 'incoming', picking_out: 'outgoing' } as Row)[type] ?? 'internal';
  const values: Values = {
    ...company.values, ...labels(kind), seller: company.seller, customer: other, cu_x: contact, customer_email: 'customer@example.com', invoice_no: 'INV-00001', date: day, date_ymd: slashes(day), delivery_date: day, due_date: '2026-10-31', invoice_dt: `${day} 10:00:00`, invoice_dt_ymd: `${slashes(day)} 10:00:00`, payment_type: 'نقدي', payment_type_f: 'نقدي', payment_term: 'نقدي', is_paid: true, warehouse: 'الفرع الرئيسي', salesman: 'البائع', remark: '', is_refund: kind === 'return' || kind === 'bill_return', origin_invoice: kind === 'return' ? 'INV-00001' : '',
    lines: items.map((item) => ({ type: 'product', values: isStock ? { ...item, demand: item.quantity, done: item.quantity } : item })), items_count: 2, qty_total: '7.00 حبة', before_discount: money(400), discount: money(20), untaxed: money(380), tax: money(57), total: money(437), words: isStock ? '' : words.ar, words_en: words.en, currency_symbol: symbol, amount_residual: money(0), amount_paid: money(437), qr: ['sale', 'return'].includes(kind) ? await QRCode.toDataURL('OneSoft', { scale: 8, margin: 4 }) : false, needs_qr_warning: false, is_posted: true, is_preview: true, order_ref: 'S00001', customer_ref: '', delivery_refs: '', journal_code: 'INV', shipping_address: contact.address, barcode: false, payments: [{ name: 'نقدي', amount: money(437) }], payment_codes: { CASH: money(437) }, job: {}, source_location: 'المستودع الرئيسي', dest_location: 'فرع 2',
    stock: isStock && { code, is_return: false, return_of: '', operation: LABELS[kind][0], warehouse: 'المستودع الرئيسي', src: 'المستودع الرئيسي', dest: 'فرع 2', scheduled: day, done_on: day, origin: 'P00001', state: 'مرحّل', is_done: true, responsible: 'أمين المستودع', carrier: '', tracking: '', partner: code === 'internal' ? false : { name: other.name, phone: contact.phone, address: contact.address, vat: other.vat, ref: '1005' }, partner_label_ar: code === 'incoming' ? 'المورد' : 'العميل / المستلم', partner_label_en: code === 'incoming' ? 'Vendor' : 'Deliver to', lines, items_count: 2, qty_demand: '7.00 حبة', qty_done: '7.00 حبة', has_lots: true, show_src: false, show_dest: false, signatures: SIGNS[kind], note: '', widths: { no: 5, code: 12, lot: 13, src: 0, dest: 0, uom: 8, demand: 10, done: 10, desc: 42 } },
  };
  return purchase || type === 'picking_in' ? asPurchase(values, company) : { ...values, party: other, party_x: contact, party_name: other.name, party_label_ar: 'العميل', party_label_en: 'Customer' };
}
