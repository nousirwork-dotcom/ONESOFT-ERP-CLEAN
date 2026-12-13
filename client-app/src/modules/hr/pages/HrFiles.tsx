import { useState } from "react";
import { Briefcase, FolderTree, Pencil, Plus, Printer, Search, Settings, Trash2, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { FormPage, FormSection, FormTab, FormWindow, ListTable, type FormRecords } from "@/shared/components/FormWindow";
import { trpc, type RouterOutputs } from "@/shared/lib/trpc";
import { AccountSelect, Badge, BranchSelect, Card, Field, FIELD, money, Page, printReport, today } from "@/modules/assets/pages/parts";
import DateSegmentInput from "@/shared/components/DateSegmentInput";

const failed = (e: { message: string }) => toast.error(e.message);
export type Staff = RouterOutputs["hr"]["employees"][number];
export const KIND_NAMES = { advance: "سند سلفة", plan: "سند خصائص سلفة", reward: "سند مكافأة", penalty: "سند جزاء", leave: "سند إجازة", payroll: "سند راتب", termination: "سند إنهاء خدمة" } as const;
export const LEAVES = { annual: "سنوية", sick: "مرضية", unpaid: "بدون راتب", other: "أخرى" } as const;

/** A day that may be empty. */
export const OptionalDate = ({ label, value, onChange }: { label: string; value: string | null; onChange: (value: string | null) => void }) => <Field label={label}><DateSegmentInput value={value ?? ""} onChange={v => onChange(v || null)} standalone className="!h-9 w-full" /></Field>;
export const DateBox = ({ label, value, onChange, disabled }: { label: string; value: string; onChange: (value: string) => void; disabled?: boolean }) => <Field label={label}><DateSegmentInput value={value} onChange={onChange} standalone disabled={disabled} className="!h-9 w-full" /></Field>;
export function HrGroupSelect({ value, onChange, empty = "كل المجموعات" }: { value: number | null; onChange: (id: number | null) => void; empty?: string }) {
  const { data } = trpc.hr.groups.useQuery();
  return <select aria-label="مجموعة الموظفين" className={FIELD} value={value ?? ""} onChange={e => onChange(Number(e.target.value) || null)}><option value="">{empty}</option>{data?.map(g => <option key={g.id} value={g.id}>{g.code} - {g.name}</option>)}</select>;
}
export function EmployeeSelect({ value, onChange, onlyActive = true, disabled }: { value: number | null; onChange: (id: number | null) => void; onlyActive?: boolean; disabled?: boolean }) {
  const { data } = trpc.hr.employees.useQuery({});
  return <select aria-label="الموظف" disabled={disabled} className={FIELD} value={value ?? ""} onChange={e => onChange(Number(e.target.value) || null)}><option value="">اختر الموظف</option>{data?.filter(e => !onlyActive || e.status === "active" || e.id === value).map(e => <option key={e.id} value={e.id}>{e.code} - {e.name}</option>)}</select>;
}

// ── Settings ──
export function HrSettings() {
  const utils = trpc.useUtils(); const { data } = trpc.hr.settings.useQuery(); const [typed, setTyped] = useState<NonNullable<typeof data> | null>(null);
  const s = typed ?? data; const set = (values: Partial<NonNullable<typeof data>>) => setTyped({ ...s!, ...values });
  const save = trpc.hr.saveSettings.useMutation({ onSuccess: async () => { toast.success("تم حفظ الإعدادات"); setTyped(null); await Promise.all([utils.hr.invalidate(), utils.accounts.invalidate()]); }, onError: failed });
  const openAll = trpc.ownAccounts.openAll.useMutation({ onSuccess: async r => { toast.success(r.opened ? `فُتح ${r.opened} حساب` : "لكل موظف حسابه"); await Promise.all([utils.hr.invalidate(), utils.accounts.invalidate(), utils.ownAccounts.invalidate()]); }, onError: failed });
  if (!s) return <p className="text-sm text-muted-foreground">جاري التحميل...</p>;
  const acc = (key: "salaryExpense" | "salaryPayable" | "advance" | "employeeParent" | "gosiExpense" | "gosiPayable" | "eosExpense" | "eosPayable" | "deduction", label: string) => <Field label={label} hint={key === "employeeParent" ? "يُفتح تحته حساب كل موظف جديد، ما لم يُحدَّد له حساب تجميعي آخر في ملفه" : undefined}><AccountSelect label={label} gathering={key === "employeeParent"} value={s[key]} onChange={v => set({ [key]: v })} /></Field>;
  return (
    <FormPage icon={Settings} title="إعدادات الموارد البشرية" hint="الحسابات التي تُقيَّد عليها الرواتب والسلف والتأمينات ونهاية الخدمة، ونسب التأمينات الاجتماعية." saving={save.isPending} disabled={!typed} onSubmit={() => save.mutate(s)}>
      <FormSection title="حسابات الرواتب">{acc("salaryExpense", "مصروف الرواتب (العام)")}{acc("salaryPayable", "الرواتب المستحقة")}{acc("advance", "سلف الموظفين (لمن لا حساب له)")}{acc("deduction", "الجزاءات والخصومات")}</FormSection>
      <FormSection title="التأمينات الاجتماعية" hint="النسبة من الأساسي والسكن حتى الحد الأعلى.">{acc("gosiExpense", "مصروف التأمينات (حصة المنشأة)")}{acc("gosiPayable", "التأمينات المستحقة")}
        <Field label="حصة الموظف السعودي %"><Input type="number" step="0.01" min={0} max={50} dir="ltr" value={s.gosiSaudiEmployee} onChange={e => set({ gosiSaudiEmployee: Number(e.target.value) })} /></Field>
        <Field label="حصة المنشأة عن السعودي %"><Input type="number" step="0.01" min={0} max={50} dir="ltr" value={s.gosiSaudiEmployer} onChange={e => set({ gosiSaudiEmployer: Number(e.target.value) })} /></Field>
        <Field label="حصة المنشأة عن غير السعودي %"><Input type="number" step="0.01" min={0} max={50} dir="ltr" value={s.gosiForeignEmployer} onChange={e => set({ gosiForeignEmployer: Number(e.target.value) })} /></Field>
        <Field label="الحد الأعلى للأجر الخاضع"><Input type="number" min={0} dir="ltr" value={s.gosiCeiling} onChange={e => set({ gosiCeiling: Number(e.target.value) })} /></Field></FormSection>
      <FormSection title="نهاية الخدمة وأيام الشهر">{acc("eosExpense", "مصروف مكافأة نهاية الخدمة")}{acc("eosPayable", "مستحقات نهاية الخدمة")}
        <Field label="أيام الشهر في حساب الراتب" hint="يوم الغياب = الراتب الشهري ÷ هذا العدد"><Input type="number" min={28} max={31} dir="ltr" value={s.monthDays} onChange={e => set({ monthDays: Number(e.target.value) })} /></Field></FormSection>
      <FormSection title="ضبط الحسابات التجميعية للموظفين" hint="لكل موظف حساب خاص في الدليل يُفتح تحت حساب تجميعي، فيُجمَّع رصيده عليه ولا يُقيَّد على التجميعي مباشرة. ويُحدَّد لموظف بعينه حساب تجميعي آخر من تبويب الحسابات في ملفه.">
        {acc("employeeParent", "الحساب التجميعي لحسابات الموظفين")}
        <Field label="الموظفون المحفوظون بلا حساب" hint="يُفتح لكل منهم حسابه تحت الحساب التجميعي لملفه، أو تحت الحساب أعلاه"><div className="flex items-center"><Button type="button" variant="outline" size="sm" disabled={openAll.isPending || !!typed || !s.employeeParent} onClick={() => openAll.mutate({ kind: "employee" })}>فتح حسابات الموظفين</Button></div></Field>
      </FormSection>
    </FormPage>
  );
}

// ── Groups and jobs ──
export function HrGroups() {
  const utils = trpc.useUtils(); const { data } = trpc.hr.groups.useQuery(); const [editing, setEditing] = useState<{ id?: number; code: string; name: string; expenseAccountId: number | null; isActive: boolean } | null>(null);
  const save = trpc.hr.saveGroup.useMutation({ onSuccess: async () => { toast.success("تم الحفظ"); await utils.hr.invalidate(); setEditing(null); }, onError: failed });
  const remove = trpc.hr.removeGroup.useMutation({ onSuccess: () => void utils.hr.invalidate(), onError: failed });
  return (
    <Page>
      {editing && <FormWindow icon={FolderTree} title={editing.id ? `مجموعة ${editing.name}` : "مجموعة موظفين جديدة"} hint="القسم أو الإدارة. حساب المصروف يفصل رواتبها عن غيرها في القيود." saving={save.isPending} onClose={() => setEditing(null)} onSubmit={() => save.mutate(editing)}>
        <FormSection title="المجموعة"><Field label="الرمز"><Input required maxLength={20} value={editing.code} onChange={e => setEditing({ ...editing, code: e.target.value })} /></Field><Field label="الاسم"><Input required maxLength={150} value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} /></Field>
          <Field label="حساب مصروف رواتبها" hint="فارغ: حساب مصروف الرواتب العام"><AccountSelect label="حساب مصروف رواتبها" value={editing.expenseAccountId} onChange={expenseAccountId => setEditing({ ...editing, expenseAccountId })} empty="الحساب العام" /></Field>
          <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" checked={editing.isActive} onChange={e => setEditing({ ...editing, isActive: e.target.checked })} />نشطة</label></FormSection>
      </FormWindow>}
      <div className="flex items-center justify-between"><h1 className="!text-xl font-bold">مجموعات الموظفين</h1><Button onClick={() => setEditing({ code: "", name: "", expenseAccountId: null, isActive: true })}><Plus className="ml-1 h-4 w-4" />مجموعة جديدة</Button></div>
      <ListTable heads={["الرمز", "المجموعة", "الموظفون", "الحالة", ""]} empty={!data?.length && "لا توجد مجموعات. ابدأ بالإدارة أو الأقسام."}>
        {data?.map(g => <tr key={g.id} className="border-t"><td className="p-2 font-mono">{g.code}</td><td className="p-2 font-semibold">{g.name}</td><td className="p-2">{g.employees}</td><td className="p-2"><Badge tone={g.isActive ? "ok" : "off"}>{g.isActive ? "نشطة" : "موقوفة"}</Badge></td>
          <td className="p-2"><div className="flex gap-1"><Button size="icon" variant="ghost" aria-label={`تعديل ${g.name}`} onClick={() => setEditing(g)}><Pencil className="h-4 w-4" /></Button>{!g.employees && <Button size="icon" variant="ghost" className="text-destructive" aria-label={`حذف ${g.name}`} onClick={() => { if (window.confirm(`حذف ${g.name}؟`)) remove.mutate({ id: g.id }); }}><Trash2 className="h-4 w-4" /></Button>}</div></td></tr>)}
      </ListTable>
    </Page>
  );
}
export function HrJobs() {
  const utils = trpc.useUtils(); const { data } = trpc.hr.jobs.useQuery(); const [name, setName] = useState(""); const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);
  const save = trpc.hr.saveJob.useMutation({ onSuccess: async () => { setName(""); setEditing(null); await utils.hr.invalidate(); }, onError: failed });
  const remove = trpc.hr.removeJob.useMutation({ onSuccess: () => void utils.hr.invalidate(), onError: failed });
  return (
    <Page>
      <h1 className="!text-xl font-bold">ملف الوظائف</h1>
      <Card><form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (name.trim()) save.mutate({ name }); }}><Input className="max-w-sm" placeholder="اسم الوظيفة، مثل محاسب" maxLength={150} value={name} onChange={e => setName(e.target.value)} /><Button type="submit" disabled={!name.trim() || save.isPending}><Plus className="ml-1 h-4 w-4" />إضافة</Button></form></Card>
      <ListTable heads={["الوظيفة", "الموظفون", ""]} empty={!data?.length && "لا توجد وظائف"}>
        {data?.map(j => <tr key={j.id} className="border-t"><td className="p-2">{editing?.id === j.id ? <form className="flex gap-1" onSubmit={e => { e.preventDefault(); save.mutate(editing); }}><Input autoFocus className="h-8" value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} /><Button type="submit" size="sm">حفظ</Button></form> : <b><Briefcase className="ml-1 inline h-4 w-4 text-muted-foreground" />{j.name}</b>}</td><td className="p-2">{j.employees}</td>
          <td className="p-2"><div className="flex gap-1"><Button size="icon" variant="ghost" aria-label={`تعديل ${j.name}`} onClick={() => setEditing(j)}><Pencil className="h-4 w-4" /></Button><Button size="icon" variant="ghost" className="text-destructive" aria-label={`حذف ${j.name}`} onClick={() => { if (window.confirm(`حذف ${j.name}؟`)) remove.mutate({ id: j.id }); }}><Trash2 className="h-4 w-4" /></Button></div></td></tr>)}
      </ListTable>
    </Page>
  );
}

