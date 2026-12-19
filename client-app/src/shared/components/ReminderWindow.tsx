import { useState, type ReactNode } from "react";
import { BellRing, HandCoins } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/core/ui/input";
import DateSegmentInput from "@/shared/components/DateSegmentInput";
import { FormSection, FormWindow } from "@/shared/components/FormWindow";
import { trpc } from "@/shared/lib/trpc";

export type ReminderForm = { id?: number; kind: "promise" | "task"; title: string; customerId: number | null; amount: string; dueOn: string; daysBefore: number; repeat: "none" | "week" | "month" | "year"; forUserId: number | null };
export const REPEATS = { none: "مرة واحدة", week: "كل أسبوع", month: "كل شهر", year: "كل سنة" };
export const newReminder = (kind: ReminderForm["kind"], customerId: number | null = null): ReminderForm => ({ kind, title: "", customerId, amount: "", dueOn: new Date().toLocaleDateString("en-CA"), daysBefore: 0, repeat: "none", forUserId: null });

/** «يوم واحد، يومان، 3 أيام، 11 يومًا». */
const dayCount = (n: number) => (n === 1 ? "يوم واحد" : n === 2 ? "يومان" : n <= 10 ? `${n} أيام` : `${n} يومًا`);
const SELECT = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";
const Field = ({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) => <label className={`block space-y-1.5 text-sm ${wide ? "col-span-2" : ""}`}><span>{label}</span>{children}</label>;

export default function ReminderWindow({ reminder, onClose }: { reminder: ReminderForm; onClose: () => void }) {
  const utils = trpc.useUtils();
  const { data: customers = [] } = trpc.customers.list.useQuery();
  const { data: people = [] } = trpc.reminders.people.useQuery();
  const [form, setForm] = useState(reminder);
  const set = (values: Partial<ReminderForm>) => setForm({ ...form, ...values });
  const promise = form.kind === "promise";
  const save = trpc.reminders.save.useMutation({ onSuccess: () => { toast.success("تم حفظ التذكير"); void utils.reminders.invalidate(); void utils.alerts.invalidate(); onClose(); }, onError: e => toast.error(e.message) });
  return (
    <FormWindow icon={promise ? HandCoins : BellRing} title={promise ? "وعد بالسداد" : "تذكير بعمل"} hint={promise ? "يذكّرك بمطالبة العميل في اليوم الذي وعد بالسداد فيه، ويُغلق تلقائيًا عند سداده." : undefined} saving={save.isPending} onClose={onClose} onSubmit={() => save.mutate({ ...form, amount: Number(form.amount) || null })}>
      <FormSection title={promise ? "الوعد" : "العمل"}>
        {!promise && <Field wide label="التذكير"><Input required autoFocus maxLength={300} placeholder="مثلًا: تجديد رخصة البلدية" value={form.title} onChange={e => set({ title: e.target.value })} /></Field>}
        <Field label={promise ? "العميل" : "العميل (اختياري)"}><select required={promise} className={SELECT} value={form.customerId ?? ""} onChange={e => set({ customerId: Number(e.target.value) || null })}><option value="">{promise ? "اختر العميل" : "بدون عميل"}</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        {promise && <Field label="المبلغ (فارغ = أي دفعة)"><Input type="number" min={0.01} step="any" dir="ltr" value={form.amount} onChange={e => set({ amount: e.target.value })} /></Field>}
        <Field label={promise ? "موعد السداد" : "الموعد"}><DateSegmentInput value={form.dueOn} onChange={dueOn => set({ dueOn })} standalone className="h-10 w-full" /></Field>
        <Field label="التذكير"><select className={SELECT} value={form.daysBefore} onChange={e => set({ daysBefore: Number(e.target.value) })}>{[...new Set([0, 1, 2, 3, 7, 14, 30, form.daysBefore])].sort((a, b) => a - b).map(days => <option key={days} value={days}>{days === 0 ? "في اليوم نفسه" : days === 1 ? "قبله بيوم" : `قبله بـ ${dayCount(days)}`}</option>)}</select></Field>
        {!promise && <Field label="التكرار"><select className={SELECT} value={form.repeat} onChange={e => set({ repeat: e.target.value as ReminderForm["repeat"] })}>{Object.entries(REPEATS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>}
        <Field label="يظهر لـ"><select className={SELECT} value={form.forUserId ?? ""} onChange={e => set({ forUserId: Number(e.target.value) || null })}><option value="">{promise ? "كل من له صلاحية العملاء" : "الجميع"}</option>{people.map(p => <option key={p.id} value={p.id}>{p.name} والمدير</option>)}</select></Field>
        {promise && <Field wide label="ملاحظة (اختياري)"><Input maxLength={300} value={form.title} onChange={e => set({ title: e.target.value })} /></Field>}
      </FormSection>
    </FormWindow>
  );
}
