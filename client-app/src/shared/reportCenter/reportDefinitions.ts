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
  /** «مصدر المبيعات» (الكل / المبيعات العادية / نقطة البيع) and «المستخدم / مندوب البيع». */
  sales?: boolean;
};

/** A flag whose key starts with "no" is shown checked when it is off: «يشمل مردودات المبيعات» checked = no "noReturns". */
export const inverted = (flag: string) => flag.startsWith("no");

const opt = (pairs: Array<[string, string]>): Option[] => pairs.map(([value, label]) => ({ value, label }));
const SALES_GROUPS = opt([["none", "بدون تجميع"], ["customer", "العميل"], ["user", "المستخدم"], ["product", "الصنف"], ["group", "مجموعة الصنف"], ["branch", "الفرع / المخزن"], ["book", "دفتر المبيعات"], ["document", "المستند"], ["day", "اليوم"], ["month", "الشهر"]]);
const PARTY_DISPLAY = opt([["all", "الكل"], ["movement", "عليهم حركة خلال الفترة"], ["zero", "رصيدهم صفر"], ["balance", "لهم رصيد"]]);
const PROFIT_SORT = opt([["sales", "صافي المبيعات"], ["cost", "صافي التكلفة"], ["profit", "الربح"], ["margin", "الربح إلى البيع %"], ["markup", "الربح إلى التكلفة %"], ["qty", "الكمية المباعة"]]);

