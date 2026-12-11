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
  box(x: number, y: number, w: number, h: number, more: More = {}) { return this.put("box", x, y, w, h, { border: 0.2, color: "#c3c7cd", ...more }); }
  line(x: number, y: number, w: number, h: number, color = "#c3c7cd") { return this.put("line", x, y, w, h, { color }); }
  /** A label and its value side by side, the label on the right. */
  pair(x: number, y: number, w: number, h: number, label: string, field: string, part = 0.36, size = 9) { const l = w * part; return this.box(x, y, w, h).line(x + w - l, y, 0.2, h).text(x + w - l, y, l, h, label, size - 0.5, { color: "#4b5563" }).text(x, y, w - l, h, field, size, { bold: true }); }
  /** Column titles, a line of fields and the lines between them, from the right. */
  table(x: number, cols: Array<[field: string, ar: string, en: string, width: number, align?: Piece["align"]]>, o: { head: number; row: number; size: number; headFill?: string; headColor?: string; rules: boolean }) {
    const width = cols.reduce((sum, col) => sum + col[3], 0);
    this.on("columns").box(x, 0, width, o.head, { fill: o.headFill, border: o.headFill ? 0 : 0.2, color: o.headColor ?? "#c3c7cd" }); if (!o.headFill && !o.rules) this.pieces.pop();
    let right = x + width;
    for (const [field, ar, en, w, align = "center"] of cols) {
      right -= w;
      this.on("columns").text(right, 0, w, o.head, en ? `${ar}\n${en}` : ar, o.size, { bold: true, align, color: o.headColor });
      this.on("line").text(right, 0, w, o.row, `{${field}}`, o.size, { align });
      if (o.rules) { this.on("columns").line(right, 0, 0.2, o.head, "#d1d5db"); this.on("line").line(right, 0, 0.2, o.row); }
    }
    if (o.rules) this.on("line").line(x + width - 0.2, 0, 0.2, o.row);
    this.on("line").line(x, o.row - 0.2, width, 0.2, o.rules ? "#c3c7cd" : "#d1d5db");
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
  p.table(10, [["code", "رقم الصنف", "Item Code", 26], ["name", "البيان", "Description", 62, "right"], ["unit", "الوحدة", "Unit", 14], ["qty", "الكمية", "Qty", 18], ["price", "السعر", "Price", 23], ["tax", "الضريبة", "VAT", 20], ["total", "الإجمالي", "Total", 27]], { head: 11, row: 7, size: 8.5, headFill: "#F2F2F2", headColor: "main", rules: true });
  p.on("footer").text(104, 3, 96, 14, "المبلغ كتابةً:\n{words}", 9, { border: 0.2, color: "#374151" }).text(104, 19, 96, 14, "ملاحظات: {notes}\nالفاتورة الأصلية: {origin}", 8.5, { top: true });
  p.pair(10, 3, 90, 7.5, "الإجمالي قبل الخصم", "{subtotal}", 0.5).pair(10, 10.5, 90, 7.5, "الخصم", "{discount}", 0.5).pair(10, 18, 90, 7.5, "ضريبة القيمة المضافة", "{tax}", 0.5).box(10, 25.5, 90, 9, { fill: "#F2F2F2", border: 0.2, color: "#D1D1D1" }).text(55, 25.5, 45, 9, "الإجمالي النهائي", 10.5, { bold: true, color: "main" }).text(10, 25.5, 45, 9, "{total} {currency}", 11.5, { bold: true, color: "main" });
  p.text(140, 40, 50, 6, "المستلم", 9.5, { align: "center" }).text(80, 40, 50, 6, "البائع: {salesman}", 9.5, { align: "center" }).text(20, 40, 50, 6, "الختم", 9.5, { align: "center" }).line(140, 58, 50, 0.2).line(80, 58, 50, 0.2).line(20, 58, 50, 0.2).line(10, 63, 190, 0.3, "main").text(10, 64, 190, 6, CONTACT, 8, { align: "center", color: "#6b7280" });
  return { ...A4, font: "plex", color: "#4a5d6b", rows: 14, bands: { header: 80, columns: 11, line: 7, footer: 71 }, pieces: p.pieces };
}
/** The library's os9: the company in the middle between double gold rules, the two parties on cream, and the sums in a gold frame. */
function gold(): Design {
  const p = new Page(); const pale = "#e5d6b8"; const cream = "#F7F7F7"; const ink = "#8a6a2f"; const rules = (y: number) => p.line(7, y, 196, 0.25, "main").line(7, y + 0.9, 196, 0.25, "main");
  p.put("logo", 80, 0, 50, 18).text(45, 18, 120, 8, "{company}", 15, { bold: true, align: "center" }).text(45, 25.5, 120, 5, "{company_en}", 9.5, { align: "center", color: ink }); rules(32.5);
  p.text(45, 35, 120, 9, "{title}", 16, { bold: true, align: "center" }).text(45, 43.5, 120, 5, "{title_en}", 9, { bold: true, align: "center", color: ink });
  const cells = [["{number_label}", "{number}"], ["{date_label}", "{date}"], ["{supply_label}", "{supply}"], ["نوع السند  Payment", "{payment}"], ["تاريخ الاستحقاق  Due Date", "{due}"], ["{reference_label}", "{reference}"]];
  cells.forEach(([label, field], i) => { const x = 137.6 - (i % 3) * 65.3; const y = i < 3 ? 51 : 62; p.text(x, y, 65.3, 4.5, label, 8, { align: "center", color: ink }).text(x, y + 4.5, 65.3, 5.5, field, 10.5, { bold: true, align: "center" }); if (i < 2) p.line(x, 51, 0.2, 21.5, pale); });
  const person = (x: number, title: string, name: string, more: string) => p.box(x, 76, 96, 33, { fill: cream, border: 0 }).line(x, 76, 96, 0.7, "main").text(x + 2, 78, 92, 5, title, 9.5, { bold: true, color: ink }).text(x + 2, 83, 92, 5.5, name, 10.5, { bold: true }).text(x + 2, 88.5, 92, 20, more, 9, { top: true });
  person(107, "المورد  Seller", "{seller}", "الرقم الضريبي: {seller_vat}\nالسجل التجاري: {seller_cr}\nالعنوان: {seller_address}\nالجوال: {seller_phone}"); person(7, "العميل  Customer", "{buyer}", "الرقم الضريبي: {buyer_vat}\nرقم العميل: {buyer_code}\nالعنوان: {buyer_address}\nالجوال: {buyer_phone}");
  p.on("columns").box(7, 0, 196, 10, { fill: cream, border: 0 }).line(7, 0, 196, 0.4, "main").line(7, 9.6, 196, 0.4, "main"); let right = 203;
  for (const [field, ar, en, w, align = "center"] of [["no", "م", "#", 10], ["full", "الصنف / الوصف", "Description", 68, "right"], ["qty", "الكمية", "Qty", 23], ["price", "سعر الوحدة", "Unit Price", 25], ["discount", "الخصم", "Discount", 21], ["tax", "الضريبة", "VAT", 23], ["total", "الإجمالي", "Total incl. VAT", 26]] as Array<[string, string, string, number, Piece["align"]?]>) { right -= w; p.on("columns").text(right, 0.6, w, 4.8, ar, 9, { bold: true, align }).text(right, 5.1, w, 4, en, 7.5, { align }); p.on("line").text(right, 0, w, 7, `{${field}}`, 9.5, { align }); }
  p.on("line").line(7, 6.8, 196, 0.2, pale);
  p.on("footer").put("qr", 172, 3, 31, 31).box(7, 3, 80, 37.5, { border: 0.3, color: "main" });
  [["الإجمالي قبل الخصم  Subtotal", "{subtotal}"], ["الخصم  Discount", "{discount}"], ["الإجمالي الخاضع للضريبة  Taxable", "{untaxed}"], ["ضريبة القيمة المضافة  VAT", "{tax}"]].forEach(([label, field], i) => { const y = 3 + i * 7.3; const when = i === 1 ? { field: "discount", is: "filled" as const, close: true } : undefined; p.text(33, y, 53, 7.3, label, 8.5, { when }).text(8, y, 26, 7.3, field, 10, { bold: true, align: "left", when }); if (i) p.put("line", 7.3, y, 79.4, 0.2, { color: pale, when }); });
  p.box(7, 32.2, 80, 8.3, { fill: "main", border: 0 }).text(42, 32.2, 44, 8.3, "الإجمالي المستحق  Total Due", 9, { bold: true, color: "#ffffff" }).text(8, 32.2, 35, 8.3, "{total} {currency}", 11, { bold: true, align: "left", color: "#ffffff" }); rules(44);
  p.text(7, 47, 196, 7, "{words}", 10, { bold: true, align: "center" }).text(7, 55, 196, 12, "ملاحظات: {notes}", 9, { top: true }).line(7, 70, 196, 0.25, "main").text(7, 71, 196, 6, CONTACT, 8, { align: "center", color: "#6b7280" });
  return { ...A4, font: "plex", color: "#a07c3b", rows: 0, bands: { header: 112, columns: 10, line: 7, footer: 78 }, pieces: p.pieces };
}
/** All in framed cells, like a printed book of invoices. Each block is a table whose cells split, merge and stretch. */
function boxed(): Design {
  const p = new Page(); const edge = "#9ca3af"; const shade = "#eef2f6"; const soft = "#4b5563";
  const cell = (group: string, x: number, y: number, w: number, h: number, text: string, size = 9.5, more: More = {}) => p.text(x, y, w + 0.2, h + 0.2, text, size, { border: 0.2, edge, align: "center", group, ...more });
  const label = { fill: shade, color: soft };
  cell("company", 110, 0, 90, 26, "{company}\n{company_address}\nجوال: {company_phone}\nالسجل التجاري: {company_cr}\nالرقم الضريبي: {company_vat}", 9.5); cell("company", 10, 0, 100, 26, "", 9.5); p.put("logo", 35, 2, 50, 22);
  cell("title", 10, 28, 190, 10, "{title}  {title_en}", 13, { bold: true, fill: shade, color: "main" });
  [["رقم الفاتورة", "{number}"], ["التاريخ", "{date}"], ["تاريخ الاستحقاق", "{due}"], ["نوع الدفع", "{payment}"], ["المرجع", "{reference}"]].forEach(([name, field], i) => { const x = 162 - i * 38; cell("details", x, 40, 38, 6, name, 8.5, label); cell("details", x, 46, 38, 8, field, 10, { bold: true }); });
  const right = { align: "right" as const };
  cell("party", 170, 56, 30, 8, "{party_label}", 9, label); cell("party", 70, 56, 100, 8, "{party}", 10.5, { bold: true, ...right }); cell("party", 45, 56, 25, 8, "الرمز", 9, label); cell("party", 10, 56, 35, 8, "{party_code}");
  cell("party", 170, 64, 30, 8, "الرقم الضريبي", 9, label); cell("party", 105, 64, 65, 8, "{party_vat}", 10); cell("party", 75, 64, 30, 8, "الجوال", 9, label); cell("party", 10, 64, 65, 8, "{party_phone}", 10);
  cell("party", 170, 72, 30, 8, "العنوان", 9, label); cell("party", 10, 72, 160, 8, "{party_address}", 9.5, right);
  p.table(10, [["no", "م", "No", 9], ["code", "رقم الصنف", "Code", 24], ["name", "البيان", "Description", 57, "right"], ["unit", "الوحدة", "Unit", 15], ["qty", "الكمية", "Qty", 18], ["price", "السعر", "Price", 22], ["tax", "الضريبة", "VAT", 20], ["total", "الإجمالي", "Total", 25.2]], { head: 11, row: 7.5, size: 9, headFill: shade, rules: true }); for (const one of p.pieces) if (!one.group && (one.kind === "line" || (one.kind === "box" && one.band === "columns"))) { one.color = edge; if (one.kind === "box") one.border = 0.2; }
  p.on("footer"); cell("words", 75, 2, 125, 8, "{words}", 9.5, { bold: true }); cell("words", 75, 10, 125, 22, "ملاحظات: {notes}", 9, { ...right, top: true }); cell("words", 75, 32, 125, 8, "{company_email}", 8.5, { color: soft });
  [["الإجمالي قبل الخصم", "{subtotal}"], ["الخصم", "{discount}"], ["الإجمالي قبل الضريبة", "{untaxed}"], ["ضريبة القيمة المضافة", "{tax}"]].forEach(([name, field], i) => { cell("totals", 42, 2 + i * 7, 31, 7, name, 8, label); cell("totals", 10, 2 + i * 7, 32, 7, field, 10, { bold: true }); });
  cell("totals", 42, 30, 31, 10, "الصافي", 10, { bold: true, fill: shade, color: "main" }); cell("totals", 10, 30, 32, 10, "{total} {currency}", 11, { bold: true, fill: shade, color: "main" });
  ["المستلم", "البائع", "المحاسب"].forEach((who, i) => { const x = 153 - i * 47; cell("signs", x, 43, 47, 6, who, 9, label); cell("signs", x, 49, 47, 25, ""); }); cell("signs", 10, 43, 49, 31, ""); p.put("qr", 20, 44, 29, 29);
  return { ...A4, font: "plex", color: "#1f3f5b", rows: 8, bands: { header: 82, columns: 11, line: 7.5, footer: 76 }, pieces: p.pieces };
}
/** A coloured band with the title and number in it, and an open table. */
function modern(): Design {
  const p = new Page();
  p.box(0, 0, 210, 34, { fill: "#eef4f1", border: 0.2, color: "#cfe0d8" }).text(95, 5, 105, 12, "{company}", 18, { bold: true, color: "main" }).text(95, 17, 105, 12, "الرقم الضريبي: {company_vat}\n{company_address}", 8.5, { color: "main", top: true }).text(10, 5, 80, 12, "{title}", 17, { bold: true, align: "left", color: "main" }).text(10, 17, 80, 6, "{title_en}", 8.5, { align: "left", color: "main" });
  p.text(130, 39, 70, 5, "{party_label}", 8.5, { color: "main", bold: true }).text(110, 44, 90, 8, "{party}", 13, { bold: true }).text(110, 52, 90, 15, "الرقم الضريبي: {party_vat}\n{party_address}\n{party_phone}", 9, { top: true, color: "#4b5563" });
  p.text(72, 39, 34, 5, "رقم المستند", 8.5, { color: "main", bold: true }).text(62, 44, 44, 7, "{number}", 11, { bold: true }).text(72, 52, 34, 5, "التاريخ", 8.5, { color: "main", bold: true }).text(62, 57, 44, 7, "{date}", 11, { bold: true }).put("qr", 10, 37, 34, 33).text(72, 64, 34, 5, "{payment}", 9, { color: "#4b5563" });
  p.table(10, [["no", "#", "", 10], ["name", "الصنف", "", 74, "right"], ["qty", "الكمية", "", 22], ["price", "السعر", "", 26], ["tax", "الضريبة", "", 24], ["total", "الإجمالي", "", 34]], { head: 10, row: 9, size: 10, headFill: "#eef4f1", headColor: "main", rules: false });
  p.on("footer").text(60, 4, 45, 7, "قبل الضريبة", 10, { color: "#4b5563" }).text(10, 4, 50, 7, "{untaxed}", 11, { align: "left" }).text(60, 11, 45, 7, "الخصم", 10, { color: "#4b5563" }).text(10, 11, 50, 7, "{discount}", 11, { align: "left" }).text(60, 18, 45, 7, "الضريبة 15%", 10, { color: "#4b5563" }).text(10, 18, 50, 7, "{tax}", 11, { align: "left" }).box(10, 27, 95, 13, { fill: "#eef4f1", border: 0.2, color: "#cfe0d8" }).text(60, 27, 43, 13, "الإجمالي", 13, { bold: true, color: "main" }).text(12, 27, 50, 13, "{total} {currency}", 15, { bold: true, align: "left", color: "main" });
  p.text(110, 4, 90, 14, "{words}", 10, { top: true, bold: true }).text(110, 20, 90, 20, "{notes}", 9, { top: true, color: "#4b5563" }).put("logo", 160, 42, 40, 20).line(10, 64, 190, 0.3, "#d1d5db").text(10, 65, 190, 6, CONTACT, 8.5, { align: "center", color: "#6b7280" });
  return { ...A4, font: "tajawal", color: "#4b7165", rows: 8, bands: { header: 73, columns: 10, line: 9, footer: 72 }, pieces: p.pieces };
}
/** Arabic and English, every figure the tax invoice asks for. */
function bilingual(): Design {
  const p = new Page();
  p.put("logo", 83, 0, 44, 24).text(132, 1, 68, 9, "{company}", 13, { bold: true, color: "main" }).text(132, 10, 68, 13, "الرقم الضريبي: {company_vat}\nالسجل التجاري: {company_cr}", 8.5, { top: true }).text(10, 1, 68, 9, "{company_en}", 12, { bold: true, align: "left", color: "main" }).text(10, 10, 68, 13, "VAT No: {company_vat}\nC.R: {company_cr}", 8.5, { align: "left", top: true });
  p.box(10, 27, 190, 9, { fill: "#eff2f7", border: 0.2, color: "#cdd5e2" }).text(105, 27, 93, 9, "{title}", 13, { bold: true, color: "main" }).text(12, 27, 93, 9, "{title_en}", 12, { bold: true, align: "left", color: "main" });
  const rows: Array<[string, string, string]> = [["رقم المستند", "No.", "{number}"], ["التاريخ", "Date", "{date}"], ["الاستحقاق", "Due", "{due}"], ["الدفع", "Payment", "{payment}"]]; const who: Array<[string, string, string]> = [["الاسم", "Name", "{party}"], ["الرقم الضريبي", "VAT", "{party_vat}"], ["العنوان", "Address", "{party_address}"], ["الجوال", "Phone", "{party_phone}"]];
  rows.forEach(([ar, en, field], i) => { const y = 39 + i * 7; p.box(47, y, 68, 7).text(91, y, 24, 7, ar, 8.5, { color: "#4b5563" }).text(47, y, 15, 7, en, 7.5, { align: "left", color: "#6b7280" }).text(61, y, 31, 7, field, 9, { bold: true, align: "center" }); });
  who.forEach(([ar, en, field], i) => { const y = 39 + i * 7; p.box(117, y, 83, 7).text(177, y, 23, 7, ar, 8.5, { color: "#4b5563" }).text(117, y, 15, 7, en, 7.5, { align: "left", color: "#6b7280" }).text(131, y, 47, 7, field, 9, { bold: true, align: "center" }); });
  p.put("qr", 10, 38, 34, 30);
  p.table(10, [["no", "م", "No", 8], ["code", "الكود", "Code", 20], ["name", "الصنف", "Description", 50, "right"], ["qty", "الكمية", "Qty", 15], ["price", "السعر", "Price", 20], ["discount", "الخصم", "Disc.", 16], ["taxable", "الخاضع", "Taxable", 21], ["tax", "الضريبة", "VAT", 17], ["total", "الإجمالي", "Total", 23]], { head: 11, row: 7, size: 8, headFill: "#eff2f7", headColor: "main", rules: true });
  const sums: Array<[string, string, string]> = [["الإجمالي قبل الخصم", "Total", "{subtotal}"], ["الخصم", "Discount", "{discount}"], ["الخاضع للضريبة", "Taxable", "{untaxed}"], ["ضريبة القيمة المضافة", "VAT", "{tax}"]];
  p.on("footer"); sums.forEach(([ar, en, field], i) => { const y = 3 + i * 7; p.box(10, y, 95, 7).text(62, y, 43, 7, ar, 9).text(37, y, 25, 7, en, 7.5, { align: "left", color: "#6b7280" }).text(10, y, 28, 7, field, 9.5, { bold: true, align: "center" }); });
  p.box(10, 31, 95, 9, { fill: "#eff2f7", border: 0.2, color: "#cdd5e2" }).text(62, 31, 43, 9, "الإجمالي المستحق", 10.5, { bold: true, color: "main" }).text(10, 31, 48, 9, "{total} {currency}", 11.5, { bold: true, align: "center", color: "main" });
  p.text(109, 3, 91, 18, "{words}\n{words_en}", 9, { border: 0.2, color: "#374151", align: "center" }).text(109, 23, 91, 17, "{notes}", 8.5, { top: true }).text(140, 44, 55, 6, "المستلم / Received by", 8.5, { align: "center" }).text(15, 44, 55, 6, "عن الشركة / For the company", 8.5, { align: "center" }).line(140, 61, 55, 0.2).line(15, 61, 55, 0.2).text(10, 65, 190, 6, CONTACT, 8, { align: "center", color: "#6b7280" });
  return { ...A4, font: "plex", color: "#4a5a78", rows: 13, bands: { header: 70, columns: 11, line: 7, footer: 72 }, pieces: p.pieces };
}

