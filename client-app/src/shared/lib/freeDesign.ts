import { isPicture } from "./signatures.js";
import { BarcodeService } from "./print/BarcodeService.js";

/**
 * Free designs: a page of bands, each with pieces put anywhere on it. The
 * header prints once, the column titles on every page, the line once for each
 * item, and the footer after the last one. The designer's canvas and the
 * server's print draw from here, so what is seen is what prints.
 * Millimetres; x is from the left of the paper, y from the top of the band.
 */

export const BANDS = { header: "رأس المستند", columns: "عناوين الأعمدة (تتكرر في كل صفحة)", line: "سطر الصنف (يتكرر لكل صنف)", footer: "الإجماليات والذيل" };
export type Band = keyof typeof BANDS;
export const KINDS = { text: "نص أو حقل", line: "خط", box: "مربع", logo: "شعار الشركة", qr: "رمز QR", stamp: "ختم الشركة", image: "صورة", barcode: "باركود رقم المستند" };
export type Kind = keyof typeof KINDS;
export const CONDITIONS = { filled: "له قيمة", empty: "فارغ أو صفر", equals: "يساوي", not: "لا يساوي", more: "أكبر من", less: "أقل من" };
/** Printed only when the field is so. `close`: what is under it moves up into its place. */
export type When = { field: string; is: keyof typeof CONDITIONS; value?: string; close?: boolean };
/** As it was when the document was issued: later collections are not tied to one invoice. */
export const PAID_STATES = ["مدفوعة", "مدفوعة جزئيًا", "آجلة"] as const;
export type Piece = {
  id: string; band: Band; kind: Kind; x: number; y: number; w: number; h: number;
  /** Words, with fields as {name}. */ text?: string; size?: number; bold?: boolean; align?: "right" | "center" | "left"; top?: boolean;
  /** #hex, or "main" for the design's colour. */ color?: string; fill?: string; border?: number; /** The frame's own colour. */ edge?: string; src?: string; when?: When;
  /** Its own font; without one, the design's. */ font?: keyof typeof FONTS; italic?: boolean; underline?: boolean; /** Of the letter's height. */ spacing?: number;
  /** How a line or a frame is drawn. */ dash?: keyof typeof DASHES; /** Round corners, mm. */ radius?: number; /** Degrees. */ angle?: number; /** Per cent. */ opacity?: number;
  /** Pieces that are picked and moved together. */ group?: string;
};
export const DASHES = { solid: "متصل", dashed: "متقطع", dotted: "منقط", double: "مزدوج" };
export const PAPERS = { A4: [210, 297], A5: [148, 210], Letter: [216, 279], R80: [80, 0], R58: [58, 0] } as const;
export type Design = { paper: keyof typeof PAPERS; landscape: boolean; font: keyof typeof FONTS; color: string; /** Empty lines fill the table up to this many. */ rows: number; arabicDigits?: boolean; bands: Record<Band, number>; pieces: Piece[] };
/** `pictures` are data addresses. */
export type DesignData = { fields: Record<string, string>; lines: Array<Record<string, string>>; pictures: { logo?: string; qr?: string; stamp?: string } };

