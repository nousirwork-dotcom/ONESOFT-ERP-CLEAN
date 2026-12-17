/** The module's menu: its own file, so the screens file exports components only and live updates stay light. */
import { ClipboardList, DollarSign, Factory, Layers, Plus } from "lucide-react";

export const menuSections = [
  {
    id: "production",
    label: "أوامر التصنيع",
    icon: Factory,
    children: [
      { id: "new-production-order",   label: "أمر تصنيع جديد",      icon: Plus,          path: "/mfg/new-order" },
      { id: "production-orders-list", label: "قائمة أوامر التصنيع", icon: ClipboardList, path: "/mfg/orders" },
    ],
  },
  {
    id: "bom",
    label: "بطاقات المكونات",
    icon: Layers,
    children: [
      { id: "bom-list", label: "بطاقات المكونات", icon: Layers, path: "/mfg/bom" },
    ],
  },
  {
    id: "cost",
    label: "تكلفة الإنتاج",
    icon: DollarSign,
    children: [
      { id: "production-cost", label: "قائمة تكاليف الإنتاج", icon: DollarSign, path: "/accounting/production-cost" },
    ],
  },
];
