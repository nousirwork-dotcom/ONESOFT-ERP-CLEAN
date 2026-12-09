import { useState } from "react";
import { Award, BarChart3, Briefcase, Calculator, CalendarDays, ClipboardList, CreditCard, Eye, FileMinus, FolderTree, Landmark, Settings, UserMinus, Users, Wallet } from "lucide-react";
import ModuleShell from "@/shared/components/ModuleShell";
import { trpc } from "@/shared/lib/trpc";
import { Card, money } from "@/modules/assets/pages/parts";
import { AdvanceBalances, HrDocuments, HrOpening } from "./HrDocuments";
import { EmployeeList, HrGroups, HrJobs, HrSettings } from "./HrFiles";
import { EndOfServiceCalculator, HrDocumentReports, HrReports, IssuePayroll, PayrollList } from "./HrPayroll";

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

/** The module's front page: the staff, the month's pay, and what needs doing. */
function Overview({ onSelect }: { onSelect: (id: string) => void }) {
  const { data: staff } = trpc.hr.employees.useQuery({}); const { data: settings } = trpc.hr.settings.useQuery(); const { data: groups } = trpc.hr.groups.useQuery();
  const active = (staff ?? []).filter(e => e.status === "active"); const soon = new Date(Date.now() + 30 * 86_400_000).toLocaleDateString("en-CA");
  const expiring = active.filter(e => [e.idExpiry, e.passportExpiry, e.contractEnd].some(d => d && d <= soon));
  const missing = settings && [settings.salaryExpense, settings.salaryPayable, settings.advance, settings.gosiPayable].some(a => !a);
  return (
    <div className="mx-auto max-w-6xl space-y-4" dir="rtl">
      <h1 className="!text-xl font-bold">الموارد البشرية</h1>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{([["الموظفون", String(active.length)], ["الرواتب الشهرية", money(active.reduce((s, e) => s + e.wage, 0))], ["أرصدة السلف", money(active.reduce((s, e) => s + e.advanceBalance, 0))], ["أرصدة الإجازات (يوم)", String(Math.round(active.reduce((s, e) => s + e.leaveBalance, 0)))]] as const).map(([label, value]) => <Card key={label}><p className="text-sm text-muted-foreground">{label}</p><b className="text-2xl" dir="ltr">{value}</b></Card>)}</div>
      {!!groups && !groups.length && <Card className="border-amber-300 bg-amber-50"><p className="text-sm text-amber-900">ابدأ بمجموعات الموظفين (الإدارات والأقسام)، ثم الموظفين.</p><button type="button" className="mt-2 text-sm font-medium text-primary hover:underline" onClick={() => onSelect("groups")}>مجموعات الموظفين</button></Card>}
      {missing && <Card className="border-amber-300 bg-amber-50"><p className="text-sm text-amber-900">حدد حسابات الرواتب والسلف والتأمينات لترحيل السندات.</p><button type="button" className="mt-2 text-sm font-medium text-primary hover:underline" onClick={() => onSelect("settings")}>إعدادات الموارد البشرية</button></Card>}
      {expiring.length > 0 && <Card className="border-red-300 bg-red-50"><p className="text-sm text-red-900">{expiring.length} موظف تنتهي هويته أو جوازه أو عقده خلال 30 يومًا: {expiring.slice(0, 5).map(e => e.name).join("، ")}</p><button type="button" className="mt-2 text-sm font-medium text-primary hover:underline" onClick={() => onSelect("hr-reports")}>تقارير الموظفين</button></Card>}
    </div>
  );
}

function Content({ id, onSelect }: { id: string; onSelect: (id: string) => void }) {
  switch (id) {
    case "employees": return <EmployeeList />;
    case "groups": return <HrGroups />;
    case "jobs": return <HrJobs />;
    case "settings": return <HrSettings />;
    case "advance": return <HrDocuments kind="plan" />;
    case "advance-balances": return <AdvanceBalances />;
    case "leave": return <HrDocuments kind="leave" />;
    case "reward": return <HrDocuments kind="reward" />;
    case "penalty": return <HrDocuments kind="penalty" />;
    case "termination": return <HrDocuments kind="termination" />;
    case "issue-payroll": return <IssuePayroll />;
    case "payroll": return <PayrollList />;
    case "eos": return <EndOfServiceCalculator />;
    case "opening": return <HrOpening />;
    case "browse": return <EmployeeList browse />;
    case "hr-reports": return <HrReports />;
    case "document-reports": return <HrDocumentReports />;
    default: return <Overview onSelect={onSelect} />;
  }
}

export default function HRModule() {
  const [activeId, setActiveId] = useState("overview");
  return (
    <ModuleShell title="الموارد البشرية" icon={Users} sections={menuSections} activeId={activeId} onSelect={setActiveId} homeId="overview" openSections={["staff"]}>
      <Content id={activeId} onSelect={setActiveId} />
    </ModuleShell>
  );
}

const Tab = ({ id }: { id: string }) => <div className="h-full overflow-auto p-5" dir="rtl"><Content id={id} onSelect={() => undefined} /></div>;
export const HREmployeesTab = () => <Tab id="employees" />;
export const HRDepartmentsTab = () => <Tab id="groups" />;
export const HRPositionsTab = () => <Tab id="jobs" />;
export const HRSettingsTab = () => <Tab id="settings" />;
export const HRAdvancesTab = () => <Tab id="advance" />;
export const HRAdvanceBalancesTab = () => <Tab id="advance-balances" />;
export const HRLeavesTab = () => <Tab id="leave" />;
export const HRRewardsTab = () => <Tab id="reward" />;
export const HRPenaltiesTab = () => <Tab id="penalty" />;
export const HRTerminationTab = () => <Tab id="termination" />;
export const HRPayrollTab = () => <Tab id="issue-payroll" />;
export const HRPayrollListTab = () => <Tab id="payroll" />;
export const HREndOfServiceTab = () => <Tab id="eos" />;
export const HROpeningTab = () => <Tab id="opening" />;
export const HRBrowseTab = () => <Tab id="browse" />;
export const HRReportsTab = () => <Tab id="hr-reports" />;
export const HRDocumentReportsTab = () => <Tab id="document-reports" />;