const windows = (label: string, name: string) => ({ label, regular: name, bold: name, files: [] as string[] });
export const FONTS = {
  tajawal: { label: "تجوال", regular: "OS Tajawal 500", bold: "OS Tajawal 700", files: ["OS-Tajawal-500", "OS-Tajawal-700"] }, plex: { label: "بلكس", regular: "OS1588 Arabic R", bold: "OS1588 Arabic B", files: ["OS1588-Arabic-Regular", "OS1588-Arabic-SemiBold"] },
  naskh: { label: "نسخ", regular: "OS Naskh R", bold: "OS Naskh B", files: ["OS-Naskh-Regular", "OS-Naskh-Bold"] }, sans: { label: "نوتو", regular: "OS Sans Arabic R", bold: "OS Sans Arabic B", files: ["OS-SansAr-Regular", "OS-SansAr-Bold"] }, dejavu: { label: "ديجافو", regular: "OS DV R", bold: "OS DV B", files: ["OS-DV-Regular", "OS-DV-Bold"] },
  // These are on the computer that prints, not in the program.
  tahoma: windows("تاهوما", "Tahoma"), arial: windows("أريال", "Arial"), times: windows("تايمز", "Times New Roman"), segoe: windows("سيجو", "Segoe UI"), calibri: windows("كاليبري", "Calibri"), courier: windows("كوريير", "Courier New"),
  majalla: windows("سكال مجلة", "Sakkal Majalla"), traditional: windows("عربي تقليدي", "Traditional Arabic"), simplified: windows("عربي مبسط", "Simplified Arabic"), typesetting: windows("عربي طباعي", "Arabic Typesetting"), andalus: windows("أندلس", "Andalus"), aldhabi: windows("الذهبي", "Aldhabi"),
};
const boldOf = (font: keyof typeof FONTS) => `font-weight:${FONTS[font].files.length ? "normal" : "bold"};font-family:'${FONTS[font].bold}',Tahoma,sans-serif`;
/** Every font a design prints with. */
export const fontsIn = (d: Pick<Design, "font" | "pieces">) => [...new Set([d.font, ...d.pieces.flatMap(p => (p.font ? [p.font] : []))])];
export const fontFaces = (font: keyof typeof FONTS) => FONTS[font].files.map((file, i) => `@font-face{font-family:'${i ? FONTS[font].bold : FONTS[font].regular}';src:url('/print-library/fonts/${file}.ttf') format('truetype')}`).join("");

// ── Fields ────────────────────────────────────────────────────────────────────

