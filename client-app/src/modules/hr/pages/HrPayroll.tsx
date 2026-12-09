import { useState } from "react";
import { Calculator, Eye, Printer, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { FormSection, FormWindow, ListTable } from "@/shared/components/FormWindow";
import { printOut } from "@/shared/lib/print/directPrint";
import { trpc, type RouterOutputs } from "@/shared/lib/trpc";
import { Badge, BranchSelect, Card, escape, Field, FIELD, money, Page, printReport, today } from "@/modules/assets/pages/parts";
import { DateBox, EmployeeSelect, HrGroupSelect } from "./HrFiles";

const failed = (e: { message: string }) => toast.error(e.message);
type Line = RouterOutputs["hr"]["duePayroll"][number];
const lastMonth = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() - 1, 1).toLocaleDateString("en-CA").slice(0, 7); };
const HEADS = ["الموظف", "الأيام", "الأساسي", "البدلات", "المكافآت", "الغياب", "الجزاءات", "التأمينات", "السلف", "الصافي"];
const row = (l: Pick<Line, "days" | "basic" | "allowances" | "rewards" | "absence" | "penalties" | "gosiEmployee" | "advance" | "net">) => [l.days, l.basic, l.allowances, l.rewards, l.absence, l.penalties, l.gosiEmployee, l.advance, l.net];
const sum = (lines: Line[], key: keyof Line) => lines.reduce((s, l) => s + Number(l[key] ?? 0), 0);
/** A row's figures; the first is days, unless the row holds sums. */
const Cells = ({ values, sums }: { values: number[]; sums?: boolean }) => <>{values.map((v, i) => <td key={i} className={`p-2 ${i === values.length - 1 ? "font-semibold" : ""}`} dir="ltr">{i || sums ? money(v) : v}</td>)}</>;

/** «إصدار سندات الرواتب»: the month's pay for everyone not paid yet. */
export function IssuePayroll() {
  const utils = trpc.useUtils(); const [month, setMonth] = useState(lastMonth()); const [group, setGroup] = useState<number | null>(null); const [branch, setBranch] = useState<number | null>(null); const [post, setPost] = useState(false);
  const valid = /^\d{4}-\d{2}$/.test(month);
  const { data, isFetching } = trpc.hr.duePayroll.useQuery({ month, groupId: group ?? undefined, warehouseId: branch ?? undefined }, { enabled: valid });
  const issue = trpc.hr.issuePayroll.useMutation({ onSuccess: async r => { toast.success(`صدر سند راتب لـ ${r.employees} موظف بصافي ${money(r.net)}${r.entryNumber ? `، القيد ${r.entryNumber}` : ""}`); await utils.hr.invalidate(); }, onError: failed });
  const lines = data ?? [];
  return (
    <Page>
      <h1 className="!text-xl font-bold">إصدار سندات الرواتب</h1>
      <p className="text-sm text-muted-foreground">يحسب راتب الشهر لكل موظف لم يصدر راتبه: الأيام إن عُيّن أو انتهت خدمته خلاله، وخصم الإجازة بدون راتب، والمكافآت والجزاءات المرحّلة للشهر، وحصة التأمينات، وقسط السلف.</p>
      <Card><div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="الشهر"><Input type="month" dir="ltr" value={month} onChange={e => setMonth(e.target.value)} /></Field>
        <Field label="المجموعة"><HrGroupSelect value={group} onChange={setGroup} /></Field><Field label="الفرع"><BranchSelect value={branch} onChange={setBranch} /></Field>
        <label className="flex h-9 items-center gap-2 text-sm"><input type="checkbox" checked={post} onChange={e => setPost(e.target.checked)} />ترحيل السند مباشرة</label>
      </div></Card>
      <ListTable heads={HEADS} empty={!lines.length && (isFetching ? "جاري الحساب..." : "لا يوجد موظفون مستحقون لراتب هذا الشهر")}>
        {lines.map(l => <tr key={l.employeeId} className="border-t"><td className="p-2"><b className="font-mono">{l.code}</b> {l.name}</td><Cells values={row(l)} /></tr>)}
        {lines.length > 0 && <tr className="border-t-2 bg-muted font-bold"><td className="p-2">الإجمالي ({lines.length})</td><td className="p-2" /><Cells sums values={(["basic", "allowances", "rewards", "absence", "penalties", "gosiEmployee", "advance", "net"] as const).map(k => sum(lines, k))} /></tr>}
      </ListTable>
      <div className="flex items-center justify-between"><p className="text-sm text-muted-foreground">حصة المنشأة في التأمينات <b dir="ltr">{money(sum(lines, "gosiEmployer"))}</b> تُقيَّد مصروفًا مع السند.</p><Button disabled={!lines.length || issue.isPending} onClick={() => issue.mutate({ month, groupId: group ?? undefined, warehouseId: branch ?? undefined, post, description: "" })}>{issue.isPending ? "جاري الإصدار..." : post ? "إصدار وترحيل" : "إصدار مسودة"}</Button></div>
    </Page>
  );
}