function receipt(boxed: boolean): Design {
  const p = new Page();
  p.put("logo", 20, 0, 40, 16).text(3, 16, 74, 8, "{company}", 13, { bold: true, align: "center" }).text(3, 24, 74, 9, "الرقم الضريبي: {company_vat}\n{company_address}   {company_phone}", 8, { align: "center", top: true });
  if (boxed) p.box(3, 34, 74, 8, { border: 0.3, color: "#111111" });
  p.text(3, 34, 74, 8, "{title}", 11, { bold: true, align: "center", color: "#111111" }).text(3, 43, 74, 18, "رقم الفاتورة: {number}\nالتاريخ: {datetime}\nالعميل: {party}\nالبائع: {salesman}", 8.5, { top: true });
  p.on("columns").line(3, 0, 74, 0.3, "#111111").text(43, 0.5, 34, 6, "الصنف", 8.5, { bold: true }).text(32, 0.5, 12, 6, "الكمية", 8, { bold: true, align: "center" }).text(19, 0.5, 13, 6, "السعر", 8, { bold: true, align: "center" }).text(1, 0.5, 18, 6, "الإجمالي", 8, { bold: true, align: "center" }).line(3, 6.7, 74, 0.3, "#111111");
  p.on("line").text(43, 0, 34, 6, "{name}", 8.5).text(32, 0, 12, 6, "{qty}", 8.5, { align: "center" }).text(18, 0, 15, 6, "{price}", 8.5, { align: "center" }).text(1, 0, 18, 6, "{total}", 8.5, { align: "center" });
  p.on("footer").line(3, 0.5, 74, 0.3, "#111111").text(37, 2, 40, 5, "قبل الضريبة", 9).text(3, 2, 34, 5, "{untaxed}", 9, { align: "left" }).text(37, 7, 40, 5, "الضريبة 15%", 9).text(3, 7, 34, 5, "{tax}", 9, { align: "left" });
  if (boxed) p.box(3, 13, 74, 9, { border: 0.4, color: "#111111" });
  p.text(42, 13, 34, 9, "الإجمالي", 12, { bold: true }).text(4, 13, 40, 9, "{total} {currency}", 13, { bold: true, align: "left" }).text(3, 23, 74, 5, "الدفع: {payment}", 9, { align: "center" }).put("qr", 24, 29, 32, 32).text(3, 62, 74, 6, "شكرًا لزيارتكم", 9.5, { bold: true, align: "center" });
  return { paper: "R80", landscape: false, font: "tahoma", color: "#111111", rows: 0, bands: { header: 62, columns: 7, line: 6, footer: 69 }, pieces: p.pieces };
}