const COMPANY = { company: "اسم الشركة", company_en: "اسم الشركة إنجليزي", company_vat: "الرقم الضريبي للشركة", company_cr: "السجل التجاري", company_phone: "جوال الشركة", company_email: "بريد الشركة", company_address: "عنوان الشركة" };
const DOCUMENT = { title: "عنوان المستند", title_en: "عنوان المستند إنجليزي", number: "رقم المستند", date: "التاريخ", notes: "ملاحظات", printed_by: "اسم من قام بالطباعة", printed_at: "وقت الطباعة" };
const PARTY = { party_label: "تسمية الطرف (العميل / المورد)", party: "اسم العميل أو المورد", party_vat: "الرقم الضريبي للطرف", party_code: "رمز الطرف", party_phone: "جوال الطرف", party_address: "عنوان الطرف" };
export const GROUPS = {
  commercial: {
    label: "الفواتير والعروض والأوامر", types: ["out_invoice", "out_refund", "quotation", "sale_order", "in_invoice", "in_refund", "purchase_order"],
    fields: { ...DOCUMENT, datetime: "التاريخ والوقت", due: "تاريخ الاستحقاق", payment: "نوع الدفع", warehouse: "الفرع أو المخزن", salesman: "البائع", order_ref: "رقم الأمر أو المرجع", origin: "الفاتورة الأصلية", number_label: "تسمية رقم المستند", date_label: "تسمية تاريخ المستند", supply: "تاريخ التوريد أو الاستلام", supply_label: "تسمية تاريخ التوريد", reference_label: "تسمية المرجع", reference: "رقم الطلب أو الفاتورة الأصلية", ...PARTY, seller: "اسم البائع", seller_vat: "الرقم الضريبي للبائع", seller_cr: "السجل التجاري للبائع", seller_address: "عنوان البائع", seller_phone: "جوال البائع", buyer: "اسم المشتري", buyer_vat: "الرقم الضريبي للمشتري", buyer_code: "رمز المشتري", buyer_address: "عنوان المشتري", buyer_phone: "جوال المشتري", subtotal: "الإجمالي قبل الخصم", discount: "الخصم", untaxed: "الإجمالي قبل الضريبة", tax: "الضريبة", total: "الإجمالي النهائي", status: "حالة السداد عند الإصدار", paid: "المدفوع", remaining: "المتبقي", words: "المبلغ كتابة", words_en: "المبلغ كتابة إنجليزي", currency: "العملة", items: "عدد الأصناف", quantity: "إجمالي الكميات", ...COMPANY },
    line: { no: "م", code: "كود الصنف", name: "اسم الصنف", full: "الصنف بالرمز والاسم", barcode: "باركود الصنف", unit: "الوحدة", qty: "الكمية", price: "السعر", discount: "الخصم", discount_pct: "نسبة الخصم", taxable: "قبل الضريبة", tax_pct: "نسبة الضريبة", tax: "الضريبة", total: "الإجمالي" },
  },
  voucher: { label: "سندات القبض والصرف", types: ["payment_in", "payment_out"], fields: { ...DOCUMENT, ...PARTY, amount: "المبلغ", words: "المبلغ كتابة", currency: "العملة", method: "طريقة الدفع", check_no: "رقم الشيك", about: "وذلك عن", ...COMPANY }, line: {} },
  stock: { label: "سندات المخزون", types: ["picking_in", "picking_out", "picking_int"], fields: { ...DOCUMENT, from: "من", to: "إلى", warehouse: "المخزن", salesman: "المستخدم", order_ref: "المرجع", items: "عدد الأصناف", quantity: "إجمالي الكميات", ...COMPANY }, line: { no: "م", code: "كود الصنف", name: "اسم الصنف", lot: "التشغيلة والصلاحية", unit: "الوحدة", qty: "الكمية" } },
  journal: { label: "قيود اليومية", types: ["journal_entry"], fields: { ...DOCUMENT, kind: "نوع القيد", book: "الدفتر", order_ref: "المرجع", debit: "إجمالي المدين", credit: "إجمالي الدائن", words: "المبلغ كتابة", ...COMPANY }, line: { no: "م", code: "كود الحساب", name: "اسم الحساب", note: "البيان", cost: "مركز التكلفة", currency: "العملة", rate: "معدل التحويل", debit: "مدين", credit: "دائن" } },
} as const;
export type Group = keyof typeof GROUPS | "receipt";
/** The 80 mm receipt has the invoice's fields. */
export const groupOf = (group: Group) => (group === "receipt" ? { ...GROUPS.commercial, label: "إيصال 80 مم", types: ["pos_receipt"] as const } : GROUPS[group]);
export const groupFor = (type: string) => (type === "pos_receipt" ? "receipt" : (Object.keys(GROUPS) as Array<keyof typeof GROUPS>).find(group => (GROUPS[group].types as readonly string[]).includes(type))) as Group | undefined;
export const fieldsOf = (group: Group, band: Band): Record<string, string> => (band === "line" ? groupOf(group).line : groupOf(group).fields);

// ── Drawing ───────────────────────────────────────────────────────────────────

const escape = (value: string) => value.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const FIELD = /\{(\w+)\}/g;
/** A word with Latin letters (a number like MJ100, an email) keeps its digits. */
const arabic = (value: string) => value.split(/(\s+)/).map(word => (/[A-Za-z]/.test(word) ? word : word.replace(/(?<=\d)[.,](?=\d)/g, c => (c === "." ? "٫" : "٬")).replace(/\d/g, c => "٠١٢٣٤٥٦٧٨٩"[Number(c)]))).join("");
const within = (value: number, most: number) => Math.max(0, Math.min(most, value));

export const designCss = (d: Design) => `.fd{direction:ltr;width:${sizeOf(d).width}mm;color:#111;font-family:'${FONTS[d.font].regular}',Tahoma,sans-serif;font-size:10pt;line-height:1.3;background:#fff}.fd *{box-sizing:border-box;margin:0;padding:0}.fd b{${boldOf(d.font)}}.fd img{display:block;width:100%;height:100%;object-fit:contain}.fd table{width:100%;border-collapse:collapse;table-layout:fixed}.fd thead{display:table-header-group}.fd tr{break-inside:avoid}.fd td{border:0}.fd .b{position:relative;overflow:visible}.fd .r{display:grid;grid-template-columns:minmax(0,1fr)}`;
export const sizeOf = (d: Pick<Design, "paper" | "landscape">) => { const [w, h] = PAPERS[d.paper]; return h && d.landscape ? { width: h, height: w } : { width: w, height: h }; };

