import { useState } from "react";
import { BellRing, HandCoins, Plus } from "lucide-react";
import { Button } from "@/core/ui/button";
import { FormTitle, ListTable } from "@/shared/components/FormWindow";
import ReminderWindow, { newReminder, REPEATS, type ReminderForm } from "@/shared/components/ReminderWindow";
import { trpc, type RouterOutputs } from "@/shared/lib/trpc";
import { toast } from "sonner";

type Reminder = RouterOutputs["reminders"]["list"][number];
const money = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });
const when = (r: Reminder): [text: string, colour: string] => r.kept ? ["اتسدد", "text-emerald-700"] : r.done ? ["خلص", "text-muted-foreground"]
  : r.days < 0 ? [`متأخر ${-r.days} يوم`, "text-destructive"] : r.days === 0 ? ["النهارده", "text-destructive"] : [`بعد ${r.days} يوم`, r.days <= r.daysBefore ? "text-amber-700" : "text-muted-foreground"];

/** Customers' promises to pay and other work to be reminded of. What is due shows in the bell. */
export default function RemindersPage() {
  const utils = trpc.useUtils();
  const { data, error } = trpc.reminders.list.useQuery(undefined, { staleTime: 0 });
  const [show, setShow] = useState<"open" | "promise" | "task" | "done">("open");
  const [edit, setEdit] = useState<ReminderForm | null>(null);
  const after = { onSuccess: () => { void utils.reminders.invalidate(); void utils.alerts.invalidate(); }, onError: (e: { message: string }) => { toast.error(e.message); } };
  const setDone = trpc.reminders.setDone.useMutation(after);
  const remove = trpc.reminders.remove.useMutation(after);
  const closed = (r: Reminder) => r.done || r.kept;
  const rows = data?.filter(r => (show === "done" ? closed(r) : !closed(r) && (show === "open" || r.kind === show)));
  const act = "ml-1 h-7 text-xs";
  return (
    <div className="p-4" dir="rtl">
      <div className="mx-auto w-full max-w-6xl rounded-2xl border border-border bg-card shadow-lg">
        <div className="border-b px-6 py-4"><FormTitle icon={BellRing} title={<h2 className="text-xl font-semibold leading-none">التذكيرات ووعود السداد</h2>} hint="بتظهر في الجرس يوم ميعادها، وفي تقرير التنبيهات على تليجرام. الوعد بيتقفل لوحده لما العميل يسدد بسند قبض." /></div>
        <div className="space-y-4 px-6 py-5">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" className="h-8 gap-1 text-xs" onClick={() => setEdit(newReminder("promise"))}><HandCoins className="h-3.5 w-3.5" />وعد بالسداد</Button>
            <Button size="sm" variant="outline" className="h-8 gap-1 text-xs" onClick={() => setEdit(newReminder("task"))}><Plus className="h-3 w-3" />تذكير بعمل</Button>
            <div role="tablist" className="mr-auto flex gap-1">{([["open", "الكل"], ["promise", "وعود السداد"], ["task", "الأعمال"], ["done", "اللي خلص"]] as const).map(([key, label]) => <Button key={key} type="button" role="tab" aria-selected={show === key} size="sm" variant={show === key ? "default" : "outline"} className="h-8 text-xs" onClick={() => setShow(key)}>{label}</Button>)}</div>
          </div>
          <ListTable heads={["الميعاد", "", "التذكير", "المبلغ", "لمين", ""]} empty={!rows?.length && (error?.message ?? (data ? "مفيش تذكيرات" : "جاري التحميل..."))}>
            {rows?.map(r => {
              const [text, colour] = when(r);
              return (
                <tr key={r.id} className="border-t"><td className="whitespace-nowrap p-2 font-mono">{r.dueOn}</td><td className={`whitespace-nowrap p-2 font-semibold ${colour}`}>{text}</td>
                  <td className="p-2">{r.kind === "promise" && <span className="font-semibold">{r.customer} وعد بالسداد</span>}{r.kind === "promise" && r.title && <div className="text-muted-foreground">{r.title}</div>}{r.kind === "task" && <><span className="font-semibold">{r.title}</span>{r.customer && <div className="text-muted-foreground">{r.customer}</div>}{r.repeat !== "none" && <div className="text-muted-foreground">{REPEATS[r.repeat]}</div>}</>}</td>
                  <td className="p-2 font-mono">{r.amount !== null && money(r.amount)}{!r.kept && r.paid > 0 && <div className="text-emerald-700">دفع {money(r.paid)}</div>}</td><td className="p-2">{r.forUser ?? "الكل"}</td>
                  <td className="whitespace-nowrap p-2">
                    {r.whatsappUrl && <Button size="sm" variant="outline" className={act} onClick={() => window.open(r.whatsappUrl, "_blank", "noopener")}>مطالبة واتساب</Button>}
                    {!r.kept && <Button size="sm" variant="outline" className={act} disabled={setDone.isPending} onClick={() => setDone.mutate({ id: r.id, done: !r.done })}>{r.done ? "رجّعه" : "خلص"}</Button>}
                    {!closed(r) && <Button size="sm" variant="outline" className={act} onClick={() => setEdit({ ...r, amount: r.amount === null ? "" : String(r.amount) })}>{r.kind === "promise" ? "تعديل أو تأجيل" : "تعديل"}</Button>}
                    <Button size="sm" variant="outline" className={act} disabled={remove.isPending} onClick={() => { if (window.confirm("حذف التذكير؟")) remove.mutate({ id: r.id }); }}>حذف</Button>
                  </td></tr>
              );
            })}
          </ListTable>
        </div>
      </div>
      {edit && <ReminderWindow reminder={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}
