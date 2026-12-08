/**
 * Signatures and where each one prints. Kept in the app setting
 * `signature_settings`; the server prints from here too.
 */

export const SIGNATURES_KEY = "signature_settings";

/** Documents by the print library's names, and the program's own reports. */
export const SIGNED_DOCS: Record<string, string> = {
  out_invoice: "فاتورة مبيعات", out_refund: "مردود وإشعار مبيعات", quotation: "عرض سعر", sale_order: "أمر بيع", in_invoice: "فاتورة مشتريات", in_refund: "مردود مشتريات", purchase_order: "أمر شراء",
  payment_in: "سند قبض", payment_out: "سند صرف", journal_entry: "قيد يومية", picking_in: "استلام مخزني", picking_out: "صرف مخزني", picking_int: "تحويل مخزني",
  customer: "كشف حساب عميل", supplier: "كشف حساب مورد", balances: "أرصدة العملاء والموردين", confirmation: "مصادقة رصيد", financial: "القوائم المالية",
};
export const SIGNED_GROUPS: Record<string, { label: string; docs: string[] }> = {
  all: { label: "كل المستندات والكشوف", docs: Object.keys(SIGNED_DOCS) },
  invoices: { label: "كل الفواتير والعروض والأوامر", docs: ["out_invoice", "out_refund", "quotation", "sale_order", "in_invoice", "in_refund", "purchase_order"] },
  vouchers: { label: "سندات القبض والصرف", docs: ["payment_in", "payment_out"] },
  stock: { label: "كل سندات المخزون", docs: ["picking_in", "picking_out", "picking_int"] },
  statements: { label: "كل الكشوف والمصادقات", docs: ["customer", "supplier", "balances", "confirmation", "financial"] },
};
export const SIDES = { right: "أسفل اليمين", center: "أسفل الوسط", left: "أسفل اليسار" };
export type Side = keyof typeof SIDES;

/** `doc` is a document or a group. The millimetres move it from its side; minus goes right or up. */
export type SignPlace = { doc: string; side: Side; width: number; left: number; down: number };
export type Signature = { code: string; label: string; name: string; jobTitle: string; image: string; active: boolean; places: SignPlace[] };
export type PlacedSign = Pick<Signature, "label" | "name" | "jobTitle" | "image"> & Omit<SignPlace, "doc">;
/** What goes under a printed page. */
export type PrintStamp = { stamp?: string; stampSize?: number; signs?: PlacedSign[] };

const text = (value: unknown, most = 100) => (typeof value === "string" ? value.trim().slice(0, most) : "");
const between = (value: unknown, least: number, most: number, usual: number) => { const n = Number(value); return value !== "" && value !== null && Number.isFinite(n) ? Math.min(most, Math.max(least, n)) : usual; };
export const isPicture = (value: unknown): value is string => typeof value === "string" && /^data:image\/[a-z.+-]+;base64,[A-Za-z0-9+/=]+$/.test(value);

/** Before signatures were a list there were four fixed ones. */
const FIXED = { director: ["توقيع المدير", "المدير"], accountant: ["توقيع المحاسب", "المحاسب"], warehouse: ["توقيع أمين المستودع", "أمين المستودع"], sales: ["توقيع مسؤول المبيعات", "مسؤول المبيعات"] };

