/**
 * A register's settings: what each one is, what it may hold and what it is
 * until someone changes it. The settings screen, the till and the server all
 * read them from here.
 */

export const ORDER_PLACES = { inside: "داخل المحل", outside: "خارج المحل", other: "أخرى" };
export type OrderType = { name: string; place: keyof typeof ORDER_PLACES; active: boolean };

type Choice = Record<string, string>;
type Kind = "check" | "choice" | "number" | "text" | "time" | "category" | "categories" | "customer" | "method" | "user" | "account" | "book";
export type Setting = { key: string; label: string; kind: Kind; usual: boolean | string | number | null | number[]; options?: Choice; min?: number; max?: number; help?: string; /** Shown only while this setting holds one of these. */ when?: [key: string, ...values: Array<string | boolean>] };
export const POS_TABS = { basic: "البيانات الأساسية", session: "الجلسة والصندوق", screen: "شاشة البيع", pay: "الدفع والطباعة", kitchen: "المطعم والمطبخ", mail: "تقارير البريد" };
export type PosTab = keyof typeof POS_TABS;
export type SettingsGroup = { /** Where the settings window shows it. */ tab: PosTab; title: string; help: string; fields: Setting[] };

const check = (key: string, label: string, usual = false, more: Partial<Setting> = {}): Setting => ({ key, label, kind: "check", usual, ...more });
const choice = (key: string, label: string, options: Choice, usual: string, more: Partial<Setting> = {}): Setting => ({ key, label, kind: "choice", options, usual, ...more });
const number = (key: string, label: string, usual: number, min: number, max: number, more: Partial<Setting> = {}): Setting => ({ key, label, kind: "number", usual, min, max, ...more });
const WHO = { off: "مخفي", manager: "مدير النظام فقط", all: "كل مستخدمي نقطة البيع" };
const SIDES = { left: "يسار", right: "يمين" };

