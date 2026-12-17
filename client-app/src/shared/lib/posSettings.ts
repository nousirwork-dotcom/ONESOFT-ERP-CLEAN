/**
 * A register's settings: what each one is, what it may hold and what it is
 * until someone changes it. The settings screen, the till and the server all
 * read them from here.
 */

export const ORDER_PLACES = { inside: "داخل المحل", outside: "خارج المحل", other: "أخرى" };
export type OrderType = { name: string; place: keyof typeof ORDER_PLACES; active: boolean };

type Choice = Record<string, string>;
type Kind = "check" | "choice" | "number" | "text" | "time" | "category" | "categories" | "customer" | "method" | "user" | "account" | "book" | "printers";
/** Another printer. A preparation printer takes these categories, and these products whatever their category. */
export type PosPrinter = { name: string; onDevice: number; windowsName: string; groups: number[]; products: number[] };
export const DRAWER_PAGE = "<!--onesoft:drawer-->";
export type Setting = { key: string; label: string; kind: Kind; usual: boolean | string | number | null | number[] | PosPrinter[]; options?: Choice; min?: number; max?: number; help?: string; /** Shown only while this setting holds one of these. */ when?: [key: string, ...values: Array<string | boolean>] };
export const POS_TABS = { basic: "البيانات الأساسية", session: "الجلسة والصندوق", screen: "شاشة البيع", pay: "الدفع والطباعة", kitchen: "المطعم والمطبخ", mail: "تقارير البريد" };
export type PosTab = keyof typeof POS_TABS;
export type SettingsGroup = { /** Where the settings window shows it. */ tab: PosTab; title: string; help: string; fields: Setting[] };

const check = (key: string, label: string, usual = false, more: Partial<Setting> = {}): Setting => ({ key, label, kind: "check", usual, ...more });
const choice = (key: string, label: string, options: Choice, usual: string, more: Partial<Setting> = {}): Setting => ({ key, label, kind: "choice", options, usual, ...more });
const number = (key: string, label: string, usual: number, min: number, max: number, more: Partial<Setting> = {}): Setting => ({ key, label, kind: "number", usual, min, max, ...more });
const WHO = { off: "مخفي", manager: "مدير النظام فقط", all: "كل مستخدمي نقطة البيع" };
const SIDES = { left: "يسار", right: "يمين" };
/** The keys a button may take. F5, F11 and F12 stay the browser's: reload, full screen, tools. */
export const SHORTCUT_KEYS = { none: "بدون اختصار", F1: "F1", F2: "F2", F3: "F3", F4: "F4", F6: "F6", F7: "F7", F8: "F8", F9: "F9", F10: "F10" };
/** The buttons that take a key, with the key each had before it could be chosen. */
export const SHORTCUTS = [["keyCashPrint", "نقدًا وطباعة", "F10"], ["keyCardPrint", "شبكة وطباعة", "F9"], ["keyCashSave", "حفظ ونقدًا", "F8"], ["keyCardSave", "حفظ وشبكة", "F7"], ["keyBarcode", "إدخال باركود", "F6"]] as const;
/** Two buttons on one key: the message that says which, or "". */
export function shortcutClash(values: Record<string, unknown>): string {
  const taken = new Map<string, string>();
  for (const [key, label] of SHORTCUTS) { const k = String(values[key] ?? "none"); if (k === "none") continue; const other = taken.get(k); if (other) return `المفتاح ${k} مختار لزرين: «${other}» و«${label}». اختر مفتاحًا مختلفًا لكل زر.`; taken.set(k, label); }
  return "";
}