/** "1,250.00" as a number. A date or a number with a unit is none. */
const figure = (text: string) => { const plain = text.replace(/[٠-٩]/g, c => String("٠١٢٣٤٥٦٧٨٩".indexOf(c))).replace(/[,٬\s]/g, "").replace("٫", "."); return /^-?\d+(\.\d+)?%?$/.test(plain) ? parseFloat(plain) : NaN; };
export function isShown(when: When | undefined, values: Record<string, string>): boolean {
  if (!when) return true;
  const has = (values[when.field] ?? "").trim(); const wanted = (when.value ?? "").trim(); const a = figure(has); const b = figure(wanted);
  const same = Number.isNaN(a) || Number.isNaN(b) ? has === wanted : a === b;
  switch (when.is) {
    case "filled": return has !== "" && a !== 0;
    case "empty": return has === "" || a === 0;
    case "equals": return same;
    case "not": return !same;
    case "more": return a > b;
    default: return a < b;
  }
}

/** A band's pieces that print, and its height. A hidden row across the page shortens the band; one in a column, such as a line of the totals, pulls up only what is stacked under it there. */
export function arrange(d: Design, band: Band, values: Record<string, string>): { pieces: Piece[]; height: number } {
  const all = d.pieces.filter(p => p.band === band); const hidden = all.filter(p => !isShown(p.when, values)); let height = d.bands[band];
  const pieces = all.filter(p => !hidden.includes(p)).map(p => ({ ...p })); if (band === "line" || band === "columns") return { pieces, height };
  type Gap = { left: number; right: number; top: number; bottom: number }; let gaps: Gap[] = [];
  // Pieces side by side are one row.
  for (const p of hidden.filter(one => one.when?.close)) {
    let gap: Gap = { left: p.x, right: p.x + p.w, top: p.y, bottom: p.y + p.h };
    for (let i = 0; i < gaps.length; i++) { const g = gaps[i]; const thin = Math.min(0.3, (g.bottom - g.top) / 2, (gap.bottom - gap.top) / 2); if (Math.min(g.bottom, gap.bottom) - Math.max(g.top, gap.top) < thin || Math.max(g.left, gap.left) - Math.min(g.right, gap.right) > 15) continue; gap = { left: Math.min(g.left, gap.left), right: Math.max(g.right, gap.right), top: Math.min(g.top, gap.top), bottom: Math.max(g.bottom, gap.bottom) }; gaps = gaps.filter(one => one !== g); i = -1; }
    gaps.push(gap);
  }
  for (const { left, right, top, bottom } of gaps.sort((a, b) => b.bottom - a.bottom)) {
    const size = bottom - top; const wide = right - left >= sizeOf(d).width * 0.8; const middle = (p: Piece) => p.x + p.w / 2;
    const near = pieces.filter(p => wide || (middle(p) >= left - 0.5 && middle(p) <= right + 0.5 && p.w <= (right - left) * 1.2 + 1));
    const across = near.filter(p => p.y < bottom - 0.3 && p.y + p.h > top + 0.3); const frame = (p: Piece) => (p.kind === "box" || p.kind === "line") && p.y <= top + 0.3 && p.y + p.h >= bottom - 0.3;
    // Something else still prints there.
    if (!across.every(frame)) continue;
    for (const p of across) p.h = Math.max(0, p.h - size);
    let end = bottom;
    for (const p of near.filter(one => !across.includes(one) && one.y >= bottom - 0.3).sort((a, b) => a.y - b.y)) { if (!wide && p.y - end > 2) break; end = Math.max(end, p.y + p.h); p.y -= size; }
    if (wide) height -= size;
  }
  return { pieces: pieces.filter(p => p.h > 0.05), height: Math.max(0, height) };
}

