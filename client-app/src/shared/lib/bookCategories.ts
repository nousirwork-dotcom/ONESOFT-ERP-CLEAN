/**
 * «تصنيف الدفتر»: what a stock book is for — a damaged goods issue, an internal
 * use, the usual one. The user names them; a voucher chooses its book by its
 * warehouse and its category. A book that invoices issue their vouchers into is
 * the program's own, whatever it says.
 */
type Book = { id: number; docType: string; optionsConfig?: unknown; issuanceConfig?: unknown };

/** The stock books a category is given to, and what one without a category is. */
export const DEFAULT_CATEGORY: Record<string, string> = {
  stock_issue_items: "صرف عام", stock_issue: "صرف عام", stock_receipt_items: "توريد عام", stock_receipt: "توريد عام", stock_transfer: "تحويل عام", inventory_count: "جرد",
};
export const SUGGESTED_CATEGORIES: Record<string, string[]> = {
  stock_issue_items: ["صرف عام", "توالف", "استخدام داخلي", "هدايا وعينات"],
  stock_receipt_items: ["توريد عام", "زيادة مخزون", "هدايا من الموردين"],
  stock_transfer: ["تحويل عام"],
  inventory_count: ["جرد", "جرد دوري", "جرد سنوي"],
};
export const takesCategory = (docType: string) => docType in DEFAULT_CATEGORY;
export const SYSTEM_CATEGORY = "نظامي — يصدره البرنامج من الفواتير";

export const ownCategory = (book: Pick<Book, "optionsConfig">) => String((book.optionsConfig as { category?: unknown } | null)?.category ?? "").trim();
export const categoryOf = (book: Pick<Book, "docType" | "optionsConfig">) => ownCategory(book) || DEFAULT_CATEGORY[book.docType] || "";

/** The books invoices issue their stock vouchers into. */
export const systemBookIds = (books: Array<Pick<Book, "issuanceConfig">>) =>
  new Set(books.map(book => Number((book.issuanceConfig as { inventoryDocBookId?: unknown } | null)?.inventoryDocBookId)).filter(id => id > 0));
