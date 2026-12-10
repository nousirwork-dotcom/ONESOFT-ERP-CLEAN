/** The module's menu: its own file, so the screens file exports components only and live updates stay light. */
import { Users, FolderTree, Briefcase, Settings, CreditCard, ClipboardList, CalendarDays, Award, FileMinus, UserMinus, Wallet, Calculator, Landmark, Eye, BarChart3 } from "lucide-react";

/** Human resources, in the order of the owner's accounting program: files, advances, documents, payroll, balances, browsing, reports last. */
export const menuSections = [
  { id: "staff", label: "الموظفون", icon: Users, children: [
    { id: "employees", label: "ملف الموظفين", icon: Users, path: "/hr/employees" },
    { id: "groups", label: "مجموعات الموظفين", icon: FolderTree, path: "/hr/departments" },
    { id: "jobs", label: "ملف الوظائف", icon: Briefcase, path: "/hr/positions" },
    { id: "settings", label: "إعدادات الموارد البشرية", icon: Settings, path: "/hr/settings" },
  ] },
  { id: "advances", label: "السلف", icon: CreditCard, children: [
    { id: "advance", label: "سند خصائص سلفة", icon: CreditCard, path: "/hr/advances" },
    { id: "advance-balances", label: "ملف السلف والأقساط", icon: ClipboardList, path: "/hr/advance-balances" },
  ] },
  { id: "documents", label: "السندات", icon: CalendarDays, children: [
    { id: "leave", label: "سند إجازة", icon: CalendarDays, path: "/hr/leaves" },
    { id: "reward", label: "سند مكافأة", icon: Award, path: "/hr/rewards" },
    { id: "penalty", label: "سند جزاء", icon: FileMinus, path: "/hr/penalties" },
    { id: "termination", label: "سند إنهاء خدمة", icon: UserMinus, path: "/hr/termination" },
  ] },
  { id: "payroll-group", label: "الرواتب", icon: Wallet, children: [
    { id: "issue-payroll", label: "إصدار سندات الرواتب", icon: Wallet, path: "/hr/payroll" },
    { id: "payroll", label: "سند راتب", icon: ClipboardList, path: "/hr/payroll-list" },
    { id: "eos", label: "حساب مستحقات نهاية الخدمة", icon: Calculator, path: "/hr/eos" },
  ] },
  { id: "balances", label: "الأرصدة", icon: Landmark, children: [
    { id: "opening", label: "البيانات الافتتاحية", icon: Landmark, path: "/hr/opening" },
  ] },
  { id: "browse-group", label: "الاستعراض", icon: Eye, children: [
    { id: "browse", label: "استعراض ملفات الموظفين", icon: Eye, path: "/hr/browse" },
  ] },
  { id: "reports", label: "التقارير", icon: BarChart3, children: [
    { id: "hr-reports", label: "تقارير الموظفين", icon: BarChart3, path: "/hr/reports" },
    { id: "document-reports", label: "تقارير سندات الموظفين", icon: ClipboardList, path: "/hr/document-reports" },
  ] },
];