export const POS_SETTINGS: SettingsGroup[] = [
  { tab: "session", title: "فتح الكاشير وإغلاقه", help: "رقابة الصندوق عند بداية الجلسة ونهايتها.", fields: [
    check("noOpening", "إلغاء الرصيد الافتتاحي وبدء الكاشير بصفر"), check("noCounting", "إلغاء رقابة العجز والزيادة عند إغلاق الكاشير", false, { help: "يُعتمد المبلغ المتوقع تلقائيًا دون عدّ الصندوق." }),
  ] },
  { tab: "session", title: "الكاشير والطلبات", help: "العمل بأكثر من موظف أو أكثر من نقطة بيع في الفرع.", fields: [
    check("switchCashier", "تبديل الكاشير من شاشة البيع", true, { help: "يدخل الموظف الآخر باسمه وكلمة مروره، ويبقى الطلب الحالي مفتوحًا." }), check("shareOrders", "مشاركة الطلبات المعلقة مع نقاط بيع الفرع", false, { help: "تظهر الطلبات بين نقاط البيع التي فُعّل فيها هذا الخيار." }),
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
    choice("look", "شكل الشاشة", { flat: "عرض 1: مسطّح", raised: "عرض 2: مجسّم" }, "flat"), choice("sessionTotal", "إظهار إجمالي مبيعات الجلسة أعلى الشاشة", WHO, "manager"), choice("orderSide", "مكان شاشة الطلب", SIDES, "left"), choice("categories", "مكان الفئات", { top: "أفقي أعلى", bottom: "أفقي أسفل", right: "رأسي يمين", left: "رأسي يسار", center: "مركزي 1: الفئات أولًا، والرجوع من شريط علوي", center_all: "مركزي 2: الفئات أولًا، والرجوع من كل صنف" }, "top"),
    choice("productView", "طريقة عرض الأصناف", { separate: "منفصل: أصناف الفئة المختارة", continuous: "متتابع: كل الفئات تحت بعضها" }, "separate"), choice("categoryRows", "طريقة عرض الفئات", { scroll: "سطر واحد بتمرير", wrap: "صفوف ظاهرة" }, "wrap"), { key: "category", label: "الفئة الافتراضية", kind: "category", usual: null },
    choice("cardSize", "حجم كارت الصنف", { small: "صغير", medium: "متوسط", large: "كبير" }, "medium"), choice("columns", "عدد أعمدة الأصناف", { auto: "تلقائي", 3: "3", 4: "4", 5: "5", 6: "6" }, "auto"), number("productZoom", "حجم أيقونات الأصناف (8 هو الطبيعي)", 8, 1, 15), number("categoryZoom", "حجم أيقونات الفئات (8 هو الطبيعي)", 8, 1, 15),
    check("uncategorized", "إظهار الأصناف التي ليس لها فئة", true, { help: "عند الإيقاف تظل متاحة بالبحث والباركود." }), check("productImages", "إظهار صور المنتجات", true), check("fly", "حركة الصنف إلى الطلب عند الضغط عليه", true), check("categoryImages", "إظهار صور الفئات", true), check("showPrice", "إظهار السعر على الكارت", true), choice("pricePlace", "مكان السعر على الكارت", { top_right: "أعلى يمين", top_center: "أعلى وسط", top_left: "أعلى يسار", bottom_right: "أسفل يمين", bottom_center: "أسفل وسط", bottom_left: "أسفل يسار" }, "top_left", { when: ["showPrice", true] }), choice("priceTax", "سعر الكارت", { excluded: "بدون الضريبة", included: "شامل الضريبة" }, "included", { when: ["showPrice", true] }), check("showStock", "إظهار كمية المخزون على الكارت", true), check("highlight", "تمييز الأصناف المختارة", true),
  ] },
  { tab: "screen", title: "الطلب ولوحة الأرقام", help: "سطور الطلب وأزرار الإدخال.", fields: [check("lineTools", "إظهار أزرار الملاحظات والخصم تحت الإجمالي", true, { help: "عند الإخفاء تجدها داخل زر «الإجراء»." }), check("compact", "عرض الطلب بشكل مضغوط"), check("removeLine", "إظهار زر حذف السطر", true), check("numpad", "إظهار لوحة الأرقام", true), check("priceDiscount", "الخصم بتحديد السعر المطلوب", true, { help: "زر الخصم يقبل السعر المطلوب للصنف أو نسبة الخصم، ويظهر زر «خصم على الفاتورة»." }), check("kitchenNote", "إظهار ملاحظة المطبخ أو التحضير"), check("internalNote", "إظهار الملاحظة الداخلية")] },
  { tab: "screen", title: "أزرار الشريط السفلي", help: "الأزرار الظاهرة أسفل شاشة البيع، وما يظهر داخل زر «الإجراء».", fields: [check("barNew", "جديد", true), check("barCancel", "إلغاء", true), check("barBarcode", "إدخال باركود", false, { help: "يفتح نافذة إدخال الباركود يدويًا." }), check("barReturn", "مردود", true), check("barHeld", "الطلبات", true), check("barInvoices", "الفواتير", true), check("barHold", "تعليق الطلب (داخل الإجراء)", true), check("barQuantities", "الكميات في الفروع (داخل الإجراء)", true), check("barReports", "التقارير", true), check("barHome", "الرئيسية", true), choice("productsButton", "الأصناف (داخل الإجراء)", WHO, "manager")] },
  { tab: "kitchen", title: "المطعم والمطبخ", help: "الطاولات تُضاف من التهيئة ← الطاولات، وشاشة المطبخ تظهر في قائمة نقطة البيع.", fields: [
    check("restaurant", "تفعيل الطاولات"), check("tablesFirst", "العودة إلى الطاولات بعد طلب الطاولة", true, { when: ["restaurant", true] }), check("kitchen", "تفعيل إرسال الطلبات إلى المطبخ", false, { help: "يُرسل الجديد فقط في كل مرة، ويُطبع على طابعة المطبخ المحددة أسفل هذه الصفحة." }),
    number("kitchenLate", "تنبيه تأخر الطلب بعد (دقيقة)", 15, 1, 240, { when: ["kitchen", true] }), { key: "kitchenGroups", label: "الفئات التي تُرسل إلى المطبخ", kind: "categories", usual: [], when: ["kitchen", true], help: "دون تحديد تُرسل كل الفئات." },
    { key: "kitchenStations", label: "طابعات التجهيز", kind: "printers", usual: [], when: ["kitchen", true], help: "لكل قسم طابعته، مثل المشويات والمشروبات: حدد الفئات أو الأصناف التي تُطبع عليها. ما ليس له طابعة تجهيز يُطبع على طابعة المطبخ الأساسية." },
  ] },
  { tab: "pay", title: "الدفع السريع", help: "الدفع بالمبلغ كاملًا بضغطة واحدة.", fields: [
    check("cashPrint", "زر نقدًا وطباعة", true), check("cardPrint", "زر شبكة وطباعة", true), check("cashSave", "زر نقدًا بدون طباعة", true), check("cardSave", "زر شبكة بدون طباعة", true), { key: "cashMethod", label: "طريقة الدفع النقدية", kind: "method", usual: "CASH" }, { key: "cardMethod", label: "طريقة دفع الشبكة", kind: "method", usual: "CARD" },
    check("shortcuts", "مفاتيح الاختصار لأزرار الدفع", true), ...SHORTCUTS.map(([key, label, usual]) => choice(key, `مفتاح «${label}»`, SHORTCUT_KEYS, usual, { when: key === "keyBarcode" ? ["typedBarcode", true] : ["shortcuts", true] })), number("cashCopies", "نسخ الإيصال مع النقد", 1, 1, 5), number("cardCopies", "نسخ الإيصال مع الشبكة", 1, 1, 5), check("cashKitchen", "إرسال إلى المطبخ مع النقد"), check("cardKitchen", "إرسال إلى المطبخ مع الشبكة"),
  ] },
  { tab: "pay", title: "الطباعة بعد البيع", help: "كل عملية بيع تُحفظ كفاتورة ضريبية. هنا تختار ما يُطبع منها.", fields: [
    choice("print", "ما يُطبع", { receipt: "إيصال", invoice: "فاتورة A4", both: "إيصال وفاتورة A4", none: "بدون طباعة تلقائية" }, "receipt"), check("preview", "معاينة ثم طباعة", false, { help: "يظهر الإيصال فوق شاشة البيع، ويختفي عند الطباعة ويبدأ طلب جديد. دون المعاينة يُرسل إلى الطابعة المحددة في مركز الطباعة، وإن لم توجد فإلى الطابعة الافتراضية في ويندوز." }),
    { key: "receiptPrinters", label: "طابعات إضافية للإيصال", kind: "printers", usual: [], help: "يُطبع عليها الإيصال نفسه مرة واحدة بعد الطابعة الأساسية." },
    choice("receiptMode", "طريقة طباعة الإيصال", { design: "حسب نموذج الطباعة (صورة)", text: "نصية سريعة بخط الطابعة" }, "design", { help: "النصية أسرع بكثير على طابعات الإيصالات الحرارية، وشكلها أبسط، وفيها البيانات الضريبية ورمز QR. تعمل من برنامج سطح المكتب." }),
    number("receiptCodePage", "رقم صفحة الحروف العربية في الطابعة", 22, 0, 255, { when: ["receiptMode", "text"], help: "من مركز الطباعة اضغط «حروف عربية» بجانب الطابعة، واكتب هنا الرقم الذي ظهر أمامه السطر العربي مقروءًا." }),
  ] },
  { tab: "pay", title: "درج النقدية", help: "الدرج المتصل بطابعة الإيصالات الحرارية. يلزم تحديد هذه الطابعة، ولا تفعّله مع طابعة عادية.", fields: [
    check("drawer", "فتح الدرج مع كل دفع نقدي"), choice("drawerButton", "زر فتح الدرج (داخل الإجراء)", WHO, "off", { help: "يُسجل كل فتح باسم المستخدم في سجل الطباعة." }),
  ] },
  { tab: "screen", title: "شاشة العميل واللمس", help: "شاشة ثانية تعرض للعميل أصناف طلبه والإجمالي والباقي.", fields: [
    check("display", "فتح شاشة العميل مع الكاشير"), { key: "displayText", label: "عبارة الترحيب", kind: "text", usual: "أهلًا وسهلًا بكم", max: 200 }, check("bigScroll", "أشرطة تمرير كبيرة لشاشات اللمس"),
  ] },
  { tab: "screen", title: "وضع الباركود", help: "لمن يبيع بقارئ الباركود: يختفي عرض الأصناف ويملأ الطلب الشاشة.", fields: [
    check("barcodeMode", "وضع الباركود افتراضيًا"), choice("barcodeLook", "شكل الشاشة", { order: "الطلب يملأ الشاشة", last: "آخر صنف بخط كبير" }, "last"), check("barcodeBar", "إظهار الشريط السفلي", true), check("typedBarcode", "إدخال الباركود يدويًا بمفتاح F6", true),
  ] },
  { tab: "basic", title: "أرقام الطلبات", help: "رقم قصير لكل طلب يُنادى به العميل، وهو نفسه على الإيصال وتذكرة المطبخ. التسلسل واحد لكل نقاط بيع الفرع، فاجعل إعداده متطابقًا فيها.", fields: [
    check("receiptOrderNo", "طباعة رقم الطلب على الإيصال", false, { help: "رقم الفاتورة يبقى ظاهرًا لأنه من متطلبات الفاتورة الضريبية." }), check("receiptCustomer", "إظهار بيانات العميل على الإيصال (الاسم والرقم الضريبي)", true, { help: "لا يُطبع العميل النقدي، ولا العميل الافتراضي لنقطة البيع." }), choice("orderReset", "بداية العد من جديد", { day: "كل يوم، وبعد آخر رقم", last: "بعد آخر رقم فقط" }, "day"), number("orderFrom", "أول رقم", 1, 1, 999_999), number("orderTo", "آخر رقم", 1000, 2, 1_000_000, { help: "بعده يبدأ العد من أول رقم." }),
  ] },
  { tab: "basic", title: "العميل وأنواع الطلب", help: "ما يُوضع على كل طلب جديد.", fields: [{ key: "customer", label: "العميل الافتراضي", kind: "customer", usual: null }, check("orderTypes", "إظهار أنواع الطلب")] },
];

