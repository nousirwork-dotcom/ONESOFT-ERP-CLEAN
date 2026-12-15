/**
 * «تصنيف الدفتر»: what a book is for. Every book may have one; a stock book's
 * also picks it: what a stock book is for — a damaged goods issue, an internal
 * use, the usual one. The user names them; a voucher chooses its book by its
 * warehouse and its category. A book that invoices issue their vouchers into
 * has a category too; without one, it is the cost of what invoices take out.
 */
type Book = { id: number; docType: string; optionsConfig?: unknown; issuanceConfig?: unknown; warehouseId?: number | null };

/** The stock books a category is given to, and what one without a category is. */
export const DEFAULT_CATEGORY: Record<string, string> = {
  stock_issue_items: "صرف عام", stock_issue: "صرف عام", stock_receipt_items: "توريد عام", stock_receipt: "توريد عام", stock_transfer: "تحويل بين الفروع", inventory_count: "جرد", inventory_revaluation: "تقييم",
};
export const SUGGESTED_CATEGORIES: Record<string, string[]> = {
  stock_issue_items: ["صرف عام", "تكلفة المبيعات", "توالف", "استخدام داخلي", "هدايا وعينات"],
  stock_receipt_items: ["توريد عام", "مردود المبيعات", "زيادة مخزون", "هدايا من الموردين"],
  stock_transfer: ["تحويل بين الفروع"],
  inventory_count: ["جرد", "جرد دوري", "جرد سنوي"],
  inventory_revaluation: ["تقييم"],
  sales_invoice: ["مبيعات نقدية", "مبيعات آجلة", "مبيعات جملة", "مبيعات تجزئة", "نقاط البيع"],
  sales_return: ["مردود نقدي", "مردود آجل"],
  purchase_invoice: ["مشتريات محلية", "مشتريات خارجية", "مشتريات نقدية", "مشتريات آجلة"],
  purchase_return: ["مردود نقدي", "مردود آجل"],
  receipt_voucher: ["قبض نقدي", "قبض بنكي", "قبض شيكات"],
  payment_voucher: ["صرف نقدي", "صرف بنكي", "صرف شيكات"],
  journal_entry: ["قيود يدوية", "قيود تسوية", "قيود إقفال"],
};
/** Every type of book takes a category. */
export const takesCategory = (_docType: string) => true;
/** What a list calls the books given none, beside those that have one. */
export const NO_CATEGORY = "بدون تصنيف";
/** What a book invoices issue into is, until the user names it. */
export const SYSTEM_CATEGORY: Record<string, string> = { stock_issue_items: "تكلفة المبيعات", stock_issue: "تكلفة المبيعات", stock_receipt_items: "مردود المبيعات", stock_receipt: "مردود المبيعات" };

export const ownCategory = (book: Pick<Book, "optionsConfig">) => String((book.optionsConfig as { category?: unknown } | null)?.category ?? "").trim();
export const categoryOf = (book: Pick<Book, "docType" | "optionsConfig">, system = false) =>
  ownCategory(book) || (system ? SYSTEM_CATEGORY[book.docType] : "") || DEFAULT_CATEGORY[book.docType] || "";

/** The books invoices issue their stock vouchers into, and counts their «ضبط مخزون». */
export const systemBookIds = (books: Array<Pick<Book, "issuanceConfig"> & Partial<Book>>) => {
  const named = books.flatMap(book => {
    const config = (book.issuanceConfig ?? {}) as { inventoryDocBookId?: unknown; adjustIssueBookId?: unknown; adjustReceiptBookId?: unknown };
    const ids = [config.inventoryDocBookId, config.adjustIssueBookId, config.adjustReceiptBookId].map(Number).filter(id => id > 0);
    // A count's «ضبط مخزون» book brings its counterpart: the other way, same warehouse, same category.
    if (book.docType !== "inventory_count") return ids;
    return ids.flatMap(id => {
      const of = books.find(b => b.id === id);
      if (!of?.docType) return [id];
      const other = of.docType === "stock_issue_items" ? "stock_receipt_items" : "stock_issue_items";
      return [id, ...books.filter(b => b.docType === other && b.warehouseId === of.warehouseId && categoryOf(b as Book) === categoryOf(of as Book)).map(b => b.id!)];
    });
  });
  return new Set(named);
};
