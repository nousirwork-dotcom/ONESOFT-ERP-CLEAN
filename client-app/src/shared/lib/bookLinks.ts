/**
 * A book has one table of accounting links: a line for each amount a document
 * may carry. What the document carries takes its account from its line; what is
 * zero takes none. Shared by the books screen and the server's posting.
 */
export type LinkField = { code: string; nameAr: string; nameEn: string; fieldType: "Amount" };
export type LinkTemplate = { description: string; postingName: string; postingSide: "debit" | "credit" };

const amount = (code: string, nameAr: string, nameEn: string): LinkField => ({ code, nameAr, nameEn, fieldType: "Amount" });

const PURCHASE_FIELDS = [
  amount("PURCHASES", "قيمة المشتريات قبل الخصم والضريبة", "Purchases"),
  amount("TAX", "الضريبة", "Tax"),
  amount("DISCOUNT", "الخصم المكتسب", "Discount"),
];
const STOCK_FIELDS = [
  amount("COST", "تكلفة السند (كل السندات)", "Voucher cost"),
  amount("PURCHASE_COST", "تكلفة سندات المشتريات فقط", "Purchases cost"),
  amount("SALES_COST", "تكلفة سندات المبيعات فقط", "Sales cost"),
];

const IS_PURCHASE = ["purchase_invoice", "purchase_return"];
/** A production order's book: components leave the materials stock for work in progress, the made product comes in from it. */
const PRODUCTION_FIELDS = [
  amount("COST", "مخزون الخامات", "Materials stock"),
  amount("WIP", "إنتاج تحت التشغيل", "Work in progress"),
  amount("FINISHED", "مخزون الإنتاج التام (إن اختلف عن الخامات)", "Finished goods stock"),
];
const IS_STOCK = ["stock_receipt_items", "stock_issue_items", "inventory_count"];

/** A payment method, as the settings list them. */
export type BookPaymentMethod = { code: string; nameAr: string };
const BUILT_IN = ["CASH", "CARD", "BANK", "CHECK", "ACCOUNT", "TAMARA", "TABBY", "OTHER"];
const methodSource = (code: string) => (BUILT_IN.includes(code) ? `${code}_AMOUNT` : code);

/** How a supplier is paid: what customers pay by through a third party is not among them, and a cheque is. */
export function supplierMethods<T extends BookPaymentMethod>(methods: T[]): Array<T | BookPaymentMethod> {
  const own = methods.filter(m => !["TAMARA", "TABBY", "GIFT"].includes(m.code)).map(m => (m.code === "ACCOUNT" ? { ...m, nameAr: "على حساب المورد (آجل)" } : m));
  return own.some(m => m.code === "CHECK") ? own : [...own, { code: "CHECK", nameAr: "شيك" }];
}

/** The sources a book's links choose from; null leaves the whole field dictionary. */
export function linkFields(docType: string, methods: BookPaymentMethod[] = []): LinkField[] | null {
  if (IS_STOCK.includes(docType)) return STOCK_FIELDS;
  if (docType === "production_order") return PRODUCTION_FIELDS;
  return IS_PURCHASE.includes(docType) ? [...PURCHASE_FIELDS, ...supplierMethods(methods).map(m => amount(methodSource(m.code), m.nameAr, m.code))] : null;
}

const IS_SALE = ["sales_invoice", "sales_return", "credit_note", "debit_note"];
/** A sales book's own sources, beside the field dictionary: one for each payment method, so a method added in the settings can be linked at once. */
export function methodFields(docType: string, methods: BookPaymentMethod[] = []): LinkField[] {
  return IS_SALE.includes(docType) ? methods.filter(m => m.code !== "GIFT").map(m => amount(methodSource(m.code), m.nameAr, m.code)) : [];
}

const ON_ACCOUNT = ["CUSTOMER_RECEIVABLE", "CUSTOMER_CODE"];
const WHOLE = ["TOTAL", "PAID", "PAYMENT_TOTAL"];
/** One amount has more than one name: CASH is CASH_AMOUNT. */
export const sameSource = (a: string, b: string) => {
  const plain = (code: string) => (ON_ACCOUNT.includes(code.toUpperCase()) ? "ACCOUNT" : code.toUpperCase().replace(/_AMOUNT$/, ""));
  return plain(a) === plain(b);
};

