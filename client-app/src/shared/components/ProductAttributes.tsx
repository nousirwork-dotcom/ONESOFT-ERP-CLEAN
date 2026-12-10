import { useState } from "react";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { trpc, type RouterOutputs } from "@/shared/lib/trpc";

type Attribute = RouterOutputs["attributes"]["list"][number];
type Draft = { id?: number; name: string; display: Attribute["display"]; createVariant: Attribute["createVariant"]; values: Array<{ id?: number; name: string; extra: number; color: string }> };
export const DISPLAYS: Record<Attribute["display"], string> = { pills: "أزرار (اختيار واحد)", radio: "راديو (اختيار واحد)", select: "قائمة (اختيار واحد)", color: "ألوان (اختيار واحد)", multi: "اختيار متعدد" };
export const CREATE_VARIANT: Record<Attribute["createVariant"], string> = { never: "مطلقًا: اختيار وسعر فقط", instant: "فورًا: كل التوليفات عند الحفظ", dynamic: "عند أول بيع أو شراء" };
const FIELD = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";
const blank = (): Draft => ({ name: "", display: "pills", createVariant: "never", values: [{ name: "", extra: 0, color: "" }] });

/** «الخصائص»: every attribute, its values and their extra prices, and whether it makes variants. */
export function AttributesForm({ onClose }: { onClose?: () => void }) {
  const utils = trpc.useUtils(); const { data: list = [] } = trpc.attributes.list.useQuery(); const [draft, setDraft] = useState<Draft | null>(null);
  const save = trpc.attributes.save.useMutation({ onSuccess: async () => { toast.success("تم حفظ الخاصية"); await utils.attributes.invalidate(); void utils.pos.till.invalidate(); setDraft(null); }, onError: e => toast.error(e.message) });
  const remove = trpc.attributes.remove.useMutation({ onSuccess: async () => { toast.success("تم حذف الخاصية"); await utils.attributes.invalidate(); }, onError: e => toast.error(e.message) });
  const value = (i: number, v: Partial<Draft["values"][number]>) => setDraft(d => d && { ...d, values: d.values.map((x, k) => (k === i ? { ...x, ...v } : x)) });
  return <div className="mx-auto max-w-4xl space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="text-lg font-semibold">الخصائص</h2><p className="text-sm text-muted-foreground">اختيارات الصنف عند البيع (الأطباق الجانبية، الإضافات) بسعر إضافي لكل قيمة، أو خصائص تُنشئ متغيرات (المقاس، اللون) لكل منها كود ورصيد مستقل. تُحدَّد خصائص كل صنف في كارت الصنف.</p></div>
      <div className="flex gap-2"><Button type="button" onClick={() => setDraft(blank())}><Plus className="h-4 w-4" />خاصية جديدة</Button>{onClose && <Button type="button" variant="outline" onClick={onClose}>رجوع</Button>}</div></div>
    <div className="overflow-auto rounded-xl border bg-card"><table className="w-full text-sm"><thead className="bg-muted/60"><tr><th className="px-3 py-2 text-right">الخاصية</th><th className="px-3 py-2 text-right">طريقة العرض</th><th className="px-3 py-2 text-right">إنشاء المتغيّر</th><th className="px-3 py-2 text-right">القيم</th><th /></tr></thead>
      <tbody>{list.length === 0 ? <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">لا توجد خصائص. أضف أول خاصية.</td></tr> : list.map(a => <tr key={a.id} className="border-t">
        <td className="px-3 py-2 font-semibold">{a.name}</td><td className="px-3 py-2">{DISPLAYS[a.display]}</td><td className="px-3 py-2">{CREATE_VARIANT[a.createVariant]}</td>
        <td className="px-3 py-2 text-muted-foreground">{a.values.map(v => v.extra ? `${v.name} (+${v.extra})` : v.name).join("، ")}</td>
        <td className="whitespace-nowrap px-3 py-2"><Button type="button" size="icon" variant="ghost" aria-label={`تعديل ${a.name}`} onClick={() => setDraft({ ...a, values: a.values.map(v => ({ ...v })) })}><Pencil className="h-4 w-4" /></Button><Button type="button" size="icon" variant="ghost" aria-label={`حذف ${a.name}`} onClick={() => { if (window.confirm(`حذف الخاصية «${a.name}»؟`)) remove.mutate({ id: a.id }); }}><Trash2 className="h-4 w-4 text-destructive" /></Button></td>
      </tr>)}</tbody></table></div>
    {draft && <div role="dialog" aria-modal="true" aria-label={draft.id ? `تعديل ${draft.name}` : "خاصية جديدة"} dir="rtl" className="fixed inset-0 z-[9000] flex items-center justify-center bg-black/40 p-4" onKeyDown={e => { if (e.key === "Escape") setDraft(null); }}>
      <form className="flex max-h-full w-full max-w-3xl flex-col rounded-2xl bg-card shadow-2xl" onSubmit={e => { e.preventDefault(); save.mutate({ ...draft, values: draft.values.filter(v => v.name.trim()) }); }}>
        <div className="border-b px-5 py-3 font-semibold">{draft.id ? `تعديل الخاصية ${draft.name}` : "خاصية جديدة"}</div>
        <div className="flex-1 space-y-4 overflow-auto p-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-sm"><span>اسم الخاصية</span><Input autoFocus required maxLength={100} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
            <label className="space-y-1 text-sm"><span>طريقة العرض</span><select className={FIELD} value={draft.display} onChange={e => setDraft({ ...draft, display: e.target.value as Draft["display"], ...(e.target.value === "multi" ? { createVariant: "never" } : {}) })}>{Object.entries(DISPLAYS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label className="space-y-1 text-sm"><span>إنشاء المتغيّر</span><select className={FIELD} value={draft.createVariant} disabled={draft.display === "multi"} onChange={e => setDraft({ ...draft, createVariant: e.target.value as Draft["createVariant"] })}>{Object.entries(CREATE_VARIANT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          </div>
          <p className="text-xs text-muted-foreground">{draft.createVariant === "never" ? "الاختيار يُكتب بجوار اسم الصنف في الطلب والإيصال والفاتورة، وسعره الإضافي يُضاف إلى سعر الصنف، والمخزون من الصنف نفسه." : "كل توليفة من قيم خصائص المتغيرات تصير صنفًا مستقلًا بكود وباركود وسعر ورصيد خاص به. السعر الإضافي يُضاف إلى سعر المتغيّر عند إنشائه."}</p>
          <table className="w-full text-sm"><thead><tr className="text-muted-foreground"><th className="py-1 text-right font-medium">القيمة</th><th className="py-1 text-right font-medium">السعر الإضافي</th>{draft.display === "color" && <th className="py-1 text-right font-medium">اللون</th>}<th /></tr></thead>
            <tbody>{draft.values.map((v, i) => <tr key={i}>
              <td className="py-1 pl-2"><Input aria-label={`القيمة ${i + 1}`} maxLength={100} value={v.name} onChange={e => value(i, { name: e.target.value })} /></td>
              <td className="w-36 py-1 pl-2"><Input aria-label={`السعر الإضافي ${i + 1}`} type="number" min={0} step="0.01" dir="ltr" value={v.extra || ""} onChange={e => value(i, { extra: Math.max(0, Number(e.target.value) || 0) })} /></td>
              {draft.display === "color" && <td className="w-20 py-1 pl-2"><input aria-label={`لون ${i + 1}`} type="color" className="h-9 w-14 rounded border" value={v.color || "#ffffff"} onChange={e => value(i, { color: e.target.value })} /></td>}
              <td className="w-28 whitespace-nowrap py-1"><Button type="button" size="icon" variant="ghost" aria-label="لأعلى" disabled={i === 0} onClick={() => setDraft({ ...draft, values: draft.values.map((x, k) => (k === i - 1 ? draft.values[i] : k === i ? draft.values[i - 1] : x)) })}><ArrowUp className="h-4 w-4" /></Button><Button type="button" size="icon" variant="ghost" aria-label="لأسفل" disabled={i === draft.values.length - 1} onClick={() => setDraft({ ...draft, values: draft.values.map((x, k) => (k === i + 1 ? draft.values[i] : k === i ? draft.values[i + 1] : x)) })}><ArrowDown className="h-4 w-4" /></Button><Button type="button" size="icon" variant="ghost" aria-label={`حذف القيمة ${i + 1}`} onClick={() => setDraft({ ...draft, values: draft.values.filter((_, k) => k !== i) })}><Trash2 className="h-4 w-4 text-destructive" /></Button></td>
            </tr>)}</tbody></table>
          <Button type="button" variant="outline" size="sm" onClick={() => setDraft({ ...draft, values: [...draft.values, { name: "", extra: 0, color: "" }] })}><Plus className="h-4 w-4" />إضافة قيمة</Button>
        </div>
        <div className="flex gap-2 border-t px-5 py-3"><Button type="submit" disabled={save.isPending}>{save.isPending ? "جاري الحفظ..." : "حفظ"}</Button><Button type="button" variant="outline" onClick={() => setDraft(null)}>إلغاء</Button></div>
      </form>
    </div>}
  </div>;
}

/** On the product card: its attributes, which of their values it takes, whether a choice is a must; and its variants. */
export function ProductAttributes({ productId, readOnly }: { productId: number; readOnly?: boolean }) {
  const utils = trpc.useUtils(); const { data: all = [] } = trpc.attributes.list.useQuery(); const { data } = trpc.attributes.ofProduct.useQuery({ productId });
  const [typed, setTyped] = useState<Array<{ attributeId: number; required: boolean; valueIds: number[] }> | null>(null); const lines = typed ?? data?.lines ?? [];
  const save = trpc.attributes.saveProduct.useMutation({ onSuccess: async r => { toast.success(r.made ? `تم الحفظ وإنشاء ${r.made} متغيّر` : "تم حفظ خصائص الصنف"); setTyped(null); await utils.attributes.ofProduct.invalidate({ productId }); void utils.pos.till.invalidate(); }, onError: e => toast.error(e.message) });
  const make = trpc.attributes.variant.useMutation({ onSuccess: async () => { toast.success("تم إنشاء المتغيّر"); await utils.attributes.ofProduct.invalidate({ productId }); }, onError: e => toast.error(e.message) });
  const [combo, setCombo] = useState<Record<number, number>>({});
  if (data?.variantOf) return <p className="mb-2 rounded border border-slate-200 p-3 text-xs text-muted-foreground">هذا الصنف متغيّر من صنف آخر: خصائصه في الصنف الأصلي.</p>;
  const put = (lines2: typeof lines) => setTyped(lines2); const free = all.filter(a => !lines.some(l => l.attributeId === a.id));
  const dynamic = lines.map(l => all.find(a => a.id === l.attributeId)).filter((a): a is Attribute => !!a && a.createVariant === "dynamic");
  return (
    <fieldset disabled={readOnly} className="mb-2 space-y-2 rounded border border-slate-200 p-3 text-xs dark:border-slate-700"><legend className="px-1 font-semibold">الخصائص والمتغيرات</legend>
      {lines.length === 0 && <p className="text-muted-foreground">لا خصائص لهذا الصنف.</p>}
      {lines.map((l, i) => { const a = all.find(x => x.id === l.attributeId); if (!a) return null; return (
        <div key={l.attributeId} className="flex flex-wrap items-center gap-2 border-b pb-2 last:border-0">
          <b className="w-32">{a.name}</b><span className="text-muted-foreground">{a.createVariant === "never" ? "اختيار" : "متغيرات"}</span>
          {a.createVariant === "never" && <label className="flex items-center gap-1"><input type="checkbox" checked={l.required} onChange={e => put(lines.map((x, k) => (k === i ? { ...x, required: e.target.checked } : x)))} />إجباري</label>}
          <span className="flex flex-wrap gap-1">{a.values.map(v => { const on = !l.valueIds.length || l.valueIds.includes(v.id); return <button key={v.id} type="button" aria-pressed={on} title={on ? "مستخدمة في الصنف" : "غير مستخدمة في الصنف"} onClick={() => { const now = l.valueIds.length ? l.valueIds : a.values.map(x => x.id); const next = now.includes(v.id) ? now.filter(x => x !== v.id) : [...now, v.id]; put(lines.map((x, k) => (k === i ? { ...x, valueIds: next.length === a.values.length ? [] : next } : x))); }} className={`rounded-full border px-2 py-0.5 ${on ? "border-primary bg-primary/10 text-primary" : "border-slate-300 text-slate-400 line-through"}`}>{v.name}</button>; })}</span>
          <Button type="button" size="icon" variant="ghost" className="ms-auto h-7 w-7" aria-label={`إزالة ${a.name}`} onClick={() => put(lines.filter((_, k) => k !== i))}><Trash2 className="h-3.5 w-3.5 text-destructive" /></Button>
        </div>); })}
      <div className="flex flex-wrap items-center gap-2">
        {free.length > 0 && <select aria-label="إضافة خاصية" className="h-8 w-56 rounded border border-slate-300 bg-white px-2" value="" onChange={e => { const a = all.find(x => x.id === Number(e.target.value)); if (a) put([...lines, { attributeId: a.id, required: false, valueIds: [] }]); }}><option value="">إضافة خاصية...</option>{free.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
        {typed && <Button type="button" size="sm" disabled={save.isPending} onClick={() => save.mutate({ productId, lines })}>{save.isPending ? "جاري الحفظ..." : "حفظ الخصائص"}</Button>}
        {typed && <Button type="button" size="sm" variant="outline" onClick={() => setTyped(null)}>تراجع</Button>}
      </div>
      {!typed && dynamic.length > 0 && <div className="flex flex-wrap items-center gap-2 border-t pt-2"><span>إنشاء توليفة الآن:</span>{dynamic.map(a => { const line = lines.find(l => l.attributeId === a.id)!; return <select key={a.id} aria-label={a.name} className="h-8 rounded border border-slate-300 bg-white px-2" value={combo[a.id] ?? ""} onChange={e => setCombo(c => ({ ...c, [a.id]: Number(e.target.value) }))}><option value="">{a.name}</option>{a.values.filter(v => !line.valueIds.length || line.valueIds.includes(v.id)).map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</select>; })}<Button type="button" size="sm" variant="outline" disabled={make.isPending || dynamic.some(a => !combo[a.id])} onClick={() => make.mutate({ productId, valueIds: dynamic.map(a => combo[a.id]) })}>إنشاء</Button></div>}
      {!!data?.variants.length && <div className="border-t pt-2"><b>المتغيرات ({data.variants.length})</b><table className="mt-1 w-full"><thead className="text-muted-foreground"><tr><th className="text-right font-medium">الكود</th><th className="text-right font-medium">الاسم</th><th className="text-right font-medium">الباركود</th><th className="text-right font-medium">السعر</th><th className="text-right font-medium">الرصيد</th></tr></thead>
        <tbody>{data.variants.map(v => <tr key={v.id} className="border-t"><td className="py-1 font-mono">{v.code}</td><td>{v.name}</td><td dir="ltr" className="text-right">{v.barcode || "-"}</td><td dir="ltr" className="text-right">{v.price.toFixed(2)}</td><td dir="ltr" className="text-right">{v.stock}</td></tr>)}</tbody></table>
        <p className="mt-1 text-muted-foreground">كل متغيّر صنف مستقل في دليل الأصناف: افتحه لتعديل باركوده وسعره.</p></div>}
    </fieldset>
  );
}

/** «متغيرات الأصناف»: every variant made from the attributes, by its template. */
export function VariantsList() {
  const { data = [], isLoading } = trpc.attributes.variants.useQuery(); const [search, setSearch] = useState("");
  const words = search.trim().toLowerCase(); const shown = words ? data.filter(v => [v.name, v.code, v.barcode, v.template].some(x => x.toLowerCase().includes(words))) : data;
  return <div className="mx-auto max-w-5xl space-y-4">
    <div><h2 className="text-lg font-semibold">متغيرات الأصناف</h2><p className="text-sm text-muted-foreground">كل توليفة من خصائص المتغيرات صنف مستقل بكوده وباركوده وسعره ورصيده. تُنشأ من كارت الصنف الأصلي أو عند أول بيع أو شراء، وتُعدَّل من دليل الأصناف.</p></div>
    <Input aria-label="بحث" placeholder="بحث بالاسم أو الكود أو الباركود أو الصنف الأصلي" className="h-10 max-w-md" value={search} onChange={e => setSearch(e.target.value)} />
    <div data-ui="list" className="overflow-x-auto rounded-xl border bg-card"><table className="w-full text-sm"><thead className="bg-muted/40"><tr data-ui="grid-head">{["الصنف الأصلي", "الكود", "المتغيّر", "الباركود", "السعر", "الرصيد"].map(h => <th key={h} className="p-2 text-right">{h}</th>)}</tr></thead>
      <tbody className="[&>tr:nth-child(even)]:bg-gray-100/70">{isLoading ? <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">جاري التحميل...</td></tr> : shown.length === 0 ? <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">{data.length ? "لا نتائج" : "لا توجد متغيرات بعد. أضف خاصية تُنشئ متغيرات إلى صنف من كارته."}</td></tr>
        : shown.map(v => <tr key={v.id} className="border-t"><td className="p-2">{v.template}</td><td className="p-2 font-mono">{v.code}</td><td className="p-2 font-medium">{v.name}</td><td className="p-2" dir="ltr">{v.barcode || "-"}</td><td className="p-2" dir="ltr">{v.price.toFixed(2)}</td><td className={`p-2 ${v.stock < 0 ? "text-destructive" : ""}`} dir="ltr">{v.stock}</td></tr>)}</tbody></table></div>
  </div>;
}