/** One payroll: its sheet, its payslips, posting. */
function PayrollWindow({ id, onClose }: { id: number; onClose: () => void }) {
  const utils = trpc.useUtils(); const { data: d } = trpc.hr.document.useQuery({ id }); const { data: org } = trpc.orgs.currentOrg.useQuery();
  const refresh = () => utils.hr.invalidate();
  const post = trpc.hr.post.useMutation({ onSuccess: async r => { toast.success(r.entryNumber ? `تم الترحيل، القيد ${r.entryNumber}` : "تم الترحيل"); await refresh(); }, onError: failed });
  const unpost = trpc.hr.unpost.useMutation({ onSuccess: async () => { toast.success("تم فك الترحيل"); await refresh(); }, onError: failed });
  if (!d) return null; const lines = d.lines; const company = String(org?.name ?? "");
  const sheet = () => printReport({ title: `مسير رواتب ${d.month}`, period: `${d.number}${d.posted ? "" : " (مسودة)"}`, company, heads: [...HEADS, "الآيبان"], rows: lines.map(l => [`${l.code} ${l.name}`, ...row(l), l.iban]), totals: ["الإجمالي", "", ...(["basic", "allowances", "rewards", "absence", "penalties", "gosiEmployee", "advance", "net"] as const).map(k => lines.reduce((s, l) => s + l[k], 0)), ""] });
  const slips = () => void printOut({ kind: "document", name: `قسائم رواتب ${d.month}`, html: `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>قسائم رواتب ${d.month}</title><style>@page{size:A4;margin:10mm}body{font:12px Tahoma,Arial,sans-serif;margin:0}.s{border:1px solid #999;border-radius:6px;padding:10px;margin-bottom:10px;break-inside:avoid}h2{font-size:15px;margin:0 0 6px}table{width:100%;border-collapse:collapse}td{padding:3px 6px;border-bottom:1px dotted #ccc}td.n{text-align:left;direction:ltr}.net td{font-weight:bold;border-top:2px solid #333}</style></head><body>${lines.map(l => `<div class="s"><h2>${escape(company)} - قسيمة راتب ${escape(d.month)}</h2><p>${escape(l.code)} ${escape(l.name)} - ${escape(l.group)} - أيام العمل ${l.days}</p><table>${([["الراتب الأساسي", l.basic], ["البدلات", l.allowances], ["المكافآت", l.rewards], [`خصم الغياب (${l.unpaidDays} يوم)`, -l.absence], ["الجزاءات", -l.penalties], ["التأمينات الاجتماعية", -l.gosiEmployee], ["قسط السلفة", -l.advance]] as Array<[string, number]>).filter(([, v]) => v).map(([k, v]) => `<tr><td>${k}</td><td class="n">${money(v)}</td></tr>`).join("")}<tr class="net"><td>صافي الراتب</td><td class="n">${money(l.net)}</td></tr></table>${l.iban ? `<p>الآيبان: <span dir="ltr">${escape(l.iban)}</span></p>` : ""}</div>`).join("")}</body></html>` });
  return (
    <FormWindow wide icon={Calculator} title={`سند راتب ${d.number}`} hint={`رواتب شهر ${d.month}${d.posted ? "، مرحّل" : "، مسودة"}`} saving={post.isPending || unpost.isPending} disabled={d.posted} submitLabel="ترحيل" onClose={onClose} onSubmit={() => post.mutate({ id })}
      footer={<><Button type="button" variant="outline" onClick={sheet}><Printer className="ml-1 h-4 w-4" />طباعة المسير</Button><Button type="button" variant="outline" onClick={slips}><Printer className="ml-1 h-4 w-4" />قسائم الرواتب</Button>{d.posted && <Button type="button" variant="outline" onClick={() => unpost.mutate({ id, reason: window.prompt("سبب فك الترحيل") ?? "" })}><Undo2 className="ml-1 h-4 w-4" />فك الترحيل</Button>}{d.entryNumber && <span className="text-sm text-muted-foreground">القيد: <b dir="ltr">{d.entryNumber}</b></span>}</>}>
      <ListTable heads={HEADS}>
        {lines.map(l => <tr key={l.employeeId} className="border-t"><td className="p-2"><b className="font-mono">{l.code}</b> {l.name}</td><Cells values={row(l)} /></tr>)}
        <tr className="border-t-2 bg-muted font-bold"><td className="p-2">الإجمالي ({lines.length})</td><td className="p-2" /><Cells sums values={(["basic", "allowances", "rewards", "absence", "penalties", "gosiEmployee", "advance", "net"] as const).map(k => lines.reduce((s, l) => s + l[k], 0))} /></tr>
      </ListTable>
    </FormWindow>
  );
}