export const REPORTS: Report[] = [
  // ─── المبيعات ───
  { id: "sales-summary", title: "تقرير المبيعات العام", path: "/sales/rc/sales-summary", sales: true, groupBy: SALES_GROUPS, flags: opt([["noReturns", "يشمل مردودات المبيعات"]]), party: "customer" },
  { id: "sales-documents", title: "تقرير المبيعات حسب المستند", path: "/sales/rc/sales-documents", sales: true, party: "customer", display: opt([["all", "الكل"], ["unposted", "غير المرحّل فقط"]]) },
  { id: "item-profitability", title: "تقرير المبيعات - ربحية الأصناف", path: "/sales/rc/item-profitability", sales: true, groupBy: opt([["none", "بدون تجميع"], ["group", "مجموعة الصنف"]]), sort: [{ value: "name", label: "اسم الصنف" }, ...PROFIT_SORT], party: "customer" },
  { id: "invoice-profitability", title: "تقرير المبيعات - ربحية الفواتير", path: "/sales/rc/invoice-profitability", sales: true, groupBy: opt([["none", "بدون تجميع"], ["customer", "العميل"], ["user", "المستخدم / مندوب البيع"], ["branch", "الفرع"], ["book", "دفتر المبيعات"], ["day", "اليوم"], ["month", "الشهر"]]), flags: opt([["items", "عرض تفاصيل الأصناف"]]), sort: [{ value: "number", label: "رقم الفاتورة" }, { value: "day", label: "تاريخ الفاتورة" }, { value: "customer", label: "العميل" }, ...PROFIT_SORT], party: "customer" },
  { id: "uninvoiced-orders", title: "أوامر البيع غير المفوترة", path: "/sales/rc/uninvoiced-orders" },
  { id: "delivery-gaps", title: "فروق التسليم والفوترة", path: "/sales/rc/delivery-gaps", display: opt([["all", "الكل"], ["invoiced_not_delivered", "مفوترة أكثر من المسلّمة"], ["delivered_not_invoiced", "مسلّمة أكثر من المفوترة"]]), flags: opt([["services", "تشمل الخدمات"]]) },
  { id: "customer-trial-balance", title: "ميزان مراجعة للعملاء", path: "/sales/rc/customer-trial-balance", display: PARTY_DISPLAY },
  { id: "customer-statement", title: "كشف حساب عميل", path: "/sales/rc/customer-statement", party: "customer", pick: "party", flags: opt([["cash", "اعرض الفواتير النقدية"]]) },
  { id: "customer-collection", title: "متابعة تحصيل العملاء", path: "/sales/rc/customer-collection", period: "to", minAmount: true, display: opt([["all", "كل العملاء المدينين"], ["over_limit", "تخطوا حد الرصيد"], ["overdue", "عليهم فواتير متأخرة"], ["promise_today", "وعد سداد اليوم"], ["promise_broken", "وعود فات موعدها"], ["with_promise", "لهم وعد مفتوح"]]) },
  { id: "payment-promises", title: "وعود السداد", path: "/sales/rc/payment-promises", branch: false, unposted: false, party: "customer", display: opt([["open", "المفتوحة"], ["broken", "فات موعدها"], ["all", "الكل"]]) },
  { id: "customer-notes", title: "ملحوظات العملاء", path: "/sales/rc/customer-notes", branch: false, unposted: false, party: "customer", display: opt([["all", "الكل"], ["open", "المفتوحة فقط"]]) },
  { id: "message-log", title: "سجل رسائل واتساب والإيميل", path: "/sales/rc/message-log", branch: false, unposted: false, display: opt([["all", "كل الطرق"], ["whatsapp", "واتساب"], ["email", "إيميل"]]) },
  // ─── المشتريات ───
  { id: "purchase-report", title: "تقرير المشتريات", path: "/purchases/rc/purchase-report", groupBy: opt([["document", "المستند"], ["supplier", "المورد"], ["product", "الصنف"], ["group", "مجموعة الصنف"], ["branch", "الفرع / المخزن"], ["month", "الشهر"], ["none", "بدون تجميع"]]), flags: opt([["noReturns", "يشمل مردودات المشتريات"]]), party: "supplier" },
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

/** What each report shows, under its title on the filter screen, as in the Odoo module. */
export const INTROS: Record<string, string> = {
  "sales-summary": "إجمالي المبيعات والمردودات قبل الضريبة وبعدها، مجمّعة حسب ما تختاره، بتاريخ المستند.",
  "sales-documents": "تقرير بيع حسب تاريخ المستند، مستند بمستند، مع حالة الترحيل المحاسبي لكل مستند.",
  "item-profitability": "الكمية المباعة وصافي المبيعات وصافي التكلفة والربح لكل صنف.",
  "invoice-profitability": "صافي المبيعات وصافي التكلفة والربح لكل فاتورة، مع إمكان عرض أصنافها.",
  "uninvoiced-orders": "أوامر البيع التي لم تُفوتر بالكامل، وما بقي منها بلا فوترة.",
  "delivery-gaps": "مقارنة الكميات المفوترة بالكميات المسلّمة من المخزن لكل فاتورة وصنف.",
  "customer-trial-balance": "رصيد أول المدة وحركة الفترة ورصيد آخر المدة لكل عميل.",
  "customer-statement": "حركة حساب العميل خلال الفترة برصيد سابق ورصيد بعد كل حركة.",
  "customer-collection": "أرصدة العملاء والمتأخرات ووعود السداد حتى التاريخ المحدد.",
  "payment-promises": "وعود السداد المسجلة على العملاء ومواعيدها وحالتها.",
  "customer-notes": "الملحوظات والمهام المسجلة على العملاء.",
  "message-log": "سجل المستندات المرسلة بالواتساب والإيميل وحالة كل إرسال.",
  "purchase-report": "إجمالي المشتريات والمردودات قبل الضريبة وبعدها، معروضة حسب ما تختاره.",
  "purchase-cost": "الكميات المشتراة ومتوسط تكلفة الشراء وآخر تكلفة لكل صنف.",
  "supplier-trial-balance": "رصيد أول المدة وحركة الفترة ورصيد آخر المدة لكل مورد.",
  "supplier-statement": "حركة حساب المورد خلال الفترة برصيد سابق ورصيد بعد كل حركة.",
  "inventory-summary": "ملخص حركة ورصيد كل صنف: أول المدة والوارد والمنصرف وآخر المدة.",
  "inventory-valuation": "كمية كل صنف في التاريخ المحدد وقيمتها بمتوسط التكلفة.",
  "stock-movement": "كل حركة للصنف خلال الفترة برصيد أول المدة والرصيد بعد كل حركة.",
  "account-trial-balance": "ميزان مراجعة الأستاذ العام: أرصدة أول المدة وحركة الفترة وأرصدة آخر المدة بالمستويات.",
  "account-statement": "حركة الحساب خلال الفترة برصيد أول المدة والرصيد بعد كل قيد.",
  "purchase-reconciliation": "مطابقة فواتير المشتريات بما استُلم في المخزن، كمية وقيمة.",
  "balance-confirmation": "الأطراف ذات الرصيد في التاريخ المحدد، مع طباعة خطاب مصادقة لكل طرف.",
};
