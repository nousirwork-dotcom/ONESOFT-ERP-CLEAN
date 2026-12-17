import { useState } from "react";
import { Monitor, Plus, Printer, Usb, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { Switch } from "@/core/ui/switch";
import { FormPage, ListTable } from "@/shared/components/FormWindow";
import { AddNetworkPrinter, isNetworkPrinter, PrintScreenCheck, printerTestPage } from "@/shared/components/PrinterPicker";
import { browserDevice, desktop, forgetRoutes, sendTo } from "@/shared/lib/print/directPrint";
import { trpc, type RouterOutputs } from "@/shared/lib/trpc";

type Overview = RouterOutputs["printCenter"]["overview"];
type Rule = Overview["rules"][number];
const SELECT = "h-9 w-full min-w-28 rounded-md border border-input bg-background px-2 text-xs";
const failed = (e: { message: string }) => toast.error(e.message);
/** OneSoft ERP Device Hub, then the one made for Odoo. */
const HUBS = ["http://127.0.0.1:17892", "http://127.0.0.1:17891"];
const hubPrinters = async (): Promise<Array<{ name: string }>> => {
  for (const hub of HUBS) { try { const answer = await (await fetch(`${hub}/printers`, { signal: AbortSignal.timeout(8000), cache: "no-store" })).json(); if (Array.isArray(answer.printers)) return answer.printers; } catch { /* the next one */ } }
  throw new Error("no hub");
};
const useOverview = () => trpc.printCenter.overview.useQuery(undefined, { refetchInterval: 10_000 });

function RulesTab() {
  const utils = trpc.useUtils();
  const { data } = useOverview();
  const { data: branches } = trpc.warehouses.list.useQuery();
  const [edited, setEdited] = useState<Rule[] | null>(null);
  const save = trpc.printCenter.saveRules.useMutation({ onSuccess: async () => { forgetRoutes(); toast.success("تم حفظ التوجيه"); await utils.printCenter.invalidate(); setEdited(null); }, onError: failed });
  if (!data) return <p className="text-sm text-muted-foreground">جاري التحميل...</p>;
  const rules = edited ?? data.rules; const printers = data.devices.flatMap(d => d.printers.map(name => ({ value: `${d.id}/${name}`, device: d, name })));
  const set = (at: number, values: Partial<Rule>) => setEdited(rules.map((r, i) => (i === at ? { ...r, ...values } : r)));
  const printer = (value: string) => { const cut = value.indexOf("/"); return { onDevice: Number(value.slice(0, cut)), windowsName: value.slice(cut + 1) }; };
  const add = () => setEdited([...rules, { kind: rules.some(r => r.kind === "document") ? "receipt" : "document", branchId: null, deviceId: null, copies: 1, preview: true, ...printer(printers[0].value) }]);
  return (
    <FormPage icon={Printer} title="توجيه المستندات إلى الطابعات" hint="الأولوية للتوجيه المخصص للجهاز، ثم للفرع، ثم العام. المستند الذي ليس له توجيه يُطبع من برنامج سطح المكتب على الطابعة الافتراضية في ويندوز، ومن المتصفح تُفتح له نافذة الطباعة." saving={save.isPending} disabled={!edited} onSubmit={() => save.mutate(rules)}>
      <PrintScreenCheck />
      <ListTable heads={["المستند", "الفرع", "الجهاز الطالب للطباعة", "الطابعة", "نسخ", "معاينة مسبقة", ""]} empty={!rules.length && (printers.length ? "لا توجد توجيهات. ابدأ بتحديد طابعة لجميع المستندات." : "لا توجد طابعات. راجع تبويب «الأجهزة والطابعات».")}>
        {rules.map((r, i) => (
          <tr key={i} className="border-t">
            <td className="p-2"><select aria-label="المستند" className={SELECT} value={r.kind} onChange={e => set(i, { kind: e.target.value as Rule["kind"] })}>{Object.entries(data.kinds).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select></td>
            <td className="p-2"><select aria-label="الفرع" className={SELECT} value={r.branchId ?? ""} onChange={e => set(i, { branchId: Number(e.target.value) || null })}><option value="">كل الفروع</option>{branches?.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></td>
            <td className="p-2"><select aria-label="الجهاز الطالب للطباعة" className={SELECT} value={r.deviceId ?? ""} onChange={e => set(i, { deviceId: Number(e.target.value) || null })}><option value="">أي جهاز</option>{data.devices.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></td>
            <td className="p-2"><select aria-label="الطابعة" className={SELECT} value={`${r.onDevice}/${r.windowsName}`} onChange={e => set(i, printer(e.target.value))}>{data.devices.filter(d => d.printers.length).map(d => <optgroup key={d.id} label={`${d.name}${d.online ? "" : " (غير متصل)"}`}>{d.printers.map(name => <option key={name} value={`${d.id}/${name}`}>{name}</option>)}</optgroup>)}</select></td>
            <td className="p-2"><Input aria-label="عدد النسخ" type="number" required min={1} max={20} className="h-9 w-16 text-xs" value={r.copies || ""} onChange={e => set(i, { copies: Number(e.target.value) })} /></td>
            <td className="p-2"><Switch aria-label="معاينة قبل الطباعة" checked={r.preview} onCheckedChange={preview => set(i, { preview })} /></td>
            <td className="p-2"><Button type="button" variant="ghost" size="icon" aria-label="حذف السطر" onClick={() => setEdited(rules.filter((_r, at) => at !== i))}><X className="h-4 w-4" /></Button></td>
          </tr>
        ))}
      </ListTable>
      <div className="flex flex-wrap items-center gap-3"><Button type="button" variant="outline" size="sm" disabled={!printers.length} onClick={add}><Plus className="ml-1 h-4 w-4" />توجيه</Button>
        <p className="text-xs text-muted-foreground">عند إيقاف المعاينة يُرسل المستند إلى الطابعة مباشرة. وللطباعة التلقائية عند الحفظ فعّل «طباعة مع الحفظ» في دفتر المستند.</p></div>
    </FormPage>
  );
}

function AddHubPrinter({ deviceId, onAdd }: { deviceId: number; onAdd: (name: string) => void }) {
  const [name, setName] = useState(""); const [found, setFound] = useState<string[]>([]);
  // Device Hub answers only a page of the server it is paired with, on its own computer.
  const look = async () => {
    try { setFound((await hubPrinters()).map(p => p.name)); toast.success("اختر الطابعة من القائمة"); } catch { toast.info("أدخل اسم الطابعة كما هو في ويندوز", { description: "القراءة التلقائية متاحة من الجهاز المثبت عليه Device Hub." }); }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input className="h-8 w-64 text-xs" aria-label="اسم الطابعة في ويندوز" placeholder="اسم الطابعة في ويندوز" list={`hub-${deviceId}`} value={name} onChange={e => setName(e.target.value)} /><datalist id={`hub-${deviceId}`}>{found.map(one => <option key={one} value={one} />)}</datalist>
      <Button type="button" size="sm" className="h-8 text-xs" disabled={!name.trim()} onClick={() => { onAdd(name); setName(""); }}>إضافة</Button>
      <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={look}>قراءة طابعات الجهاز</Button>
    </div>
  );
}

function DevicesTab() {
  const utils = trpc.useUtils();
  const { data } = useOverview();
  const [mine, setMine] = useState(browserDevice.get);
  const refresh = { onSuccess: () => { void utils.printCenter.invalidate(); }, onError: failed };
  const add = trpc.printCenter.addPrinter.useMutation(refresh); const remove = trpc.printCenter.removePrinter.useMutation(refresh); const removeDevice = trpc.printCenter.removeDevice.useMutation(refresh);
  const pair = trpc.printCenter.pairingCode.useMutation({ onError: failed });
  const test = async (deviceId: number, windowsName: string, online: boolean, arabic = false) => { try { const { printerId } = await add.mutateAsync({ deviceId, windowsName }); await sendTo({ printerId, copies: 1, online }, arabic ? { html: `<!--onesoft:codepages-->${printerTestPage(windowsName)}`, name: "صفحة الحروف العربية" } : { html: printerTestPage(windowsName), name: "تجربة طباعة" }); void utils.printCenter.jobs.invalidate(); } catch { /* already told */ } };
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <section className="rounded-2xl border bg-card p-4 text-sm leading-7">
        <p><b>نسخة سطح المكتب:</b> افتح البرنامج على الجهاز وسجّل الدخول، وستظهر طابعات ويندوز هنا تلقائيًا.</p>
        <p><b>من المتصفح:</b> يلزم تثبيت OneSoft ERP Device Hub على الجهاز المتصل بالطابعة، ثم ربطه بعنوان الخادم ورمز الربط. يعمل بجانب برنامج الطباعة الخاص بأودو دون أن يفصله.</p>
        <div className="mt-2 flex flex-wrap items-center gap-3"><Button type="button" size="sm" disabled={pair.isPending} onClick={() => pair.mutate()}><Usb className="ml-1 h-4 w-4" />رمز ربط Device Hub</Button>
          {pair.data && <span>الكود <b dir="ltr" className="select-all font-mono text-base">{pair.data.code}</b>، صالح لمدة 15 دقيقة ولجهاز واحد. عنوان الخادم هو العنوان المستخدم لفتح البرنامج.</span>}</div>
      </section>
      {data && !data.devices.length && <p className="p-6 text-center text-sm text-muted-foreground">لا توجد أجهزة.</p>}
      {data?.devices.map(d => (
        <section key={d.id} className="rounded-2xl border bg-card p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2"><Monitor className="h-5 w-5 text-primary" /><h3 className="text-sm font-semibold">{d.name}</h3><span className="text-xs text-muted-foreground">{d.kind === "hub" ? "Device Hub" : "سطح المكتب"}</span>
            <span className={`ml-auto text-xs font-semibold ${d.online ? "text-emerald-700" : "text-muted-foreground"}`}>{d.online ? "متصل" : `آخر ظهور ${d.seen}`}</span>
            {!desktop && <label className="flex cursor-pointer items-center gap-2 text-xs"><input type="checkbox" checked={mine === d.id} onChange={e => { const id = e.target.checked ? d.id : null; browserDevice.set(id); setMine(id ?? undefined); }} />هذا هو جهازي الحالي</label>}
            <Button type="button" size="sm" variant="ghost" className="h-8 text-xs text-destructive" onClick={() => { if (window.confirm(`هل تريد إزالة ${d.name} مع طابعاته وتوجيهاته؟${d.kind === "hub" ? " سيلزم ربطه من جديد." : ""}`)) removeDevice.mutate({ id: d.id }); }}>إزالة الجهاز</Button></div>
          <div className="mb-3 flex flex-wrap gap-2">
            {d.printers.map(name => <span key={name} className="flex items-center gap-2 rounded-lg border bg-background py-1 pl-1 pr-3 text-xs">{name}<Button type="button" size="sm" variant="outline" className="h-7 text-xs" disabled={add.isPending} onClick={() => void test(d.id, name, d.online)}>تجربة</Button><Button type="button" size="sm" variant="outline" className="h-7 text-xs" disabled={add.isPending} title="لطابعة الإيصالات: تطبع سطرًا عربيًا بكل صفحة حروف، لاختيار رقمها في الطباعة النصية السريعة" onClick={() => void test(d.id, name, d.online, true)}>حروف عربية</Button>
              {(d.kind === "hub" || isNetworkPrinter(name)) && <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label={`إزالة ${name}`} onClick={() => { if (window.confirm(`هل تريد إزالة ${name} مع توجيهاتها؟`)) remove.mutate({ deviceId: d.id, windowsName: name }); }}><X className="h-3 w-3" /></Button>}</span>)}
            {!d.printers.length && <span className="text-xs text-muted-foreground">لا توجد طابعات على هذا الجهاز.</span>}
          </div>
          {d.kind === "desktop" && <AddNetworkPrinter devices={[d]} />}
          {d.kind === "hub" && <AddHubPrinter deviceId={d.id} onAdd={windowsName => add.mutate({ deviceId: d.id, windowsName })} />}
        </section>
      ))}
    </div>
  );
}

const WAITING = ["في الانتظار", "text-amber-700"]; const PRINTING = ["جارٍ الطباعة", "text-sky-700"]; const SENT = ["أُرسلت إلى الطابعة", "text-emerald-700"];
const STATUS: Record<string, string[]> = { queued: WAITING, claimed: PRINTING, sending: PRINTING, retrying: PRINTING, failed_pre_send: ["إعادة المحاولة", "text-amber-700"], sent: SENT, accepted_by_transport: SENT, confirmed: ["تمت الطباعة", "text-emerald-700"], failed: ["فشلت", "text-destructive"], expired: ["انتهت المهلة", "text-destructive"], ambiguous: ["غير مؤكدة، راجع الطابعة", "text-amber-700"], cancelled: ["أُلغيت", "text-muted-foreground"] };

function JobsTab() {
  const utils = trpc.useUtils();
  const { data, error } = trpc.printCenter.jobs.useQuery(undefined, { refetchInterval: 5000 });
  const refresh = (done: string) => ({ onSuccess: () => { toast.success(done); void utils.printCenter.jobs.invalidate(); }, onError: failed });
  const again = trpc.printCenter.reprint.useMutation(refresh("تمت إعادة الإرسال إلى الطابعة")); const cancel = trpc.printCenter.cancel.useMutation(refresh("أُلغيت"));
  return (
    <div className="mx-auto max-w-5xl space-y-2">
      <ListTable heads={["الوقت", "المستند", "الطابعة", "الجهاز", "نسخ", "المستخدم", "الحالة", ""]} empty={!data?.length && (error?.message ?? (data ? "لا توجد عمليات طباعة مباشرة" : "جاري التحميل..."))}>
        {data?.map(j => (
          <tr key={j.id} className="border-t"><td className="p-2 font-mono"><span dir="ltr">{j.at}</span></td><td className="p-2 font-semibold">{j.name}</td><td className="p-2">{j.printer}</td><td className="p-2">{j.device}</td><td className="p-2">{j.copies}</td><td className="p-2">{j.by}</td>
            <td className="p-2"><span className={`font-semibold ${STATUS[j.status]?.[1] ?? ""}`}>{STATUS[j.status]?.[0] ?? j.status}</span>{j.error && <p className="max-w-64 text-muted-foreground">{j.error}</p>}</td>
            <td className="p-2">{j.status === "queued" ? <Button type="button" size="sm" variant="outline" className="h-7 text-xs" disabled={cancel.isPending} onClick={() => cancel.mutate({ id: j.id })}>إلغاء</Button> : j.again && <Button type="button" size="sm" variant="outline" className="h-7 text-xs" disabled={again.isPending} onClick={() => again.mutate({ id: j.id })}>إعادة الطباعة</Button>}</td></tr>
        ))}
      </ListTable>
      <p className="text-xs text-muted-foreground">آخر 200 طباعة. إعادة الطباعة متاحة لمدة أسبوع.</p>
    </div>
  );
}

const TABS = { rules: ["توجيه الطباعة", RulesTab], devices: ["الأجهزة والطابعات", DevicesTab], jobs: ["سجل الطباعة", JobsTab] } as const;
export default function PrintCenterPage() {
  const [tab, setTab] = useState<keyof typeof TABS>("rules");
  const Tab = TABS[tab][1];
  return (
    <div className="space-y-4 p-4" dir="rtl">
      <div role="tablist" className="mx-auto flex max-w-4xl gap-1">{(Object.keys(TABS) as Array<keyof typeof TABS>).map(key => <Button key={key} type="button" role="tab" aria-selected={tab === key} size="sm" variant={tab === key ? "default" : "outline"} className="h-8 text-xs" onClick={() => setTab(key)}>{TABS[key][0]}</Button>)}</div>
      <Tab />
    </div>
  );
}