/** «سند راتب»: the payrolls issued. */
export function PayrollList() {
  const utils = trpc.useUtils(); const { data, isLoading } = trpc.hr.documents.useQuery({ kind: "payroll" }); const [open, setOpen] = useState<number | null>(null);
  const remove = trpc.hr.removeDocument.useMutation({ onSuccess: () => { toast.success("تم حذف السند، وعادت أقساط السلف"); void utils.hr.invalidate(); }, onError: failed });
  return (
    <Page>
      {open && <PayrollWindow id={open} onClose={() => setOpen(null)} />}
      <h1 className="!text-xl font-bold">سندات الرواتب</h1>
      <ListTable heads={["الرقم", "الشهر", "التاريخ", "البيان", "الموظفون", "الصافي", "القيد", "الحالة", ""]} empty={!data?.length && (isLoading ? "جاري التحميل..." : "لم تصدر رواتب بعد. استخدم «إصدار سندات الرواتب».")}>
        {data?.map(d => <tr key={d.id} className="cursor-pointer border-t hover:bg-muted/40" onDoubleClick={() => setOpen(d.id)}><td className="p-2 font-mono">{d.number}</td><td className="p-2">{d.month}</td><td className="p-2">{d.date}</td><td className="p-2">{d.description}</td><td className="p-2">{d.employees}</td><td className="p-2 font-semibold" dir="ltr">{money(d.net)}</td><td className="p-2 font-mono">{d.entryNumber ?? ""}</td><td className="p-2"><Badge tone={d.posted ? "ok" : "draft"}>{d.posted ? "مرحّل" : "مسودة"}</Badge></td>
          <td className="p-2"><div className="flex gap-1"><Button size="icon" variant="ghost" aria-label={`فتح ${d.number}`} onClick={() => setOpen(d.id)}><Eye className="h-4 w-4" /></Button>{!d.posted && <Button size="icon" variant="ghost" className="text-destructive" aria-label={`حذف ${d.number}`} onClick={() => { if (window.confirm(`حذف ${d.number}؟`)) remove.mutate({ id: d.id }); }}><Trash2 className="h-4 w-4" /></Button>}</div></td></tr>)}
      </ListTable>
    </Page>
  );
}

