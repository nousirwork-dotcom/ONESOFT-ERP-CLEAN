/**
 * The field dictionary's codes for what a document prints. The free designs
 * have short names of their own for the same values; both are understood, and
 * the codes are what the user sees.
 */

export const DOC_CODES: Record<string, string> = {
  title: "DOC_TITLE", title_en: "DOC_TITLE_EN", number: "DOCUMENT_NO", date: "DOCUMENT_DATE", datetime: "DOCUMENT_TIME", notes: "NOTES", printed_by: "PRINTED_BY", printed_at: "PRINTED_AT",
  company: "COMPANY_NAME", company_en: "COMPANY_NAME_EN", company_vat: "COMPANY_VAT", company_cr: "COMPANY_CR", company_phone: "COMPANY_PHONE", company_email: "COMPANY_EMAIL", company_address: "COMPANY_ADDRESS",
  party_label: "PARTY_LABEL", party: "PARTY_NAME", party_vat: "PARTY_VAT", party_code: "PARTY_CODE", party_phone: "PARTY_PHONE", party_address: "PARTY_ADDRESS",
  due: "DUE_DATE", payment: "PAYMENT_TYPE", warehouse: "BRANCH_NAME", salesman: "USER_NAME", order_ref: "REFERENCE", origin: "ORIGINAL_INVOICE", subtotal: "SUBTOTAL", discount: "DISCOUNT", untaxed: "NETSALES", tax: "TAX", total: "TOTAL", status: "PAYMENT_STATUS", paid: "PAID", remaining: "REMAINING", words: "AMOUNT_WORDS", words_en: "AMOUNT_WORDS_EN", currency: "CURRENCY", items: "ITEMS_COUNT", quantity: "QTY_TOTAL",
  number_label: "NUMBER_LABEL", date_label: "DATE_LABEL", supply: "SUPPLY_DATE", supply_label: "SUPPLY_LABEL", reference_label: "REFERENCE_LABEL", reference: "ORDER_OR_ORIGINAL", seller: "SELLER_NAME", seller_vat: "SELLER_VAT", seller_cr: "SELLER_CR", seller_address: "SELLER_ADDRESS", seller_phone: "SELLER_PHONE", buyer: "BUYER_NAME", buyer_vat: "BUYER_VAT", buyer_code: "BUYER_CODE", buyer_address: "BUYER_ADDRESS", buyer_phone: "BUYER_PHONE",
  amount: "AMOUNT", method: "PAYMENT_METHOD", check_no: "CHECK_NO", about: "ABOUT", from: "FROM_PLACE", to: "TO_PLACE", kind: "ENTRY_TYPE", book: "BOOK_NAME", debit: "TOTAL_DEBIT", credit: "TOTAL_CREDIT",
};
export const LINE_CODES: Record<string, string> = { no: "LINE_NO", code: "ITEM_CODE", name: "ITEM_NAME", full: "ITEM_FULL_NAME", barcode: "ITEM_BARCODE", unit: "UNIT", qty: "QTY", price: "PRICE", discount: "LINE_DISCOUNT", discount_pct: "LINE_DISCOUNT_PCT", taxable: "LINE_TAXABLE", tax_pct: "LINE_TAX_PCT", tax: "LINE_TAX", total: "LINE_TOTAL", lot: "ITEM_LOT" };
export const ENTRY_CODES: Record<string, string> = { no: "LINE_NO", code: "ACCOUNT_CODE", name: "ACCOUNT_NAME", note: "LINE_NOTE", cost: "COST_CENTER", currency: "LINE_CURRENCY", rate: "LINE_RATE", debit: "DEBIT", credit: "CREDIT" };
export const codesOf = (group: string | undefined, line: boolean) => (!line ? DOC_CODES : group === "journal" ? ENTRY_CODES : LINE_CODES);

/** A text's short names as their codes. */
export const asCodes = (text: string, codes: Record<string, string>) => text.replace(/\{([a-z_]+)\}/g, (all, name) => (Object.hasOwn(codes, name) ? `{${codes[name]}}` : all));

