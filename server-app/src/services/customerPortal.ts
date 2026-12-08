import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import express, { type Request, type Response } from 'express';
import QRCode from 'qrcode';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { buildInvoiceHtml, type InvDocTemplateConfig } from '../../../client-app/src/shared/lib/buildInvoiceHtml.js';
import { footHtml, isPicture, readSignatures, signaturesFor, withFoot } from '../../../client-app/src/shared/lib/signatures.js';
import { generateQrContent, type QrSystem } from '../../../client-app/src/shared/lib/qrUtils.js';
import { decrypt, encrypt } from '../config-crypto.js';
import { db } from '../db.js';
import { ENV } from '../env.js';
import { statementOf } from '../routers/partyAccounts.js';
import { baseCurrencyCode } from './baseCurrency.js';
import { findDocument, printDocument } from '../print/document.js';
import { withFonts } from '../print/library.js';
import { pdfOf } from './pdf.js';

/**
 * A customer's own page: statement and invoices, behind a private link. It
 * listens on a port of its own that answers nothing else, so opening it to the
 * internet does not open the program.
 */

// ── Settings and links ────────────────────────────────────────────────────────

export const portalSettings = z.object({
  enabled: z.boolean().default(false),
  port: z.number().int().min(1024, 'المنفذ من 1024 لـ 65535').max(65535, 'المنفذ من 1024 لـ 65535').default(3080),
  /** How the port is reached from outside. Empty: from inside the network only. */
  publicUrl: z.string().trim().max(200).default('').refine((url) => !url || (URL.canParse(url) && /^https?:$/.test(new URL(url).protocol) && !new URL(url).search && !new URL(url).hash), 'اكتب الرابط كامل، زي https://portal.company.com').transform((url) => url.replace(/\/+$/, '')),
  /** Asks for the last four digits of the customer's phone, in case the link is passed on. */
  askPhone: z.boolean().default(true),
  /** The stamp and the manager's signature on the statement PDF. */
  signed: z.boolean().default(true),
});
export type PortalSettings = z.infer<typeof portalSettings>;
const KEY = 'customer_portal';

const parse = (value: unknown): PortalSettings => { try { return portalSettings.parse(JSON.parse(String(value))); } catch { return portalSettings.parse({}); } };
export async function portalOf(orgId: number): Promise<PortalSettings> {
  const { rows: [row] } = await db.execute(sql`SELECT value FROM app_settings WHERE org_id = ${orgId} AND key = ${KEY}`);
  return row ? parse(row.value) : portalSettings.parse({});
}
export async function savePortal(orgId: number, settings: PortalSettings) {
  if (settings.port === Number(ENV.port)) throw new Error('ده منفذ البرنامج نفسه. اختار منفذ تاني للبوابة.');
  if (settings.enabled) await listen(settings.port);
  await db.execute(sql`INSERT INTO app_settings (org_id, key, value) VALUES (${orgId}, ${KEY}, ${JSON.stringify(settings)}) ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`);
  await syncPortal();
}

/** The machine on the place's own network; a VPN's address is the last choice. */
const localAddress = () => {
  const found = Object.values(os.networkInterfaces()).flat().filter((one) => one?.family === 'IPv4' && !one.internal && !one.address.startsWith('169.254.')).map((one) => one!.address);
  return found.find((ip) => ip.startsWith('192.168.')) ?? found.find((ip) => /^(10|172.(1[6-9]|2d|3[01]))./.test(ip)) ?? found[0] ?? 'localhost';
};
export const linkOf = (settings: PortalSettings, token: string) => `${settings.publicUrl || `http://${localAddress()}:${settings.port}`}/c/${token}`;
const hash = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

