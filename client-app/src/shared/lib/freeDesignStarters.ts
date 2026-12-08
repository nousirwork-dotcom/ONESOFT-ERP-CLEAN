import { asCodes, codesOf } from "./fieldCodes.js";
import type { Band, Design, Group, Piece } from "./freeDesign";

/** Finished designs, made of the same pieces a user puts. Each opens in the designer to be changed. */

type More = Partial<Omit<Piece, "id" | "band" | "kind" | "x" | "y" | "w" | "h">>;
class Page {
  pieces: Piece[] = [];
  constructor(private band: Band = "header") {}
  on(band: Band) { this.band = band; return this; }
  put(kind: Piece["kind"], x: number, y: number, w: number, h: number, more: More = {}) { this.pieces.push({ id: `p${this.pieces.length + 1}`, band: this.band, kind, x, y, w, h, ...more }); return this; }
  text(x: number, y: number, w: number, h: number, text: string, size = 10, more: More = {}) { return this.put("text", x, y, w, h, { text, size, ...more }); }
  box(x: number, y: number, w: number, h: number, more: More = {}) { return this.put("box", x, y, w, h, { border: 0.2, color: "#9ca3af", ...more }); }
  line(x: number, y: number, w: number, h: number, color = "#9ca3af") { return this.put("line", x, y, w, h, { color }); }
  /** A label and its value side by side, the label on the right. */
  pair(x: number, y: number, w: number, h: number, label: string, field: string, part = 0.36, size = 9) { const l = w * part; return this.box(x, y, w, h).line(x + w - l, y, 0.2, h).text(x + w - l, y, l, h, label, size - 0.5, { color: "#4b5563" }).text(x, y, w - l, h, field, size, { bold: true }); }
  /** Column titles, a line of fields and the lines between them, from the right. */
  table(x: number, cols: Array<[field: string, ar: string, en: string, width: number, align?: Piece["align"]]>, o: { head: number; row: number; size: number; headFill?: string; headColor?: string; rules: boolean }) {
    const width = cols.reduce((sum, col) => sum + col[3], 0);
    this.on("columns").box(x, 0, width, o.head, { fill: o.headFill, border: o.headFill ? 0 : 0.2, color: o.headColor ?? "#9ca3af" }); if (!o.headFill && !o.rules) this.pieces.pop();
    let right = x + width;
    for (const [field, ar, en, w, align = "center"] of cols) {
      right -= w;
      this.on("columns").text(right, 0, w, o.head, en ? `${ar}\n${en}` : ar, o.size, { bold: true, align, color: o.headColor });
      this.on("line").text(right, 0, w, o.row, `{${field}}`, o.size, { align });
      if (o.rules) { this.on("columns").line(right, 0, 0.2, o.head, o.headFill ? "#ffffff" : "#9ca3af"); this.on("line").line(right, 0, 0.2, o.row); }
    }
    if (o.rules) this.on("line").line(x + width - 0.2, 0, 0.2, o.row);
    this.on("line").line(x, o.row - 0.2, width, 0.2, o.rules ? "#9ca3af" : "#d1d5db");
    return this;
  }
}
type Starter = { id: string; group: Group; name: string; hint: string; design: Design };
const A4 = { paper: "A4" as const, landscape: false };
const CONTACT = "{company_address}   {company_phone}   {company_email}";

