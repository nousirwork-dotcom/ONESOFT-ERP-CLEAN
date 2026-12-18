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
