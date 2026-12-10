import { sql, type SQL } from 'drizzle-orm';
import { db } from '../db.js';

/**
 * The till's invoices found by what the cashier scans or types in the invoices window, to give
 * goods back: the QR printed on the receipt or the A4 invoice, the invoice number, or a product's
 * barcode or code (the latest sales of that product). It only reads; it finds paid sales of the
 * registers in the user's branches.
 */
export type ScanFound = { ids: number[]; message: string };

const MOST_SOLD = 30;
/** Seconds around the QR's time: the printed time is the invoice's own, to the second. */
const NEAR = 180;

/** The values of a ZATCA QR (base64 TLV), or null when the text is not one. */
export function zatcaValues(code: string): { time: string; total: number } | null {
  const compact = code.replace(/\s+/g, '');
  if (compact.length < 20 || !/^[A-Za-z0-9+/=_-]+$/.test(compact)) return null;
  let raw: Buffer;
  try { raw = Buffer.from(compact.replace(/-/g, '+').replace(/_/g, '/'), 'base64'); } catch { return null; }
  const tags: Record<number, string> = {};
  for (let at = 0; at + 2 <= raw.length;) {
    const tag = raw[at]; const length = raw[at + 1]; const value = raw.subarray(at + 2, at + 2 + length);
    if (value.length !== length) break;
    if (tag >= 1 && tag <= 5) tags[tag] = value.toString('utf8');
    at += 2 + length;
  }
  const total = Number(String(tags[4] ?? '').replace(/,/g, '').trim());
  return tags[3] && tags[4] && Number.isFinite(total) ? { time: tags[3].trim(), total } : null;
}

/** A QR time as seconds, and whether it was written in UTC (Z or an offset) or in local time. */
function secondsOf(text: string): { at: number; utc: boolean } | null {
  const m = text.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/);
  if (!m) return null;
  let at = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000; const zone = m[7];
  if (zone && zone !== 'Z') { const sign = zone[0] === '+' ? 1 : -1; const [h, mm] = [Number(zone.slice(1, 3)), Number(zone.slice(-2))]; at -= sign * (h * 3600 + mm * 60); }
  return { at, utc: !!zone };
}
const asSeconds = (text: string) => Date.parse(`${text}Z`) / 1000;

export async function findByScan(orgId: number, branches: number[], text: string): Promise<ScanFound> {
  const code = text.trim();
  if (!code) return { ids: [], message: 'لا يوجد رمز للبحث.' };
  const mine = (more: SQL) => db.execute(sql`SELECT i.id, i.invoice_number, i.total, to_char(i.created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS here, to_char(i.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') AS utc
    FROM pos_orders o JOIN pos_sessions s ON s.id = o.session_id JOIN pos_registers r ON r.id = s.register_id JOIN sales_invoices i ON i.id = o.invoice_id
    WHERE o.org_id = ${orgId} AND o.state = 'paid' AND i.invoice_type <> 'return' AND i.status NOT IN ('draft', 'cancelled') ${branches.length ? sql`AND r.warehouse_id IN (${sql.join(branches.map((b) => sql`${b}`), sql`, `)})` : sql``} AND ${more}
    ORDER BY i.created_at DESC, i.id DESC LIMIT ${MOST_SOLD}`);
  const one = (rows: Array<Record<string, unknown>>, about: string): ScanFound => ({ ids: rows.map((r) => Number(r.id)), message: rows.length === 1 ? `تم العثور على الفاتورة ${String(rows[0].invoice_number)}.` : about });

  // The invoice's number.
  const byNumber = (await mine(sql`lower(i.invoice_number) = lower(${code})`)).rows;
  if (byNumber.length) return one(byNumber, `يوجد ${byNumber.length} فواتير بهذا الرقم: اختر الفاتورة من القائمة.`);

  // The QR: the very text saved with the invoice, else its total and time.
  const qr = zatcaValues(code);
  if (qr) {
    const saved = (await mine(sql`i.zatca_qr_code = ${code.replace(/\s+/g, '')}`)).rows;
    if (saved.length) return one(saved, `يوجد ${saved.length} فواتير مطابقة: اختر الفاتورة من القائمة.`);
    const when = secondsOf(qr.time);
    if (when) {
      const day = new Date(when.at * 1000).toISOString().slice(0, 10);
      const near = (await mine(sql`abs(i.total - ${qr.total}) <= 0.01 AND i.invoice_date BETWEEN ${day}::date - 1 AND ${day}::date + 1`)).rows
        .map((r) => ({ r, gap: Math.min(...(when.utc ? [String(r.utc), String(r.here)] : [String(r.here)]).map((t) => Math.abs(asSeconds(t) - when.at))) }))
        .filter((x) => x.gap <= NEAR);
      const best = Math.min(...near.map((x) => x.gap));
      const found = near.filter((x) => x.gap === best).map((x) => x.r);
      if (found.length) return one(found, `يوجد ${found.length} فواتير بالمبلغ والوقت نفسيهما: اختر الفاتورة من القائمة.`);
    }
    return { ids: [], message: `لم يتم العثور على فاتورة مطابقة. رمز QR: الإجمالي ${qr.total}، الوقت ${qr.time}.` };
  }

  // A product: its latest sales.
  const { rows: [product] } = await db.execute(sql`SELECT id, name FROM products WHERE org_id = ${orgId} AND (barcode = ${code} OR code = ${code}) ORDER BY (barcode = ${code}) DESC, id LIMIT 1`);
  if (product) {
    const sold = (await mine(sql`EXISTS (SELECT 1 FROM sales_invoice_items it WHERE it.invoice_id = i.id AND it.product_id = ${product.id} AND it.quantity > 0)`)).rows;
    const name = String(product.name);
    if (!sold.length) return { ids: [], message: `الصنف «${name}» لم يُبع في أي فاتورة مدفوعة.` };
    if (sold.length === 1) return { ids: [Number(sold[0].id)], message: `الصنف «${name}» موجود في فاتورة واحدة: ${String(sold[0].invoice_number)}.` };
    return { ids: sold.map((r) => Number(r.id)), message: `الصنف «${name}» موجود في ${sold.length} فواتير، الأحدث أولًا${sold.length >= MOST_SOLD ? ` (آخر ${MOST_SOLD})` : ''}: اختر الفاتورة من القائمة.` };
  }
  return { ids: [], message: `لم يتم العثور على فاتورة مدفوعة مطابقة. الرمز المقروء: ${code.length > 40 ? `${code.slice(0, 37)}...` : code}` };
}
