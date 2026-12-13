/** The module's menu: its own file, so the screens file exports components only and live updates stay light. */


// status: "done" = ✅ أخضر, "partial" = ▲ برتقالي, "missing" = ❌ أحمر
export const menuSections = [
  {
    id: "general",
    label: "الإعدادات العامة",
    color: "#a855f7",
    emoji: "📁",
    children: [
      { id: "company-info",    label: "معلومات الشركة",         status: "done",    path: "/cfg/company" },
      { id: "currencies",      label: "العملات",               status: "done",    path: "/cfg/currencies" },
      { id: "taxes",           label: "الضرائب",               status: "done",    path: "/cfg/taxes" },
      { id: "fiscal-periods",  label: "الفترات المحاسبية وإقفال السنة المالية",     status: "done",    path: "/cfg/fiscal" },
      { id: "field-dictionary",label: "تعريف الحقول (Field Dictionary)", status: "done", path: "/cfg/field-dictionary" },
      { id: "payment-methods",  label: "وسائل الدفع",                      status: "done", path: "/cfg/payment-methods"  },
      { id: "stock-rule",       label: "البيع بدون رصيد",                  status: "done", path: "/cfg/stock-rule" },
      { id: "lan-access",       label: "الدخول من الأجهزة الأخرى",          status: "done", path: "/cfg/lan-access" },
      { id: "apps",             label: "التطبيقات",                        status: "done", path: "/cfg/apps" },
      { id: "system-branding",  label: "هوية النظام والألوان",             status: "done", path: "/cfg/branding"          },
    ],
  },
  {
    id: "electronic-invoicing-center",
    label: "مركز الفوترة الإلكترونية",
    color: "#D19C05",
    emoji: "🏛️",
    children: [
      { id: "electronic-invoicing-qr", label: "إعداد QR Code", status: "done", path: "/cfg/e-invoicing-center/qr" },
      { id: "electronic-invoicing-zatca", label: "إعدادات الربط مع هيئة الزكاة والضريبة والجمارك – السعودية", status: "done", path: "/cfg/e-invoicing-center/zatca" },
    ],
  },
  {
    id: "loyalty",
    label: "إدارة الخصومات والولاء",
    color: "#f59e0b",
    emoji: "🏆",
    children: [
      { id: "discounts",        label: "الخصومات والعروض والكوبونات", status: "done", path: "/cfg/discounts" },
      { id: "loyalty-center",   label: "نقاط الولاء وكروت الهدايا", status: "done", path: "/cfg/loyalty" },
    ],
  },
  {
    id: "user-management",
    label: "إدارة المستخدمين",
    color: "#406B93",
    emoji: "👥",
    children: [
      { id: "users-list",      label: "المستخدمين",               status: "missing", path: "/cfg/users"           },
      { id: "user-groups",     label: "مجموعات المستخدمين",       status: "missing", path: "/cfg/user-groups"     },
      { id: "permissions",     label: "صلاحيات المستخدمين",       status: "missing", path: "/cfg/permissions"     },
    ],
  },
  {
    id: "notifications",
    label: "الإشعارات والتنبيهات",
    color: "#a855f7",
    emoji: "🔔",
    children: [
      { id: "reminders", label: "التذكيرات ووعود السداد", status: "done", path: "/cfg/reminders" },
      { id: "alerts", label: "إعدادات التنبيهات", status: "done", path: "/cfg/alerts" },
    ],
  },
  {
    id: "design-print",
    label: "التصميم والطباعة",
    color: "#0ea5e9",
    emoji: "🖨️",
    children: [
      { id: "print-center",     label: "مركز الطباعة", status: "done", path: "/cfg/print-center" },
      { id: "print-library",    label: "نماذج الطباعة", status: "done", path: "/cfg/print-library" },
      { id: "logo-stamp",       label: "إعدادات الشعار والختم",          status: "done",    path: "/cfg/logo-stamp"       },
      { id: "signatures",       label: "التوقيعات",     status: "done",    path: "/cfg/signatures"       },
      { id: "document-templates",  label: "مصمم النماذج", status: "partial", path: "/cfg/document-templates" },
    ],
  },
  {
    id: "system",
    label: "النظام",
    color: "#a855f7",
    emoji: "📁",
    children: [
      { id: "warehouses-config",   label: "المخازن",             status: "partial", path: "/cfg/warehouses" },
      { id: "document-journals",   label: "دفاتر المستندات",     status: "partial", path: "/cfg/document-journals" },
      { id: "posting-settings",    label: "قواعد الترحيل",       status: "done", path: "/cfg/posting-settings" },

      { id: "license",             label: "الترخيص والتفعيل",               status: "done",    path: "/cfg/license" },
      { id: "backup",              label: "الصيانة والإصلاح",               status: "done",    path: "/cfg/backup" },
      { id: "audit-log",           label: "سجل العمليات",                    status: "done",    path: "/cfg/audit-log" },
      { id: "system-info",         label: "معلومات النظام",                  status: "done",    path: "/cfg/system-info" },
      { id: "service-management",  label: "إدارة الخدمات والتشخيص",         status: "done",    path: "/cfg/service-management" },
      { id: "updates",             label: "التحديثات",                        status: "done",    path: "/cfg/updates" },
    ],
  },
  {
    id: "sync",
    label: "المزامنة",
    color: "#406B93",
    emoji: "🔄",
    children: [
      { id: "sync-branches",  label: "المواقع والفروع",         status: "done", path: "/cfg/sync" },
      { id: "sync-key",       label: "قاعدة الفرع ومفتاحه",      status: "done", path: "/cfg/sync-key" },
      { id: "sync-handover",  label: "نقل الملكية",              status: "done", path: "/cfg/sync-handover" },
      { id: "sync-status",    label: "حالة المزامنة",            status: "done", path: "/cfg/sync-status" },
      { id: "sync-log",       label: "سجل عمليات المزامنة",      status: "done", path: "/cfg/sync-log" },
    ],
  },
  {
    id: "messaging",
    label: "مركز الرسائل والتكاملات",
    color: "#10b981",
    emoji: "💬",
    children: [
      { id: "messaging-center", label: "مركز الرسائل", status: "done", path: "/cfg/messaging" },
      { id: "customer-portal",  label: "بوابة العميل", status: "done", path: "/cfg/portal" },
      { id: "ai-assistant",        label: "المساعد الذكي",        status: "partial", path: "/cfg/ai-assistant"        },
    ],
  },
];
