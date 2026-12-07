/** Labels shared by the posting center's tabs. */
export type PostingKind = "purchase" | "purchase_return" | "sale" | "sales_return";
export type PostingMode = "auto" | "manual" | "periodic" | "disabled";

export const KIND_LABELS: Record<PostingKind, string> = {
  purchase: "فواتير المشتريات",
  purchase_return: "مردودات المشتريات",
  sale: "فواتير المبيعات",
  sales_return: "مردودات المبيعات",
};

export const KIND_COLORS: Record<PostingKind, string> = {
  purchase: "#1D4ED8",
  purchase_return: "#7C3AED",
  sale: "#15803D",
  sales_return: "#C2410C",
};

export const MODE_LABELS: Record<PostingMode, string> = {
  auto: "مع الحفظ",
  manual: "يدوي",
  periodic: "من مركز الترحيل فقط",
  disabled: "ممنوع",
};

export const BORDER = "#DDD8CE";
export const HEAD_BG = "#F2F0EC";

export const INPUT = "border border-stone-300 rounded bg-white px-2 py-1 text-[12px] text-slate-800 disabled:opacity-60";
