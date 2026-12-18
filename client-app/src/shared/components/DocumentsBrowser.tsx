import { useMemo, useState, type ElementType, type ReactNode } from "react";
import { Download, FileSpreadsheet, Plus, RefreshCw, Search, Settings, Upload } from "lucide-react";
import { exportLinesToExcel, ITEM_COLUMNS, pickLinesFile } from "@/shared/lib/documentLinesIO";
import { DateSegmentInput } from "@/shared/components/DateSegmentInput";

/**
 * A module's documents in one list, as Aswaq's: a tab for each type of document, opened on the one chosen
 * in the menu, with «إضافة» for a new one of that type and a double click to open one. Every module
 * (sales, purchases, stock, manufacturing, accounts) gives its rows in this one shape.
 */
export type BrowserRow = {
  id: number; type: string; number: string; date: string; party?: string | null;
  payment?: string | null; total?: number | null; paid?: number | null; remaining?: number | null;
  status: "draft" | "saved" | "posted" | "cancelled"; currency?: string | null;
  /** A state of its own (a production order's «مفتوح»…): shown in place of the posting state, in its colour. */
  statusText?: string;
};
export type BrowserTab = { id: string; label: string; addLabel: string; color: string };

const STATUS: Record<BrowserRow["status"], { label: string; color: string; bg: string }> = {
  draft: { label: "مسودة", color: "#6B7280", bg: "#F3F4F6" },
  saved: { label: "غير مرحّلة", color: "#B45309", bg: "#FFFBEB" },
  posted: { label: "مرحّلة", color: "#047857", bg: "#ECFDF5" },
  cancelled: { label: "ملغاة", color: "#B91C1C", bg: "#FEF2F2" },
};