/** The one like a trade's printed invoice: the company on one side, the logo on the other, framed data and a ruled table. */
function ruled(): Design {
  const p = new Page();
  p.text(115, 2, 85, 9, "{company}", 15, { bold: true, color: "main" }).text(115, 11, 85, 14, "سجل تجاري: {company_cr}\nالرقم الضريبي: {company_vat}\n{company_address}", 8.5, { top: true, color: "#374151" });
  p.put("logo", 10, 1, 60, 24).line(10, 27, 190, 0.5, "main").text(60, 29, 90, 9, "{title}", 15, { bold: true, align: "center", color: "main" }).text(60, 37, 90, 5, "{title_en}", 8.5, { align: "center", color: "#6b7280" });
  p.put("qr", 10, 43, 34, 32);
  p.pair(123, 44, 77, 7.5, "رقم المستند", "{number}").pair(46, 44, 75, 7.5, "نوع الدفع", "{payment}").pair(123, 52.5, 77, 7.5, "{party_label}", "{party}").pair(46, 52.5, 75, 7.5, "الرقم الضريبي", "{party_vat}").pair(123, 61, 77, 7.5, "الكود", "{party_code}").pair(46, 61, 75, 7.5, "التاريخ", "{date}").pair(46, 69.5, 154, 7.5, "العنوان", "{party_address}   {party_phone}", 0.18);
  p.table(10, [["code", "رقم الصنف", "Item Code", 26], ["name", "البيان", "Description", 62, "right"], ["unit", "الوحدة", "Unit", 14], ["qty", "الكمية", "Qty", 18], ["price", "السعر", "Price", 23], ["tax", "الضريبة", "VAT", 20], ["total", "الإجمالي", "Total", 27]], { head: 11, row: 7, size: 8.5, headFill: "#e8efe6", headColor: "#1f2937", rules: true });
  p.on("footer").text(104, 3, 96, 14, "المبلغ كتابةً:\n{words}", 9, { border: 0.2, color: "#374151" }).text(104, 19, 96, 14, "ملاحظات: {notes}\nالفاتورة الأصلية: {origin}", 8.5, { top: true });
  p.pair(10, 3, 90, 7.5, "الإجمالي قبل الخصم", "{subtotal}", 0.5).pair(10, 10.5, 90, 7.5, "الخصم", "{discount}", 0.5).pair(10, 18, 90, 7.5, "ضريبة القيمة المضافة", "{tax}", 0.5).box(10, 25.5, 90, 9, { fill: "main", border: 0 }).text(55, 25.5, 45, 9, "الإجمالي النهائي", 10.5, { bold: true, color: "#ffffff" }).text(10, 25.5, 45, 9, "{total} {currency}", 11.5, { bold: true, color: "#ffffff" });
  p.text(140, 40, 50, 6, "المستلم", 9.5, { align: "center" }).text(80, 40, 50, 6, "البائع: {salesman}", 9.5, { align: "center" }).text(20, 40, 50, 6, "الختم", 9.5, { align: "center" }).line(140, 58, 50, 0.2).line(80, 58, 50, 0.2).line(20, 58, 50, 0.2).line(10, 63, 190, 0.3, "main").text(10, 64, 190, 6, CONTACT, 8, { align: "center", color: "#6b7280" });
  return { ...A4, font: "plex", color: "#1f4e79", rows: 14, bands: { header: 80, columns: 11, line: 7, footer: 71 }, pieces: p.pieces };
}
/** A coloured band with the title and number in it, and an open table. */
function modern(): Design {
  const p = new Page();
  p.box(0, 0, 210, 34, { fill: "main", border: 0 }).text(95, 5, 105, 12, "{company}", 18, { bold: true, color: "#ffffff" }).text(95, 17, 105, 12, "الرقم الضريبي: {company_vat}\n{company_address}", 8.5, { color: "#ffffff", top: true }).text(10, 5, 80, 12, "{title}", 17, { bold: true, align: "left", color: "#ffffff" }).text(10, 17, 80, 6, "{title_en}", 8.5, { align: "left", color: "#ffffff" });
  p.text(130, 39, 70, 5, "{party_label}", 8.5, { color: "main", bold: true }).text(110, 44, 90, 8, "{party}", 13, { bold: true }).text(110, 52, 90, 15, "الرقم الضريبي: {party_vat}\n{party_address}\n{party_phone}", 9, { top: true, color: "#4b5563" });
  p.text(72, 39, 34, 5, "رقم المستند", 8.5, { color: "main", bold: true }).text(62, 44, 44, 7, "{number}", 11, { bold: true }).text(72, 52, 34, 5, "التاريخ", 8.5, { color: "main", bold: true }).text(62, 57, 44, 7, "{date}", 11, { bold: true }).put("qr", 10, 37, 34, 33).text(72, 64, 34, 5, "{payment}", 9, { color: "#4b5563" });
  p.table(10, [["no", "#", "", 10], ["name", "الصنف", "", 74, "right"], ["qty", "الكمية", "", 22], ["price", "السعر", "", 26], ["tax", "الضريبة", "", 24], ["total", "الإجمالي", "", 34]], { head: 10, row: 9, size: 10, headFill: "#f3f4f6", headColor: "main", rules: false });
  p.on("footer").text(60, 4, 45, 7, "قبل الضريبة", 10, { color: "#4b5563" }).text(10, 4, 50, 7, "{untaxed}", 11, { align: "left" }).text(60, 11, 45, 7, "الخصم", 10, { color: "#4b5563" }).text(10, 11, 50, 7, "{discount}", 11, { align: "left" }).text(60, 18, 45, 7, "الضريبة 15%", 10, { color: "#4b5563" }).text(10, 18, 50, 7, "{tax}", 11, { align: "left" }).box(10, 27, 95, 13, { fill: "main", border: 0 }).text(60, 27, 43, 13, "الإجمالي", 13, { bold: true, color: "#ffffff" }).text(12, 27, 50, 13, "{total} {currency}", 15, { bold: true, align: "left", color: "#ffffff" });
  p.text(110, 4, 90, 14, "{words}", 10, { top: true, bold: true }).text(110, 20, 90, 20, "{notes}", 9, { top: true, color: "#4b5563" }).put("logo", 160, 42, 40, 20).line(10, 64, 190, 0.3, "#d1d5db").text(10, 65, 190, 6, CONTACT, 8.5, { align: "center", color: "#6b7280" });
  return { ...A4, font: "tajawal", color: "#0f766e", rows: 8, bands: { header: 73, columns: 10, line: 9, footer: 72 }, pieces: p.pieces };
}
/** Arabic and English, every figure the tax invoice asks for. */
function bilingual(): Design {
  const p = new Page();
  p.put("logo", 83, 0, 44, 24).text(132, 1, 68, 9, "{company}", 13, { bold: true, color: "main" }).text(132, 10, 68, 13, "الرقم الضريبي: {company_vat}\nالسجل التجاري: {company_cr}", 8.5, { top: true }).text(10, 1, 68, 9, "{company_en}", 12, { bold: true, align: "left", color: "main" }).text(10, 10, 68, 13, "VAT No: {company_vat}\nC.R: {company_cr}", 8.5, { align: "left", top: true });
  p.box(10, 27, 190, 9, { fill: "main", border: 0 }).text(105, 27, 93, 9, "{title}", 13, { bold: true, color: "#ffffff" }).text(12, 27, 93, 9, "{title_en}", 12, { bold: true, align: "left", color: "#ffffff" });
  const rows: Array<[string, string, string]> = [["رقم المستند", "No.", "{number}"], ["التاريخ", "Date", "{date}"], ["الاستحقاق", "Due", "{due}"], ["الدفع", "Payment", "{payment}"]]; const who: Array<[string, string, string]> = [["الاسم", "Name", "{party}"], ["الرقم الضريبي", "VAT", "{party_vat}"], ["العنوان", "Address", "{party_address}"], ["الجوال", "Phone", "{party_phone}"]];
  rows.forEach(([ar, en, field], i) => { const y = 39 + i * 7; p.box(47, y, 68, 7).text(91, y, 24, 7, ar, 8.5, { color: "#4b5563" }).text(47, y, 15, 7, en, 7.5, { align: "left", color: "#6b7280" }).text(61, y, 31, 7, field, 9, { bold: true, align: "center" }); });
  who.forEach(([ar, en, field], i) => { const y = 39 + i * 7; p.box(117, y, 83, 7).text(177, y, 23, 7, ar, 8.5, { color: "#4b5563" }).text(117, y, 15, 7, en, 7.5, { align: "left", color: "#6b7280" }).text(131, y, 47, 7, field, 9, { bold: true, align: "center" }); });
  p.put("qr", 10, 38, 34, 30);
  p.table(10, [["no", "م", "No", 8], ["code", "الكود", "Code", 20], ["name", "الصنف", "Description", 50, "right"], ["qty", "الكمية", "Qty", 15], ["price", "السعر", "Price", 20], ["discount", "الخصم", "Disc.", 16], ["taxable", "الخاضع", "Taxable", 21], ["tax", "الضريبة", "VAT", 17], ["total", "الإجمالي", "Total", 23]], { head: 11, row: 7, size: 8, headFill: "main", headColor: "#ffffff", rules: true });
  const sums: Array<[string, string, string]> = [["الإجمالي قبل الخصم", "Total", "{subtotal}"], ["الخصم", "Discount", "{discount}"], ["الخاضع للضريبة", "Taxable", "{untaxed}"], ["ضريبة القيمة المضافة", "VAT", "{tax}"]];
  p.on("footer"); sums.forEach(([ar, en, field], i) => { const y = 3 + i * 7; p.box(10, y, 95, 7).text(62, y, 43, 7, ar, 9).text(37, y, 25, 7, en, 7.5, { align: "left", color: "#6b7280" }).text(10, y, 28, 7, field, 9.5, { bold: true, align: "center" }); });
  p.box(10, 31, 95, 9, { fill: "main", border: 0 }).text(62, 31, 43, 9, "الإجمالي المستحق", 10.5, { bold: true, color: "#ffffff" }).text(10, 31, 48, 9, "{total} {currency}", 11.5, { bold: true, align: "center", color: "#ffffff" });
  p.text(109, 3, 91, 18, "{words}\n{words_en}", 9, { border: 0.2, color: "#374151", align: "center" }).text(109, 23, 91, 17, "{notes}", 8.5, { top: true }).text(140, 44, 55, 6, "المستلم / Received by", 8.5, { align: "center" }).text(15, 44, 55, 6, "عن الشركة / For the company", 8.5, { align: "center" }).line(140, 61, 55, 0.2).line(15, 61, 55, 0.2).text(10, 65, 190, 6, CONTACT, 8, { align: "center", color: "#6b7280" });
  return { ...A4, font: "plex", color: "#1e3a5f", rows: 13, bands: { header: 70, columns: 11, line: 7, footer: 72 }, pieces: p.pieces };
}

