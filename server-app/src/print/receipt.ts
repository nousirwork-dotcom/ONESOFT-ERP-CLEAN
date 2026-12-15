import type { Html } from './qweb.js';

/** The 80 mm receipt: one layout, and each design is a choice of its parts. */
export type ReceiptDesign = { /** Where a till's order number goes: under the company (the usual) or under the title, as on Odoo's receipt. */ order?: 'head' | 'title'; header: 'center' | 'side' | 'banner' | 'box' | 'minimal'; bilingual: boolean; title: string; sep: string; lines: 'two_line' | 'table' | 'compact' | 'numbered'; totals: string; qr: 'top' | 'bottom'; size?: string; bold?: boolean };
type Values = { company_name_ar: string; company_name_en: string; company_logo: string | false; co: Record<string, any>; title_ar: string; title_en: string; invoice_no: string; invoice_dt: string; printed_by: string; salesman: string; customer: Record<string, string>; cu_x: Record<string, any>; qr: string | false; lines: Array<{ type: string; values: Record<string, any> }>; untaxed: string; tax: string; discount: string; total: string; payments: Array<{ name: string; amount: string }>; remark: string };

type Part = Html | string | false | '' | null | undefined;
const el = (tag: string, name: string, ...children: Part[]): Html => ({ tag, attrs: name ? { class: name } : {}, children: children.filter((c): c is Html | string => !!c) });
const image = (src: string, alt: string): Html => ({ tag: 'img', attrs: { src, alt }, children: [] });

export function receipt(o: ReceiptDesign, code: string, d: Values): Html {
  const en = (text: string) => o.bilingual && el('span', 'osr-en', ` ${text}`); const enBlock = (text: string) => o.bilingual && el('span', 'osr-en-b', text);
  const num = (text: string) => el('span', 'osr-num', text); const separator = () => (o.sep === 'stars' ? el('div', 'osr-sep osr-stars', '* * * * * * * * * * * * * * * * * * *') : el('div', 'osr-sep'));
  const row = (label: Part[], value: string, name = '') => el('div', `osr-row ${name}`, el('span', 'osr-grow', ...label), num(value));
  const names = [el('div', 'osr-name', d.company_name_ar), o.bilingual && d.company_name_en && d.company_name_en !== d.company_name_ar && el('div', 'osr-name-en', d.company_name_en)];
  const head = o.header === 'side' ? [el('table', 'osr-side', el('tr', '', el('td', 'osr-side-names', ...names), el('td', 'osr-side-logo', d.company_logo && image(d.company_logo, 'Logo'))))]
    : [d.company_logo && o.header !== 'minimal' && el('div', 'osr-logo', image(d.company_logo, 'Logo')), el('div', 'osr-names', ...names)];
  const { co } = d; const qr = d.qr && el('div', 'osr-qr', image(d.qr, 'QR'));
  const info = (label: string, english: string, value: string, plain = false) => value && el('tr', '', el('td', 'osr-k', label, english && en(english)), el('td', `osr-v${plain ? '' : ' osr-num'}`, value));
  const items = d.lines.filter((line) => line.type === 'product').map((line) => line.values);
  const note = (l: Record<string, any>) => l.discount_pct && l.discount_pct !== '0' && el('div', 'osr-extra', 'خصم ', num(`${l.discount_pct}%`));
  const lines = o.lines === 'table'
    ? el('table', 'osr-table', el('thead', '', el('tr', '', el('th', 'osr-c-name', 'الصنف', enBlock('Item')), el('th', 'osr-c-qty', 'الكمية', enBlock('Qty')), el('th', 'osr-c-amt', 'السعر', enBlock('Price')), el('th', 'osr-c-amt', 'الإجمالي', enBlock('Total')))),
      el('tbody', '', ...items.map((l) => el('tr', '', el('td', 'osr-c-name', l.name, note(l)), el('td', 'osr-c-qty osr-num', l.quantity), el('td', 'osr-c-amt osr-num', l.unit_price), el('td', 'osr-c-amt osr-num', l.total)))))
    : el('div', 'osr-lines', ...items.map((l, i) => el('div', 'osr-line', ...(o.lines === 'compact' ? [el('div', 'osr-row', el('span', 'osr-grow', num(l.quantity), ` × ${l.name}`), el('span', 'osr-num osr-amt', l.total))]
      : [el('div', 'osr-row', el('span', 'osr-grow osr-pname', o.lines === 'numbered' && `${i + 1}. `, l.name), o.lines === 'numbered' && el('span', 'osr-num osr-amt', l.total)), el('div', 'osr-row osr-sub', el('span', 'osr-grow', num(l.quantity), ` ${l.uom} × `, num(l.unit_price)), o.lines !== 'numbered' && el('span', 'osr-num osr-amt', l.total))]), note(l))));
  return { ...el('div', `osr osr-${code} osr-h-${o.header} osr-t-${o.title} osr-s-${o.sep} osr-l-${o.lines} osr-tot-${o.totals}${o.size === 'large' ? ' osr-large' : ''}${o.bold ? ' osr-bold' : ''}`,
    el('div', 'osr-head', ...head, el('div', 'osr-co', co.tagline_ar && el('div', 'osr-tagline', co.tagline_ar), co.vat && el('div', '', 'الرقم الضريبي', en('VAT'), ': ', num(co.vat)), co.cr && el('div', '', 'السجل التجاري', en('C.R.'), ': ', num(co.cr)),
      co.addr_street && el('div', '', co.addr_street), co.addr_national && el('div', '', co.addr_national), co.addr_postal && el('div', '', co.addr_postal), co.phone && el('div', '', 'هاتف: ', num(co.phone)))),
    o.order !== 'title' && el('div', 'osr-order'), separator(), el('div', 'osr-title', el('div', '', d.title_ar), o.bilingual && el('div', 'osr-title-en', d.title_en)), o.order === 'title' && el('div', 'osr-order'), o.qr === 'top' && qr,
    el('table', 'osr-info', info('رقم الفاتورة', 'No.', d.invoice_no), info('التاريخ', 'Date', d.invoice_dt), info('البائع', 'Cashier', d.salesman || d.printed_by, true), info('العميل', 'Customer', d.customer.name, true), info('ضريبي العميل', 'VAT', d.customer.vat), info('جوال العميل', '', d.cu_x.mobile)),
    separator(), lines, separator(),
    el('div', 'osr-totals', row(['الإجمالي قبل الضريبة', en('Subtotal')], d.untaxed), /[1-9]/.test(d.discount) && row(['منه خصومات', en('Discounts')], d.discount), row(['ضريبة القيمة المضافة', en('VAT')], d.tax), row(['الإجمالي', en('TOTAL')], d.total, 'osr-grand')),
    d.payments.length > 0 && separator(), d.payments.length > 0 && el('div', 'osr-payments', ...d.payments.map((payment) => row([payment.name], payment.amount))),
    o.qr !== 'top' && qr, co.footer && el('div', 'osr-footer osr-pre', co.footer), el('div', 'osr-thanks', 'شكرًا لزيارتكم', enBlock('Thank you for your visit'))), attrs: { dir: 'rtl', class: `osr osr-${code} osr-h-${o.header} osr-t-${o.title} osr-s-${o.sep} osr-l-${o.lines} osr-tot-${o.totals}${o.size === 'large' ? ' osr-large' : ''}${o.bold ? ' osr-bold' : ''}` } };
}