// ── The employee file ──
type Form = { id?: number; code: string; name: string; nameEn: string; groupId: number | null; jobId: number | null; warehouseId: number | null; nationality: string; isSaudi: boolean; idNumber: string; idExpiry: string | null; passport: string; passportExpiry: string | null; phone: string; email: string; birthDate: string | null; hireDate: string; contractEnd: string | null; basic: number; housing: number; transport: number; otherAllowance: number; gosi: boolean; bank: string; iban: string; annualLeaveDays: number; notes: string; accountId: number | null; parentAccountId: number | null };
const NEW = (): Form => ({ code: "", name: "", nameEn: "", groupId: null, jobId: null, warehouseId: null, nationality: "", isSaudi: false, idNumber: "", idExpiry: null, passport: "", passportExpiry: null, phone: "", email: "", birthDate: null, hireDate: today(), contractEnd: null, basic: 0, housing: 0, transport: 0, otherAllowance: 0, gosi: true, bank: "", iban: "", annualLeaveDays: 21, notes: "", accountId: null, parentAccountId: null });

export function EmployeeWindow({ id, records, onNew, onClose }: { id?: number; records?: FormRecords; onNew?: () => void; onClose: () => void }) {
  const utils = trpc.useUtils(); const { data: stored } = trpc.hr.employee.useQuery({ id: id! }, { enabled: !!id }); const { data: jobs } = trpc.hr.jobs.useQuery();
  const [typed, setTyped] = useState<Form | null>(id ? null : NEW()); const form = typed ?? (stored ? { ...stored } : null); const set = (values: Partial<Form>) => setTyped({ ...form!, ...values });
  const makeAccount = trpc.hr.createEmployeeAccount.useMutation({ onSuccess: async r => { toast.success("أُنشئ حساب الموظف"); set({ accountId: r.accountId }); await utils.hr.invalidate(); }, onError: failed });
  const save = trpc.hr.saveEmployee.useMutation({ onSuccess: async r => { toast.success(`تم حفظ الموظف ${r.code}`); await utils.hr.invalidate(); onClose(); }, onError: failed });
  if (!form) return null; const wage = form.basic + form.housing + form.transport + form.otherAllowance;
  const num = (key: "basic" | "housing" | "transport" | "otherAllowance", label: string) => <Field label={label}><Input type="number" min={0} step="0.01" dir="ltr" value={form[key] || ""} onChange={e => set({ [key]: Number(e.target.value) })} /></Field>;
  return (
    <FormWindow wide records={records} onNew={onNew} icon={UserRound} title={form.id ? `ملف الموظف ${stored?.code ?? ""}` : "إضافة موظف"} hint="بيانات الموظف وراتبه. السلف والإجازات والمكافآت والجزاءات بسنداتها." saving={save.isPending} onClose={onClose} onSubmit={() => { if (!form.groupId) return void toast.error("اختر مجموعة الموظف"); save.mutate({ ...form, groupId: form.groupId }); }}>
      <FormTab id="main" label="البيانات الأساسية">
        <FormSection title="البيانات الأساسية">
          <Field label="رقم الموظف" hint="يُترك فارغًا ليُرقَّم تلقائيًا"><Input maxLength={30} dir="ltr" value={form.code} onChange={e => set({ code: e.target.value })} /></Field>
          <Field label="الاسم"><Input required maxLength={200} value={form.name} onChange={e => set({ name: e.target.value })} /></Field>
          <Field label="الاسم بالإنجليزية"><Input maxLength={200} dir="ltr" value={form.nameEn} onChange={e => set({ nameEn: e.target.value })} /></Field>
          <Field label="المجموعة"><HrGroupSelect value={form.groupId} onChange={groupId => set({ groupId })} empty="اختر المجموعة" /></Field>
          <Field label="الوظيفة"><select aria-label="الوظيفة" className={FIELD} value={form.jobId ?? ""} onChange={e => set({ jobId: Number(e.target.value) || null })}><option value="">بدون</option>{jobs?.map(j => <option key={j.id} value={j.id}>{j.name}</option>)}</select></Field>
          <Field label="الفرع"><BranchSelect value={form.warehouseId} onChange={warehouseId => set({ warehouseId })} empty="بدون فرع" /></Field>
        </FormSection>
        </FormTab>
      <FormTab id="identity" label="الهوية والتواصل">
        <FormSection title="الهوية والتواصل">
          <Field label="الجنسية"><Input maxLength={80} value={form.nationality} onChange={e => set({ nationality: e.target.value })} /></Field>
          <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" checked={form.isSaudi} onChange={e => set({ isSaudi: e.target.checked })} />سعودي الجنسية (لحساب التأمينات)</label>
          <Field label="رقم الهوية / الإقامة"><Input maxLength={30} dir="ltr" value={form.idNumber} onChange={e => set({ idNumber: e.target.value })} /></Field>
          <OptionalDate label="انتهاء الهوية / الإقامة" value={form.idExpiry} onChange={idExpiry => set({ idExpiry })} />
          <Field label="رقم الجواز"><Input maxLength={30} dir="ltr" value={form.passport} onChange={e => set({ passport: e.target.value })} /></Field>
          <OptionalDate label="انتهاء الجواز" value={form.passportExpiry} onChange={passportExpiry => set({ passportExpiry })} />
          <Field label="الجوال"><Input maxLength={30} dir="ltr" value={form.phone} onChange={e => set({ phone: e.target.value })} /></Field>
          <Field label="البريد"><Input maxLength={150} dir="ltr" value={form.email} onChange={e => set({ email: e.target.value })} /></Field>
          <OptionalDate label="تاريخ الميلاد" value={form.birthDate} onChange={birthDate => set({ birthDate })} />
        </FormSection>
        </FormTab>
      <FormTab id="contract" label="العقد والراتب">
        <FormSection title="العقد والراتب" hint={`الراتب الشهري ${money(wage)}`}>
          <DateBox label="تاريخ التعيين" value={form.hireDate} onChange={hireDate => set({ hireDate })} />
          <OptionalDate label="نهاية العقد" value={form.contractEnd} onChange={contractEnd => set({ contractEnd })} />
          {num("basic", "الراتب الأساسي")}{num("housing", "بدل السكن")}{num("transport", "بدل النقل")}{num("otherAllowance", "بدلات أخرى")}
          <Field label="أيام الإجازة السنوية" hint="21 يومًا، و30 بعد خمس سنوات وفق النظام"><Input type="number" min={0} max={90} dir="ltr" value={form.annualLeaveDays} onChange={e => set({ annualLeaveDays: Number(e.target.value) })} /></Field>
          <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" checked={form.gosi} onChange={e => set({ gosi: e.target.checked })} />مشترك في التأمينات الاجتماعية</label>
        </FormSection>
        </FormTab>
      <FormTab id="account" label="الحسابات">
        <FormSection title="الحسابات" hint="حساب الموظف تُصرف عليه السلف والعهد بسند صرف أو قيد، وتُرد إليه أقساطها من الراتب. يُفتح عند الحفظ تحت الحساب التجميعي، فيُجمَّع رصيده عليه.">
          <Field label="الحساب التجميعي (حساب الأستاذ)" hint={form.accountId ? "فُتح حساب الموظف، فلا يتغير حسابه التجميعي من هنا" : undefined}><AccountSelect label="الحساب التجميعي" gathering disabled={!!form.accountId} value={form.parentAccountId} onChange={parentAccountId => set({ parentAccountId })} empty="من إعدادات الموارد البشرية" /></Field>
          <Field label="حساب الموظف"><div className="flex gap-2"><div className="min-w-0 flex-1"><AccountSelect label="حساب الموظف" value={form.accountId} onChange={accountId => set({ accountId })} empty={form.id ? "بدون" : "يُفتح عند الحفظ"} /></div>{form.id && !form.accountId && <Button type="button" variant="outline" className="h-9 shrink-0" disabled={makeAccount.isPending} onClick={() => makeAccount.mutate({ employeeId: form.id! })}>إنشاء حساب</Button>}</div></Field>
        </FormSection>
        <FormSection title="البنك">
          <Field label="البنك"><Input maxLength={100} value={form.bank} onChange={e => set({ bank: e.target.value })} /></Field>
          <Field label="رقم الآيبان"><Input maxLength={40} dir="ltr" placeholder="SA0000000000000000000000" value={form.iban} onChange={e => set({ iban: e.target.value.replace(/\s/g, "").toUpperCase() })} /></Field>
          <Field label="ملاحظات" wide><textarea className={`${FIELD} h-16 py-1`} maxLength={1000} value={form.notes} onChange={e => set({ notes: e.target.value })} /></Field>
        </FormSection>
        </FormTab>
      {stored && stored.history.length > 0 && (
        <FormTab id="history" label="السندات والرواتب">
          <FormSection title="السندات والرواتب"><div className="col-span-2"><ListTable heads={["السند", "النوع", "التاريخ", "الشهر", "المبلغ / الأيام", "الحالة"]}>{stored.history.map(h => <tr key={`${h.kind}${h.id}`} className="border-t"><td className="p-2 font-mono">{h.number}</td><td className="p-2">{KIND_NAMES[h.kind]}{h.leaveType ? ` (${LEAVES[h.leaveType as keyof typeof LEAVES]})` : ""}</td><td className="p-2">{h.date}</td><td className="p-2">{h.month ?? ""}</td><td className="p-2" dir="ltr">{h.kind === "leave" ? `${h.days} يوم` : money(h.amount)}</td><td className="p-2"><Badge tone={h.posted ? "ok" : "draft"}>{h.posted ? "مرحّل" : "مسودة"}</Badge></td></tr>)}</ListTable></div></FormSection>
          </FormTab>
        )}
    </FormWindow>
  );
}

