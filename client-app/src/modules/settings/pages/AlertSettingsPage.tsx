import { useState, type ReactNode } from "react";
import { Bell } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/core/ui/input";
import { Switch } from "@/core/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/core/ui/tabs";
import { FormPage, FormSection } from "@/shared/components/FormWindow";
import { trpc } from "@/shared/lib/trpc";

type Key = "reminder" | "stock" | "expiry" | "receivable" | "payable" | "credit" | "depreciation" | "payroll";
/** A monthly reminder's day (0: the month's last) and time. */
const MONTHLY: Partial<Record<Key, ["depreciationDay" | "payrollDay", "depreciationTime" | "payrollTime"]>> = { depreciation: ["depreciationDay", "depreciationTime"], payroll: ["payrollDay", "payrollTime"] };
const DAYS = [{ value: 0, label: "آخر يوم في الشهر" }, ...Array.from({ length: 28 }, (_, i) => ({ value: i + 1, label: `يوم ${i + 1}` }))];
type DaysKey = "expiryDays" | "receivableDays" | "payableDays" | "creditFrom";
const ALERTS: Array<{ key: Key; label: string; hint: string; when?: [key: DaysKey, before: string, after: string, max: number] }> = [
  { key: "stock", label: "نقص المخزون", hint: "لما رصيد الصنف يوصل للحد الأدنى اللي في كارته." },
  { key: "expiry", label: "انتهاء الصلاحية", hint: "من تاريخ الانتهاء في المشتريات وسندات التوريد، لو الصنف لسه له رصيد.", when: ["expiryDays", "نبّه قبل الانتهاء بـ", "يوم", 365] },
  { key: "receivable", label: "فواتير العملاء", hint: "الآجل اللي لسه ما اتحصّلش. سندات القبض بتسدد الأقدم فالأقدم.", when: ["receivableDays", "نبّه قبل الاستحقاق بـ", "يوم", 365] },
  { key: "payable", label: "فواتير الموردين", hint: "الآجل اللي لسه ما اتدفعش. سندات الصرف بتسدد الأقدم فالأقدم.", when: ["payableDays", "نبّه قبل الاستحقاق بـ", "يوم", 365] },
  { key: "credit", label: "حد الائتمان", hint: "من حد الائتمان في كارت العميل. ما يظهرش لمستخدم محدد بفروع.", when: ["creditFrom", "نبّه لما العميل يوصل لـ", "% من حده", 100] },
  { key: "reminder", label: "التذكيرات ووعود السداد", hint: "من شاشة «التذكيرات ووعود السداد». كل تذكير له ميعاده." },
  { key: "depreciation", label: "إهلاك الأصول", hint: "تذكير شهري بإعداد مستندات الإهلاك، من اليوم والوقت المحددين حتى يُعدّ إهلاك الشهر. وإذا بقي شهر سابق بلا إهلاك ظهر تنبيه عاجل." },
  { key: "payroll", label: "مسير الرواتب", hint: "تذكير شهري بإعداد مسير الرواتب، من اليوم والوقت المحددين حتى يُعدّ مسير الشهر. وإذا بقي شهر سابق بلا مسير ظهر تنبيه عاجل." },
];

/** Which alerts the bell in the top bar shows, and when. */
export default function AlertSettingsPage() {
  const utils = trpc.useUtils();
  const { data } = trpc.alerts.settings.useQuery();
  const { data: alerts = [] } = trpc.alerts.list.useQuery(undefined, { staleTime: 60_000 });
  const [edited, setEdited] = useState<typeof data>();
  const save = trpc.alerts.save.useMutation({ onSuccess: async () => { toast.success("تم حفظ التنبيهات"); await utils.alerts.invalidate(); setEdited(undefined); }, onError: e => toast.error(e.message) });
  if (!data) return <p className="p-5 text-sm text-muted-foreground">جاري التحميل...</p>;
  const form = edited ?? data;
  const now = (key: Key): ReactNode => {
    const rows = alerts.filter(alert => alert.kind === key);
    if (!rows.length) return <p className="col-span-2 text-xs text-muted-foreground">مفيش حاجة محتاجة تنبيه دلوقتي.</p>;
    return <ul className="col-span-2 max-h-72 overflow-y-auto text-sm">{rows.map(row => <li key={row.id} className="flex justify-between gap-4 border-b py-2 last:border-0"><span className="font-medium">{row.title}</span><span className={row.urgent ? "text-red-700" : "text-muted-foreground"}>{row.detail}</span></li>)}</ul>;
  };
  return (
    <FormPage icon={Bell} title="التنبيهات" hint="بتظهر في الجرس جنب اسم المستخدم. كل واحد يشوف اللي في صلاحياته وفروعه بس." saving={save.isPending} disabled={!edited} onSubmit={() => save.mutate(form)}>
      <Tabs defaultValue="stock" dir="rtl" className="space-y-4">
        <TabsList className="h-auto flex-wrap">{ALERTS.map(({ key, label }) => <TabsTrigger key={key} value={key}>{label}</TabsTrigger>)}</TabsList>
        {ALERTS.map(({ key, label, hint, when }) => (
          <TabsContent key={key} value={key} className="m-0 space-y-4">
            <FormSection title={label} hint={hint}>
              <label className="flex h-10 cursor-pointer items-center gap-3 text-sm"><Switch checked={form[key]} onCheckedChange={value => setEdited({ ...form, [key]: value })} />{form[key] ? "شغال" : "مقفول"}</label>
              {MONTHLY[key] && form[key] && (() => { const [dayKey, timeKey] = MONTHLY[key]!; return (
                <div className="col-span-2 flex flex-wrap items-center gap-3 text-sm">
                  <label className="flex items-center gap-2">يوم التذكير
                    <select aria-label="يوم التذكير" className="h-9 rounded-md border border-input bg-background px-2" value={form[dayKey]} onChange={e => setEdited({ ...form, [dayKey]: Number(e.target.value) })}>{DAYS.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}</select>
                  </label>
                  <label className="flex items-center gap-2">الوقت
                    <Input type="time" aria-label="وقت التذكير" required className="w-32" dir="ltr" value={form[timeKey]} onChange={e => e.target.value && setEdited({ ...form, [timeKey]: e.target.value })} />
                  </label>
                </div>); })()}
              {when && form[key] && (
                <label className="flex items-center gap-2 text-sm">{when[1]}
                  <Input type="number" min={0} max={when[3]} required className="w-24" dir="ltr" value={form[when[0]]} onChange={e => setEdited({ ...form, [when[0]]: Math.min(when[3], Math.max(when[0] === "creditFrom" ? 1 : 0, Math.trunc(Number(e.target.value) || 0))) })} />{when[2]}
                </label>
              )}
            </FormSection>
            {data[key] && <FormSection title="دلوقتي">{now(key)}</FormSection>}
          </TabsContent>
        ))}
      </Tabs>
    </FormPage>
  );
}
export const AlertSettingsTab = () => <div className="h-full overflow-auto bg-background p-5" dir="rtl"><AlertSettingsPage /></div>;