/** The customer's link; null when there is none, or it was made on another server and can no longer be shown. */
export async function customerLink(orgId: number, customerId: number): Promise<string | null> {
  const { rows: [row] } = await db.execute(sql`SELECT token FROM customer_portal_links WHERE customer_id = ${customerId} AND org_id = ${orgId} AND is_active`);
  const token = row && decrypt(String(row.token));
  return token ? linkOf(await portalOf(orgId), token) : null;
}
/** A new link; one given before stops working. */
export async function makeLink(orgId: number, customerId: number, userId: number): Promise<string> {
  const token = crypto.randomBytes(24).toString('base64url');
  const { rows } = await db.execute(sql`
    INSERT INTO customer_portal_links (customer_id, org_id, token_hash, token, created_by) SELECT id, org_id, ${hash(token)}, ${encrypt(token)}, ${userId} FROM customers WHERE id = ${customerId} AND org_id = ${orgId}
    ON CONFLICT (customer_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, token = EXCLUDED.token, is_active = true, created_by = EXCLUDED.created_by, created_at = now(), last_seen_at = NULL, visits = 0 RETURNING customer_id`);
  if (!rows.length) throw new Error('العميل غير موجود');
  return linkOf(await portalOf(orgId), token);
}

// ── Pages ─────────────────────────────────────────────────────────────────────

const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const money = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const owes = (balance: number) => (Math.abs(balance) < 0.005 ? '' : balance > 0 ? ' عليك' : ' لك');
const CSS = `*{box-sizing:border-box}body{margin:0;font-family:Cairo,Tahoma,Arial,sans-serif;background:#ede9df;color:#22303c;line-height:1.7;font-size:15px}main{max-width:860px;margin:0 auto;padding:16px}
.card{background:#fff;border:1px solid #ddd8cc;border-radius:16px;padding:16px;margin-bottom:14px}h1{font-size:20px;margin:0}h2{font-size:16px;margin:0 0 10px}.muted{color:#5f6b76;font-size:13px}.total{font-size:30px;font-weight:700}
.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:14px}th,td{padding:8px 6px;text-align:right;border-bottom:1px solid #eee9de;white-space:nowrap}th{color:#5f6b76;font-weight:600}.n{direction:ltr;text-align:left;font-variant-numeric:tabular-nums}
form{display:flex;flex-wrap:wrap;gap:10px;align-items:end}label{display:grid;gap:4px;font-size:13px}input{font:inherit;padding:8px 10px;border:1px solid #c9c3b5;border-radius:10px;background:#fff}
.btn,button{font:inherit;font-weight:600;background:#2f5f87;color:#fff;border:0;border-radius:10px;padding:9px 16px;text-decoration:none;display:inline-block;cursor:pointer}.link{color:#2f5f87;font-weight:600;padding:6px 0;display:inline-block}.bad{color:#a32020}:focus-visible{outline:3px solid #e0a100;outline-offset:2px}
.foot{display:flex;justify-content:space-around;align-items:end;margin-top:24px;text-align:center;break-inside:avoid}.foot img{display:block;margin:0 auto 4px;max-height:110px;max-width:220px}
@media print{body{background:#fff;font-size:12px}.card{border:0;padding:0}}`;
const page = (title: string, body: string) => `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${CSS}</style></head><body><main>${body}</main></body></html>`;
const notice = (text: string) => page('بوابة العميل', `<div class="card"><h1>${esc(text)}</h1></div>`);
const TYPES: Record<string, string> = { sales_invoice: 'فاتورة', sales_return: 'مرتجع', credit_note: 'إشعار دائن', debit_note: 'إشعار مدين', receipt_voucher: 'دفعة منك', payment_voucher: 'دفعة لك' };

type Visitor = { orgId: number; customerId: number; customer: string; company: string; phone: string };
type Statement = Awaited<ReturnType<typeof statementOf>>;
const statementTable = (s: Statement, currency: string) => `<div class="scroll"><table><thead><tr><th>التاريخ</th><th>المستند</th><th>الرقم</th><th class="n">عليك</th><th class="n">لك</th><th class="n">الرصيد</th></tr></thead><tbody>
<tr><td colspan="5">رصيد سابق</td><td class="n">${money(s.opening)}</td></tr>
${s.lines.map((l) => `<tr><td>${esc(l.day)}</td><td>${esc(TYPES[l.type] ?? '')}</td><td dir="ltr">${esc(l.number)}</td><td class="n">${l.debit ? money(l.debit) : ''}</td><td class="n">${l.credit ? money(l.credit) : ''}</td><td class="n">${money(l.balance)}</td></tr>`).join('')}
<tr><th colspan="3">الإجمالي</th><th class="n">${money(s.totalDebit)}</th><th class="n">${money(s.totalCredit)}</th><th class="n">${money(s.closing)}</th></tr></tbody></table></div><p class="muted">المبالغ بـ${esc(currency)}. الرصيد بالسالب يعني لك عندنا.</p>`;