/** Half a page: the company on cream, framed rows whose titles are on cream, and a box for each signature. */
function voucher(): Design {
  const p = new Page(); const cream = "#F6F6F6"; const rule = "#D6D6D6"; const soft = "#6b7280"; const ink = "#374151";
  p.box(10, 0, 190, 125, { border: 0.3, color: "#CACACA" }).box(10.3, 0.3, 189.4, 27.7, { fill: cream, border: 0 }).text(110, 4, 85, 9, "{company}", 15, { bold: true, color: "main" }).text(110, 13, 85, 12, "سجل تجاري: {company_cr}\nالرقم الضريبي: {company_vat}", 8.5, { top: true, color: soft }).put("logo", 15, 3.5, 50, 21).line(10, 28, 190, 0.3, rule);
  p.box(75, 32, 60, 12, { fill: "#F2F2F2", border: 0.2, color: rule }).text(75, 32, 60, 12, "{title}", 16, { bold: true, align: "center", color: "main" });
  const row = (x: number, y: number, w: number, h: number, head: number, label: string, value: string, size: number, more: More = {}) => { p.box(x + w - head, y, head, h, { fill: cream, border: 0 }).box(x, y, w, h, { border: 0.2, color: rule }).line(x + w - head, y, 0.2, h, rule).text(x + w - head, y, head, h, label, head > 30 ? 10 : 9, { color: soft, align: head > 30 ? "right" : "center" }); if (value) p.text(x, y, w - head, h, value, size, { bold: true, color: ink, ...more }); };
  row(140, 34, 55, 8, 18, "الرقم", "{number}", 10.5, { align: "center" }); row(15, 34, 55, 8, 18, "التاريخ", "{date}", 10.5, { align: "center" });
  row(15, 49, 180, 10, 42, "{party_label}", "{party}", 12); row(15, 59, 180, 10, 42, "مبلغ وقدره", "", 10);
  p.box(106, 59.2, 46.8, 9.6, { fill: "#F2F2F2", border: 0 }).line(106, 59, 0.2, 10, rule).text(106, 59, 47, 10, "{amount} {currency}", 13, { bold: true, align: "center", color: "main" }).text(15, 59, 91, 10, "{words}", 9.5, { bold: true, color: ink });
  row(15, 69, 180, 10, 42, "وذلك عن", "{about}", 10.5); row(15, 79, 180, 10, 42, "طريقة الدفع", "", 10); p.text(85, 79, 68, 10, "{method}", 11, { bold: true, color: ink }).text(15, 79, 69, 10, "رقم الشيك: {check_no}", 10, { color: ink });
  ["المستلم", "المحاسب", "المدير"].forEach((who, i) => { const x = 137 - i * 61; p.box(x, 95, 58, 7, { fill: cream, border: 0 }).box(x, 95, 58, 25, { border: 0.2, color: rule }).line(x, 102, 58, 0.2, rule).text(x, 95, 58, 7, who, 9.5, { align: "center", color: soft }); });
  return { ...A4, font: "plex", color: "#4a5d6b", rows: 0, bands: { header: 127, columns: 0, line: 0, footer: 0 }, pieces: p.pieces };
}
function stock(): Design {
  const p = new Page();
  p.text(115, 1, 85, 9, "{company}", 15, { bold: true, color: "main" }).put("logo", 10, 0, 55, 22).line(10, 24, 190, 0.5, "main").text(60, 26, 90, 10, "{title}", 15, { bold: true, align: "center", color: "main" });
  p.pair(107, 39, 93, 8, "رقم السند", "{number}").pair(10, 39, 93, 8, "التاريخ", "{date}").pair(107, 48, 93, 8, "من", "{from}").pair(10, 48, 93, 8, "إلى", "{to}");
  p.table(10, [["no", "م", "", 12], ["code", "كود الصنف", "", 32], ["name", "اسم الصنف", "", 76, "right"], ["lot", "التشغيلة", "", 28], ["unit", "الوحدة", "", 18], ["qty", "الكمية", "", 24]], { head: 9, row: 8, size: 9.5, headFill: "#F2F2F2", headColor: "main", rules: true });
  p.on("footer").text(110, 3, 90, 7, "إجمالي الكميات: {quantity}", 10.5, { bold: true }).text(10, 3, 98, 14, "{notes}", 9, { top: true }).text(140, 20, 50, 6, "أمين المخزن", 10, { align: "center" }).text(80, 20, 50, 6, "المستلم", 10, { align: "center" }).text(20, 20, 50, 6, "المعتمد", 10, { align: "center" }).line(140, 38, 50, 0.2).line(80, 38, 50, 0.2).line(20, 38, 50, 0.2);
  return { ...A4, font: "plex", color: "#4a5d6b", rows: 14, bands: { header: 59, columns: 9, line: 8, footer: 40 }, pieces: p.pieces };
}
/** The company and title in the middle, the entry's data under them, and a ruled table with the two amounts under one heading. */
function journal(): Design {
  const p = new Page();
  const rule = "#cdd1d7"; const ink = "#374151"; const soft = "#6b7280"; const shade = "#F6F6F6";
  p.text(55, 0, 100, 8, "{company}", 14, { bold: true, align: "center", color: ink }).text(55, 8, 100, 8, "{title}", 12, { bold: true, align: "center", color: ink }).line(60, 17.5, 90, 0.3, rule).put("logo", 160, 0, 40, 17).text(10, 1, 45, 14, "{printed_at}\n{printed_by}", 8.5, { align: "left", top: true, color: "#6b7280" });
  // Four titled cells, then the description across the page.
  p.box(10, 21, 190, 6, { fill: shade, border: 0 }).box(10, 21, 190, 21.5, { border: 0.2, color: rule }).line(10, 27, 190, 0.2, rule).line(10, 34.5, 190, 0.2, rule);
  [["رقم القيد", "{number}"], ["تاريخ القيد", "{date}"], ["نوع المستند", "{kind}"], ["المرجع", "{order_ref}"]].forEach(([label, field], i) => { const x = 152.5 - i * 47.5; p.text(x, 21, 47.5, 6, label, 8.5, { align: "center", color: soft }).text(x, 27, 47.5, 7.5, field, 10.5, { bold: true, align: "center", color: ink }); if (i < 3) p.line(x, 21, 0.2, 13.5, rule); });
  p.box(178, 34.7, 21.7, 7.5, { fill: shade, border: 0 }).line(178, 34.5, 0.2, 8, rule).text(178, 34.5, 22, 8, "البيان", 8.5, { align: "center", color: soft }).text(11, 34.5, 166, 8, "{notes}", 9.5, { color: ink });
  const cols: Array<[field: string, label: string, width: number, align?: Piece["align"]]> = [["no", "م", 8], ["code", "كود الحساب", 23], ["name", "اسم الحساب", 40, "right"], ["note", "شرح", 41, "right"], ["debit", "مدين", 21], ["credit", "دائن", 21], ["currency", "عملة", 12], ["cost", "مركز التكلفة", 24]];
  p.on("columns").box(10, 0, 190, 13, { fill: shade, border: 0.2, color: rule }); let right = 200;
  for (const [field, label, w, align = "center"] of cols) {
    right -= w; const money = field === "debit" || field === "credit";
    p.on("columns").text(right, money ? 6.5 : 0, w, money ? 6.5 : 13, label, 9.5, { bold: true, align: "center", color: ink }); if (right > 10) p.line(right, field === "debit" ? 6.5 : 0, 0.2, field === "debit" ? 6.5 : 13, rule);
    p.on("line").text(right, 0, w, 6.5, `{${field}}`, 9, { align }).line(right, 0, 0.2, 6.5, rule); if (field === "credit") p.on("columns").text(right, 0, 42, 6.5, "المبلغ", 9.5, { bold: true, align: "center", color: ink }).line(right, 6.5, 42, 0.2, rule);
  }
  p.on("line").line(199.8, 0, 0.2, 6.5, rule).line(10, 6.3, 190, 0.2, rule);
  p.on("footer").box(10, 0, 190, 8, { fill: shade, border: 0.2, color: rule }).text(88, 0, 112, 8, "الإجمالي بالعملة المحلية", 9.5, { bold: true, color: ink }).line(88, 0, 0.2, 8, rule).line(67, 0, 0.2, 8, rule).line(46, 0, 0.2, 8, rule).text(67, 0, 21, 8, "{debit}", 9, { bold: true, align: "center", color: ink }).text(46, 0, 21, 8, "{credit}", 9, { bold: true, align: "center", color: ink }).text(10, 10, 190, 7, "{words}", 9.5);
  p.text(140, 22, 50, 6, "المحاسب", 9.5, { align: "center" }).text(80, 22, 50, 6, "المراجع", 9.5, { align: "center" }).text(20, 22, 50, 6, "المدير المالي", 9.5, { align: "center" }).line(140, 38, 50, 0.2, rule).line(80, 38, 50, 0.2, rule).line(20, 38, 50, 0.2, rule);
  return { ...A4, font: "naskh", color: "#1e3a5f", rows: 0, bands: { header: 46, columns: 13, line: 6.5, footer: 40 }, pieces: p.pieces };
}

