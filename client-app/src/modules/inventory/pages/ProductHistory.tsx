import type { ReactNode } from "react";
import { trpc } from "@/shared/lib/trpc";

const qty = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 3 });
const money = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const monthName = (ym: string) => { const [y, m] = ym.split("-"); return `${MONTHS[Number(m) - 1] ?? m} ${y}`; };

function Section({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded border border-slate-200 dark:border-slate-700">
      <h3 className="flex items-center justify-between gap-2 border-b border-[#CFCFCF] bg-[var(--tone-EBE7DF)] px-3 py-1.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
        <span>{title}</span>{note && <span className="font-normal text-slate-500">{note}</span>}
      </h3>
      {children}
    </section>
  );
}

const useHistory = (productId: number) => trpc.products.history.useQuery({ id: productId }, { staleTime: 30_000 });

/** The last purchases of the product: who it was bought from, and at what price. */
export function LastSuppliers({ productId }: { productId: number }) {
  const { data } = useHistory(productId);
  const cell = (label: string, name?: string, date?: string | null) => (
    <div className="min-w-0">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="truncate text-sm font-medium text-slate-700 dark:text-slate-200" title={name || undefined}>{name || "—"}</p>
      {date && <p className="text-[11px] text-slate-400">{date}</p>}
    </div>
  );
  return <>{cell("آخر مورد", data?.last?.supplier, data?.last?.date)}{cell("المورد السابق", data?.previous?.supplier, data?.previous?.date)}</>;
}

/** The product's costs from its documents, per base unit after the line discount. */
export function ProductCosts({ productId, unit }: { productId: number; unit: string }) {
  const { data, isLoading, error } = useHistory(productId);
  if (error) return <p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">تعذّر تحميل التكاليف: {error.message}</p>;
  if (data && !data.showCost) return <Section title="التكاليف"><p className="p-4 text-center text-sm text-slate-400">التكاليف غير متاحة ضمن صلاحياتك.</p></Section>;
  const rows: Array<{ label: string; hint: string; p: { price: number | null; currency: string; rate: number; date: string | null; number: string; supplier: string } | null }> = [
    { label: "آخر سعر شراء", hint: "من آخر فاتورة مشتريات", p: data?.last ?? null },
    { label: "سعر الشراء السابق", hint: "من الفاتورة التي قبلها", p: data?.previous ?? null },
    { label: "آخر طلبية", hint: "من آخر أمر شراء", p: data?.order ?? null },
  ];
  return (
    <Section title="التكاليف من المستندات" note={`لكل ${unit || "وحدة"}، بعد خصم السطر وقبل الضريبة`}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[#BEBEBE] bg-[var(--tone-F0EDE8)] text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-400">
              <th scope="col" className="px-3 py-1.5 text-right font-medium">نوع التكلفة</th>
              <th scope="col" className="px-3 py-1.5 text-left font-medium">التكلفة</th>
              <th scope="col" className="px-3 py-1.5 text-right font-medium">العملة</th>
              <th scope="col" className="px-3 py-1.5 text-left font-medium">المعدل</th>
              <th scope="col" className="px-3 py-1.5 text-right font-medium">التاريخ</th>
              <th scope="col" className="px-3 py-1.5 text-right font-medium">المستند</th>
              <th scope="col" className="px-3 py-1.5 text-right font-medium">المورد</th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-400">جاري التحميل…</td></tr> : <>
              {rows.map(r => (
                <tr key={r.label} className="border-b border-slate-100 dark:border-slate-700/50">
                  <td className="px-3 py-1.5"><span className="text-slate-700 dark:text-slate-300">{r.label}</span><span className="block text-[11px] text-slate-400">{r.hint}</span></td>
                  <td dir="ltr" className="px-3 py-1.5 text-left font-mono font-semibold text-slate-800 dark:text-slate-200">{r.p?.price == null ? "—" : money(r.p.price)}</td>
                  <td className="px-3 py-1.5 text-xs text-slate-500">{r.p?.currency ?? "—"}</td>
                  <td dir="ltr" className="px-3 py-1.5 text-left font-mono text-xs text-slate-500">{r.p ? money(r.p.rate) : "—"}</td>
                  <td className="px-3 py-1.5 text-xs text-slate-500">{r.p?.date ?? "—"}</td>
                  <td className="px-3 py-1.5 text-xs text-slate-500">{r.p?.number || "—"}</td>
                  <td className="max-w-40 truncate px-3 py-1.5 text-xs text-slate-500" title={r.p?.supplier || undefined}>{r.p?.supplier || "—"}</td>
                </tr>
              ))}
              <tr className="bg-blue-50/50 dark:bg-blue-900/10">
                <td className="px-3 py-1.5"><span className="font-semibold text-blue-700 dark:text-blue-400">متوسط التكلفة</span><span className="block text-[11px] text-slate-400">متوسط المخزون في الفروع (آخر متوسط إن كان الرصيد سالبًا)</span></td>
                <td dir="ltr" className="px-3 py-1.5 text-left font-mono font-semibold text-blue-700 dark:text-blue-400">{data?.avgCost == null ? "—" : money(data.avgCost)}</td>
                <td className="px-3 py-1.5 text-xs text-slate-500" colSpan={5}>بالعملة الأساسية — رصيد حالي {qty(data?.quantity ?? 0)}</td>
              </tr>
            </>}
          </tbody>
        </table>
      </div>
      {!isLoading && !data?.last && <p className="border-t border-slate-100 px-3 py-2 text-xs text-slate-400 dark:border-slate-700">لا توجد فواتير مشتريات معتمدة لهذا الصنف بعد.</p>}
    </Section>
  );
}