/** New in the dictionary. They only print, so the accounting links leave this category out. */
export const PRINT_CATEGORY = "Print Fields";
export const PRINT_FIELDS: Array<[code: string, ar: string, en: string]> = [
  ["DOC_TITLE", "عنوان المستند", "Document Title"], ["DOC_TITLE_EN", "عنوان المستند إنجليزي", "Document Title (English)"], ["DOCUMENT_TIME", "التاريخ والوقت", "Date and Time"], ["DUE_DATE", "تاريخ الاستحقاق", "Due Date"], ["PAYMENT_TYPE", "نوع الدفع", "Payment Type"], ["REFERENCE", "رقم الأمر أو المرجع", "Reference"], ["ORIGINAL_INVOICE", "الفاتورة الأصلية", "Original Invoice"], ["CURRENCY", "العملة", "Currency"],
  ["NUMBER_LABEL", "تسمية رقم المستند", "Number Label"], ["DATE_LABEL", "تسمية تاريخ المستند", "Date Label"], ["SUPPLY_DATE", "تاريخ التوريد أو الاستلام", "Supply Date"], ["SUPPLY_LABEL", "تسمية تاريخ التوريد", "Supply Label"], ["REFERENCE_LABEL", "تسمية المرجع", "Reference Label"], ["ORDER_OR_ORIGINAL", "رقم الطلب أو الفاتورة الأصلية", "Order or Original Invoice"], ["SELLER_NAME", "اسم البائع", "Seller Name"], ["SELLER_VAT", "الرقم الضريبي للبائع", "Seller VAT No"], ["SELLER_CR", "السجل التجاري للبائع", "Seller CR"], ["SELLER_ADDRESS", "عنوان البائع", "Seller Address"], ["SELLER_PHONE", "جوال البائع", "Seller Phone"], ["BUYER_NAME", "اسم المشتري", "Buyer Name"], ["BUYER_VAT", "الرقم الضريبي للمشتري", "Buyer VAT No"], ["BUYER_CODE", "رمز المشتري", "Buyer Code"], ["BUYER_ADDRESS", "عنوان المشتري", "Buyer Address"], ["BUYER_PHONE", "جوال المشتري", "Buyer Phone"], ["ITEM_FULL_NAME", "الصنف بالرمز والاسم", "Item Code and Name"],
  ["PARTY_LABEL", "تسمية الطرف (العميل / المورد)", "Party Label"], ["PARTY_NAME", "اسم العميل أو المورد", "Party Name"], ["PARTY_VAT", "ضريبي العميل أو المورد", "Party VAT No"], ["PARTY_CODE", "كود العميل أو المورد", "Party Code"], ["PARTY_PHONE", "جوال العميل أو المورد", "Party Phone"], ["PARTY_ADDRESS", "عنوان العميل أو المورد", "Party Address"],
  ["COMPANY_NAME_EN", "اسم الشركة إنجليزي", "Company Name (English)"], ["COMPANY_VAT", "الرقم الضريبي للشركة", "Company VAT No"], ["COMPANY_CR", "السجل التجاري", "Commercial Registration"], ["COMPANY_PHONE", "جوال الشركة", "Company Phone"], ["COMPANY_EMAIL", "بريد الشركة", "Company Email"], ["COMPANY_ADDRESS", "عنوان الشركة", "Company Address"],
  ["SUBTOTAL", "الإجمالي قبل الخصم", "Subtotal"], ["PAYMENT_STATUS", "حالة السداد عند الإصدار", "Payment Status at Issue"], ["AMOUNT_WORDS", "المبلغ كتابة", "Amount in Words"], ["AMOUNT_WORDS_EN", "المبلغ كتابة إنجليزي", "Amount in Words (English)"], ["ITEMS_COUNT", "عدد الأصناف", "Items Count"], ["QTY_TOTAL", "إجمالي الكميات", "Total Quantity"],
  ["LINE_NO", "رقم السطر", "Line No"], ["LINE_DISCOUNT", "خصم السطر", "Line Discount"], ["LINE_DISCOUNT_PCT", "نسبة خصم السطر", "Line Discount %"], ["LINE_TAXABLE", "السطر قبل الضريبة", "Line Taxable"], ["LINE_TAX_PCT", "نسبة ضريبة السطر", "Line Tax %"], ["LINE_TAX", "ضريبة السطر", "Line Tax"], ["ITEM_LOT", "التشغيلة والصلاحية", "Lot and Expiry"],
  ["AMOUNT", "مبلغ السند", "Voucher Amount"], ["PAYMENT_METHOD", "طريقة الدفع", "Payment Method"], ["CHECK_NO", "رقم الشيك", "Cheque No"], ["ABOUT", "وذلك عن", "About"], ["FROM_PLACE", "من", "From"], ["TO_PLACE", "إلى", "To"], ["ENTRY_TYPE", "نوع القيد", "Entry Type"], ["BOOK_NAME", "الدفتر", "Book"], ["TOTAL_DEBIT", "إجمالي المدين", "Total Debit"], ["TOTAL_CREDIT", "إجمالي الدائن", "Total Credit"],
  ["ACCOUNT_CODE", "كود الحساب", "Account Code"], ["ACCOUNT_NAME", "اسم الحساب", "Account Name"], ["LINE_NOTE", "بيان السطر", "Line Note"], ["COST_CENTER", "مركز التكلفة", "Cost Center"], ["LINE_CURRENCY", "عملة السطر", "Line Currency"], ["LINE_RATE", "معدل التحويل", "Line Rate"], ["DEBIT", "مدين", "Debit"], ["CREDIT", "دائن", "Credit"], ["PRINTED_BY", "اسم من قام بالطباعة", "Printed By"], ["PRINTED_AT", "تاريخ ووقت الطباعة", "Printed At"],
];
/** Kept off paper that goes to customers, or of no meaning on a saved document. */
export const NEVER_PRINTED = ["COST", "PROFIT", "STOCK_QTY", "AVAILABLE_QTY"];