const money = (n: number | null | undefined) => (n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const localDay = (d: Date) => d.toLocaleDateString("en-CA");

export default function DocumentsBrowser({ title, icon: Icon, partyLabel, tabs, initialTab, onTabChange, rows, loading, onRefresh, onAdd, onOpen, onImport, range, onRange, showMoney = true, amountLabel, rowActions }: {
  title: string; icon: ElementType; partyLabel: string; tabs: BrowserTab[]; initialTab: string; onTabChange?: (tab: string) => void;
  rows: BrowserRow[]; loading?: boolean; onRefresh: () => void;
  onAdd: (type: string) => void; onOpen: (row: BrowserRow) => void;
  /** ⚙ «استيراد»: a new document of this type, its lines from the file picked. */
  onImport?: (type: string, file: File) => void;
  range: { from: string; to: string }; onRange: (range: { from: string; to: string }) => void;
  /** Payment columns: off for documents with no amounts paid (stock vouchers, production orders). */
  showMoney?: boolean;
  /** One amount column instead of the payment ones (an entry's debit total). */
  amountLabel?: string;
  /** Buttons at the end of each row (posting, printing) where a module keeps them in its list. */
  rowActions?: (row: BrowserRow) => ReactNode;
}) {
  const [tab, setTab] = useState(initialTab);
  const [gearOpen, setGearOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ key: keyof BrowserRow; up: boolean }>({ key: "date", up: false });
  const current = tabs.find(t => t.id === tab) ?? tabs[0];

  const counts = useMemo(() => rows.reduce<Record<string, number>>((acc, row) => { acc[row.type] = (acc[row.type] ?? 0) + 1; return acc; }, {}), [rows]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows
      .filter(row => row.type === current.id)
      .filter(row => !q || row.number.toLowerCase().includes(q) || String(row.party ?? "").toLowerCase().includes(q))
      .sort((a, b) => {
        const x = a[sort.key], y = b[sort.key];
        const order = typeof x === "number" && typeof y === "number" ? x - y : String(x ?? "").localeCompare(String(y ?? ""), "ar", { numeric: true });
        return sort.up ? order : -order;
      });
  }, [rows, current.id, search, sort]);
  const totals = shown.reduce((acc, row) => ({ total: acc.total + (row.total ?? 0), paid: acc.paid + (row.paid ?? 0), remaining: acc.remaining + (row.remaining ?? 0) }), { total: 0, paid: 0, remaining: 0 });

  const period = (which: "today" | "month" | "last" | "year") => {
    const now = new Date();
    const at = { today: [now, now], month: [new Date(now.getFullYear(), now.getMonth(), 1), now], last: [new Date(now.getFullYear(), now.getMonth() - 1, 1), new Date(now.getFullYear(), now.getMonth(), 0)], year: [new Date(now.getFullYear(), 0, 1), now] }[which];
    onRange({ from: localDay(at[0]), to: localDay(at[1]) });
  };
  const head = (key: keyof BrowserRow, label: string, align: "right" | "left" | "center" = "right") => (
    <th scope="col" aria-sort={sort.key === key ? (sort.up ? "ascending" : "descending") : "none"} className="px-3 py-2 font-semibold text-slate-600" style={{ textAlign: align }}>
      <button type="button" className="inline-flex items-center gap-1 hover:text-slate-900" onClick={() => setSort(s => ({ key, up: s.key === key ? !s.up : false }))}>
        {label}{sort.key === key && <span aria-hidden>{sort.up ? "▲" : "▼"}</span>}
      </button>
    </th>
  );

  return (
    <div dir="rtl" className="flex h-full flex-col bg-[#FBF9FB]" style={{ fontFamily: "'Cairo', Tahoma, sans-serif" }}>
      {/* The title, the period, the search and «إضافة» */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-slate-100 px-4 py-2.5">
        <div className="ml-auto flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary"><Icon className="h-4 w-4" /></div>
          {/* ⚙ beside the title, as Odoo's: export and import */}
          <div className="relative order-last">
            <button type="button" aria-label="استيراد وتصدير" aria-haspopup="menu" aria-expanded={gearOpen} onClick={() => setGearOpen(o => !o)}
              className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-white hover:text-slate-800"><Settings className="h-4 w-4" /></button>
            {gearOpen && <>
              <div className="fixed inset-0 z-40" onClick={() => setGearOpen(false)} />
              <div role="menu" className="absolute right-0 top-9 z-50 w-64 overflow-hidden rounded-lg border bg-white py-1 text-[13px] shadow-xl">
                <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-right hover:bg-slate-50"
                  onClick={() => { setGearOpen(false); exportLinesToExcel(`${current.label}`, [
                    { key: "number", label: "رقم المستند" }, { key: "date", label: "التاريخ" }, { key: "party", label: partyLabel },
                    ...(showMoney ? [{ key: "payment", label: "السداد" }, { key: "total", label: "الإجمالي" }, { key: "paid", label: "المدفوع" }, { key: "remaining", label: "المتبقي" }] : []),
                    { key: "statusText", label: "الحالة" }], shown.map(row => ({ ...row, statusText: row.statusText ?? STATUS[row.status].label }))); }}>
                  <Download className="h-4 w-4 text-slate-500" />تصدير القائمة إلى Excel ({shown.length})</button>
                {onImport && <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-right hover:bg-slate-50"
                  onClick={async () => { setGearOpen(false); const file = await pickLinesFile(); if (file) onImport(current.id, file); }}>
                  <Upload className="h-4 w-4 text-slate-500" />استيراد {current.label} من Excel</button>}
                {onImport && <button type="button" role="menuitem" className="flex w-full items-center gap-2 border-t px-3 py-2 text-right hover:bg-slate-50"
                  onClick={() => { setGearOpen(false); exportLinesToExcel("نموذج استيراد السطور", ITEM_COLUMNS, [{ code: "1001", name: "اسم الصنف", unit: "قطعة", quantity: 1, price: 10, discount: 0 }]); }}>
                  <FileSpreadsheet className="h-4 w-4 text-slate-500" />تنزيل نموذج الاستيراد</button>}
              </div>
            </>}
          </div>
          <div>
            <div className="text-[15px] font-bold text-slate-900">{title}</div>
            <div className="text-[11px] text-slate-500">{loading ? "جاري التحميل..." : `${shown.length} مستند — ${current.label}`}</div>
          </div>
        </div>
        <span className="text-xs text-slate-500">من</span>
        <DateSegmentInput value={range.from} onChange={from => onRange({ ...range, from })} standalone style={{ padding: "3px 8px", border: "1px solid #CBD5E1", borderRadius: 6, fontSize: 12, background: "#fff" }} />
        <span className="text-xs text-slate-500">إلى</span>
        <DateSegmentInput value={range.to} onChange={to => onRange({ ...range, to })} standalone style={{ padding: "3px 8px", border: "1px solid #CBD5E1", borderRadius: 6, fontSize: 12, background: "#fff" }} />
        <div className="flex overflow-hidden rounded-md border border-slate-300 bg-white text-xs">
          {([["today", "اليوم"], ["month", "الشهر الحالي"], ["last", "الشهر السابق"], ["year", "العام"]] as const).map(([id, label]) => (
            <button key={id} type="button" onClick={() => period(id)} className="border-l border-slate-200 px-2.5 py-1 last:border-l-0 hover:bg-slate-50">{label}</button>
          ))}
        </div>
        <label className="relative">
          <span className="sr-only">بحث</span>
          <Search className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder={`بحث برقم أو ${partyLabel}`} className="h-8 w-44 rounded-md border border-slate-300 bg-white pr-7 pl-2 text-xs" />
        </label>
        <button type="button" onClick={onRefresh} title="تحديث" aria-label="تحديث" className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-500 hover:bg-slate-50"><RefreshCw className="h-3.5 w-3.5" /></button>
        <button type="button" onClick={() => onAdd(current.id)} className="flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-bold text-primary-foreground hover:opacity-90">
          <Plus className="h-4 w-4" />{current.addLabel}
        </button>
      </div>

      {/* A tab for each type of document */}
      <div role="tablist" aria-label="نوع المستند" className="flex shrink-0 flex-wrap gap-1.5 border-b bg-white px-4 py-2">
        {tabs.map(t => {
          const active = t.id === current.id;
          return (
            <button key={t.id} type="button" role="tab" aria-selected={active} onClick={() => { setTab(t.id); onTabChange?.(t.id); }}
              className="flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors"
              style={{ borderColor: active ? t.color : "#E2E8F0", background: active ? `${t.color}12` : "#fff", color: active ? t.color : "#475569", fontWeight: active ? 700 : 500 }}>
              {t.label}
              <span className="min-w-[18px] rounded-full px-1 text-[10px] font-bold" style={{ background: active ? t.color : "#F1F5F9", color: active ? "#fff" : "#64748B" }}>{counts[t.id] ?? 0}</span>
            </button>
          );
        })}
      </div>

      {/* The documents */}
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-[12.5px]">
          <thead className="sticky top-0 z-10 bg-slate-50 shadow-[0_1px_0_#E2E8F0]">
            <tr>
              {head("number", "رقم المستند")}
              {head("date", "التاريخ")}
              {head("party", partyLabel)}
              {showMoney && head("payment", "السداد", "center")}
              {showMoney && head("total", "الإجمالي", "left")}
              {showMoney && head("paid", "المدفوع", "left")}
              {showMoney && head("remaining", "المتبقي", "left")}
              {!showMoney && amountLabel && head("total", amountLabel, "left")}
              {head("status", "الحالة", "center")}
              {rowActions && <th scope="col" className="px-3 py-2 text-center font-semibold text-slate-600">إجراءات</th>}
            </tr>
          </thead>
          <tbody>
            {shown.map(row => {
              const status = STATUS[row.status];
              const statusText = row.statusText ?? status.label;
              return (
                <tr key={row.id} tabIndex={0} onDoubleClick={() => onOpen(row)} onKeyDown={e => { if (e.key === "Enter") onOpen(row); }}
                  className="cursor-pointer border-b border-slate-100 bg-white hover:bg-primary/5 focus:bg-primary/10 focus:outline-none" title="نقرتان لفتح المستند">
                  <td className="px-3 py-2 font-semibold" style={{ color: current.color }}>{row.number}</td>
                  <td className="px-3 py-2 tabular-nums text-slate-600">{row.date}</td>
                  <td className="px-3 py-2 text-slate-800">{row.party || "—"}</td>
                  {showMoney && <td className="px-3 py-2 text-center text-slate-600">{row.payment || "—"}</td>}
                  {showMoney && <td className="px-3 py-2 text-left font-bold tabular-nums" dir="ltr">{money(row.total)}</td>}
                  {showMoney && <td className="px-3 py-2 text-left tabular-nums text-emerald-700" dir="ltr">{money(row.paid)}</td>}
                  {showMoney && <td className="px-3 py-2 text-left tabular-nums" dir="ltr" style={{ color: (row.remaining ?? 0) > 0.004 ? "#C2410C" : "#64748B" }}>{money(row.remaining)}</td>}
                  {!showMoney && amountLabel && <td className="px-3 py-2 text-left font-bold tabular-nums" dir="ltr">{money(row.total)}</td>}
                  <td className="px-3 py-2 text-center"><span className="rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ color: status.color, background: status.bg }}>{statusText}</span></td>
                  {rowActions && <td className="whitespace-nowrap px-2 py-1 text-center" onDoubleClick={e => e.stopPropagation()}>{rowActions(row)}</td>}
                </tr>
              );
            })}
            {!loading && shown.length === 0 && (
              <tr><td colSpan={showMoney ? 8 : 4} className="px-3 py-10 text-center text-sm text-slate-500">
                لا توجد مستندات «{current.label}» في هذه الفترة. <button type="button" className="font-semibold text-primary underline" onClick={() => onAdd(current.id)}>{current.addLabel}</button>
              </td></tr>
            )}
          </tbody>
          {showMoney && shown.length > 0 && (
            <tfoot className="sticky bottom-0 bg-slate-100 font-bold">
              <tr>
                <td className="px-3 py-2" colSpan={4}>الإجمالي ({shown.length})</td>
                <td className="px-3 py-2 text-left tabular-nums" dir="ltr">{money(totals.total)}</td>
                <td className="px-3 py-2 text-left tabular-nums text-emerald-700" dir="ltr">{money(totals.paid)}</td>
                <td className="px-3 py-2 text-left tabular-nums text-orange-700" dir="ltr">{money(totals.remaining)}</td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