/** From the same settings the program prints with. */
async function signedFoot(orgId: number): Promise<string> {
  const { rows } = await db.execute(sql`SELECT key, value FROM app_settings WHERE org_id = ${orgId} AND key IN ('logo_stamp_settings', 'signature_settings')`);
  const read = (key: string) => { try { return JSON.parse(String(rows.find((row) => row.key === key)?.value ?? '{}')) ?? {}; } catch { return {}; } };
  const stamp = read('logo_stamp_settings').officialStamp;
  return footHtml({ stamp: isPicture(stamp) ? stamp : '', signs: signaturesFor(readSignatures(read('signature_settings')), 'customer') });
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(value)));
function periodOf(query: Request['query']) {
  const now = new Date().toLocaleDateString('en-CA');
  return { fromDate: day.safeParse(query.from).data ?? `${now.slice(0, 4)}-01-01`, toDate: day.safeParse(query.to).data ?? now };
}

async function homePage(v: Visitor, query: Request['query']): Promise<string> {
  const period = periodOf(query); const range = `from=${period.fromDate}&to=${period.toDate}`;
  const [currency, live, statement, { rows: invoices }] = await Promise.all([
    baseCurrencyCode(db, v.orgId), statementOf(v.orgId, { kind: 'customer', id: v.customerId }), statementOf(v.orgId, { kind: 'customer', id: v.customerId, ...period }),
    db.execute(sql`SELECT id, invoice_number AS number, to_char(invoice_date, 'YYYY-MM-DD') AS day, total, currency, COALESCE(seller_legal_name, '') <> '' AND COALESCE(seller_tax_number, '') <> '' AS printable
      FROM sales_invoices WHERE org_id = ${v.orgId} AND customer_id = ${v.customerId} AND invoice_type = 'sale' AND status NOT IN ('draft', 'cancelled') AND invoice_date >= ${period.fromDate}::date AND invoice_date < ${period.toDate}::date + 1
      ORDER BY invoice_date DESC, id DESC LIMIT 300`),
  ]);
  return page(`كشف حساب ${v.customer}`, `<div class="card"><h1>${esc(v.company)}</h1><div class="muted">أهلًا ${esc(v.customer)}</div>
<div class="muted" style="margin-top:10px">رصيدك لحد دلوقتي</div><div class="total"><span dir="ltr">${money(Math.abs(live.closing))}</span> ${esc(currency)}${owes(live.closing)}</div></div>
<div class="card"><form method="get"><label>من<input type="date" name="from" value="${period.fromDate}"></label><label>إلى<input type="date" name="to" value="${period.toDate}"></label><button>عرض</button></form></div>
<div class="card"><h2>كشف الحساب</h2>${statementTable(statement, currency)}<a class="btn" target="_blank" href="?pdf=1&amp;${range}">طباعة الكشف PDF</a></div>
<div class="card"><h2>الفواتير</h2>${invoices.length ? `<div class="scroll"><table><thead><tr><th>الرقم</th><th>التاريخ</th><th class="n">الإجمالي</th><th></th></tr></thead><tbody>${invoices.map((i) => `<tr><td dir="ltr">${esc(i.number)}</td><td>${esc(i.day)}</td><td class="n">${money(Number(i.total))} ${esc(i.currency)}</td><td>${i.printable ? `<a class="link" target="_blank" href="?invoice=${i.id}">طباعة PDF</a>` : '<span class="muted">اطلبها من الشركة</span>'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">مفيش فواتير في الفترة دي.</p>'}</div>
${v.phone ? `<p class="muted">للاستفسار: <span dir="ltr">${esc(v.phone)}</span></p>` : ''}`);
}

/** The invoice as the program prints it. Null when it is not this customer's, or its seller's details were never kept. */
async function invoicePage(v: Visitor, id: number): Promise<{ html: string; number: string } | null> {
  const { rows: [mine] } = await db.execute(sql`SELECT 1 FROM sales_invoices WHERE id = ${id} AND org_id = ${v.orgId} AND customer_id = ${v.customerId} AND invoice_type = 'sale' AND status NOT IN ('draft', 'cancelled') AND seller_legal_name <> '' AND seller_tax_number <> ''`);
  if (!mine) return null;
  const ref = { kind: 'sale' as const, id, receipt: false }; const found = await findDocument(v.orgId, ref); const printed = found && await printDocument(v.orgId, {}, ref, found);
  if (printed) return { number: printed.number, html: withFonts(printed.html) };
  const [{ rows: [d] }, { rows: items }, { rows: [template] }, { rows: [qr] }, base] = await Promise.all([
    db.execute(sql`SELECT d.*, to_char(d.invoice_date, 'YYYY-MM-DD') AS day, to_char(d.created_at, 'HH24:MI:SS') AS time, w.name AS warehouse, u.name AS seller, c.code, c.building_number, c.address AS street, c.city, c.postal_code, c.short_address,
        o.commercial_reg, o.address AS org_address, o.phone AS org_phone, j.zatca_pos_unit_id IS NOT NULL OR (d.zatca_qr_code <> '' AND d.zatca_xml <> '' AND d.zatca_hash <> '') AS phase2
      FROM sales_invoices d JOIN organizations o ON o.id = d.org_id LEFT JOIN warehouses w ON w.id = d.warehouse_id LEFT JOIN users u ON u.id = d.seller_user_id LEFT JOIN customers c ON c.id = d.customer_id LEFT JOIN document_journals j ON j.id = d.journal_id
      WHERE d.id = ${id} AND d.org_id = ${v.orgId} AND d.customer_id = ${v.customerId} AND d.invoice_type = 'sale' AND d.status NOT IN ('draft', 'cancelled') AND d.seller_legal_name <> '' AND d.seller_tax_number <> ''`),
    db.execute(sql`SELECT * FROM sales_invoice_items WHERE invoice_id = ${id} AND org_id = ${v.orgId} ORDER BY sort_order, id`),
    db.execute(sql`SELECT layout_json FROM document_templates WHERE org_id = ${v.orgId} AND doc_type = 'sales_invoice' AND is_default AND is_active LIMIT 1`),
    db.execute(sql`SELECT country_system, custom_format FROM qr_settings WHERE org_id = ${v.orgId} AND is_enabled AND show_on_sales_invoice LIMIT 1`),
    baseCurrencyCode(db, v.orgId),
  ]);
  if (!d) return null;
  const rate = base === 'SAR' && d.currency !== base ? Number(d.base_rate) : 1;
  const number = String(d.invoice_number); const text = (value: unknown) => (value ? String(value) : undefined);
  let content = '';
  if (qr) {
    const zatca = qr.country_system === 'zatca';
    // A phase two invoice carries its signed code; another is never made up for it.
    content = zatca && d.zatca_qr_code ? String(d.zatca_qr_code) : zatca && d.phase2 ? '' : generateQrContent(qr.country_system as QrSystem, {
      sellerName: String(d.seller_legal_name), taxNumber: String(d.seller_tax_number), invoiceDateTime: `${d.day}T${d.time}`, totalAmount: Number(d.total) * rate, vatAmount: Number(d.tax_amount) * rate,
      invoiceNumber: number, buyerName: String(d.customer_name ?? ''), buyerTaxNumber: String(d.customer_tax_number ?? ''),
    }, text(qr.custom_format));
  }
  let config: InvDocTemplateConfig | null = null;
  try { const parsed = JSON.parse(String(template?.layout_json)); if (parsed?.type === 'config_v1') config = parsed; } catch { /* the plain layout */ }
  const { rows: [signatures] } = await db.execute(sql`SELECT value FROM app_settings WHERE org_id = ${v.orgId} AND key = 'signature_settings'`);
  let signs: ReturnType<typeof signaturesFor> = []; try { signs = signaturesFor(readSignatures(JSON.parse(String(signatures?.value ?? 'null'))), 'out_invoice'); } catch { /* none */ }
  return { number, html: withFoot(buildInvoiceHtml({
    invoiceNumber: number, invoiceDate: String(d.day), invoiceTime: String(d.time), deliveryDate: String(d.day), warehouseName: text(d.warehouse), salesperson: text(d.seller),
    customerName: String(d.customer_name || v.customer), customerCode: text(d.code), customerTaxNumber: text(d.customer_tax_number), customerBuildingNo: text(d.building_number), customerStreet: text(d.street), customerCity: text(d.city), customerPostalCode: text(d.postal_code), customerAdditionalNo: text(d.short_address),
    paymentType: d.payment_method === 'credit' ? 'credit' : 'cash', currency: String(d.currency), notes: text(d.notes),
    lines: items.map((i) => ({ productCode: String(i.product_code ?? ''), productName: String(i.product_name), quantity: String(i.quantity), unit: String(i.unit ?? ''), unitPrice: String(i.unit_price), discountPct: String(i.discount_percent ?? 0), taxPct: String(i.tax_percent ?? 0), taxAmt: String(i.tax_amount ?? 0), total: String(i.total) })),
    subtotal: Number(d.subtotal), discountTotal: Number(d.discount_amount), taxTotal: Number(d.tax_amount), grandTotal: Number(d.total), qrRate: rate, paidAmount: Number(d.paid_amount), remainingAmount: Number(d.remaining_amount),
    sellerName: String(d.seller_legal_name), sellerTaxNumber: String(d.seller_tax_number), sellerCommercialReg: text(d.commercial_reg), sellerAddress: text(d.org_address), sellerPhone: text(d.org_phone),
  }, config, content ? await QRCode.toDataURL(content, { width: 600, margin: 4, errorCorrectionLevel: 'M' }) : undefined, 'QR', 151), { signs }) };
}

// ── Who is asking ─────────────────────────────────────────────────────────────

const HOUR = 3_600_000;
const entered = new Map<string, { link: string; until: number }>();
const tries = new Map<string, { count: number; until: number }>();
/** Counts a try in a window of time; false once there were too many. */
function allowed(key: string, most: number, minutes: number): boolean {
  const now = Date.now(); const past = tries.get(key);
  if (!past || past.until < now) { if (tries.size > 5000) for (const [k, t] of tries) if (t.until < now) tries.delete(k); tries.set(key, { count: 1, until: now + minutes * 60_000 }); return true; }
  return ++past.count <= most;
}
const cookieOf = (req: Request) => /(?:^|;\s*)portal=([\w-]{20,64})/.exec(req.headers.cookie ?? '')?.[1] ?? '';

/** Each PDF starts a browser on the server, so only two at a time. */
let making = 0;
async function sendPdf(res: Response, link: string, name: string, html: string) {
  if (making >= 2 || !allowed(`pdf:${link}`, 30, 10)) { res.status(429).send(notice('فيه طلبات كتير دلوقتي. جرب بعد دقيقة.')); return; }
  making++;
  try {
    const file = await pdfOf(html);
    res.setHeader('Content-Disposition', `inline; filename="${name.replace(/[^\w.-]+/g, '-')}.pdf"`);
    res.type('application/pdf').send(file);
  } finally { making--; }
}

export const portalApp = express();
portalApp.disable('x-powered-by');
portalApp.use((_req, res, next) => {
  res.set({ 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' });
  next();
});
portalApp.all('/c/:token', express.urlencoded({ extended: false, limit: '1kb' }), async (req, res) => {
  try {
    const link = hash(req.params.token);
    const { rows: [row] } = await db.execute(sql`
      SELECT l.org_id, l.customer_id, c.name, c.phone, c.whatsapp_phone, o.name AS company, o.phone AS company_phone, s.value AS settings FROM customer_portal_links l
      JOIN customers c ON c.id = l.customer_id AND c.org_id = l.org_id JOIN organizations o ON o.id = l.org_id JOIN app_settings s ON s.org_id = l.org_id AND s.key = ${KEY}
      WHERE l.token_hash = ${link} AND l.is_active AND c.is_active`);
    const settings = row && parse(row.settings);
    if (!row || !settings!.enabled) { res.status(404).send(notice('الرابط ده مش شغال. اطلب رابط جديد من الشركة.')); return; }
    if (settings!.askPhone) {
      const pass = entered.get(cookieOf(req));
      if (!pass || pass.link !== link || pass.until < Date.now()) {
        const endings = [row.phone, row.whatsapp_phone].map((phone) => String(phone ?? '').replace(/\D/g, '')).filter((phone) => phone.length >= 7).map((phone) => phone.slice(-4));
        let wrong = '';
        if (!endings.length) { res.status(403).send(notice('رقم جوالك مش متسجل عند الشركة. اطلب منهم يسجلوه عشان تقدر تدخل.')); return; }
        if (req.method === 'POST') {
          if (!allowed(`code:${link}`, 5, 15)) { res.status(429).send(notice('محاولات كتير. جرب بعد ربع ساعة.')); return; }
          const code = String(req.body?.code ?? '').replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))).trim();
          if (endings.includes(code)) {
            tries.delete(`code:${link}`);
            for (const [id, one] of entered) if (one.until < Date.now()) entered.delete(id);
            const id = crypto.randomBytes(24).toString('base64url'); entered.set(id, { link, until: Date.now() + 12 * HOUR });
            res.setHeader('Set-Cookie', `portal=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`);
            res.redirect(303, '?'); return;
          }
          wrong = '<p class="bad" role="alert">الرقم مش مطابق.</p>';
        }
        res.status(wrong ? 403 : 200).send(page('بوابة العميل', `<div class="card"><h1>${esc(row.company)}</h1><p>اكتب آخر 4 أرقام من جوالك المسجل عند الشركة.</p>${wrong}<form method="post"><label>آخر 4 أرقام<input name="code" inputmode="numeric" autocomplete="off" maxlength="4" required autofocus></label><button>دخول</button></form></div>`));
        return;
      }
    }
    const visitor: Visitor = { orgId: Number(row.org_id), customerId: Number(row.customer_id), customer: String(row.name), company: String(row.company), phone: String(row.company_phone ?? '') };
    if (req.query.invoice) {
      const invoice = /^\d{1,9}$/.test(String(req.query.invoice)) ? await invoicePage(visitor, Number(req.query.invoice)) : null;
      if (invoice) await sendPdf(res, link, invoice.number, invoice.html); else res.status(404).send(notice('الفاتورة غير موجودة'));
      return;
    }
    if (req.query.pdf) {
      const period = periodOf(req.query);
      const statement = await statementOf(visitor.orgId, { kind: 'customer', id: visitor.customerId, ...period });
      await sendPdf(res, link, `statement-${period.toDate}`, page('كشف حساب', `<style>@page{size:A4;margin:12mm}</style><h1>${esc(visitor.company)}</h1><h2>كشف حساب ${esc(visitor.customer)}</h2><p class="muted">من ${period.fromDate} إلى ${period.toDate}</p>${statementTable(statement, await baseCurrencyCode(db, visitor.orgId))}${settings!.signed ? await signedFoot(visitor.orgId) : ''}`));
      return;
    }
    await db.execute(sql`UPDATE customer_portal_links SET visits = visits + 1, last_seen_at = now() WHERE token_hash = ${link}`);
    res.send(await homePage(visitor, req.query));
  } catch (error) {
    console.error('[portal]', error instanceof Error ? error.message : error);
    if (!res.headersSent) res.status(500).send(notice('حصلت مشكلة. جرب بعد شوية.'));
  }
});
portalApp.use((_req, res) => { res.status(404).send(notice('الصفحة غير موجودة')); });

// ── Listening ─────────────────────────────────────────────────────────────────

const servers = new Map<number, http.Server>();
async function listen(port: number) {
  if (servers.has(port)) return;
  const server = http.createServer(portalApp);
  await new Promise<void>((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => reject(new Error(error.code === 'EADDRINUSE' ? `المنفذ ${port} مستخدم في برنامج تاني. اختار منفذ غيره.` : `تعذر فتح المنفذ ${port}: ${error.message}`)));
    server.listen(port, resolve);
  });
  servers.set(port, server);
}
/** Opens the ports that are asked for and closes the rest. */
export async function syncPortal() {
  const { rows } = await db.execute(sql`SELECT value FROM app_settings WHERE key = ${KEY}`);
  const wanted = new Set(rows.map((row) => parse(row.value)).filter((one) => one.enabled).map((one) => one.port));
  for (const [port, server] of servers) if (!wanted.has(port)) { servers.delete(port); server.close(); server.closeAllConnections(); }
  for (const port of wanted) await listen(port).catch((error) => console.error('[portal]', error.message));
}
export const isListening = (port: number) => servers.has(port);
