import * as XLSX from "xlsx";

/**
 * A document's lines to an Excel file and back, from «أدوات» in every document with lines.
 * The columns are named in Arabic; on import a column is known by its name or by a usual other name
 * (code, sku, qty…), in any order, and the rest of the sheet is left aside.
 */
export type LinesColumn = { key: string; label: string; aliases?: string[] };

const norm = (text: unknown) => String(text ?? "").trim().replace(/\s+/g, " ").replace(/[٪%]/g, "%").toLowerCase();

/** The item columns most documents share. */
export const ITEM_COLUMNS: LinesColumn[] = [
  { key: "code", label: "كود الصنف", aliases: ["الكود", "كود", "code", "sku", "الباركود", "باركود", "barcode", "item code"] },
  { key: "name", label: "اسم الصنف", aliases: ["الصنف", "الاسم", "name", "item", "product"] },
  { key: "unit", label: "الوحدة", aliases: ["وحدة", "unit", "uom"] },
  { key: "quantity", label: "الكمية", aliases: ["كمية", "العدد", "qty", "quantity"] },
  { key: "price", label: "السعر", aliases: ["سعر", "سعر الوحدة", "price", "unit price", "cost", "التكلفة"] },
  { key: "discount", label: "خصم%", aliases: ["الخصم%", "نسبة الخصم", "خصم", "discount", "discount%"] },
];

/** Downloads the lines as an .xlsx file, right to left. */
export function exportLinesToExcel(fileName: string, columns: LinesColumn[], rows: Array<Record<string, unknown>>) {
  const data = rows.map(row => Object.fromEntries(columns.map(column => [column.label, row[column.key] ?? ""])));
  const sheet = XLSX.utils.json_to_sheet(data, { header: columns.map(column => column.label) });
  sheet["!cols"] = columns.map(column => ({ wch: Math.max(12, column.label.length + 6) }));
  const book = XLSX.utils.book_new();
  (book as { Workbook?: unknown }).Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(book, sheet, "السطور");
  XLSX.writeFile(book, `${fileName.replace(/[\\/:*?"<>|]+/g, "-")}.xlsx`);
}

/** Asks for an Excel or CSV file. */
export function pickLinesFile(): Promise<File | null> {
  return new Promise(resolve => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".xlsx,.xls,.csv";
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.click();
  });
}

/** The first sheet's rows, by column key; rows with nothing in them are left out. */
export async function readLinesFile(file: File, columns: LinesColumn[]): Promise<Array<Record<string, string>>> {
  const book = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const sheet = book.Sheets[book.SheetNames[0]];
  if (!sheet) return [];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", raw: false });
  const keyOf = new Map<string, string>();
  for (const column of columns) for (const name of [column.label, column.key, ...(column.aliases ?? [])]) keyOf.set(norm(name), column.key);
  return rows
    .map(row => {
      const out: Record<string, string> = {};
      for (const [header, value] of Object.entries(row)) {
        const key = keyOf.get(norm(header));
        if (key && String(value ?? "").trim()) out[key] = String(value).trim();
      }
      return out;
    })
    .filter(row => Object.keys(row).length > 0);
}

/** A number written in a sheet: «1,250.50», «١٢٥٠٫٥», «15%». */
export function sheetNumber(text: string | undefined): number | null {
  if (text == null || text === "") return null;
  const western = text.replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/٫/g, ".").replace(/[,٬%٪\s]/g, "");
  const n = Number(western);
  return Number.isFinite(n) ? n : null;
}

/** The item a sheet row names: by its code or barcode first, else by its exact name. */
export function findSheetItem<T extends { code?: string | null; barcode?: string | null; sku?: string | null; name: string }>(items: T[], row: Record<string, string>): T | undefined {
  const code = norm(row.code);
  if (code) {
    const byCode = items.find(item => [item.code, item.barcode, item.sku].some(value => value && norm(value) === code));
    if (byCode) return byCode;
  }
  const name = norm(row.name);
  return name ? items.find(item => norm(item.name) === name) : undefined;
}

// ── Several documents from one sheet: rows with the same «رقم المستند» make one document ──

