import { trpc } from "@/shared/lib/trpc";

/** On the product card: whether the till shows it, under its main category and any more, and whether it may be sold with none in stock. Saved with the card. */
export default function PosFields({ visible, category, more, negative, readOnly, onChange }: { negative: "" | "yes" | "no"; visible: boolean; category: string; more: number[]; readOnly: boolean; onChange: (values: Partial<{ posVisible: boolean; posCategoryId: string; posMoreCategories: number[]; negativeStock: "" | "yes" | "no" }>) => void }) {
  const { data } = trpc.pos.categories.useQuery();
  // The main one is not offered again among the more.
  const others = (data ?? []).filter(c => String(c.id) !== category);
  const toggle = (id: number, on: boolean) => onChange({ posMoreCategories: on ? [...more.filter(c => c !== id), id] : more.filter(c => c !== id) });
  return (
    <fieldset disabled={readOnly} className="mb-2 flex flex-wrap items-center gap-x-6 gap-y-3 rounded border border-slate-200 p-3 text-xs dark:border-slate-700"><legend className="px-1 font-semibold">البيع ونقطة البيع</legend>
      <label className="flex items-center gap-2"><input type="checkbox" checked={visible} onChange={e => onChange({ posVisible: e.target.checked, posCategoryId: category })} />يظهر في نقطة البيع</label>
      {visible && <label className="flex items-center gap-2">الفئة الرئيسية<select className="h-8 w-52 rounded border border-slate-300 bg-white px-2 text-xs" value={category} onChange={e => onChange({ posVisible: visible, posCategoryId: e.target.value, posMoreCategories: more.filter(c => String(c) !== e.target.value) })}><option value="">حسب مجموعة الصنف</option>{data?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
      <label className="flex items-center gap-2">البيع بدون رصيد<select className="h-8 w-40 rounded border border-slate-300 bg-white px-2 text-xs" value={negative} onChange={e => onChange({ negativeStock: e.target.value as typeof negative })}><option value="">حسب إعداد الفرع</option><option value="yes">مسموح</option><option value="no">ممنوع</option></select></label>
      {visible && others.length > 0 && <div role="group" aria-label="فئات إضافية" className="flex w-full flex-wrap items-center gap-2">
        <span className="text-slate-600 dark:text-slate-300">يظهر أيضًا في:</span>
        {others.map(c => { const on = more.includes(c.id); return <label key={c.id} className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 ${on ? "border-primary bg-primary/10 font-semibold text-primary" : "border-slate-300 bg-white text-slate-700 dark:bg-slate-900 dark:text-slate-200"}`}><input type="checkbox" className="h-3.5 w-3.5" checked={on} onChange={e => toggle(c.id, e.target.checked)} />{c.name}</label>; })}
      </div>}
    </fieldset>);
}
