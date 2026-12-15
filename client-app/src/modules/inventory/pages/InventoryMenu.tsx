/** The module's menu: its own file, so the screens file exports components only and live updates stay light. */
import { Ban, Package, Ruler, Layers, Tag, TrendingUp, Gift, FileText, ArrowLeftRight, ArrowDownCircle, ArrowUpCircle, Scale, ClipboardList, RefreshCw, BarChart3, Settings } from "lucide-react";

type MenuChild = {
  id: string;
  label: string;
  icon: React.ElementType;
  path: string;
};
type MenuSection = {
  id: string;
  label: string;
  icon: React.ElementType;
  path?: string;
  children?: MenuChild[];
};

export const menuSections: MenuSection[] = [
  {
    id: "products-list",
    label: "الأصناف",
    icon: Package,
    path: "/inv/products",
  },
  {
    id: "vouchers-section",
    label: "السندات",
    icon: FileText,
    children: [
      { id: "transfer-voucher", label: "سند تحويل بين المخازن", icon: ArrowLeftRight, path: "/inv/transfer" },
      { id: "receipt-voucher",  label: "سند توريد",              icon: ArrowDownCircle,path: "/inv/receipt" },
      { id: "issue-voucher",    label: "سند صرف",                icon: ArrowUpCircle,  path: "/inv/issue" },
      { id: "revaluation-voucher", label: "تقييم المخزون",        icon: Scale,          path: "/inv/revaluation" },
    ],
  },
  {
    id: "inventory-count",
    label: "شاشة جرد المخزون",
    icon: ClipboardList,
    path: "/inv/count",
  },
  {
    id: "invoice-ops",
    label: "عمليات الفواتير",
    icon: RefreshCw,
    children: [
      { id: "reinstate-invoices",  label: "إعادة تثبيت الفواتير",  icon: RefreshCw, path: "/inv/reinstate" },
      { id: "regenerate-invoices", label: "إعادة توليد الفواتير",   icon: RefreshCw, path: "/inv/regenerate" },
    ],
  },
  {
    id: "reports-section",
    label: "التقارير",
    icon: BarChart3,
    children: [
      { id: "stock-reports",   label: "تقارير المخزون والأصناف", icon: BarChart3, path: "/inv/stock-reports" },
      { id: "voucher-reports", label: "تقارير سندات المخزن",     icon: FileText,  path: "/inv/voucher-reports" },
    ],
  },
  {
    id: "settings-section",
    label: "الإعدادات",
    icon: Settings,
    children: [
      { id: "units",            label: "وحدات الأصناف",          icon: Ruler,     path: "/inv/units" },
      { id: "product-groups",   label: "مجموعات الأصناف",        icon: Layers,    path: "/inv/groups" },
      { id: "categories",       label: "فئات الأصناف",            icon: Tag,       path: "/inv/categories" },
      { id: "attributes",       label: "الخصائص",                 icon: Tag,       path: "/inv/attributes" },
      { id: "variants",         label: "متغيرات الأصناف",          icon: Layers,    path: "/inv/variants" },
      { id: "combos",           label: "خيارات التركيبات",         icon: Layers,    path: "/inv/combos" },
      { id: "auto-pricing",     label: "تسعير الأصناف آلياً",     icon: TrendingUp,path: "/inv/pricing" },
      { id: "free-products",    label: "الأصناف المجانية",         icon: Gift,      path: "/inv/free-products" },
      { id: "stopped-products", label: "توقيف وإخفاء الأصناف",     icon: Ban,       path: "/inv/stopped-products" },
    ],
  },
];