function receipt(boxed: boolean): Design {
  const p = new Page();
  p.put("logo", 20, 0, 40, 16).text(3, 16, 74, 8, "{company}", 13, { bold: true, align: "center" }).text(3, 24, 74, 9, "الرقم الضريبي: {company_vat}\n{company_address}   {company_phone}", 8, { align: "center", top: true });
  if (boxed) p.box(3, 34, 74, 8, { fill: "#111111", border: 0 });
  p.text(3, 34, 74, 8, "{title}", 11, { bold: true, align: "center", color: boxed ? "#ffffff" : "#111111" }).text(3, 43, 74, 18, "رقم الفاتورة: {number}\nالتاريخ: {datetime}\nالعميل: {party}\nالبائع: {salesman}", 8.5, { top: true });
  p.on("columns").line(3, 0, 74, 0.3, "#111111").text(43, 0.5, 34, 6, "الصنف", 8.5, { bold: true }).text(32, 0.5, 12, 6, "الكمية", 8, { bold: true, align: "center" }).text(19, 0.5, 13, 6, "السعر", 8, { bold: true, align: "center" }).text(1, 0.5, 18, 6, "الإجمالي", 8, { bold: true, align: "center" }).line(3, 6.7, 74, 0.3, "#111111");
  p.on("line").text(43, 0, 34, 6, "{name}", 8.5).text(32, 0, 12, 6, "{qty}", 8.5, { align: "center" }).text(18, 0, 15, 6, "{price}", 8.5, { align: "center" }).text(1, 0, 18, 6, "{total}", 8.5, { align: "center" });
  p.on("footer").line(3, 0.5, 74, 0.3, "#111111").text(37, 2, 40, 5, "قبل الضريبة", 9).text(3, 2, 34, 5, "{untaxed}", 9, { align: "left" }).text(37, 7, 40, 5, "الضريبة 15%", 9).text(3, 7, 34, 5, "{tax}", 9, { align: "left" });
  if (boxed) p.box(3, 13, 74, 9, { border: 0.4, color: "#111111" });
  p.text(42, 13, 34, 9, "الإجمالي", 12, { bold: true }).text(4, 13, 40, 9, "{total} {currency}", 13, { bold: true, align: "left" }).text(3, 23, 74, 5, "الدفع: {payment}", 9, { align: "center" }).put("qr", 24, 29, 32, 32).text(3, 62, 74, 6, "شكرًا لزيارتكم", 9.5, { bold: true, align: "center" });
  return { paper: "R80", landscape: false, font: "tahoma", color: "#111111", rows: 0, bands: { header: 62, columns: 7, line: 6, footer: 69 }, pieces: p.pieces };
}

