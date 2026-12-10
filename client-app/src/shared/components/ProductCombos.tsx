import { useState } from "react";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { forDocuments } from "@/shared/lib/documentProducts";
import { trpc } from "@/shared/lib/trpc";

type Draft = { id?: number; name: string; items: Array<{ productId: number; name: string; extra: number }> };

/** «خيارات التركيبات»: the groups a combo is made of, each with the products to choose from and their extra prices. */
export function CombosForm({ onClose }: { onClose?: () => void }) {
  const utils = trpc.useUtils(); const { data: list = [] } = trpc.combos.list.useQuery(); const [draft, setDraft] = useState<Draft | null>(null);
  const { data: products = [] } = trpc.products.list.useQuery(undefined, { select: forDocuments, enabled: !!draft }); const [adding, setAdding] = useState("");
  const save = trpc.combos.save.useMutation({ onSuccess: async () => { toast.success("تم حفظ المجموعة"); await utils.combos.invalidate(); void utils.pos.till.invalidate(); setDraft(null); }, onError: e => toast.error(e.message) });
  const remove = trpc.combos.remove.useMutation({ onSuccess: async () => { toast.success("تم حذف المجموعة"); await utils.combos.invalidate(); }, onError: e => toast.error(e.message) });
  const found = adding.trim() ? products.filter(p => !draft?.items.some(i => i.productId === p.id) && [p.name, p.code ?? "", p.barcode ?? ""].some(x => String(x).toLowerCase().includes(adding.trim().toLowerCase()))).slice(0, 8) : [];
  const move = (i: number, by: number) => setDraft(d => { if (!d) return d; const items = [...d.items]; [items[i], items[i + by]] = [items[i + by], items[i]]; return { ...d, items }; });
  return <div className="mx-auto max-w-4xl space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="text-lg font-semibold">خيارات التركيبات</h2><p className="text-sm text-muted-foreground">مجموعات الوجبات (الكومبو): في كل مجموعة الأصناف التي يختار العميل منها واحدًا، ولكل صنف سعر إضافي. تُضاف المجموعات إلى صنف التركيبة من كارته.</p></div>
      <div className="flex gap-2"><Button type="button" onClick={() => { setDraft({ name: "", items: [] }); setAdding(""); }}><Plus className="h-4 w-4" />مجموعة جديدة</Button>{onClose && <Button type="button" variant="outline" onClick={onClose}>رجوع</Button>}</div></div>
    <div className="overflow-auto rounded-xl border bg-card"><table className="w-full text-sm"><thead className="bg-muted/60"><tr><th className="px-3 py-2 text-right">المجموعة</th><th className="px-3 py-2 text-right">الأصناف</th><th /></tr></thead>
      <tbody className="[&>tr:nth-child(even)]:bg-gray-100/70">{list.length === 0 ? <tr><td colSpan={3} className="p-6 text-center text-muted-foreground">لا توجد مجموعات. أضف أول مجموعة، مثل «البرجر» أو «المشروب».</td></tr> : list.map(g => <tr key={g.id} className="border-t">
        <td className="px-3 py-2 font-semibold">{g.name}</td><td className="px-3 py-2 text-muted-foreground">{g.items.map(i => i.extra ? `${i.name} (+${i.extra})` : i.name).join("، ")}</td>
        <td className="whitespace-nowrap px-3 py-2"><Button type="button" size="icon" variant="ghost" aria-label={`تعديل ${g.name}`} onClick={() => { setDraft({ id: g.id, name: g.name, items: g.items.map(i => ({ ...i })) }); setAdding(""); }}><Pencil className="h-4 w-4" /></Button><Button type="button" size="icon" variant="ghost" aria-label={`حذف ${g.name}`} onClick={() => { if (window.confirm(`حذف المجموعة «${g.name}»؟`)) remove.mutate({ id: g.id }); }}><Trash2 className="h-4 w-4 text-destructive" /></Button></td>
      </tr>)}</tbody></table></div>
    {draft && <div role="dialog" aria-modal="true" aria-label={draft.id ? `تعديل ${draft.name}` : "مجموعة جديدة"} dir="rtl" className="fixed inset-0 z-[9000] flex items-center justify-center bg-black/40 p-4" onKeyDown={e => { if (e.key === "Escape") setDraft(null); }}>
      <form className="flex max-h-full w-full max-w-2xl flex-col rounded-2xl bg-card shadow-2xl" onSubmit={e => { e.preventDefault(); save.mutate({ id: draft.id, name: draft.name, items: draft.items.map(i => ({ productId: i.productId, extra: i.extra })) }); }}>
        <div className="border-b px-5 py-3 font-semibold">{draft.id ? `تعديل المجموعة ${draft.name}` : "مجموعة جديدة"}</div>
        <div className="flex-1 space-y-4 overflow-auto p-5">
          <label className="block space-y-1 text-sm"><span>اسم المجموعة</span><Input autoFocus required maxLength={100} placeholder="مثل: البرجر، المشروب، الجانبي" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
          <table className="w-full text-sm"><thead><tr className="text-muted-foreground"><th className="py-1 text-right font-medium">الصنف</th><th className="py-1 text-right font-medium">السعر الإضافي</th><th /></tr></thead>
            <tbody>{draft.items.length === 0 && <tr><td colSpan={3} className="py-3 text-center text-muted-foreground">ابحث عن صنف وأضفه.</td></tr>}{draft.items.map((i, k) => <tr key={i.productId} className="border-t">
              <td className="py-1 pl-2">{i.name}</td>
              <td className="w-36 py-1 pl-2"><Input aria-label={`السعر الإضافي ${i.name}`} type="number" min={0} step="0.01" dir="ltr" value={i.extra || ""} onChange={e => setDraft({ ...draft, items: draft.items.map((x, j) => (j === k ? { ...x, extra: Math.max(0, Number(e.target.value) || 0) } : x)) })} /></td>
              <td className="w-28 whitespace-nowrap py-1"><Button type="button" size="icon" variant="ghost" aria-label="لأعلى" disabled={k === 0} onClick={() => move(k, -1)}><ArrowUp className="h-4 w-4" /></Button><Button type="button" size="icon" variant="ghost" aria-label="لأسفل" disabled={k === draft.items.length - 1} onClick={() => move(k, 1)}><ArrowDown className="h-4 w-4" /></Button><Button type="button" size="icon" variant="ghost" aria-label={`إزالة ${i.name}`} onClick={() => setDraft({ ...draft, items: draft.items.filter((_, j) => j !== k) })}><Trash2 className="h-4 w-4 text-destructive" /></Button></td>
            </tr>)}</tbody></table>
          <div className="relative"><Input aria-label="إضافة صنف" placeholder="ابحث بالاسم أو الكود لإضافة صنف" value={adding} onChange={e => setAdding(e.target.value)} />
            {found.length > 0 && <div className="absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-md border bg-card shadow-lg">{found.map(p => <button key={p.id} type="button" className="block w-full px-3 py-2 text-right text-sm hover:bg-muted" onClick={() => { setDraft({ ...draft, items: [...draft.items, { productId: p.id, name: p.name, extra: 0 }] }); setAdding(""); }}>{p.code ? `${p.code} - ` : ""}{p.name}</button>)}</div>}</div>
        </div>
        <div className="flex gap-2 border-t px-5 py-3"><Button type="submit" disabled={save.isPending}>{save.isPending ? "جاري الحفظ..." : "حفظ"}</Button><Button type="button" variant="outline" onClick={() => setDraft(null)}>إلغاء</Button></div>
      </form>
    </div>}
  </div>;
}