export const POS_SETTINGS: SettingsGroup[] = [
  { tab: "session", title: "فتح الكاشير وإغلاقه", help: "رقابة الصندوق عند بداية الجلسة ونهايتها.", fields: [
    check("noOpening", "إلغاء الرصيد الافتتاحي وبدء الكاشير بصفر"), check("noCounting", "إلغاء رقابة العجز والزيادة عند إغلاق الكاشير", false, { help: "يُعتمد المبلغ المتوقع تلقائيًا دون عدّ الصندوق." }),
  ] },
  { tab: "session", title: "قفل الشاشة", help: "واجهة بالشعار والساعة تغطي شاشة البيع. يبقى الطلب كما هو حتى إلغاء القفل.", fields: [
    check("welcome", "إظهار واجهة القفل عند فتح الكاشير", true), check("lockSleep", "القفل بعد سكون الجهاز", true), number("lockAfter", "القفل بعد التوقف عن الاستخدام (دقيقة، 0 دون قفل)", 10, 0, 480), check("lockPassword", "طلب كلمة المرور لإلغاء القفل", false, { help: "كلمة مرور المستخدم الذي سجل الدخول على الجهاز." }),
  ] },
  { tab: "session", title: "قيد العجز والزيادة", help: "قيد محاسبي تلقائي بالفرق بين النقد المتوقع والمعدود عند إغلاق الكاشير.", fields: [
    check("difference", "تسجيل قيد بالفرق عند الإغلاق"), { key: "shortAccount", label: "حساب عجز الصندوق", kind: "account", usual: null, when: ["difference", true] }, { key: "overAccount", label: "حساب زيادة الصندوق", kind: "account", usual: null, when: ["difference", true] }, { key: "cashAccount", label: "حساب الصندوق", kind: "account", usual: null, when: ["difference", true], help: "دون تحديد يُستخدم حساب النقد في دفتر فواتير المبيعات." }, { key: "differenceBook", label: "دفتر القيد", kind: "book", usual: null, when: ["difference", true], help: "دون تحديد يُستخدم الترقيم العام للقيود." },
  ] },
  { tab: "session", title: "الإغلاق التلقائي للجلسة", help: "إغلاق الجلسة التي فُتحت قبل الموعد، كل يوم في وقت محدد بساعة الخادم.", fields: [
    check("autoClose", "تفعيل الإغلاق التلقائي"), { key: "autoCloseAt", label: "وقت الإغلاق", kind: "time", usual: "06:00", when: ["autoClose", true] },
    choice("autoCloseMode", "طريقة الإغلاق", { safe: "آمن: لا يتجاوز عدّ الصندوق ولا الطلبات المعلقة", force: "إجباري: يعتمد المبلغ المتوقع" }, "safe", { when: ["autoClose", true] }),
    choice("autoCloseHeld", "عند وجود طلبات معلقة", { cancel: "إلغاء الطلبات المعلقة ومتابعة الإغلاق", block: "عدم الإغلاق" }, "block", { when: ["autoCloseMode", "force"] }),
  ] },
  { tab: "mail", title: "إرسال تقارير المبيعات بالبريد", help: "يستخدم أول قناة بريد مفعّلة في مركز المراسلات.", fields: [
    check("mail", "تفعيل إرسال التقارير تلقائيًا"), { key: "mailTo", label: "عناوين البريد (افصل بينها بفاصلة)", kind: "text", usual: "", max: 500, when: ["mail", true] },
    choice("mailScope", "نطاق التقرير", { register: "إجمالي نقطة البيع لليوم", session: "الجلسة الحالية", cashier: "كاشير محدد لليوم" }, "register", { when: ["mail", true] }), { key: "mailCashier", label: "الكاشير", kind: "user", usual: null, when: ["mailScope", "cashier"] },
    check("mailSummary", "ملخص المبيعات", true, { when: ["mail", true] }), check("mailDetails", "تفاصيل الأصناف المباعة", false, { when: ["mail", true] }), check("mailInvoices", "تفاصيل الفواتير", false, { when: ["mail", true] }), check("mailCustomers", "أسماء العملاء", false, { when: ["mail", true] }), check("mailTax", "إظهار الضريبة", true, { when: ["mail", true] }), check("mailReturns", "المرتجعات", true, { when: ["mail", true] }), check("mailCancelled", "الطلبات الملغاة", false, { when: ["mail", true] }), check("mailPdf", "إرفاق التقرير PDF", false, { when: ["mail", true] }),
    check("mailDaily", "إرسال يومي في وقت محدد", false, { when: ["mail", true] }), { key: "mailAt", label: "وقت الإرسال", kind: "time", usual: "23:30", when: ["mailDaily", true] }, check("mailOnClose", "إرسال عند إغلاق الجلسة", true, { when: ["mail", true] }),
    check("mailByAmount", "إرسال كلما زادت المبيعات بمبلغ", false, { when: ["mail", true] }), number("mailAmount", "المبلغ", 1000, 1, 10_000_000, { when: ["mailByAmount", true], help: "مثال 1000: يُرسل عند 1000 ثم 2000 ثم 3000. وإذا تجاوزت المبيعات أكثر من حد يُرسل تقرير واحد." }),
  ] },
  { tab: "screen", title: "الأصناف والفئات", help: "شكل شاشة البيع.", fields: [
    choice("orderSide", "مكان شاشة الطلب", SIDES, "left"), choice("categories", "مكان الفئات", { top: "أفقي أعلى", bottom: "أفقي أسفل", right: "رأسي يمين", left: "رأسي يسار", center: "مركزي: الفئات أولًا ثم أصنافها", center_all: "مركزي: الفئات فوق كل الأصناف" }, "top"),
    choice("productView", "طريقة عرض الأصناف", { separate: "منفصل: أصناف الفئة المختارة", continuous: "متتابع: كل الفئات تحت بعضها" }, "separate"), choice("categoryRows", "طريقة عرض الفئات", { scroll: "سطر واحد بتمرير", wrap: "صفوف ظاهرة" }, "wrap"), { key: "category", label: "الفئة الافتراضية", kind: "category", usual: null },
    choice("cardSize", "حجم كارت الصنف", { small: "صغير", medium: "متوسط", large: "كبير" }, "medium"), choice("columns", "عدد أعمدة الأصناف", { auto: "تلقائي", 3: "3", 4: "4", 5: "5", 6: "6" }, "auto"), number("productZoom", "حجم أيقونات الأصناف (8 هو الطبيعي)", 8, 1, 15), number("categoryZoom", "حجم أيقونات الفئات (8 هو الطبيعي)", 8, 1, 15),
    check("productImages", "إظهار صور المنتجات", true), check("categoryImages", "إظهار صور الفئات", true), check("showPrice", "إظهار السعر على الكارت", true), choice("priceTax", "سعر الكارت", { excluded: "بدون الضريبة", included: "شامل الضريبة" }, "included", { when: ["showPrice", true] }), check("showStock", "إظهار كمية المخزون على الكارت", true), check("highlight", "تمييز الأصناف المختارة", true),
  ] },
  { tab: "screen", title: "الطلب ولوحة الأرقام", help: "سطور الطلب وأزرار الإدخال.", fields: [check("compact", "عرض الطلب بشكل مضغوط"), check("removeLine", "إظهار زر حذف السطر", true), check("numpad", "إظهار لوحة الأرقام", true), check("priceDiscount", "الخصم بتحديد السعر المطلوب", true, { help: "زر الخصم يقبل السعر المطلوب للصنف أو نسبة الخصم، ويظهر زر «خصم على الفاتورة»." }), check("kitchenNote", "إظهار ملاحظة المطبخ أو التحضير"), check("internalNote", "إظهار الملاحظة الداخلية")] },
  { tab: "screen", title: "أزرار الشريط السفلي", help: "الأزرار الظاهرة أسفل شاشة البيع، وما يظهر داخل زر «الإجراء».", fields: [check("barNew", "جديد", true), check("barCancel", "إلغاء", true), check("barReturn", "مردود", true), check("barHeld", "الطلبات", true), check("barInvoices", "الفواتير", true), check("barHold", "تعليق الطلب (داخل الإجراء)", true), check("barQuantities", "الكميات في الفروع (داخل الإجراء)", true), check("barReports", "التقارير (داخل الإجراء)"), check("barHome", "الرئيسية (داخل الإجراء)", true), choice("productsButton", "الأصناف (داخل الإجراء)", WHO, "manager")] },
  { tab: "kitchen", title: "المطعم والمطبخ", help: "الطاولات تُضاف من التهيئة ← الطاولات، وشاشة المطبخ تظهر في قائمة نقطة البيع.", fields: [
    check("restaurant", "تفعيل الطاولات"), check("tablesFirst", "العودة إلى الطاولات بعد كل طلب", true, { when: ["restaurant", true] }), check("kitchen", "تفعيل إرسال الطلبات إلى المطبخ", false, { help: "يُرسل الجديد فقط في كل مرة، ويُطبع على طابعة المطبخ المحددة أسفل هذه الصفحة." }),
    number("kitchenLate", "تنبيه تأخر الطلب بعد (دقيقة)", 15, 1, 240, { when: ["kitchen", true] }), { key: "kitchenGroups", label: "الفئات التي تُرسل إلى المطبخ", kind: "categories", usual: [], when: ["kitchen", true], help: "دون تحديد تُرسل كل الفئات." },
  ] },
  { tab: "pay", title: "الدفع السريع", help: "الدفع بالمبلغ كاملًا بضغطة واحدة.", fields: [
    check("cashPrint", "زر نقدًا وطباعة", true), check("cardPrint", "زر شبكة وطباعة", true), check("cashSave", "زر نقدًا بدون طباعة"), check("cardSave", "زر شبكة بدون طباعة"), { key: "cashMethod", label: "طريقة الدفع النقدية", kind: "method", usual: "CASH" }, { key: "cardMethod", label: "طريقة دفع الشبكة", kind: "method", usual: "CARD" },
    check("shortcuts", "اختصارات: F10 نقدًا وطباعة، F9 شبكة وطباعة، F8 نقدًا، F7 شبكة", true), number("cashCopies", "نسخ الإيصال مع النقد", 1, 1, 5), number("cardCopies", "نسخ الإيصال مع الشبكة", 1, 1, 5), check("cashKitchen", "إرسال إلى المطبخ مع النقد"), check("cardKitchen", "إرسال إلى المطبخ مع الشبكة"),
  ] },
  { tab: "pay", title: "الطباعة بعد البيع", help: "كل عملية بيع تُحفظ كفاتورة ضريبية. هنا تختار ما يُطبع منها.", fields: [
    choice("print", "ما يُطبع", { receipt: "إيصال", invoice: "فاتورة A4", both: "إيصال وفاتورة A4", none: "بدون طباعة تلقائية" }, "receipt"), check("preview", "معاينة ثم طباعة", false, { help: "دون المعاينة يُرسل إلى الطابعة المحددة في مركز الطباعة، وإن لم توجد تظهر نافذة الطباعة." }),
  ] },
  { tab: "screen", title: "وضع الباركود", help: "لمن يبيع بقارئ الباركود: يختفي عرض الأصناف ويملأ الطلب الشاشة.", fields: [
    check("barcodeMode", "وضع الباركود افتراضيًا"), choice("barcodeLook", "شكل الشاشة", { order: "الطلب يملأ الشاشة", last: "آخر صنف بخط كبير" }, "last"), check("barcodeBar", "إظهار الشريط السفلي", true), choice("sessionTotal", "إظهار إجمالي الجلسة", WHO, "manager"), check("typedBarcode", "إدخال الباركود يدويًا بمفتاح F6", true),
  ] },
  { tab: "basic", title: "العميل وأنواع الطلب", help: "ما يُوضع على كل طلب جديد.", fields: [{ key: "customer", label: "العميل الافتراضي", kind: "customer", usual: null }, check("orderTypes", "إظهار أنواع الطلب")] },
];