function voucher(): Design {
  const p = new Page();
  p.box(10, 0, 190, 125, { border: 0.5, color: "main" }).text(115, 4, 80, 9, "{company}", 15, { bold: true, color: "main" }).text(115, 13, 80, 12, "سجل تجاري: {company_cr}\nالرقم الضريبي: {company_vat}", 8.5, { top: true }).put("logo", 15, 4, 50, 21).line(10, 28, 190, 0.5, "main");
  p.box(75, 32, 60, 12, { fill: "main", border: 0 }).text(75, 32, 60, 12, "{title}", 16, { bold: true, align: "center", color: "#ffffff" }).pair(140, 34, 55, 8, "رقم", "{number}").pair(15, 34, 55, 8, "التاريخ", "{date}");
  p.text(150, 50, 45, 9, "{party_label}", 11).text(15, 50, 135, 9, "{party}", 12, { bold: true }).line(15, 59, 135, 0.2).text(150, 62, 45, 9, "مبلغ وقدره", 11).box(105, 62, 45, 9, { border: 0.4, color: "main" }).text(105, 62, 45, 9, "{amount} {currency}", 12.5, { bold: true, align: "center" }).text(15, 62, 88, 9, "{words}", 9.5, { bold: true }).line(15, 71, 88, 0.2);
  p.text(150, 74, 45, 9, "وذلك عن", 11).text(15, 74, 135, 9, "{about}", 11, { bold: true }).line(15, 83, 135, 0.2).text(150, 86, 45, 9, "طريقة الدفع", 11).text(80, 86, 70, 9, "{method}", 11, { bold: true }).text(15, 86, 62, 9, "رقم الشيك: {check_no}", 10);
  p.text(140, 101, 50, 6, "المستلم", 10, { align: "center" }).text(80, 101, 50, 6, "المحاسب", 10, { align: "center" }).text(20, 101, 50, 6, "المدير", 10, { align: "center" }).line(140, 118, 50, 0.2).line(80, 118, 50, 0.2).line(20, 118, 50, 0.2);
  return { ...A4, font: "plex", color: "#1f4e79", rows: 0, bands: { header: 127, columns: 0, line: 0, footer: 0 }, pieces: p.pieces };
}
function stock(): Design {
  const p = new Page();
  p.text(115, 1, 85, 9, "{company}", 15, { bold: true, color: "main" }).put("logo", 10, 0, 55, 22).line(10, 24, 190, 0.5, "main").text(60, 26, 90, 10, "{title}", 15, { bold: true, align: "center", color: "main" });
  p.pair(107, 39, 93, 8, "رقم السند", "{number}").pair(10, 39, 93, 8, "التاريخ", "{date}").pair(107, 48, 93, 8, "من", "{from}").pair(10, 48, 93, 8, "إلى", "{to}");
  p.table(10, [["no", "م", "", 12], ["code", "كود الصنف", "", 32], ["name", "اسم الصنف", "", 76, "right"], ["lot", "التشغيلة", "", 28], ["unit", "الوحدة", "", 18], ["qty", "الكمية", "", 24]], { head: 9, row: 8, size: 9.5, headFill: "#e8efe6", headColor: "#1f2937", rules: true });
  p.on("footer").text(110, 3, 90, 7, "إجمالي الكميات: {quantity}", 10.5, { bold: true }).text(10, 3, 98, 14, "{notes}", 9, { top: true }).text(140, 20, 50, 6, "أمين المخزن", 10, { align: "center" }).text(80, 20, 50, 6, "المستلم", 10, { align: "center" }).text(20, 20, 50, 6, "المعتمد", 10, { align: "center" }).line(140, 38, 50, 0.2).line(80, 38, 50, 0.2).line(20, 38, 50, 0.2);
  return { ...A4, font: "plex", color: "#1f4e79", rows: 14, bands: { header: 59, columns: 9, line: 8, footer: 40 }, pieces: p.pieces };
}
function journal(): Design {
  const p = new Page();
  p.text(115, 1, 85, 9, "{company}", 15, { bold: true, color: "main" }).put("logo", 10, 0, 55, 22).line(10, 24, 190, 0.5, "main").text(60, 26, 90, 10, "{title}", 15, { bold: true, align: "center", color: "main" });
  p.pair(107, 39, 93, 8, "رقم القيد", "{number}").pair(10, 39, 93, 8, "التاريخ", "{date}").pair(107, 48, 93, 8, "الدفتر", "{book}").pair(10, 48, 93, 8, "المرجع", "{order_ref}").text(10, 57, 190, 8, "البيان: {notes}", 9.5);
  p.table(10, [["code", "رقم الحساب", "", 26], ["name", "الحساب", "", 54, "right"], ["note", "البيان", "", 54, "right"], ["debit", "مدين", "", 28], ["credit", "دائن", "", 28]], { head: 9, row: 8, size: 9, headFill: "main", headColor: "#ffffff", rules: true });
  p.on("footer").box(10, 0, 56, 9, { color: "#9ca3af" }).line(38, 0, 0.2, 9).text(66, 0, 134, 9, "الإجمالي", 10, { bold: true, border: 0.2 }).text(38, 0, 28, 9, "{debit}", 9.5, { bold: true, align: "center" }).text(10, 0, 28, 9, "{credit}", 9.5, { bold: true, align: "center" }).text(10, 11, 190, 8, "{words}", 9.5, { bold: true });
  p.text(140, 24, 50, 6, "المحاسب", 10, { align: "center" }).text(80, 24, 50, 6, "المراجع", 10, { align: "center" }).text(20, 24, 50, 6, "المدير المالي", 10, { align: "center" }).line(140, 42, 50, 0.2).line(80, 42, 50, 0.2).line(20, 42, 50, 0.2);
  return { ...A4, font: "plex", color: "#1e3a5f", rows: 10, bands: { header: 67, columns: 9, line: 8, footer: 44 }, pieces: p.pieces };
}