/** «حساب مستحقات نهاية الخدمة»: what an employee would get on a day, for each reason. */
export function EndOfServiceCalculator() {
  const [employee, setEmployee] = useState<number | null>(null); const [date, setDate] = useState(today());
  const reasons = ["employer", "contract_end", "resignation", "article80"] as const; const names = { employer: "إنهاء من صاحب العمل", contract_end: "انتهاء العقد", resignation: "استقالة", article80: "فصل وفق المادة 80" };
  const quotes = reasons.map(reason => ({ reason, q: trpc.hr.endOfService.useQuery({ employeeId: employee!, date, reason }, { enabled: !!employee && /^\d{4}-\d{2}-\d{2}$/.test(date), retry: false }) }));
  const first = quotes[0].q.data;
  return (
    <Page>
      <h1 className="!text-xl font-bold">حساب مستحقات نهاية الخدمة</h1>
      <p className="text-sm text-muted-foreground">وفق المادتين 84 و85 من نظام العمل السعودي: نصف أجر شهر عن كل سنة من الخمس الأولى، وأجر شهر عن كل سنة بعدها، على آخر أجر شامل للبدلات. للاعتماد استخدم «سند إنهاء خدمة».</p>
      <Card><div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><Field label="الموظف"><EmployeeSelect value={employee} onChange={setEmployee} /></Field><DateBox label="في تاريخ" value={date} onChange={setDate} /></div></Card>
      {quotes[0].q.error && <p role="alert" className="text-sm text-destructive">{quotes[0].q.error.message}</p>}
      {first && <>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{([["مدة الخدمة", `${first.years} سنة`], ["الأجر الشهري", money(first.wage)], ["رصيد الإجازات", `${first.leaveDays} يوم (${money(first.leaveDays * first.dayWage)})`], ["سلف لم تُسدد", money(first.advances)]] as const).map(([label, value]) => <Card key={label} className="!p-3"><p className="text-xs text-muted-foreground">{label}</p><b className="text-lg">{value}</b></Card>)}</div>
        <ListTable heads={["سبب إنهاء الخدمة", "المكافأة الكاملة", "النسبة المستحقة", "المكافأة المستحقة"]}>
          {quotes.map(({ reason, q }) => q.data && <tr key={reason} className="border-t"><td className="p-2 font-semibold">{names[reason]}</td><td className="p-2" dir="ltr">{money(q.data.full)}</td><td className="p-2">{q.data.part === 1 ? "كاملة" : q.data.part === 0 ? "لا شيء" : q.data.part > 0.6 ? "الثلثان" : "الثلث"}</td><td className="p-2 font-bold" dir="ltr">{money(q.data.amount)}</td></tr>)}
        </ListTable>
      </>}
    </Page>
  );
}

