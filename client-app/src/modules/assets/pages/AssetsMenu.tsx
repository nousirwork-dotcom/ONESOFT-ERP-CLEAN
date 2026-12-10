/** The module's menu: its own file, so the screens file exports components only and live updates stay light. */
import { Eye, Building2, FolderTree, FilePen, FileMinus, TrendingDown, Landmark, BarChart3, ClipboardList } from "lucide-react";

/** Fixed assets: the data board first, then the transactions (files), documents, depreciation, balances, reports last. */
export const menuSections = [
  { id: "browse", label: "لوحة البيانات", icon: Eye, path: "/assets/browse" },
  { id: "files", label: "المعاملات", icon: Building2, children: [
    { id: "asset-files", label: "ملف الأصول الثابتة", icon: Building2, path: "/assets/list" },
    { id: "asset-groups", label: "مجموعات الأصول الثابتة", icon: FolderTree, path: "/assets/categories" },
    { id: "properties", startsGroup: true, label: "مستند خصائص أصل ثابت", icon: FilePen, path: "/assets/properties" },
    { id: "disposal", label: "مستند تخلص من أصل ثابت", icon: FileMinus, path: "/assets/disposal" },
    { id: "issue-depreciation", startsGroup: true, label: "إصدار مستندات الإهلاك", icon: TrendingDown, path: "/assets/depreciation" },
  ] },
  { id: "balances", label: "الأرصدة", icon: Landmark, children: [
    { id: "opening", label: "الأرصدة الافتتاحية", icon: Landmark, path: "/assets/opening" },
  ] },
  { id: "reports", label: "التقارير", icon: BarChart3, children: [
    { id: "asset-reports", label: "تقارير الأصول الثابتة", icon: BarChart3, path: "/assets/reports" },
    { id: "document-reports", label: "تقارير مستندات الأصول الثابتة", icon: ClipboardList, path: "/assets/document-reports" },
  ] },
];