/** One band. The line's pieces share a cell of a grid, so a long name makes the whole line taller. `names` shows the fields' names instead of their values; the canvas also shows where a missing picture goes. */
export function drawBand(d: Design, band: Band, data: DesignData, line: Record<string, string> | null = null, names?: Record<string, string>, canvas = false): string {
  const row = band === "line"; const colour = (value?: string) => (value === "main" ? d.color : value && /^#[\da-f]{3,8}$/i.test(value) ? value : "");
  // The line's own values come before the document's of the same name.
  const values = row ? line && { ...data.fields, ...line } : data.fields;
  // On the canvas everything is there to be changed.
  const { pieces: printed, height } = canvas ? { pieces: d.pieces.filter(p => p.band === band), height: d.bands[band] } : arrange(d, band, values ?? data.fields);
  const pieces = printed.map(p => {
    const whole = row && (p.kind === "line" || p.kind === "box") && p.y <= 0.6 && p.y + p.h >= height - 0.6;
    // A rule under the line stays under it when the line grows.
    const under = row && !whole && p.kind === "line" && p.w > p.h && p.y + p.h >= height - 0.6;
    const place = under ? `grid-area:1/1;margin-left:${p.x}mm;width:${p.w}mm;height:${p.h}mm;align-self:end` : row ? `grid-area:1/1;margin-left:${p.x}mm;margin-top:${p.y}mm;width:${p.w}mm;${whole ? "align-self:stretch" : `align-self:start;min-height:${p.h}mm`}` : `position:absolute;left:${p.x}mm;top:${p.y}mm;width:${p.w}mm;height:${p.h}mm`;
    const edge = p.border ? `border:${within(p.border, 5)}mm ${p.dash && Object.hasOwn(DASHES, p.dash) ? p.dash : "solid"} ${colour(p.edge) || colour(p.kind === "box" || !p.fill ? p.color : "") || "#111"};` : ""; const fill = colour(p.fill) ? `background:${colour(p.fill)};` : "";
    const look = `${p.radius ? `border-radius:${within(p.radius, 200)}mm;` : ""}${p.angle ? `transform:rotate(${Number(p.angle)}deg);` : ""}${p.opacity !== undefined && p.opacity < 100 ? `opacity:${within(p.opacity, 100) / 100};` : ""}`;
    const put = (style: string, inside = "") => `<div style="${place};${look}${style}">${inside}</div>`;
    const picture = (src: string | undefined, label: string) => (isPicture(src) ? put(`${edge}${fill}${row ? `height:${p.h}mm` : ""}`, `<img src="${src}" alt="">`) : canvas ? put("border:0.2mm dashed #94a3b8;color:#64748b;font-size:8pt;display:flex;align-items:center;justify-content:center", label) : "");
    switch (p.kind) {
      case "line": {
        if (!p.dash || p.dash === "solid" || !Object.hasOwn(DASHES, p.dash)) return put(`background:${colour(p.color) || "#111"}`);
        // Two lines need room between them.
        const thick = Math.max(Math.min(p.w, p.h), p.dash === "double" ? 0.8 : 0.1); return put(`border:0 none;border-${p.w >= p.h ? "top" : "left"}:${thick}mm ${p.dash} ${colour(p.color) || "#111"}`);
      }
      case "box": return put(`${edge}${fill}`);
      case "logo": return picture(data.pictures.logo, KINDS.logo);
      case "qr": return picture(data.pictures.qr, KINDS.qr);
      case "stamp": return picture(data.pictures.stamp, KINDS.stamp);
      case "image": return picture(p.src, KINDS.image);
      case "barcode": return put("", data.fields.number ? BarcodeService.generateSvg(data.fields.number, { height: 50, textSize: 14 }).replace("<svg ", '<svg style="width:100%;height:100%" ') : "");
      default: {
        // A line of words whose fields are all empty is left out, words and all.
        const text = (p.text ?? "").split("\n").map(words => { const used = [...words.matchAll(FIELD)].map(m => m[1]); if (!names && used.length && (!values || used.every(name => !values[name]))) return null; const said = words.replace(FIELD, (_all, name) => (names ? `«${names[name] ?? name}»` : values?.[name] ?? "")); return escape(d.arabicDigits && !names ? arabic(said) : said); }).filter(words => words !== null).join("<br>");
        if (!text && !edge && !fill) return "";
        return put(`${edge}${fill}direction:rtl;display:flex;flex-direction:column;justify-content:${p.top ? "flex-start" : "center"};text-align:${p.align ?? "right"};padding:0 1mm;overflow-wrap:anywhere;${p.font && Object.hasOwn(FONTS, p.font) ? `font-family:'${FONTS[p.font].regular}',Tahoma,sans-serif;` : ""}${p.italic ? "font-style:italic;" : ""}${p.underline ? "text-decoration:underline;" : ""}${p.spacing ? `line-height:${within(p.spacing, 5)};` : ""}color:${colour(p.color) || "#111"};font-size:${Math.max(4, Math.min(80, p.size ?? 10))}pt`, p.bold ? `<b${p.font && Object.hasOwn(FONTS, p.font) ? ` style="${boldOf(p.font)}"` : ""}>${text}</b>` : `<div>${text}</div>`);
      }
    }
  }).join("");
  return row ? `<div class="r" style="min-height:${height}mm">${pieces}</div>` : `<div class="b" style="height:${height}mm">${pieces}</div>`;
}

/** The whole document, ready for a browser. `foot` is drawn under it. Fonts are addresses. */
export function designPage(d: Design, data: DesignData, extra: { title: string; draft?: boolean; foot?: string }): { html: string; paper: { width: number; height: number } } {
  const { width, height } = sizeOf(d); const roll = !height; const edge = roll ? 2 : 5; const table = d.bands.line > 0 && d.pieces.some(p => p.band === "line");
  // A roll is cut where the receipt ends; a driver that asks first is told a length that surely holds it.
  const tall = (line: Record<string, string>) => Math.max(d.bands.line, ...d.pieces.filter(p => p.band === "line" && p.kind === "text").map(p => { const size = p.size ?? 10; const letters = (p.text ?? "").replace(FIELD, (_all, name) => line[name] ?? "").length; return p.y + Math.ceil((letters * size * 0.21) / Math.max(2, p.w - 2)) * size * 0.47; }));
  const long = roll ? Math.ceil(arrange(d, "header", data.fields).height + d.bands.columns + data.lines.reduce((sum, line) => sum + tall(line), 0) + Math.max(0, d.rows - data.lines.length) * d.bands.line + arrange(d, "footer", data.fields).height + (extra.foot ? 45 : 0) + 2 * edge + 4) : height;
  const rows = table ? [...data.lines, ...Array.from({ length: Math.max(0, d.rows - data.lines.length) }, () => null)] : [];
  const body = `<div class="fd">${drawBand(d, "header", data)}${table ? `<table>${d.bands.columns ? `<thead><tr><td>${drawBand(d, "columns", data)}</td></tr></thead>` : ""}<tbody>${rows.map(line => `<tr><td>${drawBand(d, "line", data, line)}</td></tr>`).join("")}</tbody></table>` : drawBand(d, "columns", data)}<div style="break-inside:avoid">${drawBand(d, "footer", data)}${extra.foot ? `<div style="padding:0 8mm">${extra.foot}</div>` : ""}</div></div>`;
  const draft = extra.draft ? '<div style="position:fixed;left:0;right:0;top:90mm;z-index:-1;text-align:center;font:bold 64pt Tahoma;color:#e6e6e6">مسودة</div>' : "";
  return { paper: { width, height: roll ? 200 : height }, html: `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${escape(extra.title)}</title><style>${fontsIn(d).map(fontFaces).join("")}${designCss(d)}body{margin:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}${draft ? ".fd{background:none}" : ""}@page{size:${width}mm ${long}mm;margin:${edge}mm 0${roll ? "" : `;@bottom-left{content:"صفحة " counter(page) " من " counter(pages);font:7pt Tahoma;color:#555;direction:rtl;margin-left:10mm}`}}@media screen{body{width:${width}mm;margin:0 auto;padding:${edge}mm 0${roll ? "" : `;min-height:${height - 1}mm`}}}</style></head><body>${draft}${body}</body></html>` };
}