/** What the product did: when it was last bought and sold, and month by month over the last year. */
export function ProductStats({ productId, unit }: { productId: number; unit: string }) {
  const { data, isLoading, error } = useHistory(productId);
  if (error) return <p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">تعذّر تحميل الإحصائيات: {error.message}</p>;
  const months = data?.months ?? [];
  const sold = months.reduce((s, m) => s + m.sold, 0); const sales = months.reduce((s, m) => s + m.sales, 0);
  const bought = months.reduce((s, m) => s + m.bought, 0); const purchases = months.reduce((s, m) => s + (m.purchases ?? 0), 0);
  const peak = Math.max(1, ...months.map(m => Math.abs(m.sold)));
  const tiles = [
    { label: "الكمية الآنية", value: qty(data?.quantity ?? 0), hint: unit },
    { label: "آخر بيع", value: data?.lastSale ?? "—", hint: data?.lastSale ? "" : "لم يُبع بعد" },
    { label: "آخر شراء", value: data?.last?.date ?? "—", hint: data?.last?.supplier ?? "لم يُشترَ بعد" },
    { label: "مبيعات 12 شهرًا", value: qty(sold), hint: `بقيمة ${money(sales)}` },
  ];
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {isLoading ? Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-16 animate-pulse rounded bg-slate-100 dark:bg-slate-700" />)
          : tiles.map(t => (
            <div key={t.label} className="rounded border border-slate-200 bg-white p-2 text-center dark:border-slate-700 dark:bg-slate-800">
              <p className="text-xs text-slate-500">{t.label}</p>
              <p dir="ltr" className="font-mono text-lg font-bold text-slate-800 dark:text-slate-100">{t.value}</p>
              {t.hint && <p className="truncate text-[11px] text-slate-400" title={t.hint}>{t.hint}</p>}
            </div>
          ))}
      </div>
      <Section title="الإحصائيات الشهرية" note="آخر 12 شهرًا، بعد المرتجعات وقبل الضريبة، بالعملة الأساسية">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#BEBEBE] bg-[var(--tone-F0EDE8)] text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-400">
                <th scope="col" className="px-3 py-1.5 text-right font-medium">الشهر</th>
                <th scope="col" className="px-3 py-1.5 text-left font-medium">كمية المبيعات</th>
                <th scope="col" className="w-32 px-3 py-1.5 font-medium"><span className="sr-only">رسم المبيعات</span></th>
                <th scope="col" className="px-3 py-1.5 text-left font-medium">قيمة المبيعات</th>
                <th scope="col" className="px-3 py-1.5 text-left font-medium">كمية المشتريات</th>
                {data?.showCost && <th scope="col" className="px-3 py-1.5 text-left font-medium">قيمة المشتريات</th>}
              </tr>
            </thead>
            <tbody>
              {isLoading ? <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-400">جاري التحميل…</td></tr> : <>
                {months.map(m => (
                  <tr key={m.month} className="border-b border-slate-100 dark:border-slate-700/50">
                    <td className="px-3 py-1 text-slate-700 dark:text-slate-300">{monthName(m.month)}</td>
                    <td dir="ltr" className={`px-3 py-1 text-left font-mono ${m.sold ? "text-slate-800 dark:text-slate-200" : "text-slate-300"}`}>{qty(m.sold)}</td>
                    <td className="px-3 py-1"><div className="h-2 rounded bg-blue-400/70" style={{ width: `${Math.max(0, m.sold) / peak * 100}%` }} /></td>
                    <td dir="ltr" className={`px-3 py-1 text-left font-mono ${m.sales ? "text-slate-700 dark:text-slate-300" : "text-slate-300"}`}>{money(m.sales)}</td>
                    <td dir="ltr" className={`px-3 py-1 text-left font-mono ${m.bought ? "text-slate-700 dark:text-slate-300" : "text-slate-300"}`}>{qty(m.bought)}</td>
                    {data?.showCost && <td dir="ltr" className={`px-3 py-1 text-left font-mono ${m.purchases ? "text-slate-700 dark:text-slate-300" : "text-slate-300"}`}>{money(m.purchases ?? 0)}</td>}
                  </tr>
                ))}
                <tr className="bg-blue-50/50 font-semibold dark:bg-blue-900/10">
                  <td className="px-3 py-1.5 text-blue-700 dark:text-blue-400">الإجمالي</td>
                  <td dir="ltr" className="px-3 py-1.5 text-left font-mono">{qty(sold)}</td><td />
                  <td dir="ltr" className="px-3 py-1.5 text-left font-mono">{money(sales)}</td>
                  <td dir="ltr" className="px-3 py-1.5 text-left font-mono">{qty(bought)}</td>
                  {data?.showCost && <td dir="ltr" className="px-3 py-1.5 text-left font-mono">{money(purchases)}</td>}
                </tr>
              </>}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}
