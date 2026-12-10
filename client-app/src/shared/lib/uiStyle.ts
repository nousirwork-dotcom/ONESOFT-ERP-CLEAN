/**
 * The visual style of the screens. Each one is a set of design tokens and rules in
 * styles/ui-styles.css, keyed by data-ui-style on the page's root; the screens name their parts
 * (data-ui="header", "grid", "summary"...) and never carry a style of their own.
 */
export type UiStyle = "current" | "flat" | "soft3d" | "cards" | "classic";
export const UI_STYLES: Array<{ id: UiStyle; label: string; hint: string }> = [
  { id: "current", label: "الحالي", hint: "مظهر البرنامج كما هو" },
  { id: "flat", label: "مسطح عصري", hint: "خلفيات موحدة وألوان هادئة، بلا ظلال" },
  { id: "soft3d", label: "مجسم ناعم", hint: "أزرار بارزة وحقول غائرة وظلال ناعمة" },
  { id: "cards", label: "بطاقات عائمة", hint: "الشاشة بطاقات مستقلة مرتفعة" },
  { id: "classic", label: "كلاسيكي محاسبي", hint: "إطارات مجسمة وجداول دقيقة ومساحة أكبر للبيانات" },
];
const DEVICE_KEY = "onesoft_ui_style";

/** What this device showed last: the screens open in it before the user's choice arrives from the server. */
export function deviceUiStyle(): UiStyle {
  try { const v = localStorage.getItem(DEVICE_KEY); return UI_STYLES.some((s) => s.id === v) ? (v as UiStyle) : "current"; } catch { return "current"; }
}
export function applyUiStyle(style: UiStyle) {
  if (style === "current") delete document.documentElement.dataset.uiStyle; else document.documentElement.dataset.uiStyle = style;
  try { localStorage.setItem(DEVICE_KEY, style); } catch { /* shown all the same */ }
}