const MADE: Starter[] = [
  { id: "ruled", group: "commercial", name: "فاتورة بجدول مسطر", hint: "الشركة يمين والشعار شمال وبيانات في خانات", design: ruled() }, { id: "modern", group: "commercial", name: "فاتورة عصرية", hint: "شريط ملون وأرقام كبيرة", design: modern() }, { id: "bilingual", group: "commercial", name: "فاتورة عربي وإنجليزي", hint: "كل تفاصيل الفاتورة الضريبية", design: bilingual() },
  { id: "receipt", group: "receipt", name: "إيصال بسيط", hint: "80 مم", design: receipt(false) }, { id: "receipt_box", group: "receipt", name: "إيصال بعنوان أسود", hint: "80 مم", design: receipt(true) },
  { id: "voucher", group: "voucher", name: "سند نصف صفحة", hint: "للقبض والصرف", design: voucher() }, { id: "stock", group: "stock", name: "سند مخزني", hint: "استلام وصرف وتحويل", design: stock() }, { id: "journal", group: "journal", name: "سند قيد", hint: "مدين ودائن وتوقيعات", design: journal() },
];
/** With the field dictionary's codes, which is what the user knows. */
export const STARTERS: Starter[] = MADE.map(one => ({ ...one, design: { ...one.design, pieces: one.design.pieces.map(p => (p.text ? { ...p, text: asCodes(p.text, codesOf(one.group, p.band === "line")) } : p)) } }));
