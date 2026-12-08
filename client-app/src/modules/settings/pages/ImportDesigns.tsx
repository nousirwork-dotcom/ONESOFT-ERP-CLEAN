import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { DESIGN_FILE, type DesignFile, type FileDesign } from "@/shared/lib/designFile";
import { GROUPS, groupOf, type Group } from "@/shared/lib/freeDesign";
import { trpc } from "@/shared/lib/trpc";

export function saveDesignFile(file: DesignFile, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: "application/json" })); const link = document.createElement("a");
  link.href = url; link.download = `${name.replace(/[\\/:*?"<>|]+/g, " ").trim() || DESIGN_FILE}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** What a file holds, and how to bring it in. */
export default function ImportDesigns({ designs, onClose }: { designs: FileDesign[]; onClose: () => void }) {
  const utils = trpc.useUtils(); const one = trpc.printDesigns.importOne.useMutation(); const { data: library } = trpc.printLibrary.catalogue.useQuery(undefined, { staleTime: Infinity });
  const [off, setOff] = useState<number[]>([]); const [replace, setReplace] = useState(false); const [approve, setApprove] = useState(true); const [busy, setBusy] = useState(false);
  const known = (group: string): group is Group => group === "receipt" || Object.hasOwn(GROUPS, group);
  const label = (type: string) => library?.types.find(t => t.type === type)?.label ?? type;
  const clash = (d: FileDesign) => known(d.group) && !!library?.designs.some(x => x.free && (d.base ? x.code === `std-${d.base}` && x.changed : x.category === "mine" && x.name === d.name.trim() && (x.types as readonly string[]).includes(groupOf(d.group as Group).types[0])));
  const picked = designs.filter((d, i) => known(d.group) && !off.includes(i));
  const start = async () => {
    setBusy(true); const blank = new Set<string>(); const failed: string[] = []; let why = "";
    for (const item of picked) try { (await one.mutateAsync({ item, replace, approve })).blank.forEach(name => blank.add(name)); } catch (e) { failed.push(item.name); why = e instanceof Error ? e.message : ""; }
    await utils.printLibrary.invalidate(); void utils.printDesigns.invalidate(); void utils.fieldDictionary.invalidate(); setBusy(false);
    if (blank.size) toast.warning(`أُضيفت حقول بلا قيمة: ${[...blank].join("، ")}. أدخل قيمها من تعريف الحقول.`, { duration: 15_000 });
    if (failed.length) return void toast.error(`تعذّر استيراد: ${failed.join("، ")}. ${why}`, { duration: 15_000 });
    toast.success(picked.length === 1 ? "تم استيراد النموذج" : `تم استيراد النماذج (${picked.length})`); onClose();
  };
  return (
    <Dialog open onOpenChange={next => { if (!next && !busy) onClose(); }}>
      <DialogContent dir="rtl" className="max-w-lg">
        <DialogHeader className="text-right sm:text-right"><DialogTitle>استيراد نماذج الطباعة</DialogTitle><DialogDescription>يظهر شعار هذه الشركة وبياناتها تلقائيًا. راجع النصوص والصور المضافة داخل التصميم، فهي تنتقل كما هي.</DialogDescription></DialogHeader>
        <ul className="max-h-72 space-y-1 overflow-auto">{designs.map((d, i) => { const ok = known(d.group); const uses = d.uses.map(label).join("، "); const notes = [ok ? groupOf(d.group as Group).label : "غير مدعوم في هذا الإصدار", d.base && "نموذج أساسي معدّل", uses && `معتمد لـ: ${uses}`, d.design.pieces.some(p => p?.kind === "image") && "يحتوي على صور"].filter(Boolean).join(" · "); return (
          <li key={i}><label className="flex items-start gap-2 rounded-lg border p-2 text-sm"><input type="checkbox" className="mt-1" disabled={!ok || busy} checked={ok && !off.includes(i)} onChange={e => setOff(now => (e.target.checked ? now.filter(x => x !== i) : [...now, i]))} /><span className="min-w-0"><span className="font-semibold">{d.name}</span><span className="block text-xs text-muted-foreground">{notes}</span>{clash(d) && <span className="block text-xs text-amber-700">{d.base ? "هذا النموذج معدّل لديك" : "يوجد لديك تصميم بالاسم نفسه"}</span>}</span></label></li>); })}</ul>
        {picked.some(clash) && <fieldset disabled={busy} className="space-y-1 text-sm"><legend className="mb-1 font-semibold">النماذج الموجودة لديك</legend><label className="flex items-center gap-2"><input type="radio" name="clash" checked={!replace} onChange={() => setReplace(false)} />الاحتفاظ بها وإضافة المستورد كنسخة جديدة</label><label className="flex items-center gap-2"><input type="radio" name="clash" checked={replace} onChange={() => setReplace(true)} />استبدالها بالمستورد</label></fieldset>}
        {picked.some(d => d.uses.length > 0) && <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={busy} checked={approve} onChange={e => setApprove(e.target.checked)} />اعتمادها لطباعة المستندات نفسها في هذه الشركة</label>}
        <DialogFooter className="gap-2 sm:justify-start"><Button type="button" disabled={busy || !library || !picked.length} onClick={() => void start()}>{busy ? "جاري الاستيراد..." : "استيراد"}</Button><Button type="button" variant="outline" disabled={busy} onClick={onClose}>إلغاء</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
