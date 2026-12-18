import {
  Ban,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  FilePlus2,
  FileText,
  Link2,
  LogOut,
  Paperclip,
  Pencil,
  Printer,
  RotateCcw,
  Save,
  Send,
  Settings2,
  ShieldCheck,
  Trash2,
  Undo2,
  Upload,
  UsersRound,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import type { ToolbarActionId, ToolbarToolItem } from "./toolbar.types";

export interface ToolbarDefinition {
  id: ToolbarActionId;
  label: string;
  shortcut?: string;
  icon: LucideIcon;
  tone?: "default" | "primary" | "danger";
}

export const TOOLBAR_ITEMS: ToolbarDefinition[] = [
  { id: "save", label: "حفظ", shortcut: "F10", icon: Save, tone: "primary" },
  { id: "draft", label: "مسودة", shortcut: "Ctrl+D", icon: FileText },
  { id: "new", label: "جديد", shortcut: "F3", icon: FilePlus2 },
  { id: "duplicate", label: "نسخة", shortcut: "Ctrl+K", icon: Copy },
  { id: "tools", label: "أدوات", shortcut: "Ctrl+T", icon: Settings2 },
  { id: "edit", label: "تعديل", shortcut: "F4", icon: Pencil },
  { id: "delete", label: "حذف", shortcut: "Ctrl+Delete", icon: Trash2, tone: "danger" },
  { id: "first", label: "الأول", shortcut: "Ctrl+Home", icon: ChevronFirst },
  { id: "previous", label: "السابق", shortcut: "PageUp", icon: ChevronRight },
  { id: "next", label: "التالي", shortcut: "PageDown", icon: ChevronLeft },
  { id: "last", label: "الأخير", shortcut: "Ctrl+End", icon: ChevronLast },
  { id: "approve", label: "اعتماد", shortcut: "Ctrl+F11", icon: ShieldCheck },
  { id: "cancel", label: "إلغاء", shortcut: "F7", icon: XCircle },
  { id: "preview", label: "معاينة", shortcut: "Shift+F4", icon: Eye },
  { id: "send", label: "إرسال", icon: Send },
  { id: "print", label: "طباعة", shortcut: "Ctrl+P", icon: Printer },
  { id: "exit", label: "خروج", shortcut: "F9", icon: LogOut },
];

export const DEFAULT_DOCUMENT_TOOLS: ToolbarToolItem[] = [
  { id: "reverse", label: "عكس المستند" },
  { id: "post", label: "ترحيل المستند" },
  { id: "unpost", label: "إلغاء ترحيل المستند" },
  { id: "suspend", label: "تعليق ترحيل المستند" },
  { id: "related", label: "مستندات مرتبطة", separatorBefore: true },
  { id: "activity", label: "نشاط المستخدمين" },
  { id: "attachments", label: "إرفاق المستندات" },
];

export const DEFAULT_USER_TOOLS: ToolbarToolItem[] = [
  { id: "change-password", label: "تغيير كلمة المرور" },
  { id: "activity", label: "نشاط المستخدم" },
  { id: "related", label: "المستندات المرتبطة", separatorBefore: true },
  { id: "attachments", label: "إرفاق مستندات" },
];

// ─── مجموعات الشريط الوظيفية ─────────────────────────────────────────────────
export const TOOLBAR_GROUPS = [
  {
    id: "record",
    label: "إدارة السجل",
    actions: ["save", "draft", "new", "duplicate", "tools", "edit", "delete"] as ToolbarActionId[],
  },
  {
    id: "navigation",
    label: "التنقل",
    actions: ["first", "previous", "next", "last"] as ToolbarActionId[],
  },
  {
    id: "approval",
    label: "الاعتماد والرقابة",
    actions: ["approve", "cancel"] as ToolbarActionId[],
  },
  {
    id: "output",
    label: "العرض والإخراج",
    actions: ["preview", "send", "print", "exit"] as ToolbarActionId[],
  },
] as const;

export function getToolIcon(id: string): LucideIcon {
  switch (id) {
    case "reverse":
      return RotateCcw;
    case "post":
      return Upload;
    case "unpost":
      return Undo2;
    case "suspend":
      return Ban;
    case "related":
      return Link2;
    case "activity":
      return UsersRound;
    case "attachments":
      return Paperclip;
    default:
      return Settings2;
  }
}

/** Why an invoice has no unposting of its own. */
export const UNPOST_ELSEWHERE = "إلغاء الترحيل من الحسابات ← مركز الترحيل ← إلغاء الترحيل";

/**
 * Every document's «أدوات» in one order and one wording, whichever screen sends them: the document's own tools first
 * (as «عكس القيد»), then posting, then its lines to and from Excel, then what is around it. A standard tool the screen
 * does not offer stays in its place, greyed, with why. Screens that are not documents keep their own list.
 */
const STANDARD_TOOLS = ["post", "unpost", "suspend", "import-lines", "export-lines", "related", "activity", "attachments"] as const;
const STANDARD_LABELS: Record<(typeof STANDARD_TOOLS)[number], string> = {
  post: "ترحيل المستند", unpost: "فك الترحيل", suspend: "تعليق الترحيل",
  "import-lines": "استيراد السطور من ملف Excel", "export-lines": "تصدير السطور إلى ملف Excel",
  related: "مستندات مرتبطة", activity: "نشاط المستخدمين", attachments: "إرفاق المستندات",
};
const GROUP_STARTS = new Set(["import-lines", "related"]);
export function unifiedDocumentTools(tools: ToolbarToolItem[]): ToolbarToolItem[] {
  if (!tools.some(tool => tool.id === "post" || tool.id === "related")) return tools;
  const byId = new Map(tools.map(tool => [tool.id, tool]));
  const own = tools.filter(tool => !(STANDARD_TOOLS as readonly string[]).includes(tool.id)).map((tool, i) => ({ ...tool, separatorBefore: i > 0 && tool.separatorBefore }));
  const standard = STANDARD_TOOLS.map(id => {
    const given = byId.get(id);
    const separatorBefore = GROUP_STARTS.has(id) || (id === "post" && own.length > 0);
    if (!given) return { id, label: STANDARD_LABELS[id], enabled: false, disabledReason: "غير متاح في هذا المستند", separatorBefore };
    // «استئناف الترحيل» says the posting is held: that word stays.
    const label = id === "suspend" && /استئناف|إيقاف|معلّق|معلق/.test(given.label) ? given.label : STANDARD_LABELS[id];
    return { ...given, label, separatorBefore };
  });
  return [...own, ...standard];
}