export const ALL_SETTINGS = POS_SETTINGS.flatMap(group => group.fields);
export type PosSettings = Record<string, any> & { types: OrderType[] };

const idsOf = (value: unknown): number[] => (Array.isArray(value) ? value : []).filter(one => Number.isInteger(one) && one > 0).slice(0, 2000);
/** Whatever is stored, with the usual value for what is missing or cannot be. */
export function readPosSettings(stored: any): PosSettings {
  const from = stored && typeof stored === "object" ? stored : {}; const out: PosSettings = { types: [] };
  for (const s of ALL_SETTINGS) {
    if (s.kind === "printers") { out[s.key] = (Array.isArray(from[s.key]) ? from[s.key] as any[] : []).filter(p => Number.isInteger(p?.onDevice) && p.onDevice > 0 && typeof p.windowsName === "string" && p.windowsName).slice(0, 20).map((p): PosPrinter => ({ name: String(p.name ?? "").trim().slice(0, 50), onDevice: p.onDevice, windowsName: p.windowsName.slice(0, 300), groups: idsOf(p.groups), products: idsOf(p.products) })); continue; }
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

export type PosLine = { productId: number; name: string; code: string; unit: string; quantity: number; /** Without tax. */ price: number; discount: number; tax: number; free?: boolean; note?: string;
  /** A combo: the products chosen in it, each with its share of the price. */ parts?: Array<{ productId: number; name: string; code: string; unit: string; share: number }> };
const cents = (value: number) => Math.round((value + Number.EPSILON * (value < 0 ? -1 : 1)) * 100) / 100;
/** As the invoice counts them: the discount, then the tax, line by line. */
export function posTotals(lines: Array<Pick<PosLine, "quantity" | "price" | "discount" | "tax">>) {
  let gross = 0, off = 0, tax = 0;
  for (const line of lines) { const value = line.quantity * line.price; const less = value * line.discount / 100; gross += value; off += less; tax += (value - less) * line.tax / 100; }
  // The parts are cents too, and add up to the total, or the entry would not balance.
  const total = cents(gross - off + tax); const parts = { discount: cents(off), tax: cents(tax) };
  return { subtotal: cents(total - parts.tax + parts.discount), ...parts, total };
}

// ── The organization's lists ─────────────────────────────────────────────────

/** Ready notes the cashier picks instead of typing, until the organization sets its own. */
export const USUAL_NOTES = ["انتظار", "للتقديم", "مستعجل", "بدون صوص", "بدون بصل", "حار"];
/** The Saudi riyal's banknotes and coins, until the organization sets its own. */
export const USUAL_DENOMINATIONS = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500];
/** A note picked from the ready ones, added to what is written. */
export const withNote = (text: string, note: string) => (text.trim() ? `${text.trim()}، ${note}` : note);