/** Whatever is stored, as a list that is safe to print. */
export function readSignatures(stored: any): Signature[] {
  if (!stored || typeof stored !== "object") return [];
  const place = (p: any): SignPlace => ({ doc: text(p?.doc), side: Object.hasOwn(SIDES, p?.side) ? p.side : "left", width: between(p?.width, 10, 120, 35), left: between(p?.left, -150, 150, 0), down: between(p?.down, -250, 100, 0) });
  if (Array.isArray(stored.list)) return stored.list.slice(0, 100).map((one: any) => ({
    code: text(one?.code, 20), label: text(one?.label), name: text(one?.name), jobTitle: text(one?.jobTitle), image: isPicture(one?.image) ? one.image : "", active: one?.active !== false,
    places: (Array.isArray(one?.places) ? one.places : []).slice(0, 50).map(place).filter((p: SignPlace) => Object.hasOwn(SIGNED_DOCS, p.doc) || Object.hasOwn(SIGNED_GROUPS, p.doc)),
  })).filter((one: Signature) => one.code);
  return Object.entries(FIXED).filter(([key]) => isPicture(stored[key]?.image) || text(stored[key]?.name)).map(([key, [label, jobTitle]], i) => {
    const old = stored[key]; const manager = key === "director";
    // The manager's was on statements and vouchers already.
    const docs = [...(manager ? ["customer", "supplier"] : []), ...(manager || old.showOnVouchers ? ["vouchers"] : []), ...(old.showOnSales ? ["out_invoice"] : []), ...(old.showOnPurchase ? ["in_invoice"] : [])];
    return { code: `S0${i + 1}`, label, name: text(old.name), jobTitle: text(old.jobTitle) || jobTitle, image: isPicture(old.image) ? old.image : "", active: true, places: docs.map(doc => place({ doc })) };
  });
}

/** Those of one document. The document's own place counts before its group's, and that before "all". */
export function signaturesFor(list: Signature[], doc: string): PlacedSign[] {
  return list.filter(one => one.active && one.image).flatMap(({ label, name, jobTitle, image, places }) => {
    const mine = places.find(p => p.doc === doc) ?? places.find(p => p.doc !== "all" && SIGNED_GROUPS[p.doc]?.docs.includes(doc)) ?? places.find(p => p.doc === "all" && Object.hasOwn(SIGNED_DOCS, doc));
    return mine ? [{ label, name, jobTitle, image, side: mine.side, width: mine.width, left: mine.left, down: mine.down }] : [];
  });
}

export type FootPicture = { image: string; width: number; style: string; lines: string[]; kind: "stamp" | "signature" };
/** The three cells under the page, from the right. null: nothing to put there. */
export function footCells({ stamp, stampSize = 35, signs = [] }: PrintStamp): Array<{ side: Side; pictures: FootPicture[] }> | null {
  if (!stamp && !signs.length) return null;
  return (["right", "center", "left"] as const).map(side => ({
    side, pictures: [
      ...(stamp && side === "right" ? [{ image: stamp, width: stampSize, style: "", lines: [], kind: "stamp" as const }] : []),
      ...signs.filter(one => one.side === side).map(one => ({ image: one.image, width: one.width, style: one.left || one.down ? `position:relative;left:${-one.left}mm;top:${one.down}mm;` : "", lines: [one.name, one.jobTitle].filter(Boolean), kind: "signature" as const })),
    ],
  }));
}
export const pictureStyle = (p: FootPicture) => `display:block;margin:0 auto;width:${p.width}mm;max-height:${p.width}mm;object-fit:contain`;

const escape = (value: string) => value.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
export function footHtml(foot: PrintStamp): string {
  const cells = footCells(foot); if (!cells) return "";
  return `<table style="width:100%;direction:rtl;border:0 none;border-collapse:collapse;margin-top:6mm;break-inside:avoid"><tr>${cells.map(({ side, pictures }) => `<td style="width:33.3%;border:0 none;background:none;text-align:${side};vertical-align:bottom">${pictures.map(p => `<div style="display:inline-block;margin:0 2mm;text-align:center;${p.style}"><img src="${p.image}" alt="" style="${pictureStyle(p)}">${p.lines.map(line => `<div style="font-size:9pt">${escape(line)}</div>`).join("")}</div>`).join("")}</td>`).join("")}</tr></table>`;
}
/** Under a page that is already drawn. */
export function withFoot(html: string, foot: PrintStamp): string {
  const add = footHtml(foot); const end = html.lastIndexOf("</body>");
  return !add ? html : end < 0 ? html + add : html.slice(0, end) + add + html.slice(end);
}
