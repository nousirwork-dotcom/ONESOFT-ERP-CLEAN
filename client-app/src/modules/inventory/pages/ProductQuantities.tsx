import { useMemo, useState } from "react";
import { trpc } from "@/shared/lib/trpc";

/** A unit of the product: how many of its base unit one of it holds. */
export type QuantityUnit = { unit: string; conv: number };

type Branch = { id: number; name: string; live: number; posted: number; unposted: number; cost: number | null; counted: number | null; countedOn: string | null };

const ALL = 0;
const qty = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const money = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });

/**
 * The product card's quantities, branch by branch: what is there now, what of it is posted, what waits to be posted,
 * the average cost and value, and the last count. Every branch the user works in is listed, with nothing there too.
 * The tiles show the chosen branch or all of them; the unit turns every quantity into that unit.
 */
export function ProductQuantities({ productId, units }: { productId: number; units: QuantityUnit[] }) {
  const { data, isLoading, error } = trpc.products.quantities.useQuery({ id: productId });
  const [chosen, setChosen] = useState(ALL);
  const [unitAt, setUnitAt] = useState(0);
  const unit = units[unitAt] ?? units[0] ?? { unit: "", conv: 1 };
  const per = unit.conv > 0 ? unit.conv : 1;

  const branches: Branch[] = data?.branches ?? [];
  const total = useMemo<Branch>(() => {
    const live = branches.reduce((sum, b) => sum + b.live, 0);
    const held = branches.filter(b => b.live > 0 && b.cost != null);
    const heldQty = held.reduce((sum, b) => sum + b.live, 0);
    const counted = branches.filter(b => b.counted != null);
    return {
      id: ALL, name: "إجماليات", live,
      posted: branches.reduce((sum, b) => sum + b.posted, 0),
      unposted: branches.reduce((sum, b) => sum + b.unposted, 0),
      cost: data?.showCost ? (heldQty ? held.reduce((sum, b) => sum + b.live * (b.cost ?? 0), 0) / heldQty : 0) : null,
      counted: counted.length ? counted.reduce((sum, b) => sum + (b.counted ?? 0), 0) : null,
      countedOn: counted.map(b => b.countedOn ?? "").sort().at(-1) || null,
    };
  }, [branches, data?.showCost]);
  const shown = chosen === ALL ? total : branches.find(b => b.id === chosen) ?? total;
  const inUnit = (value: number) => value / per;
  const costInUnit = (value: number | null) => (value == null ? null : value * per);
  const valueOf = (b: Branch) => (b.cost == null ? null : b.live * b.cost);

  if (error) return <p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">تعذّر تحميل الكميات: {error.message}</p>;

  const tiles: Array<{ label: string; value: string; hint?: string; tone?: "warn" | "main" }> = [
    { label: "الكمية الآنية", value: qty(inUnit(shown.live)), hint: "كل المستندات المحفوظة", tone: shown.live < 0 ? "warn" : "main" },
    { label: "الكمية المرحّلة", value: qty(inUnit(shown.posted)), hint: "المستندات المرحّلة فقط" },
    { label: "حركات غير مرحّلة", value: qty(inUnit(shown.unposted)), hint: "محفوظة ولم ترحّل بعد", tone: shown.unposted ? "warn" : undefined },
    ...(data?.showCost ? [
      { label: "متوسط التكلفة", value: money(costInUnit(shown.cost) ?? 0), hint: `للـ${unit.unit || "وحدة"}` },
      { label: "قيمة المخزون", value: money(valueOf(shown) ?? 0), hint: "الكمية الآنية × متوسط التكلفة" },
    ] : []),
    { label: "آخر جرد", value: shown.counted == null ? "—" : qty(inUnit(shown.counted)), hint: shown.countedOn ?? "لم يُجرد بعد" },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-4 rounded border border-slate-200 bg-[var(--tone-F5F0E8)] px-3 py-2 dark:border-slate-700 dark:bg-slate-800/60">
        <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
          وحدة الكميات
          <select value={unitAt} onChange={e => setUnitAt(Number(e.target.value))} className="h-7 min-w-32 rounded border border-slate-300 bg-white px-2 text-sm font-normal focus:border-blue-500 focus:outline-none dark:border-slate-600 dark:bg-slate-800">
            {units.map((u, i) => <option key={`${u.unit}-${i}`} value={i}>{u.unit || "الوحدة الأساسية"}{i > 0 && u.conv !== 1 ? ` (= ${u.conv} ${units[0]?.unit ?? ""})` : ""}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
          المخزن
          <select value={chosen} onChange={e => setChosen(Number(e.target.value))} className="h-7 min-w-40 rounded border border-slate-300 bg-white px-2 text-sm font-normal focus:border-blue-500 focus:outline-none dark:border-slate-600 dark:bg-slate-800">
            <option value={ALL}>إجماليات — كل الفروع</option>
            {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
      </div>

      <section aria-label={`كميات ${shown.name}`} className="rounded border border-slate-200 dark:border-slate-700">
        <h3 className="border-b border-[#CFCFCF] bg-[var(--tone-EBE7DF)] px-3 py-1.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
          الكميات: {chosen === ALL ? "كل الفروع" : shown.name}
        </h3>
        <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-3 lg:grid-cols-6">
          {isLoading ? Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-16 animate-pulse rounded bg-slate-100 dark:bg-slate-700" />)
            : tiles.map(t => (
              <div key={t.label} className={`rounded border p-2 text-center ${t.tone === "warn" ? "border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-900/20" : t.tone === "main" ? "border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-900/20" : "border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800"}`}>
                <p className="text-xs text-slate-500 dark:text-slate-400">{t.label}</p>
                <p dir="ltr" className={`font-mono text-lg font-bold ${t.tone === "warn" ? "text-amber-700 dark:text-amber-300" : t.tone === "main" ? "text-blue-700 dark:text-blue-300" : "text-slate-700 dark:text-slate-200"}`}>{t.value}</p>
                {t.hint && <p className="truncate text-[11px] text-slate-400" title={t.hint}>{t.hint}</p>}
              </div>
            ))}
        </div>
        {!isLoading && shown.live < 0 && <p className="mx-3 mb-3 rounded border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-800">الرصيد سالب: صُرف من الصنف أكثر من المتوفر في {chosen === ALL ? "الفروع" : shown.name}.</p>}
      </section>

      <section className="rounded border border-slate-200 dark:border-slate-700">
        <h3 className="border-b border-[#CFCFCF] bg-[var(--tone-EBE7DF)] px-3 py-1.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
          الكميات حسب الفرع <span className="font-normal text-slate-500">— بالـ{unit.unit || "وحدة"}، اختر فرعًا لعرض تفاصيله</span>
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#BEBEBE] bg-[var(--tone-F0EDE8)] text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-400">
                <th scope="col" className="w-8 px-3 py-1.5 text-right font-medium">#</th>
                <th scope="col" className="px-3 py-1.5 text-right font-medium">الفرع / المخزن</th>
                <th scope="col" className="px-3 py-1.5 text-left font-medium">الكمية الآنية</th>
                <th scope="col" className="px-3 py-1.5 text-left font-medium">المرحّلة</th>
                <th scope="col" className="px-3 py-1.5 text-left font-medium">غير مرحّلة</th>
                {data?.showCost && <th scope="col" className="px-3 py-1.5 text-left font-medium">متوسط التكلفة</th>}
                {data?.showCost && <th scope="col" className="px-3 py-1.5 text-left font-medium">القيمة</th>}
                <th scope="col" className="px-3 py-1.5 text-left font-medium">آخر جرد</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-400">جاري التحميل…</td></tr>
                : [total, ...branches].map((b, i) => {
                  const on = chosen === b.id; const sum = b.id === ALL;
                  return (
                    <tr key={b.id} aria-selected={on} tabIndex={0} onClick={() => setChosen(b.id)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setChosen(b.id); } }}
                      className={`cursor-pointer border-b border-slate-100 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-400 dark:border-slate-700/50 ${on ? "bg-blue-50 dark:bg-blue-900/20" : "hover:bg-slate-50 dark:hover:bg-slate-800/30"} ${sum ? "font-semibold" : ""}`}>
                      <td className="px-3 py-1.5 text-xs text-slate-500">{sum ? "—" : i}</td>
                      <td className={`px-3 py-1.5 ${sum ? "text-blue-700 dark:text-blue-400" : "text-slate-700 dark:text-slate-300"}`}>{b.name}</td>
                      <td dir="ltr" className={`px-3 py-1.5 text-left font-mono ${b.live < 0 ? "text-amber-700" : "text-slate-800 dark:text-slate-200"}`}>{qty(inUnit(b.live))}</td>
                      <td dir="ltr" className="px-3 py-1.5 text-left font-mono text-slate-600 dark:text-slate-300">{qty(inUnit(b.posted))}</td>
                      <td dir="ltr" className={`px-3 py-1.5 text-left font-mono ${b.unposted ? "text-amber-700" : "text-slate-400"}`}>{qty(inUnit(b.unposted))}</td>
                      {data?.showCost && <td dir="ltr" className="px-3 py-1.5 text-left font-mono text-slate-600 dark:text-slate-300">{money(costInUnit(b.cost) ?? 0)}</td>}
                      {data?.showCost && <td dir="ltr" className="px-3 py-1.5 text-left font-mono text-slate-600 dark:text-slate-300">{money(valueOf(b) ?? 0)}</td>}
                      <td className="px-3 py-1.5 text-left text-slate-500">{b.counted == null ? "—" : <><span dir="ltr" className="font-mono">{qty(inUnit(b.counted))}</span> <span className="text-[11px]">{b.countedOn}</span></>}</td>
                    </tr>
                  );
                })}
              {!isLoading && !branches.length && <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-400">لا توجد فروع ضمن صلاحياتك.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
