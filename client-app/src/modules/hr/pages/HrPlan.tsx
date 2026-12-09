import { useState } from "react";
import { CheckCircle2, FileText, Plus, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { FormSection, FormWindow, ListTable, type FormRecords } from "@/shared/components/FormWindow";
import { trpc } from "@/shared/lib/trpc";
import { AccountSelect, Field, FIELD, money } from "@/modules/assets/pages/parts";
import { DateBox, EmployeeSelect } from "./HrFiles";

const failed = (e: { message: string }) => toast.error(e.message);
const cents = (v: number) => Math.round(v * 100) / 100;
/** The month after a "YYYY-MM" month. */
export const nextMonth = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).toISOString().slice(0, 7);

export type PlanDraft = {
  id?: number; date: string; employeeId: number | null; month: string | null; amount: number; installment: number; description: string;
  journalId: number | null; accountId: number | null; replacesId: number | null; schedule: Array<{ month: string; amount: number }>;
  posted?: boolean; number?: string;
};

/** The months a plan takes, as the payroll will take them (before the pay itself limits a month). */
function months(plan: Pick<PlanDraft, "month" | "amount" | "installment" | "schedule">) {
  if (!plan.month || plan.amount <= 0) return [];
  if (plan.schedule.length) return [...plan.schedule].sort((a, b) => a.month.localeCompare(b.month));
  const out: Array<{ month: string; amount: number }> = []; let left = plan.amount; let month = plan.month;
  while (left > 0.004 && out.length < 120) { const take = cents(Math.min(plan.installment || left, left)); out.push({ month, amount: take }); left = cents(left - take); month = nextMonth(month); }
  return out;
}

/**
 * «سند خصائص سلفة»: the advance itself is paid by an ordinary payment or journal voucher on the
 * employee's account. This document only says how pay takes the debt back: equal months, or an
 * amount for each month. Made again, it ends the old schedule from its own first month.
 */