/** A document's own columns, before its lines: which document a row belongs to, its date, party, branch and payment. */
export const documentColumns = (partyLabel: string): LinesColumn[] => [
  { key: "doc", label: "رقم المستند", aliases: ["رقم الفاتورة", "المستند", "رقم السند", "document", "doc", "invoice", "invoice no"] },
  { key: "date", label: "التاريخ", aliases: ["تاريخ", "date"] },
  { key: "party", label: partyLabel, aliases: ["المورد", "العميل", "اسم المورد", "اسم العميل", "supplier", "customer", "party"] },
  { key: "branch", label: "الفرع", aliases: ["المخزن", "branch", "warehouse"] },
  { key: "payment", label: "السداد", aliases: ["طريقة السداد", "الدفع", "payment"] },
];

/** A date written in a sheet: 18-12-2026, 2026-12-18, 18/12/2026, or Excel's own 12/18/26. Day and month are read as the program writes them. */
export function sheetDate(text: string | undefined): string | null {
  const t = String(text ?? "").trim().replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(t);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(t);
  if (!m) return null;
  let [a, b] = [Number(m[1]), Number(m[2])];
  // Excel shows a date cell month first (12/18/26): a first number over 12 is a day.
  if (b > 12 && a <= 12) [a, b] = [b, a];
  const year = m[3].length === 2 ? `20${m[3]}` : m[3];
  return `${year}-${String(b).padStart(2, "0")}-${String(a).padStart(2, "0")}`;
}

/** The sheet's rows by document, in the order they come; rows with no number are one document. */
export function groupByDocument(rows: Array<Record<string, string>>): Array<{ doc: string; rows: Array<Record<string, string>> }> {
  const groups = new Map<string, Array<Record<string, string>>>();
  for (const row of rows) { const doc = (row.doc ?? "").trim() || "1"; groups.set(doc, [...(groups.get(doc) ?? []), row]); }
  return [...groups.entries()].map(([doc, list]) => ({ doc, rows: list }));
}

/** A sheet document's lines as the server keeps them: each item's tax from its tax definition, the totals from the lines. */
export type ImportedLine = { productId: number; productCode: string; productName: string; unit: string; quantity: number; unitPrice: number; discountPercent: number; discountAmount: number; taxId?: number; taxPercent: number; taxAmount: number; total: number };
export function importedLines(
  rows: Array<Record<string, string>>,
  items: Array<{ id: number; code?: string | null; barcode?: string | null; sku?: string | null; name: string; unit?: string | null; taxId?: number | null; stopped?: unknown }>,
  taxes: Array<{ id: number; value: string | number; valueType?: string | null; category?: string | null; applicationScope?: string | null }>,
  defaultPrice: (item: any) => number,
): { lines: ImportedLine[]; missing: string[] } {
  const lines: ImportedLine[] = []; const missing: string[] = [];
  for (const row of rows) {
    const item = findSheetItem(items, row);
    if (!item || item.stopped) { missing.push(row.code || row.name || "؟"); continue; }
    const quantity = sheetNumber(row.quantity) ?? 1;
    const unitPrice = sheetNumber(row.price) ?? defaultPrice(item);
    const discountPercent = sheetNumber(row.discount) ?? 0;
    const tax = taxes.find(t => t.id === item.taxId && t.valueType === "percentage" && t.category === "tax" && t.applicationScope === "products_sales");
    const taxPercent = tax ? Number(tax.value) : 0;
    const base = quantity * unitPrice; const discountAmount = base * discountPercent / 100;
    const taxAmount = (base - discountAmount) * taxPercent / 100;
    lines.push({ productId: item.id, productCode: String(item.code ?? item.barcode ?? ""), productName: item.name, unit: item.unit ?? "", quantity, unitPrice, discountPercent,
      discountAmount, taxId: tax ? tax.id : undefined, taxPercent, taxAmount, total: base - discountAmount + taxAmount });
  }
  return { lines, missing };
}
/** «آجل» / credit / «على الحساب» in the sheet's payment column. */
export const onAccount = (text: string | undefined) => /آجل|اجل|حساب|credit|account/i.test(String(text ?? ""));
