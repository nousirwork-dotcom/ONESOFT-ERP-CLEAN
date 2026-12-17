import { menuSections } from "./ManufacturingMenu";
import { BomList, ProductionOrders } from "./Production";
import ModuleShell from "@/shared/components/ModuleShell";
import { useState } from "react";
import { useTabManager } from "@/core/contexts/TabManagerContext";
import {
  ChevronDown, ChevronRight, Factory, FileText, BarChart3,
   Plus, Search, CheckCircle, ArrowRight,
    DollarSign,  Package,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/core/ui/card";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { Label } from "@/core/ui/label";
import { Badge } from "@/core/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/core/ui/table";
import { toast } from "sonner";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from "recharts";

type MenuId = string;


// ─── Sidebar ──────────────────────────────────────────────────────────────────


// ─── Overview ─────────────────────────────────────────────────────────────────

function ManufacturingOverview({ onSelect }: { onSelect: (id: MenuId) => void }) {
  const stats = [
    { label: "أوامر نشطة",     value: "8",       color: "text-blue-500",    icon: Factory },
    { label: "مكتملة اليوم",   value: "3",       color: "text-emerald-500", icon: CheckCircle },
    { label: "تكلفة الإنتاج",  value: "45,200",  color: "text-amber-500",   icon: DollarSign },
    { label: "كفاءة الإنتاج",  value: "87%",     color: "text-purple-500",  icon: BarChart3 },
  ];
  const productionData = [
    { week: "الأسبوع 1", planned: 100, actual: 92 },
    { week: "الأسبوع 2", planned: 120, actual: 115 },
    { week: "الأسبوع 3", planned: 110, actual: 108 },
    { week: "الأسبوع 4", planned: 130, actual: 113 },
  ];
  const statusData = [
    { name: "قيد التنفيذ", value: 5, color: "#3b82f6" },
    { name: "مكتملة",      value: 12, color: "#10b981" },
    { name: "معلقة",       value: 3,  color: "#f59e0b" },
    { name: "ملغاة",       value: 1,  color: "#ef4444" },
  ];
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {stats.map(s => (
          <Card key={s.label} className="border-border/50">
            <CardContent className="p-4">
              <s.icon className={`w-5 h-5 ${s.color} mb-2`} />
              <p className={`text-2xl font-bold ${s.color}`}>{s.value}</p>
              <p className="text-xs text-muted-foreground mt-1">{s.label}</p>
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="border-border/50">
          <CardHeader className="pb-2"><CardTitle className="text-sm">الإنتاج المخطط مقابل الفعلي</CardTitle></CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={180}>
              <BarChart data={productionData}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="week" tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} />
                <YAxis tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} />
                <Tooltip contentStyle={{ backgroundColor: "var(--card)", border: "1px solid var(--border)", color: "var(--foreground)" }} />
                <Bar dataKey="planned" fill="var(--muted)"    name="المخطط"  radius={[4,4,0,0]} />
                <Bar dataKey="actual"  fill="var(--primary)"  name="الفعلي"  radius={[4,4,0,0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
        <Card className="border-border/50">
          <CardHeader className="pb-2"><CardTitle className="text-sm">حالة أوامر الإنتاج</CardTitle></CardHeader>
          <CardContent className="flex items-center gap-4">
            <PieChart width={140} height={140}>
              <Pie data={statusData} cx={65} cy={65} innerRadius={40} outerRadius={65} dataKey="value">
                {statusData.map((entry, i) => <Cell key={i} fill={entry.color} />)}
              </Pie>
            </PieChart>
            <div className="space-y-2">
              {statusData.map(s => (
                <div key={s.name} className="flex items-center gap-2 text-xs">
                  <div className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                  <span className="text-muted-foreground">{s.name}</span>
                  <span className="font-semibold mr-auto">{s.value}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3">
        {menuSections.map(group => (
          <Card key={group.id} className="border-border/50 hover:border-primary/30 transition-colors">
            <CardHeader className="pb-2">
              <CardTitle className="text-xs text-muted-foreground flex items-center gap-2">
                <group.icon className="w-3.5 h-3.5 text-primary" />
                {group.label}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 pt-0">
              {group.children.map(item => (
                <button key={item.id} onClick={() => onSelect(item.id)}
                  className="w-full flex items-center gap-1.5 px-2 py-1 rounded text-xs text-muted-foreground hover:text-foreground hover:bg-accent/30 transition-colors">
                  <ArrowRight className="w-2.5 h-2.5 shrink-0" />
                  {item.label}
                </button>
              ))}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

// ─── Coming Soon ───────────────────────────────────────────────────────────────

function ComingSoon({ title }: { title: string }) {
  return (
    <div className="flex flex-col items-center justify-center h-64 gap-3 text-muted-foreground">
      <Factory className="w-14 h-14 opacity-10" />
      <p className="text-lg font-bold text-foreground">{title}</p>
      <p className="text-sm">هذه الشاشة قيد التطوير</p>
      <Badge variant="outline" className="mt-1">قريباً</Badge>
    </div>
  );
}

// ─── Content Router ────────────────────────────────────────────────────────────

function ManufacturingContent({ activeId, onSelect }: { activeId: MenuId; onSelect: (id: MenuId) => void }) {
  switch (activeId) {
    case "overview":             return <ManufacturingOverview onSelect={onSelect} />;
    case "new-production-order": return <ProductionOrders startNew />;
    case "production-orders-list":return <ProductionOrders />;
    case "production-tracking":  return <ComingSoon title="متابعة الإنتاج" />;
    case "new-bom":              return <BomList />;
    case "bom-list":             return <BomList />;
    case "cost-calculation":     return <ComingSoon title="حساب التكلفة" />;
    case "cost-reports":         return <ComingSoon title="تقارير التكلفة" />;
    case "production-stages":    return <ComingSoon title="إدارة المراحل" />;
    case "workcenters":          return <ComingSoon title="مراكز العمل" />;
    case "production-report":    return <ComingSoon title="تقرير الإنتاج" />;
    case "efficiency-report":    return <ComingSoon title="تقرير الكفاءة" />;
    case "waste-report":         return <ComingSoon title="تقرير الهالك" />;
    default:                     return <ManufacturingOverview onSelect={onSelect} />;
  }
}

// ─── Root ──────────────────────────────────────────────────────────────────────

export default function ManufacturingModule() {
  const [activeId, setActiveId] = useState<MenuId>("overview");
  return (
    <ModuleShell title="التصنيع" icon={Factory} sections={menuSections} activeId={activeId} onSelect={setActiveId} homeId="overview" openSections={["production"]}>
      <ManufacturingContent activeId={activeId} onSelect={setActiveId} />
    </ModuleShell>
  );
}

// ─── Tab Sub-Pages ─────────────────────────────────────────────────────────────
function MfgSubPage({ activeId }: { activeId: string }) {
  return <div className="h-full overflow-auto p-5" dir="rtl"><ManufacturingContent activeId={activeId} onSelect={() => {}} /></div>;
}
export function MfgNewOrderTab()          { return <MfgSubPage activeId="new-production-order" />; }
export function MfgOrdersTab()            { return <MfgSubPage activeId="production-orders-list" />; }
export function MfgTrackingTab()          { return <MfgSubPage activeId="production-tracking" />; }
export function MfgNewBomTab()            { return <MfgSubPage activeId="new-bom" />; }
export function MfgBomTab()               { return <MfgSubPage activeId="bom-list" />; }
export function MfgCostTab()              { return <MfgSubPage activeId="cost-calculation" />; }
export function MfgCostReportsTab()       { return <MfgSubPage activeId="cost-reports" />; }
export function MfgStagesTab()            { return <MfgSubPage activeId="production-stages" />; }
export function MfgWorkcentersTab()       { return <MfgSubPage activeId="workcenters" />; }
export function MfgProductionReportTab()  { return <MfgSubPage activeId="production-report" />; }
export function MfgEfficiencyTab()        { return <MfgSubPage activeId="efficiency-report" />; }
export function MfgWasteTab()             { return <MfgSubPage activeId="waste-report" />; }
