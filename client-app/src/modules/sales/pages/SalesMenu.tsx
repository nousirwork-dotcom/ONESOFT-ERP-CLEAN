/** The module's menu: its own file, so the screens file exports components only and live updates stay light. */
import { FileText, Activity, Receipt, RotateCcw, DollarSign, Tag, ClipboardList, ArrowRight, ShoppingCart, Users, BarChart3, TrendingUp } from "lucide-react";
import PosIcon from "@/shared/components/PosIcon";

export const menuSections = [
  {
    id: "transactions",
    label: "المعاملات",
    icon: FileText,
    children: [
      { id: "all-transactions", label: "عرض المعاملات",      icon: Activity,     path: "/sales/transactions" },
      { id: "sales-invoice",    label: "فاتورة مبيعات",      icon: Receipt,      path: "/sales/invoice" },
      { id: "sales-return",     label: "مردود المبيعات",      icon: RotateCcw,    path: "/sales/return" },
      { id: "credit-note",      label: "إشعار دائن",          icon: FileText,     path: "/sales/credit-note" },
      { id: "debit-note",       label: "إشعار مدين",          icon: DollarSign,  path: "/sales/debit-note" },
      { id: "quotation",        label: "عرض سعر مبيعات",     icon: Tag,          path: "/sales/quotation" },
      { id: "sales-order",      label: "أمر بيع",             icon: ClipboardList,path: "/sales/order" },
      { id: "delivery-order",   label: "أمر تسليم مبيعات",   icon: ArrowRight,   path: "/sales/delivery" },
    ],
  },
  {
    id: "pos",
    label: "نقطة بيع",
    icon: ShoppingCart,
    children: [
      { id: "pos-screen", label: "نقطة البيع", icon: PosIcon, path: "/pos" },
    ],
  },
  {
    id: "customers",
    label: "العملاء",
    icon: Users,
    children: [
      { id: "add-customer",       label: "دليل العملاء",        icon: Users,       path: "/sales/customers" },
      { id: "customer-groups",    label: "مجموعات العملاء",     icon: Users,       path: "/sales/customer-groups" },
      { id: "customer-balances",  label: "أرصدة العملاء",       icon: DollarSign,  path: "/sales/customer-balances" },
      { id: "customer-statement", label: "كشف حساب عميل",       icon: FileText,    path: "/sales/customer-statement" },
    ],
  },
  {
    id: "reports",
    label: "التقارير",
    icon: BarChart3,
    children: [
      { id: "customer-reports",          label: "تقارير العملاء",                             icon: Users,      path: "/sales/customer-reports" },
      { id: "sales-totals-reports",      label: "تقارير إجماليات المبيعات",                   icon: TrendingUp, path: "/sales/totals-reports" },
      { id: "sales-invoices-report",     label: "تقرير فواتير ومردودات المبيعات خلال فترة",   icon: FileText,   path: "/sales/invoices-report" },
      { id: "sales-items-reports",       label: "تقارير أصناف المبيعات",                      icon: BarChart3,  path: "/sales/items-reports" },
    ],
  },
];
