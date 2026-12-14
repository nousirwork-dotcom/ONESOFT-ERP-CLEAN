/**
 * What a purchase or stock book can link to an account. The codes are read by
 * the posting (server-app/src/services/bookLinks.ts); sales books keep choosing
 * from the field dictionary, where every payment method has its own amount.
 */
export type LinkField = { code: string; nameAr: string; nameEn: string; fieldType: "Amount" };
export type LinkTemplate = { description: string; postingName: string; postingSide: "debit" | "credit" };

const amount = (code: string, nameAr: string, nameEn: string): LinkField => ({ code, nameAr, nameEn, fieldType: "Amount" });

const PURCHASE_FIELDS = [
  amount("PURCHASES", "قيمة المشتريات قبل الخصم والضريبة", "Purchases"),
  amount("TAX", "الضريبة", "Tax"),
  amount("DISCOUNT", "الخصم المكتسب", "Discount"),
  amount("TOTAL", "إجمالي الفاتورة (المورد أو الصندوق)", "Invoice total"),
];
const STOCK_FIELDS = [
  amount("COST", "تكلفة السند (كل السندات)", "Voucher cost"),
  amount("PURCHASE_COST", "تكلفة سندات المشتريات فقط", "Purchases cost"),
  amount("SALES_COST", "تكلفة سندات المبيعات فقط", "Sales cost"),
];

const IS_PURCHASE = ["purchase_invoice", "purchase_return"];
const IS_STOCK = ["stock_receipt_items", "stock_issue_items", "inventory_count"];

/** A stock voucher has no payment method: its book has one set of links. */
export const isStockBook = (docType: string) => IS_STOCK.includes(docType);

/** The sources a book's links choose from; null leaves the whole field dictionary. */
export function linkFields(docType: string): LinkField[] | null {
  return IS_PURCHASE.includes(docType) ? PURCHASE_FIELDS : IS_STOCK.includes(docType) ? STOCK_FIELDS : null;
}

/** A payment method, as the settings list them. */
export type BookPaymentMethod = { code: string; nameAr: string };
const BUILT_IN = ["CASH", "CARD", "BANK", "ACCOUNT", "TAMARA", "TABBY", "OTHER"];
const ON_ACCOUNT = ["CUSTOMER_RECEIVABLE", "CUSTOMER_CODE"];
/** One amount has more than one name: CASH is CASH_AMOUNT. */
export const sameSource = (a: string, b: string) => {
  const plain = (code: string) => (ON_ACCOUNT.includes(code.toUpperCase()) ? "ACCOUNT" : code.toUpperCase().replace(/_AMOUNT$/, ""));
  return plain(a) === plain(b);
};

/** The usual lines of a book, with everything but the accounts: a sales book needs one for each way its invoices are paid. */
export function usualLinks(docType: string, isCredit: boolean, methods: BookPaymentMethod[] = []): LinkTemplate[] | null {
  const line = (description: string, postingName: string, postingSide: "debit" | "credit"): LinkTemplate => ({ description, postingName, postingSide });
  switch (docType) {
    // A return or a note is written as a sale: its entry is reversed by the posting.
    case "sales_invoice": case "sales_return": case "credit_note": case "debit_note": return [
      ...methods.filter(m => m.code !== "GIFT" && (m.code === "ACCOUNT") === (isCredit || docType === "debit_note"))
        .map(m => line(m.nameAr, BUILT_IN.includes(m.code) ? `${m.code}_AMOUNT` : m.code, "debit")),
      line("الخصم المسموح به", "DISCOUNT", "debit"), line("صافي المبيعات", "NETSALES", "credit"), line("ضريبة المبيعات", "TAX", "credit"),
    ];
    case "purchase_invoice": return [
      line("المشتريات", "PURCHASES", "debit"), line("ضريبة المشتريات", "TAX", "debit"),
      line("الخصم المكتسب", "DISCOUNT", "credit"), line(isCredit ? "المورد" : "الصندوق", "TOTAL", "credit"),
    ];
    case "purchase_return": return [
      line(isCredit ? "المورد" : "الصندوق", "TOTAL", "debit"), line("الخصم المكتسب", "DISCOUNT", "debit"),
      line("مردودات المشتريات", "PURCHASES", "credit"), line("ضريبة المشتريات", "TAX", "credit"),
    ];
    case "stock_receipt_items": return [
      line("المخزون", "COST", "debit"), line("المشتريات", "PURCHASE_COST", "credit"), line("تكلفة المبيعات (المردود)", "SALES_COST", "credit"),
    ];
    case "stock_issue_items": return [
      line("تكلفة المبيعات", "SALES_COST", "debit"), line("المشتريات (المردود)", "PURCHASE_COST", "debit"), line("المخزون", "COST", "credit"),
    ];
    case "inventory_count": return [line("المخزون", "COST", "debit"), line("فروق الجرد", "COST", "credit")];
    default: return null;
  }
}
