/** The module's menu: its own file, so the screens file exports components only and live updates stay light. */
import { Factory, Plus, ClipboardList, GitBranch, Layers, DollarSign, BarChart3, Cog } from "lucide-react";

export const menuSections = [
  {
    id: "production",
    label: "أوامر الإنتاج",
    icon: Factory,
    children: [
      { id: "new-production-order",  label: "أمر إنتاج جديد",      icon: Plus,          path: "/mfg/new-order" },
      { id: "production-orders-list",label: "قائمة أوامر الإنتاج",  icon: ClipboardList, path: "/mfg/orders" },
      { id: "production-tracking",   label: "متابعة الإنتاج",       icon: GitBranch,     path: "/mfg/tracking" },
    ],
  },
  {
    id: "bom",
    label: "قوائم المكونات (BOM)",
    icon: Layers,
    children: [
      { id: "new-bom",    label: "إنشاء قائمة مكونات",  icon: Plus,   path: "/mfg/new-bom" },
      { id: "bom-list",   label: "قوائم المكونات",       icon: Layers, path: "/mfg/bom" },
    ],
  },
  {
    id: "cost",
    label: "تكلفة الإنتاج",
    icon: DollarSign,
    children: [
      { id: "cost-calculation", label: "حساب التكلفة",   icon: DollarSign, path: "/mfg/cost" },
      { id: "cost-reports",     label: "تقارير التكلفة",  icon: BarChart3,  path: "/mfg/cost-reports" },
    ],
  },
  {
    id: "stages",
    label: "مراحل الإنتاج",
    icon: Cog,
    children: [
      { id: "production-stages", label: "إدارة المراحل", icon: Cog,     path: "/mfg/stages" },
      { id: "workcenters",       label: "مراكز العمل",   icon: Factory, path: "/mfg/workcenters" },
    ],
  },
  {
    id: "mfg-reports",
    label: "التقارير",
    icon: BarChart3,
    children: [
      { id: "production-report", label: "تقرير الإنتاج", icon: BarChart3, path: "/mfg/production-report" },
      { id: "efficiency-report", label: "تقرير الكفاءة", icon: BarChart3, path: "/mfg/efficiency" },
      { id: "waste-report",      label: "تقرير الهالك",  icon: BarChart3, path: "/mfg/waste" },
    ],
  },
];