/** On the product card: whether it is a combo, and of which groups. */
export function ProductCombo({ productId, readOnly }: { productId: number; readOnly?: boolean }) {
  const utils = trpc.useUtils(); const { data: groups = [] } = trpc.combos.list.useQuery(); const { data: stored } = trpc.combos.ofProduct.useQuery({ productId });
  const [typed, setTyped] = useState<number[] | null>(null); const chosen = typed ?? stored ?? [];
  const save = trpc.combos.saveProduct.useMutation({ onSuccess: async () => { toast.success(chosen.length ? "تم حفظ التركيبة" : "لم يعد الصنف تركيبة"); setTyped(null); await utils.combos.ofProduct.invalidate({ productId }); void utils.pos.till.invalidate(); }, onError: e => toast.error(e.message) });
  const free = groups.filter(g => !chosen.includes(g.id));
  return (
    <fieldset disabled={readOnly} className="mb-2 space-y-2 rounded border border-slate-200 p-3 text-xs dark:border-slate-700"><legend className="px-1 font-semibold">التركيبة (كومبو)</legend>
      <p className="text-muted-foreground">إذا كان الصنف وجبة تُختار مكوناتها: أضف مجموعاتها بالترتيب. نوع الصنف «خدمة»، وضريبته مثل ضريبة أصنافه، والمخزون يُصرف من الأصناف المختارة.</p>
      {chosen.map((id, i) => { const g = groups.find(x => x.id === id); return g && <div key={id} className="flex items-center gap-2 border-b pb-1 last:border-0"><b className="w-6 text-center text-muted-foreground">{i + 1}</b><b className="w-32">{g.name}</b><span className="flex-1 text-muted-foreground">{g.items.map(x => x.name).join("، ")}</span><Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label={`إزالة ${g.name}`} onClick={() => setTyped(chosen.filter(x => x !== id))}><Trash2 className="h-3.5 w-3.5 text-destructive" /></Button></div>; })}
      <div className="flex flex-wrap items-center gap-2">
        {free.length > 0 ? <select aria-label="إضافة مجموعة" className="h-8 w-56 rounded border border-slate-300 bg-white px-2" value="" onChange={e => { const g = Number(e.target.value); if (g) setTyped([...chosen, g]); }}><option value="">إضافة مجموعة...</option>{free.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select> : groups.length === 0 && <span className="text-muted-foreground">أنشئ المجموعات أولًا من «خيارات التركيبات».</span>}
        {typed && <Button type="button" size="sm" disabled={save.isPending} onClick={() => save.mutate({ productId, groupIds: chosen })}>{save.isPending ? "جاري الحفظ..." : "حفظ التركيبة"}</Button>}
        {typed && <Button type="button" size="sm" variant="outline" onClick={() => setTyped(null)}>تراجع</Button>}
      </div>
    </fieldset>
  );
}
