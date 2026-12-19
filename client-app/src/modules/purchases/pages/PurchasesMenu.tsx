/** The module's menu: its own file, so the screens file exports components only and live updates stay light. */
import { FileText, RotateCcw, ClipboardList, Users, Plus, DollarSign, TrendingDown, ShoppingCart, Package } from "lucide-react";
import { reportMenuItems } from "@/shared/reportCenter/reportDefinitions";

// ─── Menu Structure ────────────────────────────────────────────────────────────
export const menuSections = [
  {
    id: "transactions-group",
    label: "المعاملات",
    icon: FileText,
    children: [
      { id: "purchase-invoices", label: "فاتورة مشتريات",  icon: FileText,       path: "/purchases/invoices" },
      { id: "purchase-returns",  label: "مردود المشتريات", icon: RotateCcw,      path: "/purchases/returns" },
      { id: "purchase-orders",   label: "أمر شراء",        icon: ClipboardList,  path: "/purchases/orders" },
      { id: "purchase-quotes",   label: "عرض سعر مشتريات", icon: FileText,       path: "/purchases/quotes" },
    ],
  },
  {
    id: "suppliers-group",
    label: "الموردين",
    icon: Users,
    children: [
      { id: "suppliers-list",      label: "إضافة مورد",           icon: Plus,        path: "/purchases/suppliers" },
      { id: "supplier-groups",     label: "مجموعات الموردين",     icon: Users,       path: "/purchases/supplier-groups" },
      { id: "supplier-balances",   label: "أرصدة الموردين",       icon: DollarSign,  path: "/purchases/supplier-balances" },
      { id: "supplier-statement",  label: "كشف حساب المورد",      icon: FileText,    path: "/purchases/supplier-statement" },
    ],
  },
  {
    id: "purchase-reports",
    label: "التقارير",
    icon: TrendingDown,
    children: [
      { id: "rpt-by-supplier",    label: "تقارير الموردين",              icon: TrendingDown, path: "/purchases/rpt-supplier" },
      { id: "rpt-totals",         label: "تقارير إجماليات المشتريات",    icon: ShoppingCart, path: "/purchases/rpt-totals" },
      { id: "rpt-by-item",        label: "تقارير أصناف المشتريات",       icon: Package,      path: "/purchases/rpt-item" },
      ...reportMenuItems("/purchases/rc/", FileText),
    ],
  },
];
