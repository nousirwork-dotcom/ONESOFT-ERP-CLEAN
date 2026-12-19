/** Labels shared by the posting center's tabs. */
export type PostingKind = "purchase_quote" | "purchase_order" | "sales_quote" | "sales_order" | "purchase" | "stock_receipt" | "stock_transfer" | "purchase_return" | "stock_revaluation" | "sale" | "sales_return" | "stock_issue" | "inventory_count"
  | "receipt_voucher" | "payment_voucher" | "journal_entry";
export type PostingMode = "auto" | "manual" | "periodic" | "disabled";

export const KIND_LABELS: Record<PostingKind, string> = {
  purchase_quote: "عروض أسعار المشتريات",
  purchase_order: "أوامر الشراء",
  sales_quote: "عروض أسعار المبيعات",
  sales_order: "أوامر البيع",
  purchase: "فواتير المشتريات",
  stock_receipt: "سندات توريد المخزون",
  stock_transfer: "سندات تحويل المخزون",
  stock_revaluation: "سندات تقييم المخزون",
  purchase_return: "مردودات المشتريات",
  sale: "فواتير المبيعات",
  sales_return: "مردودات المبيعات",
  stock_issue: "سندات صرف المخزون",
  inventory_count: "الجرد",
  receipt_voucher: "سندات القبض",
  payment_voucher: "سندات الصرف المالية",
  journal_entry: "القيود اليدوية",
};

export const KIND_COLORS: Record<PostingKind, string> = {
  purchase_quote: "#64748B",
  purchase_order: "#0369A1",
  sales_quote: "#64748B",
  sales_order: "#0369A1",
  purchase: "#1D4ED8",
  stock_receipt: "#0F766E",
  stock_transfer: "#4D7C0F",
  stock_revaluation: "#7C3AED",
  purchase_return: "#7C3AED",
  sale: "#15803D",
  sales_return: "#C2410C",
  stock_issue: "#BE123C",
  inventory_count: "#A16207",
  receipt_voucher: "#047857",
  payment_voucher: "#9F1239",
  journal_entry: "#334155",
};

export const MODE_LABELS: Record<PostingMode, string> = {
  auto: "مع الحفظ",
  manual: "يدوي",
  periodic: "من مركز الترحيل فقط",
  disabled: "ممنوع",
};

export const BORDER = "var(--tone-DDD8CE)";
export const HEAD_BG = "var(--tone-F2F0EC)";

export const INPUT = "border border-stone-300 rounded bg-white px-2 py-1 text-[12px] text-slate-800 disabled:opacity-60";