/** «تقارير الموظفين» and «تقارير سندات الموظفين». */
export function HrReports() {
  const { data: staff } = trpc.hr.employees.useQuery({}); const { data: org } = trpc.orgs.currentOrg.useQuery(); const company = String(org?.name ?? "");
  const [report, setReport] = useState<"register" | "expiry" | "leave" | "payroll">("register"); const [within, setWithin] = useState(60); const [month, setMonth] = useState(lastMonth());
  const { data: payrolls } = trpc.hr.documents.useQuery({ kind: "payroll" }, { enabled: report === "payroll" });
  const payroll = payrolls?.filter(p => p.month === month) ?? [];
  const docs = trpc.useQueries(t => payroll.map(p => t.hr.document({ id: p.id })));
  const payLines = docs.flatMap(d => d.data?.lines ?? []);
  const active = (staff ?? []).filter(e => e.status === "active"); const limit = new Date(Date.now() + within * 86_400_000).toLocaleDateString("en-CA");
  const expiring = active.flatMap(e => [["الهوية / الإقامة", e.idExpiry], ["الجواز", e.passportExpiry], ["العقد", e.contractEnd]].filter(([, day]) => day && day <= limit).map(([what, day]) => ({ e, what: String(what), day: String(day) }))).sort((a, b) => a.day.localeCompare(b.day));
  const groups = [...new Set(active.map(e => e.groupName))];
  const print = () => {
    if (report === "register") printReport({ title: "سجل الموظفين حسب المجموعة", period: `في ${today()}`, company, heads: ["الموظف", "الوظيفة", "الجنسية", "التعيين", "الخدمة (سنة)", "الأساسي", "البدلات", "الإجمالي"], rows: groups.flatMap(g => { const list = active.filter(e => e.groupName === g); return [[`▪ ${g} (${list.length})`, "", "", "", "", list.reduce((s, e) => s + e.basic, 0), list.reduce((s, e) => s + e.wage - e.basic, 0), list.reduce((s, e) => s + e.wage, 0)], ...list.map(e => [`   ${e.code} ${e.name}`, e.job, e.nationality, e.hireDate, String(e.serviceYears), e.basic, e.wage - e.basic, e.wage])]; }), totals: ["الإجمالي", "", "", "", "", active.reduce((s, e) => s + e.basic, 0), active.reduce((s, e) => s + e.wage - e.basic, 0), active.reduce((s, e) => s + e.wage, 0)] });
    else if (report === "expiry") printReport({ title: "الوثائق والعقود التي تنتهي قريبًا", period: `حتى ${limit}`, company, heads: ["الموظف", "الوثيقة", "تاريخ الانتهاء"], rows: expiring.map(x => [`${x.e.code} ${x.e.name}`, x.what, x.day]) });
    else if (report === "leave") printReport({ title: "أرصدة الإجازات والسلف", period: `في ${today()}`, company, heads: ["الموظف", "المجموعة", "أيام الإجازة السنوية", "رصيد الإجازات", "قيمته", "رصيد السلف"], rows: active.map(e => [`${e.code} ${e.name}`, e.groupName, String(e.annualLeaveDays), String(e.leaveBalance), e.leaveBalance * e.wage / 30, e.advanceBalance]), totals: ["الإجمالي", "", "", String(Math.round(active.reduce((s, e) => s + e.leaveBalance, 0))), active.reduce((s, e) => s + e.leaveBalance * e.wage / 30, 0), active.reduce((s, e) => s + e.advanceBalance, 0)] });
    else printReport({ title: `تقرير رواتب ${month}`, period: payroll.map(p => p.number).join("، "), company, heads: HEADS, rows: payLines.map(l => [`${l.code} ${l.name}`, ...row(l)]), totals: ["الإجمالي", "", ...(["basic", "allowances", "rewards", "absence", "penalties", "gosiEmployee", "advance", "net"] as const).map(k => payLines.reduce((s, l) => s + l[k], 0))] });
  };
  const TABS = { register: "سجل الموظفين", expiry: "الوثائق المنتهية", leave: "أرصدة الإجازات والسلف", payroll: "تقرير الرواتب" } as const;
  return (
    <Page>
      <div className="flex items-center justify-between"><h1 className="!text-xl font-bold">تقارير الموظفين</h1><Button variant="outline" onClick={print}><Printer className="ml-1 h-4 w-4" />طباعة</Button></div>
      <div role="tablist" className="flex flex-wrap gap-1">{(Object.keys(TABS) as Array<keyof typeof TABS>).map(k => <Button key={k} role="tab" aria-selected={report === k} size="sm" variant={report === k ? "default" : "outline"} onClick={() => setReport(k)}>{TABS[k]}</Button>)}</div>
      {report === "expiry" && <Card className="!p-3"><Field label="خلال (يوم)"><Input type="number" min={1} max={730} dir="ltr" className="max-w-32" value={within} onChange={e => setWithin(Number(e.target.value) || 1)} /></Field></Card>}
      {report === "payroll" && <Card className="!p-3"><Field label="الشهر"><Input type="month" dir="ltr" className="max-w-48" value={month} onChange={e => setMonth(e.target.value)} /></Field></Card>}
      {report === "register" && <ListTable heads={["الموظف", "الوظيفة", "الجنسية", "التعيين", "الخدمة", "الأساسي", "الإجمالي"]} empty={!active.length && "لا يوجد موظفون"}>
        {groups.map(g => { const list = active.filter(e => e.groupName === g); return [<tr key={`g${g}`} className="border-t bg-muted/50 font-bold"><td className="p-2" colSpan={5}>{g} ({list.length})</td><td className="p-2" dir="ltr">{money(list.reduce((s, e) => s + e.basic, 0))}</td><td className="p-2" dir="ltr">{money(list.reduce((s, e) => s + e.wage, 0))}</td></tr>, ...list.map(e => <tr key={e.id} className="border-t"><td className="p-2 pr-6"><b className="font-mono">{e.code}</b> {e.name}</td><td className="p-2">{e.job}</td><td className="p-2">{e.nationality}</td><td className="p-2">{e.hireDate}</td><td className="p-2">{e.serviceYears} سنة</td><td className="p-2" dir="ltr">{money(e.basic)}</td><td className="p-2" dir="ltr">{money(e.wage)}</td></tr>)]; })}
      </ListTable>}
      {report === "expiry" && <ListTable heads={["الموظف", "الوثيقة", "تاريخ الانتهاء", ""]} empty={!expiring.length && "لا توجد وثائق تنتهي في هذه المدة"}>{expiring.map(x => <tr key={`${x.e.id}${x.what}`} className="border-t"><td className="p-2"><b className="font-mono">{x.e.code}</b> {x.e.name}</td><td className="p-2">{x.what}</td><td className="p-2">{x.day}</td><td className="p-2">{x.day < today() ? <Badge tone="off">منتهية</Badge> : <Badge tone="draft">قريبًا</Badge>}</td></tr>)}</ListTable>}
      {report === "leave" && <ListTable heads={["الموظف", "المجموعة", "أيام سنوية", "رصيد الإجازات", "قيمته", "رصيد السلف"]} empty={!active.length && "لا يوجد موظفون"}>{active.map(e => <tr key={e.id} className="border-t"><td className="p-2"><b className="font-mono">{e.code}</b> {e.name}</td><td className="p-2">{e.groupName}</td><td className="p-2">{e.annualLeaveDays}</td><td className="p-2" dir="ltr">{e.leaveBalance}</td><td className="p-2" dir="ltr">{money(e.leaveBalance * e.wage / 30)}</td><td className="p-2" dir="ltr">{money(e.advanceBalance)}</td></tr>)}</ListTable>}
      {report === "payroll" && <ListTable heads={HEADS} empty={!payLines.length && "لا توجد رواتب صادرة لهذا الشهر"}>{payLines.map(l => <tr key={`${l.employeeId}`} className="border-t"><td className="p-2"><b className="font-mono">{l.code}</b> {l.name}</td><Cells values={row(l)} /></tr>)}</ListTable>}
    </Page>
  );
}

