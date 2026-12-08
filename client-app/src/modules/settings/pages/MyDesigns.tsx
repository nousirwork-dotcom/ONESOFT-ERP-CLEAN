import { useState } from "react";
import { PencilRuler, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import FreeDesigner, { DesignPreview, DesignThumb } from "@/shared/components/FreeDesigner";
import { groupFor, type Design as Free, type Group } from "@/shared/lib/freeDesign";
import { STARTERS } from "@/shared/lib/freeDesignStarters";
import { trpc } from "@/shared/lib/trpc";
import { useSaveDesigns, type Type } from "./PrintLibraryPage";

/** An empty page to draw on. */
const blank = (group: Group): Free => ({ paper: group === "receipt" ? "R80" : "A4", landscape: false, font: group === "receipt" ? "tahoma" : "plex", color: "#1f4e79", rows: group === "receipt" ? 0 : 10, bands: group === "voucher" ? { header: 125, columns: 0, line: 0, footer: 0 } : { header: group === "receipt" ? 50 : 70, columns: 10, line: 8, footer: group === "receipt" ? 60 : 65 }, pieces: [] });

type Open = { id?: number; name: string; design: Free };

/** The designs a user drew for a document, and finished ones to start from. */
export default function MyDesigns({ type }: { type: Type }) {
  const utils = trpc.useUtils(); const group = groupFor(type) as Group;
  const { data: library } = trpc.printLibrary.catalogue.useQuery(undefined, { staleTime: Infinity });
  const { data: settings } = trpc.printLibrary.settings.useQuery();
  const { data: sample } = trpc.printDesigns.sample.useQuery({ group }, { staleTime: 300_000 });
  const use = useSaveDesigns(); const remove = trpc.printDesigns.remove.useMutation({ onSuccess: () => { toast.success("تم الحذف"); void utils.printLibrary.invalidate(); }, onError: e => toast.error(e.message) });
  const [open, setOpen] = useState<Open | null>(null); const [preview, setPreview] = useState<Open | null>(null);
  const mine = (library?.designs ?? []).flatMap(d => (d.free && (d.types as string[]).includes(type) ? [{ id: Number(d.code.slice(3)), code: d.code, name: d.name, design: d.free }] : []));
  const card = (key: string, one: Open, hint: string, buttons: React.ReactNode, on = false) => (
    <article key={key} className={`flex gap-3 rounded-2xl border bg-card p-3 ${on ? "border-primary ring-2 ring-primary" : ""}`}>
      <button type="button" aria-label={`افتح ${one.name}`} className="h-44 w-32 shrink-0 overflow-hidden rounded-lg border bg-white" onClick={() => setOpen(one)}><DesignThumb design={one.design} group={group} width={126} /></button>
      <div className="flex min-w-0 flex-1 flex-col gap-2"><h4 className="text-sm font-semibold">{one.name}</h4><p className="flex-1 text-xs text-muted-foreground">{hint}</p><div className="flex flex-wrap gap-1">{buttons}</div></div>
    </article>);
  const act = "h-8 text-xs";
  return (
    <div className="space-y-6">
      {mine.length > 0 && <section><h3 className="mb-2 text-sm font-semibold">تصميماتي</h3><div className="grid gap-3 xl:grid-cols-2">{mine.map(one => { const on = settings?.designs[type] === one.code; return card(one.code, one, on ? "بيتطبع بيه دلوقتي" : "محفوظ", <>
        <Button type="button" size="sm" className={act} onClick={() => setOpen(one)}>تعديل</Button>{!on && <Button type="button" size="sm" variant="outline" className={act} disabled={use.isPending} onClick={() => use.mutate({ [type]: one.code })}>اطبع بيه</Button>}<Button type="button" size="sm" variant="outline" className={act} disabled={!sample} onClick={() => setPreview(one)}>معاينة</Button><Button type="button" size="sm" variant="outline" className={act} onClick={() => setOpen({ name: `${one.name} (نسخة)`, design: one.design })}>نسخة</Button>
        <Button type="button" size="sm" variant="ghost" className={`${act} text-destructive`} disabled={remove.isPending} onClick={() => { if (window.confirm(`تحذف تصميم «${one.name}»؟ المستندات اللي بتتطبع بيه هترجع للنموذج الأساسي.`)) remove.mutate({ id: one.id }); }}>حذف</Button></>, on); })}</div></section>}
      <section><div className="flex items-center justify-between gap-3"><h3 className="text-sm font-semibold">نماذج متصممة جاهزة للتعديل</h3><Button type="button" size="sm" variant="outline" className={act} onClick={() => setOpen({ name: "تصميم جديد", design: blank(group) })}><Plus className="ml-1 h-4 w-4" />تصميم جديد من الصفر</Button></div><p className="mb-2 mt-1 text-xs text-muted-foreground">افتح أي نموذج وعدّل فيه اللي تحبه. الحفظ بيعمل لك نسخة باسمك، والنموذج الأصلي بيفضل زي ما هو.</p>
        <div className="grid gap-3 xl:grid-cols-2">{STARTERS.filter(one => one.group === group).map(one => card(one.id, { name: one.name, design: one.design }, one.hint, <><Button type="button" size="sm" className={act} onClick={() => setOpen({ name: one.name, design: one.design })}><PencilRuler className="ml-1 h-4 w-4" />افتح وعدّل</Button><Button type="button" size="sm" variant="outline" className={act} disabled={!sample} onClick={() => setPreview({ name: one.name, design: one.design })}>معاينة</Button></>))}</div></section>
      {open && <FreeDesigner {...open} group={group} onClose={() => setOpen(null)} onSaved={id => { if (!open.id && settings?.designs[type] !== `my-${id}` && window.confirm("التصميم اتحفظ. تخلي المستند ده يتطبع بيه من دلوقتي؟")) use.mutate({ [type]: `my-${id}` }); setOpen(now => now && { ...now, id }); }} />}
      {preview && sample && <DesignPreview design={preview.design} data={sample} name={preview.name} onClose={() => setPreview(null)} />}
    </div>
  );
}
