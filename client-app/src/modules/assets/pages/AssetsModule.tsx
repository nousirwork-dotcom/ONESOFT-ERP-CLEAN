import { useState } from "react";
import { BarChart3, Building2, ClipboardList, Eye, FileMinus, FilePen, FileText, FolderTree, Landmark, TrendingDown } from "lucide-react";
import ModuleShell from "@/shared/components/ModuleShell";
import { trpc } from "@/shared/lib/trpc";
import { AssetDocumentReports, AssetDocuments, AssetOpening, IssueDepreciation } from "./AssetDocuments";
import { AssetGroups, AssetList } from "./AssetFiles";
import { AssetReports } from "./AssetReports";
import { Card, endOfLastMonth, money } from "./parts";

/** Fixed assets, in the order of the owner's accounting program: files, documents, depreciation, balances, browsing, reports last. */
export const menuSections = [
  { id: "files", label: "الأصول الثابتة", icon: Building2, children: [
    { id: "asset-files", label: "ملف الأصول الثابتة", icon: Building2, path: "/assets/list" },
    { id: "asset-groups", label: "مجموعات الأصول الثابتة", icon: FolderTree, path: "/assets/categories" },
  ] },
  { id: "documents", label: "المستندات", icon: FileText, children: [
    { id: "properties", label: "مستند خصائص أصل ثابت", icon: FilePen, path: "/assets/properties" },
    { id: "disposal", label: "مستند تخلص من أصل ثابت", icon: FileMinus, path: "/assets/disposal" },
  ] },
  { id: "depreciation", label: "الإهلاك", icon: TrendingDown, children: [
    { id: "issue-depreciation", label: "إصدار مستندات الإهلاك", icon: TrendingDown, path: "/assets/depreciation" },
    { id: "depreciation-doc", label: "مستند إهلاك أصول ثابتة", icon: FileText, path: "/assets/depreciation-doc" },
  ] },
  { id: "balances", label: "الأرصدة", icon: Landmark, children: [
    { id: "opening", label: "الأرصدة الافتتاحية", icon: Landmark, path: "/assets/opening" },
  ] },
  { id: "browse-group", label: "الاستعراض", icon: Eye, children: [
    { id: "browse", label: "استعراض ملفات الأصول الثابتة", icon: Eye, path: "/assets/browse" },
  ] },
  { id: "reports", label: "التقارير", icon: BarChart3, children: [
    { id: "asset-reports", label: "تقارير الأصول الثابتة", icon: BarChart3, path: "/assets/reports" },
    { id: "document-reports", label: "تقارير مستندات الأصول الثابتة", icon: ClipboardList, path: "/assets/document-reports" },
  ] },
];