export function PlanWindow({ start, records, onNew, onClose }: { start: PlanDraft; records?: FormRecords; onNew?: () => void; onClose: () => void }) {
  const utils = trpc.useUtils(); const [doc, setDoc] = useState(start); const set = (values: Partial<PlanDraft>) => setDoc(now => ({ ...now, ...values })); const locked = !!doc.posted;
  const [varied, setVaried] = useState(start.schedule.length > 0);
  const { data: books } = trpc.documentJournals.list.useQuery({ docTypes: ["hr_advance_plan"] });
  const { data: account, isFetching } = trpc.hr.employeeAccount.useQuery({ employeeId: doc.employeeId!, accountId: doc.accountId, except: doc.id }, { enabled: !!doc.employeeId });
  const save = trpc.hr.saveDocument.useMutation({ onError: failed }); const post = trpc.hr.post.useMutation({ onError: failed }); const unpost = trpc.hr.unpost.useMutation({ onError: failed });
  const create = trpc.hr.createEmployeeAccount.useMutation({ onSuccess: async r => { toast.success(r.created ? "أُنشئ حساب الموظف" : "للموظف حساب من قبل"); set({ accountId: r.accountId }); await utils.hr.invalidate(); }, onError: failed });
  const busy = save.isPending || post.isPending || unpost.isPending;
  const replaced = account?.plans.find(p => p.id === doc.replacesId);
  // What can still be scheduled: the account's balance less the other running plans; the plan made again gives its rest back.
  const free = cents((account?.free ?? 0) + (replaced && !replaced.ends ? replaced.remaining : 0));
  const running = (account?.plans ?? []).filter(p => !p.ends && p.remaining > 0.004 && p.id !== doc.id);
  const plan = months({ ...doc, schedule: varied ? doc.schedule : [] }); const scheduled = cents(doc.schedule.reduce((s, x) => s + x.amount, 0));
  const count = doc.installment > 0 && doc.amount > 0 ? Math.ceil(cents(doc.amount / doc.installment)) : 0;
  const book = doc.journalId ?? (books?.length === 1 ? books[0].id : null);
  const store = async () => {
    if (!doc.employeeId) throw toast.error("اختر الموظف");
    if (varied && cents(scheduled - doc.amount) !== 0) throw toast.error(`مجموع الأشهر ${money(scheduled)} لا يساوي مبلغ السند ${money(doc.amount)}`);
    const r = await save.mutateAsync({ id: doc.id, kind: "plan", date: doc.date, employeeId: doc.employeeId, month: doc.month, amount: doc.amount, installment: varied ? 0 : doc.installment, description: doc.description, journalId: book, accountId: doc.accountId ?? account?.accountId ?? null, replacesId: doc.replacesId, schedule: varied ? doc.schedule : [] });
    set({ id: r.id }); await utils.hr.invalidate(); return r.id;
  };
  const pickReplaced = (id: number | null) => { const p = account?.plans.find(x => x.id === id); set(p ? { replacesId: p.id, amount: p.remaining, month: nextMonth(p.month > thisMonthOf(doc.date) ? p.month : thisMonthOf(doc.date)), installment: p.installment, schedule: [] } : { replacesId: null }); setVaried(false); };
  const row = (i: number, values: Partial<{ month: string; amount: number }>) => set({ schedule: doc.schedule.map((x, at) => (at === i ? { ...x, ...values } : x)) });
  const addRow = () => { const last = doc.schedule.at(-1)?.month ?? (doc.month ? prevMonth(doc.month) : thisMonthOf(doc.date)); set({ schedule: [...doc.schedule, { month: nextMonth(last), amount: cents(Math.max(0, doc.amount - scheduled)) }] }); };
  return (
    <FormWindow wide records={records ? { ...records, current: doc.id ?? null } : undefined} onNew={onNew} icon={FileText} title={`سند خصائص سلفة${doc.number ? ` ${doc.number}` : ""}`}
      hint="السلفة أو العهدة تُصرف بسند صرف أو قيد على حساب الموظف. هذا السند يحدد كيف تُخصم من الراتب: أشهر متساوية أو مبلغ لكل شهر."
      saving={busy} disabled={locked} submitLabel="حفظ مسودة" onClose={onClose} onSubmit={() => void store().then(() => toast.success("تم حفظ السند")).catch(() => undefined)}
      footer={<>
        {!locked && <Button type="button" variant="secondary" disabled={busy || !doc.employeeId} onClick={() => void store().then(id => post.mutateAsync({ id })).then(() => { toast.success("تم ترحيل السند، وستُخصم أقساطه من الرواتب"); return utils.hr.invalidate(); }).then(onClose).catch(() => undefined)}><CheckCircle2 className="ml-1 h-4 w-4" />حفظ وترحيل</Button>}
        {locked && doc.id && <Button type="button" variant="outline" disabled={busy} onClick={() => { const reason = window.prompt("سبب فك الترحيل") ?? ""; void unpost.mutateAsync({ id: doc.id!, reason }).then(() => { toast.success("تم فك الترحيل"); set({ posted: false }); return utils.hr.invalidate(); }).catch(() => undefined); }}><Undo2 className="ml-1 h-4 w-4" />فك الترحيل</Button>}
      </>}>
      {locked && <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">السند مرحّل وتُخصم أقساطه من الرواتب. لتغيير الجدول أنشئ سندًا جديدًا يعيد جدولته، أو فك الترحيل إن لم يُخصم منه شيء.</p>}
      <FormSection title="بيانات السند">
        <Field label="الدفتر" hint={books && !books.length ? "أنشئ دفترًا من نوع «سند خصائص سلفة» في إعدادات النظام ← دفاتر المستندات" : undefined}>
          <select aria-label="الدفتر" className={FIELD} disabled={locked || !!doc.id} value={book ?? ""} onChange={e => set({ journalId: Number(e.target.value) || null })}><option value="">الدفتر الافتراضي{books?.[0] ? ` (${books[0].name})` : ""}</option>{books?.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
        <DateBox label="التاريخ" value={doc.date} onChange={date => set({ date })} disabled={locked} />
        <Field label="الموظف"><EmployeeSelect value={doc.employeeId} onChange={employeeId => set({ employeeId, accountId: null, replacesId: null })} disabled={locked} /></Field>
        <Field label="حساب الموظف" hint="الحساب الذي صُرفت عليه السلفة أو العهدة، وتُرد إليه الأقساط"><AccountSelect label="حساب الموظف" value={doc.accountId ?? account?.accountId ?? null} onChange={accountId => set({ accountId })} empty="اختر الحساب" /></Field>
        <Field label="البيان" wide><Input maxLength={500} disabled={locked} value={doc.description} onChange={e => set({ description: e.target.value })} /></Field>
      </FormSection>

      {doc.employeeId && <FormSection title="ما على الموظف" hint="كل ما نزل على حساب الموظف من سندات صرف وقيود، وما جُدول منه قبل هذا السند.">
        {account && !account.accountId ? <div className="col-span-2 flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">ليس للموظف حساب بعد. أنشئ له حسابًا تحت حساب ذمم الموظفين في الإعدادات، ثم اصرف عليه السلفة.
          <Button type="button" size="sm" variant="outline" disabled={create.isPending || locked} onClick={() => create.mutate({ employeeId: doc.employeeId! })}><Plus className="ml-1 h-4 w-4" />إنشاء حساب للموظف</Button></div> : <>
          <div className="col-span-2 grid grid-cols-3 gap-3">{([["رصيد الحساب", account?.balance], ["مجدول في سندات أخرى", account?.scheduled], ["المتاح للجدولة", free]] as const).map(([label, value]) => <div key={label} className="rounded-lg border bg-card p-3"><p className="text-xs text-muted-foreground">{label}</p><b className="text-lg" dir="ltr">{value == null ? "..." : money(value)}</b></div>)}</div>
          <div className="col-span-2"><ListTable heads={["التاريخ", "المستند", "البيان", "مدين", "دائن", ""]} empty={!account?.movements.length && (isFetching ? "جاري التحميل..." : "لا حركات على الحساب")}>
            {account?.movements.slice(-12).map((m, i) => <tr key={i} className="border-t"><td className="p-2">{m.date}</td><td className="p-2 font-mono">{m.number}</td><td className="p-2">{m.description}</td><td className="p-2" dir="ltr">{m.debit ? money(m.debit) : ""}</td><td className="p-2" dir="ltr">{m.credit ? money(m.credit) : ""}</td><td className="p-2 text-[11px] text-muted-foreground">{m.posted ? "" : "غير مرحّل"}</td></tr>)}
          </ListTable></div>
        </>}
      </FormSection>}

      <FormSection title="الجدولة" hint={free > 0 && !locked ? `يمكن جدولة حتى ${money(free)}` : undefined}>
        <Field label="إعادة جدولة سند" hint="يوقف السند القديم من أول شهر في هذا السند"><select aria-label="إعادة جدولة سند" className={FIELD} disabled={locked} value={doc.replacesId ?? ""} onChange={e => pickReplaced(Number(e.target.value) || null)}><option value="">بدون، جدول جديد</option>{(replaced ? [replaced, ...running.filter(p => p.id !== replaced.id)] : running).map(p => <option key={p.id} value={p.id}>{p.number}: المتبقي {money(p.remaining)}</option>)}</select></Field>
        <Field label="مبلغ السند"><div className="flex gap-2"><Input type="number" min={0} step="0.01" dir="ltr" disabled={locked} value={doc.amount || ""} onChange={e => set({ amount: Number(e.target.value) })} />{!locked && free > 0 && <Button type="button" variant="outline" size="sm" className="h-9 shrink-0" onClick={() => set({ amount: free })}>كل المتاح</Button>}</div></Field>
        <Field label="أول شهر للخصم"><Input type="month" dir="ltr" disabled={locked} value={doc.month ?? ""} onChange={e => set({ month: e.target.value || null })} /></Field>
        <Field label="طريقة الخصم"><div className="flex h-9 items-center gap-4 text-sm">
          <label className="flex items-center gap-1.5"><input type="radio" name="plan-mode" disabled={locked} checked={!varied} onChange={() => setVaried(false)} />أشهر متساوية</label>
          <label className="flex items-center gap-1.5"><input type="radio" name="plan-mode" disabled={locked} checked={varied} onChange={() => { setVaried(true); if (!doc.schedule.length && doc.month) set({ schedule: months({ ...doc, schedule: [] }).slice(0, 24) }); }} />مبلغ لكل شهر</label></div></Field>
        {!varied ? <>
          <Field label="عدد الأشهر"><Input type="number" min={1} max={120} dir="ltr" disabled={locked || !doc.amount} value={count || ""} onChange={e => { const n = Number(e.target.value); set({ installment: n > 0 ? Math.ceil((doc.amount / n) * 100) / 100 : 0 }); }} /></Field>
          <Field label="القسط الشهري" hint={count ? `${count} قسط${count > 1 && cents(doc.amount - doc.installment * (count - 1)) !== doc.installment ? `، الأخير ${money(cents(doc.amount - doc.installment * (count - 1)))}` : ""}` : "فارغ: يُخصم كاملًا من أول راتب"}><Input type="number" min={0} step="0.01" dir="ltr" disabled={locked} value={doc.installment || ""} onChange={e => set({ installment: Number(e.target.value) })} /></Field>
        </> : <div className="col-span-2 space-y-2">
          <ListTable heads={["الشهر", "المبلغ", ""]} empty={!doc.schedule.length && "أضف الأشهر ومبلغ كل شهر"}>
            {doc.schedule.map((x, i) => <tr key={i} className="border-t"><td className="p-2"><Input type="month" dir="ltr" className="h-8 w-44" disabled={locked} value={x.month} onChange={e => row(i, { month: e.target.value })} /></td><td className="p-2"><Input type="number" min={0} step="0.01" dir="ltr" className="h-8 w-40" disabled={locked} value={x.amount || ""} onChange={e => row(i, { amount: Number(e.target.value) })} /></td>
              <td className="p-2">{!locked && <Button type="button" size="icon" variant="ghost" className="text-destructive" aria-label={`حذف شهر ${x.month}`} onClick={() => set({ schedule: doc.schedule.filter((_, at) => at !== i) })}><Trash2 className="h-4 w-4" /></Button>}</td></tr>)}
            {doc.schedule.length > 0 && <tr className="border-t-2 bg-muted font-bold"><td className="p-2">المجموع</td><td className="p-2" dir="ltr">{money(scheduled)}</td><td className={`p-2 text-xs ${cents(scheduled - doc.amount) === 0 ? "text-emerald-700" : "text-red-700"}`}>{cents(scheduled - doc.amount) === 0 ? "يساوي مبلغ السند" : `الفرق ${money(cents(doc.amount - scheduled))}`}</td></tr>}
          </ListTable>
          {!locked && <Button type="button" variant="outline" size="sm" onClick={addRow}><Plus className="ml-1 h-4 w-4" />إضافة شهر</Button>}
        </div>}
        {!varied && plan.length > 0 && <div className="col-span-2 flex flex-wrap gap-1.5 text-xs">{plan.slice(0, 24).map(x => <span key={x.month} className="rounded-full border bg-card px-2 py-0.5"><span className="text-muted-foreground">{x.month}</span> <b dir="ltr">{money(x.amount)}</b></span>)}{plan.length > 24 && <span className="px-2 py-0.5 text-muted-foreground">و{plan.length - 24} شهرًا أخرى</span>}</div>}
      </FormSection>
    </FormWindow>
  );
}

const thisMonthOf = (date: string) => (/^\d{4}-\d{2}/.test(date) ? date.slice(0, 7) : new Date().toLocaleDateString("en-CA").slice(0, 7));
const prevMonth = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
