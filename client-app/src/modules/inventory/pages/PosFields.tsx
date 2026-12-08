import { trpc } from "@/shared/lib/trpc";

/** On the product card: whether the till shows it and in which of its categories, and whether it may be sold with none in stock. Saved with the card. */
export default function PosFields({ visible, category, negative, readOnly, onChange }: { negative: "" | "yes" | "no"; visible: boolean; category: string; readOnly: boolean; onChange: (values: Partial<{ posVisible: boolean; posCategoryId: string; negativeStock: "" | "yes" | "no" }>) => void }) {
  const { data } = trpc.pos.categories.useQuery();
  return (
    <fieldset disabled={readOnly} className="mb-2 flex flex-wrap items-center gap-6 rounded border border-slate-200 p-3 text-xs dark:border-slate-700"><legend className="px-1 font-semibold">البيع ونقطة البيع</legend>
      <label className="flex items-center gap-2"><input type="checkbox" checked={visible} onChange={e => onChange({ posVisible: e.target.checked, posCategoryId: category })} />يظهر في نقطة البيع</label>
      {visible && <label className="flex items-center gap-2">فئة نقطة البيع<select className="h-8 w-52 rounded border border-slate-300 bg-white px-2 text-xs" value={category} onChange={e => onChange({ posVisible: visible, posCategoryId: e.target.value })}><option value="">حسب مجموعة الصنف</option>{data?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
      <label className="flex items-center gap-2">البيع بدون رصيد<select className="h-8 w-40 rounded border border-slate-300 bg-white px-2 text-xs" value={negative} onChange={e => onChange({ negativeStock: e.target.value as typeof negative })}><option value="">حسب إعداد الفرع</option><option value="yes">مسموح</option><option value="no">ممنوع</option></select></label>
    </fieldset>);
}