/** The module's front page: where the assets stand, and what is due. */
function Overview({ onSelect }: { onSelect: (id: string) => void }) {
  const { data: assets } = trpc.fixedAssets.list.useQuery({}); const { data: groups } = trpc.fixedAssets.groups.useQuery();
  const { data: due } = trpc.fixedAssets.dueDepreciation.useQuery({ to: endOfLastMonth() });
  const live = (assets ?? []).filter(a => !a.disposedOn); const sum = (pick: (a: (typeof live)[number]) => number) => live.reduce((s, a) => s + pick(a), 0);
  const incomplete = (groups ?? []).filter(g => !g.assetAccountId || !g.accumulatedAccountId || !g.expenseAccountId || !g.resultAccountId);
  return (
    <div className="mx-auto max-w-6xl space-y-4" dir="rtl">
      <h1 className="!text-xl font-bold">الأصول الثابتة</h1>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{([["الأصول القائمة", String(live.length)], ["التكلفة", money(sum(a => a.cost))], ["مجمع الإهلاك", money(sum(a => a.accumulated))], ["القيمة الدفترية", money(sum(a => a.bookValue))]] as const).map(([label, value]) => <Card key={label}><p className="text-sm text-muted-foreground">{label}</p><b className="text-2xl" dir="ltr">{value}</b></Card>)}</div>
      {!!groups && !groups.length && <Card className="border-amber-300 bg-amber-50"><p className="text-sm text-amber-900">ابدأ بإنشاء مجموعات الأصول وربطها بحساباتها، ثم أضف الأصول.</p><button type="button" className="mt-2 text-sm font-medium text-primary hover:underline" onClick={() => onSelect("asset-groups")}>مجموعات الأصول الثابتة</button></Card>}
      {incomplete.length > 0 && <Card className="border-amber-300 bg-amber-50"><p className="text-sm text-amber-900">مجموعات ينقصها حسابات، فلن تُرحَّل مستنداتها: {incomplete.map(g => g.name).join("، ")}</p><button type="button" className="mt-2 text-sm font-medium text-primary hover:underline" onClick={() => onSelect("asset-groups")}>إكمال الحسابات</button></Card>}
      {(() => { const soon = new Date(Date.now() + 30 * 86_400_000).toLocaleDateString("en-CA"); const ending = live.flatMap(a => [["الضمان", a.warrantyDate], ["التأمين", a.insuranceExpiry]].filter(([, d]) => d && d <= soon).map(([what, d]) => `${a.code} ${a.name}: ${what} ${d}`)); return ending.length > 0 && <Card className="border-red-300 bg-red-50"><p className="text-sm font-medium text-red-900">ضمان أو تأمين ينتهي خلال 30 يومًا</p><ul className="mt-1 list-disc pr-5 text-sm text-red-900">{ending.slice(0, 8).map(x => <li key={x}>{x}</li>)}</ul></Card>; })()}
      {!!due?.length && <Card className="border-sky-300 bg-sky-50"><p className="text-sm text-sky-900">إهلاك مستحق حتى {endOfLastMonth()} على {due.length} أصل بمبلغ <b dir="ltr">{money(due.reduce((s, d) => s + d.amount, 0))}</b></p><button type="button" className="mt-2 text-sm font-medium text-primary hover:underline" onClick={() => onSelect("issue-depreciation")}>إصدار مستندات الإهلاك</button></Card>}
    </div>
  );
}

function Content({ id, onSelect }: { id: string; onSelect: (id: string) => void }) {
  switch (id) {
    case "asset-files": return <AssetList />;
    case "asset-groups": return <AssetGroups />;
    case "properties": return <AssetDocuments kind="properties" />;
    case "disposal": return <AssetDocuments kind="disposal" />;
    case "issue-depreciation": return <IssueDepreciation />;
    case "depreciation-doc": return <AssetDocuments kind="depreciation" />;
    case "opening": return <AssetOpening />;
    case "browse": return <AssetList browse />;
    case "asset-reports": return <AssetReports />;
    case "document-reports": return <AssetDocumentReports />;
    default: return <Overview onSelect={onSelect} />;
  }
}

export default function AssetsModule() {
  const [activeId, setActiveId] = useState("overview");
  return (
    <ModuleShell title="الأصول الثابتة" icon={Building2} sections={menuSections} activeId={activeId} onSelect={setActiveId} homeId="overview" openSections={["files"]}>
      <Content id={activeId} onSelect={setActiveId} />
    </ModuleShell>
  );
}

const Tab = ({ id }: { id: string }) => <div className="h-full overflow-auto p-5" dir="rtl"><Content id={id} onSelect={() => undefined} /></div>;
export const AssetsListTab = () => <Tab id="asset-files" />;
export const AssetsCategoriesTab = () => <Tab id="asset-groups" />;
export const AssetsPropertiesTab = () => <Tab id="properties" />;
export const AssetsDisposalTab = () => <Tab id="disposal" />;
export const AssetsDepreciationTab = () => <Tab id="issue-depreciation" />;
export const AssetsDepreciationDocTab = () => <Tab id="depreciation-doc" />;
export const AssetsOpeningTab = () => <Tab id="opening" />;
export const AssetsBrowseTab = () => <Tab id="browse" />;
export const AssetsReportsTab = () => <Tab id="asset-reports" />;
export const AssetsDocumentReportsTab = () => <Tab id="document-reports" />;