/** «ملف الموظفين» and «استعراض ملفات الموظفين». */
export function EmployeeList({ browse }: { browse?: boolean }) {
  const utils = trpc.useUtils(); const { data, isLoading } = trpc.hr.employees.useQuery({}); const { data: org } = trpc.orgs.currentOrg.useQuery();
  const [open, setOpen] = useState<number | "new" | null>(null); const [group, setGroup] = useState<number | null>(null); const [branch, setBranch] = useState<number | null>(null); const [status, setStatus] = useState("active"); const [search, setSearch] = useState("");
  const remove = trpc.hr.removeEmployee.useMutation({ onSuccess: () => { toast.success("تم حذف الموظف"); void utils.hr.invalidate(); }, onError: failed });
  const words = search.trim().toLowerCase();
  const list = (data ?? []).filter(e => (!group || e.groupId === group) && (!branch || e.warehouseId === branch) && (status === "all" || e.status === status) && (!words || `${e.code} ${e.name} ${e.nameEn} ${e.idNumber} ${e.phone} ${e.job}`.toLowerCase().includes(words)));
  const print = () => printReport({ title: browse ? "استعراض ملفات الموظفين" : "ملف الموظفين", period: `حتى ${today()}`, company: String(org?.name ?? ""), heads: ["الرقم", "الموظف", "المجموعة", "الوظيفة", "التعيين", "الراتب", "رصيد الإجازات", "رصيد السلف"], rows: list.map(e => [e.code, e.name, e.groupName, e.job, e.hireDate, e.wage, String(e.leaveBalance), e.advanceBalance]), totals: ["", `${list.length} موظف`, "", "", "", list.reduce((s, e) => s + e.wage, 0), "", list.reduce((s, e) => s + e.advanceBalance, 0)] });
  return (
    <Page>
      {open && <EmployeeWindow key={open} id={open === "new" ? undefined : open} records={{ ids: list.map(e => e.id), current: open === "new" ? null : open, onOpen: id => void utils.hr.employee.fetch({ id }).then(() => setOpen(id)) }} onNew={browse ? undefined : () => setOpen("new")} onClose={() => setOpen(null)} />}
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="!text-xl font-bold">{browse ? "استعراض ملفات الموظفين" : "ملف الموظفين"}</h1><div className="flex gap-2"><Button variant="outline" disabled={!list.length} onClick={print}><Printer className="ml-1 h-4 w-4" />طباعة</Button>{!browse && <Button onClick={() => setOpen("new")}><Plus className="ml-1 h-4 w-4" />إضافة موظف</Button>}</div></div>
      <Card><div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="المجموعة"><HrGroupSelect value={group} onChange={setGroup} /></Field><Field label="الفرع"><BranchSelect value={branch} onChange={setBranch} /></Field>
        <Field label="الحالة"><select aria-label="الحالة" className={FIELD} value={status} onChange={e => setStatus(e.target.value)}><option value="active">على رأس العمل</option><option value="terminated">منتهية خدمته</option><option value="all">الكل</option></select></Field>
        <Field label="بحث"><div className="relative"><Search className="absolute right-2 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden="true" /><Input className="h-9 pr-8" placeholder="رقم، اسم، هوية، جوال" value={search} onChange={e => setSearch(e.target.value)} /></div></Field>
      </div></Card>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{([["عدد الموظفين", String(list.length)], ["إجمالي الرواتب الشهرية", money(list.reduce((s, e) => s + e.wage, 0))], ["أرصدة السلف", money(list.reduce((s, e) => s + e.advanceBalance, 0))], ["أرصدة الإجازات (يوم)", String(Math.round(list.reduce((s, e) => s + e.leaveBalance, 0)))]] as const).map(([label, value]) => <Card key={label} className="!p-3"><p className="text-xs text-muted-foreground">{label}</p><b className="text-lg" dir="ltr">{value}</b></Card>)}</div>
      <ListTable heads={["الرقم", "الموظف", "المجموعة", "الوظيفة", "الفرع", "التعيين", "الراتب", "الإجازات", "السلف", "الحالة", ""]} empty={!list.length && (isLoading ? "جاري التحميل..." : data?.length ? "لا يوجد موظفون بهذه الشروط" : "لا يوجد موظفون بعد. ابدأ بمجموعات الموظفين وإعدادات الحسابات.")}>
        {list.map(e => <tr key={e.id} className="cursor-pointer border-t hover:bg-muted/40" onDoubleClick={() => setOpen(e.id)}>
          <td className="p-2 font-mono">{e.code}</td><td className="p-2 font-semibold">{e.name}{e.idNumber && <span className="block text-[11px] font-normal text-muted-foreground" dir="ltr">{e.idNumber}</span>}</td><td className="p-2">{e.groupName}</td><td className="p-2">{e.job}</td><td className="p-2">{e.warehouse}</td><td className="p-2">{e.hireDate}</td>
          <td className="p-2" dir="ltr">{money(e.wage)}</td><td className="p-2" dir="ltr">{e.leaveBalance}</td><td className="p-2" dir="ltr">{money(e.advanceBalance)}</td><td className="p-2"><Badge tone={e.status === "active" ? "ok" : "off"}>{e.status === "active" ? "على رأس العمل" : `انتهت ${e.endDate ?? ""}`}</Badge></td>
          <td className="p-2"><div className="flex gap-1"><Button size="icon" variant="ghost" aria-label={`فتح ${e.name}`} onClick={() => setOpen(e.id)}><Pencil className="h-4 w-4" /></Button>{!browse && <Button size="icon" variant="ghost" className="text-destructive" aria-label={`حذف ${e.name}`} onClick={() => { if (window.confirm(`حذف الموظف ${e.name}؟`)) remove.mutate({ id: e.id }); }}><Trash2 className="h-4 w-4" /></Button>}</div></td></tr>)}
      </ListTable>
    </Page>
  );
}