export const ALL_SETTINGS = POS_SETTINGS.flatMap(group => group.fields);
export type PosSettings = Record<string, any> & { types: OrderType[] };

/** Whatever is stored, with the usual value for what is missing or cannot be. */
export function readPosSettings(stored: any): PosSettings {
  const from = stored && typeof stored === "object" ? stored : {}; const out: PosSettings = { types: [] };
  for (const s of ALL_SETTINGS) {
    const value = from[s.key]; const id = s.kind === "category" || s.kind === "customer" || s.kind === "user" || s.kind === "account" || s.kind === "book";
    const good = s.kind === "check" ? typeof value === "boolean" : s.kind === "choice" ? typeof value === "string" && Object.hasOwn(s.options!, value) : s.kind === "categories" ? Array.isArray(value) && value.length <= 500 && value.every(one => Number.isInteger(one) && one > 0) : s.kind === "number" ? Number.isFinite(value) && value >= s.min! && value <= s.max! : id ? value === null || (Number.isInteger(value) && value > 0) : typeof value === "string" && value.length <= (s.max ?? 50) && (s.kind !== "time" || /^([01]\d|2[0-3]):[0-5]\d$/.test(value));
    out[s.key] = good ? value : s.usual;
  }
  const types = Array.isArray(from.types) ? from.types : [{ name: "سفري", place: "outside", active: true }, { name: "محلي", place: "inside", active: true }, { name: "توصيل", place: "outside", active: true }];
  out.types = types.filter((t: any) => typeof t?.name === "string" && t.name.trim()).slice(0, 20).map((t: any) => ({ name: t.name.trim().slice(0, 50), place: Object.hasOwn(ORDER_PLACES, t.place) ? t.place : "other", active: t.active !== false }));
  return out;
}
export const isSettingShown = (setting: Setting, values: PosSettings): boolean => { if (!setting.when) return true; const [key, ...wanted] = setting.when; const parent = ALL_SETTINGS.find(s => s.key === key); return wanted.includes(values[key]) && (!parent || isSettingShown(parent, values)); };

// ── Sums ──────────────────────────────────────────────────────────────────────

export type PosLine = { productId: number; name: string; code: string; unit: string; quantity: number; /** Without tax. */ price: number; discount: number; tax: number; free?: boolean; note?: string };
const cents = (value: number) => Math.round((value + Number.EPSILON * Math.sign(value)) * 100) / 100;
/** As the invoice counts them: the discount, then the tax, line by line. */
export function posTotals(lines: Array<Pick<PosLine, "quantity" | "price" | "discount" | "tax">>) {
  let gross = 0, off = 0, tax = 0;
  for (const line of lines) { const value = line.quantity * line.price; const less = value * line.discount / 100; gross += value; off += less; tax += (value - less) * line.tax / 100; }
  // The parts are cents too, and add up to the total, or the entry would not balance.
  const total = cents(gross - off + tax); const parts = { discount: cents(off), tax: cents(tax) };
  return { subtotal: cents(total - parts.tax + parts.discount), ...parts, total };
}
