import type { ComponentType } from "react";

/** The reports of the report center (from the OneSoft Odoo module): their menu paths and options. Light, for the menus. */

export type Option = { value: string; label: string };
export type Report = {
  id: string;
  title: string;
  path: string;
  period?: "range" | "to" | "none";
  branch?: boolean;
  unposted?: boolean;
  party?: "customer" | "supplier";
  /** The party, product or account must be chosen before the report shows. */
  pick?: "party" | "product" | "account";
  product?: boolean;
  account?: boolean;
  groupBy?: Option[];
  display?: Option[];
  flags?: Option[];
  defaultFlags?: string[];
  sort?: Option[];
  level?: boolean;
  minAmount?: boolean;
};

const opt = (pairs: Array<[string, string]>): Option[] => pairs.map(([value, label]) => ({ value, label }));
const SALES_GROUPS = opt([["none", "بدون تجميع"], ["customer", "العميل"], ["user", "المستخدم"], ["product", "الصنف"], ["group", "مجموعة الصنف"], ["branch", "الفرع / المخزن"], ["book", "دفتر المبيعات"], ["document", "المستند"], ["day", "اليوم"], ["month", "الشهر"]]);
const PARTY_DISPLAY = opt([["all", "الكل"], ["movement", "عليهم حركة خلال الفترة"], ["zero", "رصيدهم صفر"], ["balance", "لهم رصيد"]]);
const PROFIT_SORT = opt([["sales", "صافي المبيعات"], ["cost", "صافي التكلفة"], ["profit", "الربح"], ["margin", "الربح إلى البيع %"], ["markup", "الربح إلى التكلفة %"], ["qty", "الكمية المباعة"]]);