const MADE: Starter[] = [
  { id: "gold", group: "commercial", name: "فاتورة كلاسيكية ذهبية", hint: "الشركة في المنتصف وبيانات البائع والمشتري", design: gold() },
  { id: "boxed", group: "commercial", name: "فاتورة بمربعات", hint: "كل البيانات في خلايا مسطرة يمكن تقسيمها ودمجها", design: boxed() },
  { id: "ruled", group: "commercial", name: "فاتورة بجدول مسطر", hint: "بيانات الشركة يمينًا والشعار يسارًا وجدول مسطر", design: ruled() }, { id: "modern", group: "commercial", name: "فاتورة عصرية", hint: "شريط فاتح وأرقام كبيرة", design: modern() }, { id: "bilingual", group: "commercial", name: "فاتورة عربي وإنجليزي", hint: "كل تفاصيل الفاتورة الضريبية", design: bilingual() },
  { id: "receipt", group: "receipt", name: "إيصال بسيط", hint: "80 مم", design: receipt(false) }, { id: "receipt_box", group: "receipt", name: "إيصال بعنوان في إطار", hint: "80 مم", design: receipt(true) },
  { id: "voucher", group: "voucher", name: "سند نصف صفحة", hint: "للقبض والصرف", design: voucher() }, { id: "stock", group: "stock", name: "سند مخزني", hint: "استلام وصرف وتحويل", design: stock() }, { id: "journal", group: "journal", name: "سند قيد", hint: "جدول مسطر بمدين ودائن وعملة ومركز تكلفة", design: journal() },
];
/** With the field dictionary's codes, which is what the user knows. */
export const STARTERS: Starter[] = MADE.map(one => ({ ...one, design: { ...one.design, pieces: one.design.pieces.map(({ when, ...p }) => { const codes = codesOf(one.group, p.band === "line"); return { ...p, ...(p.text ? { text: asCodes(p.text, codes) } : {}), ...(when ? { when: { ...when, field: codes[when.field] ?? when.field } } : {}) }; }) } }));
