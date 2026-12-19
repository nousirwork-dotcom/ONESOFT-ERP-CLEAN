/** The module's menu: its own file, so the screens file exports components only and live updates stay light. */
import { FileText, ClipboardList, ArrowDownCircle, ArrowUpCircle, Plus, BookOpen, Building, Scale, BarChart3, TrendingUp, Wallet, PackageCheck, Layers, Check, Tags, Factory } from "lucide-react";
import { reportMenuItems } from "@/shared/reportCenter/reportDefinitions";

// ─── Menu Structure ────────────────────────────────────────────────────────────
export const menuSections = [
  {
    id: "journal",
    label: "اليومية العامة",
    icon: FileText,
    children: [
      { id: "journal-list",    label: "القيود اليومية",    icon: ClipboardList,   path: "/accounting/journal" },
      { id: "receipt-voucher", label: "سند قبض",           icon: ArrowDownCircle, path: "/accounting/receipt" },
      { id: "payment-voucher", label: "سند صرف",           icon: ArrowUpCircle,   path: "/accounting/payment" },
      { id: "new-journal",     label: "سند قيد",           icon: FileText,        path: "/accounting/new-journal" },
      { id: "opening-entry",   label: "سند قيد افتتاحي",  icon: Plus,            path: "/accounting/opening" },
      { id: "closing-entry",   label: "القيد الختامي",    icon: FileText,        path: "/accounting/closing" },
    ],
  },
  {
    id: "chart-of-accounts",
    label: "دليل الحسابات",
    icon: BookOpen,
    children: [
      { id: "accounts-tree",  label: "شجرة الحسابات",    icon: BookOpen,  path: "/accounting/accounts" },
      { id: "account-ledger", label: "كشف حساب أستاذ",   icon: FileText,  path: "/accounting/ledger" },
    ],
  },
  {
    id: "cost-centers",
    label: "مراكز التكلفة",
    icon: Building,
    children: [
      { id: "cost-centers-list", label: "مراكز التكلفة",  icon: Building, path: "/accounting/cost-centers" },
      { id: "cost-allocation",   label: "قواعد توزيع التكاليف", icon: Scale,    path: "/accounting/cost-allocation" },
      { id: "analytic-codes",    label: "الأكواد التحليلية", icon: Tags,  path: "/accounting/analytic-codes" },
    ],
  },
  {
    id: "financial-reports",
    label: "التقارير المالية",
    icon: BarChart3,
    children: [
      { id: "trial-balance",    label: "ميزان مراجعة الأستاذ العام", icon: Scale,    path: "/accounting/trial-balance" },
      { id: "income-statement", label: "قائمة الدخل", icon: TrendingUp,path: "/accounting/income-statement" },
      { id: "production-cost",  label: "قائمة تكاليف الإنتاج", icon: Factory, path: "/accounting/production-cost" },
      { id: "balance-sheet",    label: "الميزانية العمومية",          icon: BarChart3, path: "/accounting/balance-sheet" },
      { id: "cash-flow",        label: "قائمة التدفقات النقدية",      icon: Wallet,    path: "/accounting/cash-flow" },
      ...reportMenuItems("/accounting/rc/", FileText),
    ],
  },
  {
    id: "posting-ops",
    label: "الإعدادات",
    icon: PackageCheck,
    children: [
      { id: "posting-center",     label: "مركز الترحيل",                     icon: Layers, path: "/accounting/posting-center" },
      { id: "approvals",          label: "الاعتمادات",                       icon: Check, path: "/accounting/approvals" },
    ],
  },
];