export const REPORTS: Report[] = [
  // ─── المبيعات ───
  { id: "sales-summary", title: "تقرير المبيعات العام", path: "/sales/rc/sales-summary", groupBy: SALES_GROUPS, flags: opt([["noReturns", "بدون مردودات المبيعات"]]), party: "customer" },
  { id: "sales-documents", title: "تقرير المبيعات حسب المستند", path: "/sales/rc/sales-documents", display: opt([["all", "الكل"], ["unposted", "غير المرحّل فقط"]]) },
  { id: "item-profitability", title: "تقرير المبيعات - ربحية الأصناف", path: "/sales/rc/item-profitability", groupBy: opt([["none", "بدون تجميع"], ["group", "مجموعة الصنف"]]), sort: [{ value: "name", label: "اسم الصنف" }, ...PROFIT_SORT], party: "customer" },
  { id: "invoice-profitability", title: "تقرير المبيعات - ربحية الفواتير", path: "/sales/rc/invoice-profitability", groupBy: opt([["none", "بدون تجميع"], ["customer", "العميل"], ["user", "المستخدم / مندوب البيع"], ["branch", "الفرع"], ["book", "دفتر المبيعات"], ["day", "اليوم"], ["month", "الشهر"]]), flags: opt([["items", "عرض تفاصيل الأصناف"]]), sort: [{ value: "number", label: "رقم الفاتورة" }, { value: "day", label: "تاريخ الفاتورة" }, { value: "customer", label: "العميل" }, ...PROFIT_SORT], party: "customer" },
  { id: "uninvoiced-orders", title: "أوامر البيع غير المفوترة", path: "/sales/rc/uninvoiced-orders" },
  { id: "delivery-gaps", title: "فروق التسليم والفوترة", path: "/sales/rc/delivery-gaps", display: opt([["all", "الكل"], ["invoiced_not_delivered", "مفوترة أكثر من المسلّمة"], ["delivered_not_invoiced", "مسلّمة أكثر من المفوترة"]]), flags: opt([["services", "تشمل الخدمات"]]) },
  { id: "customer-trial-balance", title: "ميزان مراجعة للعملاء", path: "/sales/rc/customer-trial-balance", display: PARTY_DISPLAY },
  { id: "customer-statement", title: "كشف حساب عميل", path: "/sales/rc/customer-statement", party: "customer", pick: "party", flags: opt([["cash", "اعرض الفواتير النقدية"]]) },
  { id: "customer-collection", title: "متابعة تحصيل العملاء", path: "/sales/rc/customer-collection", period: "to", minAmount: true, display: opt([["all", "كل العملاء المدينين"], ["over_limit", "تخطوا حد الرصيد"], ["overdue", "عليهم فواتير متأخرة"], ["promise_today", "وعد سداد اليوم"], ["promise_broken", "وعود فات موعدها"], ["with_promise", "لهم وعد مفتوح"]]) },
  { id: "payment-promises", title: "وعود السداد", path: "/sales/rc/payment-promises", branch: false, unposted: false, party: "customer", display: opt([["open", "المفتوحة"], ["broken", "فات موعدها"], ["all", "الكل"]]) },
  { id: "customer-notes", title: "ملحوظات العملاء", path: "/sales/rc/customer-notes", branch: false, unposted: false, party: "customer", display: opt([["all", "الكل"], ["open", "المفتوحة فقط"]]) },
  { id: "message-log", title: "سجل رسائل واتساب والإيميل", path: "/sales/rc/message-log", branch: false, unposted: false, display: opt([["all", "كل الطرق"], ["whatsapp", "واتساب"], ["email", "إيميل"]]) },
  // ─── المشتريات ───
  { id: "purchase-report", title: "تقرير المشتريات", path: "/purchases/rc/purchase-report", groupBy: opt([["document", "المستند"], ["supplier", "المورد"], ["product", "الصنف"], ["group", "مجموعة الصنف"], ["branch", "الفرع / المخزن"], ["month", "الشهر"], ["none", "بدون تجميع"]]), flags: opt([["noReturns", "بدون مردودات المشتريات"]]), party: "supplier" },
  { id: "purchase-cost", title: "المشتريات بمتوسط وآخر تكلفة", path: "/purchases/rc/purchase-cost", party: "supplier", sort: opt([["name", "اسم الصنف"], ["qty", "الكمية"], ["value", "القيمة"], ["last", "آخر تكلفة"]]) },
  { id: "supplier-trial-balance", title: "ميزان مراجعة للموردين", path: "/purchases/rc/supplier-trial-balance", display: PARTY_DISPLAY },
  { id: "supplier-statement", title: "كشف حساب مورد", path: "/purchases/rc/supplier-statement", party: "supplier", pick: "party", flags: opt([["cash", "اعرض الفواتير النقدية"]]) },
  // ─── المخزون ───
  { id: "inventory-summary", title: "تقرير المخزون", path: "/inv/rc/inventory-summary", groupBy: opt([["none", "بدون تجميع"], ["group", "مجموعة الصنف"]]), display: opt([["all", "كل الأصناف"], ["movement", "عليها حركة خلال الفترة"], ["zero", "رصيدها صفر"], ["balance", "لها رصيد"]]) },
  { id: "inventory-valuation", title: "قيمة المخزون", path: "/inv/rc/inventory-valuation", period: "to", groupBy: opt([["none", "بدون تجميع"], ["group", "مجموعة الصنف"]]), display: opt([["all", "كل الأصناف"], ["balance", "لها رصيد"], ["zero", "رصيدها صفر"]]) },
  { id: "stock-movement", title: "كشف حركة الصنف", path: "/inv/rc/stock-movement", product: true, pick: "product" },
  // ─── الحسابات ───
  { id: "account-trial-balance", title: "ميزان المراجعة", path: "/accounting/rc/account-trial-balance", level: true, display: opt([["movement", "الحسابات التي لها رصيد أو حركة"], ["balance", "الحسابات ذات رصيد آخر المدة فقط"]]) },
  { id: "account-statement", title: "كشف حساب أستاذ", path: "/accounting/rc/account-statement", account: true, pick: "account", flags: opt([["children", "يشمل الحسابات الفرعية"]]) },
  { id: "purchase-reconciliation", title: "مطابقة حساب المشتريات (فاتورة / استلام)", path: "/accounting/rc/purchase-reconciliation", display: opt([["open", "المفتوح فقط (عليه فرق)"], ["all", "الكل (المقفول والمفتوح)"]]), groupBy: opt([["document", "حسب المستند"], ["product", "حسب المستند والصنف"]]) },
  { id: "balance-confirmation", title: "مصادقة وتأكيد الأرصدة", path: "/accounting/rc/balance-confirmation", period: "to", display: opt([["customer", "العملاء"], ["supplier", "الموردون"]]) },
];

/** The menu items of one module's reports menu. */
export const reportMenuItems = (prefix: string, icon: ComponentType<{ className?: string }>) =>
  REPORTS.filter((r) => r.path.startsWith(prefix)).map((r) => ({ id: `rc-${r.id}`, label: r.title, icon, path: r.path }));
