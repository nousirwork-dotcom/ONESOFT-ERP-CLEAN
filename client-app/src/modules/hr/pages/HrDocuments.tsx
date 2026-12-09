import { useState } from "react";
import { CheckCircle2, FileText, Pencil, Plus, Printer, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { FormSection, FormWindow, ListTable, type FormRecords } from "@/shared/components/FormWindow";
import { PeriodPresets } from "@/shared/components/PeriodPresets";
import { trpc } from "@/shared/lib/trpc";
import { AccountSelect, Badge, Card, Field, FIELD, money, Page, printReport, today } from "@/modules/assets/pages/parts";
import { DateBox, EmployeeSelect, KIND_NAMES, LEAVES } from "./HrFiles";
import { PlanWindow, type PlanDraft } from "./HrPlan";

const failed = (e: { message: string }) => toast.error(e.message);
type DocKind = "advance" | "plan" | "reward" | "penalty" | "leave" | "termination";
type Leave = keyof typeof LEAVES;
type Reason = "employer" | "contract_end" | "resignation" | "article80";
const REASONS: Record<Reason, string> = { employer: "إنهاء من صاحب العمل", contract_end: "انتهاء العقد", resignation: "استقالة", article80: "فصل وفق المادة 80" };
type Draft = { id?: number; journalId?: number | null; kind: DocKind; date: string; employeeId: number | null; month: string | null; amount: number; installment: number; leaveType: Leave | null; fromDate: string | null; toDate: string | null; counterAccountId: number | null; reason: Reason | null; description: string; opening: boolean; posted?: boolean; number?: string; entryNumber?: string | null };
const HINTS: Record<DocKind, string> = {
  plan: "السلفة أو العهدة تُصرف بسند صرف أو قيد على حساب الموظف، وهذا السند يجدول خصمها من الرواتب: أشهر متساوية أو مبلغ لكل شهر، ويمكن إعادة جدولته.",
  advance: "تُصرف السلفة من الحساب الذي تختاره، وتُخصم أقساطها من الرواتب بدءًا من شهرها حتى تنتهي.",
  reward: "تُضاف المكافأة إلى راتب الشهر الذي تحدده.",
  penalty: "يُخصم الجزاء من راتب الشهر الذي تحدده، ويُقيَّد على حساب الجزاءات.",
  leave: "الإجازة السنوية تُخصم من رصيد الموظف، والإجازة بدون راتب تُخصم أيامها من راتب شهرها.",
  termination: "يحسب مكافأة نهاية الخدمة وفق نظام العمل السعودي، ويُنهي خدمة الموظف عند الترحيل.",
};
const thisMonth = () => today().slice(0, 7);

function DocumentWindow({ start, records, onNew, onClose }: { start: Draft; records?: FormRecords; onNew?: () => void; onClose: () => void }) {
  const utils = trpc.useUtils(); const [doc, setDoc] = useState(start); const set = (values: Partial<Draft>) => setDoc(now => ({ ...now, ...values })); const locked = !!doc.posted;
  const save = trpc.hr.saveDocument.useMutation({ onError: failed }); const post = trpc.hr.post.useMutation({ onError: failed }); const unpost = trpc.hr.unpost.useMutation({ onError: failed });
  const { data: staff } = trpc.hr.employees.useQuery({}); const employee = staff?.find(e => e.id === doc.employeeId);
  const { data: eos } = trpc.hr.endOfService.useQuery({ employeeId: doc.employeeId!, date: doc.date, reason: doc.reason ?? "employer" }, { enabled: doc.kind === "termination" && !!doc.employeeId && /^\d{4}-\d{2}-\d{2}$/.test(doc.date) });
  const store = async () => { if (!doc.employeeId) throw toast.error("اختر الموظف"); const { posted: _p, number: _n, entryNumber: _e, ...input } = doc; const r = await save.mutateAsync({ ...input, employeeId: doc.employeeId }); set({ id: r.id }); await utils.hr.invalidate(); return r.id; };
  const busy = save.isPending || post.isPending || unpost.isPending;
  const { data: books } = trpc.documentJournals.list.useQuery({ docTypes: [`hr_${doc.kind}`] }, { enabled: doc.kind !== "advance" });
  const days = doc.fromDate && doc.toDate && doc.toDate >= doc.fromDate ? Math.round((Date.parse(doc.toDate) - Date.parse(doc.fromDate)) / 86_400_000) + 1 : 0;
  return (
    <FormWindow records={records ? { ...records, current: doc.id ?? null } : undefined} onNew={onNew} icon={FileText} title={`${KIND_NAMES[doc.kind]}${doc.number ? ` ${doc.number}` : ""}`} hint={HINTS[doc.kind]} saving={busy} disabled={locked} submitLabel="حفظ مسودة" onClose={onClose} onSubmit={() => void store().then(() => toast.success("تم حفظ السند")).catch(() => undefined)}
      footer={<>
        {!locked && <Button type="button" variant="secondary" disabled={busy || !doc.employeeId} onClick={() => void store().then(id => post.mutateAsync({ id })).then(r => { toast.success(r.entryNumber ? `تم الترحيل، القيد ${r.entryNumber}` : "تم الترحيل"); return utils.hr.invalidate(); }).then(onClose).catch(() => undefined)}><CheckCircle2 className="ml-1 h-4 w-4" />حفظ وترحيل</Button>}
        {locked && doc.id && <Button type="button" variant="outline" disabled={busy} onClick={() => { const reason = window.prompt("سبب فك الترحيل") ?? ""; void unpost.mutateAsync({ id: doc.id!, reason }).then(() => { toast.success("تم فك الترحيل"); set({ posted: false, entryNumber: null }); return utils.hr.invalidate(); }).catch(() => undefined); }}><Undo2 className="ml-1 h-4 w-4" />فك الترحيل</Button>}
        {doc.entryNumber && <span className="text-sm text-muted-foreground">القيد: <b dir="ltr">{doc.entryNumber}</b></span>}
      </>}>
      {locked && <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">السند مرحّل. لتعديله فك الترحيل أولًا.</p>}
      <FormSection title="بيانات السند">
        {doc.kind !== "advance" && <Field label="الدفتر"><select aria-label="الدفتر" className={FIELD} disabled={locked || !!doc.id} value={doc.journalId ?? ""} onChange={e => set({ journalId: Number(e.target.value) || null })}><option value="">الدفتر الافتراضي{books?.[0] ? ` (${books[0].name})` : ""}</option>{books?.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>}
        <Field label="الموظف"><EmployeeSelect value={doc.employeeId} onChange={employeeId => set({ employeeId })} disabled={locked} /></Field>
        <DateBox label={doc.kind === "termination" ? "تاريخ إنهاء الخدمة" : "التاريخ"} value={doc.date} onChange={date => set({ date })} disabled={locked} />
        {(doc.kind === "advance" || doc.kind === "reward" || doc.kind === "penalty") && <>
          <Field label={doc.kind === "advance" ? "مبلغ السلفة" : "المبلغ"}><Input type="number" min={0} step="0.01" dir="ltr" disabled={locked} value={doc.amount || ""} onChange={e => set({ amount: Number(e.target.value) })} /></Field>
          <Field label={doc.kind === "advance" ? "أول شهر للخصم" : "شهر الراتب"}><Input type="month" dir="ltr" disabled={locked} value={doc.month ?? ""} onChange={e => set({ month: e.target.value || null })} /></Field>
        </>}
        {doc.kind === "advance" && <>
          <Field label="القسط الشهري" hint={doc.installment > 0 ? `${Math.ceil(doc.amount / doc.installment)} قسط` : "فارغ: تُخصم كاملة من أول راتب"}><Input type="number" min={0} step="0.01" dir="ltr" disabled={locked} value={doc.installment || ""} onChange={e => set({ installment: Number(e.target.value) })} /></Field>
          {doc.opening ? <Field label="سلفة افتتاحية"><span className="text-sm text-muted-foreground">رصيد قبل البرنامج، بلا قيد صرف.</span></Field> : <Field label="صُرفت من حساب"><AccountSelect label="صُرفت من حساب" value={doc.counterAccountId} onChange={counterAccountId => set({ counterAccountId })} /></Field>}
        </>}
        {doc.kind === "leave" && <>
          <Field label="نوع الإجازة"><select aria-label="نوع الإجازة" className={FIELD} disabled={locked} value={doc.leaveType ?? ""} onChange={e => set({ leaveType: (e.target.value || null) as Leave | null })}><option value="">اختر</option>{(Object.keys(LEAVES) as Leave[]).map(k => <option key={k} value={k}>{LEAVES[k]}</option>)}</select></Field>
          <Field label="المدة"><b className="h-9 leading-9">{days ? `${days} يوم` : "-"}{employee && doc.leaveType === "annual" ? `، الرصيد ${employee.leaveBalance} يوم` : ""}</b></Field>
          <DateBox label="من تاريخ" value={doc.fromDate ?? ""} onChange={fromDate => set({ fromDate })} disabled={locked} /><DateBox label="إلى تاريخ" value={doc.toDate ?? ""} onChange={toDate => set({ toDate })} disabled={locked} />
        </>}
        {doc.kind === "termination" && <Field label="سبب إنهاء الخدمة"><select aria-label="سبب إنهاء الخدمة" className={FIELD} disabled={locked} value={doc.reason ?? ""} onChange={e => set({ reason: (e.target.value || null) as Reason | null })}><option value="">اختر</option>{(Object.keys(REASONS) as Reason[]).map(k => <option key={k} value={k}>{REASONS[k]}</option>)}</select></Field>}
        <Field label="البيان" wide><Input maxLength={500} disabled={locked} value={doc.description} onChange={e => set({ description: e.target.value })} /></Field>
      </FormSection>
      {doc.kind === "termination" && eos && doc.reason && <FormSection title="مكافأة نهاية الخدمة" hint="نصف شهر عن كل سنة من الخمس الأولى، وشهر عن كل سنة بعدها. الاستقالة: ثلث بين سنتين وخمس، وثلثان بين خمس وعشر، وكاملة بعد عشر.">
        <Field label="مدة الخدمة"><b>{eos.years} سنة</b></Field><Field label="الأجر الشهري"><b dir="ltr">{money(eos.wage)}</b></Field>
        <Field label="المكافأة الكاملة"><b dir="ltr">{money(eos.full)}</b></Field><Field label="المستحق"><b dir="ltr" className="text-lg text-primary">{money(eos.amount)}</b></Field>
        <Field label="رصيد الإجازات" hint={`بقيمة تقريبية ${money(eos.leaveDays * eos.dayWage)} تُصرف في آخر راتب`}><b>{eos.leaveDays} يوم</b></Field><Field label="سلف لم تُسدد"><b dir="ltr" className={eos.advances ? "text-red-700" : ""}>{money(eos.advances)}</b></Field>
      </FormSection>}
    </FormWindow>
  );
}

/** A kind of HR document: its list, and a new one. */
export function HrDocuments({ kind }: { kind: DocKind }) {
  const utils = trpc.useUtils(); const [from, setFrom] = useState(`${new Date().getFullYear()}-01-01`); const [to, setTo] = useState(`${new Date().getFullYear()}-12-31`);
  const { data, isLoading } = trpc.hr.documents.useQuery({ kind, from, to }); const [open, setOpen] = useState<Draft | null>(null); const [plan, setPlan] = useState<PlanDraft | null>(null);
  const remove = trpc.hr.removeDocument.useMutation({ onSuccess: () => { toast.success("تم حذف السند"); void utils.hr.invalidate(); }, onError: failed });
  const load = async (id: number) => { const d = await utils.hr.document.fetch({ id }); if (d.kind === "plan") return setPlan({ id: d.id, date: d.date, employeeId: d.employeeId, month: d.month, amount: d.amount, installment: d.installment, description: d.description, journalId: d.journalId, accountId: d.accountId, replacesId: d.replacesId, schedule: d.schedule, posted: d.posted, number: d.number }); setOpen({ id: d.id, kind: d.kind as DocKind, date: d.date, employeeId: d.employeeId, month: d.month, amount: d.amount, installment: d.installment, leaveType: d.leaveType as Leave | null, fromDate: d.fromDate, toDate: d.toDate, counterAccountId: d.counterAccountId, reason: d.reason as Reason | null, description: d.description, opening: d.opening, posted: d.posted, number: d.number, entryNumber: d.entryNumber }); };
  const blank = (): Draft => ({ kind, date: today(), employeeId: null, month: kind === "leave" || kind === "termination" ? null : thisMonth(), amount: 0, installment: 0, leaveType: kind === "leave" ? "annual" : null, fromDate: kind === "leave" ? today() : null, toDate: kind === "leave" ? today() : null, counterAccountId: null, reason: kind === "termination" ? "employer" : null, description: "", opening: false });
  const blankPlan = (): PlanDraft => ({ date: today(), employeeId: null, month: thisMonth(), amount: 0, installment: 0, description: "", journalId: null, accountId: null, replacesId: null, schedule: [] });
  return (
    <Page>
      {open && <DocumentWindow key={`${open.id ?? "new"}`} start={open} records={{ ids: (data ?? []).map(d => d.id), onOpen: id => void load(id) }} onNew={() => setOpen(blank())} onClose={() => setOpen(null)} />}
      {plan && <PlanWindow key={`${plan.id ?? "new"}`} start={plan} records={{ ids: (data ?? []).map(d => d.id), onOpen: id => void load(id) }} onNew={() => setPlan(blankPlan())} onClose={() => setPlan(null)} />}
      <div className="flex items-center justify-between"><h1 className="!text-xl font-bold">{KIND_NAMES[kind]}</h1><Button onClick={() => (kind === "plan" ? setPlan(blankPlan()) : setOpen(blank()))}><Plus className="ml-1 h-4 w-4" />سند جديد</Button></div>
      <p className="text-sm text-muted-foreground">{HINTS[kind]}</p>
      <Card className="!p-3"><div className="flex flex-wrap items-end gap-3"><DateBox label="من تاريخ" value={from} onChange={setFrom} /><DateBox label="إلى تاريخ" value={to} onChange={setTo} /><PeriodPresets from={from} to={to} onPick={(a, b) => { setFrom(a); setTo(b); }} /></div></Card>
      <ListTable heads={["الرقم", "التاريخ", "الموظف", kind === "leave" ? "النوع والمدة" : kind === "termination" ? "السبب" : "الشهر", kind === "leave" ? "الأيام" : "المبلغ", "القيد", "الحالة", ""]} empty={!data?.length && (isLoading ? "جاري التحميل..." : "لا توجد سندات في الفترة")}>
        {data?.map(d => <tr key={d.id} className="cursor-pointer border-t hover:bg-muted/40" onDoubleClick={() => void load(d.id)}>
          <td className="p-2"><span className="font-mono">{d.number}</span>{d.opening && <span className="mr-1 text-[11px] text-muted-foreground">افتتاحي</span>}</td><td className="p-2">{d.date}</td><td className="p-2"><b className="font-mono">{d.employeeCode}</b> {d.employee}</td>
          <td className="p-2">{kind === "leave" ? `${LEAVES[(d.leaveType ?? "other") as Leave]}: ${d.from} - ${d.to}` : kind === "termination" ? d.reason : d.month}</td><td className="p-2" dir="ltr">{kind === "leave" ? d.days : money(d.amount)}</td><td className="p-2 font-mono">{d.entryNumber ?? ""}</td>
          <td className="p-2"><Badge tone={d.posted ? "ok" : "draft"}>{d.posted ? "مرحّل" : "مسودة"}</Badge></td>
          <td className="p-2"><div className="flex gap-1"><Button size="icon" variant="ghost" aria-label={`فتح ${d.number}`} onClick={() => void load(d.id)}><Pencil className="h-4 w-4" /></Button>{!d.posted && <Button size="icon" variant="ghost" className="text-destructive" aria-label={`حذف ${d.number}`} onClick={() => { if (window.confirm(`حذف ${d.number}؟`)) remove.mutate({ id: d.id }); }}><Trash2 className="h-4 w-4" /></Button>}</div></td></tr>)}
      </ListTable>
    </Page>
  );
}

/** «ملف السلف والأقساط». */
export function AdvanceBalances() {
  const { data } = trpc.hr.advances.useQuery(); const { data: org } = trpc.orgs.currentOrg.useQuery(); const [all, setAll] = useState(false);
  const list = (data ?? []).filter(a => a.posted && (all || (a.remaining > 0.005 && !a.ends)));
  const installment = (a: (typeof list)[number]) => (a.schedule.length ? "حسب الجدول" : a.installment ? money(a.installment) : "دفعة واحدة");
  const print = () => printReport({ title: "ملف السلف والأقساط", period: `حتى ${today()}`, company: String(org?.name ?? ""), heads: ["السند", "الموظف", "الحساب", "المبلغ", "القسط", "هذا الشهر", "المسدد", "المتبقي"], rows: list.map(a => [a.number, `${a.code} ${a.employee}`, a.account, a.amount, installment(a), a.thisMonth, a.repaid, a.ends ? 0 : a.remaining]), totals: ["", `${list.length} سند`, "", list.reduce((s, a) => s + a.amount, 0), "", list.reduce((s, a) => s + a.thisMonth, 0), list.reduce((s, a) => s + a.repaid, 0), list.reduce((s, a) => s + (a.ends ? 0 : a.remaining), 0)] });
  return (
    <Page>
      <div className="flex items-center justify-between"><h1 className="!text-xl font-bold">ملف السلف والأقساط</h1><div className="flex items-center gap-3"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} />إظهار المسددة</label><Button variant="outline" disabled={!list.length} onClick={print}><Printer className="ml-1 h-4 w-4" />طباعة</Button></div></div>
      <ListTable heads={["السند", "الموظف", "الحساب", "من شهر", "المبلغ", "القسط", "هذا الشهر", "المسدد", "المتبقي"]} empty={!list.length && "لا توجد سلف قائمة"}>
        {list.map(a => <tr key={a.id} className="border-t"><td className="p-2"><span className="font-mono">{a.number}</span>{a.opening && <span className="mr-1 text-[11px] text-muted-foreground">افتتاحي</span>}{a.replacesId && <span className="mr-1 text-[11px] text-muted-foreground">إعادة جدولة</span>}</td><td className="p-2"><b className="font-mono">{a.code}</b> {a.employee}</td><td className="p-2 text-xs">{a.account}</td><td className="p-2">{a.month}</td><td className="p-2" dir="ltr">{money(a.amount)}</td><td className="p-2" dir="ltr">{installment(a)}</td><td className="p-2" dir="ltr">{a.thisMonth ? money(a.thisMonth) : ""}</td><td className="p-2" dir="ltr">{money(a.repaid)}</td><td className="p-2 font-semibold" dir="ltr">{a.ends ? <span className="text-xs font-normal text-muted-foreground">أُعيدت جدولته من {a.ends}</span> : money(a.remaining)}</td></tr>)}
      </ListTable>
    </Page>
  );
}

/** «البيانات الافتتاحية»: leave due and advances owed before the program. */
export function HrOpening() {
  const utils = trpc.useUtils(); const { data: staff } = trpc.hr.employees.useQuery({}); const [date, setDate] = useState(today()); const [typed, setTyped] = useState<Record<number, string>>({});
  const save = trpc.hr.saveOpeningLeave.useMutation({ onSuccess: async () => { toast.success("تم حفظ أرصدة الإجازات"); setTyped({}); await utils.hr.invalidate(); }, onError: failed });
  const rows = Object.entries(typed).map(([id, v]) => ({ employeeId: Number(id), days: Number(v) || 0 }));
  return (
    <Page>
      <h1 className="!text-xl font-bold">البيانات الافتتاحية للموارد البشرية</h1>
      <Card><h2 className="mb-2 !text-base font-semibold">السلف والعهد الافتتاحية</h2><p className="text-sm text-muted-foreground">ما على الموظف قبل البرنامج يدخل في القيد الافتتاحي على حسابه، ثم يُجدول خصمه بسند خصائص سلفة.</p></Card>
      <Card><h2 className="mb-2 !text-base font-semibold">أرصدة الإجازات الافتتاحية</h2><p className="mb-3 text-sm text-muted-foreground">رصيد الإجازة السنوية المستحق لكل موظف في تاريخ بداية العمل بالبرنامج، ويُحتسب المستحق بعده يومًا بيوم.</p><div className="max-w-xs"><DateBox label="الرصيد في تاريخ" value={date} onChange={setDate} /></div></Card>
      <ListTable heads={["الموظف", "التعيين", "الرصيد الحالي", "الرصيد الافتتاحي (يوم)"]} empty={!staff?.length && "لا يوجد موظفون"}>
        {staff?.filter(e => e.status === "active").map(e => <tr key={e.id} className="border-t"><td className="p-2"><b className="font-mono">{e.code}</b> {e.name}</td><td className="p-2">{e.hireDate}</td><td className="p-2" dir="ltr">{e.leaveBalance}</td><td className="p-2"><Input type="number" step="0.5" dir="ltr" className="h-8 w-32" placeholder={String(e.openingLeaveDays)} value={typed[e.id] ?? ""} onChange={ev => setTyped(now => ({ ...now, [e.id]: ev.target.value }))} /></td></tr>)}
      </ListTable>
      <div className="flex justify-end"><Button disabled={!rows.length || save.isPending} onClick={() => save.mutate({ date, rows })}>{save.isPending ? "جاري الحفظ..." : `حفظ ${rows.length || ""} رصيد`}</Button></div>
    </Page>
  );
}
