import { useEffect, useMemo, useRef, useState, type ElementType, type ReactNode } from "react";
import { FileSignature, MessagesSquare, Pin, Plus, Search, Send, StickyNote, UserSearch, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { Textarea } from "@/core/ui/textarea";
import DateSegmentInput from "@/shared/components/DateSegmentInput";
import { FormSection, FormTitle, FormWindow, ListTable } from "@/shared/components/FormWindow";
import { useAuth } from "@/core/hooks/useAuth";
import { trpc, type RouterOutputs } from "@/shared/lib/trpc";

// ─── Help & services screens that keep their own records (server: routers/helpServices.ts) ───

const SELECT = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";
const today = () => new Date().toLocaleDateString("en-CA");
const money = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const failed = (e: { message: string }) => { toast.error(e.message); };
const Field = ({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) => (
  <label className={`block space-y-1.5 text-sm ${wide ? "col-span-2" : ""}`}><span>{label}</span>{children}</label>
);

/** The screen's frame: title, hint, the commands, then the list. */
function Screen({ icon, title, hint, tools, children }: { icon: ElementType; title: string; hint: string; tools?: ReactNode; children: ReactNode }) {
  return (
    <div className="p-4" dir="rtl">
      <div className="mx-auto w-full max-w-6xl rounded-2xl border border-border bg-card shadow-lg">
        <div className="border-b px-6 py-4"><FormTitle icon={icon} title={<h2 className="text-xl font-semibold leading-none">{title}</h2>} hint={hint} /></div>
        <div className="space-y-4 px-6 py-5">
          {tools && <div className="flex flex-wrap items-center gap-2">{tools}</div>}
          {children}
        </div>
      </div>
    </div>
  );
}

function Tabs<T extends string>({ value, options, onChange, label }: { value: T; options: Array<[T, string]>; onChange: (value: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="mr-auto flex flex-wrap gap-1">
      {options.map(([key, text]) => <Button key={key} type="button" role="tab" aria-selected={value === key} size="sm" variant={value === key ? "default" : "outline"} className="h-8 text-xs" onClick={() => onChange(key)}>{text}</Button>)}
    </div>
  );
}

// ─── Rentals and contracts ────────────────────────────────────────────────────

type Rental = RouterOutputs["helpServices"]["rentals"]["list"][number];
type RentalForm = { id?: number; side: "out" | "in"; contractNo: string; partyName: string; partyPhone: string; property: string; startOn: string; endOn: string; amount: string; every: "month" | "quarter" | "half" | "year"; daysBefore: number; notes: string };
const EVERY = { month: "شهري", quarter: "ربع سنوي", half: "نصف سنوي", year: "سنوي" } as const;
const STATUS: Record<Rental["status"], [string, string]> = {
  late: ["دفعات متأخرة", "text-destructive"], due: ["دفعة مستحقة قريبًا", "text-amber-700"], ending: ["ينتهي قريبًا", "text-amber-700"],
  expired: ["منتهٍ — يحتاج تجديدًا", "text-destructive"], running: ["ساري", "text-emerald-700"], ended: ["مُنهى", "text-muted-foreground"],
};
const plusYear = (day: string) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + 1); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
const newRental = (): RentalForm => ({ side: "out", contractNo: "", partyName: "", partyPhone: "", property: "", startOn: today(), endOn: plusYear(today()), amount: "", every: "month", daysBefore: 7, notes: "" });

function RentalWindow({ rental, onClose }: { rental: RentalForm; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [form, setForm] = useState(rental);
  const set = (values: Partial<RentalForm>) => setForm({ ...form, ...values });
  const save = trpc.helpServices.rentals.save.useMutation({ onSuccess: () => { toast.success("تم حفظ العقد"); void utils.helpServices.rentals.invalidate(); void utils.alerts.invalidate(); onClose(); }, onError: failed });
  const out = form.side === "out";
  return (
    <FormWindow icon={FileSignature} title={form.id ? "تعديل عقد إيجار" : "عقد إيجار جديد"} hint="سجل متابعة داخلي؛ لا يُنشئ قيودًا ولا سندات." saving={save.isPending} onClose={onClose}
      onSubmit={() => save.mutate({ ...form, amount: Number(form.amount) })}>
      <FormSection title="أطراف العقد">
        <Field label="نوع العقد"><select className={SELECT} value={form.side} onChange={e => set({ side: e.target.value as RentalForm["side"] })}><option value="out">نؤجّر لمستأجر (تحصيل)</option><option value="in">نستأجر من مؤجّر (سداد)</option></select></Field>
        <Field label="رقم العقد"><Input maxLength={60} value={form.contractNo} onChange={e => set({ contractNo: e.target.value })} /></Field>
        <Field label={out ? "اسم المستأجر" : "اسم المؤجّر"}><Input required autoFocus maxLength={200} value={form.partyName} onChange={e => set({ partyName: e.target.value })} /></Field>
        <Field label="الجوال"><Input dir="ltr" maxLength={40} value={form.partyPhone} onChange={e => set({ partyPhone: e.target.value })} /></Field>
        <Field wide label="العقار أو الوحدة"><Input maxLength={300} placeholder="مثلًا: محل رقم 3 — عمارة النخيل" value={form.property} onChange={e => set({ property: e.target.value })} /></Field>
      </FormSection>
      <FormSection title="المدة والدفعات" hint="تُحسب الدفعات من بداية العقد، دفعة في أول كل فترة حتى نهايته.">
        <Field label="بداية العقد"><DateSegmentInput value={form.startOn} onChange={startOn => set({ startOn })} standalone className="h-10 w-full" /></Field>
        <Field label="نهاية العقد"><DateSegmentInput value={form.endOn} onChange={endOn => set({ endOn })} standalone className="h-10 w-full" /></Field>
        <Field label="قيمة الدفعة"><Input required type="number" min={0} step="any" dir="ltr" value={form.amount} onChange={e => set({ amount: e.target.value })} /></Field>
        <Field label="دورية السداد"><select className={SELECT} value={form.every} onChange={e => set({ every: e.target.value as RentalForm["every"] })}>{Object.entries(EVERY).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
        <Field label="التنبيه قبل الدفعة"><select className={SELECT} value={form.daysBefore} onChange={e => set({ daysBefore: Number(e.target.value) })}>{[...new Set([0, 3, 7, 14, 30, form.daysBefore])].sort((a, b) => a - b).map(days => <option key={days} value={days}>{days === 0 ? "في يومها" : `قبلها بـ ${days} يوم`}</option>)}</select></Field>
        <Field wide label="ملاحظات"><Textarea rows={2} maxLength={4000} value={form.notes} onChange={e => set({ notes: e.target.value })} /></Field>
      </FormSection>
    </FormWindow>
  );
}

function RentalScheduleWindow({ rentalId, onClose, onEdit }: { rentalId: number; onClose: () => void; onEdit: (r: Rental) => void }) {
  const utils = trpc.useUtils();
  const { data: c } = trpc.helpServices.rentals.get.useQuery({ id: rentalId });
  const [paying, setPaying] = useState<{ dueOn: string; amount: string; paidOn: string; note: string } | null>(null);
  const after = { onSuccess: () => { void utils.helpServices.rentals.invalidate(); void utils.alerts.invalidate(); }, onError: failed };
  const pay = trpc.helpServices.rentals.pay.useMutation({ ...after, onSuccess: () => { after.onSuccess(); setPaying(null); toast.success("تم تسجيل السداد"); } });
  const unpay = trpc.helpServices.rentals.removePayment.useMutation(after);
  const end = trpc.helpServices.rentals.setEnded.useMutation(after);
  const now = today();
  return (
    <FormWindow icon={FileSignature} wide title={c ? `${c.side === "out" ? "المستأجر" : "المؤجّر"}: ${c.partyName}` : "العقد"} hint={c ? `${c.property || "—"} · من ${c.startOn} إلى ${c.endOn} · ${EVERY[c.every]} ${money(c.amount)}` : undefined}
      saving={pay.isPending} submitLabel="تسجيل السداد" disabled={!paying} onClose={onClose}
      onSubmit={() => paying && c && pay.mutate({ rentalId: c.id, dueOn: paying.dueOn, paidOn: paying.paidOn, amount: Number(paying.amount), note: paying.note })}
      footer={c && <>
        <span className={`text-sm font-semibold ${STATUS[c.status][1]}`}>{STATUS[c.status][0]}</span>
        <span className="text-xs text-muted-foreground">المسدد {money(c.paid)} من {money(c.total)}{c.lateAmount > 0 && ` · المتأخر ${money(c.lateAmount)}`}</span>
        <Button type="button" size="sm" variant="outline" className="mr-auto h-8 text-xs" onClick={() => onEdit(c)}>تعديل العقد</Button>
        <Button type="button" size="sm" variant="outline" className="h-8 text-xs" disabled={end.isPending} onClick={() => end.mutate({ id: c.id, ended: !c.endedAt })}>{c.endedAt ? "إعادة فتح العقد" : "إنهاء العقد"}</Button>
      </>}>
      {paying && (
        <FormSection title={`سداد دفعة ${paying.dueOn}`}>
          <Field label="المبلغ"><Input required autoFocus type="number" min={0.01} step="any" dir="ltr" value={paying.amount} onChange={e => setPaying({ ...paying, amount: e.target.value })} /></Field>
          <Field label="تاريخ السداد"><DateSegmentInput value={paying.paidOn} onChange={paidOn => setPaying({ ...paying, paidOn })} standalone className="h-10 w-full" /></Field>
          <Field wide label="ملاحظة (اختيارية)"><Input maxLength={300} placeholder="مثلًا: تحويل بنكي" value={paying.note} onChange={e => setPaying({ ...paying, note: e.target.value })} /></Field>
        </FormSection>
      )}
      <ListTable heads={["الاستحقاق", "القيمة", "المسدد", "المتبقي", "الحالة", "السداد", ""]} empty={!c ? "جارٍ التحميل..." : !c.schedule.length && "لا توجد دفعات"}>
        {c?.schedule.map(due => {
          const own = c.payments.filter(p => p.dueOn === due.dueOn);
          const state = due.left <= 0.004 ? ["مسددة", "text-emerald-700"] : due.dueOn < now ? ["متأخرة", "text-destructive"] : due.dueOn === now ? ["اليوم", "text-amber-700"] : ["قادمة", "text-muted-foreground"];
          return (
            <tr key={due.dueOn} className="border-t align-top">
              <td className="whitespace-nowrap p-2 font-mono">{due.dueOn}</td><td className="p-2 font-mono">{money(due.amount)}</td><td className="p-2 font-mono">{money(due.paid)}</td>
              <td className="p-2 font-mono">{money(due.left)}</td><td className={`whitespace-nowrap p-2 font-semibold ${state[1]}`}>{state[0]}</td>
              <td className="p-2">{own.map(p => (
                <div key={p.id} className="flex items-center gap-2 whitespace-nowrap"><span className="font-mono">{p.paidOn}</span><span className="font-mono">{money(p.amount)}</span>{p.note && <span className="text-muted-foreground">{p.note}</span>}
                  <button type="button" className="text-destructive underline-offset-2 hover:underline" disabled={unpay.isPending} onClick={() => { if (window.confirm("حذف هذا السداد؟")) unpay.mutate({ id: p.id }); }}>حذف</button></div>
              ))}</td>
              <td className="p-2">{due.left > 0.004 && !c.endedAt && <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => setPaying({ dueOn: due.dueOn, amount: String(due.left), paidOn: now, note: "" })}>سداد</Button>}</td>
            </tr>
          );
        })}
      </ListTable>
    </FormWindow>
  );
}

export function RentalsPage() {
  const utils = trpc.useUtils();
  const { data, error } = trpc.helpServices.rentals.list.useQuery(undefined, { staleTime: 0 });
  const [show, setShow] = useState<"open" | "late" | "out" | "in" | "ended">("open");
  const [search, setSearch] = useState("");
  const [edit, setEdit] = useState<RentalForm | null>(null);
  const [opened, setOpened] = useState<number | null>(null);
  const remove = trpc.helpServices.rentals.remove.useMutation({ onSuccess: () => { void utils.helpServices.rentals.invalidate(); void utils.alerts.invalidate(); }, onError: failed });
  const q = search.trim().toLowerCase();
  const rows = data?.filter(r => (show === "ended" ? !!r.endedAt : !r.endedAt && (show === "open" || (show === "late" ? r.lateCount > 0 || r.status === "expired" : r.side === show))))
    .filter(r => !q || [r.partyName, r.property, r.contractNo, r.partyPhone].some(v => v.toLowerCase().includes(q)));
  const late = data?.filter(r => !r.endedAt).reduce((sum, r) => sum + r.lateAmount, 0) ?? 0;
  const toForm = (r: Rental): RentalForm => ({ id: r.id, side: r.side, contractNo: r.contractNo, partyName: r.partyName, partyPhone: r.partyPhone, property: r.property, startOn: r.startOn, endOn: r.endOn, amount: String(r.amount), every: r.every, daysBefore: r.daysBefore, notes: r.notes });
  return (
    <Screen icon={FileSignature} title="الإيجارات والعقود" hint="عقود الإيجار ودفعاتها ومواعيد انتهائها. تظهر الدفعات المستحقة والعقود القريبة من الانتهاء في جرس التنبيهات."
      tools={<>
        <Button size="sm" className="h-8 gap-1 text-xs" onClick={() => setEdit(newRental())}><Plus className="h-3.5 w-3.5" />عقد جديد</Button>
        <div className="relative w-56"><Search className="pointer-events-none absolute right-2 top-2 h-4 w-4 text-muted-foreground" /><Input aria-label="بحث في العقود" placeholder="بحث بالاسم أو العقار أو الرقم" className="h-8 pr-8 text-xs" value={search} onChange={e => setSearch(e.target.value)} /></div>
        {late > 0 && <span className="text-xs font-semibold text-destructive">إجمالي المتأخر {money(late)}</span>}
        <Tabs label="تصفية العقود" value={show} onChange={setShow} options={[["open", "السارية"], ["late", "المتأخرة والمنتهية"], ["out", "نؤجّرها"], ["in", "نستأجرها"], ["ended", "المُنهاة"]]} />
      </>}>
      <ListTable heads={["الطرف", "العقار", "المدة", "الدفعة", "الدفعة القادمة", "المتأخر", "الحالة", ""]} empty={!rows?.length && (error?.message ?? (data ? "لا توجد عقود" : "جارٍ التحميل..."))}>
        {rows?.map(r => (
          <tr key={r.id} className="cursor-pointer border-t hover:bg-muted/40" onDoubleClick={() => setOpened(r.id)}>
            <td className="p-2"><div className="font-semibold">{r.partyName}</div><div className="text-muted-foreground">{r.side === "out" ? "مستأجر" : "مؤجّر"}{r.contractNo && ` · عقد ${r.contractNo}`}{r.partyPhone && ` · ${r.partyPhone}`}</div></td>
            <td className="p-2">{r.property || "—"}</td>
            <td className="whitespace-nowrap p-2 font-mono">{r.startOn}<div className="text-muted-foreground">{r.endOn}</div></td>
            <td className="whitespace-nowrap p-2"><span className="font-mono">{money(r.amount)}</span><div className="text-muted-foreground">{EVERY[r.every]}</div></td>
            <td className="whitespace-nowrap p-2">{r.nextDue ? <><span className="font-mono">{r.nextDue}</span><div className="text-muted-foreground">{r.daysToNext === 0 ? "اليوم" : `بعد ${r.daysToNext} يوم`}</div></> : "—"}</td>
            <td className={`whitespace-nowrap p-2 font-mono ${r.lateAmount > 0 ? "font-semibold text-destructive" : ""}`}>{r.lateAmount > 0 ? `${money(r.lateAmount)} (${r.lateCount})` : "—"}</td>
            <td className={`whitespace-nowrap p-2 font-semibold ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</td>
            <td className="whitespace-nowrap p-2">
              <Button size="sm" variant="outline" className="ml-1 h-7 text-xs" onClick={() => setOpened(r.id)}>الدفعات</Button>
              <Button size="sm" variant="outline" className="ml-1 h-7 text-xs" onClick={() => setEdit(toForm(r))}>تعديل</Button>
              <Button size="sm" variant="outline" className="h-7 text-xs" disabled={remove.isPending} onClick={() => { if (window.confirm(`حذف عقد ${r.partyName} ودفعاته؟`)) remove.mutate({ id: r.id }); }}>حذف</Button>
            </td>
          </tr>
        ))}
      </ListTable>
      {edit && <RentalWindow rental={edit} onClose={() => setEdit(null)} />}
      {opened !== null && <RentalScheduleWindow rentalId={opened} onClose={() => setOpened(null)} onEdit={r => { setOpened(null); setEdit(toForm(r)); }} />}
    </Screen>
  );
}

// ─── Customer follow-up ───────────────────────────────────────────────────────

type Followup = RouterOutputs["helpServices"]["followups"]["list"][number];
type FollowupForm = { id?: number; customerId: number | null; contactOn: string; kind: Followup["kind"]; note: string; nextOn: string | null };
const KINDS: Record<Followup["kind"], string> = { call: "اتصال", visit: "زيارة", whatsapp: "واتساب", email: "بريد إلكتروني", meeting: "اجتماع", other: "أخرى" };

function FollowupWindow({ followup, onClose }: { followup: FollowupForm; onClose: () => void }) {
  const utils = trpc.useUtils();
  const { data: customers = [] } = trpc.customers.list.useQuery();
  const [form, setForm] = useState(followup);
  const set = (values: Partial<FollowupForm>) => setForm({ ...form, ...values });
  const save = trpc.helpServices.followups.save.useMutation({ onSuccess: () => { toast.success("تم حفظ المتابعة"); void utils.helpServices.followups.invalidate(); void utils.alerts.invalidate(); onClose(); }, onError: failed });
  return (
    <FormWindow icon={UserSearch} title={form.id ? "تعديل متابعة" : "تسجيل متابعة"} hint="ما تم مع العميل، وموعد التواصل التالي إن وُجد؛ يظهر الموعد في جرس التنبيهات." saving={save.isPending} onClose={onClose}
      onSubmit={() => { if (!form.customerId) { toast.error("اختر العميل"); return; } save.mutate({ ...form, customerId: form.customerId }); }}>
      <FormSection title="التواصل">
        <Field label="العميل"><select required autoFocus className={SELECT} value={form.customerId ?? ""} onChange={e => set({ customerId: Number(e.target.value) || null })}><option value="">اختر العميل</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="طريقة التواصل"><select className={SELECT} value={form.kind} onChange={e => set({ kind: e.target.value as Followup["kind"] })}>{Object.entries(KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
        <Field label="تاريخ التواصل"><DateSegmentInput value={form.contactOn} onChange={contactOn => set({ contactOn })} standalone className="h-10 w-full" /></Field>
        <Field label="المتابعة التالية">
          <div className="flex items-center gap-2">
            <input type="checkbox" aria-label="تحديد موعد متابعة تالية" checked={!!form.nextOn} onChange={e => set({ nextOn: e.target.checked ? form.contactOn : null })} />
            {form.nextOn ? <DateSegmentInput value={form.nextOn} onChange={nextOn => set({ nextOn })} standalone className="h-10 w-full" /> : <span className="text-xs text-muted-foreground">بلا موعد</span>}
          </div>
        </Field>
        <Field wide label="ما تم"><Textarea required rows={4} maxLength={4000} placeholder="مثلًا: طلب عرض سعر لـ 50 كرتونة، وعد بالرد يوم الأحد" value={form.note} onChange={e => set({ note: e.target.value })} /></Field>
      </FormSection>
    </FormWindow>
  );
}

export function FollowupsPage() {
  const utils = trpc.useUtils();
  const { user } = useAuth();
  const admin = user?.role === "admin" || user?.role === "superadmin";
  const [show, setShow] = useState<"planned" | "log">("planned");
  const [customerId, setCustomerId] = useState<number | null>(null);
  const { data: customers = [] } = trpc.customers.list.useQuery();
  const planned = trpc.helpServices.followups.planned.useQuery(undefined, { enabled: show === "planned", staleTime: 0 });
  const log = trpc.helpServices.followups.list.useQuery(customerId ? { customerId } : undefined, { enabled: show === "log", staleTime: 0 });
  const [edit, setEdit] = useState<FollowupForm | null>(null);
  const after = { onSuccess: () => { void utils.helpServices.followups.invalidate(); void utils.alerts.invalidate(); }, onError: failed };
  const setDone = trpc.helpServices.followups.setDone.useMutation(after);
  const remove = trpc.helpServices.followups.remove.useMutation(after);
  const query = show === "planned" ? planned : log;
  const rows = query.data;
  const fresh = (): FollowupForm => ({ customerId, contactOn: today(), kind: "call", note: "", nextOn: null });
  const when = (f: Followup): [string, string] => f.days === null ? ["", ""] : f.days < 0 ? [`متأخر ${-f.days} يوم`, "text-destructive"] : f.days === 0 ? ["اليوم", "text-destructive"] : [`بعد ${f.days} يوم`, f.days <= 2 ? "text-amber-700" : "text-muted-foreground"];
  return (
    <Screen icon={UserSearch} title="متابعة العملاء" hint="سجل التواصل مع العملاء ومواعيد المتابعة القادمة. يظهر موعد المتابعة في جرس التنبيهات يوم حلوله."
      tools={<>
        <Button size="sm" className="h-8 gap-1 text-xs" onClick={() => setEdit(fresh())}><Plus className="h-3.5 w-3.5" />تسجيل متابعة</Button>
        {show === "log" && <select aria-label="العميل" className="h-8 w-56 rounded-md border border-input bg-background px-2 text-xs" value={customerId ?? ""} onChange={e => setCustomerId(Number(e.target.value) || null)}><option value="">كل العملاء</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
        <Tabs label="عرض المتابعات" value={show} onChange={setShow} options={[["planned", "المواعيد القادمة"], ["log", "سجل التواصل"]]} />
      </>}>
      <ListTable heads={show === "planned" ? ["الموعد", "", "العميل", "آخر تواصل", "سجّلها", ""] : ["التاريخ", "الطريقة", "العميل", "ما تم", "المتابعة التالية", "سجّلها", ""]}
        empty={!rows?.length && (query.error?.message ?? (rows ? (show === "planned" ? "لا توجد مواعيد متابعة قادمة" : "لا يوجد تواصل مسجّل") : "جارٍ التحميل..."))}>
        {rows?.map(f => {
          const [text, colour] = when(f);
          const mine = admin || f.createdBy === user?.id;
          const wa = f.phone.replace(/\D/g, "");
          return (
            <tr key={f.id} className="border-t align-top">
              {show === "planned" ? <>
                <td className="whitespace-nowrap p-2 font-mono">{f.nextOn}</td><td className={`whitespace-nowrap p-2 font-semibold ${colour}`}>{text}</td>
                <td className="p-2 font-semibold">{f.customer}</td>
                <td className="p-2"><span className="text-muted-foreground">{f.contactOn} · {KINDS[f.kind]}:</span> {f.note}</td>
              </> : <>
                <td className="whitespace-nowrap p-2 font-mono">{f.contactOn}</td><td className="whitespace-nowrap p-2">{KINDS[f.kind]}</td>
                <td className="p-2 font-semibold">{f.customer}</td><td className="max-w-md whitespace-pre-wrap p-2">{f.note}</td>
                <td className="whitespace-nowrap p-2">{f.nextOn ? <><span className="font-mono">{f.nextOn}</span>{f.nextDone ? <div className="text-emerald-700">تمت</div> : <div className={colour}>{text}</div>}</> : "—"}</td>
              </>}
              <td className="p-2 text-muted-foreground">{f.by ?? "—"}</td>
              <td className="whitespace-nowrap p-2">
                {wa && <Button size="sm" variant="outline" className="ml-1 h-7 text-xs" onClick={() => window.open(`https://wa.me/${wa}`, "_blank", "noopener")}>واتساب</Button>}
                {f.nextOn && <Button size="sm" variant="outline" className="ml-1 h-7 text-xs" disabled={setDone.isPending} onClick={() => setDone.mutate({ id: f.id, done: !f.nextDone })}>{f.nextDone ? "إعادة فتح" : "تمت المتابعة"}</Button>}
                {show === "planned" && <Button size="sm" variant="outline" className="ml-1 h-7 text-xs" onClick={() => setEdit({ customerId: f.customerId, contactOn: today(), kind: "call", note: "", nextOn: null })}>تسجيل تواصل</Button>}
                {mine && <Button size="sm" variant="outline" className="ml-1 h-7 text-xs" onClick={() => setEdit({ id: f.id, customerId: f.customerId, contactOn: f.contactOn, kind: f.kind, note: f.note, nextOn: f.nextOn })}>تعديل</Button>}
                {mine && <Button size="sm" variant="outline" className="h-7 text-xs" disabled={remove.isPending} onClick={() => { if (window.confirm("حذف هذه المتابعة؟")) remove.mutate({ id: f.id }); }}>حذف</Button>}
              </td>
            </tr>
          );
        })}
      </ListTable>
      {edit && <FollowupWindow followup={edit} onClose={() => setEdit(null)} />}
    </Screen>
  );
}

// ─── Notes ────────────────────────────────────────────────────────────────────

type Note = RouterOutputs["helpServices"]["notes"]["list"][number];
type NoteForm = { id?: number; title: string; body: string; color: Note["color"]; pinned: boolean; shared: boolean };
const COLORS: Record<Note["color"], [string, string]> = {
  yellow: ["أصفر", "bg-amber-50 border-amber-200 dark:bg-amber-500/10"], blue: ["أزرق", "bg-sky-50 border-sky-200 dark:bg-sky-500/10"], green: ["أخضر", "bg-emerald-50 border-emerald-200 dark:bg-emerald-500/10"],
  rose: ["وردي", "bg-rose-50 border-rose-200 dark:bg-rose-500/10"], grey: ["رمادي", "bg-muted/40 border-border"],
};

function NoteWindow({ note, onClose }: { note: NoteForm; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [form, setForm] = useState(note);
  const set = (values: Partial<NoteForm>) => setForm({ ...form, ...values });
  const save = trpc.helpServices.notes.save.useMutation({ onSuccess: () => { toast.success("تم حفظ الملاحظة"); void utils.helpServices.notes.invalidate(); onClose(); }, onError: failed });
  return (
    <FormWindow icon={StickyNote} title={form.id ? "تعديل ملاحظة" : "ملاحظة جديدة"} saving={save.isPending} onClose={onClose} onSubmit={() => save.mutate(form)}>
      <FormSection title="الملاحظة">
        <Field wide label="العنوان"><Input autoFocus maxLength={200} value={form.title} onChange={e => set({ title: e.target.value })} /></Field>
        <Field wide label="النص"><Textarea rows={8} maxLength={20000} value={form.body} onChange={e => set({ body: e.target.value })} /></Field>
        <Field label="اللون"><select className={SELECT} value={form.color} onChange={e => set({ color: e.target.value as Note["color"] })}>{Object.entries(COLORS).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}</select></Field>
        <div className="space-y-2 pt-6 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={form.pinned} onChange={e => set({ pinned: e.target.checked })} />تثبيت في الأعلى</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={form.shared} onChange={e => set({ shared: e.target.checked })} />مشاركة مع كل من له صلاحية الملاحظات</label>
        </div>
      </FormSection>
    </FormWindow>
  );
}

export function NotesPage() {
  const utils = trpc.useUtils();
  const { user } = useAuth();
  const admin = user?.role === "admin" || user?.role === "superadmin";
  const { data, error } = trpc.helpServices.notes.list.useQuery(undefined, { staleTime: 0 });
  const [show, setShow] = useState<"all" | "mine" | "shared">("all");
  const [search, setSearch] = useState("");
  const [edit, setEdit] = useState<NoteForm | null>(null);
  const remove = trpc.helpServices.notes.remove.useMutation({ onSuccess: () => { void utils.helpServices.notes.invalidate(); }, onError: failed });
  const pin = trpc.helpServices.notes.save.useMutation({ onSuccess: () => { void utils.helpServices.notes.invalidate(); }, onError: failed });
  const q = search.trim().toLowerCase();
  const notes = data?.filter(n => (show === "all" || (show === "mine" ? n.mine : n.shared)) && (!q || `${n.title} ${n.body}`.toLowerCase().includes(q)));
  return (
    <Screen icon={StickyNote} title="الملاحظات" hint="ملاحظاتك الداخلية. المشتركة يراها كل من له صلاحية الملاحظات، وغير المشتركة لا يراها إلا كاتبها والمدير."
      tools={<>
        <Button size="sm" className="h-8 gap-1 text-xs" onClick={() => setEdit({ title: "", body: "", color: "yellow", pinned: false, shared: false })}><Plus className="h-3.5 w-3.5" />ملاحظة جديدة</Button>
        <div className="relative w-56"><Search className="pointer-events-none absolute right-2 top-2 h-4 w-4 text-muted-foreground" /><Input aria-label="بحث في الملاحظات" placeholder="بحث" className="h-8 pr-8 text-xs" value={search} onChange={e => setSearch(e.target.value)} /></div>
        <Tabs label="عرض الملاحظات" value={show} onChange={setShow} options={[["all", "الكل"], ["mine", "ملاحظاتي"], ["shared", "المشتركة"]]} />
      </>}>
      {!notes?.length ? <p className="rounded-xl border bg-card p-8 text-center text-xs text-muted-foreground">{error?.message ?? (data ? "لا توجد ملاحظات" : "جارٍ التحميل...")}</p> : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {notes.map(n => {
            const mine = admin || n.mine;
            return (
              <article key={n.id} className={`flex min-h-36 flex-col rounded-xl border p-3 ${COLORS[n.color][1]}`}>
                <div className="flex items-start gap-2">
                  <h3 className="flex-1 text-sm font-semibold">{n.title || "بلا عنوان"}</h3>
                  {n.pinned && <Pin className="h-3.5 w-3.5 shrink-0 text-primary" aria-label="مثبتة" />}
                  {n.shared && <Users className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label="مشتركة" />}
                </div>
                <p className="mt-2 line-clamp-6 flex-1 whitespace-pre-wrap text-xs leading-relaxed">{n.body}</p>
                <div className="mt-3 flex items-center gap-1 text-[11px] text-muted-foreground">
                  <span className="ml-auto">{n.by ?? "—"} · {new Date(n.updatedAt).toLocaleDateString("en-CA")}</span>
                  {mine && <>
                    <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" disabled={pin.isPending} onClick={() => pin.mutate({ id: n.id, title: n.title, body: n.body, color: n.color, shared: n.shared, pinned: !n.pinned })}>{n.pinned ? "إلغاء التثبيت" : "تثبيت"}</Button>
                    <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" onClick={() => setEdit({ id: n.id, title: n.title, body: n.body, color: n.color, pinned: n.pinned, shared: n.shared })}>تعديل</Button>
                    <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px] text-destructive" disabled={remove.isPending} onClick={() => { if (window.confirm("حذف الملاحظة؟")) remove.mutate({ id: n.id }); }}>حذف</Button>
                  </>}
                </div>
              </article>
            );
          })}
        </div>
      )}
      {edit && <NoteWindow note={edit} onClose={() => setEdit(null)} />}
    </Screen>
  );
}

// ─── Internal communication (the same messages as the chat bubble) ───────────

export function InternalChatPage() {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const { data: people = [] } = trpc.chat.listUsers.useQuery();
  const { data: recent = [] } = trpc.chat.recentConversations.useQuery(undefined, { refetchInterval: 5000 });
  const { data: unread = [] } = trpc.chat.unreadCount.useQuery(undefined, { refetchInterval: 5000 });
  const [withId, setWithId] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const talk = trpc.chat.getConversation.useQuery({ withUserId: withId ?? 0, limit: 200 }, { enabled: !!withId, refetchInterval: 3000 });
  const markRead = trpc.chat.markRead.useMutation({ onSuccess: () => { void utils.chat.unreadCount.invalidate(); } });
  const send = trpc.chat.send.useMutation({ onSuccess: () => { setText(""); void utils.chat.getConversation.invalidate(); void utils.chat.recentConversations.invalidate(); }, onError: failed });
  const end = useRef<HTMLDivElement>(null);
  const unreadOf = (id: number) => Number(unread.find(u => u.senderId === id)?.count ?? 0);
  const others = useMemo(() => {
    const q = search.trim().toLowerCase();
    const last = (id: number) => recent.find(r => r.other_user === id);
    return people.filter(p => p.id !== user?.id && (!q || p.name.toLowerCase().includes(q)))
      .sort((a, b) => String(last(b.id)?.created_at ?? "").localeCompare(String(last(a.id)?.created_at ?? "")) || a.name.localeCompare(b.name));
  }, [people, recent, search, user?.id]);
  useEffect(() => { if (withId && unreadOf(withId) > 0) markRead.mutate({ fromUserId: withId }); }, [withId, talk.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [talk.data?.length, withId]);
  const other = people.find(p => p.id === withId);
  return (
    <Screen icon={MessagesSquare} title="التواصل الداخلي" hint="مراسلة المستخدمين داخل المؤسسة. هي نفس الرسائل التي تظهر في فقاعة المحادثة أسفل الشاشة.">
      <div className="grid h-[min(70vh,640px)] grid-cols-[minmax(200px,260px)_1fr] overflow-hidden rounded-xl border">
        <aside className="flex min-h-0 flex-col border-l bg-muted/20">
          <div className="border-b p-2"><Input aria-label="بحث عن مستخدم" placeholder="بحث عن مستخدم" className="h-8 text-xs" value={search} onChange={e => setSearch(e.target.value)} /></div>
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {others.map(p => {
              const last = recent.find(r => r.other_user === p.id); const count = unreadOf(p.id);
              return (
                <li key={p.id}><button type="button" aria-current={withId === p.id} onClick={() => setWithId(p.id)} className={`flex w-full items-start gap-2 px-3 py-2 text-right text-xs hover:bg-muted ${withId === p.id ? "bg-primary/10" : ""}`}>
                  <span className="min-w-0 flex-1"><span className="block font-semibold">{p.name}</span>{last && <span className="block truncate text-muted-foreground">{last.content}</span>}</span>
                  {count > 0 && <span className="rounded-full bg-primary px-1.5 text-[10px] text-primary-foreground">{count}</span>}
                </button></li>
              );
            })}
            {!others.length && <li className="p-4 text-center text-xs text-muted-foreground">لا يوجد مستخدمون آخرون</li>}
          </ul>
        </aside>
        <section className="flex min-h-0 flex-col">
          {!other ? <p className="m-auto text-sm text-muted-foreground">اختر مستخدمًا لبدء المحادثة</p> : <>
            <header className="border-b px-4 py-2 text-sm font-semibold">{other.name}</header>
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
              {(talk.data ?? []).map(m => {
                const mine = m.senderId === user?.id;
                return (
                  <div key={m.id} className={`flex ${mine ? "justify-start" : "justify-end"}`}>
                    <div className={`max-w-[75%] rounded-2xl px-3 py-2 text-sm ${mine ? "bg-primary text-primary-foreground" : "bg-muted"}`}>
                      <p className="whitespace-pre-wrap break-words">{m.content}</p>
                      <p className="mt-1 text-[10px] opacity-70">{new Date(m.createdAt).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}</p>
                    </div>
                  </div>
                );
              })}
              {talk.data && !talk.data.length && <p className="text-center text-xs text-muted-foreground">لا توجد رسائل بعد</p>}
              <div ref={end} />
            </div>
            <form className="flex gap-2 border-t p-2" onSubmit={e => { e.preventDefault(); if (text.trim() && withId) send.mutate({ receiverId: withId, content: text }); }}>
              <Input aria-label="نص الرسالة" placeholder="اكتب رسالة" maxLength={2000} value={text} onChange={e => setText(e.target.value)} />
              <Button type="submit" size="sm" className="gap-1" disabled={send.isPending || !text.trim()}><Send className="h-3.5 w-3.5" />إرسال</Button>
            </form>
          </>}
        </section>
      </div>
    </Screen>
  );
}