/** «تقارير سندات الموظفين». */
export function HrDocumentReports() {
  const [from, setFrom] = useState(`${new Date().getFullYear()}-01-01`); const [to, setTo] = useState(today()); const [kind, setKind] = useState(""); const [employee, setEmployee] = useState<number | null>(null);
  const { data } = trpc.hr.documents.useQuery({ kind: (kind || undefined) as "advance" | undefined, from, to, employeeId: employee ?? undefined }); const { data: org } = trpc.orgs.currentOrg.useQuery();
  const list = data ?? []; const KINDS = { advance: "سند سلفة", plan: "سند خصائص سلفة", reward: "سند مكافأة", penalty: "سند جزاء", leave: "سند إجازة", payroll: "سند راتب", termination: "سند إنهاء خدمة" };
  const print = () => printReport({ title: "تقرير سندات الموظفين", period: `من ${from} إلى ${to}`, company: String(org?.name ?? ""), heads: ["الرقم", "النوع", "التاريخ", "الموظف", "الشهر / المدة", "المبلغ", "القيد", "الحالة"], rows: list.map(d => [d.number, d.kindName, d.date, d.employee || `${d.employees} موظف`, d.kind === "leave" ? `${d.days} يوم` : d.month ?? "", d.kind === "payroll" ? d.net : d.amount, d.entryNumber ?? "", d.posted ? "مرحّل" : "مسودة"]) });
  return (
    <Page>
      <div className="flex items-center justify-between"><h1 className="!text-xl font-bold">تقارير سندات الموظفين</h1><Button variant="outline" disabled={!list.length} onClick={print}><Printer className="ml-1 h-4 w-4" />طباعة</Button></div>
      <Card><div className="flex flex-wrap items-end gap-3"><DateBox label="من تاريخ" value={from} onChange={setFrom} /><DateBox label="إلى تاريخ" value={to} onChange={setTo} />
        <div className="w-48"><Field label="نوع السند"><select aria-label="نوع السند" className={FIELD} value={kind} onChange={e => setKind(e.target.value)}><option value="">الكل</option>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field></div>
        <div className="w-64"><Field label="الموظف"><EmployeeSelect value={employee} onChange={setEmployee} onlyActive={false} /></Field></div></div></Card>
      <ListTable heads={["الرقم", "النوع", "التاريخ", "الموظف", "الشهر / المدة", "المبلغ", "القيد", "الحالة"]} empty={!list.length && "لا توجد سندات في الفترة"}>
        {list.map(d => <tr key={d.id} className="border-t"><td className="p-2 font-mono">{d.number}</td><td className="p-2">{d.kindName}</td><td className="p-2">{d.date}</td><td className="p-2">{d.employee || `${d.employees} موظف`}</td><td className="p-2">{d.kind === "leave" ? `${d.days} يوم` : d.month ?? ""}</td><td className="p-2" dir="ltr">{money(d.kind === "payroll" ? d.net : d.amount)}</td><td className="p-2 font-mono">{d.entryNumber ?? ""}</td><td className="p-2"><Badge tone={d.posted ? "ok" : "draft"}>{d.posted ? "مرحّل" : "مسودة"}</Badge></td></tr>)}
      </ListTable>
    </Page>
  );
}
