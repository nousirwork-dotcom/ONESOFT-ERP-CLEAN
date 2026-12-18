import { useMemo, useState, type ElementType, type ReactNode } from "react";
import { Columns3, Download, SlidersHorizontal, FileSpreadsheet, Plus, RefreshCw, Search, Settings, Upload } from "lucide-react";
import { documentColumns, exportLinesToExcel, ITEM_COLUMNS, pickLinesFile, type LinesColumn } from "@/shared/lib/documentLinesIO";
import { PdfExporter } from "@/shared/lib/print/PdfExporter";
import { FileText } from "lucide-react";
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
  /** The branch (or warehouse) it belongs to: the list can be filtered by it. */
  branch?: string | null;
};
const escapeHtml = (text: unknown) => String(text ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
export type BrowserTab = { id: string; label: string; addLabel: string; color: string };

const STATUS: Record<BrowserRow["status"], { label: string; color: string; bg: string }> = {
  draft: { label: "مسودة", color: "#6B7280", bg: "#F3F4F6" },
  saved: { label: "غير مرحّلة", color: "#B45309", bg: "#FFFBEB" },
  posted: { label: "مرحّلة", color: "#047857", bg: "#ECFDF5" },
  cancelled: { label: "ملغاة", color: "#B91C1C", bg: "#FEF2F2" },
};

const money = (n: number | null | undefined) => (n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const localDay = (d: Date) => d.toLocaleDateString("en-CA");
/** A date the server sent, in whatever form («2026-12-09», «2026-12-09T…», «Wed Dec 09 2026 …», a Date), as the day it names on this computer. */
export const isoDay = (value: unknown): string => {
  if (value == null || value === "") return "";
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const date = value instanceof Date ? value : new Date(text);
  return Number.isNaN(date.getTime()) ? text.slice(0, 10) : date.toLocaleDateString("en-CA");
};
/** A date in numbers, year first as asked (2026-12-19): it also sorts as it reads. */
const dayText = (iso: string) => iso.slice(0, 10);

export default function DocumentsBrowser({ title, icon: Icon, partyLabel, tabs, initialTab, onTabChange, rows, loading, onRefresh, onAdd, onOpen, onImport, onImportMany, template, range, onRange, showMoney = true, amountLabel, rowActions }: {
  title: string; icon: ElementType; partyLabel: string; tabs: BrowserTab[]; initialTab: string; onTabChange?: (tab: string) => void;
  rows: BrowserRow[]; loading?: boolean; onRefresh: () => void;
  onAdd: (type: string) => void; onOpen: (row: BrowserRow) => void;
  /** ⚙ «استيراد»: a new document of this type, its lines from the file picked. */
  onImport?: (type: string, file: File) => void;
  /** ⚙ «استيراد» into several documents at once: the sheet's rows grouped by «رقم المستند», each saved unposted. */
  onImportMany?: (type: string, file: File) => Promise<void> | void;
  /** The import template's columns and sample rows, where a list's documents are not of items (journal entries). */
  template?: { columns: LinesColumn[]; sample: Array<Record<string, unknown>> };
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
  // After a file is picked: into one document, or several.
  const [importing, setImporting] = useState<{ type: string; file: File } | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [branch, setBranch] = useState("");
  const branches = useMemo(() => [...new Set(rows.map(row => row.branch).filter((b): b is string => !!b))].sort((a, b) => a.localeCompare(b, "ar")), [rows]);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ key: keyof BrowserRow; up: boolean }>({ key: "date", up: false });
  // A heading's menu, as Odoo's: sort up or down, or group the list by a column (with each group's count and total).
  const [menuFor, setMenuFor] = useState<keyof BrowserRow | null>(null);
  const [groupBy, setGroupBy] = useState<"" | "branch" | "status" | "party" | "date">("");
  // Grouped: each group's documents with its total under them, or the totals alone (a group opens on a press).
  const [groupView, setGroupView] = useState<"details" | "totals">("details");
  const [openGroups, setOpenGroups] = useState<string[]>([]);
  const hiddenKey = `documents-list.hidden.${title}`;
  const [hidden, setHidden] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(hiddenKey) ?? "[]"); } catch { return []; } });
  const [colsOpen, setColsOpen] = useState(false);
  const vis = (key: string) => !hidden.includes(key);
  const toggleColumn = (key: string) => setHidden(h => { const next = h.includes(key) ? h.filter(k => k !== key) : [...h, key]; localStorage.setItem(hiddenKey, JSON.stringify(next)); return next; });
  const current = tabs.find(t => t.id === tab) ?? tabs[0];

  const counts = useMemo(() => rows.reduce<Record<string, number>>((acc, row) => { acc[row.type] = (acc[row.type] ?? 0) + 1; return acc; }, {}), [rows]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows
      .filter(row => row.type === current.id)
      .filter(row => !branch || row.branch === branch)
      .filter(row => !q || row.number.toLowerCase().includes(q) || String(row.party ?? "").toLowerCase().includes(q))
      .sort((a, b) => {
        const x = a[sort.key], y = b[sort.key];
        const order = typeof x === "number" && typeof y === "number" ? x - y : String(x ?? "").localeCompare(String(y ?? ""), "ar", { numeric: true });
        return sort.up ? order : -order;
      });
  }, [rows, current.id, search, sort, branch]);
  /** The list as it is shown, as a page to print or keep as PDF (the print dialog's «حفظ كـ PDF»). */
  const exportPdf = () => {
    const cols: Array<[string, (row: BrowserRow) => string, boolean?]> = [
      ["رقم المستند", r => r.number], ["التاريخ", r => dayText(r.date)], ...(vis("party") ? [[partyLabel, (r: BrowserRow) => r.party ?? ""] as [string, (r: BrowserRow) => string]] : []),
      ...(branches.length && vis("branch") ? [["الفرع", (r: BrowserRow) => r.branch ?? ""] as [string, (r: BrowserRow) => string]] : []),
      ...(showMoney ? ([vis("payment") && ["السداد", (r: BrowserRow) => r.payment ?? ""], vis("total") && ["الإجمالي", (r: BrowserRow) => money(r.total), true], vis("paid") && ["المدفوع", (r: BrowserRow) => money(r.paid), true], vis("remaining") && ["المتبقي", (r: BrowserRow) => money(r.remaining), true]].filter(Boolean) as Array<[string, (r: BrowserRow) => string, boolean?]>)
        : amountLabel && vis("total") ? [[amountLabel, (r: BrowserRow) => money(r.total), true]] as Array<[string, (r: BrowserRow) => string, boolean?]> : []),
      ...(vis("status") ? [["الحالة", (r: BrowserRow) => r.statusText ?? STATUS[r.status].label] as [string, (r: BrowserRow) => string]] : []),
    ];
    const sums: Record<string, number> = { "الإجمالي": totals.total, "المدفوع": totals.paid, "المتبقي": totals.remaining, [amountLabel ?? ""]: totals.total };
    const html = `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>${escapeHtml(current.label)} ${range.from} - ${range.to}</title>
<style>@page{size:A4 landscape;margin:12mm}body{font-family:Tahoma,Arial,sans-serif;font-size:11px;color:#111}h1{font-size:16px;margin:0 0 2px}p{margin:0 0 8px;color:#555}
table{width:100%;border-collapse:collapse}th,td{border:1px solid #bbb;padding:4px 6px;text-align:right}th{background:#eef2f6}td.n{text-align:left;direction:ltr}tfoot td{font-weight:bold;background:#f5f5f5}</style></head><body>
<h1>${escapeHtml(title)} — ${escapeHtml(current.label)}</h1><p>من ${dayText(range.from)} إلى ${dayText(range.to)}${branch ? ` — الفرع: ${escapeHtml(branch)}` : ""} — ${shown.length} مستند</p>
<table><thead><tr>${cols.map(c => `<th>${escapeHtml(c[0])}</th>`).join("")}</tr></thead><tbody>
${shown.map(r => `<tr>${cols.map(c => `<td${c[2] ? ' class="n"' : ""}>${escapeHtml(c[1](r))}</td>`).join("")}</tr>`).join("")}</tbody>
${cols.some(c => c[2]) ? `<tfoot><tr><td colspan="${cols.findIndex(c => c[2])}">الإجمالي</td>${cols.filter(c => c[2]).map(c => `<td class="n">${money(sums[c[0]])}</td>`).join("")}${cols.length - cols.findIndex(c => c[2]) - cols.filter(c => c[2]).length > 0 ? `<td colspan="${cols.length - cols.findIndex(c => c[2]) - cols.filter(c => c[2]).length}"></td>` : ""}</tr></tfoot>` : ""}
</table></body></html>`;
    PdfExporter.print(html);
  };
  const totals = shown.reduce((acc, row) => ({ total: acc.total + (row.total ?? 0), paid: acc.paid + (row.paid ?? 0), remaining: acc.remaining + (row.remaining ?? 0) }), { total: 0, paid: 0, remaining: 0 });

  const period = (which: "today" | "month" | "last" | "year") => {
    const now = new Date();
    const at = { today: [now, now], month: [new Date(now.getFullYear(), now.getMonth(), 1), now], last: [new Date(now.getFullYear(), now.getMonth() - 1, 1), new Date(now.getFullYear(), now.getMonth(), 0)], year: [new Date(now.getFullYear(), 0, 1), now] }[which];
    onRange({ from: localDay(at[0]), to: localDay(at[1]) });
  };
  const GROUPS: Array<["branch" | "status" | "party" | "date", string]> = [
    ...(branches.length ? [["branch", "الفرع"] as ["branch", string]] : []), ["status", "الحالة"], ["party", partyLabel], ["date", "التاريخ"],
  ];
  const head = (key: keyof BrowserRow, label: string, align: "right" | "left" | "center" = "right") => (
    <th scope="col" aria-sort={sort.key === key ? (sort.up ? "ascending" : "descending") : "none"} className="relative px-3 py-2 font-semibold text-slate-600" style={{ textAlign: align }}>
      <button type="button" aria-haspopup="menu" aria-expanded={menuFor === key} className="inline-flex items-center gap-1 hover:text-slate-900" onClick={() => setMenuFor(m => (m === key ? null : key))}>
        {label}{sort.key === key && <span aria-hidden>{sort.up ? "▲" : "▼"}</span>}<span aria-hidden className="text-[9px] text-slate-400">▾</span>
      </button>
      {menuFor === key && <>
        <div className="fixed inset-0 z-40" onClick={() => setMenuFor(null)} />
        <div role="menu" className="absolute right-0 top-full z-50 mt-1 w-52 overflow-hidden rounded-lg border bg-white py-1 text-right text-[12.5px] font-normal text-slate-700 shadow-xl">
          <button type="button" role="menuitem" className="block w-full px-3 py-1.5 text-right hover:bg-slate-50" onClick={() => { setSort({ key, up: true }); setMenuFor(null); }}>▲ ترتيب تصاعدي</button>
          <button type="button" role="menuitem" className="block w-full px-3 py-1.5 text-right hover:bg-slate-50" onClick={() => { setSort({ key, up: false }); setMenuFor(null); }}>▼ ترتيب تنازلي</button>
          <div className="my-1 border-t" />
          {GROUPS.map(([id, name]) => (
            <button key={id} type="button" role="menuitemradio" aria-checked={groupBy === id} className="block w-full px-3 py-1.5 text-right hover:bg-slate-50" style={{ fontWeight: groupBy === id ? 700 : 400 }}
              onClick={() => { setGroupBy(id); setMenuFor(null); }}>تجميع حسب {name}</button>
          ))}
          {groupBy && <button type="button" role="menuitem" className="block w-full px-3 py-1.5 text-right text-slate-500 hover:bg-slate-50" onClick={() => { setGroupBy(""); setMenuFor(null); }}>بدون تجميع</button>}
        </div>
      </>}
    </th>
  );
  const before = 2 + (vis("party") ? 1 : 0) + (branches.length && vis("branch") ? 1 : 0) + (showMoney && vis("payment") ? 1 : 0);
  const moneyShown = showMoney ? (["total", "paid", "remaining"] as const).filter(vis) : [];
  const columnCount = before + moneyShown.length + (!showMoney && amountLabel && vis("total") ? 1 : 0) + (vis("status") ? 1 : 0) + (rowActions ? 1 : 0) + 1;
  const groupOf = (row: BrowserRow) => groupBy === "branch" ? row.branch || "بدون فرع" : groupBy === "status" ? row.statusText ?? STATUS[row.status].label
    : groupBy === "party" ? row.party || "—" : groupBy === "date" ? dayText(row.date) : "";
  const groups = useMemo(() => {
    if (!groupBy) return [];
    const map = new Map<string, BrowserRow[]>();
    for (const row of shown) { const key = groupOf(row); map.set(key, [...(map.get(key) ?? []), row]); }
    return [...map.entries()].map(([name, list]) => ({ name, list,
      total: list.reduce((sum, row) => sum + (row.total ?? 0), 0), paid: list.reduce((sum, row) => sum + (row.paid ?? 0), 0), remaining: list.reduce((sum, row) => sum + (row.remaining ?? 0), 0) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- groupOf reads groupBy
  }, [shown, groupBy]);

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
                <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-right hover:bg-slate-50" onClick={() => { setGearOpen(false); exportPdf(); }}>
                  <FileText className="h-4 w-4 text-slate-500" />تصدير القائمة إلى PDF ({shown.length})</button>
                {onImport && <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-right hover:bg-slate-50"
                  onClick={async () => { setGearOpen(false); const file = await pickLinesFile(); if (!file) return; if (onImportMany) setImporting({ type: current.id, file }); else onImport(current.id, file); }}>
                  <Upload className="h-4 w-4 text-slate-500" />استيراد {current.label} من Excel</button>}
                {onImport && <button type="button" role="menuitem" className="flex w-full items-center gap-2 border-t px-3 py-2 text-right hover:bg-slate-50"
                  onClick={() => { setGearOpen(false); if (template) { exportLinesToExcel("نموذج الاستيراد", template.columns, template.sample); return; } exportLinesToExcel("نموذج استيراد المستندات", [...(onImportMany ? documentColumns(partyLabel) : []), ...ITEM_COLUMNS],
                    [{ doc: "1", date: localDay(new Date()), party: "", branch: "", payment: "نقدي", code: "1001", name: "اسم الصنف", unit: "قطعة", quantity: 1, price: 10, discount: 0 },
                     ...(onImportMany ? [{ doc: "1", code: "1002", name: "صنف آخر في نفس المستند", unit: "قطعة", quantity: 2, price: 5, discount: 0 }, { doc: "2", date: localDay(new Date()), party: "", branch: "", payment: "آجل", code: "1001", name: "مستند ثانٍ", unit: "قطعة", quantity: 3, price: 10, discount: 0 }] : [])]); }}>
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
        {branches.length > 1 && <label className="flex items-center gap-1 text-xs text-slate-500">الفرع
          <select value={branch} onChange={e => setBranch(e.target.value)} className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-800">
            <option value="">كل الفروع</option>{branches.map(b => <option key={b} value={b}>{b}</option>)}
          </select></label>}
        {/* Grouping in plain sight, as in the heading menu: by branch, state, party or date, with the totals alone or the details. */}
        <label className="flex items-center gap-1 text-xs text-slate-500">تجميع
          <select value={groupBy} onChange={e => { setGroupBy(e.target.value as typeof groupBy); setOpenGroups([]); }} className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-800">
            <option value="">بدون</option>{GROUPS.map(([id, name]) => <option key={id} value={id}>حسب {name}</option>)}
          </select></label>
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

      {importing && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/40" onClick={() => !importBusy && setImporting(null)}>
          <div role="dialog" aria-modal="true" aria-label="طريقة الاستيراد" className="w-[440px] max-w-[calc(100vw-32px)] overflow-hidden rounded-2xl border bg-[#FBF9FB] shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="border-b bg-slate-100 px-5 py-3"><div className="text-[15px] font-bold text-slate-900">استيراد {current.label}</div><div className="text-xs text-slate-500">{importing.file.name}</div></div>
            <div className="space-y-2 p-4">
              <button type="button" disabled={importBusy} onClick={() => { const it = importing; setImporting(null); onImport?.(it.type, it.file); }}
                className="w-full rounded-xl border bg-white px-4 py-3 text-right hover:border-primary hover:bg-primary/5 disabled:opacity-50">
                <div className="font-bold text-slate-900">مستند واحد</div><div className="text-xs text-slate-500">كل سطور الملف في مستند جديد يُفتح لتراجعه وتحفظه.</div></button>
              <button type="button" disabled={importBusy} onClick={async () => { setImportBusy(true); try { await onImportMany?.(importing.type, importing.file); onRefresh(); } finally { setImportBusy(false); setImporting(null); } }}
                className="w-full rounded-xl border bg-white px-4 py-3 text-right hover:border-primary hover:bg-primary/5 disabled:opacity-50">
                <div className="font-bold text-slate-900">{importBusy ? "جاري إنشاء المستندات..." : "عدة مستندات"}</div><div className="text-xs text-slate-500">السطور تُجمع بعمود «رقم المستند»؛ كل رقم مستند يُحفظ «غير مرحّل»، بتاريخه و{partyLabel} والفرع والسداد من الملف.</div></button>
            </div>
            <div className="flex justify-end border-t bg-muted/30 px-4 py-2"><button type="button" disabled={importBusy} onClick={() => setImporting(null)} className="rounded-md border bg-white px-4 py-1.5 text-sm hover:bg-slate-50">إلغاء</button></div>
          </div>
        </div>
      )}

      {/* A tab for each type of document */}
      <div role="tablist" aria-label="نوع المستند" className="flex shrink-0 flex-wrap items-center gap-1.5 border-b bg-white px-4 py-2">
        {groupBy && <div className="order-last mr-auto flex items-center gap-2 text-xs">
          <span className="text-slate-500">مجمّعة حسب {GROUPS.find(g => g[0] === groupBy)?.[1]}</span>
          <div className="flex overflow-hidden rounded-md border border-slate-300 bg-white">
            {([["details", "التفاصيل"], ["totals", "الإجماليات فقط"]] as const).map(([id, name]) => (
              <button key={id} type="button" aria-pressed={groupView === id} onClick={() => { setGroupView(id); setOpenGroups([]); }}
                className="border-l border-slate-200 px-2.5 py-1 last:border-l-0" style={{ background: groupView === id ? "var(--primary)" : undefined, color: groupView === id ? "#fff" : undefined }}>{name}</button>
            ))}
          </div>
          <button type="button" onClick={() => setGroupBy("")} className="text-slate-500 underline hover:text-slate-800">بدون تجميع</button>
        </div>}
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
              {vis("party") && head("party", partyLabel)}
              {branches.length > 0 && vis("branch") && head("branch", "الفرع")}
              {showMoney && vis("payment") && head("payment", "السداد", "center")}
              {showMoney && vis("total") && head("total", "الإجمالي", "left")}
              {showMoney && vis("paid") && head("paid", "المدفوع", "left")}
              {showMoney && vis("remaining") && head("remaining", "المتبقي", "left")}
              {!showMoney && amountLabel && vis("total") && head("total", amountLabel, "left")}
              {vis("status") && head("status", "الحالة", "center")}
              {rowActions && <th scope="col" className="px-3 py-2 text-center font-semibold text-slate-600">إجراءات</th>}
              <th scope="col" className="w-8 px-1 py-2 text-left">
                <div className="relative">
                  <button type="button" onClick={() => setColsOpen(o => !o)} aria-haspopup="menu" aria-expanded={colsOpen} title="الأعمدة المعروضة"
                    aria-label="الأعمدة المعروضة" className="flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-slate-200 hover:text-slate-800"><SlidersHorizontal className="h-3.5 w-3.5" /></button>
                  {colsOpen && <>
                    <div className="fixed inset-0 z-40" onClick={() => setColsOpen(false)} />
                    <div role="menu" className="absolute left-0 top-7 z-50 w-52 rounded-lg border bg-white py-1 text-[12.5px] shadow-xl">
                      {([["party", partyLabel], ...(branches.length ? [["branch", "الفرع"]] : []), ...(showMoney ? [["payment", "السداد"], ["total", "الإجمالي"], ["paid", "المدفوع"], ["remaining", "المتبقي"]] : amountLabel ? [["total", amountLabel]] : []), ["status", "الحالة"]] as Array<[string, string]>).map(([key, name]) => (
                        <label key={key} className="flex cursor-pointer items-center gap-2 px-3 py-1.5 hover:bg-slate-50">
                          <input type="checkbox" checked={vis(key)} onChange={() => toggleColumn(key)} />{name}
                        </label>
                      ))}
                    </div>
                  </>}
                </div>
              </th>
            </tr>
          </thead>
          <tbody>
            {(groupBy ? groups.flatMap(group => {
                const open = groupView === "details" ? !openGroups.includes(group.name) : openGroups.includes(group.name);
                return [{ group, head: true }, ...(open ? group.list.map(row => ({ row })) : []), ...(groupView === "details" || open ? [{ group, sums: true }] : [])];
              }) : shown.map(row => ({ row }))).map((item: any) => {
              if (item.group) {
                const group = item.group as typeof groups[number];
                const open = groupView === "details" ? !openGroups.includes(group.name) : openGroups.includes(group.name);
                const moneyKeys = showMoney ? moneyShown : (amountLabel && vis("total") ? ["total" as const] : []);
                const toggle = () => setOpenGroups(list => list.includes(group.name) ? list.filter(n => n !== group.name) : [...list, group.name]);
                if (item.head && groupView === "totals") {
                  // The totals alone: the group's name and count, its amounts under their columns; a press shows its documents.
                  return <tr key={`g-${group.name}`} className="cursor-pointer border-b bg-white font-semibold hover:bg-primary/5" onClick={toggle} aria-expanded={open}>
                    <td className="px-3 py-2 text-slate-800" colSpan={before}><span aria-hidden className="ml-1 text-slate-400">{open ? "▾" : "◂"}</span>{group.name} <span className="font-normal text-slate-500">({group.list.length})</span></td>
                    {moneyKeys.map(key => <td key={key} className="px-3 py-2 text-left tabular-nums" dir="ltr">{money(group[key])}</td>)}
                    {columnCount - before - moneyKeys.length > 0 && <td colSpan={columnCount - before - moneyKeys.length} />}
                  </tr>;
                }
                if (item.head) return <tr key={`g-${group.name}`} className="cursor-pointer bg-slate-100/80 hover:bg-slate-200/70" onClick={toggle} aria-expanded={open} title={open ? "اضغط لطيّ مستندات المجموعة" : "اضغط لعرض مستندات المجموعة"}>
                  <td colSpan={columnCount} className="px-3 py-1.5 text-[12px] font-bold text-slate-700"><span aria-hidden className="ml-1 text-slate-400">{open ? "▾" : "◂"}</span>{group.name} <span className="font-normal text-slate-500">({group.list.length})</span></td></tr>;
                if (groupView === "totals") return null;
                // Under the group's documents: its totals.
                return <tr key={`s-${group.name}`} className="border-b-2 border-slate-300 bg-slate-50 text-[12px] font-bold text-slate-700">
                  <td className="px-3 py-1.5" colSpan={before}>إجمالي {group.name} ({group.list.length})</td>
                  {moneyKeys.map(key => <td key={key} className="px-3 py-1.5 text-left tabular-nums" dir="ltr">{money(group[key])}</td>)}
                  {columnCount - before - moneyKeys.length > 0 && <td colSpan={columnCount - before - moneyKeys.length} />}
                </tr>;
              }
              const row = item.row as BrowserRow;
              const status = STATUS[row.status];
              const statusText = row.statusText ?? status.label;
              return (
                <tr key={row.id} tabIndex={0} onDoubleClick={() => onOpen(row)} onKeyDown={e => { if (e.key === "Enter") onOpen(row); }}
                  className="cursor-pointer border-b border-slate-100 bg-white hover:bg-primary/5 focus:bg-primary/10 focus:outline-none" title="نقرتان لفتح المستند">
                  <td className="px-3 py-2 font-semibold" style={{ color: current.color }}>{row.number}</td>
                  <td className="px-3 py-2 tabular-nums text-slate-600" dir="ltr" style={{ textAlign: "right" }}>{dayText(row.date)}</td>
                  {vis("party") && <td className="px-3 py-2 text-slate-800">{row.party || "—"}</td>}
                  {branches.length > 0 && vis("branch") && <td className="px-3 py-2 text-slate-600">{row.branch || "—"}</td>}
                  {showMoney && vis("payment") && <td className="px-3 py-2 text-center text-slate-600">{row.payment || "—"}</td>}
                  {showMoney && vis("total") && <td className="px-3 py-2 text-left font-bold tabular-nums" dir="ltr">{money(row.total)}</td>}
                  {showMoney && vis("paid") && <td className="px-3 py-2 text-left tabular-nums text-emerald-700" dir="ltr">{money(row.paid)}</td>}
                  {showMoney && vis("remaining") && <td className="px-3 py-2 text-left tabular-nums" dir="ltr" style={{ color: (row.remaining ?? 0) > 0.004 ? "#C2410C" : "#64748B" }}>{money(row.remaining)}</td>}
                  {!showMoney && amountLabel && vis("total") && <td className="px-3 py-2 text-left font-bold tabular-nums" dir="ltr">{money(row.total)}</td>}
                  {vis("status") && <td className="px-3 py-2 text-center"><span className="rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ color: status.color, background: status.bg }}>{statusText}</span></td>}
                  {rowActions && <td className="whitespace-nowrap px-2 py-1 text-center" onDoubleClick={e => e.stopPropagation()}>{rowActions(row)}</td>}
                  <td />
                </tr>
              );
            })}
            {!loading && shown.length === 0 && (
              <tr><td colSpan={columnCount} className="px-3 py-10 text-center text-sm text-slate-500">
                لا توجد مستندات «{current.label}» في هذه الفترة. <button type="button" className="font-semibold text-primary underline" onClick={() => onAdd(current.id)}>{current.addLabel}</button>
              </td></tr>
            )}
          </tbody>
          {moneyShown.length > 0 && shown.length > 0 && (
            <tfoot className="sticky bottom-0 bg-slate-100 font-bold">
              <tr>
                <td className="px-3 py-2" colSpan={before}>الإجمالي ({shown.length})</td>
                {moneyShown.map(key => <td key={key} className="px-3 py-2 text-left tabular-nums" dir="ltr" style={{ color: key === "paid" ? "#047857" : key === "remaining" ? "#C2410C" : undefined }}>{money(totals[key])}</td>)}
                {columnCount - before - moneyShown.length > 0 && <td colSpan={columnCount - before - moneyShown.length} />}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
