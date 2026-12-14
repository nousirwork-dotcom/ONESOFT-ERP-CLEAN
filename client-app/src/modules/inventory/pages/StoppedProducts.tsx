import { useDeferredValue, useMemo, useState } from "react";
import { Ban, RotateCcw, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/core/ui/alert-dialog";
import { ListTable } from "@/shared/components/FormWindow";
import { trpc } from "@/shared/lib/trpc";
import { fmtDate } from "@/shared/utils/dateUtils";

const SHOWN = 300;
const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm";
const VIEWS = { all: "الكل", used: "المستخدمة", stopped: "الموقوفة" } as const;
type View = keyof typeof VIEWS;

/** Takes products out of use, saying why, or back into it. */
export function StopUseDialog({ products, stopped, onDone, onClose }: { products: Array<{ id: number; name: string }>; /** What they become. */ stopped: boolean; onDone?: () => void; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [reason, setReason] = useState("");
  const save = trpc.products.setStopped.useMutation({
    onSuccess: async ({ count }) => {
      toast.success(stopped ? `تم توقيف استخدام ${count === 1 ? `«${products[0].name}»` : `${count} صنف`}` : `عاد إلى الاستخدام ${count === 1 ? `«${products[0].name}»` : `${count} صنف`}`);
      await utils.products.invalidate();
      onDone?.(); onClose();
    },
    onError: e => toast.error(e.message),
  });
  const what = products.length === 1 ? `الصنف «${products[0].name}»` : `${products.length} صنف`;
  const submit = () => save.mutate({ ids: products.map(p => p.id), stopped, reason: reason || undefined });
  return (
    <AlertDialog open onOpenChange={open => { if (!open && !save.isPending) onClose(); }}>
      <AlertDialogContent dir="rtl">
        <form className="grid gap-4" onSubmit={e => { e.preventDefault(); submit(); }}>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-right">{stopped ? "توقيف استخدام" : "إعادة استخدام"} {what}</AlertDialogTitle>
            <AlertDialogDescription className="text-right leading-7">
              {stopped ? "لن يظهر في الفواتير وعروض الأسعار والأوامر الجديدة ولا في نقطة البيع. ويبقى في المخزون والتقارير، ويُقبل في المردودات وسندات المخزون والجرد. وللصنف ذي المتغيرات تتوقف متغيراته معه." : "يعود متاحًا في البيع والشراء ونقطة البيع."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {stopped && <label className="grid gap-1 text-sm">السبب (اختياري)<Input autoFocus maxLength={300} value={reason} onChange={e => setReason(e.target.value)} placeholder="يظهر للبائع عند إدخال كود الصنف" /></label>}
          <AlertDialogFooter className="gap-2 sm:justify-start">
            <Button type="submit" variant={stopped ? "destructive" : "default"} disabled={save.isPending}>{save.isPending ? "جارٍ الحفظ..." : stopped ? "توقيف الاستخدام" : "إعادة الاستخدام"}</Button>
            <AlertDialogCancel disabled={save.isPending}>رجوع</AlertDialogCancel>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** «توقيف الأصناف»: ticks products and takes them out of use, or back, together. */
export default function StoppedProducts() {
  const { data: products = [], isLoading, error } = trpc.products.list.useQuery();
  const { data: groups = [] } = trpc.productGroups.list.useQuery();
  const [view, setView] = useState<View>("all");
  const [groupId, setGroupId] = useState(0);
  const [search, setSearch] = useState("");
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const [asking, setAsking] = useState<boolean | null>(null);

  const wanted = useDeferredValue(search.trim().toLowerCase());
  const found = useMemo(() => products.filter(p => (view === "all" || !!p.stoppedAt === (view === "stopped")) && (!groupId || p.groupId === groupId)
    && (!wanted || [p.name, p.nameEn, p.code, p.barcode].some(text => text?.toLowerCase().includes(wanted)))), [products, view, groupId, wanted]);
  const chosen = products.filter(p => ticked.has(p.id));
  const toStop = chosen.filter(p => !p.stoppedAt); const toUse = chosen.filter(p => p.stoppedAt);
  const allTicked = found.length > 0 && found.every(p => ticked.has(p.id));
  const tick = (ids: number[], on: boolean) => setTicked(now => { const next = new Set(now); for (const id of ids) if (on) next.add(id); else next.delete(id); return next; });
  const stoppedCount = products.filter(p => p.stoppedAt).length;

  return (
    <div dir="rtl" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="ml-auto flex items-center gap-2 text-lg font-bold"><Ban className="h-5 w-5 text-primary" aria-hidden /> توقيف الأصناف</h2>
        <Button type="button" variant="destructive" className="gap-1.5" disabled={!toStop.length} onClick={() => setAsking(true)}><Ban className="h-4 w-4" aria-hidden /> توقيف الاستخدام{toStop.length > 0 && ` (${toStop.length})`}</Button>
        <Button type="button" variant="outline" className="gap-1.5" disabled={!toUse.length} onClick={() => setAsking(false)}><RotateCcw className="h-4 w-4" aria-hidden /> إعادة الاستخدام{toUse.length > 0 && ` (${toUse.length})`}</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="عرض" className="inline-flex overflow-hidden rounded-md border bg-card text-sm">
          {(Object.keys(VIEWS) as View[]).map((key, i) => (
            <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)} className={`px-3 py-1.5 ${i ? "border-r" : ""} ${view === key ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{VIEWS[key]}{key === "stopped" && ` (${stoppedCount})`}</button>
          ))}
        </div>
        <select aria-label="مجموعة الأصناف" value={groupId} onChange={e => setGroupId(Number(e.target.value))} className={SELECT}>
          <option value={0}>كل المجموعات</option>
          {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <label className="relative min-w-56 flex-1"><span className="sr-only">بحث</span><Search className="pointer-events-none absolute right-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden /><Input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="الاسم أو الكود أو الباركود" className="pr-9" /></label>
      </div>
      <label className="flex w-fit items-center gap-2 text-sm"><input type="checkbox" checked={allTicked} disabled={!found.length} onChange={e => tick(found.map(p => p.id), e.target.checked)} /> تحديد كل الأصناف المعروضة ({found.length}){chosen.length > 0 && <span className="text-muted-foreground">، المحدد {chosen.length}</span>}</label>
      <ListTable heads={["", "الكود", "الصنف", "الوحدة", "الحالة", "السبب", "منذ"]} empty={isLoading ? "جارٍ التحميل..." : error ? error.message : !found.length && "لا توجد أصناف بهذا البحث."}>
        {found.slice(0, SHOWN).map(p => (
          <tr key={p.id} className="cursor-pointer border-t" onClick={() => tick([p.id], !ticked.has(p.id))}>
            <td className="w-10 p-2" onClick={e => e.stopPropagation()}><input type="checkbox" aria-label={`تحديد ${p.name}`} checked={ticked.has(p.id)} onChange={e => tick([p.id], e.target.checked)} /></td>
            <td className="p-2 font-mono" dir="ltr">{p.code}</td><td className="p-2 font-semibold">{p.name}</td><td className="p-2">{p.unit}</td>
            <td className="p-2">{p.stoppedAt ? <span className="font-semibold text-destructive">موقوف</span> : "مستخدم"}</td>
            <td className="p-2">{p.stopReason}</td><td className="p-2">{p.stoppedAt ? fmtDate(p.stoppedAt) : ""}</td>
          </tr>
        ))}
      </ListTable>
      {found.length > SHOWN && <p className="text-sm text-muted-foreground">المعروض أول {SHOWN} صنف من {found.length}. استخدم البحث للوصول إلى غيرها.</p>}
      {asking !== null && <StopUseDialog products={asking ? toStop : toUse} stopped={asking} onDone={() => setTicked(new Set())} onClose={() => setAsking(null)} />}
    </div>
  );
}