/** The usual lines of a book, with everything but the accounts: a sales book needs one for each way its invoices are paid. */
export function usualLinks(docType: string, methods: BookPaymentMethod[] = []): LinkTemplate[] | null {
  const line = (description: string, postingName: string, postingSide: "debit" | "credit"): LinkTemplate => ({ description, postingName, postingSide });
  switch (docType) {
    // A return or a note is written as a sale: its entry is reversed by the posting.
    case "sales_invoice": case "sales_return": case "credit_note": case "debit_note": return [
      ...methods.filter(m => m.code !== "GIFT" && (docType !== "debit_note" || m.code === "ACCOUNT")).map(m => line(m.nameAr, methodSource(m.code), "debit")),
      line("الخصم المسموح به", "DISCOUNT", "debit"), line("صافي المبيعات", "NETSALES", "credit"), line("ضريبة المبيعات", "TAX", "credit"),
    ];
    case "purchase_invoice": return [
      line("المشتريات", "PURCHASES", "debit"), line("ضريبة المشتريات", "TAX", "debit"),
      line("الخصم المكتسب", "DISCOUNT", "credit"), ...supplierMethods(methods).map(m => line(m.nameAr, methodSource(m.code), "credit")),
    ];
    case "purchase_return": return [
      ...supplierMethods(methods).map(m => line(m.nameAr, methodSource(m.code), "debit")), line("الخصم المكتسب", "DISCOUNT", "debit"),
      line("مردودات المشتريات", "PURCHASES", "credit"), line("ضريبة المشتريات", "TAX", "credit"),
    ];
    case "stock_receipt_items": return [
      line("المخزون", "COST", "debit"), line("المشتريات", "PURCHASE_COST", "credit"), line("تكلفة المبيعات (المردود)", "SALES_COST", "credit"),
    ];
    case "stock_issue_items": return [
      line("تكلفة المبيعات", "SALES_COST", "debit"), line("المشتريات (المردود)", "PURCHASE_COST", "debit"), line("المخزون", "COST", "credit"),
    ];
    case "inventory_count": return [line("المخزون", "COST", "debit"), line("فروق الجرد", "COST", "credit")];
    case "production_order": return [line("إنتاج تحت التشغيل", "WIP", "debit"), line("مخزون الخامات", "COST", "credit"), line("مخزون الإنتاج التام", "FINISHED", "debit")];
    default: return null;
  }
}

/** What both the stored links and the screen's rows have. */
export type TableLink = { id?: string; description?: string | null; postingName?: string | null; postingSide?: string | null; accountId?: number | null };
type StoredType = { id?: unknown; nameAr?: unknown; nameEn?: unknown; codeAr?: unknown; codeEn?: unknown };
type StoredConfig = { types?: unknown; accountLinks?: unknown; accountLinksByType?: unknown } | null | undefined;

const plainName = (value: unknown) => String(value ?? "").trim().toLowerCase().replace(/[أإآ]/g, "ا");
const CREDIT_TYPE = ["credit", "cridt", "اجل"];
const CASH_TYPE = ["cash", "نقدا", "نقدي"];

/**
 * A book's links as one table. Books saved when each voucher type (cash, credit)
 * had a table of its own are read as one: the cash table's lines, then what only
 * the credit one has. `conflicts` names the lines where the two disagree; such a
 * book keeps posting by its two tables until it is saved as one.
 */
export function bookTable<T extends TableLink>(config: StoredConfig, docType: string): { links: T[]; conflicts: string[] } {
  const flat = (Array.isArray(config?.accountLinks) ? config.accountLinks : []) as T[];
  const types = (Array.isArray(config?.types) ? config.types : []) as StoredType[];
  const groups = (config?.accountLinksByType && typeof config.accountLinksByType === "object" ? config.accountLinksByType : {}) as Record<string, T[]>;
  const used = (links: T[] | undefined) => (Array.isArray(links) ? links : []).filter(link => String(link.postingName ?? "").trim() || link.accountId);
  if (!types.length) return { links: used(flat), conflicts: [] };
  const kindOf = (type: StoredType) => {
    const names = [type.codeEn, type.codeAr, type.nameAr, type.nameEn, type.id].map(plainName);
    return names.some(name => CREDIT_TYPE.includes(name)) ? "credit" : names.some(name => CASH_TYPE.includes(name)) ? "cash" : "other";
  };
  const tables = (["cash", "credit", "other"] as const).flatMap(kind => types.filter(type => kindOf(type) === kind).map(type => ({ kind, links: used(groups[String(type.id)] ?? (Object.keys(groups).length ? [] : flat)) })));
  // A stock voucher was never paid: its first table is the one it posts by.
  if (IS_STOCK.includes(docType)) return { links: tables.find(table => table.links.length)?.links ?? [], conflicts: [] };

  const links: T[] = [];
  const conflicts: string[] = [];
  for (const table of tables) {
    for (const stored of table.links) {
      const code = String(stored.postingName ?? "").trim().toUpperCase();
      // A purchase's total was the box in the cash table and the supplier in the credit one.
      const renamed = IS_PURCHASE.includes(docType) && code === "TOTAL" && table.kind !== "other";
      const link = renamed ? { ...stored, postingName: table.kind === "credit" ? "ACCOUNT_AMOUNT" : "CASH_AMOUNT" } : stored;
      const same = links.findIndex(other => (code ? Boolean(other.postingName) && sameSource(String(other.postingName), String(link.postingName)) : !other.postingName && other.accountId === link.accountId));
      if (same < 0) { links.push(link); continue; }
      const kept = links[same];
      if (!kept.accountId && link.accountId) links[same] = link;
      else if (table.kind === "credit" && link.accountId && (kept.accountId !== link.accountId || (kept.postingSide || "") !== (link.postingSide || ""))) conflicts.push(String(link.description || link.postingName));
    }
  }
  if (tables.filter(table => table.links.length).length > 1 && links.some(link => WHOLE.includes(String(link.postingName ?? "").trim().toUpperCase()))) conflicts.push("إجمالي السداد");
  return { links, conflicts: [...new Set(conflicts)] };
}
