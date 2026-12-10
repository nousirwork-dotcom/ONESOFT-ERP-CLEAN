/** The module's menu: its own file, so the screens file exports components only and live updates stay light. */
import { LifeBuoy, FileSignature, Wallet, UserSearch, ListTodo, Landmark, StickyNote, MessagesSquare, Sparkles, Headphones, Building2 } from "lucide-react";

export const menuSections = [
  {
    id: "help-services",
    label: "الخدمات المساعدة",
    icon: LifeBuoy,
    children: [
      { id: "hs-rentals",       label: "الإيجارات والعقود",           icon: FileSignature,  path: "/hs/rentals" },
      { id: "hs-custody",       label: "العهد والمصروفات",            icon: Wallet,         path: "/hs/custody" },
      { id: "hs-customers",     label: "متابعة العملاء",              icon: UserSearch,     path: "/hs/customers" },
      { id: "hs-tasks",         label: "المهام والتذكيرات",           icon: ListTodo,       path: "/hs/tasks" },
      { id: "hs-gov-links",     label: "الروابط والخدمات",            icon: Landmark,       path: "/hs/gov-links" },
      { id: "hs-notes",         label: "الملاحظات",                   icon: StickyNote,     path: "/hs/notes" },
      { id: "hs-internal-comm", label: "التواصل الداخلي",             icon: MessagesSquare, path: "/hs/internal-comm" },
      { id: "hs-ai-assistant",  label: "المساعد الذكي",               icon: Sparkles,       path: "/hs/ai-assistant" },
      { id: "hs-support",       label: "طلب الدعم الفني",             icon: Headphones,     path: "/hs/support" },
      { id: "hs-real-estate",  label: "المطور العقاري",              icon: Building2,     path: "/hs/real-estate" },
      { id: "hs-re-units",      label: "الوحدات السكنية",              icon: Building2,     path: "/hs/re-units" },
    ] as Array<{ id: string; label: string; icon: React.ElementType; path?: string }>,
  },
];
